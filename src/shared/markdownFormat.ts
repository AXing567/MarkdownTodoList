import {
  PRIORITIES,
  type CodexProject,
  type CodexRunRecord,
  type Priority,
  type TodoDateMetadata,
  type TodoItem,
  type TodoReviewRecord
} from "./todoTypes";
import {
  normalizeCodexProject,
  normalizeCodexRunRecord,
  normalizeCodexTaskWorkflow
} from "./codexWorkflow";
import { normalizeTodoRecurrence, normalizeTodoRecurrenceSeries } from "./recurrence";
import { normalizeTodoReminder, normalizeTodoTime } from "./reminder";

export type ParsedLine = {
  raw: string;
  priority: Priority | null;
  todoId: string | null;
  todoLinePart: "task" | "continuation" | "metadata" | null;
  indent: string;
};

export type ParsedMarkdown = {
  lines: ParsedLine[];
  todos: TodoItem[];
  reviews: TodoReviewRecord[];
  codexProjects: CodexProject[];
  codexRuns: CodexRunRecord[];
};

type TodoStackEntry = {
  id: string;
  indentLength: number;
};

const headingPattern = /^#\s+(P[0-2])\s*$/;
const anyHeadingPattern = /^#{1,6}\s+/;
const todoPattern = /^(\s*)-\s+\[([ xX])]\s+(.*)$/;
const continuationPattern = /^(\s+)(.*)$/;
const metadataPattern = /^(\s*)<!--\s*todo-meta:\s*(\{.*\})\s*-->\s*$/;
const reviewMetadataPattern = /^<!--\s*todo-review:\s*(\{.*\})\s*-->\s*$/;
const codexProjectMetadataPattern = /^<!--\s*codex-project:\s*(\{.*\})\s*-->\s*$/;
const codexRunMetadataPattern = /^<!--\s*codex-run:\s*(\{.*\})\s*-->\s*$/;
const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const dateTimePattern = /^\d{4}-\d{2}-\d{2}T.+$/;

export function createEmptyMarkdown(): string {
  return PRIORITIES.map((priority) => `# ${priority}\n`).join("\n").trimEnd() + "\n";
}

export function parseMarkdown(content: string): TodoItem[] {
  return parseMarkdownWithLines(content).todos;
}

export function renderMarkdown(
  todos: TodoItem[],
  reviews: TodoReviewRecord[] = [],
  codexProjects: CodexProject[] = [],
  codexRuns: CodexRunRecord[] = []
): string {
  const lines: string[] = [];
  for (const priority of PRIORITIES) {
    lines.push(`# ${priority}`);
    const priorityTodos = todos.filter((todo) => todo.priority === priority);
    const ids = new Set(priorityTodos.map((todo) => todo.id));
    const childrenByParent = new Map<string, TodoItem[]>();
    for (const todo of priorityTodos) {
      if (todo.parentId && ids.has(todo.parentId)) {
        const children = childrenByParent.get(todo.parentId) ?? [];
        children.push(todo);
        childrenByParent.set(todo.parentId, children);
      }
    }

    const visited = new Set<string>();
    const renderTodo = (todo: TodoItem, depth: number): void => {
      if (visited.has(todo.id)) {
        return;
      }
      visited.add(todo.id);
      const indent = "  ".repeat(depth);
      lines.push(...createTodoMarkdownLines(todo.completed ? "x" : " ", todo.text, indent, todo));
      for (const child of childrenByParent.get(todo.id) ?? []) {
        renderTodo(child, depth + 1);
      }
    };

    for (const todo of priorityTodos.filter((item) => !item.parentId || !ids.has(item.parentId))) {
      renderTodo(todo, 0);
    }
    for (const todo of priorityTodos) {
      renderTodo(todo, 0);
    }
    lines.push("");
  }

  if (reviews.length > 0) {
    lines.push("# Reviews");
    for (const review of reviews) {
      lines.push(createTodoReviewMetadataLine(review));
    }
    lines.push("");
  }

  if (codexProjects.length > 0) {
    lines.push("# Codex Projects");
    for (const project of codexProjects) {
      lines.push(createCodexProjectMetadataLine(project));
    }
    lines.push("");
  }

  if (codexRuns.length > 0) {
    lines.push("# Codex Runs");
    for (const run of codexRuns) {
      lines.push(createCodexRunMetadataLine(run));
    }
    lines.push("");
  }

  return normalizeTrailingNewline(lines.join("\n"));
}

export function parseTodoReviews(content: string): TodoReviewRecord[] {
  return content
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map(parseTodoReviewMetadataLine)
    .filter((review): review is TodoReviewRecord => review !== null);
}

export function parseCodexProjects(content: string): CodexProject[] {
  return content
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map(parseCodexProjectMetadataLine)
    .filter((project): project is CodexProject => project !== null);
}

export function parseCodexRuns(content: string): CodexRunRecord[] {
  return content
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map(parseCodexRunMetadataLine)
    .filter((run): run is CodexRunRecord => run !== null);
}

export function normalizeTodoText(text: string): string {
  const normalized = text
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => line.trim().replace(/\s+/g, " "))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (!normalized) {
    throw new Error("EMPTY_TODO");
  }

  return normalized;
}

export function createTodoMarkdownLines(
  completedMark: string,
  text: string,
  indent = "",
  metadata: TodoDateMetadata = {}
): string[] {
  const [firstLine = "", ...restLines] = text.split("\n");
  const lines = [
    `${indent}- [${completedMark}] ${firstLine}`,
    ...restLines.map((line) => `${indent}  ${line}`)
  ];
  const metadataLine = createTodoMetadataLine(metadata);
  if (metadataLine) {
    lines.push(`${indent}${metadataLine}`);
  }

  return lines;
}

export function parseMarkdownWithLines(content: string): ParsedMarkdown {
  const sourceLines = content.replace(/\r\n/g, "\n").split("\n");
  const lines: ParsedLine[] = [];
  const todos: TodoItem[] = [];
  const reviews: TodoReviewRecord[] = [];
  const codexProjects: CodexProject[] = [];
  const codexRuns: CodexRunRecord[] = [];
  const todoStack: TodoStackEntry[] = [];
  const occurrenceByStableKey = new Map<string, number>();
  let currentPriority: Priority | null = null;

  for (let index = 0; index < sourceLines.length; index += 1) {
    const raw = sourceLines[index] ?? "";
    const headingMatch = raw.match(headingPattern);
    if (headingMatch?.[1] && isPriority(headingMatch[1])) {
      currentPriority = headingMatch[1];
      todoStack.length = 0;
      lines.push({ raw, priority: currentPriority, todoId: null, todoLinePart: null, indent: "" });
      continue;
    }

    if (anyHeadingPattern.test(raw)) {
      currentPriority = null;
      todoStack.length = 0;
      lines.push({ raw, priority: null, todoId: null, todoLinePart: null, indent: "" });
      continue;
    }

    const review = parseTodoReviewMetadataLine(raw);
    if (review) {
      reviews.push(review);
      lines.push({ raw, priority: null, todoId: null, todoLinePart: null, indent: "" });
      continue;
    }

    const codexProject = parseCodexProjectMetadataLine(raw);
    if (codexProject) {
      codexProjects.push(codexProject);
      lines.push({ raw, priority: null, todoId: null, todoLinePart: null, indent: "" });
      continue;
    }

    const codexRun = parseCodexRunMetadataLine(raw);
    if (codexRun) {
      codexRuns.push(codexRun);
      lines.push({ raw, priority: null, todoId: null, todoLinePart: null, indent: "" });
      continue;
    }

    const todoMatch = raw.match(todoPattern);
    if (todoMatch && currentPriority) {
      const indent = todoMatch[1] ?? "";
      const indentLength = indent.length;
      while ((todoStack.at(-1)?.indentLength ?? -1) >= indentLength) {
        todoStack.pop();
      }
      const parentId = todoStack.at(-1)?.id;
      const textLines = [todoMatch[3]?.trim() ?? ""];
      for (let nextIndex = index + 1; nextIndex < sourceLines.length; nextIndex += 1) {
        const nextRaw = sourceLines[nextIndex] ?? "";
        if (todoPattern.test(nextRaw) || metadataPattern.test(nextRaw)) {
          break;
        }
        const continuationMatch = nextRaw.match(continuationPattern);
        const continuationIndent = continuationMatch?.[1]?.length ?? 0;
        if (!continuationMatch || continuationIndent < indentLength + 2) {
          break;
        }
        textLines.push(nextRaw.slice(indentLength + 2).trimEnd());
      }

      const text = textLines.join("\n");
      const stableKey = `${currentPriority}:${parentId ?? "root"}:${text}`;
      const occurrence = occurrenceByStableKey.get(stableKey) ?? 0;
      occurrenceByStableKey.set(stableKey, occurrence + 1);
      const todoId = createStableTodoId(currentPriority, `${parentId ?? "root"}:${text}`, occurrence);
      const todo: TodoItem = {
        id: todoId,
        priority: currentPriority,
        text,
        completed: (todoMatch[2] ?? " ").toLowerCase() === "x"
      };
      if (parentId) {
        todo.parentId = parentId;
      }
      todos.push(todo);
      todoStack.push({ id: todoId, indentLength });
      lines.push({ raw, priority: currentPriority, todoId, todoLinePart: "task", indent });
      continue;
    }

    const metadataMatch = raw.match(metadataPattern);
    if (metadataMatch && currentPriority) {
      const indent = metadataMatch[1] ?? "";
      const owner = findStackEntry(todoStack, indent.length, true);
      const metadata = parseTodoMetadataLine(raw);
      const todo = owner ? todos.find((item) => item.id === owner.id) : undefined;
      if (metadata && todo) {
        Object.assign(todo, metadata);
      }
      lines.push({
        raw,
        priority: currentPriority,
        todoId: todo?.id ?? null,
        todoLinePart: todo ? "metadata" : null,
        indent
      });
      continue;
    }

    const continuationMatch = raw.match(continuationPattern);
    if (continuationMatch && currentPriority) {
      const indent = continuationMatch[1] ?? "";
      const owner = findStackEntry(todoStack, indent.length - 2, false);
      lines.push({
        raw,
        priority: currentPriority,
        todoId: owner?.id ?? null,
        todoLinePart: owner ? "continuation" : null,
        indent
      });
      continue;
    }

    lines.push({ raw, priority: currentPriority, todoId: null, todoLinePart: null, indent: "" });
  }

  return { lines, todos, reviews, codexProjects, codexRuns };
}

export function normalizeTrailingNewline(content: string): string {
  return content.replace(/\s*$/u, "\n");
}

export function isPriority(value: string): value is Priority {
  return PRIORITIES.includes(value as Priority);
}

export function createStableTodoId(priority: Priority, text: string, occurrence: number): string {
  return `${hashString(`${priority}:${text}:${occurrence}`, 0x811c9dc5)}${hashString(
    `${occurrence}:${text}:${priority}`,
    0x9e3779b9
  )}`.slice(0, 16);
}

export function createTodoMetadataLine(metadata: TodoDateMetadata): string | null {
  const normalizedMetadata = getTodoDateMetadata(metadata);
  if (!hasTodoDateMetadata(normalizedMetadata)) {
    return null;
  }

  return `<!-- todo-meta: ${JSON.stringify(normalizedMetadata)} -->`;
}

export function parseTodoMetadataLine(raw: string): TodoDateMetadata | null {
  const metadataMatch = raw.match(metadataPattern);
  if (!metadataMatch?.[2]) {
    return null;
  }

  try {
    const parsed = JSON.parse(metadataMatch[2]) as Record<string, unknown>;
    const metadata = normalizeTodoDateMetadata(parsed);
    return hasTodoDateMetadata(metadata) ? metadata : null;
  } catch {
    return null;
  }
}

export function getTodoDateMetadata(metadata: TodoDateMetadata): TodoDateMetadata {
  return normalizeTodoDateMetadata(metadata);
}

export function hasTodoDateMetadata(metadata: TodoDateMetadata): boolean {
  return Boolean(
    metadata.createdAt ||
      metadata.completedAt ||
      metadata.dueDate ||
      metadata.dueTime ||
      metadata.recurrence ||
      metadata.recurrenceSeries ||
      metadata.recurrenceKey ||
      metadata.reminder ||
      metadata.codex
  );
}

export function createTodoReviewMetadataLine(review: TodoReviewRecord): string {
  return `<!-- todo-review: ${JSON.stringify(normalizeTodoReviewRecord(review))} -->`;
}

export function parseTodoReviewMetadataLine(raw: string): TodoReviewRecord | null {
  const match = raw.match(reviewMetadataPattern);
  if (!match?.[1]) return null;
  try {
    return normalizeTodoReviewRecord(JSON.parse(match[1]) as Record<string, unknown>);
  } catch {
    return null;
  }
}

export function createCodexProjectMetadataLine(project: CodexProject): string {
  const normalized = normalizeCodexProject(project);
  if (!normalized) throw new Error("INVALID_CODEX_PROJECT");
  return `<!-- codex-project: ${JSON.stringify(normalized)} -->`;
}

export function parseCodexProjectMetadataLine(raw: string): CodexProject | null {
  const match = raw.match(codexProjectMetadataPattern);
  if (!match?.[1]) return null;
  try {
    return normalizeCodexProject(JSON.parse(match[1]));
  } catch {
    return null;
  }
}

export function createCodexRunMetadataLine(run: CodexRunRecord): string {
  const normalized = normalizeCodexRunRecord(run);
  if (!normalized) throw new Error("INVALID_CODEX_RUN");
  return `<!-- codex-run: ${JSON.stringify(normalized)} -->`;
}

export function parseCodexRunMetadataLine(raw: string): CodexRunRecord | null {
  const match = raw.match(codexRunMetadataPattern);
  if (!match?.[1]) return null;
  try {
    return normalizeCodexRunRecord(JSON.parse(match[1]));
  } catch {
    return null;
  }
}

function findStackEntry(
  stack: TodoStackEntry[],
  indentLength: number,
  exact: boolean
): TodoStackEntry | undefined {
  for (let index = stack.length - 1; index >= 0; index -= 1) {
    const entry = stack[index];
    if (entry && (exact ? entry.indentLength === indentLength : entry.indentLength <= indentLength)) {
      return entry;
    }
  }
  return undefined;
}

function normalizeTodoDateMetadata(metadata: Record<string, unknown>): TodoDateMetadata {
  const normalized: TodoDateMetadata = {};
  const createdAt = normalizeDateTime(metadata.createdAt);
  if (createdAt) normalized.createdAt = createdAt;
  const dueDate = normalizeDate(metadata.dueDate);
  if (dueDate) normalized.dueDate = dueDate;
  const dueTime = normalizeTodoTime(metadata.dueTime);
  if (dueDate && dueTime) normalized.dueTime = dueTime;
  const completedAt = normalizeDateTime(metadata.completedAt);
  if (completedAt) normalized.completedAt = completedAt;
  const recurrence = normalizeTodoRecurrence(metadata.recurrence);
  if (recurrence) normalized.recurrence = recurrence;
  const recurrenceSeries = normalizeTodoRecurrenceSeries(metadata.recurrenceSeries);
  if (recurrenceSeries) normalized.recurrenceSeries = recurrenceSeries;
  const recurrenceKey = normalizeNonEmptyString(metadata.recurrenceKey);
  if (recurrenceKey) normalized.recurrenceKey = recurrenceKey;
  const reminder = normalizeTodoReminder(metadata.reminder);
  if (reminder && dueDate) normalized.reminder = reminder;
  const codex = normalizeCodexTaskWorkflow(metadata.codex);
  if (codex) normalized.codex = codex;
  return normalized;
}

function normalizeTodoReviewRecord(review: Record<string, unknown>): TodoReviewRecord {
  if (review.kind !== undefined && review.kind !== "ai") {
    throw new Error("INVALID_TODO_REVIEW");
  }
  const id = normalizeNonEmptyString(review.id);
  const startDate = normalizeDate(review.startDate);
  const endDate = normalizeDate(review.endDate);
  const content = normalizeNonEmptyString(review.content);
  const prompt = normalizeNonEmptyString(review.prompt);
  const createdAt = normalizeDateTime(review.createdAt);
  if (!id || !startDate || !endDate || !content || !prompt || !createdAt) {
    throw new Error("INVALID_TODO_REVIEW");
  }
  return { id, kind: "ai", startDate, endDate, content, prompt, createdAt };
}

function normalizeNonEmptyString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed || undefined;
}

function normalizeDate(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return datePattern.test(trimmed) ? trimmed : undefined;
}

function normalizeDateTime(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return dateTimePattern.test(trimmed) && !Number.isNaN(Date.parse(trimmed))
    ? trimmed
    : undefined;
}

function hashString(value: string, seed: number): string {
  let hash = seed >>> 0;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}
