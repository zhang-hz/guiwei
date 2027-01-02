/**
 * 媒体上传与文件访问 DTO（data-and-api §7.11）。
 *
 * 职责：上传会话（begin → content → complete）、状态查询、分片（P1）、完成后的派生资产信息；
 * 文件访问走 `GET /media/:fileId/content`（同源鉴权、内容寻址、长期缓存）。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §7.11、§6.8（上传协议）、§6.10（图片访问）、
 * `docs/architecture/backend/media-and-models.md` §4–§5。
 *
 * 约束：首版只实现 `api_stream`；单文件 ≤100MB（头像前端预检 ≤5MB）；图片服务端重编码去 EXIF/GPS；
 * 内容寻址 URL 不可变；未授权/跨家庭 404；GLB/OBJ/USDZ 等格式 415 `UNSUPPORTED_FORMAT`；
 * 首版图片 MIME 白名单为 jpeg/png/webp/avif，HEIC/HEIF 不支持（ADR-158，complete 魔数/解码返回 415）。
 */
import { z } from 'zod';

import '../zod-config.js';

import { FileKind, UploadStatus } from '../enums.js';
import { Timestamp } from './common.js';

/**
 * 上传允许的 MIME 类型（单一事实源；ADR-158：首版不支持 HEIC/HEIF）。
 *
 * @remarks `CreateUploadRequest.mime` 由本常量派生；前端本地预检与服务端错误文案应引用同一常量，
 * 禁止手写第二套白名单。新增格式必须先改 ADR/文档，再同步本常量与解码实现。
 */
export const UPLOAD_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/avif',
] as const;
/** {@link UPLOAD_MIME_TYPES} 的 TypeScript 类型。 */
export type UploadMime = (typeof UPLOAD_MIME_TYPES)[number];

/** 新上传图片的最终格式（服务端强制、客户端优先转换）。 */
export const UPLOAD_IMAGE_OUTPUT_MIME = 'image/webp' as const;

/** 新上传图片的长边上限（像素）；相册、历史图与参考图都不裁切，只按长边等比缩小。 */
export const UPLOAD_IMAGE_MAX_EDGE = 2560;

/**
 * 新上传图片的 WebP 质量（0–1）。
 *
 * @remarks 浏览器 `canvas.toBlob` 直接使用本值；服务端 sharp 使用对应的 1–100 整数。
 * 客户端与服务端必须共用该常量，避免两端画质漂移。
 */
export const UPLOAD_IMAGE_WEBP_QUALITY = 0.82;

/**
 * 上传 MIME 类型的展示名（前端预检错误文案与服务端 415 文案共用，避免文案漂移）。
 *
 * @remarks 键集合由 {@link UploadMime} 静态约束；新增格式必须同时补 `UPLOAD_MIME_TYPES` 与本表，
 * 否则类型检查会失败。展示名只用于用户可读文案，不参与协议判断。
 */
export const UPLOAD_MIME_LABELS: Readonly<Record<UploadMime, string>> = {
  'image/jpeg': 'JPEG',
  'image/png': 'PNG',
  'image/webp': 'WebP',
  'image/avif': 'AVIF',
};

/**
 * 生成上传 MIME 白名单的可读列表（如「JPEG、PNG、WebP 或 AVIF」）。
 *
 * @param conjunction 最后一项前的连接词（默认「或」；服务端 415 文案与前端口径共用）。
 * @returns 按 {@link UPLOAD_MIME_TYPES} 顺序拼接的展示列表。
 */
export function formatUploadMimeList(conjunction = '或'): string {
  const labels = UPLOAD_MIME_TYPES.map((mime) => UPLOAD_MIME_LABELS[mime]);
  const head = labels.slice(0, -1).join('、');
  return labels.length > 1 ? `${head} ${conjunction} ${labels[labels.length - 1] as string}` : head;
}

/**
 * 把上传文件名归一为 WebP 输出文件名（仅展示/审计，不参与存储路径）。
 *
 * @param fileName 已通过服务端清洗的展示文件名。
 * @returns 替换或追加 `.webp` 扩展名后的文件名；空文件名返回空字符串，由调用方决定是否存 null。
 * @remarks 只替换最后一个扩展名，保留其余点号与大小写；不解析路径、不访问文件系统。
 */
export function toWebpFileName(fileName: string): string {
  const trimmed = fileName.trim();
  if (trimmed.length === 0) {
    return '';
  }
  const dot = trimmed.lastIndexOf('.');
  const base = dot > 0 ? trimmed.slice(0, dot) : trimmed;
  return `${base}.webp`;
}

/** 上传会话创建请求（幂等键必填；`reference_source` 需携带 `referenceContext='model_generation'`）。 */
export const CreateUploadRequest = z.strictObject({
  /** 原始文件名（≤255 字符，仅展示）。 */
  fileName: z.string().trim().max(255),
  /** 声明 MIME 类型（服务端校验魔数）；首版白名单 jpeg/png/webp/avif（ADR-158，HEIC/HEIF 不接收）。 */
  mime: z.enum(UPLOAD_MIME_TYPES),
  /** 声明字节数（1–100MB）。 */
  sizeBytes: z.number().int().min(1).max(100 * 1024 * 1024),
  /** 期望 sha256（64 位小写十六进制，可选；用于秒传与完成校验）。 */
  sha256: z.string().regex(/^[0-9a-f]{64}$/).optional(),
  /** 文件类型（不含派生图与导出包）。 */
  kind: z.enum(['item_photo', 'avatar', 'cabinet_photo', 'room_cover', 'reference_source']),
  /** 参考照片用途；`reference_source` 必填 `model_generation`。 */
  referenceContext: z.enum(['model_generation']).optional(),
});
/** {@link CreateUploadRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type CreateUploadRequest = z.infer<typeof CreateUploadRequest>;

/** 上传会话创建响应（201）；客户端随后向 `contentUrl` 流式发送字节。 */
export const CreateUploadResponse = z.object({
  /** 上传会话 id。 */
  uploadId: z.string(),
  /** 上传模式；首版固定 `api_stream`。 */
  mode: z.literal('api_stream'),
  /** 本次会话允许的最大字节数。 */
  maxBytes: z.number().int(),
  /** 会话过期时间（UTC）。 */
  expiresAt: Timestamp,
  /** 内容上传地址（相对同源路径）。 */
  contentUrl: z.string(),
});
/** {@link CreateUploadResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type CreateUploadResponse = z.infer<typeof CreateUploadResponse>;

/** 上传内容写入响应（字节数必须与声明一致）。 */
export const UploadContentResponse = z.object({
  /** 上传会话 id。 */
  uploadId: z.string(),
  /** 已接收字节数。 */
  receivedBytes: z.number().int(),
});
/** {@link UploadContentResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type UploadContentResponse = z.infer<typeof UploadContentResponse>;

/** 上传会话状态响应。 */
export const UploadStatusResponse = z.object({
  /** 上传会话 id。 */
  uploadId: z.string(),
  /** 会话状态。 */
  status: UploadStatus,
  /** 已接收字节数。 */
  receivedBytes: z.number().int(),
  /** 会话过期时间（UTC）。 */
  expiresAt: Timestamp,
});
/** {@link UploadStatusResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type UploadStatusResponse = z.infer<typeof UploadStatusResponse>;

/** 完成上传请求（幂等键必填；校验声明与实际哈希一致后落库）。 */
export const CompleteUploadRequest = z.strictObject({
  /** 服务端计算/客户端声明的整体 sha256（64 位小写十六进制）。 */
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
});
/** {@link CompleteUploadRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type CompleteUploadRequest = z.infer<typeof CompleteUploadRequest>;

/** 上传完成响应（201）：文件已 committed，派生资产可能仍在排队。 */
export const CompleteUploadResponse = z.object({
  /** 文件 id（内容寻址）。 */
  fileId: z.string(),
  /** 文件类型。 */
  kind: FileKind,
  /** 文件状态（提交完成即 committed）。 */
  state: z.literal('committed'),
  /** 派生资产任务 id（`media.thumbnail`，可空）。 */
  derivativeJobId: z.string().nullable(),
  /** 派生资产状态。 */
  derivatives: z.object({
    /** 1600w 展示图文件 id（可空）。 */
    displayFileId: z.string().nullable(),
    /** 400w 缩略图文件 id（可空）。 */
    thumbFileId: z.string().nullable(),
    /** 派生状态：就绪 / 排队 / 失败。 */
    status: z.enum(['ready', 'queued', 'failed']),
  }),
});
/** {@link CompleteUploadResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type CompleteUploadResponse = z.infer<typeof CompleteUploadResponse>;

/** 分片上传响应（P1 边界；首版仅 `api_stream`）。 */
export const UploadPartResponse = z.object({
  /** 上传会话 id。 */
  uploadId: z.string(),
  /** 分片序号（从 1 开始）。 */
  partNo: z.number().int().min(1),
  /** 该分片接收字节数。 */
  receivedBytes: z.number().int(),
});
/** {@link UploadPartResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type UploadPartResponse = z.infer<typeof UploadPartResponse>;

/** 上传会话 id 路径参数。 */
export const UploadIdParams = z.strictObject({
  /** 上传会话 id。 */
  id: z.string(),
});
/** {@link UploadIdParams} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type UploadIdParams = z.infer<typeof UploadIdParams>;

/** 文件 id 路径参数。 */
export const FileIdParams = z.strictObject({
  /** 文件 id（内容寻址）。 */
  fileId: z.string(),
});
/** {@link FileIdParams} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type FileIdParams = z.infer<typeof FileIdParams>;

/** 分片路径参数（P1 边界）。 */
export const UploadPartParams = z.strictObject({
  /** 上传会话 id。 */
  id: z.string(),
  /** 分片序号（≥1）。 */
  partNo: z.coerce.number().int().min(1),
});
/** {@link UploadPartParams} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type UploadPartParams = z.infer<typeof UploadPartParams>;
