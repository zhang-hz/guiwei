// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { useDeviceKind } from "./useDeviceKind";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const PREVIEW_KEY = "guiwei.preview-device";

/** 重置地址与设备记忆；测试之间不能共享 URL 参数或 sessionStorage。 */
function resetEnvironment(search = ""): void {
  window.history.replaceState(null, "", `/${search}`);
  window.sessionStorage.clear();
}

afterEach(() => {
  resetEnvironment();
});

describe("应用级设备档状态", () => {
  it("启动时 ?device= 优先级最高，并写入会话记忆", () => {
    resetEnvironment("?device=ipad-landscape");
    const { result } = renderHook(() => useDeviceKind());
    expect(result.current.kind).toBe("ipad-landscape");
    expect(window.sessionStorage.getItem(PREVIEW_KEY)).toBe("ipad-landscape");
  });

  it("无参数时恢复本会话记忆的设备档", () => {
    resetEnvironment();
    window.sessionStorage.setItem(PREVIEW_KEY, "desktop");
    const { result } = renderHook(() => useDeviceKind());
    expect(result.current.kind).toBe("desktop");
  });

  it("预览切换固定设备档并写入 URL，刷新后保持", () => {
    resetEnvironment();
    const { result } = renderHook(() => useDeviceKind());

    act(() => result.current.setPreviewDevice("desktop"));

    expect(result.current.kind).toBe("desktop");
    expect(new URLSearchParams(window.location.search).get("device")).toBe("desktop");
    expect(window.sessionStorage.getItem(PREVIEW_KEY)).toBe("desktop");
  });

  it("端入口只固定设备档、不改写 URL（入口路径随后被替换）", () => {
    resetEnvironment();
    const { result } = renderHook(() => useDeviceKind());

    act(() => result.current.applyEntryDevice("ipad-portrait"));

    expect(result.current.kind).toBe("ipad-portrait");
    expect(window.location.search).toBe("");
    expect(window.sessionStorage.getItem(PREVIEW_KEY)).toBe("ipad-portrait");
  });

  it("跨壳层返回时从会话记忆恢复；URL 显式参数仍然优先", () => {
    resetEnvironment("?device=iphone");
    const { result } = renderHook(() => useDeviceKind());
    expect(result.current.kind).toBe("iphone");

    window.sessionStorage.setItem(PREVIEW_KEY, "desktop");
    act(() => result.current.syncStoredPreview());
    // URL 显式指定设备档：会话记忆不得覆盖。
    expect(result.current.kind).toBe("iphone");

    window.history.replaceState(null, "", "/");
    act(() => result.current.syncStoredPreview());
    expect(result.current.kind).toBe("desktop");
  });

  it("设备档在卸载后仍保留在会话记忆中（壳层切换不丢档）", () => {
    resetEnvironment();
    const first = renderHook(() => useDeviceKind());
    act(() => first.result.current.setPreviewDevice("ipad-portrait"));
    first.unmount();

    const second = renderHook(() => useDeviceKind());
    expect(second.result.current.kind).toBe("ipad-portrait");
  });
});
