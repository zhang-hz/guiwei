/**
 * 标签二维码取景与识别（共享扫描器能力）。
 *
 * 职责：相机取流、ROI 解码、节流/去重与成功回调；识别优先 `BarcodeDetector`，
 * 回退 zxing-wasm。与商品条码 `/scan` 共享底层能力，但业务语义独立：
 * 本模块只把二维码原文交给 `/scan/code`，由页面做本地预检与 resolve。
 *
 * 边界：
 * - 不解析业务、不发请求、不决定结果卡；不保留扫描历史、不读相册；
 * - 相机生命周期由 `enabled` 控制，页面隐藏/路由离开时释放轨道；
 * - 底层取流/解码原语目前位于 `features/catalog`（`media/live-camera`、
 *   `catalog/barcode-decoder`、`catalog/scan-loop`），待共享扫描器抽取时整体迁入本模块。
 *
 * 依赖方向：本模块 → `features/media/live-camera`、`features/catalog` 的取流/解码原语；
 * 禁止依赖页面与数据层。
 *
 * 关键不变量：
 * - 单帧在途（上一帧未完成时跳过）；同一原文 1.5s 内只回调一次；
 * - 识别成功立即停相机；`enabled=false` 或卸载时释放所有轨道。
 */
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";

import {
  attachLiveCameraStream,
  hasLiveCameraSupport,
  openLiveCameraStream,
  readLiveCameraInfo,
  requestContinuousFocus,
  setCameraTorch,
  stopLiveCameraStream,
  formatLiveCameraInfo,
  type CameraState,
  type LiveCameraInfo,
  type MediaDevicesLike,
} from "../media/live-camera";
import {
  createQrDecoderSet,
  createScanCanvas,
  decodeBarcodeFrame,
  type BarcodeDecoder,
} from "../catalog/barcode-decoder";
import { notifyBarcodeRecognized } from "../catalog/scan-feedback";
import { createBarcodeDedupe, createScanLoop, type ScanLoop } from "../catalog/scan-loop";
import {
  describeCameraError,
  type DecoderStatus,
  type ScannerTorchState,
} from "../catalog/scan-camera";
import { sourceRoiForViewport } from "../catalog/scan-region";

/** 二维码识别器状态。 */
export type { DecoderStatus, ScannerTorchState };

/** `useQrScanner` 返回值。 */
export interface QrScannerResult {
  /** 相机生命周期状态与可读说明。 */
  camera: CameraState;
  /** 挂到 `<video>` 的 ref。 */
  videoRef: RefObject<HTMLVideoElement | null>;
  /** 实际分辨率/对焦模式；相机未开启时为 null。 */
  info: LiveCameraInfo | null;
  /** 解码器可用性。 */
  decoderStatus: DecoderStatus;
  /** 解码器不可用等可读提示；正常为 null。 */
  notice: string | null;
  /** 手电筒状态。 */
  torch: ScannerTorchState;
  /** 重新打开相机。 */
  retry: () => Promise<void>;
  /** 切换手电筒；不支持时为空操作并把开关隐藏。 */
  toggleTorch: () => Promise<void>;
}

/** 相机能力探测：无 getUserMedia 视为不支持。 */
function initialCameraState(): CameraState {
  return hasLiveCameraSupport()
    ? { status: "idle", message: "正在准备相机…" }
    : { status: "unsupported", message: "当前浏览器不支持相机取景，请手动输入标签码。" };
}

/**
 * 二维码相机扫描 hook。
 *
 * @param enabled 是否开启相机；离开取景/切到结果时传 false。
 * @param onDetected 识别到二维码原文时回调（回调前相机已停止）。
 */
export function useQrScanner(enabled: boolean, onDetected: (raw: string) => void): QrScannerResult {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const decodersRef = useRef<BarcodeDecoder[]>([]);
  const loopRef = useRef<ScanLoop | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const sessionRef = useRef(0);
  const callbackRef = useRef(onDetected);
  useEffect(() => {
    callbackRef.current = onDetected;
  }, [onDetected]);
  const noticeDedupeRef = useRef(createBarcodeDedupe());
  const [camera, setCamera] = useState<CameraState>(initialCameraState);
  const [info, setInfo] = useState<LiveCameraInfo | null>(null);
  const [decoderStatus, setDecoderStatus] = useState<DecoderStatus>("loading");
  const [notice, setNotice] = useState<string | null>(null);
  const [torch, setTorch] = useState<ScannerTorchState>({
    supported: false,
    on: false,
    busy: false,
  });

  const stopCamera = useCallback(() => {
    sessionRef.current += 1;
    loopRef.current?.stop();
    loopRef.current = null;
    stopLiveCameraStream(streamRef.current);
    streamRef.current = null;
    decodersRef.current = [];
    if (videoRef.current) videoRef.current.srcObject = null;
    setInfo(null);
    setNotice(null);
    setTorch({ supported: false, on: false, busy: false });
  }, []);

  /** 取一帧扫描框并解码，返回二维码原文。 */
  const scanFrame = useCallback(async (): Promise<string | null> => {
    const video = videoRef.current;
    const decoders = decodersRef.current;
    if (!video || decoders.length === 0 || video.readyState < 2) return null;
    if (!video.videoWidth || !video.videoHeight) return null;
    const roi = sourceRoiForViewport(
      video.videoWidth,
      video.videoHeight,
      video.clientWidth,
      video.clientHeight,
    );
    let canvas = canvasRef.current;
    if (!canvas) {
      canvas = createScanCanvas(roi.width, roi.height);
      if (!canvas) return null;
      canvasRef.current = canvas;
    } else if (canvas.width !== roi.width || canvas.height !== roi.height) {
      canvas.width = roi.width;
      canvas.height = roi.height;
    }
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) return null;
    try {
      context.drawImage(video, roi.x, roi.y, roi.width, roi.height, 0, 0, roi.width, roi.height);
      const imageData = context.getImageData(0, 0, roi.width, roi.height);
      const detected = await decodeBarcodeFrame(
        { source: canvas as unknown as CanvasImageSource, imageData },
        decoders,
      );
      return detected?.rawValue ?? null;
    } catch {
      // 单帧 drawImage/getImageData 失败（首帧/上下文丢失）不改变相机状态。
      return null;
    }
  }, []);

  const handleDetected = useCallback((raw: string) => {
    notifyBarcodeRecognized();
    callbackRef.current(raw);
  }, []);

  const start = useCallback(async () => {
    const mediaDevices = typeof navigator === "undefined" ? undefined : navigator.mediaDevices;
    if (!hasLiveCameraSupport(mediaDevices)) {
      setCamera({ status: "unsupported", message: "当前浏览器不支持相机取景，请手动输入标签码。" });
      setDecoderStatus("unavailable");
      return;
    }
    stopCamera();
    const session = sessionRef.current + 1;
    sessionRef.current = session;
    setDecoderStatus("loading");
    setCamera({ status: "starting", message: "正在打开相机…" });
    try {
      const stream = await openLiveCameraStream(mediaDevices as MediaDevicesLike);
      if (session !== sessionRef.current) {
        stopLiveCameraStream(stream);
        return;
      }
      streamRef.current = stream;
      const cameraInfo = readLiveCameraInfo(stream);
      setInfo(cameraInfo);
      setTorch({ supported: cameraInfo.torchSupported, on: false, busy: false });
      const video = videoRef.current;
      if (video) await attachLiveCameraStream(video, stream);
      await requestContinuousFocus(stream);
      if (session !== sessionRef.current) {
        stopLiveCameraStream(stream);
        return;
      }
      setCamera({ status: "active", message: "相机已开启，请将标签二维码放入框内。" });
      const pipeline = await createQrDecoderSet();
      if (session !== sessionRef.current) return;
      decodersRef.current = pipeline.decoders;
      if (pipeline.decoders.length === 0) {
        setDecoderStatus("unavailable");
        setNotice("当前浏览器无法自动识别二维码，请手动输入标签码。");
        return;
      }
      setDecoderStatus(pipeline.hasNative ? "native" : "fallback");
      noticeDedupeRef.current.reset();
      const loop = createScanLoop({ scanOnce: scanFrame, onDetected: handleDetected });
      loopRef.current = loop;
      loop.start();
    } catch (error) {
      if (session !== sessionRef.current) return;
      stopCamera();
      setCamera(describeCameraError(error));
      setDecoderStatus("unavailable");
    }
  }, [handleDetected, scanFrame, stopCamera]);

  const toggleTorch = useCallback(async () => {
    const stream = streamRef.current;
    if (!stream) return;
    const next = !torch.on;
    setTorch((current) => ({ ...current, busy: true }));
    const result = await setCameraTorch(stream, next);
    if (streamRef.current !== stream) return;
    if (result === "applied") {
      setTorch({ supported: true, on: next, busy: false });
      setCamera((current) => ({
        ...current,
        message: next ? "手电筒已打开，正在补光。" : "手电筒已关闭。",
      }));
      return;
    }
    if (result === "unsupported") {
      setTorch({ supported: false, on: false, busy: false });
      setNotice("这台设备或浏览器不支持手电筒，可以靠近光源或手动输入标签码。");
      return;
    }
    setTorch((current) => ({ ...current, busy: false }));
    setNotice("手电筒没有切换成功，请重试。");
  }, [torch.on]);

  useEffect(() => {
    if (!enabled) {
      stopCamera();
      return;
    }
    void start();
    return stopCamera;
  }, [enabled, start, stopCamera]);

  return {
    camera,
    videoRef,
    info,
    decoderStatus,
    notice,
    torch,
    retry: start,
    toggleTorch,
  };
}

/** 相机实况摘要（分辨率/对焦），供取景页副标题使用。 */
export function qrScannerInfoText(info: LiveCameraInfo | null): string | null {
  return info ? formatLiveCameraInfo(info) : null;
}
