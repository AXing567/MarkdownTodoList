import { createHash, randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { basename } from "node:path";
import {
  createEmptyMarkdown,
  createCodexProjectMetadataLine,
  createCodexRunMetadataLine,
  createTodoMetadataLine,
  createTodoMarkdownLines,
  createTodoReviewMetadataLine,
  getTodoDateMetadata,
  normalizeTodoText,
  normalizeTrailingNewline,
  parseMarkdown,
  parseMarkdownWithLines,
  parseCodexProjects,
  parseCodexProjectMetadataLine,
  parseCodexRuns,
  parseCodexRunMetadataLine,
  parseTodoReviewMetadataLine,
  parseTodoReviews,
  type ParsedLine
} from "../shared/markdownFormat";
import {
  createNextRecurringMetadata,
  createNextScheduledTodoAfterSkip,
  normalizeTodoRecurrence,
  normalizeTodoRecurrenceSeries,
  reconcileScheduledRecurringTodos
} from "../shared/recurrence";
import { normalizeTodoTime } from "../shared/reminder";
import {
  PRIORITIES,
  type CodexProject,
  type CodexRunRecord,
  type CodexTaskTransition,
  type Priority,
  type TodoDateMetadata,
  type TodoItem,
  type TodoReminder,
  type TodoRecurrence,
  type TodoRecurrenceSeries,
  type TodoReviewRecord
} from "../shared/todoTypes";
import {
  applyCodexTaskTransition,
  CodexWorkflowError,
  normalizeCodexProject
} from "../shared/codexWorkflow";
import { AppError } from "./errors";

const anyHeadingPattern = /^#{1,6}\s+/;

export { createEmptyMarkdown, parseMarkdown };

export async function readTodoFile(filePath: string): Promise<TodoItem[]> {
  const content = await readFile(filePath, "utf8");
  const reconciled = reconcileScheduledContent(content);
  if (reconciled !== content) {
    await writeFile(filePath, reconciled, "utf8");
  }
  return parseMarkdown(reconciled);
}

export async function readTodoReviews(filePath: string): Promise<TodoReviewRecord[]> {
  return parseTodoReviews(await readFile(filePath, "utf8"));
}

export async function readCodexProjects(filePath: string): Promise<CodexProject[]> {
  return parseCodexProjects(await readFile(filePath, "utf8"));
}

export async function readCodexRuns(filePath: string): Promise<CodexRunRecord[]> {
  return parseCodexRuns(await readFile(filePath, "utf8"));
}

export async function saveTodoReviewToFile(
  filePath: string,
  review: TodoReviewRecord
): Promise<TodoReviewRecord[]> {
  const content = await readFile(filePath, "utf8");
  const reviews = [review, ...parseTodoReviews(content).filter((item) => item.id !== review.id)];
  const lines = content
    .replace(/\r\n/g, "\n")
    .split("\n")
    .filter((line) => !parseTodoReviewMetadataLine(line));
  let reviewsHeadingIndex = lines.findIndex((line) => line.trim() === "# Reviews");
  if (reviewsHeadingIndex < 0) {
    while (lines.length > 0 && (lines.at(-1) ?? "").trim() === "") lines.pop();
    lines.push("", "# Reviews");
    reviewsHeadingIndex = lines.length - 1;
  }
  lines.splice(
    reviewsHeadingIndex + 1,
    0,
    ...reviews.map((item) => createTodoReviewMetadataLine(item))
  );
  await writeFile(filePath, normalizeTrailingNewline(lines.join("\n")), "utf8");
  return reviews;
}

export async function saveCodexProjectToFile(
  filePath: string,
  projectValue: CodexProject
): Promise<CodexProject[]> {
  const project = normalizeCodexProject(projectValue);
  if (!project) {
    throw new AppError("INVALID_CODEX_PROJECT", "Codex 项目信息无效。");
  }
  const content = await readFile(filePath, "utf8");
  const projects = [
    project,
    ...parseCodexProjects(content).filter((item) => item.id !== project.id)
  ];
  const nextContent = replaceStandaloneMetadataSection(
    content,
    "# Codex Projects",
    (line) => Boolean(parseCodexProjectMetadataLine(line)),
    projects.map(createCodexProjectMetadataLine)
  );
  await writeFile(filePath, nextContent, "utf8");
  return projects;
}

export async function transitionCodexTaskInFile(
  filePath: string,
  todoId: string,
  transition: CodexTaskTransition
): Promise<void> {
  const content = await readFile(filePath, "utf8");
  const parsed = parseMarkdownWithLines(content);
  const todo = requireTodo(parsed.todos, todoId);
  try {
    const result = applyCodexTaskTransition(
      todo,
      parsed.codexProjects,
      parsed.codexRuns,
      transition
    );
    let nextContent = replaceTodoStatePreservingContent(
      parsed.lines,
      todo,
      result.todo
    );
    if (result.todo.completed && !todo.completed && result.todo.completedAt) {
      const nextMetadata = createNextRecurringMetadata(todo, result.todo.completedAt);
      if (
        nextMetadata?.recurrenceKey &&
        !parseMarkdown(nextContent).some(
          (item) => item.recurrenceKey === nextMetadata.recurrenceKey
        )
      ) {
        nextContent = insertTodo(
          nextContent,
          todo.priority,
          todo.text,
          nextMetadata,
          todo.parentId
        );
      }
    }
    nextContent = replaceStandaloneMetadataSection(
      nextContent,
      "# Codex Runs",
      (line) => Boolean(parseCodexRunMetadataLine(line)),
      result.runs.map(createCodexRunMetadataLine)
    );
    await writeFile(filePath, reconcileScheduledContent(nextContent), "utf8");
  } catch (error) {
    if (error instanceof CodexWorkflowError) {
      throw new AppError(error.code, error.message);
    }
    throw error;
  }
}

export async function ensureTodoFile(filePath: string): Promise<void> {
  await writeFile(filePath, createEmptyMarkdown(), { flag: "wx", encoding: "utf8" });
}

export async function addTodoToFile(
  filePath: string,
  priority: Priority,
  text: string,
  metadata: TodoDateMetadata = {},
  parentId?: string
): Promise<TodoItem[]> {
  const normalizedText = normalizeText(text);
  const normalizedMetadata = getTodoDateMetadata(metadata);
  if (metadata.recurrence && !normalizedMetadata.recurrence) {
    throw new AppError("INVALID_RECURRENCE", "重复规则无效。");
  }
  if (metadata.reminder && !normalizedMetadata.reminder) {
    throw new AppError("INVALID_REMINDER", "提醒规则无效。");
  }
  if (metadata.dueTime && !normalizedMetadata.dueTime) {
    throw new AppError("INVALID_REMINDER", "截止时间无效。");
  }
  const content = await readFile(filePath, "utf8").catch(() => createEmptyMarkdown());
  const nextContent = reconcileScheduledContent(
    insertTodo(content, priority, normalizedText, normalizedMetadata, parentId)
  );
  await writeFile(filePath, nextContent, "utf8");
  return parseMarkdown(nextContent);
}

export async function setTodoCompletedInFile(
  filePath: string,
  todoId: string,
  completed: boolean,
  completedAt?: string | null
): Promise<TodoItem[]> {
  const content = await readFile(filePath, "utf8");
  const parsed = parseMarkdownWithLines(content);
  const todo = requireTodo(parsed.todos, todoId);
  const wasCompleted = todo.completed;
  const metadata = getTodoDateMetadata(todo);
  if (completed) {
    const nextCompletedAt = completedAt ?? todo.completedAt;
    if (nextCompletedAt) metadata.completedAt = nextCompletedAt;
  } else {
    delete metadata.completedAt;
  }

  let nextContent = replaceTodoBlock(parsed.lines, todo, completed, todo.text, metadata);
  if (completed && !wasCompleted && metadata.completedAt) {
    const nextMetadata = createNextRecurringMetadata(todo, metadata.completedAt);
    if (
      nextMetadata?.recurrenceKey &&
      !parseMarkdown(nextContent).some((item) => item.recurrenceKey === nextMetadata.recurrenceKey)
    ) {
      nextContent = insertTodo(
        nextContent,
        todo.priority,
        todo.text,
        nextMetadata,
        todo.parentId
      );
    }
  }
  const reconciledContent = reconcileScheduledContent(nextContent);
  await writeFile(filePath, reconciledContent, "utf8");
  return parseMarkdown(reconciledContent);
}

export async function updateTodoTextInFile(
  filePath: string,
  todoId: string,
  text: string,
  dueDate?: string | null,
  recurrence?: TodoRecurrence | null,
  reminder?: TodoReminder | null,
  recurrenceSeries?: TodoRecurrenceSeries | null,
  dueTime?: string | null
): Promise<TodoItem[]> {
  const normalizedText = normalizeText(text);
  const originalContent = await readFile(filePath, "utf8");
  const originalTodo = requireTodo(parseMarkdown(originalContent), todoId);
  const content = prepareRecurringSeriesUpdate(
    originalContent,
    originalTodo,
    recurrenceSeries
  );
  const parsed = parseMarkdownWithLines(content);
  const todo =
    (originalTodo.recurrenceKey
      ? parsed.todos.find((item) => item.recurrenceKey === originalTodo.recurrenceKey)
      : undefined) ?? requireTodo(parsed.todos, todoId);
  const metadata = getTodoDateMetadata(todo);
  if (dueDate !== undefined) {
    if (dueDate) metadata.dueDate = dueDate;
    else {
      delete metadata.dueDate;
      delete metadata.dueTime;
      delete metadata.reminder;
    }
  }
  if (dueTime !== undefined) {
    if (dueTime === null) {
      delete metadata.dueTime;
    } else {
      const normalizedDueTime = normalizeTodoTime(dueTime);
      if (!metadata.dueDate || !normalizedDueTime) {
        throw new AppError("INVALID_REMINDER", "截止时间无效。");
      }
      metadata.dueTime = normalizedDueTime;
    }
  }
  if (recurrence !== undefined) {
    if (recurrence === null) {
      delete metadata.recurrence;
    } else {
      const normalizedRecurrence = normalizeTodoRecurrence(recurrence);
      if (!normalizedRecurrence) {
        throw new AppError("INVALID_RECURRENCE", "重复规则无效。");
      }
      metadata.recurrence = normalizedRecurrence;
    }
  }
  if (recurrenceSeries !== undefined) {
    if (recurrenceSeries === null) {
      delete metadata.recurrenceSeries;
      delete metadata.recurrenceKey;
    } else {
      const normalizedSeries = normalizeTodoRecurrenceSeries(recurrenceSeries);
      if (!normalizedSeries) {
        throw new AppError("INVALID_RECURRENCE", "重复系列无效。");
      }
      metadata.recurrenceSeries = normalizedSeries;
      metadata.recurrenceKey = `${normalizedSeries.id}:${normalizedSeries.occurrenceDate}`;
    }
  }
  if (reminder !== undefined) {
    if (reminder === null) {
      delete metadata.reminder;
    } else {
      if (!metadata.dueDate) {
        throw new AppError("INVALID_REMINDER", "请先设置截止日期。");
      }
      const normalizedReminder = getTodoDateMetadata({
        dueDate: metadata.dueDate,
        reminder
      }).reminder;
      if (!normalizedReminder) {
        throw new AppError("INVALID_REMINDER", "提醒规则无效。");
      }
      metadata.reminder = normalizedReminder;
    }
  }

  const nextContent = reconcileScheduledContent(
    replaceTodoBlock(parsed.lines, todo, todo.completed, normalizedText, metadata)
  );
  await writeFile(filePath, nextContent, "utf8");
  return parseMarkdown(nextContent);
}

export async function deleteTodoFromFile(filePath: string, todoId: string): Promise<TodoItem[]> {
  const content = await readFile(filePath, "utf8");
  const parsed = parseMarkdownWithLines(content);
  const todo = requireTodo(parsed.todos, todoId);
  const idsToDelete = collectDescendantIds(parsed.todos, todoId);
  const updatedSeriesMetadata = new Map<string, TodoDateMetadata>();
  if (todo.recurrenceSeries) {
    for (const item of parsed.todos) {
      if (
        idsToDelete.has(item.id) ||
        item.recurrenceSeries?.id !== todo.recurrenceSeries.id ||
        !item.recurrence?.weekdays?.length
      ) {
        continue;
      }
      const metadata = getTodoDateMetadata(item);
      metadata.recurrence = {
        ...item.recurrence,
        skippedDates: [
          ...new Set([
            ...(item.recurrence.skippedDates ?? []),
            todo.recurrenceSeries.occurrenceDate
          ])
        ].sort()
      };
      updatedSeriesMetadata.set(item.id, metadata);
    }
  }
  const nextLines = parsed.lines
    .filter((line) => !line.todoId || !idsToDelete.has(line.todoId))
    .map((line) => {
      const metadata = line.todoId ? updatedSeriesMetadata.get(line.todoId) : undefined;
      if (!metadata || line.todoLinePart !== "metadata") return line.raw;
      const metadataLine = createTodoMetadataLine(metadata);
      return metadataLine ? `${line.indent}${metadataLine}` : line.raw;
    });
  let nextContent = normalizeTrailingNewline(nextLines.join("\n"));
  if (
    todo.recurrenceSeries &&
    !parsed.todos.some(
      (item) =>
        !idsToDelete.has(item.id) && item.recurrenceSeries?.id === todo.recurrenceSeries?.id
    )
  ) {
    const successor = createNextScheduledTodoAfterSkip(todo);
    if (successor) {
      nextContent = insertTodo(
        nextContent,
        successor.priority,
        successor.text,
        getTodoDateMetadata(successor),
        successor.parentId
      );
    }
  }
  nextContent = reconcileScheduledContent(nextContent);
  await writeFile(filePath, nextContent, "utf8");
  return parseMarkdown(nextContent);
}

export async function reorderTodoInFile(
  filePath: string,
  todoId: string,
  targetTodoId: string
): Promise<TodoItem[]> {
  if (todoId === targetTodoId) return readTodoFile(filePath);

  const content = await readFile(filePath, "utf8");
  const parsed = parseMarkdownWithLines(content);
  const todo = requireTodo(parsed.todos, todoId);
  const targetTodo = requireTodo(parsed.todos, targetTodoId);
  if (todo.priority !== targetTodo.priority || todo.parentId !== targetTodo.parentId) {
    throw new AppError("TODO_NOT_FOUND", "没有找到对应的待办事项。");
  }

  const movingIds = collectDescendantIds(parsed.todos, todoId);
  const todoBlock = parsed.lines
    .filter((line) => line.todoId && movingIds.has(line.todoId))
    .map((line) => line.raw);
  const linesWithoutTodo = parsed.lines.filter(
    (line) => !line.todoId || !movingIds.has(line.todoId)
  );
  const targetIndex = linesWithoutTodo.findIndex(
    (line) => line.todoId === targetTodoId && line.todoLinePart === "task"
  );
  if (targetIndex < 0) {
    throw new AppError("TODO_NOT_FOUND", "没有找到对应的待办事项。");
  }

  const nextLines = linesWithoutTodo.map((line) => line.raw);
  nextLines.splice(targetIndex, 0, ...todoBlock);
  const nextContent = normalizeTrailingNewline(nextLines.join("\n"));
  await writeFile(filePath, nextContent, "utf8");
  return parseMarkdown(nextContent);
}

export async function moveTodoInFile(
  filePath: string,
  todoId: string,
  targetPriority: Priority,
  targetTodoId?: string
): Promise<TodoItem[]> {
  const content = ensurePrioritySections(await readFile(filePath, "utf8"));
  const parsed = parseMarkdownWithLines(content);
  const todo = requireTodo(parsed.todos, todoId);
  if (todo.parentId) {
    throw new AppError("INVALID_TODO_MOVE", "子待办需要跟随父待办移动。");
  }

  const movingIds = collectDescendantIds(parsed.todos, todoId);
  const targetTodo = targetTodoId ? requireTodo(parsed.todos, targetTodoId) : null;
  if (
    targetTodo &&
    (movingIds.has(targetTodo.id) || targetTodo.parentId || targetTodo.priority !== targetPriority)
  ) {
    throw new AppError("INVALID_TODO_MOVE", "目标位置不支持这次移动。");
  }

  const movingLines = parsed.lines
    .filter((line) => line.todoId && movingIds.has(line.todoId))
    .map((line) => line.raw);
  const remainingLines = parsed.lines.filter(
    (line) => !line.todoId || !movingIds.has(line.todoId)
  );

  let insertAt = -1;
  if (targetTodo) {
    insertAt = remainingLines.findIndex(
      (line) => line.todoId === targetTodo.id && line.todoLinePart === "task"
    );
  } else {
    const headingIndex = remainingLines.findIndex(
      (line) => line.raw.trim() === `# ${targetPriority}`
    );
    if (headingIndex >= 0) {
      insertAt = remainingLines.length;
      for (let index = headingIndex + 1; index < remainingLines.length; index += 1) {
        if (anyHeadingPattern.test(remainingLines[index]?.raw ?? "")) {
          insertAt = index;
          break;
        }
      }
      while (
        insertAt > headingIndex + 1 &&
        (remainingLines[insertAt - 1]?.raw ?? "").trim() === ""
      ) {
        insertAt -= 1;
      }
    }
  }

  if (insertAt < 0) {
    throw new AppError("INVALID_TODO_MOVE", "没有找到目标优先级位置。");
  }

  const nextLines = remainingLines.map((line) => line.raw);
  nextLines.splice(insertAt, 0, ...movingLines);
  const nextContent = normalizeTrailingNewline(nextLines.join("\n"));
  await writeFile(filePath, nextContent, "utf8");
  return parseMarkdown(nextContent);
}

function replaceTodoStatePreservingContent(
  lines: ParsedLine[],
  previousTodo: TodoItem,
  nextTodo: TodoItem
): string {
  const metadataLine = createTodoMetadataLine(getTodoDateMetadata(nextTodo));
  if (!metadataLine) {
    throw new AppError("INVALID_CODEX_WORKFLOW", "Codex 待办状态无法保存。");
  }
  const nextLines: string[] = [];
  let foundTask = false;
  let replacedMetadata = false;
  let lastTodoLineIndex = -1;

  for (const line of lines) {
    if (line.todoId !== previousTodo.id) {
      nextLines.push(line.raw);
      continue;
    }
    lastTodoLineIndex = nextLines.length;
    if (line.todoLinePart === "task") {
      foundTask = true;
      const marker = nextTodo.completed ? "x" : " ";
      nextLines.push(line.raw.replace(/^(\s*-\s+\[)[ xX](\])/, `$1${marker}$2`));
      continue;
    }
    if (line.todoLinePart === "metadata") {
      if (!replacedMetadata) {
        nextLines.push(`${line.indent}${metadataLine}`);
        replacedMetadata = true;
      }
      continue;
    }
    nextLines.push(line.raw);
  }

  if (!foundTask) {
    throw new AppError("TODO_NOT_FOUND", "没有找到对应的待办事项。");
  }
  if (!replacedMetadata) {
    const taskLine = lines.find(
      (line) => line.todoId === previousTodo.id && line.todoLinePart === "task"
    );
    nextLines.splice(lastTodoLineIndex + 1, 0, `${taskLine?.indent ?? ""}${metadataLine}`);
  }
  return normalizeTrailingNewline(nextLines.join("\n"));
}

function replaceStandaloneMetadataSection(
  content: string,
  heading: string,
  isMetadataLine: (line: string) => boolean,
  metadataLines: string[]
): string {
  const lines = content
    .replace(/\r\n/g, "\n")
    .split("\n")
    .filter((line) => !isMetadataLine(line));
  let headingIndex = lines.findIndex((line) => line.trim() === heading);
  if (headingIndex < 0) {
    while (lines.length > 0 && (lines.at(-1) ?? "").trim() === "") lines.pop();
    lines.push("", heading);
    headingIndex = lines.length - 1;
  }
  lines.splice(headingIndex + 1, 0, ...metadataLines);
  return normalizeTrailingNewline(lines.join("\n"));
}

function replaceTodoBlock(
  lines: ParsedLine[],
  todo: TodoItem,
  completed: boolean,
  text: string,
  metadata: TodoDateMetadata
): string {
  let replaced = false;
  const nextLines = lines.flatMap((line) => {
    if (line.todoId !== todo.id) return [line.raw];
    if (line.todoLinePart !== "task") return [];
    replaced = true;
    return createTodoMarkdownLines(completed ? "x" : " ", text, line.indent, metadata);
  });
  if (!replaced) throw new AppError("TODO_NOT_FOUND", "没有找到对应的待办事项。");
  return normalizeTrailingNewline(nextLines.join("\n"));
}

function insertTodo(
  content: string,
  priority: Priority,
  text: string,
  metadata: TodoDateMetadata,
  parentId?: string
): string {
  const normalizedContent = ensurePrioritySections(content);
  const parsed = parseMarkdownWithLines(normalizedContent);
  const nextLines = parsed.lines.map((line) => line.raw);

  if (parentId) {
    const parent = requireTodo(parsed.todos, parentId);
    if (parent.priority !== priority) {
      throw new AppError("TODO_NOT_FOUND", "父待办与子待办必须属于同一优先级。");
    }
    const descendantIds = collectDescendantIds(parsed.todos, parentId);
    let insertAt = -1;
    for (let index = parsed.lines.length - 1; index >= 0; index -= 1) {
      const line = parsed.lines[index];
      if (line?.todoId && descendantIds.has(line.todoId)) {
        insertAt = index + 1;
        break;
      }
    }
    const parentTaskLine = parsed.lines.find(
      (line) => line.todoId === parentId && line.todoLinePart === "task"
    );
    if (insertAt < 0 || !parentTaskLine) {
      throw new AppError("TODO_NOT_FOUND", "没有找到父待办事项。");
    }
    nextLines.splice(
      insertAt,
      0,
      ...createTodoMarkdownLines(" ", text, `${parentTaskLine.indent}  `, metadata)
    );
    return normalizeTrailingNewline(nextLines.join("\n"));
  }

  const headingIndex = nextLines.findIndex((line) => line.trim() === `# ${priority}`);
  if (headingIndex < 0) {
    throw new AppError("PRIORITY_SECTION_MISSING", `Markdown 缺少 # ${priority} 分区。`);
  }
  let insertAt = nextLines.length;
  for (let index = headingIndex + 1; index < nextLines.length; index += 1) {
    if (anyHeadingPattern.test(nextLines[index] ?? "")) {
      insertAt = index;
      break;
    }
  }
  while (insertAt > headingIndex + 1 && (nextLines[insertAt - 1] ?? "").trim() === "") {
    insertAt -= 1;
  }
  nextLines.splice(insertAt, 0, ...createTodoMarkdownLines(" ", text, "", metadata));
  return normalizeTrailingNewline(nextLines.join("\n"));
}

function ensurePrioritySections(content: string): string {
  const normalizedContent = normalizeTrailingNewline(content.replace(/\r\n/g, "\n"));
  const existingLines = normalizedContent.split("\n");
  const missingSections = PRIORITIES.filter(
    (priority) => !existingLines.some((line) => line.trim() === `# ${priority}`)
  );
  if (missingSections.length === 0) return normalizedContent;
  const suffix = missingSections.map((priority) => `# ${priority}\n`).join("\n");
  return normalizeTrailingNewline(`${normalizedContent}\n${suffix}`);
}

function collectDescendantIds(todos: TodoItem[], todoId: string): Set<string> {
  const ids = new Set([todoId]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const todo of todos) {
      if (todo.parentId && ids.has(todo.parentId) && !ids.has(todo.id)) {
        ids.add(todo.id);
        changed = true;
      }
    }
  }
  return ids;
}

function requireTodo(todos: TodoItem[], todoId: string): TodoItem {
  const todo = todos.find((item) => item.id === todoId);
  if (!todo) throw new AppError("TODO_NOT_FOUND", "没有找到对应的待办事项。");
  return todo;
}

function normalizeText(text: string): string {
  try {
    return normalizeTodoText(text);
  } catch {
    throw new AppError("EMPTY_TODO", "待办内容不能为空。");
  }
}

function reconcileScheduledContent(content: string, now = new Date()): string {
  const parsed = parseMarkdownWithLines(content);
  const result = reconcileScheduledRecurringTodos(parsed.todos, now);
  if (result.created.length === 0 && result.removedTodoIds.length === 0) return content;

  const removedTodoIds = new Set(result.removedTodoIds);
  let nextContent = result.removedTodoIds.length > 0
    ? normalizeTrailingNewline(
        parsed.lines
          .filter((line) => !line.todoId || !removedTodoIds.has(line.todoId))
          .map((line) => line.raw)
          .join("\n")
      )
    : content;
  for (const todo of result.created) {
    nextContent = insertTodo(
      nextContent,
      todo.priority,
      todo.text,
      getTodoDateMetadata(todo),
      todo.parentId
    );
  }
  return nextContent;
}

function prepareRecurringSeriesUpdate(
  content: string,
  source: TodoItem,
  nextSeries: TodoRecurrenceSeries | null | undefined
): string {
  if (nextSeries === undefined || !source.recurrenceSeries) return content;
  const parsed = parseMarkdownWithLines(content);
  const idsToRemove = new Set<string>();
  for (const todo of parsed.todos) {
    if (
      todo.id !== source.id &&
      todo.recurrenceSeries?.id === source.recurrenceSeries.id &&
      !todo.completed &&
      todo.recurrenceSeries.occurrenceDate > source.recurrenceSeries.occurrenceDate
    ) {
      for (const id of collectDescendantIds(parsed.todos, todo.id)) idsToRemove.add(id);
    }
  }

  const stoppedMetadata = new Map<string, TodoDateMetadata>();
  if (nextSeries === null) {
    for (const todo of parsed.todos) {
      if (
        todo.id === source.id ||
        idsToRemove.has(todo.id) ||
        todo.recurrenceSeries?.id !== source.recurrenceSeries.id
      ) {
        continue;
      }
      const metadata = getTodoDateMetadata(todo);
      delete metadata.recurrence;
      delete metadata.recurrenceSeries;
      delete metadata.recurrenceKey;
      stoppedMetadata.set(todo.id, metadata);
    }
  }

  const lines = parsed.lines
    .filter((line) => !line.todoId || !idsToRemove.has(line.todoId))
    .map((line) => {
      const metadata = line.todoId ? stoppedMetadata.get(line.todoId) : undefined;
      if (!metadata || line.todoLinePart !== "metadata") return line.raw;
      const metadataLine = createTodoMetadataLine(metadata);
      return metadataLine ? `${line.indent}${metadataLine}` : "";
    });
  return normalizeTrailingNewline(lines.join("\n"));
}

export function createUntitledFileName(name: string): string {
  const safeName = name
    .trim()
    .split("")
    .map((char) => (isSafeFileNameChar(char) ? char : "-"))
    .join("")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 80);
  return `${safeName || `todolist-${randomUUID().slice(0, 8)}`}.md`;
}

function isSafeFileNameChar(char: string): boolean {
  const forbiddenChars = new Set(["<", ">", ":", "\"", "/", "\\", "|", "?", "*"]);
  return !forbiddenChars.has(char) && char.charCodeAt(0) >= 32;
}

export function deriveDefaultName(filePath: string): string {
  return basename(filePath, ".md");
}

export function createListId(filePath: string): string {
  return createHash("sha256").update(filePath).digest("hex").slice(0, 16);
}
