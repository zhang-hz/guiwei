/**
 * 管理台运行时上下文：行控制器、命令注册、状态栏信息与壳层共享能力。
 *
 * 设计目标：壳层负责“按键怎么分发”，视图负责“当前有什么行/什么命令”。
 * 视图通过三个注册 hook 把状态推给壳层，壳层通过 {@link useAdminRuntimeSnapshot} 读取；
 * 这样 J/K/Space/Enter/E 与命令面板不需要视图各自监听 window 键盘。
 *
 * 一致性约束：
 * - 注册只在挂载/卸载时增删，渲染期间只用 `touch*` 同步最新值，避免每帧重建注册造成壳层闪烁；
 * - 壳层快照按“行数/高亮/命令 id/状态摘要”去重，相同状态不重复通知，防止 effect→setState 无限循环；
 * - 同一时刻行控制器只允许一个来源（当前视图）；多个来源时后注册者生效。
 *
 * 命令 id 约定（视图按需注册）：
 * - `export`：导出当前筛选（头部导出按钮与 ⌘E 执行）；
 * - `edit`：编辑当前选中资源（E 键执行）；
 * - `escape`：Esc 在没有多选时关闭详情/Inspector（可选）。
 */
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { useNavigate } from "react-router-dom";

import type { IconName } from "../../lib/icons";
import {
  desktopToast,
  useDesktopToast,
} from "../../components/desktop/ToastHost";
import type { DesktopCommand } from "../../components/desktop/CommandPalette";
import { ADMIN_NAV_GROUPS, ADMIN_VIEWS, adminViewPath, type AdminViewId } from "./route-model";

/** 管理台命令：共享桌面命令面板的命令结构，壳层与视图共用。 */
export type AdminCommand = DesktopCommand;

/**
 * 行控制器：列表视图把“行数/高亮/多选/打开”暴露给壳层键盘分发。
 *
 * `selectedCount` 可选：不提供时壳层仍能分发行导航，但 Esc 分层与状态栏选中数会缺失；
 * 列表类视图应当提供。
 */
export interface AdminRowController {
  rowCount: number;
  /** 当前高亮行索引；`-1` 表示没有高亮。 */
  activeIndex: number;
  /** 多选集合大小；列表视图可选提供。 */
  selectedCount?: number;
  setActiveIndex: (index: number) => void;
  /** 勾选/取消当前行；传入索引时作用于指定行。 */
  toggleSelection: (index?: number) => void;
  /** 打开当前高亮行（Inspector/详情/编辑器）。 */
  openActive: () => void;
  /** 清空多选集合。 */
  clearSelection: () => void;
}

/**
 * 状态栏信息：计数、选中数、加载与同步状态。
 *
 * 视图只上报自己知道的字段；壳层合并默认值（时间、在线状态、角色）后渲染。
 */
export interface AdminStatus {
  /** 主计数文案，例如「已加载 50 / 共 91」或「共 91 件」。 */
  count?: string;
  /** 选中数；0 不显示。 */
  selectedCount?: number;
  /** 是否正在加载/同步。 */
  loading?: boolean;
  /** 同步状态；缺省时壳层按浏览器在线状态推断。 */
  sync?: "synced" | "syncing" | "failed" | "offline";
  /** 最近同步时间文案（HH:mm）。 */
  syncedAt?: string;
  /** 视图级附加说明。 */
  hint?: string;
}

/** 壳层可读的运行时快照。 */
export interface AdminRuntimeSnapshot {
  rows: AdminRowController | null;
  commands: readonly AdminCommand[];
  status: AdminStatus | null;
}

/** 运行时 store：壳层与注册 hook 之间的唯一通道。 */
export interface AdminRuntimeStore {
  subscribe: (listener: () => void) => () => void;
  getSnapshot: () => AdminRuntimeSnapshot;
  attachRows: (read: () => AdminRowController | null) => () => void;
  touchRows: () => void;
  attachCommands: (read: () => readonly AdminCommand[]) => () => void;
  touchCommands: () => void;
  attachStatus: (read: () => AdminStatus | null) => () => void;
  touchStatus: () => void;
}

const EMPTY_COMMANDS: readonly AdminCommand[] = [];

/** 状态栏签名：只有展示字段变化时才重建壳层。 */
function statusSignature(status: AdminStatus | null): string {
  if (!status) return "";
  return JSON.stringify(status);
}

/**
 * 创建运行时 store。
 *
 * 用闭包保存读取器而不是保存值：视图每次渲染更新读取器，壳层读取最新值，
 * 避免把注册对象钉死在首次渲染的闭包上。
 */
export function createAdminRuntimeStore(): AdminRuntimeStore {
  let rowsReader: (() => AdminRowController | null) | null = null;
  const commandReaders = new Map<number, () => readonly AdminCommand[]>();
  let nextCommandToken = 1;
  let statusReader: (() => AdminStatus | null) | null = null;
  let snapshot: AdminRuntimeSnapshot = { rows: null, commands: EMPTY_COMMANDS, status: null };
  let statusKey = "";
  const listeners = new Set<() => void>();

  const notify = (): void => {
    for (const listener of [...listeners]) listener();
  };

  /**
   * 刷新快照但不通知：状态栏等纯展示数据签名不变时，
   * 下一次壳层渲染直接读到新值即可，不额外触发生命周期。
   */
  const refresh = (): void => {
    const commands =
      commandReaders.size === 0
        ? EMPTY_COMMANDS
        : [...commandReaders.values()].flatMap((read) => read());
    snapshot = { rows: rowsReader?.() ?? null, commands, status: statusReader?.() ?? null };
  };

  const rebuild = (): void => {
    refresh();
    notify();
  };

  const subscribe = (listener: () => void): (() => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };

  return {
    subscribe,
    getSnapshot: () => snapshot,
    attachRows(read) {
      rowsReader = read;
      rebuild();
      return () => {
        if (rowsReader !== read) return;
        rowsReader = null;
        rebuild();
      };
    },
    touchRows() {
      if (!rowsReader) return;
      // 行控制器的 openActive/toggleSelection 闭包可能捕获视图最新数据，
      // 因此每次视图渲染都刷新并通知，壳层按键分发永远拿到当前闭包。
      rebuild();
    },
    attachCommands(read) {
      const token = nextCommandToken++;
      commandReaders.set(token, read);
      rebuild();
      return () => {
        if (!commandReaders.delete(token)) return;
        rebuild();
      };
    },
    touchCommands() {
      if (commandReaders.size === 0) return;
      // 命令 run 闭包同样可能捕获视图最新筛选/选中状态，需通知壳层重读。
      rebuild();
    },
    attachStatus(read) {
      statusReader = read;
      statusKey = statusSignature(read());
      rebuild();
      return () => {
        if (statusReader !== read) return;
        statusReader = null;
        statusKey = "";
        rebuild();
      };
    },
    touchStatus() {
      if (!statusReader) return;
      const key = statusSignature(statusReader());
      if (key !== statusKey) {
        statusKey = key;
        rebuild();
        return;
      }
      // 签名不变：只刷新快照内容，不重复通知（状态栏纯展示，无需重建壳层）。
      refresh();
    },
  };
}

const AdminRuntimeContext = createContext<AdminRuntimeStore | null>(null);

/** 脱离 Provider 的兜底 store：只用于组件单测等无壳层场景，注册不会影响任何界面。 */
const detachedStore = createAdminRuntimeStore();

/** 管理台运行时 Provider：AdminConsole 内挂一次，所有视图共享。 */
export function AdminRuntimeProvider({ children }: { children: ReactNode }) {
  const [store] = useState(createAdminRuntimeStore);
  return <AdminRuntimeContext.Provider value={store}>{children}</AdminRuntimeContext.Provider>;
}

function useAdminRuntimeStore(): AdminRuntimeStore {
  return useContext(AdminRuntimeContext) ?? detachedStore;
}

/** 壳层读取运行时快照（行控制器 / 命令 / 状态）。 */
export function useAdminRuntimeSnapshot(): AdminRuntimeSnapshot {
  const store = useAdminRuntimeStore();
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
}

/** 视图注册行控制器；传 `null` 表示当前没有可导航的行列表。 */
export function useRegisterAdminRows(controller: AdminRowController | null): void {
  const store = useAdminRuntimeStore();
  const latest = useRef(controller);
  latest.current = controller;

  useEffect(() => {
    const detach = store.attachRows(() => latest.current);
    return detach;
  }, [store]);

  // 每次渲染同步最新行状态：只在行数/高亮/选中数变化时通知壳层。
  useEffect(() => {
    store.touchRows();
  });
}

/** 视图注册命令（刷新/导出/新建/当前行操作等）；同一视图多次调用会合并。 */
export function useRegisterAdminCommands(commands: readonly AdminCommand[]): void {
  const store = useAdminRuntimeStore();
  const latest = useRef(commands);
  latest.current = commands;

  useEffect(() => {
    const detach = store.attachCommands(() => latest.current);
    return detach;
  }, [store]);

  useEffect(() => {
    store.touchCommands();
  });
}

/** 视图上报状态栏信息；不调用时状态栏显示壳层默认内容。 */
export function useAdminStatus(status: AdminStatus | null): void {
  const store = useAdminRuntimeStore();
  const latest = useRef(status);
  latest.current = status;

  useEffect(() => {
    const detach = store.attachStatus(() => latest.current);
    return detach;
  }, [store]);

  useEffect(() => {
    store.touchStatus();
  });
}

/** 按 id 查找命令；禁用命令视为不可执行，返回 undefined。 */
export function findAdminCommand(
  commands: readonly AdminCommand[],
  id: string,
): AdminCommand | undefined {
  return commands.find((command) => command.id === id && !command.disabled);
}

/** 视图切换命令：侧栏/命令面板/G 序列共用同一份视图清单。 */
function useViewSwitchCommands(): readonly AdminCommand[] {
  const navigate = useNavigate();
  return useMemo(
    () =>
      ADMIN_VIEWS.map((view) => ({
        id: `view-${view.id}`,
        label: `前往${view.label}`,
        group: "视图",
        icon: view.icon,
        keys: ["G", view.sequence.toUpperCase()],
        hint: ADMIN_NAV_GROUPS.find((group) => group.id === view.group)?.label ?? "",
        keywords: `${view.title} ${view.label}`,
        run: () => navigate(adminViewPath(view)),
      })),
    [navigate],
  );
}

/**
 * 命令面板读取的命令集合：视图切换命令 + 当前视图注册命令。
 *
 * 命令面板/帮助/头部导出都从这里取；壳层不再手写第二份视图列表。
 */
export function useAdminCommands(): readonly AdminCommand[] {
  const store = useAdminRuntimeStore();
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  const viewCommands = useViewSwitchCommands();
  return useMemo(
    () => [...viewCommands, ...snapshot.commands],
    [viewCommands, snapshot.commands],
  );
}

/** 管理台 Toast 服务（共享桌面 ToastHost 的管理台别名）。 */
export const adminToast = desktopToast;
export const useAdminToast = useDesktopToast;
export type { AdminViewId };
export type { IconName as AdminIconName };
