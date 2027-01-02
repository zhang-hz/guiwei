/**
 * 上传会话编排：本地预检 → 创建会话 → 写内容 → 完成 → 派生资产。
 *
 * 权威依据：`docs/architecture/implementation/frontend.md` §10.3 与 `data-and-api.md` §6.8。
 *
 * 约束：
 * - 内容传输与协议会话解耦：本模块只依赖 `UploadMediaApi`（媒体端点子集）与
 *   `UploadContentWriter`（字节写入），测试可注入两者，不触网；
 * - 所有图片在上传会话创建前经 `normalizeUploadImage` 转为 WebP（已合规 WebP 原样通过）；
 *   浏览器不支持或解码/编码失败时保留原文件，由服务端最终保证 WebP，不伪装成 WebP；
 * - 状态迁移全部经 `reduceUploadTask`，界面只消费任务快照与进度；
 * - 失败不自动重试；用户重试可传入已创建的会话（`resumeFrom`）续传，
 *   已成功的照片不因后续失败回滚；
 * - 幂等键由数据层写方法在缺省时生成；跨用户重试复用键属于命令层职责（P4c）。
 */
import type {
  CompleteUploadRequest,
  CompleteUploadResponse,
  CreateUploadRequest,
  CreateUploadResponse,
} from "@guiwei/shared";

import { AppError, isAppError } from "../http/app-error";
import type { WriteOptions, WriteResult } from "../http/types";
import { sha256Hex } from "./hash";
import {
  normalizeUploadImage,
  type NormalizeUploadImageOptions,
  type PreparedUploadImage,
} from "./image-webp";
import { precheckUploadFile, type UploadMime } from "./precheck";
import {
  createUploadTask,
  reduceUploadTask,
  type UploadEvent,
  type UploadKind,
  type UploadTask,
} from "./upload-machine";

/** 媒体端点中上传会话使用的方法子集；由 DataSource 的 media 分组实现。 */
export interface UploadMediaApi {
  createUpload(
    input: CreateUploadRequest,
    options?: WriteOptions,
  ): Promise<WriteResult<CreateUploadResponse>>;
  completeUpload(
    uploadId: string,
    input: CompleteUploadRequest,
    options?: WriteOptions,
  ): Promise<WriteResult<CompleteUploadResponse>>;
  abortUpload(uploadId: string, options?: WriteOptions): Promise<WriteResult<unknown>>;
}

/** 内容写入器：浏览器用 XHR 实现进度；测试用立即完成的假实现。 */
export interface UploadContentWriter {
  write(input: {
    url: string;
    data: Blob;
    onProgress?: (receivedBytes: number) => void;
    signal?: AbortSignal;
  }): Promise<void>;
}

/** 一次上传的输入源；数据在需要时才读取，避免页面提前把大文件读入内存。 */
export interface UploadSource {
  fileName: string;
  /** 本地 MIME 声明；预检会按契约白名单校验。 */
  mime: string;
  sizeBytes: number;
  data: Blob;
}

export interface UploadRequestOptions {
  kind: UploadKind;
  /** 客户端本地任务 id；同一列表内稳定。 */
  localId: string;
  /** 已有会话（重试路径）：跳过创建会话，直接续传。 */
  resumeFrom?: UploadTask;
  signal?: AbortSignal;
  onTaskChange?: (task: UploadTask) => void;
}

/** 上传前图片规范化函数（默认浏览器 WebP 转换；测试可注入）。 */
export type UploadImageNormalizer = (
  file: File,
  options?: NormalizeUploadImageOptions,
) => Promise<PreparedUploadImage>;

/** 同一本地上传任务的已准备字节与摘要（重试复用，避免重复编码/哈希）。 */
interface PreparedUpload {
  readonly source: UploadSource;
  readonly sha256: string;
}

/** 把任意异常归一为失败任务的错误码与可读原因。 */
function errorMessage(error: unknown): { code: string; message: string } {
  if (isAppError(error)) return { code: error.code, message: error.title };
  if (error instanceof Error) return { code: "INTERNAL", message: error.message };
  return { code: "INTERNAL", message: "上传失败，请重试。" };
}

/** 取消/中止异常：不记为失败，落为 canceled 态。 */
function isAbort(error: unknown): boolean {
  return (
    (error instanceof DOMException && error.name === "AbortError") ||
    (error instanceof Error && error.name === "AbortError")
  );
}

export class UploadClient {
  private readonly api: UploadMediaApi;
  private readonly writer: UploadContentWriter;
  private readonly normalizeImage: UploadImageNormalizer;
  private readonly prepared = new Map<string, PreparedUpload>();

  constructor(
    api: UploadMediaApi,
    writer: UploadContentWriter,
    normalizeImage: UploadImageNormalizer = normalizeUploadImage,
  ) {
    this.api = api;
    this.writer = writer;
    this.normalizeImage = normalizeImage;
  }

  /**
   * 执行一次上传。
   *
   * @returns 终态任务（done / failed / canceled）；不抛异常：上传是页面内可恢复流程，
   *          失败原因进入任务快照由 UI 展示。
   */
  async upload(source: UploadSource, options: UploadRequestOptions): Promise<UploadTask> {
    const resuming = Boolean(options.resumeFrom?.uploadId && options.resumeFrom.contentUrl);
    let task = resuming ? options.resumeFrom! : createUploadTask(options.localId);
    const emit = (event: UploadEvent): void => {
      task = reduceUploadTask(task, event);
      options.onTaskChange?.(task);
    };

    let prepared: PreparedUpload;
    let uploadMime: UploadMime = "image/jpeg";
    if (!resuming) {
      prepared = await this.prepare(source, options.localId);
      emit({
        type: "select",
        fileName: prepared.source.fileName,
        mime: prepared.source.mime,
        sizeBytes: prepared.source.sizeBytes,
        kind: options.kind,
      });
      const precheck = precheckUploadFile({
        fileName: prepared.source.fileName,
        mime: prepared.source.mime,
        sizeBytes: prepared.source.sizeBytes,
        kind: options.kind,
      });
      if (!precheck.ok) {
        this.prepared.delete(options.localId);
        emit({ type: "precheck-failed", code: precheck.code, message: precheck.message });
        return task;
      }
      uploadMime = precheck.mime;
      emit({ type: "creating" });
    } else {
      prepared = await this.prepareForResume(source, options.localId, task.uploadId);
      uploadMime = prepared.source.mime.toLowerCase() as UploadMime;
    }

    try {
      const sha256 = prepared.sha256;

      if (!task.uploadId) {
        const created = await this.api.createUpload(
          {
            fileName: prepared.source.fileName,
            mime: uploadMime,
            sizeBytes: prepared.source.sizeBytes,
            sha256,
            kind: options.kind,
          },
          { signal: options.signal },
        );
        emit({
          type: "session-created",
          uploadId: created.data.uploadId,
          contentUrl: created.data.contentUrl,
        });
        this.prepared.set(created.data.uploadId, prepared);
      }

      if (!task.contentUrl || !task.uploadId) {
        throw new AppError({
          code: "UPLOAD_STATE_INVALID",
          status: 409,
          title: "上传会话缺少内容地址",
        });
      }

      await this.writer.write({
        url: task.contentUrl,
        data: prepared.source.data,
        signal: options.signal,
        onProgress: (receivedBytes) => emit({ type: "progress", receivedBytes }),
      });
      emit({ type: "content-written" });

      const completed = await this.api.completeUpload(
        task.uploadId,
        { sha256 },
        { signal: options.signal },
      );
      emit({
        type: "completed",
        fileId: completed.data.fileId,
        derivatives: completed.data.derivatives,
      });
      this.forget(options.localId, task.uploadId);
      return task;
    } catch (error) {
      if (isAbort(error)) {
        this.forget(options.localId, task.uploadId);
        emit({ type: "cancel" });
        return task;
      }
      const failure = errorMessage(error);
      emit({ type: "failed", code: failure.code, message: failure.message });
      return task;
    }
  }

  /** 规范化源文件并缓存摘要；重试复用同一份字节，避免重复编码造成哈希漂移。 */
  private async prepare(source: UploadSource, localId: string): Promise<PreparedUpload> {
    const existing = this.prepared.get(localId);
    if (existing !== undefined) return existing;
    const file =
      typeof File === "function"
        ? new File([source.data], source.fileName, {
            type: source.mime,
            lastModified: Date.now(),
          })
        : (source.data as never as File);
    let next: PreparedUploadImage;
    try {
      next = await this.normalizeImage(file);
    } catch {
      next = { file, converted: false, reason: "encode_failed" };
    }
    const preparedSource: UploadSource = {
      fileName: next.file.name || source.fileName,
      mime: (next.file.type || source.mime).toLowerCase(),
      sizeBytes: next.file.size,
      data: next.file,
    };
    const prepared: PreparedUpload = { source: preparedSource, sha256: await sha256Hex(preparedSource.data) };
    this.prepared.set(localId, prepared);
    return prepared;
  }

  /** 续传：优先复用本地上传任务缓存；没有缓存时重新规范化并计算摘要。 */
  private async prepareForResume(
    source: UploadSource,
    localId: string,
    uploadId: string | undefined,
  ): Promise<PreparedUpload> {
    const cached =
      this.prepared.get(localId) ?? (uploadId === undefined ? undefined : this.prepared.get(uploadId));
    if (cached !== undefined) {
      this.prepared.set(localId, cached);
      return cached;
    }
    const prepared = await this.prepare(source, localId);
    if (uploadId !== undefined) this.prepared.set(uploadId, prepared);
    return prepared;
  }

  /** 成功/取消后释放缓存；失败保留供重试。 */
  private forget(localId: string, uploadId: string | undefined): void {
    this.prepared.delete(localId);
    if (uploadId !== undefined) this.prepared.delete(uploadId);
  }

  /** 取消上传：终止会话（若已创建）并落为 canceled 态；不抛出取消异常。 */
  async cancel(task: UploadTask, signal?: AbortSignal): Promise<UploadTask> {
    if (task.uploadId) {
      try {
        await this.api.abortUpload(task.uploadId, { signal });
      } catch {
        // 取消失败不改变终态：服务端会话会按过期策略回收，界面仍显示已取消。
      }
    }
    this.forget(task.localId, task.uploadId);
    return reduceUploadTask(task, { type: "cancel" });
  }
}
