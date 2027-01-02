/**
 * 扫码相机与实时条码识别（平台能力层）。
 *
 * 真实相机是唯一画面来源：没有 getUserMedia / 权限被拒 / 设备不可用时给出可读原因并
 * 保留手动输入，不渲染演示包装或伪造识别结果。打开相机后持续取景，只裁取扫描框
 * （ROI）做解码：先走浏览器 BarcodeDetector，失败再走 zxing-wasm 回退；识别成功立即停止
 * 扫描、触发震动/提示音，并把规范化条码与本地制式交给页面打开「条码商品」对话框。
 *
 * 边界：本模块只负责取流、轨道清理、ROI 解码、节流/去重与成功回调，不发起商品目录
 * 查询，也不决定对话框状态；拍照识图由添加物品流程单独负责。
 */
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import {
  normalizeBarcode,
  validateBarcode,
  type BarcodeFormat,
  type BarcodeValidationSuccess,
} from "@guiwei/shared/pure";

import {
  attachLiveCameraStream,
  describeLiveCameraError,
  hasLiveCameraSupport,
  openLiveCameraStream,
  readLiveCameraInfo,
  requestContinuousFocus,
  setCameraTorch,
  stopLiveCameraStream,
  type CameraState,
  type LiveCameraInfo,
  type MediaDevicesLike,
} from "../media/live-camera";
import {
  createBarcodeDecoderSet,
  createScanCanvas,
  decodeBarcodeFrame,
  type BarcodeDecoder,
  type DecodedBarcode,
} from "./barcode-decoder";
import { notifyBarcodeRecognized } from "./scan-feedback";
import { createBarcodeDedupe, createScanLoop, type ScanLoop } from "./scan-loop";
import { sourceRoiForViewport } from "./scan-region";

export type { CameraState, CameraStatus, MediaDevicesLike } from "../media/live-camera";
export { buildCameraConstraints } from "../media/live-camera";
export type {
  CameraConstraintOptions,
  CameraVideoConstraints,
} from "../media/live-camera";

/** 浏览器是否具备相机取景能力。 */
export const hasCameraSupport = hasLiveCameraSupport;

/** 打开后置相机流；调用方负责在离开页面时停止所有轨道。 */
export const openCameraStream = openLiveCameraStream;

/** 停止相机流的所有轨道（幂等）。 */
export const stopCameraStream = stopLiveCameraStream;

/** 把 getUserMedia 失败映射为扫码页可读状态；不伪造「正在识别」。 */
export function describeCameraError(error: unknown): CameraState {
  return describeLiveCameraError(error, "手动输入条码");
}

/** 条码识别器状态：loading 准备中，native 原生快路径，fallback zxing-wasm，unavailable 不可用。 */
export type DecoderStatus = "loading" | "native" | "fallback" | "unavailable";

/** 扫码命中结果：查询值、展示值与本地制式。 */
export interface ScannedBarcode {
  /** 规范化查询值；UPC-A / UPC-E 已补 0 为 13 位。 */
  barcode: string;
  /** 本地校验识别出的制式。 */
  format: BarcodeFormat;
  /** 供条码重绘与人工核对的数字；UPC-A 12 位、UPC-E 8 位。 */
  displayBarcode: string;
}

/**
 * 把共享条码校验结果转成扫码页展示口径。
 *
 * UPC-A / UPC-E 的查询值会被规范化成 13 位，但图形与人工核对仍使用用户看到的
 * 12 / 8 位数字；原始输入位数异常时退回 EAN-13 展示，避免出现无图。
 *
 * @param validation `validateBarcode` 的成功结果。
 * @returns 查询值、制式与展示数字。
 */
export function scannedBarcodeFromValidation(
  validation: BarcodeValidationSuccess,
): ScannedBarcode {
  const digits = normalizeBarcode(validation.original);
  if (validation.format === "upca" && digits.length === 12) {
    return { barcode: validation.normalized, format: validation.format, displayBarcode: digits };
  }
  if (validation.format === "upce" && digits.length === 8) {
    return { barcode: validation.normalized, format: validation.format, displayBarcode: digits };
  }
  return {
    barcode: validation.normalized,
    format: "ean13",
    displayBarcode: validation.normalized,
  };
}

/** 手电筒状态。 */
export interface ScannerTorchState {
  /** 轨道是否声明支持手电筒；不支持时不渲染开关。 */
  supported: boolean;
  /** 是否已打开。 */
  on: boolean;
  /** 切换请求进行中。 */
  busy: boolean;
}

/** `useCameraScanner` 返回值。 */
export interface CameraScannerResult {
  /** 相机生命周期状态与可读说明。 */
  camera: CameraState;
  /** 挂到 `<video>` 的 ref。 */
  videoRef: RefObject<HTMLVideoElement | null>;
  /** 实际分辨率/对焦模式；相机未开启时为 null。 */
  info: LiveCameraInfo | null;
  /** 解码器可用性（含原生/回退模式）。 */
  decoderStatus: DecoderStatus;
  /** 非商品码/解码器不可用等可读提示；正常状态为 null。 */
  notice: string | null;
  /** 手电筒状态。 */
  torch: ScannerTorchState;
  /** 重新打开相机（权限/占用失败后的重试）。 */
  retry: () => Promise<void>;
  /** 切换手电筒；不支持时为空操作并把开关隐藏。 */
  toggleTorch: () => Promise<void>;
}

/** 初始相机状态。 */
function initialCameraState(): CameraState {
  return hasCameraSupport()
    ? { status: "idle", message: "正在准备相机…" }
    : { status: "unsupported", message: "当前浏览器不支持相机取景，请手动输入条码。" };
}

/** 把非商品码格式化为可读提示（不复述整段二维码内容）。 */
function describeUnsupportedBarcode(detected: DecodedBarcode): string {
  const raw = detected.rawValue;
  const preview = raw.length > 24 ? `${raw.slice(0, 24)}…` : raw;
  return `识别到${detected.format ?? "条码"}「${preview}」，但它不是可查询的商品条码（EAN-13/UPC-A/EAN-8/UPC-E）。`;
}

/**
 * 相机取景 + 实时扫码 hook。
 *
 * @param enabled 是否开启相机（打开对话框或手动输入时传 false）。
 * @param onDetected 识别到合法商品条码时回调（已做校验与规范化，并带本地制式）。
 */
export function useCameraScanner(
  enabled: boolean,
  onDetected: (scan: ScannedBarcode) => void,
): CameraScannerResult {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const decodersRef = useRef<BarcodeDecoder[]>([]);
  const loopRef = useRef<ScanLoop | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const sessionRef = useRef(0);
  /** 最近一帧通过校验的展示口径；扫码循环只传字符串，回调时与它配对。 */
  const lastDetectionRef = useRef<ScannedBarcode | null>(null);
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

  /** 停止扫描、释放轨道并让在途的 getUserMedia 结果失效。 */
  const stopCamera = useCallback(() => {
    sessionRef.current += 1;
    loopRef.current?.stop();
    loopRef.current = null;
    stopCameraStream(streamRef.current);
    streamRef.current = null;
    decodersRef.current = [];
    if (videoRef.current) videoRef.current.srcObject = null;
    setInfo(null);
    setNotice(null);
    setTorch({ supported: false, on: false, busy: false });
  }, []);

  /** 取一帧扫描框并解码；返回校验/规范化后的商品条码。 */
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
      if (!detected) return null;
      const validation = validateBarcode(detected.rawValue);
      if (!validation.ok) {
        // 识别到二维码/Code 128 但内容不是商品条码：给出可读提示，继续取景。
        if (noticeDedupeRef.current.accept(detected.rawValue)) {
          setNotice(describeUnsupportedBarcode(detected));
        }
        return null;
      }
      setNotice(null);
      lastDetectionRef.current = scannedBarcodeFromValidation(validation);
      return validation.normalized;
    } catch {
      // 单帧 drawImage/getImageData 失败（首帧/上下文丢失）不改变相机状态。
      return null;
    }
  }, []);

  /** 识别成功：先反馈，再把规范化条码与本地制式交给页面。 */
  const handleDetected = useCallback((barcode: string) => {
    const detail = lastDetectionRef.current;
    lastDetectionRef.current = null;
    notifyBarcodeRecognized();
    callbackRef.current(
      detail?.barcode === barcode
        ? detail
        : {
            barcode,
            format: barcode.length === 8 ? "ean8" : "ean13",
            displayBarcode: barcode,
          },
    );
  }, []);

  const start = useCallback(async () => {
    const mediaDevices =
      typeof navigator === "undefined" ? undefined : navigator.mediaDevices;
    if (!hasCameraSupport(mediaDevices)) {
      setCamera({ status: "unsupported", message: "当前浏览器不支持相机取景，请手动输入条码。" });
      setDecoderStatus("unavailable");
      return;
    }
    stopCamera();
    const session = sessionRef.current + 1;
    sessionRef.current = session;
    setDecoderStatus("loading");
    setCamera({ status: "starting", message: "正在打开相机…" });
    try {
      const stream = await openCameraStream(mediaDevices as MediaDevicesLike);
      if (session !== sessionRef.current) {
        stopCameraStream(stream);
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
        stopCameraStream(stream);
        return;
      }
      setCamera({ status: "active", message: "相机已开启，请将条码放入框内。" });
      const pipeline = await createBarcodeDecoderSet();
      if (session !== sessionRef.current) return;
      decodersRef.current = pipeline.decoders;
      if (pipeline.decoders.length === 0) {
        setDecoderStatus("unavailable");
        setNotice("当前浏览器无法自动识别条码，请手动输入条码或直接填写物品。");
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
    // 切换期间离开取景/关闭相机时不再回写状态，避免结果页残留手电筒按钮。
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
      setNotice("这台设备或浏览器不支持手电筒，可以靠近光源或手动输入条码。");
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
