const { readFileSync, writeFileSync } = require("node:fs");
const { join, resolve } = require("node:path");
const { nativeImage } = require("electron");

const projectRoot = resolve(__dirname, "..");
const pngPath = join(projectRoot, "build", "icon.png");
const icoPath = join(projectRoot, "build", "icon.ico");
const iconSizes = [16, 24, 32, 48, 64, 128, 256];

function createIco(images) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);

  const entries = [];
  const payloads = [];
  let payloadOffset = 6 + images.length * 16;
  for (const { size, png } of images) {
    const entry = Buffer.alloc(16);
    entry.writeUInt8(size === 256 ? 0 : size, 0);
    entry.writeUInt8(size === 256 ? 0 : size, 1);
    entry.writeUInt16LE(1, 4);
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(png.length, 8);
    entry.writeUInt32LE(payloadOffset, 12);
    entries.push(entry);
    payloads.push(png);
    payloadOffset += png.length;
  }

  return Buffer.concat([header, ...entries, ...payloads]);
}

function readIcoSizes(filePath) {
  const ico = readFileSync(filePath);
  const count = ico.readUInt16LE(4);
  const sizes = [];
  for (let index = 0; index < count; index += 1) {
    const entryOffset = 6 + index * 16;
    const width = ico[entryOffset] || 256;
    const height = ico[entryOffset + 1] || 256;
    if (width === height) sizes.push(width);
  }
  return sizes;
}

function generateIcons() {
  const source = nativeImage.createFromPath(pngPath);
  const sourceSize = source.getSize();
  if (source.isEmpty() || sourceSize.width !== 512 || sourceSize.height !== 512) {
    throw new Error("build/icon.png must be a non-empty 512x512 PNG.");
  }
  if (source.toBitmap()[3] !== 0) {
    throw new Error("build/icon.png must have transparent corners.");
  }

  const images = iconSizes.map((size) => ({
    size,
    png: source.resize({ width: size, height: size, quality: "best" }).toPNG()
  }));
  writeFileSync(icoPath, createIco(images));

  const generatedSizes = readIcoSizes(icoPath);
  if (generatedSizes.join(",") !== iconSizes.join(",")) {
    throw new Error(`Unexpected ICO sizes: ${generatedSizes.join(", ")}`);
  }

  console.log(`Validated ${pngPath} (512px with transparent corners)`);
  console.log(`Generated ${icoPath} (${generatedSizes.join(", ")}px)`);
}

try {
  generateIcons();
  process.exit(0);
} catch (error) {
  console.error(error);
  process.exit(1);
}
