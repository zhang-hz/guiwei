// @vitest-environment jsdom
/**
 * 扫码相机 hook 的失败分支：权限拒绝与浏览器不支持时必须给出可读状态，
 * 由页面保留手动输入；不能进入「正在识别」或伪造识别结果。
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";

import { useCameraScanner } from "./scan-camera";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const originalMediaDevices = Object.getOwnPropertyDescriptor(navigator, "mediaDevices");

afterEach(() => {
  cleanup();
  if (originalMediaDevices) {
    Object.defineProperty(navigator, "mediaDevices", originalMediaDevices);
  } else {
    Reflect.deleteProperty(navigator, "mediaDevices");
  }
});

/** 覆盖 navigator.mediaDevices（jsdom 默认没有 getUserMedia）。 */
function setMediaDevices(value: unknown): void {
  Object.defineProperty(navigator, "mediaDevices", { value, configurable: true });
}

describe("扫码相机 hook 降级", () => {
  it("权限被拒时进入 denied 并提示手动输入，不回调识别", async () => {
    const getUserMedia = vi.fn(async () => {
      throw { name: "NotAllowedError" };
    });
    setMediaDevices({ getUserMedia });
    const onDetected = vi.fn();
    const { result } = renderHook(() => useCameraScanner(true, onDetected));

    await waitFor(() => expect(result.current.camera.status).toBe("denied"));
    expect(result.current.camera.message).toContain("手动输入");
    expect(result.current.decoderStatus).toBe("unavailable");
    expect(result.current.info).toBeNull();
    expect(result.current.torch.supported).toBe(false);
    expect(onDetected).not.toHaveBeenCalled();
  });

  it("浏览器没有 mediaDevices 时标记 unsupported，并保留 retry", async () => {
    Reflect.deleteProperty(navigator, "mediaDevices");
    const { result } = renderHook(() => useCameraScanner(true, vi.fn()));

    await waitFor(() => expect(result.current.camera.status).toBe("unsupported"));
    expect(result.current.camera.message).toContain("手动输入");
    expect(result.current.decoderStatus).toBe("unavailable");
    await act(async () => {
      await result.current.retry();
    });
  });

  it("未启用时不请求相机权限", async () => {
    const getUserMedia = vi.fn(async () => {
      throw new Error("should not be called");
    });
    setMediaDevices({ getUserMedia });
    const { result } = renderHook(() => useCameraScanner(false, vi.fn()));
    expect(result.current.camera.status).toBe("idle");
    expect(getUserMedia).not.toHaveBeenCalled();
  });
});
