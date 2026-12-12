/**
 * 模态浮层的共享行为底座（Focus / Esc / 滚动锁 / 焦点归还 / 层级栈）。
 *
 * 职责：把「打开一个模态浮层时必须成立的交互不变量」收敛为一个 hook，
 * 供共享 `Sheet`、桌面 `Dialog`、以及保留自有视觉的领域浮层（模型 Run Sheet 等）复用：
 * - 打开时把焦点移入浮层，Tab/Shift+Tab 在浮层内循环（焦点陷阱）；
 * - Esc 只由最上层浮层响应，关闭回调由调用方持有；
 * - 打开期间锁定页面滚动根，关闭后恢复原滚动位置与样式；
 * - 关闭后焦点归还给打开它的控件（若仍存在）；
 * - 可向壳层登记「Sheet 打开」，让壳层隐藏 chrome/暂停 HUD；
 * - 桌面壳层浮层可登记到 overlay-stack，停用底层表格快捷键；
 * - 暴露模态数量订阅，全局 Toast 在任一模态打开时不渲染（规格 §6.1）。
 *
 * 边界：
 * - 不渲染任何 UI、不定义视觉与动效（视觉仍在各自组件 Module 中）；
 * - 不管理 open 状态（受控由调用方负责），不做业务关闭决策；
 * - 不替代 `aria-modal`/`role=dialog`，调用方必须自己写语义属性；
 * - 只在浏览器环境生效；SSR/无 window 时退化为空实现。
 *
 * 依赖方向：components/overlay → components/overlay-focus 与 layout/shell-chrome、
 * desktop/overlay-stack；不导入页面、feature 或数据层。
 *
 * 关键不变量：
 * - 同一时刻只有栈顶浮层消费 Esc/Tab，嵌套浮层不会被一次按键全部关闭；
 * - 滚动锁按计数生效：嵌套浮层内层关闭不会提前解锁背景滚动；
 * - 清理路径幂等：注册与释放重复调用不改变计数。
 */
import { useEffect, useRef, type RefObject } from "react";

import { useIsomorphicLayoutEffect, useShellChrome } from "../layout/shell-chrome";
import { focusableWithin, nextFocusTarget } from "../overlay-focus";
import { useDesktopOverlay } from "../desktop/overlay-stack";

/** 模态浮层栈的条目 id；按打开顺序递增，栈顶 = 最后打开。 */
const layerStack: number[] = [];
let nextLayerId = 1;

/** 滚动锁计数与保存的样式快照。 */
let scrollLockCount = 0;
let savedScroll: Array<{ element: HTMLElement; overflow: string; overscroll: string }> = [];

/** 找出当前文档里所有可滚动根（脚手架滚动视口 + documentElement/body）。 */
function scrollRoots(): HTMLElement[] {
  if (typeof document === "undefined") return [];
  const roots = new Set<HTMLElement>();
  for (const element of document.querySelectorAll<HTMLElement>("[data-scroll-root]")) {
    roots.add(element);
  }
  const scrolling = document.scrollingElement;
  if (scrolling instanceof HTMLElement) roots.add(scrolling);
  if (document.body) roots.add(document.body);
  return [...roots];
}

/** 递增滚动锁；首个锁定时冻结所有滚动根，返回幂等释放函数。 */
function lockPageScroll(): () => void {
  scrollLockCount += 1;
  if (scrollLockCount === 1) {
    savedScroll = scrollRoots().map((element) => ({
      element,
      overflow: element.style.overflow,
      overscroll: element.style.overscrollBehavior,
    }));
    for (const entry of savedScroll) {
      entry.element.style.overflow = "hidden";
      entry.element.style.overscrollBehavior = "none";
    }
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    scrollLockCount = Math.max(0, scrollLockCount - 1);
    if (scrollLockCount > 0) return;
    for (const entry of savedScroll) {
      entry.element.style.overflow = entry.overflow;
      entry.element.style.overscrollBehavior = entry.overscroll;
    }
    savedScroll = [];
  };
}

/** 当前打开的模态浮层数量（测试与诊断用）。 */
export function getModalOverlayCount(): number {
  return layerStack.length;
}

/** 模态浮层数量订阅者（全局 Toast 据此避让；不依赖 React 树）。 */
const modalCountListeners = new Set<() => void>();

function notifyModalCount(): void {
  for (const listener of [...modalCountListeners]) listener();
}

/**
 * 订阅模态浮层数量变化。
 *
 * 用途：全局提示宿主在任一 Sheet/Dialog 打开期间不渲染提示，
 * 让写失败的持久反馈走浮层内行内 Banner（§6.1）；数量变化时同步通知。
 *
 * @param listener 数量变化回调。
 * @returns 取消订阅函数；重复调用幂等。
 */
export function subscribeModalOverlayCount(listener: () => void): () => void {
  modalCountListeners.add(listener);
  return () => {
    modalCountListeners.delete(listener);
  };
}

export interface ModalOverlayOptions {
  /** 是否打开；false 时不注册任何监听。 */
  open: boolean;
  /** 关闭回调（Esc 与遮罩点击由调用方触发；这里只负责 Esc）。 */
  onClose: () => void;
  /** 浮层容器引用；焦点陷阱与初始聚焦都限定在它内部。 */
  containerRef: RefObject<HTMLElement | null>;
  /** 是否把打开状态登记给壳层（隐藏底部 chrome / 暂停 HUD）；默认 true。 */
  chrome?: boolean;
  /** 是否锁定页面滚动；默认 true。 */
  lockScroll?: boolean;
  /** 是否登记到桌面 overlay-stack（停用底层表格快捷键）；默认 false。 */
  desktopOverlay?: boolean;
  /**
   * Esc 是否在捕获阶段消费并阻止继续传播；桌面对话框默认需要，避免壳层全局快捷键同时触发。
   */
  captureEscape?: boolean;
  /**
   * 初始焦点选择器；缺省聚焦浮层内第一个可聚焦元素（无则聚焦容器）。
   * 确认层应把默认焦点放在「取消」上，传 `[data-autofocus]`（容器内约定属性）。
   */
  initialFocus?: string;
  /** 打开时上报给截图/性能事件的标题（可选，仅用于诊断事件）。 */
  title?: string;
}

/**
 * 注册一个模态浮层的全部共享行为。
 *
 * 调用前提：`containerRef` 指向已渲染的浮层容器；组件必须在 open=false 时仍渲染容器
 * 或让 hook 在下一帧再聚焦（本 hook 用 requestAnimationFrame 等待 DOM 就绪）。
 *
 * @param options 见 {@link ModalOverlayOptions}。
 */
export function useModalOverlay(options: ModalOverlayOptions): void {
  const {
    open,
    onClose,
    containerRef,
    chrome = true,
    lockScroll = true,
    desktopOverlay = false,
    captureEscape = false,
    initialFocus,
    title,
  } = options;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const shellChrome = useShellChrome();
  const layerIdRef = useRef(0);
  const restoreFocusRef = useRef<HTMLElement | null>(null);

  // 桌面壳层：打开期间停用底层行导航/字母快捷键。
  useDesktopOverlay(open && desktopOverlay);

  // 壳层登记：浮层打开时隐藏 TabBar/FAB、暂停背景 HUD。
  useIsomorphicLayoutEffect(() => {
    if (!open || !chrome) return;
    return shellChrome.claimSheetOpen();
  }, [open, chrome, shellChrome]);

  // 打开：入栈、记录来源焦点、按 initialFocus 聚焦、启动滚动锁。
  useEffect(() => {
    if (!open) return;
    if (typeof window === "undefined" || typeof document === "undefined") return;
    const id = nextLayerId++;
    layerIdRef.current = id;
    layerStack.push(id);
    notifyModalCount();

    const active = document.activeElement;
    restoreFocusRef.current = active instanceof HTMLElement ? active : null;
    const unlockScroll = lockScroll ? lockPageScroll() : () => undefined;

    window.dispatchEvent(
      new CustomEvent("guiwei:perf-action", {
        detail: { action: "sheet-open", title: title ?? "", subtitle: "" },
      }),
    );

    // 打开 effect 在浮层 DOM 挂载后运行，容器 ref 已就绪：同步聚焦比等下一帧更稳，
    // 避免低帧率设备上焦点晚到一帧、键盘用户看到焦点仍在背景。
    const container = containerRef.current;
    if (container) {
      const preferred = initialFocus ? container.querySelector<HTMLElement>(initialFocus) : null;
      const target = preferred ?? focusableWithin(container)[0] ?? container;
      target.focus({ preventScroll: true });
    }

    return () => {
      unlockScroll();
      const index = layerStack.lastIndexOf(id);
      if (index >= 0) layerStack.splice(index, 1);
      notifyModalCount();
      const previous = restoreFocusRef.current;
      restoreFocusRef.current = null;
      if (previous?.isConnected) previous.focus({ preventScroll: true });
    };
  }, [open, containerRef, lockScroll, initialFocus, title]);

  // 键盘：栈顶浮层负责 Esc 与 Tab 循环。
  useEffect(() => {
    if (!open) return;
    if (typeof window === "undefined") return;
    const listeningCapture = captureEscape;
    const onKeyDown = (event: KeyboardEvent) => {
      if (layerStack[layerStack.length - 1] !== layerIdRef.current) return;
      if (event.key === "Escape") {
        if (listeningCapture) {
          event.preventDefault();
          event.stopImmediatePropagation();
        } else {
          event.stopPropagation();
        }
        onCloseRef.current();
        return;
      }
      if (event.key !== "Tab") return;
      const container = containerRef.current;
      if (!container) return;
      const target = nextFocusTarget(container, document.activeElement, event.shiftKey);
      if (target) {
        event.preventDefault();
        target.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown, listeningCapture);
    return () => window.removeEventListener("keydown", onKeyDown, listeningCapture);
  }, [open, containerRef, captureEscape]);
}
