import { describe, expect, it } from "vitest";

import {
  initialAppUpdateState,
  isAppUpdatePromptVisible,
  reduceAppUpdate,
  type AppUpdateState,
} from "./update-machine";

describe("PWA 更新提示状态机", () => {
  it("初始不显示；收到新版本后显示", () => {
    const initial = initialAppUpdateState();
    expect(isAppUpdatePromptVisible(initial)).toBe(false);

    const ready = reduceAppUpdate(initial, { type: "update-ready", version: 2 });
    expect(ready).toEqual({ stage: "ready", version: 2, error: null });
    expect(isAppUpdatePromptVisible(ready)).toBe(true);
  });

  it("稍后只收起当前版本，新版本再次提示", () => {
    const ready = reduceAppUpdate(initialAppUpdateState(), { type: "update-ready", version: 2 });
    const dismissed = reduceAppUpdate(ready, { type: "dismiss" });
    expect(dismissed.stage).toBe("dismissed");
    expect(isAppUpdatePromptVisible(dismissed)).toBe(false);

    const next = reduceAppUpdate(dismissed, { type: "update-ready", version: 3 });
    expect(next.stage).toBe("ready");
    expect(isAppUpdatePromptVisible(next)).toBe(true);
  });

  it("确认更新进入 activating，接管后 reloading 且不再接受新提示", () => {
    const ready = reduceAppUpdate(initialAppUpdateState(), { type: "update-ready", version: 1 });
    const activating = reduceAppUpdate(ready, { type: "activate" });
    expect(activating.stage).toBe("activating");
    expect(isAppUpdatePromptVisible(activating)).toBe(true);

    const reloading = reduceAppUpdate(activating, { type: "activated" });
    expect(reloading.stage).toBe("reloading");
    expect(isAppUpdatePromptVisible(reloading)).toBe(false);
    expect(reduceAppUpdate(reloading, { type: "update-ready", version: 9 })).toBe(reloading);
  });

  it("激活失败保留提示与原因，可重试", () => {
    const ready = reduceAppUpdate(initialAppUpdateState(), { type: "update-ready", version: 1 });
    const failed = reduceAppUpdate(ready, { type: "failed", message: "没有响应" });
    expect(failed.stage).toBe("failed");
    expect(failed.error).toBe("没有响应");
    expect(isAppUpdatePromptVisible(failed)).toBe(true);

    const retry = reduceAppUpdate(failed, { type: "activate" });
    expect(retry.stage).toBe("activating");
    expect(retry.error).toBeNull();
  });

  it("未就绪时忽略 dismiss/activate；reset 回到初始态", () => {
    const initial: AppUpdateState = initialAppUpdateState();
    expect(reduceAppUpdate(initial, { type: "dismiss" })).toBe(initial);
    expect(reduceAppUpdate(initial, { type: "activate" })).toBe(initial);
    expect(reduceAppUpdate({ stage: "failed", version: 1, error: "x" }, { type: "reset" })).toEqual(
      initialAppUpdateState(),
    );
  });
});
