import type {
  RuleReviewStatistics,
  TodoItem,
  TodoListDocument
} from "../../shared/todoTypes";
import {
  RULE_REVIEW_VERSION,
  createRuleReviewId,
  isValidRuleReviewDate
} from "../../shared/ruleReview";
import { getTodoDateKey } from "./dateReview";

export type RuleReviewDraft = {
  id: string;
  date: string;
  content: string;
  statistics: RuleReviewStatistics;
  ruleVersion: number;
};

export function createRuleReviewDraft(
  documents: TodoListDocument[],
  date: string
): RuleReviewDraft {
  if (!isValidRuleReviewDate(date)) throw new Error("INVALID_RULE_REVIEW_DATE");
  const todos = collectUniqueTodos(documents);
  const completedTodos: TodoItem[] = [];
  let legacyCompletedWithoutDate = 0;

  for (const todo of todos) {
    if (!todo.completed) continue;
    const completedDate = getTodoDateKey(todo.completedAt);
    if (!completedDate) {
      legacyCompletedWithoutDate += 1;
      continue;
    }
    if (completedDate === date) completedTodos.push(todo);
  }

  const rootCompleted = completedTodos.filter((todo) => !todo.parentId).length;
  const childCompleted = completedTodos.length - rootCompleted;
  const completedByPriority = {
    P0: completedTodos.filter((todo) => todo.priority === "P0").length,
    P1: completedTodos.filter((todo) => todo.priority === "P1").length,
    P2: completedTodos.filter((todo) => todo.priority === "P2").length
  };
  const lateCompleted = completedTodos.filter((todo) => {
    const completedDate = getTodoDateKey(todo.completedAt);
    return Boolean(
      completedDate &&
      todo.dueDate &&
      isValidRuleReviewDate(todo.dueDate) &&
      completedDate > todo.dueDate
    );
  }).length;
  const statistics: RuleReviewStatistics = {
    completed: completedTodos.length,
    rootCompleted,
    childCompleted,
    created: todos.filter((todo) => getTodoDateKey(todo.createdAt) === date).length,
    due: todos.filter((todo) => todo.dueDate === date && isValidRuleReviewDate(todo.dueDate)).length,
    overdue: todos.filter(
      (todo) =>
        !todo.completed &&
        Boolean(todo.dueDate && isValidRuleReviewDate(todo.dueDate) && todo.dueDate < date)
    ).length,
    open: todos.filter((todo) => !todo.completed).length,
    onTimeCompleted: completedTodos.length - lateCompleted,
    lateCompleted,
    legacyCompletedWithoutDate,
    completedByPriority
  };
  return {
    id: createRuleReviewId(date),
    date,
    content: createRuleReviewContent(date, statistics, completedTodos),
    statistics,
    ruleVersion: RULE_REVIEW_VERSION
  };
}

export function createRuleReviewContent(
  date: string,
  statistics: RuleReviewStatistics,
  completedTodos: TodoItem[] = []
): string {
  const lines = [
    `${date} 数据复盘`,
    `当日共完成 ${statistics.completed} 项待办，其中主待办 ${statistics.rootCompleted} 项、子待办 ${statistics.childCompleted} 项。`,
    `P0 完成 ${statistics.completedByPriority.P0} 项，P1 完成 ${statistics.completedByPriority.P1} 项，P2 完成 ${statistics.completedByPriority.P2} 项。`,
    `当日新增 ${statistics.created} 项、到期 ${statistics.due} 项；完成事项中按时 ${statistics.onTimeCompleted} 项、逾期完成 ${statistics.lateCompleted} 项。`,
    `按当前数据，还有 ${statistics.open} 项未完成，其中 ${statistics.overdue} 项已逾期。`
  ];
  if (completedTodos.length > 0) {
    lines.push(
      `完成事项：${completedTodos
        .slice(0, 5)
        .map((todo) => todo.text.split("\n")[0]?.trim())
        .filter((text): text is string => Boolean(text))
        .join("；")}。`
    );
  }
  if (statistics.legacyCompletedWithoutDate > 0) {
    lines.push(
      `另有 ${statistics.legacyCompletedWithoutDate} 项旧完成记录缺少完成时间，未计入当日完成统计。`
    );
  }
  lines.push(createRuleConclusion(statistics));
  return lines.join("\n");
}

function collectUniqueTodos(documents: TodoListDocument[]): TodoItem[] {
  const unique = new Map<string, TodoItem>();
  for (const document of documents) {
    for (const todo of document.todos) {
      const key = `${document.id}:${todo.id}`;
      if (!unique.has(key)) unique.set(key, todo);
    }
  }
  return [...unique.values()];
}

function createRuleConclusion(statistics: RuleReviewStatistics): string {
  if (statistics.completed === 0) return "当日暂未记录到完成事项。";
  if (statistics.completedByPriority.P0 > 0) return "当日推进了高优先级事项，关键任务有实际进展。";
  if (statistics.lateCompleted > 0) return "当日已有进展，同时可以继续关注逾期事项的收尾。";
  return "当日计划得到稳定推进。";
}
