/**
 * 手机 `/pair` 的应用内扫码相机：取流、二维码解码、本站校验与释放。
 *
 * 职责：在用户显式调用 `start()` 后打开后置相机，按固定间隔抽取视频帧解码二维码；
 * 识别到合法 `/pair` 凭证时先释放相机再回调页面。相机未开启前不申请权限。
 * 边界：不发起网络请求、不上传/录制视频、不把二维码原文写日志；页面跳转/授权策略由
 * 调用方决定。非本站/非 `/pair` 的二维码只显示可读提示并继续取景。
 * 依赖方向：`features/media`（取流与轨道生命周期）与 `features/catalog/barcode-decoder`
 *（二维码/条码通用解码能力）；禁止依赖页面路由或数据层。
 *
 * 关键不变量：
 * - 只在用户点击后申请摄像头；组件卸载或页面隐藏时停止全部轨道；
 * - 同一时刻最多一个扫描循环与一个在途解码帧；
 * - `onDetected` 每个成功二维码只调用一次，且调用前已停止相机。
 */
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";

import type { PairSecret } from "./pair-credentials";
import { describePairQrRejection, parsePairQrPayload } from "./pair-scan";
import {
  createQrDecoderSet,
  createScanCanvas,
  decodeBarcodeFrame,
  type BarcodeDecoder,
} from "../catalog/barcode-decoder";
import {
  attachLiveCameraStream,
  describeLiveCameraError,
  hasLiveCameraSupport,
  openLiveCameraStream,
  requestContinuousFocus,
  stopLiveCameraStream,
  type MediaDevicesLike,
} from "../media/live-camera";

/** 扫码相机状态；`idle` 表示未开启或已释放。 */
export type PairScannerStatus =
  | "idle"
  | "starting"
  | "scanning"
  | "denied"
  | "unsupported"
  | "error";

/** 扫码 hook 暴露给页面的状态与操作。 */
export interface PairScannerState {
  /** 相机/解码当前状态。 */
  status: PairScannerStatus;
  /** 可读状态或错误说明；正常取景时为 null。 */
  message: string | null;
  /** 挂到 `<video>` 的 ref。 */
  videoRef: RefObject<HTMLVideoElement | null>;
  /** 打开相机并开始扫描（必须在用户手势内调用）。 */
  start: () => Promise<void>;
  /** 停止扫描并释放所有轨道（幂等）。 */
  stop: () => void;
}

/** 扫码 hook 依赖注入点；生产调用方不传，测试注入假相机/解码器。 */
export interface PairScannerOptions {
  /** 识别到合法凭证时回调（相机已释放）。 */
  onDetected: (pair: PairSecret) => void;
  /** 当前页面 origin；默认 `window.location.origin`。 */
  origin?: string;
  /** 覆盖 `navigator.mediaDevices`（测试注入）。 */
  mediaDevices?: MediaDevicesLike | null;
  /** 取流实现（测试注入）。 */
  openStream?: (mediaDevices: MediaDevicesLike) => Promise<MediaStream>;
  /** 挂流实现（测试注入）。 */
  attachStream?: (video: HTMLVideoElement, stream: MediaStream) => Promise<void>;
  /** 解码器工厂（测试注入）。 */
  createDecoders?: () => Promise<BarcodeDecoder[]>;
  /** 帧间隔（毫秒），默认 220；过小会占满主线程。 */
  scanIntervalMs?: number;
}

/** 默认扫描间隔：约 4.5 帧/秒，兼顾识别率与手机发热。 */
const DEFAULT_SCAN_INTERVAL_MS = 220;
/** 解码帧最长边：电脑屏幕上的登录二维码在 1280px 内仍可稳定识别。 */
const SCAN_MAX_EDGE = 1280;
/** 同一拒绝提示的去重窗口（毫秒），避免每帧刷新文案。 */
const NOTICE_DEDUPE_MS = 2500;
/** 相机权限/设备失败的降级出口（不伪造识别、不自动切换系统相机）。 */
const CAMERA_FALLBACK_HINT = "改用系统相机扫描电脑屏幕上的二维码";

/** 默认解码器：原生 BarcodeDetector 优先，zxing-wasm 回退（本地 WASM 在首次调用时加载）。 */
async function createDefaultDecoders(): Promise<BarcodeDecoder[]> {
  const set = await createQrDecoderSet();
  return set.decoders;
}

/**
 * 二维码扫码相机 hook。
 *
 * @param options 回调、origin 与测试注入点。
 * @returns 相机状态、video ref 与 start/stop；`start` 只能由用户手势触发。
 */
export function usePairQrScanner(options: PairScannerOptions): PairScannerState {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const decodersRef = useRef<BarcodeDecoder[]>([]);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const sessionRef = useRef(0);
  const startingRef = useRef(false);
  const mountedRef = useRef(false);
  const noticeRef = useRef<{ text: string; at: number } | null>(null);
  const optionsRef = useRef(options);
  const [status, setStatus] = useState<PairScannerStatus>("idle");
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    optionsRef.current = options;
  }, [options]);

  /** 显示一条去重后的提示；不含二维码原文。 */
  const showNotice = useCallback((text: string) => {
    if (!mountedRef.current) return;
    const now = Date.now();
    const previous = noticeRef.current;
    if (previous && previous.text === text && now - previous.at < NOTICE_DEDUPE_MS) return;
    noticeRef.current = { text, at: now };
    setMessage(text);
  }, []);

  /** 停止循环、释放轨道并把在途 getUserMedia 结果标记为过期。 */
  const releaseCamera = useCallback((resetState: boolean) => {
    sessionRef.current += 1;
    if (timerRef.current !== null) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    stopLiveCameraStream(streamRef.current);
    streamRef.current = null;
    decodersRef.current = [];
    canvasRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    if (resetState && mountedRef.current) {
      setStatus("idle");
      setMessage("相机已关闭。");
    }
  }, []);

  /** 抽一帧并解码；合法返回凭证，否则展示去重提示并继续取景。 */
  const scanFrame = useCallback(async (): Promise<PairSecret | null> => {
    const video = videoRef.current;
    const decoders = decodersRef.current;
    if (!video || decoders.length === 0 || video.readyState < 2) return null;
    const sourceWidth = video.videoWidth;
    const sourceHeight = video.videoHeight;
    if (!sourceWidth || !sourceHeight) return null;
    const scale = Math.min(1, SCAN_MAX_EDGE / Math.max(sourceWidth, sourceHeight));
    const width = Math.max(1, Math.round(sourceWidth * scale));
    const height = Math.max(1, Math.round(sourceHeight * scale));
    let canvas = canvasRef.current;
    if (!canvas) {
      canvas = createScanCanvas(width, height);
      if (!canvas) return null;
      canvasRef.current = canvas;
    } else if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) return null;
    try {
      context.drawImage(video, 0, 0, width, height);
      const imageData = context.getImageData(0, 0, width, height);
      const detected = await decodeBarcodeFrame(
        { source: canvas as unknown as CanvasImageSource, imageData },
        decoders,
      );
      if (!detected) return null;
      const origin =
        optionsRef.current.origin ??
        (typeof window === "undefined" ? "" : window.location.origin);
      const parsed = parsePairQrPayload(detected.rawValue, origin);
      if (!parsed.ok) {
        showNotice(describePairQrRejection(parsed.reason));
        return null;
      }
      return parsed.pair;
    } catch {
      // 单帧 drawImage/getImageData 失败（首帧/上下文丢失）不改变相机状态。
      return null;
    }
  }, [showNotice]);

  const start = useCallback(async () => {
    if (startingRef.current) return;
    const mediaDevices =
      options.mediaDevices !== undefined
        ? options.mediaDevices
        : typeof navigator === "undefined"
          ? undefined
          : navigator.mediaDevices;
    if (!hasLiveCameraSupport(mediaDevices)) {
      setStatus("unsupported");
      setMessage(
        "当前浏览器不支持应用内相机。请用系统相机扫描电脑屏幕上的二维码。",
      );
      return;
    }
    if (typeof window !== "undefined" && window.isSecureContext === false) {
      setStatus("unsupported");
      setMessage("应用内相机需要在正式网址下使用。请用系统相机扫描电脑屏幕上的二维码。");
      return;
    }
    startingRef.current = true;
    releaseCamera(false);
    const session = sessionRef.current + 1;
    sessionRef.current = session;
    setStatus("starting");
    setMessage("正在打开相机…");
    try {
      const openStream = options.openStream ?? openLiveCameraStream;
      const createDecoders = options.createDecoders ?? createDefaultDecoders;
      // 权限弹窗与解码器准备并行：扫码 JS 胶水已预取，这里并行等待本地 WASM 加载。
      const [stream, decoders] = await Promise.all([
        openStream(mediaDevices as MediaDevicesLike),
        createDecoders(),
      ]);
      if (session !== sessionRef.current) {
        stopLiveCameraStream(stream);
        return;
      }
      if (decoders.length === 0) {
        stopLiveCameraStream(stream);
        setStatus("error");
        setMessage("当前浏览器无法识别二维码。请用系统相机扫描电脑屏幕上的二维码。");
        return;
      }
      streamRef.current = stream;
      decodersRef.current = decoders;
      const video = videoRef.current;
      if (!video) {
        releaseCamera(false);
        setStatus("error");
        setMessage("相机画面没有准备好，请重试。");
        return;
      }
      const attach = options.attachStream ?? attachLiveCameraStream;
      await attach(video, stream);
      if (session !== sessionRef.current) {
        stopLiveCameraStream(stream);
        return;
      }
      await requestContinuousFocus(stream);
      setStatus("scanning");
      setMessage("把电脑屏幕上的二维码放入取景框。");
      const interval = Math.max(50, options.scanIntervalMs ?? DEFAULT_SCAN_INTERVAL_MS);
      let busy = false;
      timerRef.current = setInterval(() => {
        if (session !== sessionRef.current || busy) return;
        busy = true;
        void scanFrame()
          .then((pair) => {
            if (!pair || session !== sessionRef.current) return;
            // 先释放相机再回调：页面跳转/状态切换期间不残留轨道。
            releaseCamera(false);
            optionsRef.current.onDetected(pair);
          })
          .catch(() => {
            // 单帧失败属于常态，下一帧继续。
          })
          .finally(() => {
            busy = false;
          });
      }, interval);
    } catch (error) {
      if (session !== sessionRef.current) return;
      const camera = describeLiveCameraError(error, CAMERA_FALLBACK_HINT);
      releaseCamera(false);
      setStatus(camera.status === "active" ? "error" : camera.status);
      setMessage(camera.message);
    } finally {
      startingRef.current = false;
    }
  }, [releaseCamera, scanFrame]);

  const stop = useCallback(() => {
    startingRef.current = false;
    releaseCamera(true);
  }, [releaseCamera]);

  // 挂载标记用于避免卸载清理里 setState；卸载时必须释放轨道。
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      releaseCamera(false);
    };
  }, [releaseCamera]);

  // 页面隐藏（切后台/锁屏）立即释放摄像头，回来后由用户再次点击启动。
  useEffect(() => {
    if (typeof document === "undefined") return;
    const onVisibilityChange = () => {
      if (document.visibilityState !== "hidden") return;
      releaseCamera(false);
      if (mountedRef.current) {
        setStatus("idle");
        setMessage("页面已切到后台，相机已关闭；返回后点「继续扫码」。");
      }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => document.removeEventListener("visibilitychange", onVisibilityChange);
  }, [releaseCamera]);

  return { status, message, videoRef, start, stop };
}
