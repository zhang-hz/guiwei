#!/usr/bin/env node
/**
 * UI 框架硬门禁 · CSS 归属与属性数据（层顺序、路径分类、页面属性白名单）。
 *
 * 职责：声明唯一层顺序与层声明文本、按文件路径判定允许的级联层、以及页面层的
 * 布局属性白名单/视觉间距黑名单与安全区、猜值回退正则。
 *
 * 边界：不读取文件、不解析 CSS、不产生违规；只提供纯数据与纯判定的唯一来源。
 * 供 `css-gate.mjs` 与构建期层顺序校验消费；不依赖 Node I/O 或 apps/web 源码。
 *
 * 依赖方向：只依赖 Node 内置模块（当前无需导入）；禁止依赖 `css-gate.mjs` 或 CI 层。
 *
 * 关键不变量：
 * - 层顺序是唯一权威，`styles/layers.css` 与 `vite.config.ts` 必须逐字一致；
 * - 页面层只允许布局白名单属性，视觉/间距/层级/安全区属性一律禁止；
 * - 文件路径到允许层集合的映射不允许页面文件声明 components 层逃逸。
 */

/** 唯一权威层顺序；后声明的层优先级更高，因此 pages 必须在 components 之前。 */
export const LAYER_ORDER = Object.freeze([
  "reset",
  "tokens",
  "base",
  "layout",
  "pages",
  "components",
  "responsive",
  "utilities",
]);

/** `styles/layers.css` 必须包含的唯一顺序声明（归一空白后比较）。 */
export const LAYER_DECLARATION = `@layer ${LAYER_ORDER.join(", ")};`;

/** 入口聚合文件：只允许 `@import` 与层声明，不允许规则。 */
const ENTRY_FILES = new Set([
  "styles/components.css",
  "styles/screens.css",
  "styles/layers.css",
]);

/** 生成的 `@font-face` 文件：不参与级联，允许未分层。 */
const GENERATED_FILES = new Set(["styles/fonts.css"]);

/** token 层文件。 */
const TOKEN_FILES = new Set([
  "styles/tokens.css",
  "styles/tokens/primitives.css",
  "styles/tokens/semantic.css",
  "styles/tokens/themes.css",
  "styles/tokens/components.css",
  "admin/app/tokens.css",
]);

/** 客户端框架文件（允许的层集合较宽；仍禁止进入 pages）。 */
const CLIENT_FRAMEWORK_FILES = new Set([
  "styles/base.css",
  "styles/glass.css",
  "styles/controls.css",
  "styles/fields.css",
  "styles/feedback.css",
  "styles/navigation.css",
  "styles/overlays.css",
  "styles/primitives.css",
  "styles/shell.css",
  "styles/layout-invariants.css",
  "styles/layout-primitives.css",
  "styles/content-blocks.css",
  "styles/page-head.css",
  "styles/shell-fab.css",
  "styles/pull-refresh.css",
  "styles/perf-hud.css",
  "styles/desktop.css",
  "styles/desktop-table.css",
  "styles/reduced-motion.css",
  "app/styles/app-shell.css",
  "app/states/states.css",
  "app/pwa/update-prompt.css",
]);

/** 宽度适配层（L2）：只能落在 responsive 或 layout。 */
const WIDE_FILES = new Set([
  "styles/layout-wide.css",
  "styles/responsive.css",
  "styles/tablet-navigation.css",
  "styles/wide-shell.css",
  "styles/wide-sidebar.css",
  "styles/wide-device-preview.css",
]);

/** 管理台壳层文件。 */
const ADMIN_SHELL_FILES = new Set([
  "admin/styles/base.css",
  "admin/styles/shell.css",
  "admin/styles/sidebar.css",
  "admin/styles/primitives.css",
]);

/**
 * 页面层属性白名单：只有布局、包含、滚动容器、交互命中结构类属性。
 * 视觉（字体/颜色/背景/边框/圆角/阴影/滤镜/材质）、间距（padding/margin/gap）、
 * 排版行距/字距、层叠 z-index 与安全区 env 都不在名单内。
 */
export const PAGE_LAYOUT_PROPERTIES = new Set([
  "display",
  "position",
  "top",
  "right",
  "bottom",
  "left",
  "inset",
  "inset-block",
  "inset-block-start",
  "inset-block-end",
  "inset-inline",
  "inset-inline-start",
  "inset-inline-end",
  "width",
  "height",
  "min-width",
  "min-height",
  "max-width",
  "max-height",
  "block-size",
  "inline-size",
  "min-block-size",
  "min-inline-size",
  "max-block-size",
  "max-inline-size",
  "grid",
  "grid-area",
  "grid-template",
  "grid-template-areas",
  "grid-template-columns",
  "grid-template-rows",
  "grid-auto-columns",
  "grid-auto-rows",
  "grid-auto-flow",
  "grid-column",
  "grid-column-start",
  "grid-column-end",
  "grid-row",
  "grid-row-start",
  "grid-row-end",
  "flex",
  "flex-direction",
  "flex-wrap",
  "flex-flow",
  "flex-grow",
  "flex-shrink",
  "flex-basis",
  "order",
  "align-items",
  "align-content",
  "align-self",
  "justify-items",
  "justify-content",
  "justify-self",
  "place-items",
  "place-content",
  "place-self",
  "text-align",
  "overflow",
  "overflow-x",
  "overflow-y",
  "overflow-block",
  "overflow-inline",
  "overscroll-behavior",
  "overscroll-behavior-x",
  "overscroll-behavior-y",
  "scroll-behavior",
  "scroll-margin",
  "scroll-margin-top",
  "scroll-margin-right",
  "scroll-margin-bottom",
  "scroll-margin-left",
  "scroll-padding",
  "scroll-padding-top",
  "scroll-padding-right",
  "scroll-padding-bottom",
  "scroll-padding-left",
  "scroll-snap-type",
  "scroll-snap-align",
  "scroll-snap-stop",
  "scrollbar-gutter",
  "aspect-ratio",
  "object-fit",
  "object-position",
  "vertical-align",
  "float",
  "clear",
  "columns",
  "column-count",
  "column-width",
  "column-fill",
  "contain",
  "contain-intrinsic-size",
  "content-visibility",
  "container",
  "container-type",
  "container-name",
  "isolation",
  "pointer-events",
  "touch-action",
  "user-select",
  "cursor",
  "resize",
  "visibility",
  "direction",
  "unicode-bidi",
  "writing-mode",
  "table-layout",
  "border-collapse",
  "border-spacing",
  "list-style",
  "list-style-type",
  "list-style-position",
  "empty-cells",
  "caption-side",
  "-webkit-touch-callout",
  "-webkit-overflow-scrolling",
]);

/**
 * 页面层禁止属性：显式列表 + 前缀。用于给出比白名单更精确的违规分类，
 * 让报告能直接指出「哪条视觉/间距属性越权」。
 */
const PAGE_FORBIDDEN_EXACT = new Set([
  "color",
  "background",
  "box-shadow",
  "border-radius",
  "gap",
  "row-gap",
  "column-gap",
  "line-height",
  "letter-spacing",
  "z-index",
  "opacity",
  "filter",
  "backdrop-filter",
  "-webkit-backdrop-filter",
  "text-shadow",
  "outline",
  "outline-offset",
  "outline-color",
  "outline-style",
  "outline-width",
  "text-decoration",
  "text-decoration-color",
  "text-decoration-line",
  "text-decoration-style",
  "text-transform",
  "text-overflow",
  "-webkit-line-clamp",
  "box-shadow",
  "accent-color",
  "caret-color",
  "fill",
  "stroke",
  "mix-blend-mode",
  "scrollbar-width",
  "scrollbar-color",
  "font",
  "font-size",
  "font-family",
  "font-weight",
  "font-style",
  "font-variant",
  "font-variant-numeric",
  "font-feature-settings",
  "background-color",
  "background-image",
  "background-size",
  "background-position",
  "background-repeat",
  "background-clip",
  "border",
  "border-bottom",
  "border-top",
  "border-left",
  "border-right",
  "border-color",
  "border-style",
  "border-width",
  "border-image",
]);

/** 页面层禁止属性前缀（覆盖简写族与逻辑属性）。 */
const PAGE_FORBIDDEN_PREFIXES = Object.freeze([
  "font-",
  "background-",
  "padding",
  "margin",
  "border-",
  "border-radius",
  "mask",
  "text-shadow",
]);

/** `env(safe-area-inset-*)` 只允许框架层消费。 */
export const SAFE_AREA_RE = /env\(\s*safe-area/u;

/** 猜值回退：`var(--token, 字面色/px)` 不允许出现在页面层。 */
export const VAR_FALLBACK_RE =
  /var\(\s*--[\w-]+\s*,\s*(?:#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(|\d+(?:\.\d+)?(?:px|rem|em|pt)\b)/u;

/**
 * 文件分层归属判定。
 *
 * @param {string} rel 相对 `apps/web/src` 的 POSIX 路径。
 * @returns {{kind: string, allowedLayers: ReadonlySet<string>|null, headerRequired: boolean}}
 *   `kind` 用于报告分类；`allowedLayers` 为 null 表示不做层归属约束（生成文件/入口）；
 *   `headerRequired` 表示文件头必须声明「层：」归属。
 */
export function classifyCssFile(rel) {
  const all = new Set(LAYER_ORDER);
  if (GENERATED_FILES.has(rel)) {
    return { kind: "generated", allowedLayers: null, headerRequired: false };
  }
  if (ENTRY_FILES.has(rel)) {
    return { kind: "entry", allowedLayers: null, headerRequired: false };
  }
  if (TOKEN_FILES.has(rel)) {
    return { kind: "tokens", allowedLayers: new Set(["tokens"]), headerRequired: true };
  }
  if (CLIENT_FRAMEWORK_FILES.has(rel) || ADMIN_SHELL_FILES.has(rel)) {
    return { kind: "framework", allowedLayers: all, headerRequired: true };
  }
  if (WIDE_FILES.has(rel)) {
    return {
      kind: "wide",
      allowedLayers: new Set(["responsive", "layout", "tokens", "components"]),
      headerRequired: true,
    };
  }
  if (rel.startsWith("components/")) {
    return { kind: "component", allowedLayers: new Set(["components"]), headerRequired: true };
  }
  if (rel.startsWith("features/") && rel.endsWith(".module.css")) {
    // feature 内的组件私有 Module 允许归 components；页面级样式仍必须归 pages。
    return {
      kind: "feature-module",
      allowedLayers: new Set(["components", "pages"]),
      headerRequired: true,
    };
  }
  if (
    rel.startsWith("features/") ||
    rel.startsWith("admin/styles/views/") ||
    rel.startsWith("admin/views/") ||
    (rel.startsWith("styles/") && !rel.startsWith("styles/tokens"))
  ) {
    return { kind: "page", allowedLayers: new Set(["pages"]), headerRequired: true };
  }
  return { kind: "page", allowedLayers: new Set(["pages"]), headerRequired: true };
}

/**
 * 判断文件是否为页面层（受页面属性白名单约束）。
 *
 * @param {string} rel 相对路径。
 * @returns {boolean} 页面层返回 true。
 */
export function isPageLayerFile(rel) {
  return classifyCssFile(rel).kind === "page";
}

/**
 * 判断属性是否属于页面层禁止的视觉/间距属性。
 *
 * @param {string} property 小写属性名。
 * @returns {boolean} 禁止返回 true。
 */
export function isForbiddenPageProperty(property) {
  if (PAGE_LAYOUT_PROPERTIES.has(property)) return false;
  if (PAGE_FORBIDDEN_EXACT.has(property)) return true;
  return PAGE_FORBIDDEN_PREFIXES.some((prefix) => property.startsWith(prefix));
}

