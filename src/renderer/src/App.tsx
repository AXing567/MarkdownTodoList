import {
  ArrowUpToLine,
  BarChart3,
  Bell,
  Bot,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Clipboard,
  Circle,
  Clock3,
  Download,
  Eye,
  EyeOff,
  FilePlus,
  FolderOpen,
  HardDrive,
  History,
  Keyboard,
  Loader2,
  ListCollapse,
  ListPlus,
  ListTree,
  LogOut,
  MapPin,
  MoreHorizontal,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Pin,
  PinOff,
  Plus,
  RefreshCw,
  Search,
  Server,
  Save,
  Settings,
  Sparkles,
  Trash2,
  Undo2,
  Upload,
  X
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type {
  ChangeEvent,
  KeyboardEvent as ReactKeyboardEvent,
  MouseEvent,
  PointerEvent as ReactPointerEvent,
  ReactElement,
  ReactNode
} from "react";
import type {
  FloatingTodoReference,
  FloatingTodoToggleRequest
} from "../../shared/floatingFocus";
import {
  APP_VERSION,
  PRIORITIES,
  TODO_WEEKDAYS,
  type ExportMarkdownResponse,
  type ImportMarkdownRequest,
  type MoveTodoRequest,
  type Priority,
  type RuleReviewRecord,
  type SyncServerConfig,
  type SyncBackupPolicy,
  type SyncBackupReason,
  type SyncBackupSummary,
  type SyncStatus,
  type TodoApi,
  type TodoItem,
  type TodoListDocument,
  type TodoListSummary,
  type TodoReminder,
  type TodoRecurrence,
  type TodoRecurrenceUnit,
  type TodoWeekday,
  type UpdateTodoRequest
} from "../../shared/todoTypes";
import { createClientId, exportListToMarkdown } from "../../shared/syncModel";
import { calculateFirstRecurrenceDate } from "../../shared/recurrence";
import { isValidRuleReviewDate } from "../../shared/ruleReview";
import { DEFAULT_TODO_DUE_TIME, normalizeTodoTime } from "../../shared/reminder";
import {
  createTodoApi,
  deleteSavedRemoteConfig,
  forgetRemoteConfig,
  getInitialRemoteConfig,
  getSavedRemoteConfig,
  hasLocalTodoApi,
  saveRemoteConfig
} from "./todoApiProvider";
import { RemoteTodoApi } from "./remoteTodoApi";
import { CodexWorkspace } from "./CodexWorkspace";
import { installCodexPluginBridgeRuntime } from "./codexPluginBridge";
import {
  cancelMissingTodoListReminders,
  cancelTodoListReminders,
  isAndroidReminderPlatform,
  persistTodoChangeWithReminderDelivery,
  reconcileTodoListReminders,
  requestTodoReminderPermission,
  subscribeToTodoReminderActions,
  type TodoReminderTarget
} from "./reminderScheduler";
import {
  readSidebarPreferences,
  writeSidebarPreferences,
  type SidebarPreferences
} from "./sidebarPreferences";
import { defaultAiReviewPrompt, generateAiReview } from "./aiReview";
import {
  filterTodosByExpandedSubtaskGroups,
  isSubtaskGroupExpanded,
  readSubtaskViewPreferences,
  setAllSubtaskGroupsCollapsed,
  setSubtaskGroupExpanded,
  toggleSubtaskGroup,
  writeSubtaskViewPreferences,
  type SubtaskViewPreferences
} from "./subtaskViewPreferences";
import {
  createLocalReview,
  createTodoReviewSummary,
  deduplicateTodosById,
  DEFAULT_TODO_DATE_FILTER_FIELD,
  filterTodoHierarchy,
  formatTodoDate,
  getTodayDateKey,
  getTodoDueDatePresentation,
  searchTodoHierarchy,
  type TodoDateFilter,
  type TodoDateFilterField
} from "./dateReview";
import { useMinuteClock } from "./useMinuteClock";
import { createDeadlineReminder, isPointerTargetOutsideElement } from "./todoEdit";
import { calculateTodoMetaOffset } from "./todoMetaVisibility";
import {
  closeDetailsPopovers,
  closeDetailsPopoversOutsideTarget
} from "./detailsPopover";
import { createRuleReviewDraft } from "./ruleReview";
import { createBackupGroups } from "./backupView";
import {
  canDragTodosInView,
  findTodoMoveToTopTarget,
  hasLongPressMoved
} from "./todoMove";
import {
  createDefaultShortcutSettings,
  createShortcutBinding,
  formatShortcut,
  matchesShortcut,
  readShortcutSettings,
  shortcutActions,
  updateShortcutBinding,
  validateShortcutBinding,
  writeShortcutSettings,
  type ShortcutAction,
  type ShortcutSettings
} from "./shortcuts";
import {
  getOutsideSubtaskAction,
  getSubtaskDraftAfterSuccess,
  resolveSubtaskSubmitMode,
  shouldPreventUnmatchedModifiedEnter,
  type SubtaskSubmitMode
} from "./subtaskCreate";
import { useFloatingFocus } from "./useFloatingFocus";

type StatusState = {
  kind: "idle" | "loading" | "error";
  message: string;
};

type DraftByPriority = Record<Priority, string>;

type EditingTodoState = {
  todoId: string;
  text: string;
  dueDate: string;
  recurrenceUnit: TodoRecurrenceUnit | "none";
  recurrenceInterval: number;
  recurrenceWeekdays: TodoWeekday[];
  recurrenceWeekdaysConfigured: boolean;
  recurrenceDayOfMonth: number;
  reminderEnabled: boolean;
  dueTime: string;
};

type SettingsTab = "sync" | "backup" | "ai" | "shortcuts";
type ReviewMode = "data" | "ai";

type SubtaskDraftState = {
  parentId: string;
  text: string;
};

type TodoContextMenuState = {
  listId: string;
  todo: TodoItem;
  x: number;
  y: number;
};

type ListContextMenuState = {
  listId: string;
  x: number;
  y: number;
};

type EditingListNameState = {
  listId: string;
  name: string;
};

type RevealedTodoMetaState = {
  todoId: string;
  offsetY: number;
};

type DraggingTodoState = {
  priority: Priority;
  todoId: string;
};

type TodoLongPressStart = {
  pointerId: number;
  x: number;
  y: number;
};

type SuppressedTodoClick = {
  todoId: string;
  expiresAt: number;
};

type TodoDropTargetState = {
  priority: Priority;
  targetTodoId?: string;
};

type UndoEntry = {
  document: TodoListDocument;
  message: string;
};

type LoadListsOptions = {
  preserveActiveDocument?: boolean;
};

type TodoApiWithImportMarkdown = TodoApi & {
  importMarkdown: (request: ImportMarkdownRequest) => Promise<TodoListDocument>;
};

type TodoApiWithExportMarkdown = TodoApi & {
  exportMarkdown: (listId: string) => Promise<ExportMarkdownResponse>;
};

function hasImportMarkdown(api: TodoApi | null): api is TodoApiWithImportMarkdown {
  return typeof api?.importMarkdown === "function";
}

function hasExportMarkdown(api: TodoApi | null): api is TodoApiWithExportMarkdown {
  return typeof api?.exportMarkdown === "function";
}

const completionEffectDurationMs = 1400;
const maxUndoEntries = 20;
const todoLongPressDurationMs = 520;
const todoLongPressClickSuppressionMs = 1000;
const todoContextMenuSize = {
  width: 164,
  itemHeight: 42,
  verticalChrome: 12
};
const listContextMenuSize = {
  width: 152,
  height: 54
};

const emptyDrafts: DraftByPriority = {
  P0: "",
  P1: "",
  P2: ""
};

const aiSettingsStorageKey = "markdown-todolist.ai-settings.v1";

const priorityMeta: Record<Priority, { label: string; description: string }> = {
  P0: { label: "P0", description: "马上处理" },
  P1: { label: "P1", description: "近期推进" },
  P2: { label: "P2", description: "稍后安排" }
};

const todoDateFilterLabels: Record<TodoDateFilter, string> = {
  all: "全部",
  today: "今天",
  week: "本周",
  month: "本月",
  custom: "自定义日期"
};

const shortcutMeta: Record<ShortcutAction, { label: string; description: string }> = {
  search: { label: "搜索待办", description: "打开当前列表搜索" },
  submitAdd: { label: "提交主待办", description: "在优先级输入框中创建待办" },
  submitSubtaskAndContinue: {
    label: "提交子待办并继续",
    description: "创建子待办后清空并保持输入焦点"
  }
};

export function App(): ReactElement {
  const initialRemoteConfig = getInitialRemoteConfig();
  const initialSavedRemoteConfig = getSavedRemoteConfig();
  const [remoteConfig, setRemoteConfig] = useState<SyncServerConfig | null>(() =>
    initialRemoteConfig
  );
  const [todoApi, setTodoApi] = useState<TodoApi | null>(() =>
    createTodoApi(initialRemoteConfig)
  );
  const [lists, setLists] = useState<TodoListSummary[]>([]);
  const [activeList, setActiveList] = useState<TodoListDocument | null>(null);
  const [newListName, setNewListName] = useState("");
  const [drafts, setDrafts] = useState<DraftByPriority>(emptyDrafts);
  const [savingTodoPriority, setSavingTodoPriority] = useState<Priority | null>(null);
  const [editingTodo, setEditingTodo] = useState<EditingTodoState | null>(null);
  const [subtaskDraft, setSubtaskDraft] = useState<SubtaskDraftState | null>(null);
  const [savingSubtaskParentId, setSavingSubtaskParentId] = useState<string | null>(null);
  const [todoContextMenu, setTodoContextMenu] = useState<TodoContextMenuState | null>(null);
  const [listContextMenu, setListContextMenu] = useState<ListContextMenuState | null>(null);
  const [editingListName, setEditingListName] = useState<EditingListNameState | null>(null);
  const [savingListRenameId, setSavingListRenameId] = useState<string | null>(null);
  const [revealedTodoMeta, setRevealedTodoMeta] = useState<RevealedTodoMetaState | null>(
    null
  );
  const [draggingTodo, setDraggingTodo] = useState<DraggingTodoState | null>(null);
  const [todoDropTarget, setTodoDropTarget] = useState<TodoDropTargetState | null>(null);
  const [isCreateSheetOpen, setIsCreateSheetOpen] = useState(false);
  const [isSettingsSheetOpen, setIsSettingsSheetOpen] = useState(false);
  const [sidebarPreferences, setSidebarPreferences] = useState<SidebarPreferences>(() =>
    readSidebarPreferences(() => window.localStorage)
  );
  const sidebarPreferencesRef = useRef(sidebarPreferences);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>("sync");
  const [shortcutSettings, setShortcutSettings] = useState<ShortcutSettings>(() =>
    readShortcutSettings(window.localStorage)
  );
  const [capturingShortcut, setCapturingShortcut] = useState<ShortcutAction | null>(null);
  const [shortcutError, setShortcutError] = useState("");
  const [showCompleted, setShowCompleted] = useState(false);
  const [expandedCompletedSubtaskKeys, setExpandedCompletedSubtaskKeys] = useState<Set<string>>(
    () => new Set()
  );
  const [subtaskViewPreferences, setSubtaskViewPreferences] =
    useState<SubtaskViewPreferences>(() => readSubtaskViewPreferences(window.localStorage));
  const [dateFilterField, setDateFilterField] = useState<TodoDateFilterField>(
    DEFAULT_TODO_DATE_FILTER_FIELD
  );
  const [dateFilter, setDateFilter] = useState<TodoDateFilter>("all");
  const currentTime = useMinuteClock();
  const todayDateKey = getTodayDateKey(currentTime);
  const [customFilterStart, setCustomFilterStart] = useState(() => getTodayDateKey());
  const [customFilterEnd, setCustomFilterEnd] = useState(() => getTodayDateKey());
  const [workspaceView, setWorkspaceView] = useState<"todos" | "review" | "codex">("todos");
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [activeSearchResultIndex, setActiveSearchResultIndex] = useState(0);
  const [notificationTargetTodoId, setNotificationTargetTodoId] = useState<string | null>(null);
  const [reviewStart, setReviewStart] = useState(() => getTodayDateKey());
  const [reviewEnd, setReviewEnd] = useState(() => getTodayDateKey());
  const [reviewMode, setReviewMode] = useState<ReviewMode>("data");
  const [ruleReviewDate, setRuleReviewDate] = useState(() => getTodayDateKey());
  const [ruleReviewDocuments, setRuleReviewDocuments] = useState<TodoListDocument[]>([]);
  const [ruleReviews, setRuleReviews] = useState<RuleReviewRecord[]>([]);
  const [selectedRuleReviewId, setSelectedRuleReviewId] = useState<string | null>(null);
  const [isRuleReviewLoading, setIsRuleReviewLoading] = useState(false);
  const [isRuleReviewSaving, setIsRuleReviewSaving] = useState(false);
  const [aiEndpoint, setAiEndpoint] = useState(() => readAiSettings().endpoint);
  const [aiModel, setAiModel] = useState(() => readAiSettings().model);
  const [aiPrompt, setAiPrompt] = useState(() => readAiSettings().prompt);
  const [aiApiKey, setAiApiKey] = useState("");
  const [aiReview, setAiReview] = useState("");
  const [selectedReviewId, setSelectedReviewId] = useState<string | null>(null);
  const [isAiReviewLoading, setIsAiReviewLoading] = useState(false);
  const [backups, setBackups] = useState<SyncBackupSummary[]>([]);
  const [backupPolicy, setBackupPolicy] = useState<SyncBackupPolicy | null>(null);
  const [expandedBackupReasons, setExpandedBackupReasons] = useState<
    Set<SyncBackupReason>
  >(() => new Set());
  const [isBackupsLoading, setIsBackupsLoading] = useState(false);
  const [status, setStatus] = useState<StatusState>({
    kind: "loading",
    message: "正在载入"
  });
  const [syncStatus, setSyncStatus] = useState<SyncStatus | null>(() =>
    todoApi?.getSyncStatus?.() ?? createLocalSyncStatus()
  );
  const [serverUrlDraft, setServerUrlDraft] = useState(
    initialRemoteConfig?.serverUrl ?? initialSavedRemoteConfig?.serverUrl ?? ""
  );
  const [accessKeyDraft, setAccessKeyDraft] = useState(
    initialRemoteConfig?.accessKey ?? initialSavedRemoteConfig?.accessKey ?? ""
  );
  const copyTimerRef = useRef<number | null>(null);
  const editingTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const todoEditFieldsRef = useRef<HTMLDivElement | null>(null);
  const savingTodoEditIdsRef = useRef<Set<string>>(new Set());
  const savingTodoPrioritiesRef = useRef<Set<Priority>>(new Set());
  const subtaskFormRef = useRef<HTMLFormElement | null>(null);
  const subtaskInputRef = useRef<HTMLTextAreaElement | null>(null);
  const savingSubtaskParentIdsRef = useRef<Set<string>>(new Set());
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const listRenameInputRef = useRef<HTMLInputElement | null>(null);
  const cancelledListRenameBlurRef = useRef<string | null>(null);
  const savingListRenameIdsRef = useRef<Set<string>>(new Set());
  const headerMoreMenuRef = useRef<HTMLDetailsElement | null>(null);
  const dateFilterDisclosureRef = useRef<HTMLDetailsElement | null>(null);
  const searchResultElementsRef = useRef<Map<string, HTMLLIElement>>(new Map());
  const completionEffectTimersRef = useRef<Map<string, number>>(new Map());
  const activeDocumentRef = useRef<TodoListDocument | null>(null);
  const activeListIdRef = useRef<string | null>(null);
  const activeMutationListIdRef = useRef<string | null>(null);
  const todoLongPressTimerRef = useRef<number | null>(null);
  const todoLongPressStartRef = useRef<TodoLongPressStart | null>(null);
  const suppressedTodoClickRef = useRef<SuppressedTodoClick | null>(null);
  const [completionEffectKeys, setCompletionEffectKeys] = useState<Set<string>>(() => new Set());
  const [undoStack, setUndoStack] = useState<UndoEntry[]>([]);
  const normalizedSearchQuery = searchQuery.trim();
  const isSearchActive = isSearchOpen && normalizedSearchQuery.length > 0;

  useEffect(() => {
    return () => {
      clearCopyTimer();
      clearCompletionEffectTimers();
      clearTodoLongPress();
    };
  }, []);

  useEffect(() => {
    setTodoApi(createTodoApi(remoteConfig));
    setUndoStack([]);
    const savedConfig = remoteConfig ?? getSavedRemoteConfig();
    setServerUrlDraft(savedConfig?.serverUrl ?? "");
    setAccessKeyDraft(savedConfig?.accessKey ?? "");
  }, [remoteConfig]);

  useEffect(() => {
    if (!todoApi) {
      setLists([]);
      setActiveDocument(null);
      setRuleReviewDocuments([]);
      setRuleReviews([]);
      setSelectedRuleReviewId(null);
      setStatus({
        kind: "idle",
        message: "请先配置同步服务器"
      });
      setSyncStatus(null);
      return;
    }

    setSyncStatus(todoApi.getSyncStatus?.() ?? createLocalSyncStatus());
    void loadLists(todoApi, activeListIdRef.current);
    const unsubscribe = todoApi.subscribeToChanges?.(() => {
      setSyncStatus(todoApi.getSyncStatus?.() ?? createLocalSyncStatus());
      const preferredListId = activeListIdRef.current;
      void loadLists(todoApi, preferredListId, {
        preserveActiveDocument:
          Boolean(preferredListId) && activeMutationListIdRef.current === preferredListId
      });
    });

    return unsubscribe;
  }, [todoApi]);

  useEffect(() => {
    if (!todoApi) return;
    return installCodexPluginBridgeRuntime(todoApi, window.codexRunnerApi);
  }, [todoApi]);

  useEffect(() => {
    if (!activeList) return;
    void reconcileTodoListReminders(activeList).catch((error: unknown) => {
      setStatus({ kind: "error", message: readApiError(error) });
    });
  }, [activeList]);

  useEffect(() => {
    if (!todoApi || workspaceView !== "review" || reviewMode !== "data") return;
    void loadRuleReviewWorkspace(todoApi);
  }, [lists, reviewMode, todoApi, workspaceView]);

  useEffect(() => {
    let disposed = false;
    let removeListener: (() => Promise<void>) | null = null;
    void subscribeToTodoReminderActions((target) => {
      void openTodoReminderTarget(target);
    }).then((remove) => {
      if (disposed) void remove();
      else removeListener = remove;
    });
    return () => {
      disposed = true;
      if (removeListener) void removeListener();
    };
  }, [todoApi]);

  useEffect(() => {
    if (!notificationTargetTodoId || !activeList) return;
    const frameId = window.requestAnimationFrame(() => {
      searchResultElementsRef.current.get(notificationTargetTodoId)?.scrollIntoView({
        block: "center",
        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth"
      });
    });
    const timerId = window.setTimeout(() => setNotificationTargetTodoId(null), 2_500);
    return () => {
      window.cancelAnimationFrame(frameId);
      window.clearTimeout(timerId);
    };
  }, [activeList, notificationTargetTodoId]);

  useEffect(() => {
    if (isSettingsSheetOpen && settingsTab === "backup" && todoApi?.listBackups) {
      void loadBackups();
    }
  }, [isSettingsSheetOpen, settingsTab, todoApi]);

  useEffect(() => {
    const latestReview = activeList?.reviews?.[0];
    setAiReview(latestReview?.content ?? "");
    setSelectedReviewId(latestReview?.id ?? null);
  }, [activeList?.id]);

  useEffect(() => {
    if (!todoContextMenu && !listContextMenu) {
      return;
    }

    function closeContextMenu(): void {
      setTodoContextMenu(null);
      setListContextMenu(null);
    }

    function closeContextMenuOnEscape(event: KeyboardEvent): void {
      if (event.key === "Escape") {
        setTodoContextMenu(null);
        setListContextMenu(null);
      }
    }

    window.addEventListener("click", closeContextMenu);
    window.addEventListener("keydown", closeContextMenuOnEscape);
    window.addEventListener("resize", closeContextMenu);
    window.addEventListener("scroll", closeContextMenu, true);

    return () => {
      window.removeEventListener("click", closeContextMenu);
      window.removeEventListener("keydown", closeContextMenuOnEscape);
      window.removeEventListener("resize", closeContextMenu);
      window.removeEventListener("scroll", closeContextMenu, true);
    };
  }, [listContextMenu, todoContextMenu]);

  useEffect(() => {
    if (!editingListName) return;
    const frameId = window.requestAnimationFrame(() => {
      listRenameInputRef.current?.focus();
      listRenameInputRef.current?.select();
    });
    return () => window.cancelAnimationFrame(frameId);
  }, [editingListName?.listId]);

  useEffect(() => {
    const todoId = revealedTodoMeta?.todoId;
    if (!todoId) return;

    let frameId: number | null = null;
    const measure = () => {
      frameId = null;
      const row = searchResultElementsRef.current.get(todoId);
      const list = row?.closest<HTMLElement>(".todo-list");
      const meta = row?.querySelector<HTMLElement>(".todo-meta-row");
      if (!row || !list || !meta) return;

      const rowRect = row.getBoundingClientRect();
      const listRect = list.getBoundingClientRect();
      const metaRect = meta.getBoundingClientRect();
      const appliedOffset = Number.parseFloat(
        meta.style.transform.match(/translateY\((-?[\d.]+)px\)/u)?.[1] ?? "0"
      );
      const naturalMetaTop = metaRect.top - appliedOffset;
      const naturalMetaBottom = metaRect.bottom - appliedOffset;
      const visibleTop = Math.max(rowRect.top, listRect.top) + 1;
      const visibleBottom = Math.min(rowRect.bottom, listRect.bottom) - 1;
      const offsetY = calculateTodoMetaOffset({
        naturalTop: naturalMetaTop,
        naturalBottom: naturalMetaBottom,
        visibleTop,
        visibleBottom
      });
      setRevealedTodoMeta((current) =>
        current?.todoId === todoId && current.offsetY !== offsetY
          ? { todoId, offsetY }
          : current
      );
    };
    const scheduleMeasure = () => {
      if (frameId !== null) window.cancelAnimationFrame(frameId);
      frameId = window.requestAnimationFrame(measure);
    };

    const row = searchResultElementsRef.current.get(todoId);
    const list = row?.closest<HTMLElement>(".todo-list");
    const meta = row?.querySelector<HTMLElement>(".todo-meta-row");
    const resizeObserver = new ResizeObserver(scheduleMeasure);
    if (row) resizeObserver.observe(row);
    if (list) resizeObserver.observe(list);
    if (meta) resizeObserver.observe(meta);
    window.addEventListener("scroll", scheduleMeasure, true);
    window.addEventListener("resize", scheduleMeasure);
    scheduleMeasure();

    return () => {
      resizeObserver.disconnect();
      window.removeEventListener("scroll", scheduleMeasure, true);
      window.removeEventListener("resize", scheduleMeasure);
      if (frameId !== null) window.cancelAnimationFrame(frameId);
    };
  }, [revealedTodoMeta?.todoId]);

  useEffect(() => {
    const getDesktopPopovers = () => [
      headerMoreMenuRef.current,
      dateFilterDisclosureRef.current
    ];
    const closeOnOutsidePointerDown = (event: PointerEvent) => {
      closeDetailsPopoversOutsideTarget(getDesktopPopovers(), event.target);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeDetailsPopovers(getDesktopPopovers());
    };

    document.addEventListener("pointerdown", closeOnOutsidePointerDown, true);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsidePointerDown, true);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, []);

  useEffect(() => {
    if (!editingTodo) {
      return;
    }

    const textarea = editingTextareaRef.current;
    if (!textarea) {
      return;
    }

    resizeTodoEditTextarea(textarea);
    textarea.focus();
    textarea.setSelectionRange(textarea.value.length, textarea.value.length);
    if (window.matchMedia("(min-width: 981px)").matches) {
      textarea.closest(".todo")?.scrollIntoView({
        block: "start",
        inline: "nearest",
        behavior: "auto"
      });
    }
  }, [editingTodo?.todoId]);

  useEffect(() => {
    const textarea = editingTextareaRef.current;
    if (!textarea) {
      return;
    }

    resizeTodoEditTextarea(textarea);
  }, [editingTodo?.text]);

  useEffect(() => {
    if (!editingTodo || !activeList || !todoApi) {
      return;
    }

    const todo = activeList.todos.find((item) => item.id === editingTodo.todoId);
    if (!todo) {
      return;
    }
    const todoToSave = todo;
    const editToSave = editingTodo;

    function saveOnOutsidePointerDown(event: PointerEvent): void {
      if (!isPointerTargetOutsideElement(todoEditFieldsRef.current, event.target)) {
        return;
      }

      void saveTodoEdit(todoToSave, editToSave);
    }

    document.addEventListener("pointerdown", saveOnOutsidePointerDown, true);
    return () => {
      document.removeEventListener("pointerdown", saveOnOutsidePointerDown, true);
    };
  }, [activeList, editingTodo, todoApi]);

  useEffect(() => {
    if (!subtaskDraft || !activeList || !todoApi) return;
    const parent = activeList.todos.find((todo) => todo.id === subtaskDraft.parentId);
    if (!parent) {
      setSubtaskDraft(null);
      return;
    }
    const parentToSave = parent;
    const draftToSave = subtaskDraft;

    function saveSubtaskOnOutsidePointerDown(event: PointerEvent): void {
      if (!isPointerTargetOutsideElement(subtaskFormRef.current, event.target)) return;
      if (getOutsideSubtaskAction(draftToSave.text) === "dismiss") {
        setSubtaskDraft((current) => (current === draftToSave ? null : current));
        return;
      }
      void addSubtask(parentToSave, "close", draftToSave);
    }

    document.addEventListener("pointerdown", saveSubtaskOnOutsidePointerDown, true);
    return () => {
      document.removeEventListener("pointerdown", saveSubtaskOnOutsidePointerDown, true);
    };
  }, [activeList, subtaskDraft, todoApi]);

  useEffect(() => {
    if (isSettingsSheetOpen) return;
    setCapturingShortcut(null);
    setShortcutError("");
  }, [isSettingsSheetOpen]);

  useEffect(() => {
    if (!isSearchOpen) return;
    window.requestAnimationFrame(() => {
      searchInputRef.current?.focus();
    });
  }, [isSearchOpen]);

  useEffect(() => {
    setActiveSearchResultIndex(0);
  }, [activeList?.id, normalizedSearchQuery]);

  useEffect(() => {
    function handleSearchShortcut(event: KeyboardEvent): void {
      if (event.defaultPrevented) return;
      const isFindShortcut = matchesShortcut(event, shortcutSettings.bindings.search);
      if (isFindShortcut && activeList && !isCreateSheetOpen && !isSettingsSheetOpen) {
        event.preventDefault();
        openTodoSearch();
        return;
      }
      if (event.key === "Escape" && isSearchOpen) {
        event.preventDefault();
        closeTodoSearch();
      }
    }

    window.addEventListener("keydown", handleSearchShortcut);
    return () => window.removeEventListener("keydown", handleSearchShortcut);
  }, [activeList, isCreateSheetOpen, isSearchOpen, isSettingsSheetOpen, shortcutSettings]);

  useEffect(() => {
    function handleUndoShortcut(event: KeyboardEvent): void {
      if (
        event.key.toLowerCase() !== "z" ||
        event.shiftKey ||
        (!event.ctrlKey && !event.metaKey) ||
        isEditableShortcutTarget(event.target)
      ) {
        return;
      }

      if (undoStack.length === 0) {
        return;
      }

      event.preventDefault();
      void undoLastAction();
    }

    window.addEventListener("keydown", handleUndoShortcut);
    return () => window.removeEventListener("keydown", handleUndoShortcut);
  }, [todoApi, undoStack]);

  const todoSearchResult = useMemo(
    () => searchTodoHierarchy(activeList?.todos ?? [], normalizedSearchQuery),
    [activeList, normalizedSearchQuery]
  );
  const searchMatchIds = useMemo(
    () =>
      todoSearchResult.todos
        .filter((todo) => todoSearchResult.matchingIds.has(todo.id))
        .map((todo) => todo.id),
    [todoSearchResult]
  );
  const currentSearchResultIndex = searchMatchIds.length
    ? Math.min(activeSearchResultIndex, searchMatchIds.length - 1)
    : 0;
  const currentSearchResultId = searchMatchIds[currentSearchResultIndex];

  const activeSubtaskParentIds = useMemo(() => {
    if (!activeList) return new Set<string>();
    const parentIds = new Set(
      activeList.todos.flatMap((todo) => (todo.parentId ? [todo.parentId] : []))
    );
    return new Set(
      activeList.todos
        .filter((todo) => !todo.parentId && parentIds.has(todo.id))
        .map((todo) => todo.id)
    );
  }, [activeList]);

  const expandedSubtaskParentIds = useMemo(() => {
    const expanded = new Set<string>();
    if (!activeList) return expanded;
    for (const todo of activeList.todos) {
      if (
        !todo.parentId &&
        isSubtaskGroupExpanded(subtaskViewPreferences, activeList.id, todo.id)
      ) {
        expanded.add(todo.id);
      }
    }
    return expanded;
  }, [activeList, subtaskViewPreferences]);

  const expandedSubtaskGroupCount = [...activeSubtaskParentIds].filter((parentId) =>
    expandedSubtaskParentIds.has(parentId)
  ).length;
  const allSubtaskGroupsCollapsed =
    activeSubtaskParentIds.size > 0 && expandedSubtaskGroupCount === 0;

  const visibleTodosByPriority = useMemo(() => {
    const grouped = new Map<Priority, TodoItem[]>();
    const completionEffectIds = new Set<string>();
    const expandedCompletedParentIds = new Set<string>();
    if (activeList) {
      for (const todo of activeList.todos) {
        const todoKey = createTodoKey(activeList.id, todo.id);
        if (completionEffectKeys.has(todoKey)) {
          completionEffectIds.add(todo.id);
        }
        if (expandedCompletedSubtaskKeys.has(todoKey)) {
          expandedCompletedParentIds.add(todo.id);
        }
      }
    }
    for (const priority of PRIORITIES) {
      if (isSearchActive) {
        grouped.set(
          priority,
          todoSearchResult.todos.filter((todo) => todo.priority === priority)
        );
        continue;
      }
      const filteredTodos = filterTodoHierarchy(
        (activeList?.todos ?? []).filter((todo) => todo.priority === priority),
        dateFilterField,
        dateFilter,
        showCompleted,
        completionEffectIds,
        { start: customFilterStart, end: customFilterEnd },
        expandedCompletedParentIds,
        todayDateKey
      );
      grouped.set(
        priority,
        filterTodosByExpandedSubtaskGroups(
          filteredTodos,
          activeList?.todos ?? [],
          expandedSubtaskParentIds
        )
      );
    }

    return grouped;
  }, [
    activeList,
    completionEffectKeys,
    customFilterEnd,
    customFilterStart,
    dateFilter,
    dateFilterField,
    expandedCompletedSubtaskKeys,
    expandedSubtaskParentIds,
    isSearchActive,
    showCompleted,
    todayDateKey,
    todoSearchResult
  ]);

  const reviewSummary = useMemo(
    () => createTodoReviewSummary(activeList?.todos ?? [], { start: reviewStart, end: reviewEnd }),
    [activeList, reviewEnd, reviewStart]
  );
  const localReview = useMemo(() => createLocalReview(reviewSummary), [reviewSummary]);
  const ruleReviewDraft = useMemo(
    () =>
      isValidRuleReviewDate(ruleReviewDate)
        ? createRuleReviewDraft(ruleReviewDocuments, ruleReviewDate)
        : null,
    [ruleReviewDate, ruleReviewDocuments]
  );
  const existingRuleReview = ruleReviewDraft
    ? ruleReviews.find((review) => review.id === ruleReviewDraft.id)
    : undefined;
  const selectedRuleReview = ruleReviews.find((review) => review.id === selectedRuleReviewId);
  const displayedRuleReview = selectedRuleReview ?? ruleReviewDraft;

  const floatingFocus = useFloatingFocus({
    todoApi,
    activeDocument: activeList,
    onToggleRequest: handleFloatingTodoToggle,
    onError: handleFloatingFocusError
  });

  const completedCount = activeList?.todos.filter((todo) => todo.completed).length ?? 0;
  const openCount = activeList ? activeList.todos.length - completedCount : 0;
  const canDragTodos = Boolean(activeList && canDragTodosInView(isSearchActive, dateFilter));
  const contextMenuTodo =
    todoContextMenu && activeList?.id === todoContextMenu.listId
      ? activeList.todos.find((todo) => todo.id === todoContextMenu.todo.id) ?? null
      : null;
  const contextMenuMoveToTopTarget =
    activeList && contextMenuTodo
      ? findTodoMoveToTopTarget(activeList.todos, contextMenuTodo)
      : null;
  const contextMenuIsFloating = Boolean(
    todoContextMenu &&
      floatingFocus.isFloating({
        listId: todoContextMenu.listId,
        todoId: todoContextMenu.todo.id
      })
  );
  const draggingTodoItem = activeList?.todos.find((todo) => todo.id === draggingTodo?.todoId);
  const draggingTodoFamilyIds = useMemo(
    () =>
      activeList && draggingTodoItem && !draggingTodoItem.parentId
        ? collectTodoFamilyIds(activeList.todos, draggingTodoItem.id)
        : new Set<string>(),
    [activeList, draggingTodoItem]
  );
  const backupGroups = useMemo(
    () => createBackupGroups(backups, backupPolicy, expandedBackupReasons),
    [backupPolicy, backups, expandedBackupReasons]
  );
  const isRemoteMode = Boolean(remoteConfig);
  const canUseLocalMode = hasLocalTodoApi();
  const savedRemoteConfig = remoteConfig ?? getSavedRemoteConfig();
  const canUploadLocalMarkdown = Boolean(
    savedRemoteConfig && window.todoApi?.openTodoList && window.todoApi.exportMarkdown
  );
  const canUndo = Boolean(todoApi?.importMarkdown && undoStack.length > 0);

  function setActiveDocument(document: TodoListDocument | null): void {
    let normalizedDocument = document;
    if (document) {
      const uniqueTodos = deduplicateTodosById(document.todos);
      if (uniqueTodos !== document.todos) {
        normalizedDocument = { ...document, todos: uniqueTodos };
      }
    }
    activeListIdRef.current = normalizedDocument?.id ?? null;
    activeDocumentRef.current = normalizedDocument;
    setActiveList(normalizedDocument);
  }

  async function loadLists(
    api = todoApi,
    preferredListId = activeListIdRef.current,
    options: LoadListsOptions = {}
  ): Promise<void> {
    if (!api) {
      return;
    }

    await runAction(async () => {
      const summaries = await api.listTodoLists();
      setLists(summaries);
      if (isAndroidReminderPlatform()) {
        void reconcileAllTodoListReminders(api, summaries).catch((error: unknown) => {
          setStatus({ kind: "error", message: readApiError(error) });
        });
      }
      const nextList =
        summaries.find((summary) => summary.id === preferredListId) ?? summaries[0];
      if (nextList) {
        if (
          options.preserveActiveDocument &&
          activeDocumentRef.current?.id === nextList.id
        ) {
          return;
        }

        const document = await api.readTodoList(nextList.id);
        setActiveDocument(document);
      } else {
        setActiveDocument(null);
      }
      setSyncStatus(api.getSyncStatus?.() ?? createLocalSyncStatus());
    }, "已刷新 TodoList");
  }

  async function reconcileAllTodoListReminders(
    api: TodoApi,
    summaries: TodoListSummary[]
  ): Promise<void> {
    await cancelMissingTodoListReminders(new Set(summaries.map((summary) => summary.id)));
    for (const summary of summaries) {
      const document =
        activeDocumentRef.current?.id === summary.id
          ? activeDocumentRef.current
          : await api.readTodoList(summary.id);
      if (document) await reconcileTodoListReminders(document);
    }
  }

  async function openTodoReminderTarget(target: TodoReminderTarget): Promise<void> {
    const api = todoApi;
    if (!api) return;
    await runAction(async () => {
      const document = await api.readTodoList(target.listId);
      setActiveDocument(document);
      setWorkspaceView("todos");
      setDateFilter("all");
      setShowCompleted(false);
      closeTodoSearch();
      setNotificationTargetTodoId(target.todoId);
    }, "已打开提醒待办");
  }

  async function createList(mode: "managed" | "external"): Promise<void> {
    if (!todoApi) {
      return;
    }

    const name = newListName.trim();
    if (!name) {
      setStatus({ kind: "error", message: "请先输入 TodoList 名称" });
      return;
    }

    await runAction(async () => {
      const document = await todoApi.createTodoList({
        name,
        mode: isRemoteMode ? "managed" : mode
      });
      setActiveDocument(document);
      setNewListName("");
      setIsCreateSheetOpen(false);
      await refreshListSummaries();
    }, "已创建 TodoList");
  }

  async function openExternalList(): Promise<void> {
    if (!todoApi) {
      return;
    }

    await runAction(async () => {
      const document = await todoApi.openTodoList();
      if (!document) {
        return;
      }
      setActiveDocument(document);
      setIsCreateSheetOpen(false);
      await refreshListSummaries();
    }, "已打开 Markdown 文件");
  }

  async function importMarkdown(event: ChangeEvent<HTMLInputElement>): Promise<void> {
    const file = event.target.files?.[0];
    event.target.value = "";
    const api = todoApi;
    if (!file || !hasImportMarkdown(api)) {
      return;
    }

    await runAction(async () => {
      const markdown = await file.text();
      const document = await api.importMarkdown({
        name: file.name.replace(/\.md$/i, ""),
        markdown
      });
      setActiveDocument(document);
      setIsCreateSheetOpen(false);
      await refreshListSummaries();
    }, "已导入 Markdown");
  }

  async function exportMarkdown(): Promise<void> {
    const api = todoApi;
    if (!activeList || !hasExportMarkdown(api)) {
      return;
    }

    await runAction(async () => {
      const result = await api.exportMarkdown(activeList.id);
      downloadTextFile(result.fileName, result.markdown);
    }, "已导出 Markdown");
  }

  async function uploadSelectedLocalListToCloud(): Promise<void> {
    const localApi = window.todoApi;
    if (!localApi?.openTodoList || !localApi.exportMarkdown) {
      setStatus({ kind: "error", message: "当前客户端不能选择本地 Markdown" });
      return;
    }

    const savedConfig = remoteConfig ?? getSavedRemoteConfig();
    if (!savedConfig) {
      setStatus({ kind: "error", message: "请先填写并连接同步服务器" });
      return;
    }

    await runAction(async () => {
      const localDocument = await localApi.openTodoList();
      if (!localDocument) {
        return "已取消选择本地 MD";
      }

      const localMarkdown = await localApi.exportMarkdown?.(localDocument.id);
      if (!localMarkdown) {
        throw new Error("本地 Markdown 导出失败");
      }

      const remoteApi = new RemoteTodoApi(savedConfig, {
        remoteModeEnabled: false,
        autoStart: false
      });

      try {
        const remoteDocument = await remoteApi.importMarkdown({
          id: localDocument.id,
          name: localDocument.name,
          markdown: localMarkdown.markdown
        });
        const enabledConfig = saveRemoteConfig(savedConfig);
        setRemoteConfig(enabledConfig);
        setActiveDocument(remoteDocument);
        setIsSettingsSheetOpen(false);
        setStatus({ kind: "idle", message: "本地 MD 已同步到云端" });
      } finally {
        remoteApi.dispose();
      }
    }, "本地 MD 已同步到云端");
  }

  async function syncCloudListToLocal(): Promise<void> {
    const localApi = window.todoApi;
    if (!activeList || !todoApi?.exportMarkdown || !localApi?.saveMarkdownToLocal) {
      return;
    }

    await runAction(async () => {
      const remoteMarkdown = await todoApi.exportMarkdown?.(activeList.id);
      if (!remoteMarkdown) {
        throw new Error("云端 Markdown 导出失败");
      }

      const localDocument = await localApi.saveMarkdownToLocal?.({
        id: activeList.id,
        name: activeList.name,
        markdown: remoteMarkdown.markdown
      });
      if (!localDocument) {
        throw new Error("本地 Markdown 保存失败");
      }

      forgetRemoteConfig();
      setRemoteConfig(null);
      setTodoApi(createTodoApi(null));
      setActiveDocument(localDocument);
      setStatus({ kind: "idle", message: "云端 MD 已同步到本地" });
    }, "云端 MD 已同步到本地");
  }

  async function selectList(listId: string): Promise<void> {
    if (!todoApi) {
      return;
    }

    await runAction(async () => {
      const document = await todoApi.readTodoList(listId);
      setActiveDocument(document);
    }, "已切换 TodoList");
  }

  async function removeListFromApp(listId: string): Promise<void> {
    if (!todoApi) {
      return;
    }

    await runAction(async () => {
      const summaries = await todoApi.removeTodoList(listId);
      await cancelTodoListReminders(listId);
      setLists(summaries);

      if (activeList?.id !== listId) {
        return;
      }

      const nextList = summaries[0];
      if (!nextList) {
        setActiveDocument(null);
        return;
      }

      const document = await todoApi.readTodoList(nextList.id);
      setActiveDocument(document);
    }, isRemoteMode ? "已删除列表" : "已从列表移除");
  }

  async function addTodo(priority: Priority): Promise<void> {
    if (!activeList || !todoApi) {
      return;
    }

    const draft = drafts[priority];
    const text = draft.trim();
    if (!text) {
      setStatus({ kind: "error", message: "待办内容不能为空" });
      return;
    }
    if (savingTodoPrioritiesRef.current.size > 0) return;

    const api = todoApi;
    const undoDocument = cloneDocument(activeList);
    savingTodoPrioritiesRef.current.add(priority);
    setSavingTodoPriority(priority);
    setDrafts((current) =>
      current[priority] === draft ? { ...current, [priority]: "" } : current
    );
    try {
      await runAction(async () => {
        let document: TodoListDocument;
        try {
          document = await persistTodoChange(undoDocument, "已撤销新增待办", () =>
            api.addTodo({
              listId: undoDocument.id,
              priority,
              text
            })
          );
        } catch (error) {
          setDrafts((current) =>
            current[priority] ? current : { ...current, [priority]: draft }
          );
          throw error;
        }
        if (activeListIdRef.current === document.id) setActiveDocument(document);
        await refreshListSummaries();
      }, "已添加待办");
    } finally {
      savingTodoPrioritiesRef.current.delete(priority);
      setSavingTodoPriority((current) => (current === priority ? null : current));
    }
  }

  async function toggleTodo(todo: TodoItem): Promise<void> {
    if (!activeList || !todoApi) {
      return;
    }

    const nextCompleted = !todo.completed;
    await runAction(async () => {
      await persistTodoCompletion(activeList, todo, nextCompleted, true);
    }, getTodoCompletionMessage(todo, nextCompleted));
  }

  function openListContextMenu(event: MouseEvent<HTMLButtonElement>, listId: string): void {
    event.preventDefault();
    event.stopPropagation();
    setTodoContextMenu(null);
    setListContextMenu({
      listId,
      x: clampMenuPosition(event.clientX, window.innerWidth, listContextMenuSize.width),
      y: clampMenuPosition(event.clientY, window.innerHeight, listContextMenuSize.height)
    });
  }

  function beginListRename(listId: string): void {
    const list = lists.find((item) => item.id === listId);
    setListContextMenu(null);
    if (!list) return;
    cancelledListRenameBlurRef.current = null;
    setEditingListName({ listId, name: list.name });
  }

  async function saveListRename(listId: string, draftName: string): Promise<void> {
    const api = todoApi;
    if (!api || savingListRenameIdsRef.current.has(listId)) return;
    const name = draftName.trim().replace(/\s+/gu, " ");
    if (!name) {
      setStatus({ kind: "error", message: "TodoList 名称不能为空" });
      window.requestAnimationFrame(() => listRenameInputRef.current?.focus());
      return;
    }

    savingListRenameIdsRef.current.add(listId);
    setSavingListRenameId(listId);
    activeMutationListIdRef.current = listId;
    await runAction(async () => {
      try {
        const document = await api.renameTodoList({ listId, name });
        setLists(await api.listTodoLists());
        if (activeListIdRef.current === listId) setActiveDocument(document);
        setEditingListName((current) => (current?.listId === listId ? null : current));
      } finally {
        if (activeMutationListIdRef.current === listId) activeMutationListIdRef.current = null;
      }
    }, "已重命名列表");
    savingListRenameIdsRef.current.delete(listId);
    setSavingListRenameId((current) => (current === listId ? null : current));
  }

  async function persistTodoCompletion(
    documentBeforeChange: TodoListDocument,
    todo: TodoItem,
    completed: boolean,
    recordUndo: boolean
  ): Promise<TodoListDocument> {
    const api = todoApi;
    if (!api) throw new Error("TodoApi unavailable");
    const isActiveDocument = activeListIdRef.current === documentBeforeChange.id;
    if (isActiveDocument) {
      if (completed) startCompletionEffect(documentBeforeChange.id, todo.id);
      else stopCompletionEffect(documentBeforeChange.id, todo.id);
    }

    let document: TodoListDocument;
    try {
      const mutation = () =>
        api.toggleTodo({
          listId: documentBeforeChange.id,
          todoId: todo.id,
          completed
        });
      document = recordUndo
        ? await persistTodoChange(
            cloneDocument(documentBeforeChange),
            "已撤销完成状态",
            mutation
          )
        : await mutation();
    } catch (error) {
      if (isActiveDocument && completed) stopCompletionEffect(documentBeforeChange.id, todo.id);
      throw error;
    }

    if (activeListIdRef.current === document.id) setActiveDocument(document);
    await refreshListSummaries();
    return document;
  }

  async function handleFloatingTodoToggle(request: FloatingTodoToggleRequest): Promise<void> {
    const api = todoApi;
    if (!api) throw new Error("请先连接同步服务器");
    const currentDocument = activeDocumentRef.current;
    const document =
      currentDocument?.id === request.ref.listId
        ? currentDocument
        : await api.readTodoList(request.ref.listId);
    const todo = document.todos.find((item) => item.id === request.ref.todoId);
    if (!todo) throw new Error("悬浮待办已不存在");
    if (todo.completed === request.completed) return;

    try {
      await persistTodoCompletion(
        document,
        todo,
        request.completed,
        activeListIdRef.current === document.id
      );
      setStatus({
        kind: "idle",
        message: getTodoCompletionMessage(todo, request.completed)
      });
    } catch (error) {
      setStatus({ kind: "error", message: readApiError(error) });
      throw error;
    }
  }

  function handleFloatingFocusError(error: unknown): void {
    setStatus({ kind: "error", message: readApiError(error) });
  }

  async function toggleFloatingTodo(ref: FloatingTodoReference): Promise<void> {
    try {
      const added = await floatingFocus.toggleFloating(ref);
      setStatus({
        kind: "idle",
        message: added ? "已加入专注队列" : "已取消悬浮"
      });
    } catch (error) {
      handleFloatingFocusError(error);
    }
  }

  async function toggleContextMenuFloatingTodo(menuState: TodoContextMenuState): Promise<void> {
    setTodoContextMenu(null);
    clearTodoLongPress();
    await toggleFloatingTodo({ listId: menuState.listId, todoId: menuState.todo.id });
  }

  async function addSubtask(
    parent: TodoItem,
    mode: SubtaskSubmitMode = "close",
    draft: SubtaskDraftState | null = subtaskDraft
  ): Promise<void> {
    if (!activeList || !todoApi || draft?.parentId !== parent.id) return;
    const text = draft.text.trim();
    if (!text) {
      setStatus({ kind: "error", message: "子待办内容不能为空" });
      return;
    }
    if (savingSubtaskParentIdsRef.current.has(parent.id)) return;

    const api = todoApi;
    const undoDocument = cloneDocument(activeList);
    savingSubtaskParentIdsRef.current.add(parent.id);
    setSavingSubtaskParentId(parent.id);
    try {
      await runAction(async () => {
        const document = await persistTodoChange(undoDocument, "已撤销新增子待办", () =>
          api.addTodo({
            listId: undoDocument.id,
            priority: parent.priority,
            parentId: parent.id,
            text
          })
        );
        if (activeListIdRef.current === document.id) {
          setActiveDocument(document);
          setSubtaskDraft((current) => getSubtaskDraftAfterSuccess(current, draft, mode));
          if (mode === "continue") {
            window.requestAnimationFrame(() => {
              if (!subtaskInputRef.current) return;
              subtaskInputRef.current.style.height = "auto";
              subtaskInputRef.current.focus();
            });
          }
        }
        await refreshListSummaries();
        return mode === "continue" ? "已添加子待办，可继续输入" : undefined;
      }, "已添加子待办");
    } finally {
      savingSubtaskParentIdsRef.current.delete(parent.id);
      setSavingSubtaskParentId((current) => (current === parent.id ? null : current));
    }
  }

  async function saveTodoEdit(
    todo: TodoItem,
    edit: EditingTodoState
  ): Promise<void> {
    if (!activeList || !todoApi) {
      return;
    }

    const {
      text,
      dueDate,
      recurrenceUnit,
      recurrenceInterval,
      recurrenceWeekdays,
      recurrenceDayOfMonth,
      reminderEnabled,
      dueTime
    } = edit;
    const nextText = text.trim();
    if (
      recurrenceUnit !== "none" &&
      (!Number.isInteger(recurrenceInterval) || recurrenceInterval < 1 || recurrenceInterval > 365)
    ) {
      setStatus({ kind: "error", message: "重复间隔需要在 1 到 365 之间" });
      return;
    }
    if (
      recurrenceUnit === "week" &&
      recurrenceWeekdays.length === 0
    ) {
      setStatus({ kind: "error", message: "按周重复至少需要选择一个星期。" });
      return;
    }
    if (
      recurrenceUnit === "month" &&
      (!Number.isInteger(recurrenceDayOfMonth) ||
        recurrenceDayOfMonth < 1 ||
        recurrenceDayOfMonth > 31)
    ) {
      setStatus({ kind: "error", message: "每月日期需要在 1 到 31 之间" });
      return;
    }
    const recurrence = createRecurrenceFromEdit(edit, todo.recurrence);
    const normalizedDueTime = normalizeTodoTime(dueTime);
    if ((recurrence || dueDate || reminderEnabled) && !normalizedDueTime) {
      setStatus({ kind: "error", message: "截止时间无效" });
      return;
    }
    const recurrenceChanged = !isSameRecurrence(todo.recurrence, recurrence);
    const previousDueTime = todo.dueTime ?? todo.reminder?.time ?? DEFAULT_TODO_DUE_TIME;
    let nextDueDate = dueDate;
    if (
      recurrence &&
      normalizedDueTime &&
      (recurrenceChanged || previousDueTime !== normalizedDueTime || !nextDueDate)
    ) {
      try {
        nextDueDate = calculateFirstRecurrenceDate(new Date(), recurrence, normalizedDueTime);
      } catch {
        setStatus({ kind: "error", message: "无法根据重复规则计算下次截止日期" });
        return;
      }
    }
    const nextDueTime = nextDueDate && normalizedDueTime ? normalizedDueTime : null;
    const recurrenceSeries =
      recurrence?.unit === "week" && recurrence.weekdays?.length && nextDueDate
        ? {
            id: todo.recurrenceSeries?.id ?? createClientId("series"),
            anchorDate:
              recurrenceChanged || !todo.recurrenceSeries?.anchorDate
                ? nextDueDate
                : todo.recurrenceSeries.anchorDate,
            occurrenceDate: nextDueDate
          }
        : null;
    const recurrenceSeriesChanged = !isSameRecurrenceSeries(
      todo.recurrenceSeries,
      recurrenceSeries
    );
    if (reminderEnabled && !nextDueDate) {
      setStatus({ kind: "error", message: "请先设置截止日期或重复规则" });
      return;
    }
    const reminder = createDeadlineReminder(reminderEnabled, normalizedDueTime ?? "");
    if (reminderEnabled && !reminder) {
      setStatus({ kind: "error", message: "截止时间无效" });
      return;
    }
    const reminderChanged = !isSameReminder(todo.reminder, reminder);
    const dueTimeChanged = (todo.dueTime ?? null) !== nextDueTime;
    if (
      nextText === todo.text &&
      nextDueDate === (todo.dueDate ?? "") &&
      !recurrenceChanged &&
      !recurrenceSeriesChanged &&
      !dueTimeChanged &&
      !reminderChanged
    ) {
      setEditingTodo((current) => (current === edit ? null : current));
      return;
    }

    if (!nextText) {
      setStatus({ kind: "error", message: "待办内容不能为空" });
      return;
    }

    if (savingTodoEditIdsRef.current.has(todo.id)) {
      return;
    }

    const isAndroid = isAndroidReminderPlatform();
    const undoDocument = cloneDocument(activeList);
    savingTodoEditIdsRef.current.add(todo.id);
    try {
      await runAction(async () => {
        const request: UpdateTodoRequest = {
          listId: activeList.id,
          todoId: todo.id,
          text: nextText,
          dueDate: nextDueDate || null
        };
        if (dueTimeChanged) request.dueTime = nextDueTime;
        if (recurrenceChanged) request.recurrence = recurrence;
        if (
          recurrenceSeriesChanged ||
          (recurrenceSeries && (recurrenceChanged || reminderChanged))
        ) {
          request.recurrenceSeries = recurrenceSeries;
        }
        if (reminderChanged) request.reminder = reminder;
        const delivery = await persistTodoChangeWithReminderDelivery({
          persist: () =>
            persistTodoChange(undoDocument, "已撤销编辑待办", () => todoApi.updateTodo(request)),
          onPersisted: (document) => {
            if (activeListIdRef.current === document.id) {
              setActiveDocument(document);
            }
            setEditingTodo((current) => (current === edit ? null : current));
          },
          requestPermission:
            reminderEnabled && isAndroid ? requestTodoReminderPermission : null,
          reconcile: reconcileTodoListReminders
        });
        await refreshListSummaries();
        if (reminderEnabled && isAndroid) {
          if (delivery.permissionFailed || !delivery.permission?.granted) {
            return "截止时间已保存，请在系统设置中允许通知";
          }
          if (delivery.schedulingFailed) {
            return "截止时间已保存，但系统通知安排失败，请稍后重试";
          }
          return !delivery.permission.exact
            ? "已安排截止提醒，系统可能小幅延迟"
            : "已安排截止提醒";
        }
        if (isAndroid && delivery.schedulingFailed) {
          return "待办已保存，但系统提醒清理失败，请稍后重试";
        }
        if (reminderEnabled) return "已保存截止时间，将在手机端提醒";
        return undefined;
      }, "已更新待办");
    } finally {
      savingTodoEditIdsRef.current.delete(todo.id);
    }
  }

  async function deleteTodoItem(menuState: TodoContextMenuState): Promise<void> {
    if (!activeList || !todoApi) {
      return;
    }

    const undoDocument = cloneDocument(activeList);
    setTodoContextMenu(null);
    clearCopyTimer();
    stopCompletionEffect(menuState.listId, menuState.todo.id);

    if (editingTodo?.todoId === menuState.todo.id) {
      setEditingTodo(null);
    }

    await runAction(async () => {
      const document = await persistTodoChange(undoDocument, "已撤销删除待办", () =>
        todoApi.deleteTodo({
          listId: menuState.listId,
          todoId: menuState.todo.id
        })
      );
      setActiveDocument(document);
      await refreshListSummaries();
    }, menuState.todo.recurrenceSeries ? "已删除本次待办" : "已删除待办");
  }

  async function stopTodoSeries(menuState: TodoContextMenuState): Promise<void> {
    if (!activeList || !todoApi || !menuState.todo.recurrenceSeries) return;
    const undoDocument = cloneDocument(activeList);
    setTodoContextMenu(null);
    clearCopyTimer();

    await runAction(async () => {
      const document = await persistTodoChange(undoDocument, "已撤销停止重复系列", () =>
        todoApi.updateTodo({
          listId: menuState.listId,
          todoId: menuState.todo.id,
          text: menuState.todo.text,
          recurrence: null,
          recurrenceSeries: null
        })
      );
      setActiveDocument(document);
      await reconcileTodoListReminders(document);
      await refreshListSummaries();
    }, "已停止重复系列，历史记录已保留");
  }

  async function moveTodoToTop(menuState: TodoContextMenuState): Promise<void> {
    setTodoContextMenu(null);
    clearTodoLongPress();
    if (!activeList || !todoApi || activeList.id !== menuState.listId) {
      return;
    }

    const todo = activeList.todos.find((item) => item.id === menuState.todo.id);
    const targetTodo = todo ? findTodoMoveToTopTarget(activeList.todos, todo) : null;
    if (!todo || !targetTodo) {
      return;
    }

    await reorderTodo(todo, targetTodo);
  }

  async function reorderTodo(todo: TodoItem, targetTodo: TodoItem): Promise<void> {
    if (
      !activeList ||
      !todoApi ||
      todo.id === targetTodo.id ||
      todo.priority !== targetTodo.priority ||
      todo.parentId !== targetTodo.parentId
    ) {
      clearDragState();
      return;
    }

    const undoDocument = cloneDocument(activeList);
    await runAction(async () => {
      const document = await persistTodoChange(undoDocument, "已撤销调整顺序", () =>
        todoApi.reorderTodo({
          listId: activeList.id,
          todoId: todo.id,
          targetTodoId: targetTodo.id
        })
      );
      setActiveDocument(document);
      await refreshListSummaries();
    }, "已调整待办顺序");
    clearDragState();
  }

  async function moveTodo(
    todo: TodoItem,
    targetPriority: Priority,
    targetTodo?: TodoItem
  ): Promise<void> {
    if (
      !activeList ||
      !todoApi ||
      todo.parentId ||
      targetTodo?.parentId ||
      (targetTodo?.priority !== undefined && targetTodo.priority !== targetPriority) ||
      targetTodo?.id === todo.id
    ) {
      clearDragState();
      return;
    }

    const request: MoveTodoRequest = {
      listId: activeList.id,
      todoId: todo.id,
      targetPriority
    };
    if (targetTodo) request.targetTodoId = targetTodo.id;
    const undoDocument = cloneDocument(activeList);
    await runAction(async () => {
      const document = await persistTodoChange(undoDocument, "已撤销跨优先级移动", () =>
        todoApi.moveTodo(request)
      );
      setActiveDocument(document);
      await refreshListSummaries();
    }, `已移动到 ${targetPriority}`);
    clearDragState();
  }

  async function revealActiveFile(): Promise<void> {
    if (!activeList || !todoApi) {
      return;
    }

    await runAction(async () => {
      await todoApi.revealFile(activeList.id);
    }, "已在文件管理器中定位");
  }

  async function copyTodoText(text: string): Promise<void> {
    await runAction(async () => {
      await navigator.clipboard.writeText(text);
    }, "已复制待办内容");
  }

  function scheduleCopyTodoText(text: string): void {
    clearCopyTimer();
    copyTimerRef.current = window.setTimeout(() => {
      copyTimerRef.current = null;
      void copyTodoText(text);
    }, 180);
  }

  function connectRemoteServer(): void {
    const serverUrl = serverUrlDraft.trim();
    const accessKey = accessKeyDraft.trim();
    if (!serverUrl || !accessKey) {
      setStatus({ kind: "error", message: "请填写服务器地址和访问密钥" });
      return;
    }

    try {
      const normalizedUrl = new URL(serverUrl).toString().replace(/\/+$/u, "");
      const config = saveRemoteConfig({ serverUrl: normalizedUrl, accessKey });
      setRemoteConfig(config);
      setIsSettingsSheetOpen(false);
      setStatus({ kind: "idle", message: "已保存同步服务器" });
    } catch {
      setStatus({ kind: "error", message: "服务器地址格式不正确" });
    }
  }

  function switchToLocalMode(): void {
    forgetRemoteConfig();
    setRemoteConfig(null);
    setTodoApi(createTodoApi(null));
    setStatus({ kind: "idle", message: "已切换到本地模式" });
  }

  function removeSavedRemoteServer(): void {
    deleteSavedRemoteConfig();
    setRemoteConfig(null);
    setServerUrlDraft("");
    setAccessKeyDraft("");
    setTodoApi(createTodoApi(null));
    setStatus({ kind: "idle", message: "已删除服务器信息" });
  }

  function startEditingTodo(todo: TodoItem): void {
    clearCopyTimer();
    setTodoContextMenu(null);
    setEditingTodo({
      todoId: todo.id,
      text: todo.text,
      dueDate: todo.dueDate ?? "",
      recurrenceUnit: todo.recurrence?.unit ?? "none",
      recurrenceInterval: todo.recurrence?.interval ?? 1,
      recurrenceWeekdays:
        todo.recurrence?.weekdays ?? [getIsoWeekday(todo.dueDate ?? getTodayDateKey())],
      recurrenceWeekdaysConfigured: Boolean(todo.recurrence?.weekdays?.length),
      recurrenceDayOfMonth:
        todo.recurrence?.dayOfMonth ?? getDayOfMonth(todo.dueDate ?? getTodayDateKey()),
      reminderEnabled: Boolean(todo.reminder),
      dueTime: todo.dueTime ?? todo.reminder?.time ?? DEFAULT_TODO_DUE_TIME
    });
  }

  function openSubtaskDraft(todo: TodoItem): void {
    ensureSubtaskGroupExpanded(todo.id);
    setSubtaskDraft({ parentId: todo.id, text: "" });
  }

  function persistSubtaskViewPreferences(next: SubtaskViewPreferences): boolean {
    if (next === subtaskViewPreferences) return true;
    if (!writeSubtaskViewPreferences(window.localStorage, next)) {
      setStatus({ kind: "error", message: "无法保存子待办展开状态，请检查本地存储权限" });
      return false;
    }
    setSubtaskViewPreferences(next);
    return true;
  }

  function toggleSidebar(): void {
    const next: SidebarPreferences = {
      version: 1,
      collapsed: !sidebarPreferencesRef.current.collapsed
    };
    if (!writeSidebarPreferences(() => window.localStorage, next)) {
      setStatus({ kind: "error", message: "无法保存侧边栏状态，请检查本地存储权限" });
      return;
    }
    sidebarPreferencesRef.current = next;
    setSidebarPreferences(next);
  }

  function ensureSubtaskGroupExpanded(parentId: string): void {
    if (!activeList || isSubtaskGroupExpanded(subtaskViewPreferences, activeList.id, parentId)) {
      return;
    }
    persistSubtaskViewPreferences(
      setSubtaskGroupExpanded(subtaskViewPreferences, activeList.id, parentId, true)
    );
  }

  function toggleParentSubtaskGroup(parentId: string): void {
    if (!activeList) return;
    persistSubtaskViewPreferences(
      toggleSubtaskGroup(subtaskViewPreferences, activeList.id, parentId)
    );
  }

  function toggleAllSubtaskGroups(): void {
    if (!activeList || activeSubtaskParentIds.size === 0) return;
    persistSubtaskViewPreferences(
      setAllSubtaskGroupsCollapsed(
        subtaskViewPreferences,
        activeList.id,
        expandedSubtaskGroupCount > 0
      )
    );
  }

  function toggleCompletedSubtasks(parentId: string): void {
    if (!activeList) return;
    const parentKey = createTodoKey(activeList.id, parentId);
    setExpandedCompletedSubtaskKeys((current) => {
      const next = new Set(current);
      if (next.has(parentKey)) next.delete(parentKey);
      else next.add(parentKey);
      return next;
    });
  }

  function openTodoSearch(): void {
    if (!activeList) return;
    setWorkspaceView("todos");
    setIsSearchOpen(true);
    window.requestAnimationFrame(() => {
      searchInputRef.current?.focus();
      searchInputRef.current?.select();
    });
  }

  function closeTodoSearch(): void {
    setIsSearchOpen(false);
    setSearchQuery("");
    setActiveSearchResultIndex(0);
  }

  function navigateSearchResult(direction: 1 | -1): void {
    if (searchMatchIds.length === 0) return;
    const nextIndex =
      (currentSearchResultIndex + direction + searchMatchIds.length) % searchMatchIds.length;
    const nextTodoId = searchMatchIds[nextIndex];
    setActiveSearchResultIndex(nextIndex);
    window.requestAnimationFrame(() => {
      const element = nextTodoId ? searchResultElementsRef.current.get(nextTodoId) : null;
      element?.scrollIntoView({
        block: "center",
        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth"
      });
    });
  }

  async function loadRuleReviewWorkspace(api = todoApi): Promise<void> {
    if (!api) return;
    setIsRuleReviewLoading(true);
    try {
      const summaries = await api.listTodoLists();
      const [documents, reviews] = await Promise.all([
        Promise.all(summaries.map((summary) => api.readTodoList(summary.id))),
        api.listRuleReviews()
      ]);
      setRuleReviewDocuments(documents);
      setRuleReviews(reviews);
      setSelectedRuleReviewId((current) =>
        current && reviews.some((review) => review.id === current) ? current : null
      );
    } catch (error) {
      setStatus({ kind: "error", message: readApiError(error) });
    } finally {
      setIsRuleReviewLoading(false);
    }
  }

  async function saveCurrentRuleReview(): Promise<void> {
    if (!todoApi || !ruleReviewDraft) {
      setStatus({ kind: "error", message: "请选择有效的复盘日期" });
      return;
    }
    setIsRuleReviewSaving(true);
    setStatus({ kind: "loading", message: existingRuleReview ? "正在更新数据复盘" : "正在保存数据复盘" });
    try {
      const reviews = await todoApi.saveRuleReview({
        date: ruleReviewDraft.date,
        content: ruleReviewDraft.content,
        statistics: ruleReviewDraft.statistics,
        ruleVersion: ruleReviewDraft.ruleVersion,
        generatedAt: new Date().toISOString()
      });
      setRuleReviews(reviews);
      setSelectedRuleReviewId(ruleReviewDraft.id);
      setStatus({
        kind: "idle",
        message: existingRuleReview
          ? "数据复盘已更新并永久保存"
          : "数据复盘已保存，离线更改会在恢复连接后同步"
      });
    } catch (error) {
      setStatus({ kind: "error", message: readApiError(error) });
    } finally {
      setIsRuleReviewSaving(false);
    }
  }

  function saveAiSettings(): void {
    const endpoint = aiEndpoint.trim();
    const model = aiModel.trim();
    const prompt = aiPrompt.trim();
    if (!prompt) {
      setStatus({ kind: "error", message: "AI 提示词不能为空" });
      return;
    }
    window.localStorage.setItem(
      aiSettingsStorageKey,
      JSON.stringify({ endpoint, model, prompt })
    );
    setAiEndpoint(endpoint);
    setAiModel(model);
    setAiPrompt(prompt);
    setStatus({ kind: "idle", message: "已保存 AI 设置，API Key 仅在本次运行中保留" });
  }

  async function createAiReview(): Promise<void> {
    if (!activeList || !todoApi) return;
    setIsAiReviewLoading(true);
    setStatus({ kind: "loading", message: "AI 正在生成复盘" });
    try {
      const content = await generateAiReview(reviewSummary, {
        endpoint: aiEndpoint,
        model: aiModel,
        apiKey: aiApiKey,
        prompt: aiPrompt
      });
      const document = await todoApi.saveReview({
        listId: activeList.id,
        startDate: reviewSummary.range.start,
        endDate: reviewSummary.range.end,
        content,
        prompt: aiPrompt
      });
      setActiveDocument(document);
      setAiReview(content);
      setSelectedReviewId(document.reviews?.[0]?.id ?? null);
      await refreshListSummaries();
      setStatus({ kind: "idle", message: "AI 复盘已生成并永久保存" });
    } catch (error) {
      setStatus({ kind: "error", message: readApiError(error) });
    } finally {
      setIsAiReviewLoading(false);
    }
  }

  function showTodoContextMenu(listId: string, todo: TodoItem, x: number, y: number): void {
    clearCopyTimer();
    const menuItemCount =
      2 + (todo.recurrenceSeries ? 1 : 0) + (floatingFocus.isAvailable ? 1 : 0);
    const menuHeight =
      menuItemCount * todoContextMenuSize.itemHeight + todoContextMenuSize.verticalChrome;
    setTodoContextMenu({
      listId,
      todo,
      x: clampMenuPosition(x, window.innerWidth, todoContextMenuSize.width),
      y: clampMenuPosition(y, window.innerHeight, menuHeight)
    });
  }

  function revealTodoMeta(todoId: string): void {
    if (!window.matchMedia("(min-width: 981px)").matches) return;
    setRevealedTodoMeta((current) =>
      current?.todoId === todoId ? current : { todoId, offsetY: 0 }
    );
  }

  function hideTodoMetaWhenInactive(todoId: string, row: HTMLLIElement): void {
    window.requestAnimationFrame(() => {
      if (row.matches(":hover") || row.contains(document.activeElement)) return;
      setRevealedTodoMeta((current) => (current?.todoId === todoId ? null : current));
    });
  }

  function openTodoContextMenu(
    event: MouseEvent<HTMLLIElement>,
    listId: string,
    todo: TodoItem
  ): void {
    if (event.target instanceof HTMLElement && event.target.closest(".todo-edit-input")) {
      return;
    }

    event.preventDefault();
    clearTodoLongPress();
    const pointerType = (event.nativeEvent as globalThis.PointerEvent).pointerType;
    if (pointerType && pointerType !== "mouse") {
      suppressNextTodoClick(todo.id);
    }
    showTodoContextMenu(listId, todo, event.clientX, event.clientY);
  }

  function startTodoLongPress(
    event: ReactPointerEvent<HTMLLIElement>,
    listId: string,
    todo: TodoItem
  ): void {
    if (
      event.pointerType === "mouse" ||
      (event.target instanceof HTMLElement && event.target.closest(".todo-edit-input"))
    ) {
      return;
    }

    clearTodoLongPress();
    const start = { pointerId: event.pointerId, x: event.clientX, y: event.clientY };
    todoLongPressStartRef.current = start;
    todoLongPressTimerRef.current = window.setTimeout(() => {
      if (todoLongPressStartRef.current?.pointerId !== start.pointerId) {
        return;
      }

      todoLongPressTimerRef.current = null;
      suppressNextTodoClick(todo.id);
      showTodoContextMenu(listId, todo, start.x, start.y);
    }, todoLongPressDurationMs);
  }

  function trackTodoLongPress(event: ReactPointerEvent<HTMLLIElement>): void {
    const start = todoLongPressStartRef.current;
    if (
      start?.pointerId === event.pointerId &&
      hasLongPressMoved(start.x, start.y, event.clientX, event.clientY)
    ) {
      clearTodoLongPress();
    }
  }

  function suppressTodoClickAfterLongPress(
    event: MouseEvent<HTMLLIElement>,
    todoId: string
  ): void {
    const suppressedClick = suppressedTodoClickRef.current;
    if (!suppressedClick || suppressedClick.todoId !== todoId) {
      return;
    }

    suppressedTodoClickRef.current = null;
    if (suppressedClick.expiresAt < Date.now()) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
  }

  function suppressNextTodoClick(todoId: string): void {
    suppressedTodoClickRef.current = {
      todoId,
      expiresAt: Date.now() + todoLongPressClickSuppressionMs
    };
  }

  function clearTodoLongPress(): void {
    if (todoLongPressTimerRef.current !== null) {
      window.clearTimeout(todoLongPressTimerRef.current);
      todoLongPressTimerRef.current = null;
    }
    todoLongPressStartRef.current = null;
  }

  function startDraggingTodo(todo: TodoItem): void {
    clearCopyTimer();
    setTodoContextMenu(null);
    setDraggingTodo({ priority: todo.priority, todoId: todo.id });
  }

  function clearDragState(): void {
    setDraggingTodo(null);
    setTodoDropTarget(null);
  }

  function clearCopyTimer(): void {
    if (copyTimerRef.current === null) {
      return;
    }

    window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = null;
  }

  function startCompletionEffect(listId: string, todoId: string): void {
    const effectKey = createTodoKey(listId, todoId);
    stopCompletionEffect(listId, todoId);

    setCompletionEffectKeys((current) => {
      const next = new Set(current);
      next.add(effectKey);
      return next;
    });

    const timerId = window.setTimeout(() => {
      completionEffectTimersRef.current.delete(effectKey);
      setCompletionEffectKeys((current) => {
        if (!current.has(effectKey)) {
          return current;
        }

        const next = new Set(current);
        next.delete(effectKey);
        return next;
      });
    }, completionEffectDurationMs);

    completionEffectTimersRef.current.set(effectKey, timerId);
  }

  function stopCompletionEffect(listId: string, todoId: string): void {
    const effectKey = createTodoKey(listId, todoId);
    const timerId = completionEffectTimersRef.current.get(effectKey);
    if (timerId) {
      window.clearTimeout(timerId);
      completionEffectTimersRef.current.delete(effectKey);
    }

    setCompletionEffectKeys((current) => {
      if (!current.has(effectKey)) {
        return current;
      }

      const next = new Set(current);
      next.delete(effectKey);
      return next;
    });
  }

  function clearCompletionEffectTimers(): void {
    for (const timerId of completionEffectTimersRef.current.values()) {
      window.clearTimeout(timerId);
    }
    completionEffectTimersRef.current.clear();
  }

  async function persistTodoChange(
    undoDocument: TodoListDocument,
    undoMessage: string,
    operation: () => Promise<TodoListDocument>
  ): Promise<TodoListDocument> {
    activeMutationListIdRef.current = undoDocument.id;
    try {
      const document = await operation();
      setUndoStack((current) =>
        [...current, { document: cloneDocument(undoDocument), message: undoMessage }].slice(
          -maxUndoEntries
        )
      );
      return document;
    } finally {
      if (activeMutationListIdRef.current === undoDocument.id) {
        activeMutationListIdRef.current = null;
      }
    }
  }

  async function undoLastAction(): Promise<void> {
    const api = todoApi;
    const undoEntry = undoStack.at(-1);
    if (!hasImportMarkdown(api) || !undoEntry) {
      setStatus({ kind: "idle", message: "没有可撤销的操作" });
      return;
    }

    clearCopyTimer();
    clearDragState();
    clearCompletionEffectTimers();
    setCompletionEffectKeys(new Set());
    setEditingTodo(null);
    setTodoContextMenu(null);
    activeMutationListIdRef.current = undoEntry.document.id;

    await runAction(async () => {
      try {
        const markdown = exportListToMarkdown(undoEntry.document).markdown;
        const document = await api.importMarkdown({
          id: undoEntry.document.id,
          name: undoEntry.document.name,
          markdown
        });
        setUndoStack((current) =>
          current.at(-1) === undoEntry
            ? current.slice(0, -1)
            : current.filter((entry) => entry !== undoEntry)
        );
        setActiveDocument(document);
        await refreshListSummaries();
      } finally {
        if (activeMutationListIdRef.current === undoEntry.document.id) {
          activeMutationListIdRef.current = null;
        }
      }
    }, undoEntry.message);
  }

  async function refreshListSummaries(): Promise<void> {
    if (!todoApi) {
      return;
    }

    const summaries = await todoApi.listTodoLists();
    setLists(summaries);
    setSyncStatus(todoApi.getSyncStatus?.() ?? createLocalSyncStatus());
  }

  async function runAction(
    action: () => Promise<string | void>,
    successMessage: string
  ): Promise<void> {
    setStatus({ kind: "loading", message: "正在处理" });
    try {
      const nextSuccessMessage = await action();
      setStatus({ kind: "idle", message: nextSuccessMessage ?? successMessage });
    } catch (error) {
      setStatus({ kind: "error", message: readApiError(error) });
    } finally {
      setSyncStatus(todoApi?.getSyncStatus?.() ?? (todoApi ? createLocalSyncStatus() : null));
    }
  }

  async function retryRemoteSync(): Promise<void> {
    const api = todoApi;
    if (!api?.retrySync) return;
    await runAction(async () => {
      await api.retrySync?.();
      const summaries = await api.listTodoLists();
      setLists(summaries);
      const preferred = summaries.find((list) => list.id === activeListIdRef.current) ?? summaries[0];
      setActiveDocument(preferred ? await api.readTodoList(preferred.id) : null);
    }, "同步已完成");
  }

  async function loadBackups(): Promise<void> {
    const api = todoApi;
    if (!api?.listBackups) {
      setBackups([]);
      setBackupPolicy(null);
      return;
    }
    setIsBackupsLoading(true);
    try {
      setBackups(await api.listBackups());
      setBackupPolicy(api.getBackupPolicy ? await api.getBackupPolicy().catch(() => null) : null);
    } catch (error) {
      setStatus({ kind: "error", message: readApiError(error) });
    } finally {
      setIsBackupsLoading(false);
    }
  }

  async function downloadCloudBackup(backupId: string): Promise<void> {
    const api = todoApi;
    if (!api?.downloadBackup) return;
    await runAction(async () => {
      const backup = await api.downloadBackup?.(backupId);
      if (!backup) throw new Error("备份下载失败");
      downloadTextFile(`markdown-todolist-backup-${backup.createdAt.slice(0, 10)}.json`, JSON.stringify(backup, null, 2));
    }, "备份已下载");
  }

  async function restoreCloudBackup(backup: SyncBackupSummary): Promise<void> {
    const api = todoApi;
    if (!api?.restoreBackup) return;
    if (!window.confirm(`确定恢复 ${formatFullDateTime(backup.createdAt)} 的云端备份吗？当前云端状态会先自动备份。`)) {
      return;
    }
    await runAction(async () => {
      await api.restoreBackup?.(backup.id);
      const summaries = await api.listTodoLists();
      setLists(summaries);
      const preferred = summaries.find((list) => list.id === activeListIdRef.current) ?? summaries[0];
      setActiveDocument(preferred ? await api.readTodoList(preferred.id) : null);
      await loadBackups();
    }, "云端备份已恢复");
  }

  function toggleBackupReason(reason: SyncBackupReason): void {
    setExpandedBackupReasons((current) => {
      const next = new Set(current);
      if (next.has(reason)) next.delete(reason);
      else next.add(reason);
      return next;
    });
  }

  function exportSyncDiagnostics(): void {
    const diagnostic = {
      generatedAt: new Date().toISOString(),
      clientVersion: APP_VERSION,
      mode: syncStatus?.mode ?? (isRemoteMode ? "remote" : "local"),
      connected: syncStatus?.connected ?? false,
      serverVersion: syncStatus?.serverVersion ?? null,
      protocolVersion: syncStatus?.protocolVersion ?? null,
      pendingOperations: syncStatus?.pendingOperations ?? 0,
      lastSyncedAt: syncStatus?.lastSyncedAt ?? null,
      lastError: syncStatus?.lastError ?? null,
      localMirrorSource: syncStatus?.localMirrorSource ?? null,
      localMirrorSavedAt: syncStatus?.localMirrorSavedAt ?? null,
      localMirrorLocation: syncStatus?.localMirrorLocation ?? null,
      localMirrorError: syncStatus?.localMirrorError ?? null,
      serverUrl: savedRemoteConfig?.serverUrl ?? null,
      activeListId: activeList?.id ?? null,
      todoCount: activeList?.todos.length ?? 0
    };
    downloadTextFile(
      `markdown-todolist-diagnostics-${getTodayDateKey()}.json`,
      JSON.stringify(diagnostic, null, 2)
    );
    setStatus({ kind: "idle", message: "诊断信息已导出" });
  }

  function renderSyncPanel(): ReactElement {
    return (
      <section className="sync-panel" aria-label="同步服务器">
        <div className="panel-heading">
          <Server size={17} />
          <span>同步服务器</span>
        </div>
        <input
          value={serverUrlDraft}
          onChange={(event) => setServerUrlDraft(event.target.value)}
          placeholder="https://todo.example.com"
          aria-label="服务器地址"
        />
        <input
          value={accessKeyDraft}
          onChange={(event) => setAccessKeyDraft(event.target.value)}
          placeholder="访问密钥"
          aria-label="访问密钥"
          type="password"
        />
        <div className="create-actions">
          <button type="button" onClick={connectRemoteServer}>
            <Server size={17} />
            连接
          </button>
          {isRemoteMode && canUseLocalMode ? (
            <button type="button" onClick={switchToLocalMode}>
              <LogOut size={17} />
              本地
            </button>
          ) : null}
          {savedRemoteConfig ? (
            <button type="button" onClick={removeSavedRemoteServer}>
              <Trash2 size={17} />
              删除
            </button>
          ) : null}
        </div>
        {canUploadLocalMarkdown ? (
          <button
            className="secondary-action"
            type="button"
            onClick={() => void uploadSelectedLocalListToCloud()}
          >
            <Upload size={17} />
            选择本机 md 上传云端
          </button>
        ) : null}
        {syncStatus ? <SyncStatusPill status={syncStatus} /> : null}
      </section>
    );
  }

  function renderDiagnosticsPanel(): ReactElement {
    return (
      <section className="settings-panel diagnostics-panel" aria-label="同步诊断">
        <div className="panel-heading">
          <History size={17} />
          <span>同步诊断</span>
        </div>
        {syncStatus ? <SyncStatusPill status={syncStatus} /> : null}
        <dl className="diagnostic-list">
          <div><dt>客户端</dt><dd>v{syncStatus?.clientVersion ?? APP_VERSION}</dd></div>
          <div><dt>服务端</dt><dd>{syncStatus?.serverVersion ? `v${syncStatus.serverVersion}` : "未获取"}</dd></div>
          <div><dt>协议</dt><dd>{syncStatus?.protocolVersion ?? "-"}</dd></div>
          <div><dt>待同步</dt><dd>{syncStatus?.pendingOperations ?? 0}</dd></div>
          <div><dt>最后同步</dt><dd>{syncStatus?.lastSyncedAt ? formatFullDateTime(syncStatus.lastSyncedAt) : "暂无"}</dd></div>
          <div><dt>本地镜像</dt><dd>{syncStatus?.localMirrorError ? "异常" : syncStatus?.localMirrorSavedAt ? "正常" : "未创建"}</dd></div>
          <div><dt>镜像来源</dt><dd>{syncStatus?.localMirrorSource === "previous" ? "上一份" : syncStatus?.localMirrorSource === "latest" ? "最新" : "-"}</dd></div>
          <div><dt>镜像保存</dt><dd>{syncStatus?.localMirrorSavedAt ? formatFullDateTime(syncStatus.localMirrorSavedAt) : "暂无"}</dd></div>
          <div><dt>镜像位置</dt><dd title={syncStatus?.localMirrorLocation}>{syncStatus?.localMirrorLocation ?? "未启用"}</dd></div>
        </dl>
        {syncStatus?.lastError ? <p className="diagnostic-error">{syncStatus.lastError}</p> : null}
        {syncStatus?.localMirrorError ? <p className="diagnostic-error">本地镜像：{syncStatus.localMirrorError}</p> : null}
        <div className="settings-actions">
          <button type="button" disabled={!todoApi?.retrySync} onClick={() => void retryRemoteSync()}>
            <RefreshCw size={17} />立即同步
          </button>
          <button type="button" onClick={exportSyncDiagnostics}>
            <Download size={17} />导出诊断
          </button>
        </div>
      </section>
    );
  }

  function renderBackupPanel(): ReactElement {
    return (
      <section className="settings-panel backup-panel" aria-label="云端备份">
        <div className="panel-heading settings-heading-row">
          <span><HardDrive size={17} />云端备份</span>
          <button
            className="icon-button"
            type="button"
            title="刷新备份"
            aria-label="刷新云端备份"
            disabled={isBackupsLoading || !todoApi?.listBackups}
            onClick={() => void loadBackups()}
          >
            <RefreshCw className={isBackupsLoading ? "spin" : ""} size={16} />
          </button>
        </div>
        {!todoApi?.listBackups ? (
          <p className="settings-note">本地模式不使用云端备份。</p>
        ) : backups.length > 0 ? (
          <div className="backup-overview">
            <div className="backup-summary" aria-label="云端备份保留情况">
              {backupGroups.map((group) => (
                <div key={group.reason}>
                  <span>{group.shortLabel}</span>
                  <strong>
                    {group.items.length}
                    {group.limit === null ? "" : ` / ${group.limit}`}
                  </strong>
                </div>
              ))}
              <div className="total">
                <span>总计</span>
                <strong>
                  {backups.length}
                  {backupPolicy ? ` / ${backupPolicy.total}` : ""}
                </strong>
              </div>
            </div>
            {backupGroups.filter((group) => group.items.length > 0).map((group) => (
              <section className="backup-group" key={group.reason}>
                <div className="backup-group-heading">
                  <span>
                    <strong>{group.label}</strong>
                    <small>{group.items.length}{group.limit === null ? "" : ` / ${group.limit}`}</small>
                  </span>
                  {group.visibleItems.length < group.items.length || group.isExpanded ? (
                    <button
                      className="icon-button"
                      type="button"
                      title={group.isExpanded ? `收起${group.label}` : `展开全部${group.label}`}
                      aria-label={group.isExpanded ? `收起${group.label}` : `展开全部${group.label}`}
                      aria-expanded={group.isExpanded}
                      onClick={() => toggleBackupReason(group.reason)}
                    >
                      {group.isExpanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                    </button>
                  ) : null}
                </div>
                <div className="backup-list">
                  {group.visibleItems.map((backup) => (
                    <article className="backup-item" key={backup.id}>
                      <div>
                        <strong>{formatFullDateTime(backup.createdAt)}</strong>
                        <span>v{backup.snapshotVersion} · {formatFileSize(backup.size)}</span>
                      </div>
                      <div className="backup-actions">
                        <button className="icon-button" type="button" title="下载备份" aria-label={`下载 ${backup.createdAt} 的备份`} onClick={() => void downloadCloudBackup(backup.id)}>
                          <Download size={15} />
                        </button>
                        <button className="icon-button" type="button" title="恢复备份" aria-label={`恢复 ${backup.createdAt} 的备份`} onClick={() => void restoreCloudBackup(backup)}>
                          <History size={15} />
                        </button>
                      </div>
                    </article>
                  ))}
                </div>
              </section>
            ))}
          </div>
        ) : (
          <p className="settings-note">{isBackupsLoading ? "正在读取备份" : "暂无可用备份"}</p>
        )}
      </section>
    );
  }

  function renderAiPanel(): ReactElement {
    return (
      <section className="ai-settings-panel" aria-label="AI 复盘设置">
        <div className="panel-heading">
          <Sparkles size={17} />
          <span>AI 复盘</span>
        </div>
        <input
          value={aiEndpoint}
          onChange={(event) => setAiEndpoint(event.target.value)}
          placeholder="https://api.openai.com/v1"
          aria-label="AI 接口地址"
        />
        <input
          value={aiModel}
          onChange={(event) => setAiModel(event.target.value)}
          placeholder="模型名称"
          aria-label="AI 模型名称"
        />
        <input
          value={aiApiKey}
          onChange={(event) => setAiApiKey(event.target.value)}
          placeholder="API Key（仅本次运行）"
          aria-label="AI API Key"
          type="password"
        />
        <label className="ai-prompt-field">
          复盘提示词
          <textarea
            value={aiPrompt}
            onChange={(event) => setAiPrompt(event.target.value)}
            rows={5}
            aria-label="AI 复盘提示词"
          />
        </label>
        <button type="button" onClick={saveAiSettings}>
          <Settings size={17} />
          保存 AI 设置
        </button>
      </section>
    );
  }

  function renderCreatePanel(listNameInputId: string): ReactElement {
    return (
      <section className="create-panel" aria-label="新建 TodoList">
        <label htmlFor={listNameInputId}>新建 TodoList</label>
        <input
          id={listNameInputId}
          value={newListName}
          onChange={(event) => setNewListName(event.target.value)}
          placeholder="例如：每日计划"
        />
        <div className="create-actions">
          <button type="button" onClick={() => void createList("managed")}>
            <FilePlus size={17} />
            {isRemoteMode ? "云端" : "项目内"}
          </button>
          {!isRemoteMode ? (
            <button type="button" onClick={() => void createList("external")}>
              <MapPin size={17} />
              选择位置
            </button>
          ) : null}
        </div>
        {!isRemoteMode ? (
          <button className="secondary-action" type="button" onClick={() => void openExternalList()}>
            <FolderOpen size={17} />
            打开已有 md
          </button>
        ) : null}
        {todoApi?.importMarkdown ? (
          <label className="file-action">
            <Upload size={17} />
            导入 Markdown
            <input type="file" accept=".md,text/markdown,text/plain" onChange={(event) => void importMarkdown(event)} />
          </label>
        ) : null}
      </section>
    );
  }

  function captureShortcutBinding(
    action: ShortcutAction,
    event: ReactKeyboardEvent<HTMLButtonElement>
  ): void {
    if (capturingShortcut !== action || event.repeat) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === "Escape") {
      setCapturingShortcut(null);
      setShortcutError("");
      return;
    }

    const binding = createShortcutBinding(event);
    if (!binding) {
      setShortcutError("请按下包含普通按键的组合键");
      return;
    }
    const validation = validateShortcutBinding(shortcutSettings, action, binding);
    if (!validation.valid) {
      setShortcutError(validation.message);
      return;
    }

    const nextSettings = updateShortcutBinding(shortcutSettings, action, binding);
    if (!writeShortcutSettings(window.localStorage, nextSettings)) {
      setShortcutError("快捷键保存失败，请检查当前设备的存储权限");
      return;
    }
    setShortcutSettings(nextSettings);
    setCapturingShortcut(null);
    setShortcutError("");
    setStatus({ kind: "idle", message: "快捷键已保存" });
  }

  function resetShortcuts(): void {
    const nextSettings = createDefaultShortcutSettings();
    if (!writeShortcutSettings(window.localStorage, nextSettings)) {
      setShortcutError("快捷键保存失败，请检查当前设备的存储权限");
      return;
    }
    setShortcutSettings(nextSettings);
    setCapturingShortcut(null);
    setShortcutError("");
    setStatus({ kind: "idle", message: "快捷键已恢复默认" });
  }

  function renderShortcutPanel(): ReactElement {
    return (
      <section className="settings-panel shortcut-panel">
        <div className="settings-heading-row">
          <span><Keyboard size={17} />快捷键</span>
          <button type="button" onClick={resetShortcuts}>
            <RefreshCw size={15} />恢复默认
          </button>
        </div>
        <div className="shortcut-list">
          {shortcutActions.map((action) => {
            const meta = shortcutMeta[action];
            const isCapturing = capturingShortcut === action;
            return (
              <div className="shortcut-row" key={action}>
                <div>
                  <strong>{meta.label}</strong>
                  <small>{meta.description}</small>
                </div>
                <button
                  className={isCapturing ? "shortcut-binding capturing" : "shortcut-binding"}
                  type="button"
                  aria-label={`修改${meta.label}快捷键`}
                  aria-pressed={isCapturing}
                  title={`修改${meta.label}快捷键`}
                  onClick={() => {
                    setCapturingShortcut(action);
                    setShortcutError("");
                  }}
                  onKeyDown={(event) => captureShortcutBinding(action, event)}
                  onBlur={() =>
                    setCapturingShortcut((current) => (current === action ? null : current))
                  }
                >
                  <kbd>
                    {isCapturing
                      ? "请按组合键"
                      : formatShortcut(shortcutSettings.bindings[action])}
                  </kbd>
                </button>
              </div>
            );
          })}
        </div>
        {shortcutError ? <p className="diagnostic-error">{shortcutError}</p> : null}
      </section>
    );
  }

  function renderSettingsContent(): ReactElement {
    return (
      <div className="settings-content">
        <div className="settings-tabs" role="tablist" aria-label="设置分类">
          {([[
            "sync",
            "同步"
          ], [
            "backup",
            "备份"
          ], [
            "ai",
            "AI 复盘"
          ], [
            "shortcuts",
            "快捷键"
          ]] as const).map(([tab, label]) => (
            <button
              className={settingsTab === tab ? "active" : ""}
              type="button"
              role="tab"
              aria-selected={settingsTab === tab}
              key={tab}
              onClick={() => setSettingsTab(tab)}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="settings-tab-panel" role="tabpanel">
          {settingsTab === "sync" ? <>{renderSyncPanel()}{renderDiagnosticsPanel()}</> : null}
          {settingsTab === "backup" ? renderBackupPanel() : null}
          {settingsTab === "ai" ? renderAiPanel() : null}
          {settingsTab === "shortcuts" ? renderShortcutPanel() : null}
        </div>
      </div>
    );
  }

  function renderHeaderSecondaryActions(): ReactElement {
    return (
      <>
        {todoApi?.exportMarkdown ? (
          <button type="button" onClick={() => void exportMarkdown()}>
            <Download size={17} />
            导出 md
          </button>
        ) : null}
        {canUploadLocalMarkdown ? (
          <button type="button" onClick={() => void uploadSelectedLocalListToCloud()}>
            <Upload size={17} />
            上传本机 md
          </button>
        ) : null}
        {isRemoteMode && window.todoApi?.saveMarkdownToLocal ? (
          <button type="button" onClick={() => void syncCloudListToLocal()}>
            <HardDrive size={17} />
            同步到本地
          </button>
        ) : null}
        {!isRemoteMode ? (
          <button type="button" onClick={() => void revealActiveFile()}>
            <FolderOpen size={17} />
            文件位置
          </button>
        ) : null}
      </>
    );
  }

  function renderListNav(): ReactElement {
    return (
      <nav className="list-nav" aria-label="TodoList 列表">
        {lists.length === 0 ? (
          <div className="empty-list">还没有 TodoList</div>
        ) : (
          lists.map((list) => (
            <div
              key={list.id}
              className={list.id === activeList?.id ? "list-row active" : "list-row"}
            >
              {editingListName?.listId === list.id ? (
                <form
                  className="list-rename-form"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void saveListRename(list.id, editingListName.name);
                  }}
                >
                  <input
                    ref={listRenameInputRef}
                    value={editingListName.name}
                    aria-label={`重命名列表：${list.name}`}
                    disabled={savingListRenameId === list.id}
                    onChange={(event) =>
                      setEditingListName({ listId: list.id, name: event.target.value })
                    }
                    onBlur={() => {
                      if (cancelledListRenameBlurRef.current === list.id) {
                        cancelledListRenameBlurRef.current = null;
                        return;
                      }
                      void saveListRename(list.id, editingListName.name);
                    }}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        void saveListRename(list.id, editingListName.name);
                      } else if (event.key === "Escape") {
                        event.preventDefault();
                        cancelledListRenameBlurRef.current = list.id;
                        setEditingListName(null);
                      }
                    }}
                  />
                </form>
              ) : (
                <button
                  className="list-item"
                  type="button"
                  onClick={() => void selectList(list.id)}
                  onContextMenu={(event) => openListContextMenu(event, list.id)}
                >
                  <span>{list.name}</span>
                  <small>
                    {list.storage === "remote"
                      ? "云端同步"
                      : list.storage === "managed"
                        ? "项目内"
                        : "外部文件"}
                  </small>
                </button>
              )}
              <button
                className="icon-button remove-list-button"
                type="button"
                title={isRemoteMode ? "删除列表" : "移除出列表"}
                aria-label={`${isRemoteMode ? "删除列表" : "移除出列表"}：${list.name}`}
                disabled={editingListName?.listId === list.id || savingListRenameId === list.id}
                onClick={() => void removeListFromApp(list.id)}
              >
                <Trash2 size={16} />
              </button>
            </div>
          ))
        )}
      </nav>
    );
  }

  return (
    <main className={`app-shell${sidebarPreferences.collapsed ? " sidebar-collapsed" : ""}`}>
      <header className="mobile-topbar">
        <button
          className="icon-button"
          type="button"
          title="新建 TodoList"
          aria-label="新建 TodoList"
          onClick={() => {
            setIsCreateSheetOpen(true);
            setIsSettingsSheetOpen(false);
          }}
        >
          <Plus size={20} />
        </button>
        <div className="mobile-title">
          <strong>{activeList?.name ?? "Markdown TodoList"}</strong>
          <span>{syncStatus?.message ?? (isRemoteMode ? "云端同步" : "本地模式")}</span>
        </div>
        <div className="mobile-topbar-actions">
          <button
            className="icon-button"
            type="button"
            title="撤销"
            aria-label="撤销上一步操作"
            disabled={!canUndo}
            onClick={() => void undoLastAction()}
          >
            <Undo2 size={20} />
          </button>
          <button
            className="icon-button"
            type="button"
            title="设置"
            aria-label="打开设置"
            onClick={() => {
              setIsSettingsSheetOpen(true);
              setIsCreateSheetOpen(false);
            }}
          >
            <Settings size={20} />
          </button>
        </div>
      </header>

      <aside className="sidebar" id="app-sidebar">
        <div className="sidebar-header">
          <div>
            <h1>Markdown TodoList</h1>
            <p>{isRemoteMode ? "VPS 实时同步" : "本地 Markdown 待办"}</p>
          </div>
          <div className="sidebar-actions">
            <button
              className="icon-button"
              type="button"
              title="刷新"
              aria-label="刷新 TodoList"
              onClick={() => void loadLists()}
            >
              <RefreshCw size={18} />
            </button>
            <button
              className="icon-button"
              type="button"
              title="设置"
              aria-label="打开设置"
              onClick={() => setIsSettingsSheetOpen(true)}
            >
              <Settings size={18} />
            </button>
          </div>
        </div>

        <button
          className="primary-list-action"
          type="button"
          onClick={() => setIsCreateSheetOpen(true)}
        >
          <Plus size={17} />新建列表
        </button>
        {syncStatus ? (
          <button
            className={`sync-overview ${syncStatus.connected ? "connected" : "offline"}`}
            type="button"
            onClick={() => {
              setSettingsTab("sync");
              setIsSettingsSheetOpen(true);
            }}
          >
            <span><Server size={15} />{syncStatus.message}</span>
            {syncStatus.pendingOperations > 0 ? <strong>{syncStatus.pendingOperations}</strong> : null}
          </button>
        ) : null}

        {todoApi ? (
          renderListNav()
        ) : (
          <div className="empty-list">手机端需要先填写同步服务器信息。</div>
        )}
      </aside>

      {listContextMenu ? (
        <div
          className="todo-context-menu list-context-menu"
          style={{ left: listContextMenu.x, top: listContextMenu.y }}
          role="menu"
          aria-label="列表操作"
          onClick={(event) => event.stopPropagation()}
        >
          <button
            className="todo-context-menu-item"
            type="button"
            role="menuitem"
            onClick={() => beginListRename(listContextMenu.listId)}
          >
            <Pencil size={15} />
            重命名
          </button>
        </div>
      ) : null}

      <section className="workspace">
        <header className="workspace-header">
          <div className="workspace-title-area">
            <button
              className="icon-button sidebar-toggle"
              type="button"
              title={sidebarPreferences.collapsed ? "展开侧边栏" : "收起侧边栏"}
              aria-label={sidebarPreferences.collapsed ? "展开侧边栏" : "收起侧边栏"}
              aria-controls="app-sidebar"
              aria-expanded={!sidebarPreferences.collapsed}
              onClick={toggleSidebar}
            >
              {sidebarPreferences.collapsed ? (
                <PanelLeftOpen size={18} />
              ) : (
                <PanelLeftClose size={18} />
              )}
            </button>
            {activeList ? (
              <div className="title-block">
                <h2>{activeList.name}</h2>
                <p title={activeList.filePath}>
                  {activeList.storage === "remote" ? "云端同步列表" : activeList.filePath}
                </p>
              </div>
            ) : (
              <div className="title-block">
                <h2>{todoApi ? "创建或打开一个 TodoList" : "连接同步服务器"}</h2>
                <p>
                  {todoApi
                    ? "每个列表都可以在本地或云端保存"
                    : "填写服务器地址和访问密钥后即可在手机和桌面同步"}
                </p>
              </div>
            )}
          </div>
          {activeList && workspaceView === "todos" ? (
            <div className="header-actions">
              <div className="counter" aria-label="待办统计">
                <strong>{openCount}</strong>
                <span>未完成</span>
                <strong>{completedCount}</strong>
                <span>已完成</span>
              </div>
              <button
                className="completed-filter-action"
                type="button"
                title={isSearchActive ? "搜索时显示全部完成状态" : undefined}
                disabled={isSearchActive}
                onClick={() => setShowCompleted((value) => !value)}
              >
                {showCompleted ? <EyeOff size={17} /> : <Eye size={17} />}
                <span className="action-label">
                  {showCompleted ? "隐藏完成" : "显示完成"}
                </span>
              </button>
              <button
                type="button"
                title="撤销上一步操作（Ctrl+Z）"
                disabled={!canUndo}
                onClick={() => void undoLastAction()}
              >
                <Undo2 size={17} />
                <span className="action-label">撤销</span>
              </button>
              <div className="header-secondary-actions">
                {renderHeaderSecondaryActions()}
              </div>
              <details className="header-more-menu" ref={headerMoreMenuRef}>
                <summary className="icon-button" title="更多操作" aria-label="更多列表操作">
                  <MoreHorizontal size={19} />
                </summary>
                <div className="header-more-popover">
                  {renderHeaderSecondaryActions()}
                </div>
              </details>
            </div>
          ) : null}
        </header>

        <StatusBanner status={status} />

        {todoApi ? (
          <div className="workspace-toolbar">
            <div className="workspace-view-actions">
              <div className="segmented-control" aria-label="工作区视图">
                <button
                  className={workspaceView === "todos" ? "active" : ""}
                  type="button"
                  disabled={!activeList}
                  onClick={() => setWorkspaceView("todos")}
                >
                  <Check size={16} />待办
                </button>
                <button
                  className={workspaceView === "review" ? "active" : ""}
                  type="button"
                  onClick={() => {
                    setWorkspaceView("review");
                    closeTodoSearch();
                  }}
                >
                  <Sparkles size={16} />复盘
                </button>
                <button
                  className={workspaceView === "codex" ? "active" : ""}
                  type="button"
                  onClick={() => {
                    setWorkspaceView("codex");
                    closeTodoSearch();
                  }}
                >
                  <Bot size={16} />Codex
                </button>
              </div>
              {activeList && workspaceView === "todos" ? (
                <>
                  <button
                    className={`icon-button subtask-view-trigger${allSubtaskGroupsCollapsed ? " active" : ""}`}
                    type="button"
                    title={
                      isSearchActive
                        ? "搜索时自动显示匹配的子待办"
                        : activeSubtaskParentIds.size === 0
                          ? "当前列表没有子待办"
                          : expandedSubtaskGroupCount > 0
                            ? "收起全部子待办"
                            : "展开全部子待办"
                    }
                    aria-label={expandedSubtaskGroupCount > 0 ? "收起全部子待办" : "展开全部子待办"}
                    aria-pressed={allSubtaskGroupsCollapsed}
                    disabled={isSearchActive || activeSubtaskParentIds.size === 0}
                    onClick={toggleAllSubtaskGroups}
                  >
                    {expandedSubtaskGroupCount > 0 ? (
                      <ListCollapse size={17} />
                    ) : (
                      <ListTree size={17} />
                    )}
                  </button>
                  <button
                    className={`icon-button search-trigger${isSearchOpen ? " active" : ""}`}
                    type="button"
                    title={`搜索待办（${formatShortcut(shortcutSettings.bindings.search)}）`}
                    aria-label="搜索待办"
                    aria-pressed={isSearchOpen}
                    onClick={openTodoSearch}
                  >
                    <Search size={17} />
                  </button>
                </>
              ) : null}
            </div>
            {activeList && workspaceView === "todos" ? (
              <details className="date-filter-disclosure" ref={dateFilterDisclosureRef}>
                <summary
                  className="date-filter-summary"
                  aria-disabled={isSearchActive}
                  title={isSearchActive ? "搜索时日期筛选暂停" : "选择日期筛选"}
                  onClick={(event) => {
                    if (isSearchActive) event.preventDefault();
                  }}
                >
                  <CalendarDays size={15} />
                  <span>
                    {dateFilterField === "completedAt" ? "完成日期" : "创建日期"}
                    {" · "}
                    {todoDateFilterLabels[dateFilter]}
                  </span>
                  <ChevronDown size={14} />
                </summary>
                <div className="date-filter-popover">
                  <div className="date-filter-area">
                    <div className="date-filter-controls">
                      <div className="date-filter-field" role="group" aria-label="日期筛选维度">
                        {([
                          ["completedAt", "完成日期"],
                          ["createdAt", "创建日期"]
                        ] as const).map(([value, label]) => (
                          <button
                            className={dateFilterField === value ? "active" : ""}
                            type="button"
                            key={value}
                            disabled={isSearchActive}
                            aria-pressed={dateFilterField === value}
                            onClick={() => setDateFilterField(value)}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                      <div
                        className="date-filters"
                        role="group"
                        aria-label={dateFilterField === "completedAt" ? "完成日期筛选" : "创建日期筛选"}
                      >
                        {(Object.entries(todoDateFilterLabels) as [TodoDateFilter, string][]).map(
                          ([value, label]) => (
                            <button
                              className={dateFilter === value ? "active" : ""}
                              type="button"
                              key={value}
                              disabled={isSearchActive}
                              aria-pressed={dateFilter === value}
                              onClick={() => setDateFilter(value)}
                            >
                              {label}
                            </button>
                          )
                        )}
                      </div>
                    </div>
                    {dateFilter === "custom" ? (
                      <div className="custom-date-range">
                        <label>
                          开始
                          <input
                            type="date"
                            value={customFilterStart}
                            disabled={isSearchActive}
                            onChange={(event) => setCustomFilterStart(event.target.value)}
                            aria-label="自定义开始日期"
                          />
                        </label>
                        <span>至</span>
                        <label>
                          结束
                          <input
                            type="date"
                            value={customFilterEnd}
                            disabled={isSearchActive}
                            onChange={(event) => setCustomFilterEnd(event.target.value)}
                            aria-label="自定义结束日期"
                          />
                        </label>
                      </div>
                    ) : null}
                    <label className="desktop-completed-filter">
                      <input
                        type="checkbox"
                        checked={showCompleted}
                        disabled={isSearchActive}
                        onChange={(event) => setShowCompleted(event.target.checked)}
                      />
                      <span className="toggle-check" aria-hidden="true">
                        {showCompleted ? <Check size={13} /> : null}
                      </span>
                      显示已完成待办
                    </label>
                  </div>
                </div>
              </details>
            ) : null}
          </div>
        ) : null}

        {activeList && workspaceView === "todos" && isSearchOpen ? (
          <div className="todo-search-bar" role="search" aria-label="待办搜索">
            <Search size={18} />
            <input
              ref={searchInputRef}
              type="search"
              value={searchQuery}
              placeholder="搜索当前 TodoList"
              aria-label="搜索待办内容"
              onChange={(event) => setSearchQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  navigateSearchResult(event.shiftKey ? -1 : 1);
                }
                if (event.key === "Escape") {
                  event.preventDefault();
                  closeTodoSearch();
                }
              }}
            />
            <span className="search-scope-badge">当前列表</span>
            <output className="search-result-count" aria-live="polite">
              {normalizedSearchQuery
                ? searchMatchIds.length > 0
                  ? `${currentSearchResultIndex + 1}/${searchMatchIds.length}`
                  : "0 项"
                : "输入关键词"}
            </output>
            <div className="search-navigation">
              <button
                className="icon-button"
                type="button"
                title="上一个结果（Shift+Enter）"
                aria-label="上一个搜索结果"
                disabled={searchMatchIds.length === 0}
                onClick={() => navigateSearchResult(-1)}
              >
                <ChevronUp size={16} />
              </button>
              <button
                className="icon-button"
                type="button"
                title="下一个结果（Enter）"
                aria-label="下一个搜索结果"
                disabled={searchMatchIds.length === 0}
                onClick={() => navigateSearchResult(1)}
              >
                <ChevronDown size={16} />
              </button>
            </div>
            <button
              className="icon-button"
              type="button"
              title="关闭搜索（Esc）"
              aria-label="关闭搜索"
              onClick={closeTodoSearch}
            >
              <X size={17} />
            </button>
          </div>
        ) : null}

        {workspaceView === "review" ? (
          <section className="review-workspace">
            <div className="segmented-control review-mode-switch" aria-label="复盘类型">
              <button
                className={reviewMode === "data" ? "active" : ""}
                type="button"
                onClick={() => setReviewMode("data")}
              >
                <BarChart3 size={16} />数据复盘
              </button>
              <button
                className={reviewMode === "ai" ? "active" : ""}
                type="button"
                disabled={!activeList}
                onClick={() => setReviewMode("ai")}
              >
                <Sparkles size={16} />AI 复盘
              </button>
            </div>

            {reviewMode === "data" ? (
              <>
                <div className="review-controls data-review-controls">
                  <label>
                    复盘日期
                    <input
                      type="date"
                      value={ruleReviewDate}
                      onChange={(event) => {
                        setRuleReviewDate(event.target.value);
                        setSelectedRuleReviewId(null);
                      }}
                    />
                  </label>
                  <button
                    type="button"
                    disabled={!ruleReviewDraft || isRuleReviewLoading || isRuleReviewSaving}
                    onClick={() => void saveCurrentRuleReview()}
                  >
                    {isRuleReviewSaving ? <Loader2 className="spin" size={17} /> : <Save size={17} />}
                    {existingRuleReview
                      ? ruleReviewDate === getTodayDateKey()
                        ? "更新今日复盘"
                        : "更新当日复盘"
                      : ruleReviewDate === getTodayDateKey()
                        ? "保存今日复盘"
                        : "保存当日复盘"}
                  </button>
                  <span className="review-scope-label">
                    {isRuleReviewLoading ? "正在汇总全部列表" : `已汇总 ${ruleReviewDocuments.length} 个列表`}
                  </span>
                </div>

                <div className="review-metrics rule-review-metrics">
                  <div><strong>{displayedRuleReview?.statistics.completed ?? 0}</strong><span>完成</span></div>
                  <div><strong>{displayedRuleReview?.statistics.rootCompleted ?? 0}</strong><span>主待办</span></div>
                  <div><strong>{displayedRuleReview?.statistics.childCompleted ?? 0}</strong><span>子待办</span></div>
                  <div><strong>{displayedRuleReview?.statistics.created ?? 0}</strong><span>新增</span></div>
                  <div><strong>{displayedRuleReview?.statistics.due ?? 0}</strong><span>到期</span></div>
                  <div><strong>{displayedRuleReview?.statistics.onTimeCompleted ?? 0}</strong><span>按时完成</span></div>
                  <div className={displayedRuleReview?.statistics.lateCompleted ? "warning" : ""}><strong>{displayedRuleReview?.statistics.lateCompleted ?? 0}</strong><span>逾期完成</span></div>
                  <div className={displayedRuleReview?.statistics.overdue ? "warning" : ""}><strong>{displayedRuleReview?.statistics.overdue ?? 0}</strong><span>当前逾期</span></div>
                </div>

                <div className="review-content single-review-content">
                  <section>
                    <div className="review-content-heading">
                      <h3>{selectedRuleReview ? "已保存的数据复盘" : "当前数据预览"}</h3>
                      <div className="priority-review-summary" aria-label="完成优先级分布">
                        <span>P0 {displayedRuleReview?.statistics.completedByPriority.P0 ?? 0}</span>
                        <span>P1 {displayedRuleReview?.statistics.completedByPriority.P1 ?? 0}</span>
                        <span>P2 {displayedRuleReview?.statistics.completedByPriority.P2 ?? 0}</span>
                      </div>
                    </div>
                    <p>{displayedRuleReview?.content ?? "请选择有效日期以生成数据复盘。"}</p>
                  </section>
                </div>

                <section className="review-history">
                  <div className="review-history-heading">
                    <History size={17} />
                    <h3>数据复盘历史</h3>
                    <span>{ruleReviews.length}</span>
                  </div>
                  <div className="review-history-list">
                    {ruleReviews.map((review) => (
                      <button
                        className={selectedRuleReviewId === review.id ? "review-history-item active" : "review-history-item"}
                        type="button"
                        key={review.id}
                        onClick={() => {
                          setRuleReviewDate(review.date);
                          setSelectedRuleReviewId(review.id);
                        }}
                      >
                        <strong>{review.date}</strong>
                        <span>数据复盘 · {formatTodoDate(review.generatedAt)}</span>
                        <span className="review-history-summary">{review.content}</span>
                      </button>
                    ))}
                    {ruleReviews.length === 0 ? (
                      <div className="empty-todos">暂无已保存的数据复盘</div>
                    ) : null}
                  </div>
                </section>
              </>
            ) : activeList ? (
              <>
                <div className="review-controls">
                  <label>
                    开始日期
                    <input type="date" value={reviewStart} onChange={(event) => setReviewStart(event.target.value)} />
                  </label>
                  <label>
                    结束日期
                    <input type="date" value={reviewEnd} onChange={(event) => setReviewEnd(event.target.value)} />
                  </label>
                  <button type="button" disabled={isAiReviewLoading} onClick={() => void createAiReview()}>
                    {isAiReviewLoading ? <Loader2 className="spin" size={17} /> : <Sparkles size={17} />}
                    生成 AI 复盘
                  </button>
                </div>
                <div className="review-metrics">
                  <div><strong>{reviewSummary.created.length}</strong><span>新增</span></div>
                  <div><strong>{reviewSummary.completed.length}</strong><span>完成</span></div>
                  <div><strong>{reviewSummary.due.length}</strong><span>到期</span></div>
                  <div className={reviewSummary.overdue.length ? "warning" : ""}><strong>{reviewSummary.overdue.length}</strong><span>逾期</span></div>
                </div>
                <div className="review-content">
                  <section>
                    <h3>日期摘要</h3>
                    <p>{localReview}</p>
                  </section>
                  <section>
                    <h3>AI 建议</h3>
                    <p>{aiReview || "配置 AI 接口后，可以基于当前日期范围生成成果总结、阻塞分析和行动建议。"}</p>
                  </section>
                </div>
                <section className="review-history">
                  <div className="review-history-heading">
                    <History size={17} />
                    <h3>AI 复盘历史</h3>
                    <span>{activeList.reviews?.length ?? 0}</span>
                  </div>
                  <div className="review-history-list">
                    {(activeList.reviews ?? []).map((review) => (
                      <button
                        className={selectedReviewId === review.id ? "review-history-item active" : "review-history-item"}
                        type="button"
                        key={review.id}
                        onClick={() => {
                          setAiReview(review.content);
                          setSelectedReviewId(review.id);
                        }}
                      >
                        <strong>
                          {review.startDate === review.endDate
                            ? review.startDate
                            : `${review.startDate} 至 ${review.endDate}`}
                        </strong>
                        <span>AI 复盘 · {formatTodoDate(review.createdAt)}</span>
                        <span className="review-history-summary">{review.content}</span>
                      </button>
                    ))}
                    {(activeList.reviews?.length ?? 0) === 0 ? (
                      <div className="empty-todos">暂无 AI 复盘历史</div>
                    ) : null}
                  </div>
                </section>
              </>
            ) : (
              <div className="empty-todos">请先选择一个 TodoList 再生成 AI 复盘</div>
            )}
          </section>
        ) : workspaceView === "codex" && todoApi ? (
          <CodexWorkspace
            api={todoApi}
            document={activeList}
            onDocumentChange={setActiveDocument}
            onSuccess={(message) => setStatus({ kind: "idle", message })}
            onError={(error) => setStatus({ kind: "error", message: readApiError(error) })}
          />
        ) : activeList ? (
          <div className="priority-grid">
            {PRIORITIES.map((priority) => (
              <section
                className={[
                  "priority-section",
                  `priority-${priority.toLowerCase()}`,
                  canDragTodos && draggingTodoItem && !draggingTodoItem.parentId
                    ? "drag-available"
                    : "",
                  todoDropTarget?.priority === priority ? "drag-hover" : ""
                ].filter(Boolean).join(" ")}
                key={priority}
                onDragLeave={(event) => {
                  const nextTarget = event.relatedTarget;
                  if (nextTarget instanceof Node && event.currentTarget.contains(nextTarget)) return;
                  setTodoDropTarget((current) =>
                    current?.priority === priority ? null : current
                  );
                }}
              >
                <div className="priority-controls">
                  <div className="priority-heading">
                    <div>
                      <h3>{priorityMeta[priority].label}</h3>
                      <p>{priorityMeta[priority].description}</p>
                    </div>
                    <span>{visibleTodosByPriority.get(priority)?.length ?? 0}</span>
                  </div>

                  <form
                    className="add-form"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void addTodo(priority);
                    }}
                  >
                    <textarea
                      className="todo-draft-input"
                      value={drafts[priority]}
                      disabled={savingTodoPriority !== null}
                      onChange={(event) =>
                        setDrafts((current) => ({ ...current, [priority]: event.target.value }))
                      }
                      rows={3}
                      placeholder={`添加 ${priority} 待办`}
                      aria-label={`添加 ${priority} 待办`}
                      onKeyDown={(event) => {
                        if (matchesShortcut(event, shortcutSettings.bindings.submitAdd)) {
                          event.preventDefault();
                          event.stopPropagation();
                          void addTodo(priority);
                        }
                      }}
                    />
                    <button
                      className="icon-button"
                      type="submit"
                      title="添加"
                      aria-label="添加待办"
                      disabled={savingTodoPriority !== null}
                    >
                      <Plus size={18} />
                    </button>
                  </form>
                </div>

                <ul className="todo-list">
                  {(visibleTodosByPriority.get(priority) ?? []).map((todo) => {
                    const isEditing = editingTodo?.todoId === todo.id;
                    const isSavingSubtask = savingSubtaskParentId === todo.id;
                    const isCompletionEffectActive =
                      Boolean(activeList) &&
                      todo.completed &&
                      completionEffectKeys.has(createTodoKey(activeList.id, todo.id));
                    const isDragging = draggingTodo?.todoId === todo.id;
                    const isDraggingFamilyMember =
                      !isDragging && draggingTodoFamilyIds.has(todo.id);
                    const isDragTarget = todoDropTarget?.targetTodoId === todo.id;
                    const childTodos = activeList.todos.filter((item) => item.parentId === todo.id);
                    const completedChildren = childTodos.filter((item) => item.completed).length;
                    const completedSubtasksExpanded = expandedCompletedSubtaskKeys.has(
                      createTodoKey(activeList.id, todo.id)
                    );
                    const subtaskGroupExpanded = isSubtaskGroupExpanded(
                      subtaskViewPreferences,
                      activeList.id,
                      todo.id
                    );
                    const isCurrentSearchResult =
                      isSearchActive && currentSearchResultId === todo.id;
                    const dueDatePresentation = getTodoDueDatePresentation(
                      todo,
                      todayDateKey,
                      currentTime
                    );
                    const floatingTodoRef = { listId: activeList.id, todoId: todo.id };
                    const isTodoFloating = floatingFocus.isFloating(floatingTodoRef);
                    const dueUrgencyClass =
                      dueDatePresentation.state === "imminent" ||
                      dueDatePresentation.state === "today" ||
                      dueDatePresentation.state === "overdue"
                        ? `due-${dueDatePresentation.state}`
                        : "";
                    const todoClassName = [
                      "todo",
                      todo.parentId ? "child-todo" : "",
                      todo.completed ? "completed" : "",
                      isEditing ? "editing" : "",
                      isCompletionEffectActive ? "completion-effect" : "",
                      isDragging ? "dragging" : "",
                      isDraggingFamilyMember ? "dragging-family-member" : "",
                      isDragTarget ? "drag-target" : "",
                      isCurrentSearchResult ? "search-current" : "",
                      revealedTodoMeta?.todoId === todo.id ? "meta-revealed" : "",
                      notificationTargetTodoId === todo.id ? "reminder-target" : "",
                      dueUrgencyClass
                    ]
                      .filter(Boolean)
                      .join(" ");
                    return (
                      <li
                        key={todo.id}
                        ref={(element) => {
                          if (element) searchResultElementsRef.current.set(todo.id, element);
                          else searchResultElementsRef.current.delete(todo.id);
                        }}
                        className={todoClassName}
                        onPointerEnter={() => revealTodoMeta(todo.id)}
                        onPointerLeave={(event) =>
                          hideTodoMetaWhenInactive(todo.id, event.currentTarget)
                        }
                        onFocusCapture={() => revealTodoMeta(todo.id)}
                        onBlurCapture={(event) =>
                          hideTodoMetaWhenInactive(todo.id, event.currentTarget)
                        }
                        draggable={
                          canDragTodos && !isEditing && subtaskDraft?.parentId !== todo.id
                        }
                        onContextMenu={(event) => openTodoContextMenu(event, activeList.id, todo)}
                        onPointerDown={(event) =>
                          startTodoLongPress(event, activeList.id, todo)
                        }
                        onPointerMove={trackTodoLongPress}
                        onPointerUp={clearTodoLongPress}
                        onPointerCancel={clearTodoLongPress}
                        onClickCapture={(event) =>
                          suppressTodoClickAfterLongPress(event, todo.id)
                        }
                        onDragStart={(event) => {
                          startDraggingTodo(todo);
                          event.dataTransfer.effectAllowed = "move";
                          event.dataTransfer.setData("text/plain", todo.id);
                          setTodoDragPreview(
                            event.dataTransfer,
                            todo,
                            countTodoDescendants(activeList.todos, todo.id)
                          );
                        }}
                        onDragOver={(event) => {
                          const draggedTodo = activeList.todos.find(
                            (item) => item.id === draggingTodo?.todoId
                          );
                          if (!draggedTodo || draggedTodo.id === todo.id) {
                            event.dataTransfer.dropEffect = "none";
                            setTodoDropTarget(null);
                            return;
                          }

                          const isValidRootTarget = !draggedTodo.parentId && !todo.parentId;
                          const isValidChildTarget =
                            Boolean(draggedTodo.parentId) &&
                            draggedTodo.priority === todo.priority &&
                            draggedTodo.parentId === todo.parentId;
                          if (!isValidRootTarget && !isValidChildTarget) {
                            event.dataTransfer.dropEffect = "none";
                            setTodoDropTarget(null);
                            return;
                          }

                          event.preventDefault();
                          event.stopPropagation();
                          event.dataTransfer.dropEffect = "move";
                          setTodoDropTarget({ priority: todo.priority, targetTodoId: todo.id });
                        }}
                        onDrop={(event) => {
                          event.preventDefault();
                          event.stopPropagation();
                          const draggedTodo = activeList.todos.find(
                            (item) => item.id === draggingTodo?.todoId
                          );
                          if (!draggedTodo) {
                            clearDragState();
                            return;
                          }

                          if (!draggedTodo.parentId && !todo.parentId) {
                            if (draggedTodo.priority === todo.priority) {
                              void reorderTodo(draggedTodo, todo);
                            } else {
                              void moveTodo(draggedTodo, todo.priority, todo);
                            }
                            return;
                          }
                          void reorderTodo(draggedTodo, todo);
                        }}
                        onDragEnd={clearDragState}
                      >
                        <button
                          className="check-button"
                          type="button"
                          aria-label={todo.completed ? "标记为未完成" : "标记为完成"}
                          onClick={() => void toggleTodo(todo)}
                        >
                          {todo.completed ? <Check size={16} /> : <Circle size={16} />}
                        </button>
                        {isEditing ? (
                          <div ref={todoEditFieldsRef} className="todo-edit-fields">
                            <textarea
                              ref={editingTextareaRef}
                              className="todo-edit-input"
                              value={editingTodo.text}
                              rows={6}
                              aria-label="编辑待办内容"
                              onChange={(event) => {
                                resizeTodoEditTextarea(event.currentTarget);
                                setEditingTodo({ ...editingTodo, text: event.target.value });
                              }}
                              onKeyDown={(event) => {
                                if (event.key === "Enter" && event.ctrlKey) {
                                  event.preventDefault();
                                  void saveTodoEdit(todo, editingTodo);
                                }
                                if (event.key === "Escape") setEditingTodo(null);
                              }}
                            />
                            <div className="todo-edit-recurrence">
                              <label>
                                <RefreshCw size={15} />
                                <select
                                  value={editingTodo.recurrenceUnit}
                                  aria-label="重复周期"
                                  onChange={(event) => {
                                    const recurrenceUnit = event.target.value as
                                      | TodoRecurrenceUnit
                                      | "none";
                                    const nextEdit: EditingTodoState = {
                                      ...editingTodo,
                                      recurrenceUnit,
                                      recurrenceWeekdaysConfigured:
                                        recurrenceUnit === "week"
                                          ? editingTodo.recurrenceUnit !== "week" ||
                                            editingTodo.recurrenceWeekdaysConfigured
                                          : false
                                    };
                                    setEditingTodo(withAutomaticRecurrenceDueDate(nextEdit));
                                  }}
                                >
                                  <option value="none">不重复</option>
                                  <option value="day">按天</option>
                                  <option value="week">按周</option>
                                  <option value="month">按月</option>
                                </select>
                              </label>
                              {editingTodo.recurrenceUnit !== "none" ? (
                                <label>
                                  每
                                  <input
                                    type="number"
                                    min="1"
                                    max="365"
                                    value={editingTodo.recurrenceInterval}
                                    aria-label="重复间隔"
                                    onChange={(event) =>
                                      setEditingTodo(withAutomaticRecurrenceDueDate({
                                        ...editingTodo,
                                        recurrenceInterval: Number.parseInt(event.target.value || "1", 10)
                                      }))
                                    }
                                  />
                                  {formatRecurrenceUnit(editingTodo.recurrenceUnit)}
                                </label>
                              ) : null}
                            </div>
                            {editingTodo.recurrenceUnit === "week" ? (
                              <div className="weekday-selector" aria-label="重复星期">
                                {TODO_WEEKDAYS.map((weekday) => {
                                  const selected = editingTodo.recurrenceWeekdays.includes(weekday);
                                  return (
                                    <button
                                      className={selected ? "active" : ""}
                                      type="button"
                                      key={weekday}
                                      aria-label={`周${formatWeekdayShort(weekday)}`}
                                      aria-pressed={selected}
                                      onClick={() => {
                                        const recurrenceWeekdays = toggleWeekday(
                                          editingTodo.recurrenceWeekdays,
                                          weekday
                                        );
                                        setEditingTodo(withAutomaticRecurrenceDueDate({
                                          ...editingTodo,
                                          recurrenceWeekdays,
                                          recurrenceWeekdaysConfigured: true
                                        }));
                                      }}
                                    >
                                      {formatWeekdayShort(weekday)}
                                    </button>
                                  );
                                })}
                              </div>
                            ) : null}
                            {editingTodo.recurrenceUnit === "month" ? (
                              <label className="monthday-selector">
                                每月第
                                <input
                                  type="number"
                                  min="1"
                                  max="31"
                                  value={editingTodo.recurrenceDayOfMonth}
                                  aria-label="每月截止日期"
                                  onChange={(event) =>
                                    setEditingTodo(withAutomaticRecurrenceDueDate({
                                      ...editingTodo,
                                      recurrenceDayOfMonth: Number.parseInt(
                                        event.target.value || "1",
                                        10
                                      )
                                    }))
                                  }
                                />
                                日
                              </label>
                            ) : null}
                            <div className="todo-edit-reminder">
                              <label className="deadline-time-control">
                                <CalendarDays size={15} />
                                截止
                                <input
                                  type="time"
                                  value={editingTodo.dueTime}
                                  aria-label="截止时间"
                                  disabled={
                                    editingTodo.recurrenceUnit === "none" && !editingTodo.dueDate
                                  }
                                  onChange={(event) =>
                                    setEditingTodo(withAutomaticRecurrenceDueDate({
                                      ...editingTodo,
                                      dueTime: event.target.value
                                    }))
                                  }
                                />
                              </label>
                              <label className="reminder-toggle">
                                <Bell size={15} />
                                <input
                                  type="checkbox"
                                  checked={editingTodo.reminderEnabled}
                                  aria-label="启用到期提醒"
                                  disabled={!editingTodo.dueDate}
                                  onChange={(event) =>
                                    setEditingTodo({
                                      ...editingTodo,
                                      reminderEnabled: event.target.checked
                                    })
                                  }
                                />
                                到期提醒
                              </label>
                            </div>
                            <div className="todo-edit-actions">
                              {editingTodo.recurrenceUnit === "none" ? (
                                <label className="due-date-field">
                                  <input
                                    type="date"
                                    value={editingTodo.dueDate}
                                    onChange={(event) => {
                                      const dueDate = event.target.value;
                                      setEditingTodo({
                                        ...editingTodo,
                                        dueDate,
                                        reminderEnabled: dueDate
                                          ? editingTodo.reminderEnabled
                                          : false
                                      });
                                    }}
                                    aria-label="截止日期"
                                  />
                                </label>
                              ) : (
                                <div className="recurrence-due-preview" aria-live="polite">
                                  <CalendarDays size={15} />
                                  {editingTodo.dueDate
                                    ? `下次截止：${formatTodoDate(editingTodo.dueDate)} ${editingTodo.dueTime}`
                                    : "请选择有效的周期规则"}
                                </div>
                              )}
                              <button type="button" onClick={() => void saveTodoEdit(todo, editingTodo)}>
                                <Check size={16} />保存
                              </button>
                              <button className="icon-button" type="button" title="取消" aria-label="取消编辑" onClick={() => setEditingTodo(null)}>
                                <X size={16} />
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div className="todo-body">
                            <div className="todo-title-row">
                              <button
                                className="todo-text-button"
                                type="button"
                                title="单击复制，双击编辑"
                                aria-label={`复制或编辑待办内容：${todo.text}`}
                                onClick={() => scheduleCopyTodoText(todo.text)}
                                onDoubleClick={() => startEditingTodo(todo)}
                              >
                                <span>
                                  {highlightTodoText(todo.text, isSearchActive ? normalizedSearchQuery : "")}
                                </span>
                                <Clipboard size={14} />
                              </button>
                              {!todo.parentId && childTodos.length > 0 ? (
                                <button
                                  className="subtask-disclosure-button"
                                  type="button"
                                  title={
                                    isSearchActive
                                      ? "搜索时临时显示匹配的子待办"
                                      : subtaskGroupExpanded
                                        ? "收起子待办"
                                        : "展开子待办"
                                  }
                                  aria-label={
                                    isSearchActive
                                      ? `“${todo.text}”的子待办，已完成 ${completedChildren}/${childTodos.length}，搜索时临时展开`
                                      : `${subtaskGroupExpanded ? "收起" : "展开"}“${todo.text}”的子待办，已完成 ${completedChildren}/${childTodos.length}`
                                  }
                                  aria-expanded={isSearchActive || subtaskGroupExpanded}
                                  disabled={isSearchActive}
                                  onClick={() => toggleParentSubtaskGroup(todo.id)}
                                >
                                  <span>{completedChildren}/{childTodos.length}</span>
                                  {isSearchActive || subtaskGroupExpanded ? (
                                    <ChevronDown aria-hidden="true" size={15} />
                                  ) : (
                                    <ChevronRight aria-hidden="true" size={15} />
                                  )}
                                </button>
                              ) : null}
                            </div>
                            {dueDatePresentation.state !== "none" ? (
                              <span
                                className={`todo-due-date due-${dueDatePresentation.state}`}
                                title={`截止：${todo.dueDate}${todo.dueTime ? ` ${todo.dueTime}` : ""}`}
                              >
                                <CalendarDays aria-hidden="true" size={13} />
                                {dueDatePresentation.label}
                              </span>
                            ) : null}
                            <div
                              className="todo-meta-row"
                              style={
                                revealedTodoMeta?.todoId === todo.id
                                  ? { transform: `translateY(${revealedTodoMeta.offsetY}px)` }
                                  : undefined
                              }
                            >
                              {todo.completedAt ? (
                                <span><Check size={13} />完成 {formatTodoDate(todo.completedAt)}</span>
                              ) : !todo.dueDate && todo.createdAt ? (
                                <span className="created-date"><CalendarDays size={13} />创建 {formatTodoDate(todo.createdAt)}</span>
                              ) : null}
                              {todo.recurrence ? (
                                <span><RefreshCw size={13} />{formatTodoRecurrence(todo.recurrence)}</span>
                              ) : null}
                              {todo.dueTime ? (
                                <span><Clock3 size={13} />截止 {todo.dueTime}</span>
                              ) : todo.reminder ? (
                                <span><Bell size={13} />{formatTodoReminder(todo.reminder)}</span>
                              ) : null}
                              {todo.dueTime && todo.reminder ? (
                                <span><Bell size={13} />到期提醒</span>
                              ) : null}
                              {!todo.parentId &&
                              subtaskGroupExpanded &&
                              completedChildren > 0 &&
                              !showCompleted &&
                              !isSearchActive ? (
                                <button
                                  className={`subtask-button completed-subtasks-button${completedSubtasksExpanded ? " active" : ""}`}
                                  type="button"
                                  title={completedSubtasksExpanded ? "隐藏已完成子待办" : "显示已完成子待办"}
                                  aria-label={`${completedSubtasksExpanded ? "隐藏" : "显示"}${todo.text}的已完成子待办`}
                                  aria-pressed={completedSubtasksExpanded}
                                  onClick={() => toggleCompletedSubtasks(todo.id)}
                                >
                                  {completedSubtasksExpanded ? <EyeOff size={14} /> : <Eye size={14} />}
                                </button>
                              ) : null}
                              {!todo.parentId ? (
                                <button className="subtask-button" type="button" title="添加子待办" aria-label="添加子待办" onClick={() => openSubtaskDraft(todo)}>
                                  <ListPlus size={14} />
                                </button>
                              ) : null}
                              {floatingFocus.isAvailable ? (
                                <button
                                  className={`subtask-button floating-todo-button${isTodoFloating ? " active" : ""}`}
                                  type="button"
                                  title={isTodoFloating ? "取消悬浮" : "悬浮到专注队列"}
                                  aria-label={`${isTodoFloating ? "取消悬浮" : "悬浮"}：${todo.text}`}
                                  aria-pressed={isTodoFloating}
                                  onClick={() => void toggleFloatingTodo(floatingTodoRef)}
                                >
                                  {isTodoFloating ? <PinOff size={14} /> : <Pin size={14} />}
                                </button>
                              ) : null}
                            </div>
                          </div>
                        )}
                        {subtaskDraft?.parentId === todo.id ? (
                          <form
                            ref={subtaskFormRef}
                            className="subtask-form"
                            aria-busy={isSavingSubtask}
                            onSubmit={(event) => {
                              event.preventDefault();
                              void addSubtask(todo, "close");
                            }}
                          >
                            <textarea
                              ref={subtaskInputRef}
                              className="subtask-input"
                              value={subtaskDraft.text}
                              rows={1}
                              onChange={(event) => {
                                resizeSubtaskTextarea(event.currentTarget);
                                setSubtaskDraft({ ...subtaskDraft, text: event.target.value });
                              }}
                              placeholder="添加子待办"
                              aria-label="子待办内容"
                              autoFocus
                              disabled={isSavingSubtask}
                              onKeyDown={(event) => {
                                const mode = resolveSubtaskSubmitMode(event, shortcutSettings);
                                if (!mode) {
                                  if (shouldPreventUnmatchedModifiedEnter(event)) {
                                    event.preventDefault();
                                  }
                                  return;
                                }
                                event.preventDefault();
                                event.stopPropagation();
                                void addSubtask(todo, mode);
                              }}
                            />
                            <button className="icon-button" type="submit" title="添加" aria-label="添加子待办" disabled={isSavingSubtask}>
                              {isSavingSubtask ? <Loader2 className="spin" size={16} /> : <Plus size={16} />}
                            </button>
                            <button className="icon-button" type="button" title="取消" aria-label="取消添加子待办" disabled={isSavingSubtask} onClick={() => setSubtaskDraft(null)}><X size={16} /></button>
                          </form>
                        ) : null}
                      </li>
                    );
                  })}
                  {(visibleTodosByPriority.get(priority) ?? []).length === 0 ? (
                    <li className="empty-todos">
                      {isSearchActive ? "没有匹配的待办" : "暂无待办"}
                    </li>
                  ) : null}
                  <li
                    className={[
                      "todo-column-drop-zone",
                      todoDropTarget?.priority === priority && !todoDropTarget.targetTodoId
                        ? "active"
                        : ""
                    ].filter(Boolean).join(" ")}
                    onDragOver={(event) => {
                      const draggedTodo = activeList.todos.find(
                        (item) => item.id === draggingTodo?.todoId
                      );
                      if (!canDragTodos || !draggedTodo || draggedTodo.parentId) {
                        event.dataTransfer.dropEffect = "none";
                        setTodoDropTarget(null);
                        return;
                      }
                      event.preventDefault();
                      event.stopPropagation();
                      event.dataTransfer.dropEffect = "move";
                      setTodoDropTarget({ priority });
                    }}
                    onDrop={(event) => {
                      event.preventDefault();
                      event.stopPropagation();
                      const draggedTodo = activeList.todos.find(
                        (item) => item.id === draggingTodo?.todoId
                      );
                      if (!draggedTodo || draggedTodo.parentId) {
                        clearDragState();
                        return;
                      }
                      void moveTodo(draggedTodo, priority);
                    }}
                  >
                    <span>放到 {priority} 末尾</span>
                  </li>
                </ul>
              </section>
            ))}
          </div>
        ) : (
          <div className="welcome">
            {todoApi ? <FilePlus size={44} /> : <Server size={44} />}
            <h3>{todoApi ? "从左侧开始" : "先连接服务器"}</h3>
            <p>
              {todoApi
                ? "创建一个云端 TodoList，或导入已有 Markdown。"
                : "手机端和桌面端填写同一个服务器地址和访问密钥即可同步。"}
            </p>
          </div>
        )}

        {todoContextMenu ? (
          <div
            className="todo-context-menu"
            style={{ left: todoContextMenu.x, top: todoContextMenu.y }}
            role="menu"
            aria-label="待办操作"
            onClick={(event) => event.stopPropagation()}
          >
            <button
              className="todo-context-menu-item"
              type="button"
              role="menuitem"
              disabled={!contextMenuMoveToTopTarget}
              onClick={() => void moveTodoToTop(todoContextMenu)}
            >
              <ArrowUpToLine size={15} />
              移动到顶端
            </button>
            <button
              className="todo-context-menu-item"
              type="button"
              role="menuitem"
              hidden={!floatingFocus.isAvailable}
              onClick={() => void toggleContextMenuFloatingTodo(todoContextMenu)}
            >
              {contextMenuIsFloating ? <PinOff size={15} /> : <Pin size={15} />}
              {contextMenuIsFloating ? "取消悬浮" : "悬浮"}
            </button>
            <button
              className="todo-context-menu-item"
              type="button"
              role="menuitem"
              hidden={todoContextMenu.todo.completed || Boolean(todoContextMenu.todo.codex)}
              onClick={() => {
                setTodoContextMenu(null);
                setWorkspaceView("codex");
                closeTodoSearch();
              }}
            >
              <Bot size={15} />
              交给 Codex
            </button>
            <button
              className="todo-context-menu-item"
              type="button"
              role="menuitem"
              hidden={!todoContextMenu.todo.recurrenceSeries}
              onClick={() => void stopTodoSeries(todoContextMenu)}
            >
              <X size={15} />
              停止重复系列
            </button>
            <button
              className="todo-context-menu-item danger"
              type="button"
              role="menuitem"
              onClick={() => void deleteTodoItem(todoContextMenu)}
            >
              <Trash2 size={15} />
              {todoContextMenu.todo.recurrenceSeries ? "删除本次" : "删除待办"}
            </button>
          </div>
        ) : null}
      </section>

      {isCreateSheetOpen ? (
        <div
          className="create-dialog-backdrop"
          role="presentation"
          onClick={() => setIsCreateSheetOpen(false)}
        >
          <section
            className="create-dialog"
            role="dialog"
            aria-modal="true"
            aria-label="新建 TodoList"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="sheet-heading">
              <span>新建 TodoList</span>
              <button
                className="icon-button"
                type="button"
                title="关闭"
                aria-label="关闭新建面板"
                onClick={() => setIsCreateSheetOpen(false)}
              >
                <X size={18} />
              </button>
            </div>
            {todoApi ? (
              renderCreatePanel("mobile-list-name")
            ) : (
              <div className="empty-list">请先在设置里连接同步服务器。</div>
            )}
          </section>
        </div>
      ) : null}

      {isSettingsSheetOpen ? (
        <div
          className="settings-dialog-backdrop"
          role="presentation"
          onClick={() => setIsSettingsSheetOpen(false)}
        >
          <section
            className="settings-dialog"
            role="dialog"
            aria-modal="true"
            aria-label="设置"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="sheet-heading">
              <span>设置</span>
              <button
                className="icon-button"
                type="button"
                title="关闭"
                aria-label="关闭设置"
                onClick={() => setIsSettingsSheetOpen(false)}
              >
                <X size={18} />
              </button>
            </div>
            {renderSettingsContent()}
          </section>
        </div>
      ) : null}
    </main>
  );
}

function StatusBanner({ status }: { status: StatusState }): ReactElement | null {
  if (status.kind === "idle" && !status.message) {
    return null;
  }

  return (
    <div className={`status-banner ${status.kind}`} role={status.kind === "error" ? "alert" : "status"}>
      {status.kind === "loading" ? <Loader2 className="spin" size={16} /> : null}
      <span>{status.message}</span>
    </div>
  );
}

function SyncStatusPill({ status }: { status: SyncStatus }): ReactElement {
  return (
    <div className={status.connected ? "sync-status connected" : "sync-status offline"}>
      <span>{status.message}</span>
      {status.pendingOperations > 0 ? <strong>{status.pendingOperations}</strong> : null}
    </div>
  );
}

function createLocalSyncStatus(): SyncStatus {
  return {
    mode: "local",
    connected: true,
    pendingOperations: 0,
    clientVersion: APP_VERSION,
    message: "本地模式"
  };
}

function formatFullDateTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false
  }).format(date);
}

function formatFileSize(size: number): string {
  if (size < 1024) return `${size} B`;
  return `${(size / 1024).toFixed(size < 10 * 1024 ? 1 : 0)} KB`;
}

function formatRecurrenceUnit(unit: TodoRecurrenceUnit): string {
  if (unit === "day") return "天";
  if (unit === "week") return "周";
  return "月";
}

function formatTodoRecurrence(recurrence: NonNullable<TodoItem["recurrence"]>): string {
  const interval = `每 ${recurrence.interval} ${formatRecurrenceUnit(recurrence.unit)}`;
  if (recurrence.unit === "month" && recurrence.dayOfMonth) {
    return `${interval} · 第 ${recurrence.dayOfMonth} 日`;
  }
  if (!recurrence.weekdays?.length) return interval;
  return `${interval} · ${recurrence.weekdays
    .map((weekday) => `周${formatWeekdayShort(weekday)}`)
    .join("、")}`;
}

function isSameRecurrence(
  current: TodoItem["recurrence"],
  next: TodoItem["recurrence"] | null
): boolean {
  if (!current && !next) return true;
  return Boolean(
    current &&
      next &&
      current.unit === next.unit &&
      current.interval === next.interval &&
      current.dayOfMonth === next.dayOfMonth &&
      current.timeZone === next.timeZone &&
      isSameNumberArray(current.weekdays, next.weekdays) &&
      isSameStringArray(current.skippedDates, next.skippedDates)
  );
}

function isSameRecurrenceSeries(
  current: TodoItem["recurrenceSeries"],
  next: TodoItem["recurrenceSeries"] | null
): boolean {
  if (!current && !next) return true;
  return Boolean(
    current &&
      next &&
      current.id === next.id &&
      current.anchorDate === next.anchorDate &&
      current.occurrenceDate === next.occurrenceDate
  );
}

function isSameNumberArray(left: number[] | undefined, right: number[] | undefined): boolean {
  if (!left || !right) return left === right;
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

function isSameStringArray(left: string[] | undefined, right: string[] | undefined): boolean {
  if (!left || !right) return left === right;
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

function toggleWeekday(weekdays: TodoWeekday[], weekday: TodoWeekday): TodoWeekday[] {
  return weekdays.includes(weekday)
    ? weekdays.filter((item) => item !== weekday)
    : [...weekdays, weekday].sort((left, right) => left - right);
}

function formatWeekdayShort(weekday: TodoWeekday): string {
  return (["一", "二", "三", "四", "五", "六", "日"] as const)[weekday - 1] ?? "";
}

function getTodoCompletionMessage(todo: TodoItem, completed: boolean): string {
  if (!completed) return "已恢复待办";
  if (todo.recurrence?.weekdays?.length) return "已完成本次待办";
  if (todo.recurrence) return "已完成待办，已生成下一次";
  return "已完成待办";
}

function getIsoWeekday(date: string): TodoWeekday {
  const value = new Date(`${date}T12:00:00`);
  const weekday = value.getDay() || 7;
  return TODO_WEEKDAYS.includes(weekday as TodoWeekday) ? (weekday as TodoWeekday) : 1;
}

function createRecurrenceFromEdit(
  edit: EditingTodoState,
  current?: TodoRecurrence
): TodoRecurrence | null {
  if (edit.recurrenceUnit === "none") return null;
  if (edit.recurrenceUnit === "week") {
    return {
      unit: "week",
      interval: edit.recurrenceInterval,
      weekdays: [...edit.recurrenceWeekdays].sort((left, right) => left - right),
      timeZone: getCurrentTimeZone(),
      ...(current?.skippedDates ? { skippedDates: [...current.skippedDates] } : {})
    };
  }
  if (edit.recurrenceUnit === "month") {
    return {
      unit: "month",
      interval: edit.recurrenceInterval,
      dayOfMonth: edit.recurrenceDayOfMonth
    };
  }
  return { unit: "day", interval: edit.recurrenceInterval };
}

function withAutomaticRecurrenceDueDate(edit: EditingTodoState): EditingTodoState {
  const recurrence = createRecurrenceFromEdit(edit);
  if (!recurrence) return edit;
  try {
    return {
      ...edit,
      dueDate: calculateFirstRecurrenceDate(new Date(), recurrence, edit.dueTime)
    };
  } catch {
    return { ...edit, dueDate: "" };
  }
}

function getDayOfMonth(date: string): number {
  const day = Number.parseInt(date.slice(8, 10), 10);
  return Number.isInteger(day) && day >= 1 && day <= 31 ? day : 1;
}

function getCurrentTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}

function isSameReminder(
  current: TodoItem["reminder"],
  next: TodoReminder | null
): boolean {
  if (!current && !next) return true;
  return Boolean(
    current &&
      next &&
      current.offsetDays === next.offsetDays &&
      current.time === next.time
  );
}

function formatTodoReminder(reminder: TodoReminder): string {
  return `截止 ${reminder.time}`;
}

function highlightTodoText(text: string, query: string): ReactNode {
  const normalizedQuery = query.trim();
  if (!normalizedQuery) return text;

  const searchableText = text.toLocaleLowerCase();
  const searchableQuery = normalizedQuery.toLocaleLowerCase();
  const parts: ReactNode[] = [];
  let cursor = 0;
  let matchIndex = searchableText.indexOf(searchableQuery);
  while (matchIndex >= 0) {
    if (matchIndex > cursor) parts.push(text.slice(cursor, matchIndex));
    const matchEnd = matchIndex + searchableQuery.length;
    parts.push(<mark key={`${matchIndex}-${parts.length}`}>{text.slice(matchIndex, matchEnd)}</mark>);
    cursor = matchEnd;
    matchIndex = searchableText.indexOf(searchableQuery, cursor);
  }
  if (cursor < text.length) parts.push(text.slice(cursor));
  return parts.length ? parts : text;
}

function readApiError(error: unknown): string {
  if (!(error instanceof Error)) {
    return "操作失败";
  }

  const jsonStart = error.message.indexOf("{");
  if (jsonStart >= 0) {
    try {
      const parsed = JSON.parse(error.message.slice(jsonStart)) as { message?: string };
      if (parsed.message) {
        return parsed.message;
      }
    } catch {
      return error.message;
    }
  }

  return error.message || "操作失败";
}

function resizeTodoEditTextarea(textarea: HTMLTextAreaElement): void {
  textarea.style.height = "auto";
  textarea.style.height = `${Math.min(textarea.scrollHeight, 320)}px`;
}

function resizeSubtaskTextarea(textarea: HTMLTextAreaElement): void {
  textarea.style.height = "auto";
  textarea.style.height = `${Math.min(textarea.scrollHeight, 144)}px`;
}

function cloneDocument(document: TodoListDocument): TodoListDocument {
  return {
    ...document,
    todos: document.todos.map((todo) => ({ ...todo })),
    reviews: (document.reviews ?? []).map((review) => ({ ...review }))
  };
}

function isEditableShortcutTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }

  return (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target.isContentEditable
  );
}

function createTodoKey(listId: string, todoId: string): string {
  return `${listId}:${todoId}`;
}

function countTodoDescendants(todos: TodoItem[], todoId: string): number {
  return collectTodoFamilyIds(todos, todoId).size - 1;
}

function collectTodoFamilyIds(todos: TodoItem[], todoId: string): Set<string> {
  const familyIds = new Set([todoId]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const todo of todos) {
      if (todo.parentId && familyIds.has(todo.parentId) && !familyIds.has(todo.id)) {
        familyIds.add(todo.id);
        changed = true;
      }
    }
  }
  return familyIds;
}

function setTodoDragPreview(
  dataTransfer: DataTransfer,
  todo: TodoItem,
  descendantCount: number
): void {
  const preview = document.createElement("div");
  preview.className = "todo-drag-preview";
  const text = document.createElement("strong");
  text.textContent = todo.text;
  preview.append(text);
  if (descendantCount > 0) {
    const count = document.createElement("span");
    count.textContent = `连同 ${descendantCount} 个子待办`;
    preview.append(count);
  }
  document.body.append(preview);
  dataTransfer.setDragImage(preview, 24, 20);
  window.setTimeout(() => preview.remove(), 0);
}

function clampMenuPosition(position: number, viewportSize: number, menuSize: number): number {
  const margin = 8;
  return Math.max(margin, Math.min(position, viewportSize - menuSize - margin));
}

function downloadTextFile(fileName: string, text: string): void {
  const blob = new Blob([text], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

function readAiSettings(): { endpoint: string; model: string; prompt: string } {
  const fallback = {
    endpoint: "https://api.openai.com/v1",
    model: "gpt-5-mini",
    prompt: defaultAiReviewPrompt
  };
  try {
    const raw = window.localStorage.getItem(aiSettingsStorageKey);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as {
      endpoint?: unknown;
      model?: unknown;
      prompt?: unknown;
    };
    return {
      endpoint: typeof parsed.endpoint === "string" ? parsed.endpoint : fallback.endpoint,
      model: typeof parsed.model === "string" ? parsed.model : fallback.model,
      prompt: typeof parsed.prompt === "string" ? parsed.prompt : fallback.prompt
    };
  } catch {
    return fallback;
  }
}
