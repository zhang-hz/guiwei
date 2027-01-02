/**
 * 浏览器相机能力层：取流、对焦/曝光约束、轨道状态、手电筒与照片抓取。
 *
 * 与扫码页的条码检测解耦：这里只处理「有没有相机、能不能取到清晰画面、如何把当前帧
 * 变成可上传的 File」。拍照优先使用 `ImageCapture.takePhoto`（浏览器能给出完整照片时），
 * 不可用才回退到 canvas 抓帧；相机不可用时返回可读错误，由页面降级到相册/手动填写，
 * 绝不伪造拍照成功。
 *
 * 约束：
 * - 对焦/曝光/白平衡使用 `advanced` 约束：Safari 只接受 advanced 形式，且不支持的高级
 *   约束会被忽略，不会让整次 getUserMedia 因 OverconstrainedError 失败；
 * - 分辨率按 1920×1080 ideal 请求，设备不支持时由浏览器选择最接近的档位；
 * - 所有新拍照产物（应用内 ImageCapture / canvas 与系统 capture 文件输入）中心裁切为
 *   1:1 WebP（长边 ≤2560、质量 0.82）；浏览器不支持 WebP 编码时回退 JPEG 并交由服务端
 *   规范化，绝不把 JPEG 伪装成 WebP；相册文件不裁切，历史图片不处理；
 * - `captureFrameFile` 可注入 canvas 工厂、`captureCameraFile` 可注入 ImageCapture 工厂，
 *   便于在没有真实解码器的测试环境验证尺寸、优先级与错误分支。
 */
import {
  UPLOAD_IMAGE_MAX_EDGE,
  UPLOAD_IMAGE_WEBP_QUALITY,
  UPLOAD_MIME_TYPES,
} from "@guiwei/shared";

/** 相机状态。 */
export type CameraStatus = "idle" | "starting" | "active" | "denied" | "unsupported" | "error";

/** 相机状态与说明。 */
export interface CameraState {
  status: CameraStatus;
  message: string;
}

/** 可注入的媒体设备接口（测试用 fake 替换 getUserMedia）。 */
export type MediaDevicesLike = Pick<MediaDevices, "getUserMedia">;

/** 浏览器是否具备相机取景能力。 */
export function hasLiveCameraSupport(
  mediaDevices: MediaDevicesLike | null | undefined = typeof navigator === "undefined"
    ? undefined
    : navigator.mediaDevices,
): boolean {
  return Boolean(mediaDevices && typeof mediaDevices.getUserMedia === "function");
}

/**
 * 相机高级约束。
 *
 * `focusMode` / `exposureMode` / `whiteBalanceMode` / `torch` 属于 Media Capture 扩展，
 * TypeScript DOM 类型未覆盖；用扩展接口承载，避免把整个约束对象写成 `any`。
 */
export interface CameraAdvancedConstraintSet extends MediaTrackConstraintSet {
  /** 连续自动对焦：iPhone 近距离拍条码/物品时避免定格在远景。 */
  focusMode?: ConstrainDOMString;
  /** 连续自动曝光。 */
  exposureMode?: ConstrainDOMString;
  /** 连续自动白平衡。 */
  whiteBalanceMode?: ConstrainDOMString;
  /** 手电筒（补光）。 */
  torch?: ConstrainBoolean;
}

/** 视频轨道约束（advanced 使用上面的扩展结构）。 */
export interface CameraVideoConstraints extends MediaTrackConstraints {
  advanced?: CameraAdvancedConstraintSet[];
}

/** 构建相机视频约束的可选参数。 */
export interface CameraConstraintOptions {
  /** 期望摄像头：默认后置。 */
  facingMode?: "environment" | "user";
  /** 期望宽度（ideal，像素）。 */
  width?: number;
  /** 期望高度（ideal，像素）。 */
  height?: number;
  /** 期望帧率（ideal）。 */
  frameRate?: number;
  /** 是否请求高级对焦/曝光/白平衡约束；Overconstrained 回退时置 false。 */
  includeAdvanced?: boolean;
}

/** 扫码/拍照期望的取景宽度（ideal）。 */
export const CAMERA_IDEAL_WIDTH = 1920;
/** 扫码/拍照期望的取景高度（ideal）。 */
export const CAMERA_IDEAL_HEIGHT = 1080;

/**
 * 构建 getUserMedia 的视频约束。
 *
 * 分辨率使用 ideal 而不是 exact：设备不支持 1080p 时自动选择最接近的档位，不抛错。
 * 对焦/曝光/白平衡拆成三个独立的 advanced 约束集，任何一个不被支持时只忽略该集合，
 * 不会拖累其余能力（Safari 对高级约束的支持项与 Chrome 不同）。
 *
 * @param options 摄像头朝向与期望分辨率/帧率。
 * @returns 可直接放进 `getUserMedia({ video })` 的约束。
 */
export function buildCameraConstraints(
  options: CameraConstraintOptions = {},
): CameraVideoConstraints {
  const constraints: CameraVideoConstraints = {
    facingMode: { ideal: options.facingMode ?? "environment" },
    width: { ideal: options.width ?? CAMERA_IDEAL_WIDTH },
    height: { ideal: options.height ?? CAMERA_IDEAL_HEIGHT },
    frameRate: { ideal: options.frameRate ?? 30 },
  };
  if (options.includeAdvanced !== false) {
    constraints.advanced = [
      { focusMode: "continuous" },
      { exposureMode: "continuous" },
      { whiteBalanceMode: "continuous" },
    ];
  }
  return constraints;
}

/** 判断是否因约束无法满足而失败。 */
function isOverconstrained(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    (error as { name?: unknown }).name === "OverconstrainedError"
  );
}

/**
 * 打开后置相机流；调用方负责在离开页面时停止所有轨道。
 *
 * 先请求高质量约束；若设备/浏览器仍以 OverconstrainedError 拒绝，退回到只要求后置
 * 摄像头的最小约束再试一次，避免因为「不支持 1080p」直接失去相机。
 *
 * @param mediaDevices `navigator.mediaDevices`（测试可注入）。
 * @param options 摄像头朝向与期望分辨率/帧率。
 */
export async function openLiveCameraStream(
  mediaDevices: MediaDevicesLike,
  options: CameraConstraintOptions = {},
): Promise<MediaStream> {
  const video = buildCameraConstraints(options);
  try {
    return await mediaDevices.getUserMedia({ video, audio: false });
  } catch (error) {
    if (!isOverconstrained(error)) throw error;
  }
  // 第一次回退只去掉高级约束，保留 1080p：不少设备只是不支持 focusMode 高级语法。
  try {
    return await mediaDevices.getUserMedia({
      video: buildCameraConstraints({ ...options, includeAdvanced: false }),
      audio: false,
    });
  } catch (error) {
    if (!isOverconstrained(error)) throw error;
  }
  // 第二次回退才放弃分辨率/帧率，只要求后置相机。
  return mediaDevices.getUserMedia({
    video: { facingMode: { ideal: options.facingMode ?? "environment" } },
    audio: false,
  });
}

/** 停止相机流的所有轨道（幂等）。 */
export function stopLiveCameraStream(stream: MediaStream | null): void {
  for (const track of stream?.getTracks() ?? []) track.stop();
}

/**
 * 把 getUserMedia 失败映射为可读状态。
 *
 * @param error getUserMedia 拒绝原因。
 * @param fallbackHint 降级出口文案（例如「手动输入条码」「从相册选择或手动填写」）。
 */
export function describeLiveCameraError(
  error: unknown,
  fallbackHint = "从相册选择或手动填写",
): CameraState {
  const name =
    typeof error === "object" && error !== null && "name" in error
      ? String((error as { name?: unknown }).name)
      : "";
  switch (name) {
    case "NotAllowedError":
    case "SecurityError":
      return {
        status: "denied",
        message: `没有相机权限。请在系统设置中允许浏览器使用相机，或${fallbackHint}。`,
      };
    case "NotFoundError":
    case "OverconstrainedError":
      return { status: "error", message: `没有找到可用的相机，请${fallbackHint}。` };
    case "NotReadableError":
      return { status: "error", message: `相机被其他应用占用，关闭后重试，或${fallbackHint}。` };
    case "NotSupportedError":
      return { status: "unsupported", message: `当前浏览器不支持相机取景，请${fallbackHint}。` };
    default:
      return { status: "error", message: `相机没有打开成功，请重试或${fallbackHint}。` };
  }
}

/** 视频轨道设置（扩展对焦/曝光/手电筒字段）。 */
export interface CameraTrackSettings extends MediaTrackSettings {
  focusMode?: string;
  exposureMode?: string;
  whiteBalanceMode?: string;
  torch?: boolean;
}

/** 视频轨道能力（扩展对焦/手电筒字段）。 */
export interface CameraTrackCapabilities extends MediaTrackCapabilities {
  focusMode?: string[];
  exposureMode?: string[];
  whiteBalanceMode?: string[];
  torch?: boolean;
}

/** 当前取景的可用信息；仅用于可读状态，不参与业务判断。 */
export interface LiveCameraInfo {
  /** 实际取景宽度（像素）；未知为 null。 */
  width: number | null;
  /** 实际取景高度（像素）；未知为 null。 */
  height: number | null;
  /** 实际对焦模式（`continuous` 等）；未知为 null。 */
  focusMode: string | null;
  /** 轨道是否声明支持手电筒。 */
  torchSupported: boolean;
  /** 摄像头标签（部分浏览器为空）。 */
  label: string | null;
}

/** 读取视频轨道的实际分辨率、对焦模式与手电筒能力。 */
export function readLiveCameraInfo(stream: MediaStream | null): LiveCameraInfo {
  const track =
    stream && typeof stream.getVideoTracks === "function" ? stream.getVideoTracks()[0] : undefined;
  let settings: CameraTrackSettings = {};
  let capabilities: CameraTrackCapabilities = {};
  try {
    settings = (track?.getSettings?.() ?? {}) as CameraTrackSettings;
  } catch {
    // 个别浏览器在轨道关闭后读取设置会抛错：按未知处理。
  }
  try {
    if (track && typeof track.getCapabilities === "function") {
      capabilities = track.getCapabilities() as CameraTrackCapabilities;
    }
  } catch {
    // 能力表读取失败只影响手电筒开关是否展示，不影响取景。
  }
  return {
    width: typeof settings.width === "number" ? settings.width : null,
    height: typeof settings.height === "number" ? settings.height : null,
    focusMode: typeof settings.focusMode === "string" ? settings.focusMode : null,
    torchSupported: capabilities.torch === true,
    label: track?.label ? track.label : null,
  };
}

/** 把取景信息格式化为用户可读的一行（分辨率 + 对焦状态）。 */
export function formatLiveCameraInfo(info: LiveCameraInfo): string {
  const size = info.width && info.height ? `${info.width}×${info.height}` : "分辨率未知";
  const focus =
    info.focusMode === "continuous"
      ? "连续对焦"
      : info.focusMode === "manual"
        ? "手动对焦"
        : "设备自动对焦";
  return `${size} · ${focus}`;
}

/** 手电筒切换结果。 */
export type TorchResult = "applied" | "unsupported" | "failed";

/**
 * 流建立后再请求一次连续对焦/曝光/白平衡。
 *
 * 部分浏览器在 getUserMedia 阶段忽略 advanced 对焦约束，但在轨道已经开始出帧后接受
 * `applyConstraints`；这里做一次 best-effort 补强，失败时保持设备默认行为，不改变
 * 相机状态。调用方应在 `attachLiveCameraStream` 之后执行。
 */
export async function requestContinuousFocus(stream: MediaStream | null): Promise<void> {
  const track =
    stream && typeof stream.getVideoTracks === "function" ? stream.getVideoTracks()[0] : undefined;
  if (!track || typeof track.applyConstraints !== "function") return;
  try {
    await track.applyConstraints({
      advanced: [
        { focusMode: "continuous" } as CameraAdvancedConstraintSet,
        { exposureMode: "continuous" } as CameraAdvancedConstraintSet,
        { whiteBalanceMode: "continuous" } as CameraAdvancedConstraintSet,
      ],
    } as MediaTrackConstraints);
  } catch {
    // 设备不接受对焦约束时沿用系统自动对焦。
  }
}

/**
 * 切换手电筒（补光）。
 *
 * 只对声明支持 `torch` 的视频轨道调用 `applyConstraints`；部分浏览器能力表声明支持但
 * 实际调用失败，此时返回 `failed` 由页面提示，不假定已开启。
 */
export async function setCameraTorch(
  stream: MediaStream | null,
  enabled: boolean,
): Promise<TorchResult> {
  const track =
    stream && typeof stream.getVideoTracks === "function" ? stream.getVideoTracks()[0] : undefined;
  if (!track || typeof track.applyConstraints !== "function") return "unsupported";
  let capabilities: CameraTrackCapabilities = {};
  try {
    if (typeof track.getCapabilities === "function") {
      capabilities = track.getCapabilities() as CameraTrackCapabilities;
    }
  } catch {
    return "unsupported";
  }
  if (capabilities.torch !== true) return "unsupported";
  try {
    await track.applyConstraints({
      advanced: [{ torch: enabled } as CameraAdvancedConstraintSet],
    } as MediaTrackConstraints);
    return "applied";
  } catch {
    return "failed";
  }
}

/** 取景可用的 `<video>` 最小接口（便于测试注入结构相同的替身）。 */
export type LiveVideoElement = Pick<
  HTMLVideoElement,
  | "srcObject"
  | "playsInline"
  | "muted"
  | "autoplay"
  | "readyState"
  | "play"
  | "addEventListener"
  | "removeEventListener"
>;

/**
 * 等待视频真正拿到可绘制的帧。
 *
 * @param video 已绑定 srcObject 的视频。
 * @param timeoutMs 超时；超时只用于提示，调用方仍可按 `readyState` 继续尝试。
 * @throws {@link CameraCaptureError} 超时。
 */
export function waitForVideoReady(
  video: Pick<LiveVideoElement, "readyState" | "addEventListener" | "removeEventListener">,
  timeoutMs = 5000,
): Promise<void> {
  if (video.readyState >= 2) return Promise.resolve();
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      video.removeEventListener("loadeddata", onReady);
      video.removeEventListener("canplay", onReady);
      if (error) reject(error);
      else resolve();
    };
    const onReady = () => {
      if (video.readyState >= 2) finish();
    };
    // 定时器在 finish 之前建立；回调只会在本轮事件循环之后触发。
    const timer = setTimeout(
      () => finish(new CameraCaptureError("CAMERA_NOT_READY", "相机画面没有准备好，请重试。")),
      timeoutMs,
    );
    video.addEventListener("loadeddata", onReady);
    video.addEventListener("canplay", onReady);
  });
}

/**
 * 把相机流挂到 video 上并等待首帧。
 *
 * iOS 要求 `playsInline`/`muted` 才会内联播放；`play()` 在无用户手势时可能被拒绝，
 * 这里吞掉该拒绝并继续等 `canplay`，是否就绪仍由 `readyState` 决定。
 */
export async function attachLiveCameraStream(
  video: LiveVideoElement,
  stream: MediaStream,
  timeoutMs = 5000,
): Promise<void> {
  video.srcObject = stream;
  video.playsInline = true;
  video.muted = true;
  video.autoplay = true;
  try {
    await video.play();
  } catch {
    // 用户手势限制：画面已绑定，等待 canplay 后仍可扫描/抓帧。
  }
  try {
    await waitForVideoReady(video, timeoutMs);
  } catch {
    // 首帧超时不阻止进入取景：扫描循环与快门都会按 readyState 再次校验。
  }
}

/** 拍照错误的稳定分类。 */
export type CaptureErrorCode = "CAMERA_NOT_READY" | "CAPTURE_UNSUPPORTED" | "CAPTURE_FAILED";

/** 拍照失败：页面直接展示 message，不进入上传/识别成功链路。 */
export class CameraCaptureError extends Error {
  readonly code: CaptureErrorCode;

  constructor(code: CaptureErrorCode, message: string) {
    super(message);
    this.name = "CameraCaptureError";
    this.code = code;
  }
}

/**
 * 抓帧目标尺寸：中心裁切为 1:1，边长不超过 2560px。
 *
 * 1600px 在近摄条码/小字时细节不足；2560px 保留包装文字与条码模块，同时把 canvas
 * WebP 控制在可上传范围内。ImageCapture 可用时优先走完整照片，在解码后仍按最长边
 * 2560 中心裁切，与单帧抓取口径一致。
 */
export const CAPTURE_MAX_EDGE = UPLOAD_IMAGE_MAX_EDGE;

/** WebP 编码不可用时的 JPEG 回退质量（服务端随后统一转 WebP）。 */
const CAPTURE_FALLBACK_JPEG_QUALITY = 0.92;

/** 计算中心裁切后的正方形画布尺寸（至少 1px）。 */
export function captureFrameSize(
  width: number,
  height: number,
  maxEdge = CAPTURE_MAX_EDGE,
): { width: number; height: number } {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    throw new CameraCaptureError("CAMERA_NOT_READY", "相机画面还没有准备好，请稍等一秒再拍。");
  }
  const side = Math.min(width, height);
  const scale = Math.min(1, maxEdge / side);
  const edge = Math.max(1, Math.round(side * scale));
  return { width: edge, height: edge };
}

/**
 * 相机帧 → File 的文件名（仅本地展示/上传声明使用，不作为服务端文件名）。
 *
 * @param now 时间戳（毫秒）；缺省系统时钟。
 * @param extension 输出扩展名；WebP 编码可用时为 `webp`，回退 JPEG 时为 `jpg`。
 */
export function captureFileName(now = Date.now(), extension: "webp" | "jpg" = "webp"): string {
  return `item-photo-${now.toString(36)}.${extension}`;
}

/** canvas 工厂：测试可注入返回假 canvas，避免依赖真实解码器。 */
export interface CaptureCanvas {
  width: number;
  height: number;
  getContext(type: "2d"): {
    drawImage(
      image: CanvasImageSource,
      sx: number,
      sy: number,
      sw: number,
      sh: number,
      dx: number,
      dy: number,
      dw: number,
      dh: number,
    ): void;
  } | null;
  toBlob(callback: (blob: Blob | null) => void, type?: string, quality?: number): void;
}

/** 可注入的拍照依赖。 */
export interface CaptureFrameOptions {
  createCanvas?: () => CaptureCanvas;
  maxEdge?: number;
  quality?: number;
  fileName?: string;
  now?: () => number;
}

/** 已解码的拍照来源。 */
export interface DecodedCaptureImage {
  source: CanvasImageSource;
  width: number;
  height: number;
  /** 释放 ImageBitmap 或 object URL。 */
  release?: () => void;
}

/** 图片解码器（测试注入）。 */
export type CaptureImageLoader = (blob: Blob) => Promise<DecodedCaptureImage | null>;

/** 需要解码的相机文件选项（ImageCapture 与系统 capture 文件输入共用）。 */
export interface CapturePhotoOptions extends CaptureFrameOptions {
  loadImage?: CaptureImageLoader;
}

function createBrowserCaptureCanvas(): CaptureCanvas {
  if (typeof document === "undefined") {
    throw new CameraCaptureError("CAPTURE_UNSUPPORTED", "当前环境无法生成照片，请从相册选择。");
  }
  const canvas = document.createElement("canvas");
  return canvas as unknown as CaptureCanvas;
}

/** 把画布编码为指定 MIME 的 Blob；空结果由调用方决定回退或失败。 */
async function encodeCanvasBlob(
  canvas: CaptureCanvas,
  type: string,
  quality: number,
): Promise<Blob | null> {
  return new Promise<Blob | null>((resolve) => {
    canvas.toBlob((value) => resolve(value), type, quality);
  });
}

/**
 * 中心裁切为 1:1 并编码为 WebP；浏览器不支持 WebP 编码时回退 JPEG（交给服务端转 WebP）。
 *
 * @remarks 回退 JPEG 的文件名与 MIME 明确为 JPEG，不把非 WebP 字节声明为 WebP。
 */
async function encodeSquareImage(
  source: CanvasImageSource,
  sourceWidth: number,
  sourceHeight: number,
  targetSide: number,
  options: CaptureFrameOptions,
): Promise<File> {
  if (
    !Number.isFinite(sourceWidth) ||
    !Number.isFinite(sourceHeight) ||
    sourceWidth <= 0 ||
    sourceHeight <= 0 ||
    targetSide <= 0
  ) {
    throw new CameraCaptureError("CAMERA_NOT_READY", "相机画面还没有准备好，请稍等一秒再拍。");
  }
  const createCanvas = options.createCanvas ?? createBrowserCaptureCanvas;
  const canvas = createCanvas();
  canvas.width = targetSide;
  canvas.height = targetSide;
  const context = canvas.getContext("2d");
  if (!context) {
    throw new CameraCaptureError("CAPTURE_UNSUPPORTED", "当前浏览器无法生成照片，请从相册选择。");
  }
  const side = Math.min(sourceWidth, sourceHeight);
  const sx = Math.floor((sourceWidth - side) / 2);
  const sy = Math.floor((sourceHeight - side) / 2);
  context.drawImage(source, sx, sy, side, side, 0, 0, targetSide, targetSide);
  const now = options.now?.() ?? Date.now();
  const webp = await encodeCanvasBlob(
    canvas,
    "image/webp",
    options.quality ?? UPLOAD_IMAGE_WEBP_QUALITY,
  );
  if (webp !== null && webp.type.toLowerCase() === "image/webp") {
    return new File([webp], options.fileName ?? captureFileName(now, "webp"), {
      type: "image/webp",
      lastModified: now,
    });
  }
  const jpeg = await encodeCanvasBlob(
    canvas,
    "image/jpeg",
    options.quality ?? CAPTURE_FALLBACK_JPEG_QUALITY,
  );
  if (jpeg === null || jpeg.type.toLowerCase() !== "image/jpeg") {
    throw new CameraCaptureError("CAPTURE_FAILED", "照片生成失败，请重试或从相册选择。");
  }
  return new File([jpeg], options.fileName ?? captureFileName(now, "jpg"), {
    type: "image/jpeg",
    lastModified: now,
  });
}

/**
 * 浏览器图片加载：优先 createImageBitmap，失败回退 `<img>` + object URL。
 *
 * 系统相机文件与 ImageCapture 照片都只在页面内解码裁切，不上传原始 blob。
 */
async function loadBrowserCaptureImage(blob: Blob): Promise<DecodedCaptureImage | null> {
  const createBitmap = (
    globalThis as { createImageBitmap?: (value: Blob) => Promise<ImageBitmap> }
  ).createImageBitmap;
  if (typeof createBitmap === "function") {
    try {
      const bitmap = await createBitmap(blob);
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        release: () => bitmap.close(),
      };
    } catch {
      // Safari 部分版本对 HEIC/大图 createImageBitmap 失败，继续走 `<img>`。
    }
  }
  if (typeof document === "undefined" || typeof URL === "undefined") return null;
  const url = URL.createObjectURL(blob);
  try {
    const image = new Image();
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error("image load failed"));
      image.src = url;
    });
    if (image.naturalWidth <= 0 || image.naturalHeight <= 0) {
      URL.revokeObjectURL(url);
      return null;
    }
    return {
      source: image,
      width: image.naturalWidth,
      height: image.naturalHeight,
      release: () => URL.revokeObjectURL(url),
    };
  } catch {
    URL.revokeObjectURL(url);
    return null;
  }
}

/**
 * 抓取当前视频帧，中心裁切为 1:1 并生成 WebP File（编码不可用时回退 JPEG）。
 *
 * @param video 正在播放的 `<video>`（或结构相同的测试替身）。
 * @param options 画布工厂、最大边、压缩质量与文件名。
 * @returns 可直接交给 `features/media/upload-flow` 的文件。
 * @throws {@link CameraCaptureError} 画面未就绪、2D 上下文不可用或编码失败。
 */
export async function captureFrameFile(
  video: Pick<HTMLVideoElement, "videoWidth" | "videoHeight" | "readyState">,
  options: CaptureFrameOptions = {},
): Promise<File> {
  if (!video || video.videoWidth <= 0 || video.videoHeight <= 0 || video.readyState < 2) {
    throw new CameraCaptureError("CAMERA_NOT_READY", "相机画面还没有准备好，请稍等一秒再拍。");
  }
  const size = captureFrameSize(video.videoWidth, video.videoHeight, options.maxEdge);
  return encodeSquareImage(
    video as unknown as CanvasImageSource,
    video.videoWidth,
    video.videoHeight,
    size.width,
    options,
  );
}

/**
 * 把系统 `capture` 文件（或其它相机来源）中心裁切为 1:1 WebP（编码不可用时回退 JPEG）。
 *
 * 只保留中心方形区域，最长边不超过 2560；不拉伸、不旋转。解码失败时抛出错误，
 * 调用方可以选择保留原文件。相册文件不应调用本函数。
 *
 * @throws {@link CameraCaptureError} 图片无法解码或 WebP/JPEG 编码失败。
 */
export async function centerCropSquarePhoto(
  file: File,
  options: CapturePhotoOptions = {},
): Promise<File> {
  const loadImage = options.loadImage ?? loadBrowserCaptureImage;
  const image = await loadImage(file);
  if (!image || image.width <= 0 || image.height <= 0) {
    throw new CameraCaptureError("CAPTURE_UNSUPPORTED", "照片无法处理，请从相册选择。");
  }
  try {
    return await encodeSquareImage(
      image.source,
      image.width,
      image.height,
      Math.min(image.width, image.height, CAPTURE_MAX_EDGE),
      options,
    );
  } finally {
    image.release?.();
  }
}

/** ImageCapture 的最小结构（Safari 等浏览器可能只有部分实现）。 */
export interface ImageCaptureLike {
  takePhoto(): Promise<Blob>;
}

/** ImageCapture 工厂：测试可注入假实现。 */
export type ImageCaptureFactory = (track: MediaStreamTrack) => ImageCaptureLike | null;

/** 创建浏览器 ImageCapture；不支持时返回 null。 */
function createBrowserImageCapture(track: MediaStreamTrack): ImageCaptureLike | null {
  const ctor =
    typeof globalThis === "undefined"
      ? undefined
      : (globalThis as unknown as { ImageCapture?: new (track: MediaStreamTrack) => ImageCaptureLike })
          .ImageCapture;
  if (!ctor) return null;
  try {
    const capture = new ctor(track);
    return typeof capture.takePhoto === "function" ? capture : null;
  } catch {
    return null;
  }
}

/** 允许直接作为照片上传的 MIME（与共享契约一致，避免 ImageCapture 返回 HEIC）。 */
const CAPTURE_IMAGE_MIME = new Set<string>(UPLOAD_MIME_TYPES);

/** 拍照选项：可注入轨道、ImageCapture 工厂与 canvas 回退参数。 */
export interface CaptureCameraOptions extends CapturePhotoOptions {
  /** 当前视频轨道；`ImageCapture` 需要它生成完整照片。 */
  videoTrack?: MediaStreamTrack | null;
  /** 测试注入的 ImageCapture 工厂。 */
  createImageCapture?: ImageCaptureFactory;
}

/**
 * 拍一张真实照片：优先 `ImageCapture.takePhoto`，失败/不支持时回退 canvas 抓帧；
 * 两条路径都中心裁切为 1:1 WebP（编码不可用时回退 JPEG，由服务端统一规范化）。
 *
 * ImageCapture 能绕过视频流的分辨率限制，在 iPhone 上得到细节更完整的照片；但部分浏览器
 * 只实现了 API 外壳（调用报错）或返回 HEIC 等不可上传格式，因此必须保留 canvas 回退，
 * 且只有 MIME 在上传白名单内才接受。可接受的完整照片解码后按原始分辨率中心裁切。
 *
 * @throws {@link CameraCaptureError} 两条路径都失败时抛出可读错误。
 */
export async function captureCameraFile(
  video: Pick<HTMLVideoElement, "videoWidth" | "videoHeight" | "readyState">,
  options: CaptureCameraOptions = {},
): Promise<File> {
  const track = options.videoTrack;
  if (track) {
    const create = options.createImageCapture ?? createBrowserImageCapture;
    const capture = create(track);
    if (capture) {
      try {
        const blob = await capture.takePhoto();
        const mime = blob.type.toLowerCase();
        if (blob.size > 0 && CAPTURE_IMAGE_MIME.has(mime)) {
          const loadImage = options.loadImage ?? loadBrowserCaptureImage;
          const image = await loadImage(blob);
          if (image && image.width > 0 && image.height > 0) {
            try {
              return await encodeSquareImage(
                image.source,
                image.width,
                image.height,
                Math.min(image.width, image.height, CAPTURE_MAX_EDGE),
                options,
              );
            } finally {
              image.release?.();
            }
          }
        }
      } catch {
        // ImageCapture 有 API 但调用失败：回退视频帧，不把失败伪装成拍照成功。
      }
    }
  }
  return captureFrameFile(video, options);
}

/** 拍照错误 → 可读文案（非 {@link CameraCaptureError} 走通用降级）。 */
export function describeCaptureError(error: unknown): string {
  if (error instanceof CameraCaptureError) return error.message;
  return "照片没有拍下来，请重试或从相册选择。";
}
