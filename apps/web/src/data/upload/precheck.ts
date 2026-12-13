/**
 * 上传本地预检。
 *
 * 权威依据：`docs/architecture/implementation/frontend.md` §10.3 与 `data-and-api.md` §6.8；
 * 白名单 MIME 与展示名来自共享契约（ADR-158），不在前端手写第二套取值。
 *
 * 约束：
 * - 只做即时反馈的本地预检，最终以服务端校验（魔数/解码/哈希）为准；
 * - 失败返回稳定错误码与可读原因，不抛异常。
 */
import {
  formatUploadMimeList,
  UPLOAD_MIME_TYPES,
  type CreateUploadRequest,
  type ErrorCode,
  type UploadMime,
} from "@guiwei/shared";

/** 上传 MIME 类型（与 `CreateUploadRequest.mime` 同源）。 */
export type { UploadMime } from "@guiwei/shared";

/** 上传文件用途（共享契约白名单，不含派生图/导出包）。 */
export type UploadFileKind = CreateUploadRequest["kind"];

/** 服务端允许上传的 MIME 类型；直接引用共享常量（单一事实源）。 */
export const ALLOWED_UPLOAD_MIME: readonly UploadMime[] = UPLOAD_MIME_TYPES;

/** 单文件大小上限：图片 ≤100MB、头像 ≤5MB（data-and-api §6.1）。 */
export const IMAGE_MAX_BYTES = 100 * 1024 * 1024;
export const AVATAR_MAX_BYTES = 5 * 1024 * 1024;

export interface UploadPrecheckInput {
  fileName: string;
  mime: string;
  sizeBytes: number;
  kind: UploadFileKind;
}

export type UploadPrecheckResult =
  | { ok: true; mime: UploadMime }
  | { ok: false; code: ErrorCode; message: string };

/** 按用途给出大小上限；头像单独一档。 */
function maxBytesFor(kind: UploadFileKind): number {
  return kind === "avatar" ? AVATAR_MAX_BYTES : IMAGE_MAX_BYTES;
}

/**
 * 本地预检：MIME 白名单、空文件与大小上限。
 *
 * @returns 通过时同时返回归一化后的 MIME（用于后续创建会话的严格类型输入）。
 */
export function precheckUploadFile(input: UploadPrecheckInput): UploadPrecheckResult {
  const mime = input.mime.toLowerCase();
  const matched = ALLOWED_UPLOAD_MIME.find((allowed) => allowed === mime);
  if (!matched) {
    return {
      ok: false,
      code: "UNSUPPORTED_FORMAT",
      message: `只支持 ${formatUploadMimeList()} 图片。`,
    };
  }
  if (input.sizeBytes <= 0) {
    return { ok: false, code: "UNSUPPORTED_FORMAT", message: "文件为空，请重新选择。" };
  }
  const maxBytes = maxBytesFor(input.kind);
  if (input.sizeBytes > maxBytes) {
    return {
      ok: false,
      code: "PAYLOAD_TOO_LARGE",
      message: `文件超过 ${Math.round(maxBytes / (1024 * 1024))}MB 上限。`,
    };
  }
  return { ok: true, mime: matched };
}
