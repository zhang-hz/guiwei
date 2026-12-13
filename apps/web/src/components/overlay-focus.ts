/**
 * 浮层焦点管理。
 *
 * 目标（`docs/architecture/requirements-analysis.md` NFR：键盘可达）：
 * - 打开 Sheet 后键盘焦点进入浮层，Tab/Shift+Tab 在浮层内循环，不落到背景页面；
 * - 关闭后焦点回到打开它的控件，键盘用户不会「丢失位置」。
 *
 * 只使用 DOM 标准能力，不依赖具体浮层组件，便于在 jsdom 中直接验证焦点顺序。
 */

/** 可聚焦元素选择器：排除禁用控件与显式 tabindex=-1。 */
const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]:not([tabindex='-1'])",
].join(",");

/** 浮层内按 DOM 顺序可聚焦的元素；隐藏层（aria-hidden）与禁用项不参与循环。 */
export function focusableWithin(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (element) =>
      !element.hasAttribute("disabled") &&
      element.getAttribute("aria-hidden") !== "true" &&
      !element.closest("[aria-hidden='true']"),
  );
}

/**
 * 计算 Tab 键的下一个焦点目标。
 *
 * 返回 `null` 表示无需拦截（浏览器默认顺序仍在浮层内）。
 * 当焦点在首/尾或已跑到浮层外时，返回需要聚焦的对端元素，实现焦点陷阱闭环。
 */
export function nextFocusTarget(
  container: HTMLElement,
  active: Element | null,
  shiftKey: boolean,
): HTMLElement | null {
  const nodes = focusableWithin(container);
  if (nodes.length === 0) return container;
  const first = nodes[0];
  const last = nodes[nodes.length - 1];
  const inside = active instanceof Node && container.contains(active);

  if (shiftKey) {
    if (!inside || active === first) return last;
    return null;
  }
  if (!inside || active === last) return first;
  return null;
}
