/**
 * `<ClayScene>` —— Clay IR 的 R3F 客户端渲染组件（features/clay）。
 *
 * 特性（04 §6.2 / 08 §4.1/§5.1）：
 * - preset：`hero`（C 端预览，暖色渐变底）/ `admin-card`（管理台卡片，暖底 #f4efe6）/
 *   `technical`（技术视角，透明底）；
 * - `frameloop="demand"`：静止不重绘；拖拽/缩放/reset 时 `invalidate()`；
 * - `interactive`：OrbitControls（pan 关闭、阻尼 .12、min/maxDistance 1.6/8）+ 滚轮缩放；
 * - `showReset`/`resetSignal`：重置视角（不向调用方暴露 controls 实例）；
 * - `onStats`：首帧后上报 `{drawCalls, triangles}`（renderer.info）；
 * - `onRendererReady`：暴露 WebGLRenderer（PNG 导出）；卸载时 dispose 几何/材质；
 * - SSR/测试环境（无 window）只渲染占位骨架，不创建 Canvas（保留 ModelViewer.test 语义）。
 *
 * 渲染语义见 `./clay-scene-mount.ts`（与 `@guiwei/clay-render` 同算法；接线说明见文件头）。
 */

import { Component, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { OrbitControls } from "@react-three/drei";
import type { OrbitControls as OrbitControlsImpl } from "three-stdlib";
import type { Camera, OrthographicCamera, PerspectiveCamera, Scene, WebGLRenderer } from "three";

import {
  CLAY_PRESETS,
  applyClayRendererConfig,
  clayHeroBackgroundCss,
  mountClayPreview,
  type ClayCameraSpec,
  type MountedClayPreview,
} from "./clay-scene-mount";
import type { ClayColorRemapEntry, ClayIR, ClayMoodId, ClayOverrides, ClayPresetId, ClayRenderStats } from "./types";

/** ClayScene 公共 props。 */
export interface ClaySceneProps {
  /** Clay Scene IR（shared schema 已校验；非法时组件显示错误态，不抛到页面）。 */
  readonly ir: ClayIR;
  /** 预设：默认 hero。 */
  readonly preset?: ClayPresetId;
  /** 视觉方向（灯光颜色）。 */
  readonly mood?: ClayMoodId;
  /** 物品实例覆盖（primaryColor/scale/rotationY）。 */
  readonly overrides?: ClayOverrides | null;
  /** 颜色重映射（服务端随 revision 下发；空表示无覆盖）。 */
  readonly paletteRemap?: readonly ClayColorRemapEntry[] | null;
  /** 开启拖拽旋转/滚轮缩放。 */
  readonly interactive?: boolean;
  /** 静态海报模式（不展示交互提示；由外层控制）。 */
  readonly still?: boolean;
  /**
   * Canvas 帧循环。宿主切到静态视图时传 `never`：保留唯一 WebGL context 不卸载，
   * 但停止逐帧渲染（静态态 RAF 数为 0）；切回 3D 时恢复 `demand`。
   */
  readonly frameloop?: "always" | "demand" | "never";
  /**
   * 画布背景覆盖（CSS background 值）。宿主用同一内容卡底色传入，使 3D 与静态图
   * letterbox 共用背景来源；不传时按 preset 计算（hero 按模型主色暖光）。
   */
  readonly background?: string;
  /** 显示「重置视角」按钮。 */
  readonly showReset?: boolean;
  /** 递增触发重置（无需调用方持有 controls）。 */
  readonly resetSignal?: number;
  /** 首帧后统计回调（每挂载一次）。 */
  readonly onStats?: (stats: ClayRenderStats) => void;
  /** 首帧后暴露 renderer（PNG 导出）。 */
  readonly onRendererReady?: (renderer: WebGLRenderer) => void;
  /** 首帧后暴露 renderer+scene+camera（管理台 PNG 导出；可选，兼容旧调用方）。 */
  readonly onCaptureReady?: (handle: ClaySceneCaptureHandle) => void;
  /** 首帧完成。 */
  readonly onReady?: () => void;
  /** 渲染失败回调（只回调一次；`error.message` 为可读原因，不含内部堆栈）。 */
  readonly onError?: (error: Error) => void;
  /** 首帧等待上限（毫秒）；超时后显示可见错误并回调 {@link onError}。缺省 4000，0 关闭。 */
  readonly readyTimeoutMs?: number;
  readonly className?: string;
  /** 自定义占位（SSR/测试）。 */
  readonly fallback?: ReactNode;
}

/** 错误边界：渲染异常只影响当前画布，并把可读原因交给外层统一展示。 */
class ClaySceneBoundary extends Component<
  {
    readonly onError?: (error: Error) => void;
    readonly fallback: ReactNode;
    readonly children: ReactNode;
  },
  { readonly failed: boolean }
> {
  public state = { failed: false };

  public static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  public componentDidCatch(error: Error): void {
    // 保留原始异常线索供诊断；堆栈与内部异常文本不进入 UI。
    console.warn(`[clay] 3D 场景渲染异常：${error.message}`);
    this.props.onError?.(new Error("3D 渲染异常"));
  }

  public render(): ReactNode {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

/**
 * 把内部异常映射为用户可读原因：不泄露堆栈/实现细节，只保留可操作的分类。
 *
 * @param error 内部异常（mount/WebGL/超时）。
 * @returns 可直接展示的一句原因。
 */
function readableClaySceneReason(error: Error): string {
  if (/webgl|context|gpu|渲染上下文/iu.test(error.message)) {
    return "当前设备无法创建 3D 渲染上下文（WebGL 不可用）";
  }
  if (/超时|timeout/iu.test(error.message)) {
    return "3D 渲染超时（未在限定时间内完成首帧）";
  }
  return "3D 内容初始化失败";
}

function isBrowser(): boolean {
  return typeof window !== "undefined" && typeof document !== "undefined";
}

/** 将相机声明写入 R3F 相机（尺寸变化时重算 aspect/frustum）。 */
function useClayCamera(spec: ClayCameraSpec | null): void {
  const camera = useThree((state) => state.camera);
  const size = useThree((state) => state.size);
  const invalidate = useThree((state) => state.invalidate);
  useEffect(() => {
    if (spec === null) return;
    const aspect = size.width / Math.max(1, size.height);
    if (spec.type === "orthographic") {
      const ortho = camera as OrthographicCamera;
      ortho.left = -spec.halfHeight * aspect;
      ortho.right = spec.halfHeight * aspect;
      ortho.top = spec.halfHeight;
      ortho.bottom = -spec.halfHeight;
      ortho.near = 0.1;
      ortho.far = 100;
      ortho.updateProjectionMatrix();
    } else {
      const perspective = camera as PerspectiveCamera;
      perspective.fov = spec.fov;
      perspective.aspect = aspect;
      perspective.near = spec.near;
      perspective.far = spec.far;
      perspective.updateProjectionMatrix();
    }
    camera.position.set(spec.position[0], spec.position[1], spec.position[2]);
    camera.lookAt(spec.target[0], spec.target[1], spec.target[2]);
    camera.updateMatrixWorld(true);
    invalidate();
  }, [camera, spec, size.height, size.width, invalidate]);
}

/** 首帧后采样 renderer.info（每挂载一次）。 */
function ClayStatsReporter({
  onStats,
  onReady,
}: {
  readonly onStats?: (stats: ClayRenderStats) => void;
  readonly onReady?: () => void;
}): null {
  const gl = useThree((state) => state.gl);
  const reported = useRef(false);
  useFrame(() => {
    if (reported.current) return;
    const drawCalls = gl.info.render.calls;
    const triangles = gl.info.render.triangles;
    // 只有真正画出了内容才算首帧就绪：相机裁剪/空场景会得到 0 draw calls，
    // 此时 onReady 不能上报成功，交由外层超时兜底显示可见原因。
    if (drawCalls === 0 && triangles === 0) return;
    reported.current = true;
    onStats?.({ drawCalls, triangles });
    onReady?.();
  });
  return null;
}

/** Canvas 内容：构建/挂载/销毁场景，配置相机与渲染器。 */
function ClaySceneContent({
  ir,
  preset = "hero",
  mood,
  overrides,
  paletteRemap,
  interactive = false,
  resetSignal,
  onStats,
  onRendererReady,
  onCaptureReady,
  onReady,
  onMountError,
  onContextError,
  onBackground,
  onCamera,
}: ClaySceneProps & {
  readonly onBackground: (background: string) => void;
  readonly onCamera: (spec: ClayCameraSpec | null) => void;
  readonly onMountError: (error: Error) => void;
  readonly onContextError: (error: Error) => void;
}): ReactNode {
  const gl = useThree((state) => state.gl);
  const invalidate = useThree((state) => state.invalidate);
  const threeScene = useThree((state) => state.scene);
  const threeCamera = useThree((state) => state.camera);

  /** 本次 mount 的失败原因；渲染期间只记录，交给 effect 上报，避免渲染副作用。 */
  const mountFailureRef = useRef<Error | null>(null);
  const mounted = useMemo<MountedClayPreview | null>(() => {
    mountFailureRef.current = null;
    try {
      return mountClayPreview(ir, { preset, mood, overrides, paletteRemap });
    } catch (error: unknown) {
      mountFailureRef.current = error instanceof Error ? error : new Error(String(error));
      return null;
    }
  }, [ir, preset, mood, overrides, paletteRemap]);

  useEffect(() => {
    if (mounted === null && mountFailureRef.current !== null) {
      onMountError(mountFailureRef.current);
    }
  }, [mounted, onMountError]);

  useEffect(() => {
    if (mounted === null) {
      onBackground("transparent");
      onCamera(null);
      return;
    }
    const spec = CLAY_PRESETS[preset];
    if (spec.background.kind === "gradient") onBackground(clayHeroBackgroundCss(mounted.primaryColor));
    else if (spec.background.kind === "color") onBackground(spec.background.color ?? "#f4efe6");
    else onBackground("transparent");
    onCamera(mounted.camera);
    invalidate();
    // 首帧在部分 WebKit 版本里不会因 `demand` 自动触发：挂载后再补一帧，
    // 保证交互式详情切到 3D 时至少提交一次真实绘制。
    const firstFrame = typeof requestAnimationFrame === "function"
      ? requestAnimationFrame(() => invalidate())
      : 0;
    return () => {
      if (firstFrame !== 0) cancelAnimationFrame(firstFrame);
      mounted.dispose();
    };
  }, [mounted, preset, onBackground, onCamera, invalidate]);

  useEffect(() => {
    const canvas = gl.domElement;
    const handleLost = (event: Event): void => {
      event.preventDefault();
      onContextError(new Error("WebGL 上下文丢失"));
    };
    canvas.addEventListener("webglcontextlost", handleLost);
    return () => canvas.removeEventListener("webglcontextlost", handleLost);
  }, [gl, onContextError]);

  useEffect(() => {
    const renderer = gl as unknown as WebGLRenderer;
    applyClayRendererConfig(renderer, preset);
    onRendererReady?.(renderer);
    // PNG 导出需要 renderer+scene+camera 三元组（captureClayPng 签名）。
    onCaptureReady?.({ renderer, scene: threeScene, camera: threeCamera });
    invalidate();
    // 回调由调用方用 ref 保存；不进入依赖避免重复回调。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gl, preset, invalidate, threeScene, threeCamera]);

  // 先配置相机再挂载/更新 OrbitControls：OrbitControls 构造时会记录当时的相机距离；
  // 若在其后再改 near/far/position，technical 预设的近裁剪面会把模型裁掉（空白画布）。
  useClayCamera(mounted?.camera ?? null);

  /**
   * OrbitControls 距离限制必须与相机声明同尺度：technical 预设的相机在 cm 世界坐标中
   * 距模型包围盒约 80 单位，若沿用预览档的 1.6–8 会被强制拉近，近裁剪面 54 把模型全部裁掉
   * 而画布仍显示 ready（正是截图空白的原因）。按相机实际距离限制缩放范围。
   */
  const controlsLimits = useMemo(() => {
    const fallback = CLAY_PRESETS[preset].interactive;
    const spec = mounted?.camera;
    // 正交预设沿用原 1.6–8 交互档；只有 cm 世界坐标的 technical 透视相机需要按距离换算。
    if (spec === undefined || spec.type !== "perspective") return fallback;
    const distance = Math.hypot(
      spec.position[0] - spec.target[0],
      spec.position[1] - spec.target[1],
      spec.position[2] - spec.target[2],
    );
    if (!Number.isFinite(distance) || distance <= 0) return fallback;
    // 透视相机的最小距离不得小于近裁剪面，否则用户缩放（或被 OrbitControls
    // 初次收敛）到 near 以内时模型被裁掉、画布显示空白。
    const nearGuard = spec.type === "perspective" ? spec.near * 1.15 : 0;
    const minDistance = Math.max(distance * 0.5, nearGuard);
    return { minDistance, maxDistance: Math.max(distance * 2, minDistance * 1.2) };
  }, [mounted, preset]);

  const controlsRef = useRef<OrbitControlsImpl | null>(null);
  /** 重置信号与已保存视角的跟踪：首帧挂载不能调用 reset，否则会回到构造时的默认距离。 */
  const lastResetRef = useRef<number | undefined>(undefined);
  const lastControlsMountRef = useRef<MountedClayPreview | null>(null);
  // OrbitControls 默认 target=[0,0,0]，会把已按模型包围盒居中的相机重新瞄准原点，
  // 导致详情大视口里模型偏上。相机配好后保存当前视角，后续 reset 回到该视角；
  // 只有 resetSignal 真正变化时才 reset，避免首次挂载把 technical 相机拉回默认距离。
  useEffect(() => {
    const controls = controlsRef.current;
    if (controls === null) return;
    const target = mounted?.camera.target;
    if (target === undefined) return;
    if (lastControlsMountRef.current !== mounted) {
      lastControlsMountRef.current = mounted;
      controls.saveState();
    }
    const shouldReset =
      lastResetRef.current !== undefined && lastResetRef.current !== resetSignal;
    lastResetRef.current = resetSignal;
    if (shouldReset) controls.reset();
    controls.target.set(target[0], target[1], target[2]);
    controls.update();
    invalidate();
  }, [mounted, resetSignal, invalidate]);

  if (mounted === null) return null;
  return (
    <>
      <primitive object={mounted.object} />
      {interactive ? (
        <OrbitControls
          ref={controlsRef}
          makeDefault
          enablePan={false}
          enableDamping
          dampingFactor={0.12}
          minDistance={controlsLimits.minDistance}
          maxDistance={controlsLimits.maxDistance}
          onChange={() => invalidate()}
        />
      ) : null}
      <ClayStatsReporter onStats={onStats} onReady={onReady} />
    </>
  );
}

/**
 * Clay 3D 场景组件（R3F）。
 *
 * @example
 * ```tsx
 * <ClayScene ir={ir} preset="admin-card" paletteRemap={remap} interactive showReset
 *   onStats={setStats} onRendererReady={(gl) => (rendererRef.current = gl)} />
 * ```
 */
export function ClayScene(props: ClaySceneProps): ReactNode {
  const preset = props.preset ?? "hero";
  const [background, setBackground] = useState<string>("transparent");
  const [internalReset, setInternalReset] = useState(0);
  /** 首帧/错误状态：全部对外可见（data-state + 可见 fallback），不再静默空白。 */
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [errorReason, setErrorReason] = useState<string | null>(null);
  const statusRef = useRef<"loading" | "ready" | "error">("loading");
  const readyTimeoutMs = props.readyTimeoutMs ?? 4000;
  const handleBackground = useCallback((next: string) => setBackground(next), []);
  const handleCamera = useCallback(() => undefined, []);
  const settleReady = useCallback(() => {
    if (statusRef.current === "ready" || statusRef.current === "error") return;
    statusRef.current = "ready";
    setStatus("ready");
    props.onReady?.();
  }, [props.onReady]);
  const settleError = useCallback((error: Error) => {
    if (statusRef.current === "error") return;
    statusRef.current = "error";
    const reason = readableClaySceneReason(error);
    setStatus("error");
    setErrorReason(reason);
    props.onError?.(new Error(reason));
  }, [props.onError]);
  const handleContextError = useCallback((error: Error) => settleError(error), [settleError]);
  const handleMountError = useCallback(
    (error: Error) => {
      // 归一后的 UI 文案不暴露细节；原始错误保留在控制台，便于定位真实失败原因。
      console.warn(`[clay] 3D 场景挂载失败：${error.message}`);
      settleError(error);
    },
    [settleError],
  );
  const effectiveReset = (props.resetSignal ?? 0) + internalReset;
  const wrapperStyle = {
    position: "relative" as const,
    width: "100%",
    height: "100%",
    background: props.background ?? background,
    overflow: "hidden" as const,
  };

  // 超时兜底：首帧未在窗口内完成时给出可见原因，避免 iOS 上永久空白。
  useEffect(() => {
    if (!isBrowser() || readyTimeoutMs <= 0) return;
    if (status !== "loading") return;
    const timer = window.setTimeout(() => {
      if (statusRef.current !== "ready" && statusRef.current !== "error") {
        settleError(new Error("3D 渲染超时（未在限定时间内完成首帧）"));
      }
    }, readyTimeoutMs);
    return () => window.clearTimeout(timer);
  }, [readyTimeoutMs, settleError, status]);

  const errorFallback = (
    <div
      className="scene-fallback"
      data-testid="clay-scene-error"
      data-state="error"
      role="alert"
      style={wrapperStyle}
    >
      3D 预览不可用：{errorReason ?? "3D 内容初始化失败"}
    </div>
  );

  if (!isBrowser()) {
    return (
      <div data-testid="clay-scene-placeholder" data-state="placeholder" style={wrapperStyle}>
        {props.fallback ?? null}
      </div>
    );
  }

  if (status === "error") {
    return errorFallback;
  }

  const orthographic = CLAY_PRESETS[preset].camera === "orthographic";
  const frameloop = props.frameloop ?? (props.interactive ? "always" : "demand");
  return (
    <ClaySceneBoundary onError={settleError} fallback={errorFallback}>
      <div
        data-testid="clay-scene"
        data-preset={preset}
        data-state={status}
        className={props.className}
        style={wrapperStyle}
      >
        <Canvas
          orthographic={orthographic}
          dpr={[1, 2]}
          frameloop={frameloop}
          gl={{ alpha: true, antialias: true, powerPreference: "default" }}
          camera={orthographic ? { position: [3.6, 3, 6], near: 0.1, far: 100 } : { position: [4, 3, 6], fov: 32, near: 0.1, far: 100 }}
          onCreated={(state) => {
            // Canvas 就绪后主动 invalidate 一次；frameloop=always 时仍持续逐帧，
            // 但 demand/首帧异常时这一帧是最后一道提交保证。
            state.invalidate();
          }}
          style={{ width: "100%", height: "100%", display: "block", pointerEvents: props.interactive ? "auto" : "none" }}
        >
          <ClaySceneContent
            {...props}
            preset={preset}
            resetSignal={effectiveReset}
            onBackground={handleBackground}
            onCamera={handleCamera}
            onReady={settleReady}
            onMountError={handleMountError}
            onContextError={handleContextError}
          />
        </Canvas>
        {props.showReset ? (
          <button
            type="button"
            data-testid="clay-scene-reset"
            onClick={() => setInternalReset((value) => value + 1)}
            style={RESET_BUTTON_STYLE}
          >
            重置视角
          </button>
        ) : null}
        {props.interactive ? <span style={HINT_STYLE}>拖拽旋转 · 滚轮缩放</span> : null}
      </div>
    </ClaySceneBoundary>
  );
}

const RESET_BUTTON_STYLE = {
  position: "absolute" as const,
  top: 8,
  left: 8,
  zIndex: 2,
  padding: "4px 8px",
  borderRadius: 6,
  border: "1px solid var(--separator)",
  background: "var(--card-tint)",
  color: "var(--label-2)",
  font: "var(--type-caption)",
  cursor: "pointer",
} as const;

const HINT_STYLE = {
  position: "absolute" as const,
  right: 8,
  bottom: 6,
  zIndex: 2,
  color: "var(--label-3)",
  pointerEvents: "none" as const,
} as const;

/** 供 PNG 导出使用的外部句柄（`onCaptureReady` 回调：renderer+scene+camera）。 */
export interface ClaySceneCaptureHandle {
  readonly renderer: WebGLRenderer | null;
  readonly scene: Scene | null;
  readonly camera: Camera | null;
}
