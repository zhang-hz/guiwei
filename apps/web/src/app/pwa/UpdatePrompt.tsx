/**
 * PWA 版本更新提示。
 *
 * 触发链：Service Worker 注册层检测到 waiting 新版本 → `publishAppUpdateReady()` →
 * 本组件进入 `ready` → 用户点“刷新”向 waiting Worker 发送 `SKIP_WAITING` →
 * `controllerchange` 后刷新页面。用户选择“稍后”只收起当前版本，后续新版本仍会提示。
 *
 * 无障碍：提示使用 `role="status"` 与 `aria-live="polite"`，按钮可键盘聚焦。
 */
import { useEffect, useReducer, useSyncExternalStore } from "react";

import { activateAppUpdate } from "./service-worker";
import {
  getAppUpdateVersion,
  subscribeAppUpdate,
} from "./update-signal";
import {
  initialAppUpdateState,
  isAppUpdatePromptVisible,
  reduceAppUpdate,
} from "./update-machine";
import "./update-prompt.css";

/** 激活超时：Worker 未在合理时间内接管时给出可操作提示，避免永远停在“正在应用”。 */
const ACTIVATION_TIMEOUT_MS = 8_000;

export function UpdatePrompt() {
  const version = useSyncExternalStore(subscribeAppUpdate, getAppUpdateVersion, () => 0);
  const [state, dispatch] = useReducer(reduceAppUpdate, undefined, initialAppUpdateState);

  useEffect(() => {
    if (version > 0) dispatch({ type: "update-ready", version });
  }, [version]);

  useEffect(() => {
    if (state.stage !== "activating") return;
    const timer = window.setTimeout(() => {
      dispatch({ type: "failed", message: "更新没有响应，可以刷新页面或稍后重试。" });
    }, ACTIVATION_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, [state.stage, state.version]);

  if (!isAppUpdatePromptVisible(state)) return null;

  const activate = () => {
    dispatch({ type: "activate" });
    if (activateAppUpdate()) return;
    // 没有可控的 waiting Worker（例如首次安装或浏览器已接管）：直接刷新加载最新版本。
    dispatch({ type: "activated" });
    window.location.reload();
  };

  return (
    <div
      className="update-prompt glass"
      role="status"
      aria-live="polite"
      data-testid="app-update-prompt"
      data-stage={state.stage}
    >
      <span className="update-prompt__text">
        {state.stage === "activating" ? "正在应用更新…" : "有新版本，刷新后生效"}
      </span>
      {state.stage === "failed" && (
        <span className="update-prompt__detail" data-testid="app-update-error">
          {state.error}
        </span>
      )}
      {state.stage === "activating" ? (
        <button className="update-prompt__action" type="button" disabled>
          正在应用…
        </button>
      ) : (
        <button className="update-prompt__action" type="button" onClick={activate}>
          {state.stage === "failed" ? "重试" : "刷新"}
        </button>
      )}
      {state.stage !== "activating" && (
        <button
          className="update-prompt__dismiss"
          type="button"
          aria-label="稍后更新"
          onClick={() => dispatch({ type: "dismiss" })}
        >
          稍后
        </button>
      )}
    </div>
  );
}
