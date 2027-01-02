/**
 * 模型参考照片上传编排（模型库生成入口唯一上传入口）。
 *
 * 职责：本地预检 → 创建上传会话 → 写内容 → 完成 → 返回 `fileId`；上传用途固定为共享契约的
 * `reference_source`，并携带 `referenceContext=model_generation`（服务端对参考照片有额外校验）。
 *
 * 边界：不创建模型/target/run（页面编排）；不挂接业务实体；失败返回结构化结果而不是抛异常，
 * 让页面保留上传成功的其它照片并单独重试。
 *
 * 依赖方向：`data/index`（上传协议客户端与预检）；禁止依赖页面/管理台壳层。
 *
 * 关键不变量：上限与内容链 target spec 一致（≤4 张由页面控制）；失败不自动重试。
 */

import {
  createIdempotencyKey,
  createUploadTask,
  createXhrContentWriter,
  isAppError,
  normalizeUploadImage,
  precheckUploadFile,
  reduceUploadTask,
  sha256Hex,
  type MediaApi,
  type PreparedUploadImage,
  type UploadContentWriter,
  type UploadTask,
} from "../../data/index";

/** 参考照片上传失败：保留任务快照用于展示与重试。 */
export interface ReferenceUploadError {
  code: string;
  message: string;
}

/** 单张参考照片上传结果。 */
export type ReferenceUploadResult =
  | { ok: true; fileId: string; task: UploadTask }
  | { ok: false; task: UploadTask; error: ReferenceUploadError; canceled: boolean };

/** 上传选项。 */
export interface ReferenceUploadOptions {
  localId?: string;
  signal?: AbortSignal;
  onTaskChange?: (task: UploadTask) => void;
}

/** 参考照片上传器；页面按数据源创建一次。 */
export interface ReferenceUploader {
  upload(file: File, options?: ReferenceUploadOptions): Promise<ReferenceUploadResult>;
}

/** 生成本地任务 id（仅页面内进度/重试关联，不写入服务端）。 */
function createLocalId(): string {
  return `model-reference-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/** 把异常归一为可读失败原因。 */
function failureMessage(error: unknown): { code: string; message: string } {
  if (isAppError(error)) return { code: error.code, message: error.title };
  if (error instanceof Error) return { code: "INTERNAL", message: error.message };
  return { code: "INTERNAL", message: "参考照片上传失败，请重试。" };
}

/** 取消/中止异常不当作失败。 */
function isAbort(error: unknown): boolean {
  return (
    (error instanceof DOMException && error.name === "AbortError") ||
    (error instanceof Error && error.name === "AbortError")
  );
}

/**
 * 创建参考照片上传器。
 *
 * @param media 数据源的媒体分组。
 * @param writer 字节写入器；浏览器默认 XHR，DEV 预览注入内存写入器。
 */
export function createReferenceUploader(
  media: MediaApi,
  writer: UploadContentWriter = createXhrContentWriter(),
): ReferenceUploader {
  return {
    async upload(file, options = {}) {
      const localId = options.localId ?? createLocalId();
      let task = createUploadTask(localId);
      const emit = (event: Parameters<typeof reduceUploadTask>[1]): void => {
        task = reduceUploadTask(task, event);
        options.onTaskChange?.(task);
      };

      let prepared: PreparedUploadImage;
      try {
        prepared = await normalizeUploadImage(file);
      } catch {
        prepared = { file, converted: false, reason: "encode_failed" };
      }
      const uploadFile = prepared.file;
      emit({
        type: "select",
        fileName: uploadFile.name,
        mime: uploadFile.type,
        sizeBytes: uploadFile.size,
        kind: "reference_source",
      });
      const precheck = precheckUploadFile({
        fileName: uploadFile.name,
        mime: uploadFile.type,
        sizeBytes: uploadFile.size,
        kind: "reference_source",
      });
      if (!precheck.ok) {
        emit({ type: "precheck-failed", code: precheck.code, message: precheck.message });
        return {
          ok: false,
          task,
          error: { code: precheck.code, message: precheck.message },
          canceled: false,
        };
      }

      emit({ type: "creating" });
      try {
        const sha256 = await sha256Hex(uploadFile);
        const created = await media.createUpload(
          {
            fileName: uploadFile.name,
            mime: precheck.mime,
            sizeBytes: uploadFile.size,
            sha256,
            kind: "reference_source",
            referenceContext: "model_generation",
          },
          { idempotencyKey: createIdempotencyKey(), signal: options.signal },
        );
        emit({
          type: "session-created",
          uploadId: created.data.uploadId,
          contentUrl: created.data.contentUrl,
        });
        if (!task.contentUrl || !task.uploadId) {
          throw new Error("上传会话缺少内容地址");
        }
        await writer.write({
          url: task.contentUrl,
          data: uploadFile,
          signal: options.signal,
          onProgress: (receivedBytes) => emit({ type: "progress", receivedBytes }),
        });
        emit({ type: "content-written" });
        const completed = await media.completeUpload(
          task.uploadId,
          { sha256 },
          { idempotencyKey: createIdempotencyKey(), signal: options.signal },
        );
        emit({
          type: "completed",
          fileId: completed.data.fileId,
          derivatives: completed.data.derivatives,
        });
        if (task.status === "done" && task.fileId) {
          return { ok: true, fileId: task.fileId, task };
        }
        throw new Error("上传未完成");
      } catch (error) {
        if (isAbort(error)) {
          emit({ type: "cancel" });
          return {
            ok: false,
            task,
            error: { code: "INTERNAL", message: "上传已取消" },
            canceled: true,
          };
        }
        const failure = failureMessage(error);
        emit({ type: "failed", code: failure.code, message: failure.message });
        return { ok: false, task, error: failure, canceled: false };
      }
    },
  };
}
