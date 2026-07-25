import { Capacitor } from "@capacitor/core";
import { Directory, Encoding, Filesystem } from "@capacitor/filesystem";
import type { LocalMirrorStorage } from "./localMirror";

const mirrorDirectory = "Markdown TodoList Backup";
const latestPath = `${mirrorDirectory}/latest.json`;
const previousPath = `${mirrorDirectory}/previous.json`;

export function createLocalMirrorStorage(): LocalMirrorStorage | null {
  const todoApi = window.todoApi;
  const readLocalMirrorFiles = todoApi?.readLocalMirrorFiles;
  const writeLocalMirrorFile = todoApi?.writeLocalMirrorFile;
  if (readLocalMirrorFiles && writeLocalMirrorFile) {
    return {
      readFiles: readLocalMirrorFiles,
      writeFile: writeLocalMirrorFile
    };
  }
  if (Capacitor.getPlatform() === "android") return createAndroidLocalMirrorStorage();
  return null;
}

function createAndroidLocalMirrorStorage(): LocalMirrorStorage {
  return {
    async readFiles() {
      const [latest, previous] = await Promise.all([
        readAndroidText(latestPath),
        readAndroidText(previousPath)
      ]);
      return {
        latest,
        previous,
        location: `app-data://${mirrorDirectory}`
      };
    },
    async writeFile(request) {
      await Filesystem.mkdir({
        path: mirrorDirectory,
        directory: Directory.Data,
        recursive: true
      });
      if (request.previousContent !== undefined) {
        await replaceAndroidText(previousPath, request.previousContent);
      }
      await replaceAndroidText(latestPath, request.content);
      return { location: `app-data://${mirrorDirectory}` };
    }
  };
}

async function readAndroidText(path: string): Promise<string | null> {
  try {
    const result = await Filesystem.readFile({
      path,
      directory: Directory.Data,
      encoding: Encoding.UTF8
    });
    return typeof result.data === "string" ? result.data : null;
  } catch (error) {
    if (isMissingAndroidFileError(error)) return null;
    throw error;
  }
}

async function replaceAndroidText(path: string, content: string): Promise<void> {
  const temporaryPath = `${path}.${Date.now()}-${Math.random().toString(16).slice(2)}.tmp`;
  await Filesystem.writeFile({
    path: temporaryPath,
    data: content,
    directory: Directory.Data,
    encoding: Encoding.UTF8,
    recursive: true
  });
  try {
    await Filesystem.deleteFile({ path, directory: Directory.Data }).catch((error: unknown) => {
      if (!isMissingAndroidFileError(error)) throw error;
    });
    await Filesystem.rename({
      from: temporaryPath,
      to: path,
      directory: Directory.Data
    });
  } catch (error) {
    await Filesystem.deleteFile({
      path: temporaryPath,
      directory: Directory.Data
    }).catch(() => undefined);
    throw error;
  }
}

function isMissingAndroidFileError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /not exist|not found|enoent/iu.test(message);
}
