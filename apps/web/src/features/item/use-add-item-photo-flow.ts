/**
 * 添加物品页的照片上传 + AI 识别流程（从页面抽出的状态机）。
 *
 * 职责：本地拍照/相册 → 上传（离线先给原因、可重试）→ 识别（成功进入表单、失败进入
 * 明确错误态）→ 扫码页转交 fileId 的补识别；以及识别失败/上传失败/手动填写的出口。
 *
 * 边界：不渲染阶段视图、不决定页面阶段文案；只写页面传入的状态 setter。
 * 依赖方向：features/item → features/ai + features/media 上传器 + 共享上传任务类型。
 *
 * 关键不变量：AI 失败不自动转手动（由用户选择重试/手动/扫码）；照片在失败后保留；
 * 扫码页只传 fileId 时补识别而不是二次上传。
 */
import { useCallback, useEffect, useRef, type MutableRefObject } from "react";
import type { RecognizeResponse, RecognizedDraft } from "@guiwei/shared";

import type { UploadTask } from "../../data/index";
import {
  applyRecognizedDraft,
  type AddItemDraft,
  type AddItemMergeField,
} from "./add-model";
import {
  manualRecognitionOutcome,
  recognizeFailureOutcome,
  recognizeOutcome,
  type RecognizeOutcome,
} from "../ai/recognize";
import type { AddItemStage } from "./add-route-state";
import { centerCropSquarePhoto } from "../media/live-camera";

/** 照片上传器（`createPhotoUploader` 的返回形状，避免依赖具体实现）。 */
interface PhotoUploader {
  upload: (
    file: File,
    options: {
      localId?: string;
      resumeFrom?: UploadTask;
      signal: AbortSignal;
      onTaskChange: (task: UploadTask) => void;
    },
  ) => Promise<
    | { ok: true; task: UploadTask; fileId: string }
    | { ok: false; task: UploadTask; error: { message: string }; canceled?: boolean }
  >;
}

/** 识别命令（`useRecognizeDraftMutation` 的最小接口）。 */
interface RecognizeCommand {
  mutateAsync: (input: { fileId: string }) => Promise<RecognizeResponse>;
}

/** {@link useAddItemPhotoFlow} 的依赖。 */
export interface AddItemPhotoFlowDeps {
  online: boolean;
  isEdit: boolean;
  /** 扫码页带来的照片 fileId（URL 参数）。 */
  photoParam: string;
  recognize: RecognizeCommand;
  uploader: PhotoUploader;
  draft: AddItemDraft;
  /** 用户已编辑字段；重新识别只填充未编辑字段。 */
  editedFieldsRef: MutableRefObject<ReadonlySet<AddItemMergeField>>;
  selectedFile: File | null;
  upload: UploadTask | null;
  uploadAbortRef: MutableRefObject<AbortController | null>;
  uploadLocalIdRef: MutableRefObject<string>;
  setStage: (stage: AddItemStage) => void;
  setRecognition: (recognition: RecognizeOutcome | null) => void;
  setDraft: (updater: (current: AddItemDraft) => AddItemDraft) => void;
  setSelectedFile: (file: File | null) => void;
  setUpload: (upload: UploadTask | null) => void;
  setUploadError: (error: string | null) => void;
}

/** 照片上传 + 识别流程的返回值。 */
export interface AddItemPhotoFlow {
  runRecognize: (fileId: string) => Promise<void>;
  handleFile: (file: File) => void;
  onFileInput: (event: { target: { files?: FileList | null; value: string } }) => void;
  /** 系统相机文件入口：先中心裁切为 1:1，再走同一上传流程；相册入口不裁切。 */
  onCameraFileInput: (event: { target: { files?: FileList | null; value: string } }) => void;
  retryFromRecognizing: () => void;
  retryRecognitionFailure: () => void;
  manualFromRecognition: () => void;
  manualFromUpload: () => void;
  backToCamera: () => void;
}

/**
 * 创建照片上传 + 识别流程。
 *
 * @param deps 在线/编辑态、上传器与识别命令、页面状态 setter。
 * @returns 页面绑定到取景/识别/失败视图的回调。
 */
export function useAddItemPhotoFlow(deps: AddItemPhotoFlowDeps): AddItemPhotoFlow {
  const {
    online,
    isEdit,
    photoParam,
    recognize,
    uploader,
    draft,
    editedFieldsRef,
    selectedFile,
    upload,
    uploadAbortRef,
    uploadLocalIdRef,
    setStage,
    setRecognition,
    setDraft,
    setSelectedFile,
    setUpload,
    setUploadError,
  } = deps;
  const photoApplied = useRef<string | null>(null);

  const runRecognize = useCallback(
    async (fileId: string) => {
      setStage("recognizing");
      try {
        const response = await recognize.mutateAsync({ fileId });
        const outcome = recognizeOutcome(response);
        if (outcome.status !== "recognized" || outcome.draft === null) {
          // 旧服务端/预览的 200 降级响应也按失败处理：不自动进入手动表单。
          setRecognition(outcome);
          setStage("recognize-error");
          return;
        }
        setDraft((current) =>
          applyRecognizedDraft(current, outcome.draft as RecognizedDraft, {
            skipFields: editedFieldsRef.current,
          }),
        );
        setRecognition(outcome);
        setStage("form");
      } catch (error) {
        // AI 失败不阻断创建，但停留在明确错误态；照片保留，动作由用户选择。
        setRecognition(recognizeFailureOutcome(error));
        setStage("recognize-error");
      }
    },
    [editedFieldsRef, recognize, setDraft, setRecognition, setStage],
  );

  // 扫码页拍照链路只传已上传的 fileId：在这里补识别，不重复上传；识别失败会进入明确错误态，
  // 由用户选择重试/手动/条码，照片仍保留。
  useEffect(() => {
    if (isEdit || !photoParam) return;
    if (photoApplied.current === photoParam) return;
    photoApplied.current = photoParam;
    void runRecognize(photoParam);
  }, [isEdit, photoParam, runRecognize]);

  const startUpload = async (file: File, resumeFrom?: UploadTask) => {
    uploadAbortRef.current?.abort();
    const controller = new AbortController();
    uploadAbortRef.current = controller;
    setUploadError(null);
    setRecognition(null);
    setStage("recognizing");
    // 离线时先给出可读原因并保留重试入口，不把网络失败伪装成识别失败。
    if (!online) {
      setUploadError("当前离线，照片上传需要联网；恢复网络后点「重试上传」，或先手动填写。");
      return;
    }
    const localId = resumeFrom?.localId ?? (uploadLocalIdRef.current || undefined);
    const result = await uploader.upload(file, {
      localId,
      resumeFrom,
      signal: controller.signal,
      onTaskChange: (task) => {
        if (!controller.signal.aborted) setUpload(task);
      },
    });
    if (controller.signal.aborted) return;
    if (!result.ok && result.canceled) return;
    setUpload(result.task);
    if (!result.ok) {
      setUploadError(result.error.message);
      return;
    }
    setDraft((current) => ({
      ...current,
      photoFileIds: current.photoFileIds.includes(result.fileId)
        ? current.photoFileIds
        : [...current.photoFileIds, result.fileId],
    }));
    await runRecognize(result.fileId);
  };

  const handleFile = (file: File) => {
    uploadLocalIdRef.current = `add-item-${Date.now().toString(36)}`;
    setSelectedFile(file);
    void startUpload(file);
  };

  const onFileInput: AddItemPhotoFlow["onFileInput"] = (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file) handleFile(file);
  };

  const onCameraFileInput: AddItemPhotoFlow["onCameraFileInput"] = (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    void centerCropSquarePhoto(file)
      .then((photo) => handleFile(photo))
      .catch(() => handleFile(file));
  };

  const retryUpload = () => {
    if (selectedFile) void startUpload(selectedFile, upload ?? undefined);
  };

  /** 只有 fileId 没有本地 File（扫码页转交）时，重试走识别而不是重传。 */
  const retryRecognition = () => {
    const fileId = draft.photoFileIds[0];
    if (fileId) void runRecognize(fileId);
  };

  const retryFromRecognizing = () => {
    if (selectedFile) retryUpload();
    else retryRecognition();
  };

  /** 识别失败页：优先重试识别（照片已上传），没有 fileId 时才重传本地文件。 */
  const retryRecognitionFailure = () => {
    if (draft.photoFileIds.length > 0) retryRecognition();
    else if (selectedFile) retryUpload();
  };

  /** 用户在失败页主动选择手动填写：进入表单并持续标注已退出 AI。 */
  const manualFromRecognition = () => {
    setRecognition(manualRecognitionOutcome());
    setStage("form");
  };

  const manualFromUpload = () => {
    uploadAbortRef.current?.abort();
    uploadAbortRef.current = null;
    setDraft((current) => ({ ...current, photoFileIds: [] }));
    setUploadError(null);
    setStage("form");
  };

  const backToCamera = () => {
    uploadAbortRef.current?.abort();
    uploadAbortRef.current = null;
    setUpload(null);
    setUploadError(null);
    setStage("camera");
  };

  return {
    runRecognize,
    handleFile,
    onFileInput,
    onCameraFileInput,
    retryFromRecognizing,
    retryRecognitionFailure,
    manualFromRecognition,
    manualFromUpload,
    backToCamera,
  };
}
