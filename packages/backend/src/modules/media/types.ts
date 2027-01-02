/**
 * 媒体模块内部类型：数据库行、上传上下文与派生资产结果。
 *
 * 职责：定义 files/file_refs/upload_sessions 的仓库行结构与 service 间传值形态；
 * 对外 DTO 一律使用 `@guiwei/shared` 的媒体 schema 类型，禁止第二套契约。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §4.6（表结构）、§7.11（媒体端点）；
 * `docs/architecture/backend/media-and-models.md` §4–§5。
 *
 * 约束：行类型保持 snake_case 与 DDL 一致，只在 DTO 映射处转 camelCase；`size_bytes` 以 number 表达
 * （模块内已做 bigint 安全转换，业务上限 100MB 远小于 JS 安全整数）。
 */
import type {
  FileKind,
  CompleteUploadResponse,
  CreateUploadRequest,
  UploadStatusResponse,
} from '@guiwei/shared';

/** 文件归属类型（`file_refs.owner_type` CHECK 的取值集合；共享契约未导出，按 DDL 声明）。 */
export type FileOwnerType =
  | 'item'
  | 'item_photo'
  | 'cabinet'
  | 'room'
  | 'clay_model'
  | 'clay_model_revision'
  | 'clay_publication'
  | 'model_review'
  | 'export_job'
  | 'user_avatar'
  | 'import_upload';

/** `files` 表行。 */
export interface FileRow {
  /** 文件 ID。 */
  readonly id: string;
  /** 归属家庭；系统文件为 null。 */
  readonly family_id: string | null;
  /** MediaStore 内容寻址键。 */
  readonly storage_key: string;
  /** 内容哈希（32 字节）。 */
  readonly sha256: Buffer;
  /** 声明 MIME。 */
  readonly mime: string;
  /** 原始文件名（仅展示）。 */
  readonly original_name: string | null;
  /** 字节数。 */
  readonly size_bytes: number;
  /** 文件用途。 */
  readonly kind: FileKind;
  /** 生命周期状态。 */
  readonly state: 'pending' | 'committed' | 'deleted';
  /** 来源：upload/worker/system。 */
  readonly source: string | null;
  /** 图片宽度（像素）；非图片为 null。 */
  readonly width: number | null;
  /** 图片高度（像素）。 */
  readonly height: number | null;
  /** 附加元数据（派生资产引用等）。 */
  readonly meta: Readonly<Record<string, unknown>>;
  /** 创建时间。 */
  readonly created_at: Date;
  /** 提交时间。 */
  readonly committed_at: Date | null;
  /** 软删时间。 */
  readonly deleted_at: Date | null;
}

/** `upload_sessions` 表行。 */
export interface UploadSessionRow {
  /** 上传会话 ID。 */
  readonly id: string;
  /** 归属家庭。 */
  readonly family_id: string;
  /** 创建者用户 ID。 */
  readonly user_id: string;
  /** 文件用途（上传白名单子集）。 */
  readonly kind: FileKind;
  /** 上传模式；首版固定 `api_stream`。 */
  readonly mode: 'api_stream' | 'api_resumable' | 'presigned';
  /** 声明文件名。 */
  readonly declared_name: string | null;
  /** 声明 MIME。 */
  readonly declared_mime: string;
  /** 声明字节数。 */
  readonly declared_size: number;
  /** 客户端声明的整体 sha256（可空）。 */
  readonly sha256_expected: Buffer | null;
  /** 已接收字节数。 */
  readonly received_bytes: number;
  /** 分片大小（P1）。 */
  readonly part_size: number | null;
  /** 总分片数（P1）。 */
  readonly total_parts: number | null;
  /** 已接收分片数（P1）。 */
  readonly received_parts: number;
  /** 会话状态。 */
  readonly status: 'open' | 'completed' | 'aborted' | 'expired';
  /** 过期时间。 */
  readonly expires_at: Date;
  /** 创建时间。 */
  readonly created_at: Date;
  /** 完成时间。 */
  readonly completed_at: Date | null;
  /** 规范化后的最终内容摘要（服务端把源图转为 WebP 后写入；旧会话为空）。 */
  readonly final_sha256: Buffer | null;
}

/** 创建上传入参（共享 DTO 子集 + 服务端会话身份）。 */
export interface CreateUploadInput {
  /** 共享请求体。 */
  readonly request: CreateUploadRequest;
  /** 家庭作用域。 */
  readonly familyId: string;
  /** 创建者用户 ID。 */
  readonly userId: string;
}

/** 完成上传入参。 */
export interface CompleteUploadInput {
  /** 上传会话 ID（路由已按创建者校验前先查会话）。 */
  readonly uploadId: string;
  /** 请求体 sha256（小写十六进制）。 */
  readonly sha256: string;
  /** 家庭作用域。 */
  readonly familyId: string;
  /** 当前用户 ID。 */
  readonly userId: string;
  /** 请求标识（审计/日志）。 */
  readonly requestId: string;
}

/** 派生资产状态（与共享 DTO 对齐）。 */
export interface DerivativeState {
  /** 1600w 展示图文件 ID。 */
  readonly displayFileId: string | null;
  /** 400w 缩略图文件 ID。 */
  readonly thumbFileId: string | null;
  /** 状态。 */
  readonly status: 'ready' | 'queued' | 'failed';
}

/** 完成上传结果 = 共享响应 DTO。 */
export type CompleteUploadResult = CompleteUploadResponse;

/** 上传状态结果 = 共享响应 DTO。 */
export type UploadStatusResult = UploadStatusResponse;

/** 文件内容读取结果（路由负责流式响应头）。 */
export interface FileContentHandle {
  /** 文件行（已鉴权）。 */
  readonly file: FileRow;
  /** 内容流。 */
  readonly stream: NodeJS.ReadableStream;
  /** 弱 ETag（`W/"<sha16>"`）。 */
  readonly etag: string;
}

/** 从 `files.meta.derivatives` 读取派生资产状态。 */
export function readDerivativeState(meta: Readonly<Record<string, unknown>>): DerivativeState {
  const raw = meta['derivatives'];
  if (typeof raw !== 'object' || raw === null) {
    return { displayFileId: null, thumbFileId: null, status: 'queued' };
  }
  const record = raw as Record<string, unknown>;
  const display = typeof record['displayFileId'] === 'string' ? record['displayFileId'] : null;
  const thumb = typeof record['thumbFileId'] === 'string' ? record['thumbFileId'] : null;
  const status = record['status'];
  const resolvedStatus = status === 'ready' || status === 'failed' || status === 'queued' ? status : 'queued';
  return { displayFileId: display, thumbFileId: thumb, status: resolvedStatus };
}

/** 把 upload_sessions 行映射为共享状态 DTO。 */
export function toUploadStatusDto(session: UploadSessionRow, now: Date): UploadStatusResult {
  const effectiveStatus =
    session.status === 'open' && session.expires_at.getTime() <= now.getTime()
      ? 'expired'
      : session.status;
  return {
    uploadId: session.id,
    status: effectiveStatus,
    receivedBytes: session.received_bytes,
    expiresAt: session.expires_at.toISOString(),
  };
}
