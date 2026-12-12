/**
 * 页面模板的公共状态契约。
 *
 * 七态名称与 app/states/page-state-copy 的 PageStateKind 一致；模板只负责
 * 「状态位渲染什么」，具体文案与错误映射仍由页面传入的 PageState 承担。
 */
export type PatternState =
  | "ready"
  | "loading"
  | "empty"
  | "error"
  | "offline-readonly"
  | "permission-denied"
  | "conflict";
