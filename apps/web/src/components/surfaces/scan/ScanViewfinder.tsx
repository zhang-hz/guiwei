/**
 * 扫码取景框（视觉例外域组件）。
 *
 * 职责：渲染取景框、四角标记、扫描线与状态条、相机画面与相机不可用说明；
 * 视觉全部来自 `ScanHud.module.css`。相机视频流由页面的 `useCameraScanner` 持有，
 * 这里只挂 ref 与数据属性。
 *
 * 边界：不启动/停止相机、不做条码识别与目录查询；状态文案由页面归纳后传入。
 *
 * 依赖方向：components → lib/icons；不导入 screens、features 或数据层。
 *
 * 关键不变量：
 * - `data-testid="scan-camera-video"` / `scan-camera-status` / `scan-camera-retry` 是自动化锚点；
 * - 相机不可用时给出可读原因与重试动作，手动输入出口由页面底部操作区保证；
 * - 条码商品对话框打开时隐藏扫描线与状态条（由 Module 的 `[data-stage="dialog"]` 规则承接）。
 */
import type { RefObject } from "react";

import { Icon } from "../../../lib/icons";

import styles from "./ScanHud.module.css";

/** 相机生命周期状态；与 `features/media/live-camera` 的 CameraStatus 同构（components 不反向依赖 feature 类型）。 */
export type ScanCameraStatus =
  | "idle"
  | "starting"
  | "active"
  | "denied"
  | "unsupported"
  | "error";

export interface ScanViewfinderProps {
  /** 页面持有的视频元素引用。 */
  videoRef: RefObject<HTMLVideoElement | null>;
  /** 相机生命周期状态。 */
  cameraStatus: ScanCameraStatus;
  /** 相机不可用原因（`cameraStatus !== "active"` 时展示）。 */
  cameraMessage: string;
  /** 条码解码器状态；仅写入 video 的 `data-decoder` 供样式/自动化读取。 */
  decoderStatus: string;
  /** 取景框状态条文案（页面按相机/识别阶段归纳）。 */
  statusText: string;
  /** 取景框底部说明文案。 */
  captionText: string;
  /** 目录解析中：状态点转为暖色。 */
  resolving: boolean;
  /** 重试打开相机（权限拒绝/设备不可用后的显式动作）。 */
  onRetryCamera: () => void;
}

/**
 * 渲染扫码取景框。
 *
 * @param props 见 {@link ScanViewfinderProps}。
 * @returns 取景框 `<div>`；相机画面与状态说明在同一容器内绝对定位。
 */
export function ScanViewfinder({
  videoRef,
  cameraStatus,
  cameraMessage,
  decoderStatus,
  statusText,
  captionText,
  resolving,
  onRetryCamera,
}: ScanViewfinderProps) {
  const cameraUnavailable = cameraStatus !== "active";
  const canRetry = cameraStatus === "denied" || cameraStatus === "error";
  return (
    <div className={`scan-frame ${styles.frame}`}>
      <span className={`${styles.corner} ${styles.cornerTl}`} />
      <span className={`${styles.corner} ${styles.cornerTr}`} />
      <span className={`${styles.corner} ${styles.cornerBl}`} />
      <span className={`${styles.corner} ${styles.cornerBr}`} />
      <div className={styles.frameGlow} aria-hidden="true" />
      <video
        ref={videoRef}
        className={`scan-camera ${styles.camera}`}
        data-testid="scan-camera-video"
        data-status={cameraStatus}
        data-decoder={decoderStatus}
        muted
        playsInline
        autoPlay
        aria-label="相机取景画面"
      />
      <div className={`scan-roi ${styles.roi}`} data-testid="scan-roi" aria-hidden="true" />
      {cameraUnavailable && (
        <div
          className={styles.cameraNote}
          data-testid="scan-camera-status"
          data-status={cameraStatus}
        >
          <Icon name={cameraStatus === "starting" ? "scan" : "shield"} size={30} strokeWidth={1.5} />
          <span>{cameraMessage}</span>
          {canRetry && (
            <button
              type="button"
              className={`${styles.retry} ${styles.retryGhost}`}
              onClick={onRetryCamera}
              data-testid="scan-camera-retry"
            >
              重试相机
            </button>
          )}
        </div>
      )}
      <div className={styles.laser} aria-hidden="true" />
      <div className={styles.status}>
        <span className={styles.dot} data-warm={resolving ? "1" : "0"} />
        {statusText}
      </div>
      <span className={styles.caption}>{captionText}</span>
    </div>
  );
}
