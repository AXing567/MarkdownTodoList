import {
  BarChart3,
  Bot,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronUp,
  Circle,
  ListTodo,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Square,
  Trash2,
  Undo2,
  X
} from "lucide-react";
import { useEffect, useMemo, useState, type FormEvent, type ReactElement } from "react";
import type {
  CodexPluginDashboard,
  CodexPluginRuleReviewDraft
} from "../../shared/codexPluginBridge";
import type { CodexRunReview } from "../../shared/codexRunner";
import type {
  Priority,
  TodoItem,
  TodoRecurrence,
  TodoWeekday
} from "../../shared/todoTypes";
import { callTool, subscribeToInitialToolResult } from "./bridge";

type Tab = "todos" | "review" | "codex";
type DateField = "createdAt" | "completedAt" | "dueDate";
type DateRange = "all" | "today" | "week" | "month";
type TodoEditor = {
  mode: "add" | "edit";
  todoId?: string;
  parentId?: string;
  text: string;
  priority: Priority;
  dueDate: string;
  dueTime: string;
  repeatUnit: "none" | "day" | "week" | "month";
  repeatInterval: number;
  weekdays: TodoWeekday[];
  dayOfMonth: number;
  reminder: boolean;
};

const priorities: Priority[] = ["P0", "P1", "P2"];
const weekdayLabels: Array<[TodoWeekday, string]> = [
  [1, "一"], [2, "二"], [3, "三"], [4, "四"], [5, "五"], [6, "六"], [7, "日"]
];

export function App(): ReactElement {
  const [dashboard, setDashboard] = useState<CodexPluginDashboard | null>(null);
  const [tab, setTab] = useState<Tab>("todos");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [showCompleted, setShowCompleted] = useState(false);
  const [dateField, setDateField] = useState<DateField>("completedAt");
  const [dateRange, setDateRange] = useState<DateRange>("all");
  const [editor, setEditor] = useState<TodoEditor | null>(null);
  const [ruleDate, setRuleDate] = useState(todayKey());
  const [ruleDraft, setRuleDraft] = useState<CodexPluginRuleReviewDraft | null>(null);
  const [aiReviewContent, setAiReviewContent] = useState("");
  const [aiReviewPrompt, setAiReviewPrompt] = useState("");
  const [reviewStart, setReviewStart] = useState(todayKey());
  const [reviewEnd, setReviewEnd] = useState(todayKey());
  const [projectName, setProjectName] = useState("");
  const [projectRepository, setProjectRepository] = useState("");
  const [delegateTodoId, setDelegateTodoId] = useState("");
  const [delegateProjectId, setDelegateProjectId] = useState("");
  const [criteria, setCriteria] = useState("");
  const [returnFeedback, setReturnFeedback] = useState<Record<string, string>>({});
  const [review, setReview] = useState<CodexRunReview | null>(null);

  useEffect(() => subscribeToInitialToolResult((value) => {
    const next = asDashboard(value);
    if (next) setDashboard(next);
  }), []);

  const document = dashboard?.document ?? null;
  const localWorkspace = dashboard?.codex?.workspaces.find(
    (workspace) => workspace.listId === dashboard.selectedListId
  );
  const projects = localWorkspace?.projects ?? [];
  const localTasks = localWorkspace?.tasks ?? [];
  const visibleTodos = useMemo(() => filterTodos(
    document?.todos ?? [],
    search,
    showCompleted,
    dateField,
    dateRange
  ), [document, search, showCompleted, dateField, dateRange]);

  async function runTool(name: string, args: Record<string, unknown>): Promise<unknown> {
    if (busy) return null;
    setBusy(name);
    setError("");
    try {
      const value = await callTool(name, args);
      const next = asDashboard(value);
      if (next) setDashboard(next);
      return value;
    } catch (cause) {
      setError(readError(cause));
      return null;
    } finally {
      setBusy("");
    }
  }

  async function refresh(listId = dashboard?.selectedListId ?? undefined): Promise<void> {
    await runTool("todo_get_dashboard", { ...(listId ? { listId } : {}) });
  }

  async function submitEditor(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (!editor || !dashboard?.selectedListId) return;
    const recurrenceValue = buildRecurrence(editor);
    const common = {
      listId: dashboard.selectedListId,
      text: editor.text.trim(),
      dueDate: editor.dueDate || null,
      dueTime: editor.dueTime || null,
      recurrence: recurrenceValue,
      reminder: editor.reminder && editor.dueTime
        ? { offsetDays: 0, time: editor.dueTime }
        : null
    };
    const result = editor.mode === "add"
      ? await runTool("todo_add", {
          ...common,
          priority: editor.priority,
          ...(editor.parentId ? { parentId: editor.parentId } : {}),
          dueDate: editor.dueDate || undefined,
          dueTime: editor.dueTime || undefined,
          recurrence: recurrenceValue ?? undefined,
          reminder: common.reminder ?? undefined
        })
      : await runTool("todo_update", { ...common, todoId: editor.todoId });
    if (result) setEditor(null);
  }

  async function toggleTodo(todo: TodoItem): Promise<void> {
    await runTool("todo_toggle", {
      listId: dashboard?.selectedListId,
      todoId: todo.id,
      completed: !todo.completed,
      completedAt: todo.completed ? null : new Date().toISOString()
    });
  }

  async function deleteTodo(todo: TodoItem): Promise<void> {
    if (!window.confirm(`删除“${todo.text.split("\n")[0]}”及其子待办？`)) return;
    await runTool("todo_delete", { listId: dashboard?.selectedListId, todoId: todo.id });
  }

  async function moveToTop(todo: TodoItem): Promise<void> {
    const target = document?.todos.find(
      (item) => !item.parentId && item.priority === todo.priority && item.id !== todo.id
    );
    if (!target) return;
    await runTool("todo_reorder", {
      listId: dashboard?.selectedListId,
      todoId: todo.id,
      targetTodoId: target.id
    });
  }

  async function previewRuleReview(): Promise<void> {
    const value = await runTool("todo_preview_rule_review", { date: ruleDate });
    if (isRuleDraft(value)) setRuleDraft(value);
  }

  async function saveRuleReview(): Promise<void> {
    if (!ruleDraft) return;
    const value = await runTool("todo_save_rule_review", {
      date: ruleDraft.date,
      content: ruleDraft.content,
      statistics: ruleDraft.statistics,
      ruleVersion: ruleDraft.ruleVersion,
      generatedAt: new Date().toISOString()
    });
    if (value) setRuleDraft(null);
  }

  async function saveAiReview(): Promise<void> {
    if (!dashboard?.selectedListId || !aiReviewContent.trim() || !aiReviewPrompt.trim()) return;
    const value = await runTool("todo_save_ai_review", {
      listId: dashboard.selectedListId,
      startDate: reviewStart,
      endDate: reviewEnd,
      content: aiReviewContent.trim(),
      prompt: aiReviewPrompt.trim(),
      createdAt: new Date().toISOString()
    });
    if (value) {
      setAiReviewContent("");
      setAiReviewPrompt("");
    }
  }

  async function addProject(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (!dashboard?.selectedListId || !projectName.trim()) return;
    const value = await runTool("todo_codex_add_project", {
      listId: dashboard.selectedListId,
      name: projectName.trim(),
      ...(projectRepository.trim() ? { repository: projectRepository.trim() } : {})
    });
    if (value) {
      setProjectName("");
      setProjectRepository("");
    }
  }

  async function delegateTodo(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (!dashboard?.selectedListId || !delegateTodoId || !delegateProjectId) return;
    const acceptanceCriteria = criteria.split("\n").map((line) => line.trim()).filter(Boolean);
    const value = await runTool("todo_codex_delegate", {
      listId: dashboard.selectedListId,
      todoId: delegateTodoId,
      projectId: delegateProjectId,
      acceptanceCriteria
    });
    if (value) {
      setDelegateTodoId("");
      setCriteria("");
    }
  }

  async function loadCodeReview(runId: string): Promise<void> {
    const value = await runTool("todo_codex_review", { runId });
    if (isCodeReview(value)) setReview(value);
  }

  if (!dashboard) {
    return (
      <main className="loading-state">
        <RefreshCw className="spin" size={22} />
        <strong>正在连接 Markdown TodoList</strong>
        <span>客户端可以保持最小化运行</span>
      </main>
    );
  }

  return (
    <main className="app-shell">
      <header className="app-header">
        <div className="brand">
          <span className="brand-mark"><Check size={16} /></span>
          <div><strong>Markdown TodoList</strong><small>{dashboard.syncStatus.message}</small></div>
        </div>
        <div className="header-actions">
          <select
            aria-label="待办列表"
            value={dashboard.selectedListId ?? ""}
            onChange={(event) => void refresh(event.target.value)}
          >
            {dashboard.lists.map((list) => <option key={list.id} value={list.id}>{list.name}</option>)}
          </select>
          <IconButton label="刷新" onClick={() => void refresh()} disabled={Boolean(busy)}>
            <RefreshCw className={busy ? "spin" : ""} size={17} />
          </IconButton>
        </div>
      </header>

      <nav className="tabs" aria-label="工作区">
        <TabButton active={tab === "todos"} onClick={() => setTab("todos")} icon={<ListTodo size={17} />}>待办</TabButton>
        <TabButton active={tab === "review"} onClick={() => setTab("review")} icon={<BarChart3 size={17} />}>复盘</TabButton>
        <TabButton active={tab === "codex"} onClick={() => setTab("codex")} icon={<Bot size={17} />}>Codex</TabButton>
      </nav>

      {error ? <div className="error-banner"><span>{error}</span><button onClick={() => setError("")}><X size={15} /></button></div> : null}

      {tab === "todos" ? (
        <section className="workspace todos-workspace">
          <div className="toolbar">
            <label className="search-field"><Search size={16} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="搜索当前列表" /></label>
            <select value={dateField} onChange={(event) => setDateField(event.target.value as DateField)} aria-label="日期字段">
              <option value="completedAt">完成日期</option><option value="createdAt">创建日期</option><option value="dueDate">截止日期</option>
            </select>
            <select value={dateRange} onChange={(event) => setDateRange(event.target.value as DateRange)} aria-label="日期范围">
              <option value="all">全部日期</option><option value="today">今天</option><option value="week">本周</option><option value="month">本月</option>
            </select>
            <label className="check-label"><input type="checkbox" checked={showCompleted} onChange={(event) => setShowCompleted(event.target.checked)} />显示已完成</label>
            <button className="primary-button" onClick={() => setEditor(createEmptyEditor("add"))}><Plus size={16} />新增</button>
          </div>
          {priorities.map((priority) => (
            <TodoGroup
              key={priority}
              priority={priority}
              todos={visibleTodos}
              allTodos={document?.todos ?? []}
              disabled={Boolean(busy)}
              onToggle={toggleTodo}
              onEdit={(todo) => setEditor(createEditorFromTodo(todo))}
              onAddChild={(todo) => setEditor({ ...createEmptyEditor("add"), priority: todo.priority, parentId: todo.id })}
              onDelete={deleteTodo}
              onMove={(todo, targetPriority) => void runTool("todo_move", { listId: dashboard.selectedListId, todoId: todo.id, targetPriority })}
              onTop={moveToTop}
            />
          ))}
          {visibleTodos.length === 0 ? <div className="empty-state">当前筛选下没有待办</div> : null}
        </section>
      ) : null}

      {tab === "review" ? (
        <section className="workspace review-workspace">
          <div className="section-band">
            <div><small>规则复盘</small><h2>按完成记录生成每日总结</h2></div>
            <div className="inline-actions"><input type="date" value={ruleDate} onChange={(event) => setRuleDate(event.target.value)} /><button onClick={() => void previewRuleReview()} disabled={Boolean(busy)}><CalendarDays size={16} />生成预览</button></div>
          </div>
          {ruleDraft ? (
            <div className="review-editor"><textarea value={ruleDraft.content} onChange={(event) => setRuleDraft({ ...ruleDraft, content: event.target.value })} /><button className="primary-button" onClick={() => void saveRuleReview()} disabled={Boolean(busy)}><CheckCircle2 size={16} />永久保存</button></div>
          ) : null}
          <div className="section-band"><div><small>Codex 复盘</small><h2>保存对话中生成的复盘</h2></div></div>
          <div className="review-form">
            <div className="date-pair"><input type="date" value={reviewStart} onChange={(event) => setReviewStart(event.target.value)} /><span>至</span><input type="date" value={reviewEnd} onChange={(event) => setReviewEnd(event.target.value)} /></div>
            <textarea value={aiReviewPrompt} onChange={(event) => setAiReviewPrompt(event.target.value)} placeholder="本次使用的提示词" />
            <textarea value={aiReviewContent} onChange={(event) => setAiReviewContent(event.target.value)} placeholder="Codex 生成的复盘内容" />
            <button className="primary-button" onClick={() => void saveAiReview()} disabled={Boolean(busy) || !aiReviewPrompt.trim() || !aiReviewContent.trim()}><Check size={16} />保存复盘</button>
          </div>
          <div className="history-list">
            {(document?.reviews ?? []).map((item) => <article key={item.id}><small>{item.startDate} 至 {item.endDate}</small><p>{item.content}</p></article>)}
            {dashboard.ruleReviews.map((item) => <article key={item.id}><small>{item.date} · 规则复盘</small><p>{item.content}</p></article>)}
          </div>
        </section>
      ) : null}

      {tab === "codex" ? (
        <section className="workspace codex-workspace">
          <div className="runner-band">
            <div><small>本机队列</small><strong>{runnerStatus(dashboard.codex)}</strong></div>
            {dashboard.codex?.run && ["preparing", "running", "stopping"].includes(dashboard.codex.run.phase)
              ? <button onClick={() => void runTool("todo_codex_stop", { runId: dashboard.codex?.run?.runId })} disabled={Boolean(busy)}><Square size={16} />停止</button>
              : <button className="primary-button" onClick={() => void runTool("todo_codex_run_next", { listId: dashboard.selectedListId })} disabled={Boolean(busy) || !dashboard.selectedListId}><Play size={16} />运行下一项</button>}
          </div>
          <form className="project-form" onSubmit={addProject}>
            <input value={projectName} onChange={(event) => setProjectName(event.target.value)} placeholder="项目名称" />
            <input value={projectRepository} onChange={(event) => setProjectRepository(event.target.value)} placeholder="仓库标识（可选）" />
            <button type="submit" disabled={Boolean(busy) || !projectName.trim()}><Plus size={16} />添加项目</button>
          </form>
          <div className="project-list">
            {projects.map((project) => (
              <div key={project.id}><div><strong>{project.name}</strong><small>{project.repository || "尚未填写仓库标识"}</small></div><button onClick={() => void runTool("todo_codex_bind_project", { projectId: project.id })}>绑定目录</button></div>
            ))}
          </div>
          <form className="delegate-form" onSubmit={delegateTodo}>
            <select value={delegateTodoId} onChange={(event) => setDelegateTodoId(event.target.value)}><option value="">选择未完成待办</option>{(document?.todos ?? []).filter((todo) => !todo.completed && !localTasks.some((task) => task.id === todo.id)).map((todo) => <option key={todo.id} value={todo.id}>{todo.text.split("\n")[0]}</option>)}</select>
            <select value={delegateProjectId} onChange={(event) => setDelegateProjectId(event.target.value)}><option value="">选择项目</option>{projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}</select>
            <textarea value={criteria} onChange={(event) => setCriteria(event.target.value)} placeholder="每行一条验收标准" />
            <button className="primary-button" type="submit" disabled={Boolean(busy) || !delegateTodoId || !delegateProjectId || !criteria.trim()}><Bot size={16} />加入队列</button>
          </form>
          <div className="task-list">
            {localTasks.map((task) => (
              <article key={task.id} className={`codex-task status-${task.codex.status}`}>
                <div className="task-heading"><div><span className={`priority-dot ${task.priority.toLowerCase()}`} /> <strong>{task.text}</strong></div><span>{statusLabel(task.codex.status)}</span></div>
                <ul>{task.codex.acceptanceCriteria.map((item) => <li key={item}>{item}</li>)}</ul>
                {task.codex.status === "pending_verification" ? (
                  <div className="task-actions">
                    <button onClick={() => void loadCodeReview(task.codex.currentRunId ?? "")}>查看改动</button>
                    <button className="primary-button" onClick={() => void runTool("todo_codex_task_action", { listId: dashboard.selectedListId, todoId: task.id, action: "approve" })}><Check size={16} />批准</button>
                    <input value={returnFeedback[task.id] ?? ""} onChange={(event) => setReturnFeedback({ ...returnFeedback, [task.id]: event.target.value })} placeholder="退回反馈" />
                    <button onClick={() => void runTool("todo_codex_task_action", { listId: dashboard.selectedListId, todoId: task.id, action: "return", feedback: returnFeedback[task.id] })}><Undo2 size={16} />退回</button>
                  </div>
                ) : null}
                {["blocked", "returned", "cancelled"].includes(task.codex.status) ? <button onClick={() => void runTool("todo_codex_task_action", { listId: dashboard.selectedListId, todoId: task.id, action: "requeue" })}><RotateCcw size={16} />重新排队</button> : null}
              </article>
            ))}
            {localTasks.length === 0 ? <div className="empty-state">还没有交给 Codex 的待办</div> : null}
          </div>
          {review ? <CodeReview review={review} onClose={() => setReview(null)} /> : null}
        </section>
      ) : null}

      {editor ? <TodoEditorPanel editor={editor} setEditor={setEditor} onSubmit={submitEditor} disabled={Boolean(busy)} /> : null}
    </main>
  );
}

function TodoGroup(props: {
  priority: Priority;
  todos: TodoItem[];
  allTodos: TodoItem[];
  disabled: boolean;
  onToggle(todo: TodoItem): void;
  onEdit(todo: TodoItem): void;
  onAddChild(todo: TodoItem): void;
  onDelete(todo: TodoItem): void;
  onMove(todo: TodoItem, priority: Priority): void;
  onTop(todo: TodoItem): void;
}): ReactElement {
  const roots = props.todos.filter((todo) => !todo.parentId && todo.priority === props.priority);
  return (
    <section className={`todo-group group-${props.priority.toLowerCase()}`}>
      <header><div><span>{props.priority}</span><strong>{priorityLabel(props.priority)}</strong></div><small>{roots.length}</small></header>
      <div className="todo-rows">
        {roots.map((todo) => (
          <div className="todo-tree" key={todo.id}>
            <TodoRow {...props} todo={todo} />
            {props.todos.filter((child) => child.parentId === todo.id).map((child) => <TodoRow {...props} key={child.id} todo={child} child />)}
          </div>
        ))}
      </div>
    </section>
  );
}

function TodoRow(props: {
  todo: TodoItem;
  child?: boolean;
  disabled: boolean;
  onToggle(todo: TodoItem): void;
  onEdit(todo: TodoItem): void;
  onAddChild(todo: TodoItem): void;
  onDelete(todo: TodoItem): void;
  onMove(todo: TodoItem, priority: Priority): void;
  onTop(todo: TodoItem): void;
}): ReactElement {
  const todo = props.todo;
  return (
    <div className={`todo-row ${props.child ? "child" : ""} ${todo.completed ? "completed" : ""}`}>
      <button className="check-button" aria-label={todo.completed ? "恢复待办" : "完成待办"} onClick={() => props.onToggle(todo)} disabled={props.disabled}>{todo.completed ? <CheckCircle2 size={19} /> : <Circle size={19} />}</button>
      <div className="todo-copy"><span>{todo.text}</span><small>{formatTodoMeta(todo)}</small></div>
      <div className="row-actions">
        {!props.child ? <select aria-label="优先级" value={todo.priority} onChange={(event) => props.onMove(todo, event.target.value as Priority)} disabled={props.disabled}>{priorities.map((priority) => <option key={priority}>{priority}</option>)}</select> : null}
        {!props.child ? <IconButton label="移到顶端" onClick={() => props.onTop(todo)} disabled={props.disabled}><ChevronUp size={15} /></IconButton> : null}
        {!props.child ? <IconButton label="新增子待办" onClick={() => props.onAddChild(todo)} disabled={props.disabled}><Plus size={15} /></IconButton> : null}
        <IconButton label="编辑" onClick={() => props.onEdit(todo)} disabled={props.disabled}><Pencil size={15} /></IconButton>
        <IconButton label="删除" onClick={() => props.onDelete(todo)} disabled={props.disabled}><Trash2 size={15} /></IconButton>
      </div>
    </div>
  );
}

function TodoEditorPanel(props: { editor: TodoEditor; setEditor(value: TodoEditor | null): void; onSubmit(event: FormEvent): void; disabled: boolean }): ReactElement {
  const editor = props.editor;
  const set = (changes: Partial<TodoEditor>) => props.setEditor({ ...editor, ...changes });
  return (
    <div className="editor-overlay" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) props.setEditor(null); }}>
      <form className="editor-panel" onSubmit={props.onSubmit}>
        <header><div><small>{editor.parentId ? "子待办" : "待办"}</small><h2>{editor.mode === "add" ? "新增" : "编辑"}</h2></div><IconButton label="关闭" onClick={() => props.setEditor(null)}><X size={18} /></IconButton></header>
        <label>内容<textarea autoFocus value={editor.text} onChange={(event) => set({ text: event.target.value })} /></label>
        {editor.mode === "add" ? <label>优先级<select value={editor.priority} onChange={(event) => set({ priority: event.target.value as Priority })}>{priorities.map((priority) => <option key={priority}>{priority}</option>)}</select></label> : null}
        <div className="field-grid"><label>截止日期<input type="date" value={editor.dueDate} onChange={(event) => set({ dueDate: event.target.value })} /></label><label>截止时间<input type="time" value={editor.dueTime} onChange={(event) => set({ dueTime: event.target.value })} /></label></div>
        <div className="field-grid"><label>循环<select value={editor.repeatUnit} onChange={(event) => set({ repeatUnit: event.target.value as TodoEditor["repeatUnit"] })}><option value="none">不循环</option><option value="day">按天</option><option value="week">按周</option><option value="month">按月</option></select></label>{editor.repeatUnit !== "none" ? <label>间隔<input type="number" min="1" max="365" value={editor.repeatInterval} onChange={(event) => set({ repeatInterval: Number(event.target.value) })} /></label> : null}</div>
        {editor.repeatUnit === "week" ? <div className="weekday-picker">{weekdayLabels.map(([value, label]) => <label key={value}><input type="checkbox" checked={editor.weekdays.includes(value)} onChange={() => set({ weekdays: editor.weekdays.includes(value) ? editor.weekdays.filter((item) => item !== value) : [...editor.weekdays, value] })} />{label}</label>)}</div> : null}
        {editor.repeatUnit === "month" ? <label>每月第几日<input type="number" min="1" max="31" value={editor.dayOfMonth} onChange={(event) => set({ dayOfMonth: Number(event.target.value) })} /></label> : null}
        <label className="check-label"><input type="checkbox" checked={editor.reminder} onChange={(event) => set({ reminder: event.target.checked })} disabled={!editor.dueTime} />截止当天提醒</label>
        <button className="primary-button" type="submit" disabled={props.disabled || !editor.text.trim()}><Check size={16} />保存</button>
      </form>
    </div>
  );
}

function CodeReview({ review, onClose }: { review: CodexRunReview; onClose(): void }): ReactElement {
  return (
    <div className="review-overlay">
      <header><div><small>提交 {review.commit.slice(0, 8)}</small><h2>代码核验</h2></div><IconButton label="关闭" onClick={onClose}><X size={18} /></IconButton></header>
      {review.files.map((file) => <section key={file.path}><strong>{file.path}</strong><small>+{file.additions} -{file.deletions}{file.binary ? " · 二进制" : ""}{file.truncated ? " · 已截断" : ""}</small>{file.hunks.map((hunk) => <pre key={hunk.header}>{hunk.header}{"\n"}{hunk.lines.map((line) => `${line.kind === "add" ? "+" : line.kind === "delete" ? "-" : " "}${line.text}`).join("\n")}</pre>)}</section>)}
    </div>
  );
}

function TabButton({ active, onClick, icon, children }: { active: boolean; onClick(): void; icon: ReactElement; children: string }): ReactElement {
  return <button className={active ? "active" : ""} onClick={onClick}>{icon}{children}</button>;
}

function IconButton({ label, onClick, disabled, children }: { label: string; onClick(): void; disabled?: boolean; children: ReactElement }): ReactElement {
  return <button type="button" className="icon-button" title={label} aria-label={label} onClick={onClick} disabled={disabled}>{children}</button>;
}

function createEmptyEditor(mode: "add" | "edit"): TodoEditor {
  return { mode, text: "", priority: "P1", dueDate: "", dueTime: "09:00", repeatUnit: "none", repeatInterval: 1, weekdays: [], dayOfMonth: 1, reminder: false };
}

function createEditorFromTodo(todo: TodoItem): TodoEditor {
  return { mode: "edit", todoId: todo.id, parentId: todo.parentId, text: todo.text, priority: todo.priority, dueDate: todo.dueDate ?? "", dueTime: todo.dueTime ?? "", repeatUnit: todo.recurrence?.unit ?? "none", repeatInterval: todo.recurrence?.interval ?? 1, weekdays: todo.recurrence?.weekdays ?? [], dayOfMonth: todo.recurrence?.dayOfMonth ?? 1, reminder: Boolean(todo.reminder) };
}

function buildRecurrence(editor: TodoEditor): TodoRecurrence | null {
  if (editor.repeatUnit === "none") return null;
  return { unit: editor.repeatUnit, interval: Math.max(1, editor.repeatInterval), ...(editor.repeatUnit === "week" && editor.weekdays.length ? { weekdays: editor.weekdays } : {}), ...(editor.repeatUnit === "month" ? { dayOfMonth: Math.min(31, Math.max(1, editor.dayOfMonth)) } : {}) };
}

function filterTodos(todos: TodoItem[], query: string, showCompleted: boolean, field: DateField, range: DateRange): TodoItem[] {
  const normalized = query.trim().toLocaleLowerCase();
  const allowed = new Set(todos.filter((todo) => (showCompleted || !todo.completed) && (!normalized || todo.text.toLocaleLowerCase().includes(normalized)) && matchesDate(todo[field], range)).map((todo) => todo.id));
  for (const todo of todos) if (todo.parentId && allowed.has(todo.id)) allowed.add(todo.parentId);
  return todos.filter((todo) => allowed.has(todo.id));
}

function matchesDate(value: string | undefined, range: DateRange): boolean {
  if (range === "all") return true;
  if (!value) return false;
  const key = value.slice(0, 10);
  const today = todayKey();
  if (range === "today") return key === today;
  const now = new Date();
  if (range === "month") return key.startsWith(today.slice(0, 7));
  const day = now.getDay() || 7;
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - day + 1);
  const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 6);
  return key >= localDateKey(start) && key <= localDateKey(end);
}

function formatTodoMeta(todo: TodoItem): string {
  const parts = [];
  if (todo.dueDate) parts.push(`截止 ${todo.dueDate}${todo.dueTime ? ` ${todo.dueTime}` : ""}`);
  if (todo.recurrence) parts.push(`每${todo.recurrence.interval > 1 ? todo.recurrence.interval : ""}${todo.recurrence.unit === "day" ? "天" : todo.recurrence.unit === "week" ? "周" : "月"}`);
  if (todo.reminder) parts.push("当天提醒");
  if (todo.createdAt) parts.push(`创建 ${todo.createdAt.slice(0, 10)}`);
  return parts.join(" · ");
}

function todayKey(): string { return localDateKey(new Date()); }
function localDateKey(value: Date): string { return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`; }
function priorityLabel(value: Priority): string { return value === "P0" ? "马上处理" : value === "P1" ? "近期推进" : "稍后安排"; }
function statusLabel(status: string): string { return ({ queued: "待处理", claimed: "已领取", in_progress: "执行中", self_checking: "自检中", pending_verification: "待核验", blocked: "受阻", returned: "已退回", completed: "已完成", cancelled: "已取消" } as Record<string, string>)[status] ?? status; }
function runnerStatus(snapshot: CodexPluginDashboard["codex"]): string { return snapshot?.run ? `${snapshot.run.message}` : "队列就绪"; }
function asDashboard(value: unknown): CodexPluginDashboard | null { return typeof value === "object" && value !== null && "protocolVersion" in value && "lists" in value ? value as CodexPluginDashboard : null; }
function isRuleDraft(value: unknown): value is CodexPluginRuleReviewDraft { return typeof value === "object" && value !== null && "statistics" in value && "ruleVersion" in value; }
function isCodeReview(value: unknown): value is CodexRunReview { return typeof value === "object" && value !== null && "files" in value && "commit" in value; }
function readError(value: unknown): string { if (value instanceof Error) return value.message; if (typeof value === "object" && value !== null && "message" in value && typeof value.message === "string") return value.message; return "操作失败，请稍后重试。"; }
