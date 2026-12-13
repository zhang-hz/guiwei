/**
 * 顶部系统取色元素（零像素）。
 *
 * 职责：在已安装为主屏 Web App（standalone）时，向 WebKit 提供页面顶边中央的
 * fixed 取色候选，让系统把顶部状态栏区域绘制成当前表面色，并收起顶部的系统模糊。
 *
 * 为什么是空元素 + `background-clip: text`：WebKit 的顶部边缘取色只读候选元素的
 * computed `background-color`，不读绘制像素；背景被裁剪到文本区域后，空元素没有
 * 任何可绘制字形，因此「有声明颜色但一个像素都不画」，不会引入可见色块、顶帽、
 * 遮罩或命中区。取消 `display` 之后系统会保留上一次 edge，所以非 standalone 时
 * 必须整个不渲染，而不是用 `display: none` / `opacity` 藏起来。
 *
 * 边界（不负责什么）：
 * - 不承担布局、不进入网格/滚动、不接收指针事件；
 * - 不解析颜色：颜色唯一来源是根节点 `--surface-underpage`（随 `data-surface` 与
 *   `data-mood` 变化），元素本身不带内联色，主题/表面切换不需要重新渲染；
 * - 不是公开 API：WebKit 未承诺该行为，只作为渐进增强。未生效时回退为
 *   「根背景色 + 页面顶部同色」的次优方案（系统条带仍取页面外底色）。
 *
 * 依赖方向：`app/shell` → `platform/useInstalledDisplay`；不得依赖页面或业务状态。
 *
 * 不变量：
 * - 非 standalone（Safari 标签页、开发预览）不渲染任何 DOM；
 * - 元素始终为空：加入文本或子节点会让 `background-clip: text` 真的画出字形；
 * - 只由 CSS 类取色，React 侧不写 `style`，避免第二处颜色来源。
 */
import type { ReactNode } from "react";

import { useInstalled } from "../../platform/useInstalledDisplay";

/**
 * 渲染唯一零像素顶部取色元素。
 *
 * @returns standalone 时为空的 `div.app-top-edge`；其余情况为 null。
 */
export function TopEdgeColorSource(): ReactNode {
  const installed = useInstalled();
  if (!installed) return null;
  return <div className="app-top-edge" aria-hidden="true" />;
}
