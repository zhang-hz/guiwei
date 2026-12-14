// @vitest-environment jsdom
/**
 * ClayScene 错误/首帧契约测试：mount/Canvas 异常必须可见、首帧超时兜底、
 * 交互式使用 frameloop=always 且 Canvas 撑满容器。
 *
 * R3F 在 jsdom 无 WebGL，测试用最小 Canvas/R3F hook 替身验证组件侧状态机与尺寸契约；
 * 真实几何/材质仍由 `clay-scene-mount.test.ts` 与隔离浏览器截图证明。
 */
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

import type { ClayIR } from "./types";
import { ClayScene } from "./ClayScene";

const harness = vi.hoisted(() => ({
  canvasProps: null as Record<string, unknown> | null,
  frameCallback: null as ((state: unknown, delta: number) => void) | null,
  throwInCanvas: false,
  mount: vi.fn(),
  apply: vi.fn(),
  background: vi.fn(() => "#ffffff"),
  fake: {
    invalidate: vi.fn(),
    scene: {},
    // R3F 相机/尺寸契约：useThree(state => state.size) 用于按容器比例重算投影。
    size: { width: 400, height: 300 },
    camera: {
      position: { set: vi.fn() },
      lookAt: vi.fn(),
      updateMatrixWorld: vi.fn(),
      updateProjectionMatrix: vi.fn(),
      near: 0.1,
      far: 100,
    },
    gl: null as unknown as Record<string, unknown>,
  },
}));

vi.mock("@react-three/fiber", async () => {
  const React = await import("react");
  return {
    Canvas: (props: Record<string, unknown>) => {
      if (harness.throwInCanvas) throw new Error("WebGL context creation failed");
      harness.canvasProps = props;
      return React.createElement("div", { "data-testid": "mock-canvas" }, props.children as never);
    },
    useThree: (selector: (state: unknown) => unknown) => selector(harness.fake),
    useFrame: (callback: (state: unknown, delta: number) => void) => {
      harness.frameCallback = callback;
    },
  };
});

vi.mock("@react-three/drei", async () => {
  const React = await import("react");
  return { OrbitControls: React.forwardRef(() => null) };
});

vi.mock("./clay-scene-mount", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./clay-scene-mount")>();
  return {
    ...actual,
    mountClayPreview: harness.mount,
    applyClayRendererConfig: harness.apply,
    clayHeroBackgroundCss: harness.background,
  };
});

/** 最小合法 IR 形状（mount 被替身，不做几何解析）。 */
const IR = {
  format: "guiwei.clay.scene",
  version: 2,
  kitVersion: "clay-kit/3",
  units: "cm",
  palette: {},
  root: { kind: "group", children: [] },
} as unknown as ClayIR;

/** 有效 mount 结果替身。 */
function mountedPreview() {
  return {
    object: {},
    camera: {
      type: "orthographic",
      halfHeight: 1,
      target: [0, 0, 0],
      position: [3, 3, 6],
    },
    triangles: 12,
    bbox: null,
    primaryColor: "#c9805c",
    dispose: vi.fn(),
  };
}

beforeEach(() => {
  harness.canvasProps = null;
  harness.frameCallback = null;
  harness.throwInCanvas = false;
  harness.mount.mockReset().mockReturnValue(mountedPreview());
  harness.apply.mockReset();
  harness.background.mockReset().mockReturnValue("#ffffff");
  harness.fake.invalidate.mockReset();
  harness.fake.gl = {
    domElement: document.createElement("canvas"),
    info: { render: { calls: 3, triangles: 12 } },
  };
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("ClayScene 失败可见", () => {
  it("mount 抛错时不渲染空白画布，显示可读原因并回调 onError", async () => {
    harness.mount.mockImplementation(() => {
      throw new Error("WebGL context creation failed");
    });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const onError = vi.fn();

    render(<ClayScene ir={IR} onError={onError} />);

    const fallback = await screen.findByTestId("clay-scene-error");
    expect(fallback.textContent).toContain("3D 预览不可用");
    expect(fallback.textContent).toContain("WebGL");
    expect(onError).toHaveBeenCalledTimes(1);
    // 原始挂载错误保留在控制台，UI 只显示归一后的可读原因。
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("[clay] 3D 场景挂载失败：WebGL"));
    expect(screen.queryByTestId("clay-scene")).toBeNull();
  });

  it("未知异常只显示「3D 内容初始化失败」，不提示不存在的五视图入口", async () => {
    harness.mount.mockImplementation(() => {
      throw new Error("unexpected mount failure");
    });
    vi.spyOn(console, "warn").mockImplementation(() => undefined);

    render(<ClayScene ir={IR} />);

    const fallback = await screen.findByTestId("clay-scene-error");
    expect(fallback.textContent).toContain("3D 内容初始化失败");
    expect(fallback.textContent).not.toContain("五视图");
  });

  it("Canvas 渲染异常由边界接住并显示 fallback", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    harness.throwInCanvas = true;
    const onError = vi.fn();

    render(<ClayScene ir={IR} onError={onError} />);

    expect(await screen.findByTestId("clay-scene-error")).toBeTruthy();
    expect(onError).toHaveBeenCalled();
  });

  it("首帧超时显示可见原因，不再永久空白", async () => {
    vi.useFakeTimers();
    const onError = vi.fn();

    render(<ClayScene ir={IR} onError={onError} readyTimeoutMs={120} />);
    expect(screen.getByTestId("clay-scene")).toBeTruthy();

    act(() => {
      vi.advanceTimersByTime(120);
    });

    const fallback = screen.getByTestId("clay-scene-error");
    expect(fallback.textContent).toContain("超时");
    expect(onError).toHaveBeenCalledTimes(1);
  });
});

describe("Canvas 正常首帧与尺寸", () => {
  it("交互式使用 frameloop=always，Canvas 撑满 4:3 容器", () => {
    render(<ClayScene ir={IR} interactive />);

    expect(harness.canvasProps?.frameloop).toBe("always");
    expect(harness.canvasProps?.style).toMatchObject({
      width: "100%",
      height: "100%",
      display: "block",
    });
  });

  it("首帧回调把可见状态切到 ready（不再显示加载/错误）", () => {
    const onReady = vi.fn();
    render(<ClayScene ir={IR} interactive onReady={onReady} />);

    expect(screen.getByTestId("clay-scene").getAttribute("data-state")).toBe("loading");
    act(() => {
      harness.frameCallback?.(harness.fake, 0);
    });

    expect(onReady).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("clay-scene").getAttribute("data-state")).toBe("ready");
    expect(screen.queryByTestId("clay-scene-error")).toBeNull();
  });
});
