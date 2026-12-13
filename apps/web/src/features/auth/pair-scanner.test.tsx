// @vitest-environment jsdom
/**
 * 应用内扫码 hook 的权限/生命周期测试。
 *
 * 覆盖：未点击前不申请相机；权限拒绝/无相机时的可读降级；卸载与页面隐藏释放轨道。
 * 相机与解码器通过注入点替换，不访问真实摄像头、不跑浏览器 e2e。
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";

import type { MediaDevicesLike } from "../media/live-camera";
import { usePairQrScanner } from "./pair-scanner";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const originalVisibility = Object.getOwnPropertyDescriptor(document, "visibilityState");

afterEach(() => {
  cleanup();
  if (originalVisibility) {
    Object.defineProperty(document, "visibilityState", originalVisibility);
  } else {
    Reflect.deleteProperty(document, "visibilityState");
  }
});

/** 只提供 hook 会读取的最小 video 形状；不触发真实播放。 */
function fakeVideo(): HTMLVideoElement {
  return {
    readyState: 0,
    videoWidth: 0,
    videoHeight: 0,
    srcObject: null,
  } as unknown as HTMLVideoElement;
}

/** 带可断言轨道的假媒体流。 */
function fakeStream(): { stream: MediaStream; stop: ReturnType<typeof vi.fn> } {
  const stop = vi.fn();
  const track = { stop };
  return {
    stream: {
      getTracks: () => [track],
      getVideoTracks: () => [track],
    } as unknown as MediaStream,
    stop,
  };
}

/** 不识别任何内容的假解码器。 */
function nullDecoder() {
  return { engine: "zxing" as const, decode: async () => null };
}

/** 渲染 hook 并在 ref 中放入假 video（start 需要已挂载的取景元素）。 */
function renderScanner(
  options: Parameters<typeof usePairQrScanner>[0],
) {
  return renderHook(() => {
    const scanner = usePairQrScanner(options);
    scanner.videoRef.current = fakeVideo();
    return scanner;
  });
}

describe("usePairQrScanner", () => {
  it("未调用 start 前不申请相机权限", () => {
    const openStream = vi.fn(async () => fakeStream().stream);
    const { result } = renderScanner({
      onDetected: vi.fn(),
      mediaDevices: { getUserMedia: vi.fn() } as unknown as MediaDevicesLike,
      openStream,
      createDecoders: async () => [],
    });

    expect(result.current.status).toBe("idle");
    expect(openStream).not.toHaveBeenCalled();
  });

  it("权限被拒时进入 denied，并提示系统相机降级", async () => {
    const openStream = vi.fn(async () => {
      throw { name: "NotAllowedError" };
    });
    const onDetected = vi.fn();
    const { result } = renderScanner({
      onDetected,
      mediaDevices: { getUserMedia: vi.fn() } as unknown as MediaDevicesLike,
      openStream,
      createDecoders: async () => [nullDecoder()],
    });

    await act(async () => {
      await result.current.start();
    });

    expect(result.current.status).toBe("denied");
    expect(result.current.message).toContain("系统相机");
    expect(onDetected).not.toHaveBeenCalled();
  });

  it("浏览器没有 mediaDevices 时标记 unsupported 且不申请权限", async () => {
    const openStream = vi.fn(async () => fakeStream().stream);
    const { result } = renderScanner({
      onDetected: vi.fn(),
      mediaDevices: null,
      openStream,
      createDecoders: async () => [nullDecoder()],
    });

    await act(async () => {
      await result.current.start();
    });

    expect(result.current.status).toBe("unsupported");
    expect(result.current.message).toContain("系统相机");
    expect(openStream).not.toHaveBeenCalled();
  });

  it("组件卸载时释放所有相机轨道", async () => {
    const { stream, stop } = fakeStream();
    const { result, unmount } = renderScanner({
      onDetected: vi.fn(),
      mediaDevices: { getUserMedia: vi.fn() } as unknown as MediaDevicesLike,
      openStream: async () => stream,
      attachStream: async () => undefined,
      createDecoders: async () => [nullDecoder()],
    });

    await act(async () => {
      await result.current.start();
    });
    await waitFor(() => expect(result.current.status).toBe("scanning"));
    expect(stop).not.toHaveBeenCalled();

    unmount();
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it("页面隐藏时释放相机轨道，并允许用户返回后继续", async () => {
    const { stream, stop } = fakeStream();
    const { result } = renderScanner({
      onDetected: vi.fn(),
      mediaDevices: { getUserMedia: vi.fn() } as unknown as MediaDevicesLike,
      openStream: async () => stream,
      attachStream: async () => undefined,
      createDecoders: async () => [nullDecoder()],
    });

    await act(async () => {
      await result.current.start();
    });
    await waitFor(() => expect(result.current.status).toBe("scanning"));

    Object.defineProperty(document, "visibilityState", {
      value: "hidden",
      configurable: true,
    });
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });

    expect(stop).toHaveBeenCalledTimes(1);
    expect(result.current.status).toBe("idle");
    expect(result.current.message).toContain("继续扫码");
  });
});
