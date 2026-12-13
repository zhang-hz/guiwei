/**
 * 桌面浮层栈：记录当前打开的模态类浮层（对话框、命令面板、帮助、Inspector 抽屉）。
 *
 * 用途：壳层键盘分发据此在浮层打开时停用行导航/字母快捷键（J/K/Space/Enter/G/E），
 * 避免底层表格在对话框打开时仍被键盘操作。
 *
 * 边界：
 * - 只做计数与订阅，不负责 Esc/Tab（对话框自行在捕获阶段处理 Esc，焦点陷阱各自实现）；
 * - 模块级计数：同一时刻桌面工作台只有一个（管理台），无需 Provider 嵌套；
 * - 注册/注销幂等，Unmount 时自动释放，避免异常路径把热键永久锁死。
 */
import { useEffect } from "react";

let openCount = 0;
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of [...listeners]) listener();
}

/**
 * 注册一个打开的浮层，返回幂等释放函数。
 *
 * 幂等：同一释放函数重复调用不会重复减计数（避免组件清理与手动关闭双触发）。
 */
export function pushDesktopOverlay(): () => void {
  openCount += 1;
  notify();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    openCount = Math.max(0, openCount - 1);
    notify();
  };
}

/** 当前是否有模态类浮层打开。 */
export function hasOpenDesktopOverlay(): boolean {
  return openCount > 0;
}

/** 订阅浮层栈变化（调试/测试/需要随浮层重渲染的壳层用）。 */
export function subscribeDesktopOverlay(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** 当前计数（测试与诊断用）。 */
export function getDesktopOverlayCount(): number {
  return openCount;
}

/**
 * React 侧注册：`active` 为 true 时入栈，false/卸载时出栈。
 *
 * 用 effect 而不是 render 阶段注册：保证并发渲染/中断时计数不会泄漏。
 */
export function useDesktopOverlay(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    return pushDesktopOverlay();
  }, [active]);
}
