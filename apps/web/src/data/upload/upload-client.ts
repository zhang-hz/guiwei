/**
 * 上传会话编排：本地预检 → 创建会话 → 写内容 → 完成 → 派生资产。
 *
 * 权威依据：`docs/architecture/implementation/frontend.md` §10.3 与 `data-and-api.md` §6.8。
 *
 * 约束：
 * - 内容传输与协议会话解耦：本模块只依赖 `UploadMediaApi`（媒体端点子集）与
 *   `UploadContentWriter`（字节写入），测试可注入两者，不触网；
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

  constructor(api: UploadMediaApi, writer: UploadContentWriter) {
    this.api = api;
    this.writer = writer;
  }

  /**
   * 执行一次上传。
   *
   * @returns 终态任务（done / failed / canceled）；不抛异常：上传是页面内可恢复流程，
   *          失败原因进入任务快照由 UI 展示。
   */
  async upload(source: UploadSource, options: UploadRequestOptions): Promise<UploadTask> {
    let task = options.resumeFrom ?? createUploadTask(options.localId);
    const emit = (event: UploadEvent): void => {
      task = reduceUploadTask(task, event);
      options.onTaskChange?.(task);
    };

    let mime: UploadMime = "image/jpeg";
    if (!options.resumeFrom) {
      emit({
        type: "select",
        fileName: source.fileName,
        mime: source.mime,
        sizeBytes: source.sizeBytes,
        kind: options.kind,
      });
      const precheck = precheckUploadFile({
        fileName: source.fileName,
        mime: source.mime,
        sizeBytes: source.sizeBytes,
        kind: options.kind,
      });
      if (!precheck.ok) {
        emit({ type: "precheck-failed", code: precheck.code, message: precheck.message });
        return task;
      }
      mime = precheck.mime;
      emit({ type: "creating" });
    }

    try {
      // 内容摘要同时用于会话创建与完成校验；一次计算避免重复读取大文件。
      const sha256 = await sha256Hex(source.data);

      if (!task.uploadId) {
        const created = await this.api.createUpload(
          {
            fileName: source.fileName,
            mime,
            sizeBytes: source.sizeBytes,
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
        data: source.data,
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
      return task;
    } catch (error) {
      if (isAbort(error)) {
        emit({ type: "cancel" });
        return task;
      }
      const failure = errorMessage(error);
      emit({ type: "failed", code: failure.code, message: failure.message });
      return task;
    }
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
    return reduceUploadTask(task, { type: "cancel" });
  }
}
