import { Buffer } from "node:buffer";
import console from "node:console";
import { mkdirSync, writeFileSync } from "node:fs";
import { get } from "node:http";
import path from "node:path";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import WebSocket from "ws";

const portArgument = process.argv.find((argument) => argument.startsWith("--port="));
const labelArgument = process.argv.find((argument) => argument.startsWith("--label="));
const port = Number.parseInt(portArgument?.slice("--port=".length) ?? "9333", 10);
const label = labelArgument?.slice("--label=".length) ?? "layout";
const shouldSeed = process.argv.includes("--seed");
const outputDirectory = path.resolve(import.meta.dirname, "screenshots");
const expectedQaTodoDirectory = path
  .resolve(import.meta.dirname, "runtime", "data", "todolists")
  .replaceAll("\\", "/")
  .toLowerCase();

mkdirSync(outputDirectory, { recursive: true });

const targets = await getJson(`http://127.0.0.1:${port}/json/list`);
const target = targets.find(
  (candidate) =>
    candidate.type === "page" &&
    candidate.webSocketDebuggerUrl &&
    !candidate.url.startsWith("devtools://")
);
if (!target) throw new Error("No Electron renderer target was found.");

const socket = new WebSocket(target.webSocketDebuggerUrl);
const pending = new Map();
let nextId = 1;

socket.on("message", (rawMessage) => {
  const message = JSON.parse(rawMessage.toString());
  if (!message.id) return;
  const request = pending.get(message.id);
  if (!request) return;
  pending.delete(message.id);
  if (message.error) request.reject(new Error(message.error.message));
  else request.resolve(message.result);
});

await new Promise((resolve, reject) => {
  socket.once("open", resolve);
  socket.once("error", reject);
});

function send(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    socket.send(JSON.stringify({ id, method, params }));
  });
}

async function evaluate(expression) {
  const result = await send("Runtime.evaluate", {
    expression,
    awaitPromise: true,
    returnByValue: true
  });
  if (result.exceptionDetails) {
    throw new Error(result.exceptionDetails.exception?.description ?? "Renderer evaluation failed.");
  }
  return result.result.value;
}

await send("Runtime.enable");
await send("Page.enable");

if (shouldSeed) {
  await evaluate(`
    (async () => {
      const api = window.todoApi;
      if (!api) throw new Error("todoApi is unavailable");
      const expectedQaTodoDirectory = ${JSON.stringify(expectedQaTodoDirectory)};
      const qaList = (await api.listTodoLists()).find((list) => {
        const filePath = list.filePath.replaceAll("\\\\", "/").toLowerCase();
        return list.name.startsWith("布局隔离测试-") &&
          filePath.startsWith(expectedQaTodoDirectory + "/");
      });
      if (!qaList) {
        throw new Error("Refusing to seed: no isolated layout QA list was found in the task runtime");
      }
      const listName = qaList.name;
      const listId = qaList.id;
      localStorage.setItem("markdown-todolist.layout-qa-list", listName);
      const existingDocument = await api.readTodoList(listId);
      for (const todo of [...existingDocument.todos].reverse()) {
        await api.deleteTodo({ listId, todoId: todo.id });
      }
      const todos = [
        {
          todoId: "root-form",
          priority: "P0",
          text: "新增子待办布局验证：输入区域、日期信息和下方操作按钮都必须完整显示，不能覆盖后面的主待办",
          createdAt: "2026-08-04T09:00:00+08:00"
        },
        {
          todoId: "child-long",
          parentId: "root-form",
          priority: "P0",
          text: "这是一个内容很长、会自动换行的子待办，用于检查层级缩进之后文字、按钮和分隔线是否仍然完整可见",
          createdAt: "2026-08-04T09:05:00+08:00"
        },
        {
          todoId: "root-due",
          priority: "P0",
          text: "这是一个内容足够长并且会自动换成三行的主待办，用来确认截止日期、重复提醒、悬浮与新增子待办按钮不会被紧凑行高裁掉",
          createdAt: "2026-08-04T09:10:00+08:00",
          dueDate: "2026-08-04",
          recurrence: { unit: "week", interval: 1, weekdays: [2, 4] },
          reminder: { offsetDays: 0, time: "23:59" }
        },
        {
          todoId: "edit-target",
          priority: "P0",
          text: "打开这个待办的编辑器，同时验证其他普通行不会被强制压缩成七十像素",
          createdAt: "2026-08-04T09:15:00+08:00"
        },
        {
          todoId: "bottom-hover-long",
          priority: "P0",
          text: "底部悬浮验证：这是一条会换成多行的长待办，只露出上半部分时也必须显示图标和创建日期",
          createdAt: "2026-08-04T09:17:00+08:00"
        },
        {
          todoId: "bottom-hover-spacer-1",
          priority: "P0",
          text: "底部悬浮验证后续待办一",
          createdAt: "2026-08-04T09:18:00+08:00"
        },
        {
          todoId: "bottom-hover-spacer-2",
          priority: "P0",
          text: "底部悬浮验证后续待办二",
          createdAt: "2026-08-04T09:19:00+08:00"
        },
        {
          todoId: "bottom-hover-spacer-3",
          priority: "P0",
          text: "底部悬浮验证后续待办三",
          createdAt: "2026-08-04T09:20:00+08:00"
        },
        {
          todoId: "p1-long",
          priority: "P1",
          text: "P1 中同样放入一条会换行的长待办，确保三个独立滚动列表都遵循同一套自然高度规则",
          createdAt: "2026-08-04T09:20:00+08:00",
          dueDate: "2026-08-05"
        },
        {
          todoId: "p2-short",
          priority: "P2",
          text: "保持短待办紧凑",
          createdAt: "2026-08-04T09:25:00+08:00"
        }
      ];
      const parentDocument = await api.addTodo({ listId, ...todos[0] });
      const parentId = parentDocument.todos.find((todo) => todo.text === todos[0].text)?.id;
      if (!parentId) throw new Error("Synthetic parent todo was not created");
      await api.addTodo({ listId, ...todos[1], parentId });
      for (let index = 2; index < todos.length; index += 1) {
        await api.addTodo({ listId, ...todos[index] });
      }
      for (let index = 0; index < 12; index += 1) {
        await api.addTodo({
          listId,
          todoId: "scroll-" + index,
          priority: "P2",
          text: "用于独立滚动验证的待办 " + (index + 1),
          createdAt: "2026-08-04T10:00:00+08:00"
        });
      }
      return true;
    })()
  `);
  await send("Page.reload", { ignoreCache: true });
}

await delay(1400);

await evaluate(`
  (async () => {
    const wait = (duration) => new Promise((resolve) => setTimeout(resolve, duration));
    const findTodo = (text) => [...document.querySelectorAll(".todo")].find((row) =>
      row.querySelector(".todo-text-button")?.textContent?.includes(text)
    );
    const listName = localStorage.getItem("markdown-todolist.layout-qa-list");
    const listButton = [...document.querySelectorAll(".list-item")].find((button) =>
      button.textContent?.includes(listName ?? "")
    );
    listButton?.click();
    for (let attempt = 0; attempt < 30 && !findTodo("新增子待办布局验证"); attempt += 1) {
      await wait(100);
    }
    const parent = findTodo("新增子待办布局验证");
    const editTarget = findTodo("打开这个待办的编辑器");
    if (!parent || !editTarget) throw new Error("Synthetic todos were not rendered");
    parent.querySelector('button[aria-label="添加子待办"]')?.click();
    await wait(120);
    editTarget.querySelector(".todo-text-button")?.dispatchEvent(
      new MouseEvent("dblclick", { bubbles: true, cancelable: true })
    );
    await wait(180);
    const updatedParent = findTodo("新增子待办布局验证");
    const input = updatedParent?.querySelector(".subtask-input");
    if (!input) throw new Error("Child draft input did not open");
    const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set;
    setValue.call(input, "第一行子待办草稿\\n第二行用于检查输入框增长\\n第三行不能覆盖后续待办");
    input.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText" }));
    input.focus();
    await wait(180);
    document.querySelectorAll(".todo-list").forEach((list) => { list.scrollTop = 0; });
    return true;
  })()
`);

const viewports = [
  { name: "desktop-1180", width: 1180, height: 760 },
  { name: "desktop-1440", width: 1440, height: 900 },
  { name: "mobile-390", width: 390, height: 844 }
];

const reports = [];
for (const viewport of viewports) {
  await send("Emulation.setDeviceMetricsOverride", {
    width: viewport.width,
    height: viewport.height,
    deviceScaleFactor: 1,
    mobile: viewport.width <= 980
  });
  await delay(180);
  await evaluate(`
    (async () => {
      document.activeElement instanceof HTMLElement && document.activeElement.blur();
      await new Promise((resolve) => setTimeout(resolve, 50));
      document.querySelector(".subtask-input")?.focus();
    })()
  `);
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 1, y: 1 });
  await delay(200);
  await evaluate(`document.querySelectorAll(".todo-list").forEach((list) => { list.scrollTop = 0; })`);

  const geometry = await evaluate(`
    (() => {
      const lists = [...document.querySelectorAll(".todo-list")];
      const rowGroups = lists.map((list, listIndex) => [...list.querySelectorAll(":scope > .todo")].map((row, rowIndex) => {
        const rect = row.getBoundingClientRect();
        const contentSelectors = [
          ":scope > .todo-body",
          ":scope > .todo-edit-fields",
          ":scope > .subtask-form",
          ".todo-title-row",
          ".todo-due-date",
          ".todo-meta-row",
          ".subtask-input",
          ".subtask-form > button",
          ".todo-edit-input",
          ".todo-edit-recurrence",
          ".weekday-selector",
          ".todo-edit-reminder",
          ".todo-edit-actions"
        ];
        const contentCandidates = [...new Set(contentSelectors.flatMap((selector) =>
          [...row.querySelectorAll(selector)]
        ))];
        const content = contentCandidates.flatMap((element) =>
          getComputedStyle(element).display === "contents" ? [...element.children] : [element]
        );
        const contentRects = content.map((element) => {
          const childRect = element.getBoundingClientRect();
          return {
            className: element.className,
            left: Math.round(childRect.left * 10) / 10,
            right: Math.round(childRect.right * 10) / 10,
            top: Math.round(childRect.top * 10) / 10,
            bottom: Math.round(childRect.bottom * 10) / 10
          };
        });
        return {
          listIndex,
          rowIndex,
          text: row.querySelector(".todo-text-button")?.textContent?.trim().slice(0, 38) ?? "editing",
          top: Math.round(rect.top * 10) / 10,
          bottom: Math.round(rect.bottom * 10) / 10,
          height: Math.round(rect.height * 10) / 10,
          clientHeight: row.clientHeight,
          scrollHeight: row.scrollHeight,
          clipped: row.scrollHeight > row.clientHeight + 1,
          contentOutside: contentRects.some((childRect) =>
            childRect.left < rect.left - 1 ||
            childRect.right > rect.right + 1 ||
            childRect.top < rect.top - 1 ||
            childRect.bottom > rect.bottom + 1
          ),
          contentRects,
          hasSubtaskForm: Boolean(row.querySelector(":scope > .subtask-form")),
          editing: row.classList.contains("editing")
        };
      }));
      const rowReports = rowGroups.flat();
      const iconReports = [...document.querySelectorAll(".todo:not(.editing)")]
        .flatMap((row) => {
          const rowRect = row.getBoundingClientRect();
          const rowText = row.querySelector(".todo-text-button")?.textContent?.trim().slice(0, 38) ?? "";
          return [...row.querySelectorAll(
            ".todo-title-row svg, .todo-due-date svg, .todo-meta-row svg, :scope > .subtask-form button svg"
          )].filter((icon) => {
            const floatingButton = icon.closest(".floating-todo-button");
            return !floatingButton || getComputedStyle(floatingButton).display !== "none";
          }).map((icon) => {
            const rect = icon.getBoundingClientRect();
            let effectiveOpacity = 1;
            let rendered = true;
            for (let current = icon; current && current !== row.parentElement; current = current.parentElement) {
              const style = getComputedStyle(current);
              if (style.display === "none" || style.visibility === "hidden") rendered = false;
              effectiveOpacity *= Number.parseFloat(style.opacity || "1");
            }
            const button = icon.closest("button");
            const labelledContainer = icon.closest(".todo-due-date, .todo-meta-row");
            const progressivelyDisclosed = Boolean(icon.closest(".todo-text-button, .todo-meta-row"));
            const rowRevealed = row.matches(":hover") || row.matches(":focus-within");
            return {
              rowText,
              label: button?.getAttribute("aria-label") ??
                labelledContainer?.getAttribute("title") ??
                labelledContainer?.className ??
                icon.tagName,
              width: Math.round(rect.width * 10) / 10,
              height: Math.round(rect.height * 10) / 10,
              effectiveOpacity: Math.round(effectiveOpacity * 100) / 100,
              rendered,
              interactive: !button || getComputedStyle(button).pointerEvents !== "none",
              progressivelyDisclosed,
              rowHovered: row.matches(":hover"),
              rowFocusWithin: row.matches(":focus-within"),
              expectedVisible: innerWidth <= 980 || !progressivelyDisclosed || rowRevealed,
              outsideRow:
                rect.left < rowRect.left - 1 ||
                rect.right > rowRect.right + 1 ||
                rect.top < rowRect.top - 1 ||
                rect.bottom > rowRect.bottom + 1
            };
          });
        });
      const overlaps = rowGroups.flatMap((rows) => rows.slice(0, -1).flatMap((row, index) => {
        const next = rows[index + 1];
        return row.bottom > next.top + 1
          ? [{ listIndex: row.listIndex, first: row.rowIndex, second: next.rowIndex }]
          : [];
      }));
      const listReports = lists.map((list) => ({
        clientHeight: list.clientHeight,
        scrollHeight: list.scrollHeight,
        overflowY: getComputedStyle(list).overflowY
      }));
      return {
        viewport: { width: innerWidth, height: innerHeight },
        horizontalOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
        rows: rowReports,
        icons: iconReports,
        overlaps,
        lists: listReports
      };
    })()
  `);

  const screenshot = await send("Page.captureScreenshot", {
    format: "png",
    fromSurface: true,
    captureBeyondViewport: false
  });
  const screenshotPath = path.join(outputDirectory, `${label}-${viewport.name}.png`);
  writeFileSync(screenshotPath, Buffer.from(screenshot.data, "base64"));

  let editorScreenshotPath = null;
  let mobileContentScreenshotPath = null;
  let bottomHoverScreenshotPath = null;
  let bottomHover = null;
  let scrollIsolation = null;
  if (viewport.width > 980) {
    scrollIsolation = await evaluate(`
      (async () => {
        const lists = [...document.querySelectorAll(".todo-list")];
        const before = lists.map((list) => list.scrollTop);
        lists[2].scrollTop = Math.min(140, lists[2].scrollHeight - lists[2].clientHeight);
        await new Promise((resolve) => setTimeout(resolve, 80));
        const after = lists.map((list) => list.scrollTop);
        lists[2].scrollTop = 0;
        return {
          firstUnchanged: after[0] === before[0],
          secondUnchanged: after[1] === before[1],
          thirdChanged: after[2] > before[2]
        };
      })()
    `);
    await evaluate(`document.querySelector(".todo.editing")?.scrollIntoView({ block: "start" })`);
    await delay(100);
    const editorScreenshot = await send("Page.captureScreenshot", {
      format: "png",
      fromSurface: true,
      captureBeyondViewport: false
    });
    editorScreenshotPath = path.join(outputDirectory, `${label}-${viewport.name}-editor.png`);
    writeFileSync(editorScreenshotPath, Buffer.from(editorScreenshot.data, "base64"));
    await evaluate(`document.querySelectorAll(".todo-list").forEach((list) => { list.scrollTop = 0; })`);

    const hoverTarget = await evaluate(`
      (async () => {
        const wait = (duration) => new Promise((resolve) => setTimeout(resolve, duration));
        const row = [...document.querySelectorAll(".todo:not(.editing)")].find((candidate) =>
          candidate.querySelector(".todo-text-button")?.textContent?.includes(
            "底部悬浮验证：这是一条会换成多行的长待办"
          )
        );
        const list = row?.closest(".todo-list");
        if (!row || !list) throw new Error("Bottom-hover todo was not found");
        const listRect = list.getBoundingClientRect();
        const rowRect = row.getBoundingClientRect();
        const desiredTop = listRect.bottom - 54;
        list.scrollTop = Math.max(0, list.scrollTop + rowRect.top - desiredTop);
        await wait(100);
        const nextListRect = list.getBoundingClientRect();
        const nextRowRect = row.getBoundingClientRect();
        return {
          x: Math.round(Math.min(nextRowRect.right - 20, nextRowRect.left + 90)),
          y: Math.round(Math.max(nextRowRect.top + 12, nextListRect.bottom - 24)),
          beforeHoverScrollTop: list.scrollTop
        };
      })()
    `);
    await send("Input.dispatchMouseEvent", {
      type: "mouseMoved",
      x: hoverTarget.x,
      y: hoverTarget.y
    });
    await delay(180);
    bottomHover = await evaluate(`
      (() => {
        const row = [...document.querySelectorAll(".todo:not(.editing)")].find((candidate) =>
          candidate.querySelector(".todo-text-button")?.textContent?.includes(
            "底部悬浮验证：这是一条会换成多行的长待办"
          )
        );
        const list = row?.closest(".todo-list");
        const meta = row?.querySelector(".todo-meta-row");
        const createdDate = row?.querySelector(".created-date");
        const copyIcon = row?.querySelector(".todo-text-button svg");
        if (!row || !list || !meta || !createdDate || !copyIcon) {
          throw new Error("Bottom-hover metadata was not rendered: " + JSON.stringify({
            row: Boolean(row),
            list: Boolean(list),
            meta: Boolean(meta),
            createdDate: Boolean(createdDate),
            copyIcon: Boolean(copyIcon)
          }));
        }
        const listRect = list.getBoundingClientRect();
        const rowRect = row.getBoundingClientRect();
        const metaRect = meta.getBoundingClientRect();
        const effectiveOpacity = (element) => {
          let opacity = 1;
          for (let current = element; current && current !== row.parentElement; current = current.parentElement) {
            opacity *= Number.parseFloat(getComputedStyle(current).opacity || "1");
          }
          return Math.round(opacity * 100) / 100;
        };
        const actionButtons = [...meta.querySelectorAll("button")];
        return {
          partiallyVisible: rowRect.top < listRect.bottom - 1 && rowRect.bottom > listRect.bottom + 1,
          rowHovered: row.matches(":hover"),
          metaStyle: meta.getAttribute("style") ?? "",
          scrollStable: list.scrollTop === ${hoverTarget.beforeHoverScrollTop},
          metaWithinList: metaRect.top >= listRect.top - 1 && metaRect.bottom <= listRect.bottom + 1,
          metaOpacity: effectiveOpacity(meta),
          createdDateOpacity: effectiveOpacity(createdDate),
          copyOpacity: effectiveOpacity(copyIcon),
          actionsInteractive: actionButtons.every((button) =>
            getComputedStyle(button).pointerEvents !== "none" &&
            button.getBoundingClientRect().width > 0 &&
            button.getBoundingClientRect().height > 0
          ),
          listTop: Math.round(listRect.top * 10) / 10,
          listBottom: Math.round(listRect.bottom * 10) / 10,
          rowTop: Math.round(rowRect.top * 10) / 10,
          rowBottom: Math.round(rowRect.bottom * 10) / 10,
          metaTop: Math.round(metaRect.top * 10) / 10,
          metaBottom: Math.round(metaRect.bottom * 10) / 10
        };
      })()
    `);
    const bottomHoverScreenshot = await send("Page.captureScreenshot", {
      format: "png",
      fromSurface: true,
      captureBeyondViewport: false
    });
    bottomHoverScreenshotPath = path.join(
      outputDirectory,
      `${label}-${viewport.name}-bottom-hover.png`
    );
    writeFileSync(bottomHoverScreenshotPath, Buffer.from(bottomHoverScreenshot.data, "base64"));
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 1, y: 1 });
    await evaluate(`document.querySelectorAll(".todo-list").forEach((list) => { list.scrollTop = 0; })`);
  } else {
    await evaluate(`document.querySelector(".todo")?.scrollIntoView({ block: "start" })`);
    await delay(100);
    const mobileContentScreenshot = await send("Page.captureScreenshot", {
      format: "png",
      fromSurface: true,
      captureBeyondViewport: false
    });
    mobileContentScreenshotPath = path.join(outputDirectory, `${label}-${viewport.name}-content.png`);
    writeFileSync(mobileContentScreenshotPath, Buffer.from(mobileContentScreenshot.data, "base64"));
  }

  reports.push({
    ...geometry,
    screenshotPath,
    editorScreenshotPath,
    mobileContentScreenshotPath,
    bottomHoverScreenshotPath,
    bottomHover,
    scrollIsolation
  });
}

await send("Emulation.clearDeviceMetricsOverride");
socket.close();

const failures = reports.flatMap((report) => {
  const clippedRows = report.rows.filter((row) => row.clipped || row.contentOutside);
  const issues = [];
  if (clippedRows.length > 0) issues.push(`${report.viewport.width}px: ${clippedRows.length} clipped rows`);
  if (report.overlaps.length > 0) issues.push(`${report.viewport.width}px: ${report.overlaps.length} overlaps`);
  const hiddenIcons = report.icons.filter((icon) =>
    !icon.rendered ||
    icon.width < 1 ||
    icon.height < 1 ||
    (icon.expectedVisible && (icon.effectiveOpacity < 0.35 || !icon.interactive)) ||
    (!icon.expectedVisible && icon.effectiveOpacity > 0.05) ||
    icon.outsideRow
  );
  if (hiddenIcons.length > 0) issues.push(`${report.viewport.width}px: ${hiddenIcons.length} hidden or clipped long-row icons`);
  if (report.bottomHover && !Object.values({
    partiallyVisible: report.bottomHover.partiallyVisible,
    scrollStable: report.bottomHover.scrollStable,
    metaWithinList: report.bottomHover.metaWithinList,
    metaVisible: report.bottomHover.metaOpacity >= 0.35,
    createdDateVisible: report.bottomHover.createdDateOpacity >= 0.35,
    copyVisible: report.bottomHover.copyOpacity >= 0.35,
    actionsInteractive: report.bottomHover.actionsInteractive
  }).every(Boolean)) {
    issues.push(`${report.viewport.width}px: bottom partially-visible todo did not reveal complete metadata`);
  }
  if (report.horizontalOverflow) issues.push(`${report.viewport.width}px: horizontal overflow`);
  if (report.scrollIsolation && !Object.values(report.scrollIsolation).every(Boolean)) {
    issues.push(`${report.viewport.width}px: priority scrolling is not isolated`);
  }
  return issues;
});

console.log(JSON.stringify({ label, failures, reports }, null, 2));
if (failures.length > 0) process.exitCode = 1;

function getJson(url) {
  return new Promise((resolve, reject) => {
    const request = get(url, (response) => {
      let body = "";
      response.setEncoding("utf8");
      response.on("data", (chunk) => {
        body += chunk;
      });
      response.on("end", () => {
        try {
          resolve(JSON.parse(body));
        } catch (error) {
          reject(error);
        }
      });
    });
    request.on("error", reject);
  });
}
