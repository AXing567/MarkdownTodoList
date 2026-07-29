import React, { useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  Bell,
  CalendarDays,
  Check,
  ChevronDown,
  Circle,
  Cloud,
  FileText,
  Inbox,
  ListChecks,
  MoreHorizontal,
  Plus,
  RefreshCw,
  Repeat2,
  Search,
  Settings2,
  Sparkles,
  X,
} from "lucide-react";
import "./prototype.css";

const priorityMeta = {
  P0: { label: "马上处理", tone: "red" },
  P1: { label: "近期推进", tone: "amber" },
  P2: { label: "稍后安排", tone: "blue" },
};

const seedTasks = {
  P0: [
    {
      id: "p0-1",
      title: "完成新版界面的视觉方向确认",
      due: "今天 18:00",
      dueTone: "today",
      tags: [
        { icon: "subtask", label: "1/2 子待办" },
        { icon: "bell", label: "提前 1 小时" },
      ],
      created: "创建于 7月29日",
    },
    {
      id: "p0-2",
      title: "整理桌面端与移动端的体验差异",
      due: "明天截止 · 7月30日",
      dueTone: "soon",
      tags: [{ icon: "subtask", label: "0/3 子待办" }],
      created: "创建于 7月28日",
      child: true,
    },
  ],
  P1: [
    {
      id: "p1-1",
      title: "每周三、周五整理工作进展",
      due: "明天截止 · 7月30日",
      dueTone: "soon",
      tags: [
        { icon: "repeat", label: "每周三、周五" },
        { icon: "bell", label: "当天 09:00" },
      ],
      created: "创建于 7月21日",
    },
    {
      id: "p1-2",
      title: "检查移动端到期提醒",
      due: "周五截止 · 8月1日",
      dueTone: "neutral",
      tags: [{ icon: "bell", label: "提前 1 天" }],
      created: "创建于 7月29日",
    },
    {
      id: "p1-3",
      title: "归档本周完成事项",
      due: "已完成 · 7月28日",
      dueTone: "done",
      tags: [],
      created: "创建于 7月25日",
      completed: true,
    },
  ],
  P2: [
    {
      id: "p2-1",
      title: "保存今天的数据复盘",
      due: "今天 20:00",
      dueTone: "today",
      tags: [{ icon: "sparkles", label: "数据复盘" }],
      created: "创建于 7月29日",
    },
    {
      id: "p2-2",
      title: "整理下个月想尝试的新功能",
      due: "8月4日",
      dueTone: "neutral",
      tags: [],
      created: "创建于 7月27日",
    },
  ],
};

function MetaIcon({ type }) {
  const props = { size: 13, strokeWidth: 1.8, "aria-hidden": true };
  if (type === "repeat") return <Repeat2 {...props} />;
  if (type === "bell") return <Bell {...props} />;
  if (type === "sparkles") return <Sparkles {...props} />;
  return <ListChecks {...props} />;
}

function TaskCard({ priority, task, onToggle }) {
  return (
    <article className={`task-card due-${task.dueTone} ${task.child ? "child" : ""} ${task.completed ? "completed" : ""}`}>
      <button
        className="check-button"
        type="button"
        onClick={() => onToggle(priority, task.id)}
        aria-label={task.completed ? `恢复待办：${task.title}` : `完成待办：${task.title}`}
        title={task.completed ? "恢复待办" : "完成待办"}
      >
        {task.completed ? <Check size={15} strokeWidth={2.4} /> : <Circle size={18} strokeWidth={1.7} />}
      </button>

      <div className="task-content">
        <div className="task-title-row">
          <h3>{task.title}</h3>
          <button className="task-more" type="button" aria-label={`更多操作：${task.title}`} title="更多操作">
            <MoreHorizontal size={17} />
          </button>
        </div>
        <div className={`task-due ${task.dueTone}`}>
          <CalendarDays size={14} strokeWidth={1.9} />
          <span>{task.due}</span>
        </div>
        <div className="task-footer">
          <div className="task-tags">
            {task.tags.map((tag) => (
              <span className="meta-tag" key={`${task.id}-${tag.label}`}>
                <MetaIcon type={tag.icon} />
                {tag.label}
              </span>
            ))}
          </div>
          <span className="created-date">{task.created}</span>
        </div>
      </div>
    </article>
  );
}

function PriorityColumn({ priority, tasks, adding, setAdding, onAdd, onToggle }) {
  const [draft, setDraft] = useState("");
  const meta = priorityMeta[priority];

  const submit = (event) => {
    event.preventDefault();
    const value = draft.trim();
    if (!value) return;
    onAdd(priority, value);
    setDraft("");
    setAdding(null);
  };

  return (
    <section className={`priority-column tone-${meta.tone}`}>
      <header className="priority-header">
        <div>
          <div className="priority-title-line">
            <span className="priority-dot" aria-hidden="true" />
            <h2>{priority}</h2>
            <span className="priority-count">{tasks.filter((task) => !task.completed).length}</span>
          </div>
          <p>{meta.label}</p>
        </div>
        <button
          className="column-menu"
          type="button"
          aria-label={`${priority} 更多操作`}
          title="分组操作"
        >
          <MoreHorizontal size={18} />
        </button>
      </header>

      <div className="priority-list-surface">
        {adding === priority ? (
          <form className="quick-add expanded" onSubmit={submit}>
            <input
              autoFocus
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              placeholder={`输入 ${priority} 待办内容`}
              aria-label={`输入 ${priority} 待办内容`}
            />
            <button className="quick-add-confirm" type="submit" aria-label="添加待办" title="添加待办">
              <Check size={17} />
            </button>
            <button className="quick-add-cancel" type="button" onClick={() => setAdding(null)} aria-label="取消" title="取消">
              <X size={17} />
            </button>
          </form>
        ) : (
          <button className="quick-add" type="button" onClick={() => setAdding(priority)}>
            <Plus size={16} />
            <span>添加待办</span>
            <kbd>⌘ ↵</kbd>
          </button>
        )}

        <div className="task-stack">
          {tasks.map((task) => (
            <TaskCard priority={priority} task={task} onToggle={onToggle} key={task.id} />
          ))}
        </div>
      </div>
    </section>
  );
}

function Sidebar({ activeList, setActiveList }) {
  const lists = [
    { id: "inbox", name: "收集箱", icon: Inbox, count: 3 },
    { id: "personal", name: "个人计划", icon: ListChecks, count: 7 },
    { id: "work", name: "工作事项", icon: FileText, count: 5 },
  ];

  return (
    <aside className="sidebar">
      <div className="brand-row">
        <img src="/icon.png" alt="" />
        <div>
          <strong>Markdown TodoList</strong>
          <span>个人工作空间</span>
        </div>
      </div>

      <nav className="sidebar-nav" aria-label="TodoList 列表">
        <div className="nav-label-row">
          <span>我的列表</span>
          <button type="button" aria-label="新建列表" title="新建列表">
            <Plus size={15} />
          </button>
        </div>
        {lists.map((list) => {
          const Icon = list.icon;
          return (
            <button
              className={`nav-item ${activeList === list.id ? "active" : ""}`}
              type="button"
              onClick={() => setActiveList(list.id)}
              key={list.id}
            >
              <Icon size={17} strokeWidth={1.8} />
              <span>{list.name}</span>
              <small>{list.count}</small>
            </button>
          );
        })}
      </nav>

      <div className="sidebar-spacer" />

      <div className="sync-card">
        <div className="sync-icon"><Cloud size={16} /></div>
        <div>
          <strong>已同步</strong>
          <span>刚刚更新</span>
        </div>
        <button type="button" aria-label="立即同步" title="立即同步">
          <RefreshCw size={15} />
        </button>
      </div>

      <button className="settings-row" type="button">
        <span className="avatar">星</span>
        <span>本机设置</span>
        <Settings2 size={16} />
      </button>
    </aside>
  );
}

function App() {
  const [activeList, setActiveList] = useState("personal");
  const [activeRange, setActiveRange] = useState("全部");
  const [dateBasis, setDateBasis] = useState("完成日期");
  const [showCompleted, setShowCompleted] = useState(false);
  const [filterOpen, setFilterOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [adding, setAdding] = useState(null);
  const [tasks, setTasks] = useState(seedTasks);

  const visibleTasks = useMemo(() => {
    const query = search.trim().toLocaleLowerCase("zh-CN");
    return Object.fromEntries(
      Object.entries(tasks).map(([priority, items]) => [
        priority,
        items.filter((task) => {
          if (!showCompleted && task.completed) return false;
          if (query && !task.title.toLocaleLowerCase("zh-CN").includes(query)) return false;
          return true;
        }),
      ]),
    );
  }, [search, showCompleted, tasks]);

  const openCount = Object.values(tasks).flat().filter((task) => !task.completed).length;

  const toggleTask = (priority, id) => {
    setTasks((current) => ({
      ...current,
      [priority]: current[priority].map((task) => (
        task.id === id ? { ...task, completed: !task.completed, dueTone: task.completed ? "neutral" : "done" } : task
      )),
    }));
  };

  const addTask = (priority, title) => {
    setTasks((current) => ({
      ...current,
      [priority]: [
        {
          id: `${priority}-${Date.now()}`,
          title,
          due: "未设置截止日期",
          dueTone: "neutral",
          tags: [],
          created: "刚刚创建",
        },
        ...current[priority],
      ],
    }));
  };

  return (
    <div className="prototype-shell">
      <Sidebar activeList={activeList} setActiveList={setActiveList} />

      <main className="workspace">
        <header className="workspace-header">
          <div className="workspace-heading">
            <h1>个人计划</h1>
            <p>7月29日，星期三 · <strong>{openCount}</strong> 项待办</p>
          </div>

          <div className="workspace-actions">
            {searchOpen ? (
              <label className="search-field">
                <Search size={16} />
                <input
                  autoFocus
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="搜索当前列表"
                />
                <button type="button" onClick={() => { setSearchOpen(false); setSearch(""); }} aria-label="关闭搜索" title="关闭搜索">
                  <X size={15} />
                </button>
              </label>
            ) : (
              <button className="icon-action" type="button" onClick={() => setSearchOpen(true)} aria-label="搜索" title="搜索">
                <Search size={18} />
              </button>
            )}
            <button className="icon-action" type="button" aria-label="更多操作" title="更多操作">
              <MoreHorizontal size={19} />
            </button>
            <button className="primary-action" type="button" onClick={() => setAdding("P0")} aria-label="新建待办" title="新建待办">
              <Plus size={19} />
            </button>
          </div>
        </header>

        <section className="control-bar" aria-label="视图与日期筛选">
          <div className="view-switcher" aria-label="视图">
            <button className="active" type="button"><Check size={15} />待办</button>
            <button type="button"><Sparkles size={15} />复盘</button>
          </div>

          <div className="control-spacer" />

          <div className="filter-control">
            <button className={`filter-summary ${filterOpen ? "active" : ""}`} type="button" onClick={() => setFilterOpen((value) => !value)}>
              <CalendarDays size={15} />
              <span>{dateBasis} · {activeRange}</span>
              <ChevronDown size={14} />
            </button>

            {filterOpen ? (
              <div className="filter-popover">
                <div className="filter-section">
                  <span>日期依据</span>
                  <div className="filter-options">
                    {["完成日期", "创建日期"].map((basis) => (
                      <button className={dateBasis === basis ? "active" : ""} type="button" onClick={() => setDateBasis(basis)} key={basis}>
                        {basis}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="filter-section">
                  <span>日期范围</span>
                  <div className="filter-options range-options">
                    {["全部", "今天", "本周", "本月"].map((range) => (
                      <button className={activeRange === range ? "active" : ""} type="button" onClick={() => setActiveRange(range)} key={range}>
                        {range}
                      </button>
                    ))}
                  </div>
                </div>
                <button className="custom-date-row" type="button">
                  <CalendarDays size={15} />
                  自定义日期范围
                </button>
                <button className={`completed-toggle ${showCompleted ? "active" : ""}`} type="button" onClick={() => setShowCompleted((value) => !value)}>
                  <span className="toggle-check">{showCompleted ? <Check size={13} /> : null}</span>
                  显示已完成待办
                </button>
              </div>
            ) : null}
          </div>
        </section>

        <div className="board-scroll">
          <div className="priority-board">
            {Object.keys(priorityMeta).map((priority) => (
              <PriorityColumn
                priority={priority}
                tasks={visibleTasks[priority]}
                adding={adding}
                setAdding={setAdding}
                onAdd={addTask}
                onToggle={toggleTask}
                key={priority}
              />
            ))}
          </div>
        </div>

      </main>
    </div>
  );
}

createRoot(document.getElementById("root")).render(<App />);
