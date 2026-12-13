/**
 * 桌面结果提示（Toast）宿主与服务。
 *
 * 职责：为桌面工作台提供脱离客户端 zustand store 的轻量结果提示：
 * - `desktopToast.success/error/info` 可在任意事件回调中直接调用（不经 React hook）；
 * - `ToastHost` 订阅模块级队列并渲染，`aria-live` 播报，默认 3.6s 自动消失；
 * - 成功/失败细节仍留在行内或面板，这里只做 ≤2 行结果确认（设计契约 §10）。
 *
 * 边界：服务端 `warnings[]` 中只有全局作用域的服务降级提示由共享 `WarningsToast`
 * （AppRoutes 全局 fixed）展示；标签/柜体/模型等功能区警告在对应页面行内展示，
 * 本宿主不订阅 warnings-bus，避免同一条警告提示两遍。
 */
import { useSyncExternalStore } from "react";

import { Icon, type IconName } from "../../lib/icons";
import {
  getModalOverlayCount,
  subscribeModalOverlayCount,
} from "../overlay/use-modal-overlay";
import styles from "./ToastHost.module.css";

export type DesktopToastTone = "success" | "error" | "info";

export interface DesktopToastOptions {
  title: string;
  description?: string;
  tone?: DesktopToastTone;
  /** 自动消失时长（毫秒）；0 表示保留到手动关闭。 */
  ttl?: number;
}

interface DesktopToastItem extends Required<Pick<DesktopToastOptions, "title">> {
  id: number;
  tone: DesktopToastTone;
  description?: string;
}

const DEFAULT_TOAST_TTL_MS = 3_600;
/** 同屏最多保留条数：桌面右下/中下提示不应堆满工作台。 */
const MAX_TOAST_COUNT = 4;
/** 提示语气 → 组件私有类；图标色只在 Module 内按语气切换。 */
const TONE_CLASS: Record<DesktopToastTone, string> = {
  success: styles.toastSuccess,
  error: styles.toastError,
  info: styles.toastInfo,
};

const TONE_ICON: Readonly<Record<DesktopToastTone, IconName>> = {
  success: "check",
  error: "close",
  info: "bell",
};

let items: readonly DesktopToastItem[] = [];
let nextId = 1;
const timers = new Map<number, ReturnType<typeof setTimeout>>();
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of [...listeners]) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): readonly DesktopToastItem[] {
  return items;
}

function clearTimer(id: number): void {
  const timer = timers.get(id);
  if (timer !== undefined) {
    clearTimeout(timer);
    timers.delete(id);
  }
}

/** 移除一条提示；不传 id 时清空全部。 */
export function dismissDesktopToast(id?: number): void {
  if (id === undefined) {
    for (const timerId of timers.keys()) clearTimer(timerId);
    items = [];
    notify();
    return;
  }
  clearTimer(id);
  const next = items.filter((item) => item.id !== id);
  if (next.length === items.length) return;
  items = next;
  notify();
}

/** 入队一条提示；返回 id 便于调用方手动关闭。 */
export function showDesktopToast(options: DesktopToastOptions): number {
  const id = nextId++;
  const item: DesktopToastItem = {
    id,
    title: options.title,
    description: options.description,
    tone: options.tone ?? "info",
  };
  // 超出上限时丢弃最早一条，并清理它的计时器，避免不可见提示继续占用内存。
  if (items.length >= MAX_TOAST_COUNT) {
    const dropped = items[0];
    if (dropped) clearTimer(dropped.id);
  }
  items = [...items.slice(-(MAX_TOAST_COUNT - 1)), item];
  const ttl = options.ttl ?? DEFAULT_TOAST_TTL_MS;
  if (ttl > 0) {
    timers.set(
      id,
      setTimeout(() => {
        timers.delete(id);
        dismissDesktopToast(id);
      }, ttl),
    );
  }
  notify();
  return id;
}

/** 命令式 Toast 服务：事件回调里直接调用，不依赖 hook。 */
export const desktopToast = {
  show: showDesktopToast,
  dismiss: dismissDesktopToast,
  success(title: string, description?: string): number {
    return showDesktopToast({ tone: "success", title, description });
  },
  error(title: string, description?: string): number {
    return showDesktopToast({ tone: "error", title, description });
  },
  info(title: string, description?: string): number {
    return showDesktopToast({ tone: "info", title, description });
  },
};

/** React 组件内读写同一服务；返回值稳定，可安全放进依赖数组。 */
export function useDesktopToast(): typeof desktopToast {
  return desktopToast;
}

/**
 * 当前是否有模态浮层打开（桌面 Dialog 与移动 Sheet 共用同一模态栈）。
 *
 * 管理台的成功/失败细节优先落在行内 Banner；模态打开期间全局提示不渲染，
 * 避免压在对话框上（规格 §6.1）。
 */
function useModalOverlayOpen(): boolean {
  return useSyncExternalStore(
    subscribeModalOverlayCount,
    () => getModalOverlayCount() > 0,
    () => false,
  );
}

export function ToastHost() {
  const list = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const modalOpen = useModalOverlayOpen();

  if (list.length === 0 || modalOpen) return null;

  return (
    <div
      className={styles.stack}
      role="status"
      aria-live="polite"
      aria-atomic="false"
      data-testid="admin-toast"
    >
      {list.map((item) => (
        <div
          key={item.id}
          className={`${styles.toast} ${TONE_CLASS[item.tone]} glass glass--thick glass--flat`}
          role={item.tone === "error" ? "alert" : undefined}
          data-toast-tone={item.tone}
        >
          <span className={styles.icon} aria-hidden="true">
            <Icon name={TONE_ICON[item.tone]} size={15} strokeWidth={2.2} />
          </span>
          <span>
            <span className={styles.title}>{item.title}</span>
            {item.description ? (
              <span className={styles.description}>{item.description}</span>
            ) : null}
          </span>
        </div>
      ))}
    </div>
  );
}
