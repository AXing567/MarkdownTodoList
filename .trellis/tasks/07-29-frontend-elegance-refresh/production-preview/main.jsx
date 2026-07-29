import React from "react";
import { createRoot } from "react-dom/client";
import { App } from "../../../../src/renderer/src/App";
import "../../../../src/renderer/src/styles.css";

const listBase = {
  storage: "managed",
  updatedAt: "2026-07-29T10:30:00+08:00",
  version: 12,
};

const lists = [
  { ...listBase, id: "personal", name: "个人计划", filePath: "C:\\QA\\个人计划.md" },
  { ...listBase, id: "work", name: "工作事项", filePath: "C:\\QA\\工作事项.md" },
  { ...listBase, id: "ideas", name: "稍后探索", filePath: "C:\\QA\\稍后探索.md" },
];

const seedTodos = [
  {
    id: "p0-visual",
    priority: "P0",
    text: "完成新版界面的视觉方向确认",
    completed: false,
    createdAt: "2026-07-29T09:12:00+08:00",
    dueDate: "2026-07-29",
    reminder: { offsetDays: 0, time: "18:00" },
  },
  {
    id: "p0-mobile",
    priority: "P0",
    text: "整理桌面端与移动端的体验差异",
    completed: false,
    createdAt: "2026-07-28T14:10:00+08:00",
    dueDate: "2026-07-30",
  },
  {
    id: "p0-mobile-child",
    parentId: "p0-mobile",
    priority: "P0",
    text: "确认 980px 响应式边界",
    completed: true,
    createdAt: "2026-07-28T14:30:00+08:00",
    completedAt: "2026-07-29T10:05:00+08:00",
  },
  {
    id: "p1-report",
    priority: "P1",
    text: "每周三、周五整理工作进展",
    completed: false,
    createdAt: "2026-07-21T08:30:00+08:00",
    dueDate: "2026-07-30",
    recurrence: { unit: "week", interval: 1, weekdays: [3, 5], timeZone: "Asia/Shanghai" },
    reminder: { offsetDays: 0, time: "09:00" },
  },
  {
    id: "p1-reminder",
    priority: "P1",
    text: "检查移动端到期提醒",
    completed: false,
    createdAt: "2026-07-29T08:50:00+08:00",
    dueDate: "2026-08-01",
    reminder: { offsetDays: 1, time: "09:00" },
  },
  {
    id: "p1-done",
    priority: "P1",
    text: "归档本周完成事项",
    completed: true,
    createdAt: "2026-07-25T16:20:00+08:00",
    completedAt: "2026-07-28T18:40:00+08:00",
  },
  {
    id: "p2-review",
    priority: "P2",
    text: "保存今天的数据复盘",
    completed: false,
    createdAt: "2026-07-29T09:35:00+08:00",
    dueDate: "2026-07-29",
  },
  {
    id: "p2-ideas",
    priority: "P2",
    text: "整理下个月想尝试的新功能",
    completed: false,
    createdAt: "2026-07-27T11:00:00+08:00",
    dueDate: "2026-08-04",
  },
];

let documentState = {
  ...lists[0],
  todos: seedTodos,
  reviews: [],
};

const copyDocument = () => structuredClone(documentState);

window.todoApi = {
  listTodoLists: async () => structuredClone(lists),
  createTodoList: async () => copyDocument(),
  openTodoList: async () => null,
  readTodoList: async (listId) => ({
    ...copyDocument(),
    ...(lists.find((list) => list.id === listId) ?? lists[0]),
  }),
  addTodo: async (request) => {
    documentState.todos = [
      ...documentState.todos,
      {
        id: request.todoId ?? `fixture-${Date.now()}`,
        parentId: request.parentId,
        priority: request.priority,
        text: request.text,
        completed: false,
        createdAt: request.createdAt ?? "2026-07-29T11:00:00+08:00",
        dueDate: request.dueDate,
        recurrence: request.recurrence,
        reminder: request.reminder,
      },
    ];
    return copyDocument();
  },
  toggleTodo: async (request) => {
    documentState.todos = documentState.todos.map((todo) =>
      todo.id === request.todoId
        ? {
            ...todo,
            completed: request.completed,
            completedAt: request.completed ? "2026-07-29T11:10:00+08:00" : undefined,
          }
        : todo,
    );
    return copyDocument();
  },
  updateTodo: async (request) => {
    documentState.todos = documentState.todos.map((todo) =>
      todo.id === request.todoId
        ? {
            ...todo,
            text: request.text,
            dueDate: request.dueDate ?? undefined,
            recurrence: request.recurrence ?? undefined,
            reminder: request.reminder ?? undefined,
          }
        : todo,
    );
    return copyDocument();
  },
  deleteTodo: async (request) => {
    const removed = new Set([request.todoId]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const todo of documentState.todos) {
        if (todo.parentId && removed.has(todo.parentId) && !removed.has(todo.id)) {
          removed.add(todo.id);
          changed = true;
        }
      }
    }
    documentState.todos = documentState.todos.filter((todo) => !removed.has(todo.id));
    return copyDocument();
  },
  reorderTodo: async () => copyDocument(),
  moveTodo: async (request) => {
    documentState.todos = documentState.todos.map((todo) =>
      todo.id === request.todoId ? { ...todo, priority: request.targetPriority } : todo,
    );
    return copyDocument();
  },
  saveReview: async () => copyDocument(),
  listRuleReviews: async () => [],
  saveRuleReview: async () => [],
  removeTodoList: async () => structuredClone(lists),
  revealFile: async () => undefined,
  subscribeToChanges: () => () => undefined,
};

createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
