/**
 * DEV 预览媒体与 AI 端口（仅 DEV，生产构建不包含本模块）。
 *
 * 用途：让 `/add` 的拍照/相册链路在没有后端时也能走通：
 * 创建上传会话 → 内存“写入内容”（带进度可视化）→ 完成上传 → AI 识别草稿。
 *
 * 可模拟状态（URL query，仅在 DEV 预览生效）：
 * - `?uploadFail=1`：同一上传会话的第一次内容写入失败，重试或换会话后成功，用于断言失败恢复；
 * - `?ai=disabled|degraded|draft`：AI 关闭（默认）/降级/正常草稿三种识别结果。
 *
 * 边界：不接收真实字节（内容写入器在内存中推进进度）；不生成派生图，派生字段固定为排队态。
 */
import {
  CompleteUploadResponse,
  CreateUploadResponse,
  RecognizeResponse,
  UploadStatusResponse,
  type CompleteUploadRequest,
  type CreateUploadRequest,
  type ModelSuggestionRequest,
  type UploadStatus,
} from "@guiwei/shared";

import { AppError } from "../../http/app-error";
import type { UploadContentWriter } from "../../upload/upload-client";
import type { AiApi, MediaApi } from "../types";
import { previewDigest } from "./model-content-fixtures";

/** AI 预览模式：关闭 / 降级 / 正常草稿。 */
export type PreviewAiMode = "disabled" | "degraded" | "draft";

/** 预览媒体服务：媒体端口与内容写入器共享同一份会话表。 */
export interface PreviewMediaServices {
  media: MediaApi;
  /** 替换 XHR 写入器；页面通过 `media.devContentWriter` 取得。 */
  contentWriter: UploadContentWriter;
}

interface PreviewUpload {
  id: string;
  kind: CreateUploadRequest["kind"];
  status: UploadStatus;
  receivedBytes: number;
  failedOnce: boolean;
}

/** 上传会话有效期（仅用于响应字段，避免读取真实时钟造成快照漂移）。 */
const HOUR_MS = 60 * 60 * 1000;

/** 创建预览媒体端口；`uploadFail` 控制首次内容写入是否失败。 */
export function createPreviewMediaServices(options: { uploadFail: boolean }): PreviewMediaServices {
  const uploads = new Map<string, PreviewUpload>();
  let sequence = 0;

  const requireUpload = (uploadId: string): PreviewUpload => {
    const upload = uploads.get(uploadId);
    if (!upload) {
      throw new AppError({
        code: "NOT_FOUND",
        status: 404,
        title: "NOT_FOUND",
        detail: `上传会话 ${uploadId} 不存在`,
      });
    }
    return upload;
  };

  const media: MediaApi = {
    async createUpload(input) {
      sequence += 1;
      const id = `upload-preview-${sequence}`;
      uploads.set(id, {
        id,
        kind: input.kind,
        status: "open",
        receivedBytes: 0,
        failedOnce: false,
      });
      return {
        data: CreateUploadResponse.parse({
          uploadId: id,
          mode: "api_stream",
          maxBytes: 100 * 1024 * 1024,
          expiresAt: new Date(Date.now() + HOUR_MS).toISOString(),
          contentUrl: `/dev-preview/uploads/${id}/content`,
        }),
        etag: null,
        replayed: false,
      };
    },

    async getUploadStatus(uploadId) {
      const upload = requireUpload(uploadId);
      return {
        data: UploadStatusResponse.parse({
          uploadId,
          status: upload.status,
          receivedBytes: upload.receivedBytes,
          expiresAt: new Date(Date.now() + HOUR_MS).toISOString(),
        }),
        etag: null,
        notModified: false as const,
      };
    },

    async completeUpload(uploadId, input: CompleteUploadRequest) {
      const upload = requireUpload(uploadId);
      if (!/^[0-9a-f]{64}$/u.test(input.sha256)) {
        throw new AppError({
          code: "VALIDATION_FAILED",
          status: 422,
          title: "VALIDATION_FAILED",
          detail: "缺少有效的文件摘要",
        });
      }
      upload.status = "completed";
      return {
        data: CompleteUploadResponse.parse({
          fileId: `file-preview-${uploadId}`,
          kind: upload.kind,
          state: "committed",
          derivativeJobId: `job-preview-${uploadId}`,
          derivatives: {
            displayFileId: `file-preview-${uploadId}-display`,
            thumbFileId: `file-preview-${uploadId}-thumb`,
            status: "queued",
          },
        }),
        etag: null,
        replayed: false,
      };
    },

    async abortUpload(uploadId) {
      const upload = uploads.get(uploadId);
      if (upload) upload.status = "aborted";
      return { data: undefined, etag: null, replayed: false };
    },
  };

  const contentWriter: UploadContentWriter = {
    async write({ url, onProgress, signal }) {
      const uploadId = /\/dev-preview\/uploads\/([^/]+)\/content$/u.exec(url)?.[1];
      const upload = uploadId ? uploads.get(uploadId) : undefined;
      if (!upload) {
        throw new AppError({
          code: "NOT_FOUND",
          status: 404,
          title: "NOT_FOUND",
          detail: "预览上传会话不存在",
        });
      }
      // 用短延迟模拟流式写入，让页面的进度条与失败重试有可见状态。
      await new Promise((resolve) => setTimeout(resolve, 30));
      if (signal?.aborted) throw new DOMException("上传已取消", "AbortError");
      if (options.uploadFail && !upload.failedOnce) {
        upload.failedOnce = true;
        upload.receivedBytes = 0;
        throw new AppError({
          code: "INTERNAL",
          status: 500,
          title: "照片上传失败",
          detail: "网络中断（预览模拟；重试可成功）",
        });
      }
      onProgress?.(64 * 1024);
      upload.receivedBytes = 64 * 1024;
      await new Promise((resolve) => setTimeout(resolve, 20));
      if (signal?.aborted) throw new DOMException("上传已取消", "AbortError");
      onProgress?.(128 * 1024);
      upload.receivedBytes = 128 * 1024;
    },
  };

  return { media, contentWriter };
}

/** 创建预览 AI 端口；只实现拍照识别与模型建议，其余 AI 能力走默认未实现错误。 */
export function createPreviewAiApi(mode: PreviewAiMode): Pick<AiApi, "recognize" | "suggestModel"> {
  return {
    async recognize() {
      if (mode === "disabled") {
        return {
          data: RecognizeResponse.parse({
            mode: "disabled",
            fallback: "manual",
            draft: null,
            usedAI: false,
          }),
          etag: null,
          replayed: false,
        };
      }
      if (mode === "degraded") {
        return {
          data: RecognizeResponse.parse({
            mode: "degraded",
            fallback: "manual",
            draft: null,
            usedAI: false,
          }),
          etag: null,
          replayed: false,
        };
      }
      return {
        data: RecognizeResponse.parse({
          mode: "draft",
          fallback: null,
          usedAI: true,
          draft: {
            name: "露营头灯",
            category: "户外 / 照明",
            color: "#c9805c",
            sizeCm: [6, 5, 3],
            specs: [{ label: "亮度", value: "400lm" }],
            packaging: null,
            tags: ["户外", "照明"],
            confidence: 0.92,
            locationSuggestion: { roomId: "room-bedroom", cabinetId: "cab-bedroom-wardrobe" },
            warnings: [],
          },
        }),
        etag: null,
        replayed: false,
      };
    },

    async suggestModel(input: ModelSuggestionRequest) {
      if (mode !== "draft") {
        return {
          data: {
            suggestion: null,
            reason: "tool_not_used",
          },
          etag: null,
          replayed: false,
        };
      }
      // 预览固定映射到已发布的系统模型；revisionDigest 与模型库夹具同源，保证成功阶段
      // best-effort 绑定可通过预览的 revision 校验。
      return {
        data: {
          suggestion: {
            modelId: "model-preview-system-box",
            modelName: "预览木盒",
            revisionDigest: previewDigest("system-box"),
            confidence: 0.88,
            reason: `与「${input.name.slice(0, 40)}」用途相近`,
            scope: "system",
          },
          reason: null,
        },
        etag: null,
        replayed: false,
      };
    },
  };
}
