/**
 * 添加物品页的四个整屏阶段视图（相机 / 识别中 / 识别失败 / 成功）。
 *
 * 职责：把阶段的视觉与回调装配从 `screens/AddItem` 抽出，让页面文件只负责状态机与命令；
 * 每个视图仍复用既有 feature 组件（`CameraCapture` / `RecognizingStage` /
 * `RecognitionFailure` / `SuccessStage`），不复制取景或结果页结构。
 *
 * 边界：不持有状态、不发起请求；相机权限与上传/识别状态机在页面与 feature hook 中。
 * 成功页的直接绑定 Sheet 由成功阶段组件内部完成，本文件只转发刚创建的 item DTO。
 */
import type { ItemDTO } from "@guiwei/shared";

import type { Item } from "../../../data/model";
import type { RecognizeOutcome } from "../../ai/recognize";
import { RecognitionFailure } from "../../ai/RecognitionNotice";
import { CameraCapture } from "../../media/CameraCapture";
import { RecognizingStage, SuccessStage } from "./AddStages";

/** 相机取景阶段。 */
export function AddCameraStage({
  hint,
  onCapture,
  onClose,
  onManual,
  onAlbum,
  onNativeCamera,
}: {
  hint: string;
  onCapture: (file: File) => void;
  onClose: () => void;
  onManual: () => void;
  onAlbum: () => void;
  onNativeCamera: () => void;
}) {
  return (
    <CameraCapture
      hint={hint}
      onCapture={onCapture}
      onClose={onClose}
      onManual={onManual}
      onAlbum={onAlbum}
      onNativeCamera={onNativeCamera}
    />
  );
}

/** 上传/识别中阶段。 */
export function AddRecognizingStage({
  draftItem,
  progress,
  phase,
  error,
  onRetry,
  onManual,
  onBack,
}: {
  draftItem: Item;
  progress: number;
  phase: "uploading" | "recognizing" | "failed";
  error: string | null;
  onRetry: () => void;
  onManual: () => void;
  onBack: () => void;
}) {
  return (
    <RecognizingStage
      draftItem={draftItem}
      progress={progress}
      phase={phase}
      error={error}
      onRetry={onRetry}
      onManual={onManual}
      onBack={onBack}
    />
  );
}

/** 识别失败阶段。 */
export function AddRecognitionFailureStage({
  outcome,
  retryBusy,
  onRetry,
  onManual,
  onScan,
}: {
  outcome: RecognizeOutcome;
  retryBusy: boolean;
  onRetry: () => void;
  onManual: () => void;
  onScan: () => void;
}) {
  return (
    <RecognitionFailure
      outcome={outcome}
      retryBusy={retryBusy}
      onRetry={onRetry}
      onManual={onManual}
      onScan={onScan}
    />
  );
}

/** 创建成功阶段。 */
export function AddSuccessStage({
  draftItem,
  locationText,
  onViewItem,
  onOpenCabinet,
  onContinue,
  onHome,
  onPrintLabel,
  bindModelItem,
  onModelBound,
  preselectedModel,
}: {
  draftItem: Item;
  locationText: string;
  onViewItem: () => void;
  onOpenCabinet?: () => void;
  onContinue: () => void;
  onHome: () => void;
  /** E8：创建成功的一次性「打印这张标签」入口。 */
  onPrintLabel?: () => void;
  /** 可写/在线时传入刚创建的 item DTO，成功阶段据此提供直接绑定入口。 */
  bindModelItem?: ItemDTO;
  /** 绑定/解绑成功后回传最新 item DTO。 */
  onModelBound?: (next: ItemDTO) => void;
  /** 添加页预选模型；成功阶段据此自动绑定。 */
  preselectedModel?: {
    modelId: string;
    revisionDigest: string;
    modelName: string;
    scope: "system" | "family";
  } | null;
}) {
  return (
    <SuccessStage
      draftItem={draftItem}
      isEdit={false}
      locationText={locationText}
      onViewItem={onViewItem}
      onOpenCabinet={onOpenCabinet}
      onContinue={onContinue}
      onHome={onHome}
      onPrintLabel={onPrintLabel}
      bindModelItem={bindModelItem}
      onModelBound={onModelBound}
      preselectedModel={preselectedModel}
    />
  );
}
