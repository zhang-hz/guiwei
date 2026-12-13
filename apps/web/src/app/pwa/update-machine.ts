/**
 * PWA 更新提示状态机。
 *
 * 触发链：Service Worker 检测到 waiting 新版本 → `publishAppUpdateReady()` →
 * `UpdatePrompt` 进入 `ready` → 用户点“刷新”进入 `activating` → 新 Worker 接管后
 * `activated`（页面刷新）。状态机是纯函数，便于在没有浏览器/SW 的单元测试中覆盖边界。
 *
 * 约束：用户点“稍后”只收起当前版本，后续新版本仍会重新提示；激活失败保留提示并提供重试。
 */

/** 更新提示阶段。 */
export type AppUpdateStage = "idle" | "ready" | "dismissed" | "activating" | "reloading" | "failed";

/** 更新提示状态。 */
export interface AppUpdateState {
  stage: AppUpdateStage;
  /** 当前待处理版本号；0 表示尚无更新。 */
  version: number;
  /** 激活失败的可读原因。 */
  error: string | null;
}

/** 更新提示事件。 */
export type AppUpdateEvent =
  | { type: "update-ready"; version: number }
  | { type: "dismiss" }
  | { type: "activate" }
  | { type: "activated" }
  | { type: "failed"; message: string }
  | { type: "reset" };

/** 初始状态。 */
export function initialAppUpdateState(): AppUpdateState {
  return { stage: "idle", version: 0, error: null };
}

/**
 * 纯状态迁移。
 *
 * @param state 当前状态。
 * @param event 事件。
 */
export function reduceAppUpdate(state: AppUpdateState, event: AppUpdateEvent): AppUpdateState {
  switch (event.type) {
    case "update-ready":
      // 刷新中不再接受新提示，避免页面卸载前反复出现。
      if (state.stage === "reloading") return state;
      return { stage: "ready", version: event.version, error: null };
    case "dismiss":
      return state.stage === "ready" || state.stage === "failed"
        ? { ...state, stage: "dismissed", error: null }
        : state;
    case "activate":
      return state.stage === "ready" || state.stage === "failed" || state.stage === "dismissed"
        ? { ...state, stage: "activating", error: null }
        : state;
    case "activated":
      return { ...state, stage: "reloading", error: null };
    case "failed":
      return { ...state, stage: "failed", error: event.message };
    case "reset":
      return initialAppUpdateState();
  }
}

/** 提示是否应展示。 */
export function isAppUpdatePromptVisible(state: AppUpdateState): boolean {
  return state.stage === "ready" || state.stage === "failed" || state.stage === "activating";
}
