/**
 * 物品拍摄：真实 getUserMedia 取景 + canvas 抓帧。
 *
 * 与扫码取景共用同一套相机能力，但产物是上传用的照片文件。真实相机不可用时
 * 展示可读原因，并保留「系统相机」「相册」「手动填写」三个真实出口；
 * 快门只有在视频真正播放（`status=active`）时才可点，拍照失败不进入上传/识别。
 * 取景视口为居中 1:1，视频以 cover 居中显示；它对应最终照片的中心方形裁切。
 *
 * 视觉归属：取景壳层与状态说明在 `components/screens/AddCameraStage.module.css`
 * （与识别阶段共用），本组件不携带独立样式文件。相机取景属视觉例外域，
 * 自绘控件（顶栏圆形动作/快门/侧栏动作）是例外域内的封闭视觉。
 */
import { useCallback, useEffect, useRef, useState } from "react";

import { Icon } from "../../lib/icons";
import { Button } from "../../components/ui";
import {
  CameraCaptureError,
  attachLiveCameraStream,
  captureCameraFile,
  describeCaptureError,
  describeLiveCameraError,
  formatLiveCameraInfo,
  hasLiveCameraSupport,
  openLiveCameraStream,
  readLiveCameraInfo,
  requestContinuousFocus,
  stopLiveCameraStream,
  type CameraState,
  type LiveCameraInfo,
  type MediaDevicesLike,
} from "./live-camera";
import styles from "../../components/screens/AddCameraStage.module.css";

/** 拍摄阶段组件属性。 */
export interface CameraCaptureProps {
  /** 真实照片文件；页面负责上传与识别。 */
  onCapture: (file: File) => void;
  /** 相册选择（真实文件选择器）。 */
  onAlbum: () => void;
  /** 手动填写。 */
  onManual: () => void;
  /** 关闭相机。 */
  onClose: () => void;
  /** 系统相机兜底（`<input capture>`）；真实相机不可用时展示。 */
  onNativeCamera?: () => void;
  /** 取景提示文案。 */
  hint?: string;
}

/** 物品拍摄取景组件。 */
export function CameraCapture({
  onCapture,
  onAlbum,
  onManual,
  onClose,
  onNativeCamera,
  hint = "把物品放进框内，拍摄后会自动识别",
}: CameraCaptureProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const sessionRef = useRef(0);
  const [camera, setCamera] = useState<CameraState>(() =>
    hasLiveCameraSupport()
      ? { status: "idle", message: "正在准备相机…" }
      : { status: "unsupported", message: "当前浏览器不支持相机取景，可从相册选择或手动填写。" },
  );
  const [info, setInfo] = useState<LiveCameraInfo | null>(null);
  const [captureError, setCaptureError] = useState<string | null>(null);
  const [capturing, setCapturing] = useState(false);

  const stop = useCallback(() => {
    sessionRef.current += 1;
    stopLiveCameraStream(streamRef.current);
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setInfo(null);
  }, []);

  const start = useCallback(async () => {
    const mediaDevices =
      typeof navigator === "undefined" ? undefined : navigator.mediaDevices;
    if (!hasLiveCameraSupport(mediaDevices)) {
      setCamera({
        status: "unsupported",
        message: "当前浏览器不支持相机取景，可从相册选择或手动填写。",
      });
      return;
    }
    const session = sessionRef.current + 1;
    sessionRef.current = session;
    setCamera({ status: "starting", message: "正在打开相机…" });
    setCaptureError(null);
    try {
      const stream = await openLiveCameraStream(mediaDevices as MediaDevicesLike);
      if (session !== sessionRef.current) {
        stopLiveCameraStream(stream);
        return;
      }
      streamRef.current = stream;
      setInfo(readLiveCameraInfo(stream));
      const video = videoRef.current;
      if (video) {
        // 等 canplay 再放行快门：避免把首帧黑屏/失焦画面抓成照片。
        await attachLiveCameraStream(video, stream);
      }
      await requestContinuousFocus(stream);
      if (session !== sessionRef.current) {
        stopLiveCameraStream(stream);
        return;
      }
      setCamera({ status: "active", message: "相机已开启，可以拍照。" });
    } catch (error) {
      if (session !== sessionRef.current) return;
      stop();
      setCamera(describeLiveCameraError(error));
    }
  }, [stop]);

  useEffect(() => {
    void start();
    return stop;
  }, [start, stop]);

  const capture = async () => {
    const video = videoRef.current;
    if (!video || camera.status !== "active") {
      setCaptureError("相机还没有准备好，请稍等一秒再拍。");
      return;
    }
    setCapturing(true);
    setCaptureError(null);
    try {
      // 优先 ImageCapture.takePhoto（完整照片更清晰）；不可用时内部回退 canvas 帧。
      const file = await captureCameraFile(video, {
        videoTrack: streamRef.current?.getVideoTracks()[0] ?? null,
      });
      onCapture(file);
    } catch (error) {
      setCaptureError(
        error instanceof CameraCaptureError
          ? error.message
          : describeCaptureError(error),
      );
    } finally {
      setCapturing(false);
    }
  };

  const unavailable = camera.status !== "active";
  const permissionFailed = camera.status === "denied" || camera.status === "error";

  return (
    <div
      className={styles.stage}
      data-testid="add-camera-live"
      data-status={camera.status}
    >
      <div className={styles.stageBg} />
      <header className={styles.top}>
        <button className={styles.camBtn} onClick={onClose} aria-label="关闭相机">
          <Icon name="close" size={19} strokeWidth={2.2} />
        </button>
        <span className={styles.topTitle}>拍摄物品</span>
        <button className={styles.camBtn} onClick={onAlbum} aria-label="从相册选择">
          <Icon name="image" size={18} strokeWidth={1.8} />
        </button>
      </header>

      <div className={`${styles.frame} ${styles.liveFrame}`}>
        <div className={styles.viewfinder} data-testid="add-camera-viewfinder">
          <video
            ref={videoRef}
            className={styles.liveVideo}
            data-testid="add-camera-video"
            data-status={camera.status}
            autoPlay
            muted
            playsInline
            aria-label="相机取景画面"
          />
          <span className={`${styles.corner} ${styles.cornerTl}`} />
          <span className={`${styles.corner} ${styles.cornerTr}`} />
          <span className={`${styles.corner} ${styles.cornerBl}`} />
          <span className={`${styles.corner} ${styles.cornerBr}`} />
        </div>
        {unavailable && (
          <div
            className={styles.liveNote}
            role="status"
            data-testid="add-camera-status"
            data-status={camera.status}
          >
            <Icon name={camera.status === "starting" ? "camera" : "shield"} size={30} strokeWidth={1.5} />
            <span>{camera.message}</span>
            <div className={styles.liveActions}>
              {(permissionFailed || camera.status === "unsupported") && (
                <Button variant="ghost" size="sm" onClick={() => void start()} testId="add-camera-retry">
                  重试相机
                </Button>
              )}
              {onNativeCamera && (
                <Button variant="ghost" size="sm" onClick={onNativeCamera} testId="add-camera-native">
                  使用系统相机
                </Button>
              )}
              <Button variant="ghost" size="sm" onClick={onAlbum} testId="add-camera-album-fallback">
                从相册选择
              </Button>
            </div>
          </div>
        )}
        {captureError && (
          <p className={styles.liveError} role="alert" data-testid="add-camera-error">
            {captureError}
          </p>
        )}
        {info && camera.status === "active" && (
          <span className={styles.liveMeta} data-testid="add-camera-meta">
            {formatLiveCameraInfo(info)}
          </span>
        )}
        <span className={styles.frameHint}>
          {camera.status === "active" ? hint : "相机不可用也可以继续"}
        </span>
      </div>

      <div className={styles.controls}>
        <button className={styles.side} onClick={onManual} data-testid="add-camera-manual">
          <Icon name="pencil" size={20} strokeWidth={1.8} />
          <span>手动填写</span>
        </button>
        <button
          className={styles.shutter}
          onClick={() => void capture()}
          aria-label="拍照"
          disabled={unavailable || capturing}
          data-testid="add-shutter"
        >
          <span className={styles.shutterInner} />
        </button>
        <button className={styles.side} onClick={onAlbum} data-testid="add-camera-album">
          <Icon name="image" size={20} strokeWidth={1.8} />
          <span>相册</span>
        </button>
      </div>
    </div>
  );
}
