/**
 * 管理台 CSV 导入上传：让 owner 在管理台内完成「选文件 → 服务端校验 → 预览/应用」。
 *
 * 职责：
 * - `create`：声明文件名/大小/可选 sha256，创建一次性上传会话（1 小时 TTL、每家庭并发上限）；
 * - `writeContent`：流式写入临时文件（大小上限 `IMPORT_CSV_MAX_BYTES`），校验实际字节数与 SHA-256，
 *   归档为内容寻址文件（`files.kind='import_csv'`）并登记 `file_refs.owner_type='import_upload'`；
 * - `getStatus`：上传状态（已接收字节/哈希/文件 id），供前端进度与失败恢复；
 * - `abort`：取消未完成上传并清理临时文件（幂等，可重试）；
 * - `markConsumed`：预览/应用成功后标记会话已消费（保留文件行与审计）。
 *
 * 边界：不解析 CSV 内容（预览/应用沿用 `AdminItemsService`）；不做病毒扫描（部署侧网关负责）；
 * 不返回主机存储路径；同内容跨家庭冲突显式 409（不泄露他家庭 fileId）。
 *
 * 依赖方向：本模块 → MediaStore/媒体仓储/UoW/共享契约；被管理台路由消费。
 *
 * 权威文档：docs/architecture/backend/media-and-models.md §上传。
 */
import { randomUUID } from 'node:crypto';

import {
  IMPORT_CSV_MAX_BYTES,
  IMPORT_CSV_MIME,
  type AdminImportUploadCompleteResponse,
  type AdminImportUploadRequest,
  type AdminImportUploadResponse,
  type AdminImportUploadStatusResponse,
} from '@guiwei/shared';

import type { FamilyScope } from '../../db/scope.js';
import type { UnitOfWork } from '../../db/uow.js';
import { mediaConflict } from '../media/errors.js';
import type { MediaStore } from '../media/media-store.js';
import {
  attachFileRef,
  insertCommittedFile,
  selectCommittedFileBySha,
  selectCommittedFileByShaExactFamily,
} from '../media/repository.js';
import { insertAdminAudit } from './admin-repository.js';
import { adminNotFound, adminStateConflict, adminValidationFailed } from './errors.js';

/** 上传会话 TTL（毫秒；1 小时，与媒体上传会话一致）。 */
export const IMPORT_UPLOAD_TTL_MS = 60 * 60 * 1_000;

/** 每家庭同时 open 的上传会话上限（防止滥用磁盘）。 */
export const IMPORT_UPLOAD_MAX_OPEN_PER_FAMILY = 5;

/** 文件名最大长度（只展示，不参与存储路径）。 */
const MAX_FILENAME_LENGTH = 255;

/** 请求元信息（审计）。 */
export interface ImportUploadMeta {
  /** HTTP 请求链路 id。 */
  readonly requestId: string | null;
}

/** 上传会话行（`admin_import_uploads`）。 */
interface ImportUploadRow {
  readonly id: string;
  readonly family_id: string;
  readonly created_by: string | null;
  readonly file_id: string | null;
  readonly original_name: string;
  readonly mime: string;
  readonly declared_size_bytes: string;
  readonly size_bytes: string | null;
  readonly sha256: Buffer | null;
  readonly status: 'open' | 'completed' | 'consumed' | 'aborted' | 'expired';
  readonly expires_at: Date;
  readonly created_at: Date;
  readonly completed_at: Date | null;
  readonly consumed_at: Date | null;
  readonly aborted_at: Date | null;
}

/** 服务依赖。 */
export interface ImportUploadServiceOptions {
  /** 事务边界。 */
  readonly uow: UnitOfWork;
  /** 媒体存储端口（临时文件/内容寻址对象）。 */
  readonly store: MediaStore;
  /** 当前时间（测试注入）。 */
  readonly now?: () => Date;
  /** id 生成器（测试注入）。 */
  readonly newId?: () => string;
}

/** 管理台 CSV 导入上传服务。 */
export class ImportUploadService {
  private readonly uow: UnitOfWork;
  private readonly store: MediaStore;
  private readonly now: () => Date;
  private readonly newId: () => string;

  /**
   * @param options 事务边界/存储/时钟/id 生成器。
   */
  public constructor(options: ImportUploadServiceOptions) {
    this.uow = options.uow;
    this.store = options.store;
    this.now = options.now ?? (() => new Date());
    this.newId = options.newId ?? (() => randomUUID());
  }

  /**
   * 创建上传会话（声明文件名/大小/可选哈希）。
   *
   * @param scope 家庭作用域。
   * @param input 声明信息（合法性与上限由共享 schema 已校验）。
   * @param meta 请求元信息。
   * @returns 会话 id、上限、MIME、内容端点与过期时间。
   * @throws {AdminDomainError} 声明大小超限/并发会话过多（422/409）。
   */
  public async create(
    scope: FamilyScope,
    input: AdminImportUploadRequest,
    meta: ImportUploadMeta,
  ): Promise<AdminImportUploadResponse> {
    const now = this.now();
    const uploadId = this.newId();
    const expiresAt = new Date(now.getTime() + IMPORT_UPLOAD_TTL_MS);
    const filename = input.filename.trim();
    if (filename.length === 0 || filename.length > MAX_FILENAME_LENGTH) {
      throw adminValidationFailed(`文件名需 1–${String(MAX_FILENAME_LENGTH)} 字符`);
    }
    if (input.sizeBytes > IMPORT_CSV_MAX_BYTES) {
      throw adminValidationFailed(
        `CSV 文件超过 ${String(IMPORT_CSV_MAX_BYTES / 1024 / 1024)} MiB 上限`,
      );
    }
    const declaredSha = input.sha256;
    return this.uow.run(scope, { requestId: meta.requestId ?? 'admin.import.upload.create' }, async (tx) => {
      // 过期会话收敛（不删除文件行，审计可追溯）。
      await tx.query(
        `UPDATE admin_import_uploads SET status = 'expired'
          WHERE family_id = $1 AND status = 'open' AND expires_at <= $2`,
        [scope.familyId, now],
      );
      const open = await tx.query<{ count: string }>(
        `SELECT count(*)::text AS count FROM admin_import_uploads
          WHERE family_id = $1 AND status = 'open'`,
        [scope.familyId],
      );
      if (Number(open.rows[0]?.count ?? '0') >= IMPORT_UPLOAD_MAX_OPEN_PER_FAMILY) {
        throw adminStateConflict('同时进行的导入上传过多，请等待其他上传完成或取消');
      }
      await tx.query(
        `INSERT INTO admin_import_uploads
           (id, family_id, created_by, original_name, mime, declared_size_bytes, expires_at, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          uploadId,
          scope.familyId,
          scope.userId,
          filename,
          IMPORT_CSV_MIME,
          input.sizeBytes,
          expiresAt,
          now,
        ],
      );
      await insertAdminAudit(tx, {
        familyId: scope.familyId,
        actorUserId: scope.userId,
        action: 'admin.import.upload.create',
        entityType: 'import_upload',
        entityId: uploadId,
        requestId: meta.requestId,
        summary: { sizeBytes: input.sizeBytes, filename, declaredSha256: declaredSha ?? null },
      });
      return {
        uploadId,
        maxBytes: IMPORT_CSV_MAX_BYTES,
        mime: IMPORT_CSV_MIME,
        contentUrl: `/api/v1/admin/items/import/uploads/${uploadId}/content`,
        expiresAt: expiresAt.toISOString(),
      };
    });
  }

  /**
   * 写入 CSV 字节流并完成校验（只在 open 且未过期时接受）。
   *
   * @param scope 家庭作用域。
   * @param uploadId 上传会话 id。
   * @param source 请求体字节流。
   * @param meta 请求元信息。
   * @returns 文件 id / 内容哈希 / 实际字节数。
   * @throws {AdminDomainError} 会话不存在（404）、状态不允许（409）、大小/类型/哈希不符（422）。
   */
  public async writeContent(
    scope: FamilyScope,
    uploadId: string,
    source: AsyncIterable<Uint8Array>,
    meta: ImportUploadMeta,
  ): Promise<AdminImportUploadCompleteResponse> {
    const now = this.now();
    const session = await this.requireOpen(scope, uploadId, now);
    const declared = Number(session.declared_size_bytes);
    // 流式写入临时文件：实际字节数超过「声明值 + 上限」由 MediaStore 抛 413，服务端不做静默截断。
    let written: { readonly sizeBytes: number; readonly sha256Hex: string };
    try {
      written = await this.store.writeUploadTemp(
        uploadId,
        source,
        Math.min(declared, IMPORT_CSV_MAX_BYTES),
      );
    } catch (error) {
      await this.markAborted(scope, uploadId, now);
      await this.store.cleanupUploadTemp(uploadId).catch(() => undefined);
      throw error;
    }
    if (written.sizeBytes === 0) {
      await this.markAborted(scope, uploadId, now);
      await this.store.cleanupUploadTemp(uploadId).catch(() => undefined);
      throw adminValidationFailed('CSV 文件为空');
    }
    if (written.sizeBytes !== declared && declared > 0) {
      // 声明大小与实际不一致：拒绝完成并清理，避免「预览的是旧文件、上传的是另一个文件」。
      await this.markAborted(scope, uploadId, now);
      await this.store.cleanupUploadTemp(uploadId).catch(() => undefined);
      throw adminValidationFailed(
        `文件大小与声明不一致（声明 ${String(declared)} 字节，实际 ${String(written.sizeBytes)} 字节）`,
      );
    }
    const head = await this.store.readUploadHead(uploadId, 4);
    if (head !== null && !looksLikeCsv(head)) {
      await this.markAborted(scope, uploadId, now);
      await this.store.cleanupUploadTemp(uploadId).catch(() => undefined);
      throw adminValidationFailed('文件内容不是 CSV 文本（请使用 UTF-8 编码的 text/csv）');
    }
    const promoted = await this.store.promoteUpload(uploadId, written.sha256Hex);
    return this.uow.run(
      scope,
      { requestId: meta.requestId ?? 'admin.import.upload.complete' },
      async (tx) => {
        // 事务内复核会话仍为 open（并发上传/取消竞态）。
        const locked = await tx.query<ImportUploadRow>(
          `SELECT * FROM admin_import_uploads
            WHERE id = $1 AND family_id = $2 AND status = 'open'
            FOR UPDATE`,
          [uploadId, scope.familyId],
        );
        const row = locked.rows[0];
        if (row === undefined) {
          throw adminStateConflict('上传会话已处理或已取消');
        }
        const existing = await selectCommittedFileByShaExactFamily(tx as never, written.sha256Hex, scope.familyId);
        let fileId: string;
        if (existing !== null) {
          if (existing.kind !== 'import_csv') {
            throw mediaConflict('相同内容已登记为其他用途，不能复用为导入文件');
          }
          fileId = existing.id;
        } else {
          const inserted = await insertCommittedFile(tx as never, {
            familyId: scope.familyId,
            storageKey: promoted.storageKey,
            sha256Hex: written.sha256Hex,
            mime: IMPORT_CSV_MIME,
            originalName: row.original_name,
            sizeBytes: written.sizeBytes,
            kind: 'import_csv',
            source: 'api',
            width: null,
            height: null,
            meta: { importUploadId: uploadId },
          });
          if (inserted === null) {
            const race = await selectCommittedFileBySha(tx as never, written.sha256Hex, null);
            if (race === null || race.family_id !== scope.familyId) {
              throw mediaConflict('相同内容已存在于其他家庭，暂不支持跨家庭复用导入文件');
            }
            fileId = race.id;
          } else {
            fileId = inserted.id;
          }
        }
        await attachFileRef(tx as never, fileId, 'import_upload', uploadId);
        await tx.query(
          `UPDATE admin_import_uploads
              SET status = 'completed', file_id = $3, size_bytes = $4, sha256 = $5, completed_at = $6
            WHERE id = $1 AND family_id = $2 AND status = 'open'`,
          [uploadId, scope.familyId, fileId, written.sizeBytes, Buffer.from(written.sha256Hex, 'hex'), now],
        );
        await insertAdminAudit(tx, {
          familyId: scope.familyId,
          actorUserId: scope.userId,
          action: 'admin.import.upload.complete',
          entityType: 'import_upload',
          entityId: uploadId,
          requestId: meta.requestId,
          summary: { fileId, sizeBytes: written.sizeBytes, sha256: written.sha256Hex.slice(0, 16) },
        });
        return {
          uploadId,
          fileId,
          contentHash: written.sha256Hex,
          sizeBytes: written.sizeBytes,
          filename: row.original_name,
        };
      },
    );
  }

  /**
   * 上传状态（前端进度/失败恢复）。
   *
   * @param scope 家庭作用域。
   * @param uploadId 上传会话 id。
   * @returns 状态、声明/实际大小、哈希与文件 id。
   * @throws {AdminDomainError} 不存在/跨家庭（404）。
   */
  public async getStatus(scope: FamilyScope, uploadId: string): Promise<AdminImportUploadStatusResponse> {
    const result = await this.uow.run(
      scope,
      { requestId: `admin.import.upload.status:${uploadId}` },
      async (tx) =>
        tx.query<ImportUploadRow>(
          `SELECT * FROM admin_import_uploads WHERE id = $1 AND family_id = $2`,
          [uploadId, scope.familyId],
        ),
    );
    const row = result.rows[0];
    if (row === undefined) {
      throw adminNotFound('导入上传');
    }
    const now = this.now();
    const received =
      row.size_bytes !== null
        ? Number(row.size_bytes)
        : ((await this.store.statUploadTemp(uploadId).catch(() => null))?.sizeBytes ?? 0);
    return {
      uploadId: row.id,
      status: row.status === 'open' && row.expires_at.getTime() <= now.getTime() ? 'expired' : row.status,
      filename: row.original_name,
      declaredSizeBytes: Number(row.declared_size_bytes),
      receivedBytes: received,
      contentHash: row.sha256 === null ? null : row.sha256.toString('hex'),
      fileId: row.file_id,
      expiresAt: row.expires_at.toISOString(),
      completedAt: row.completed_at === null ? null : row.completed_at.toISOString(),
    };
  }

  /**
   * 取消上传（幂等；清理临时文件；已完成/已消费会话不可取消）。
   *
   * @param scope 家庭作用域。
   * @param uploadId 上传会话 id。
   * @param meta 请求元信息。
   * @returns 最终状态。
   * @throws {AdminDomainError} 不存在（404）或会话已完成/已消费（409）。
   */
  public async abort(
    scope: FamilyScope,
    uploadId: string,
    meta: ImportUploadMeta,
  ): Promise<{ uploadId: string; status: 'aborted' }> {
    const now = this.now();
    await this.requireOpen(scope, uploadId, now, true);
    await this.markAborted(scope, uploadId, now);
    await this.store.cleanupUploadTemp(uploadId).catch(() => undefined);
    await this.uow.run(scope, { requestId: meta.requestId ?? 'admin.import.upload.abort' }, async (tx) => {
      await insertAdminAudit(tx, {
        familyId: scope.familyId,
        actorUserId: scope.userId,
        action: 'admin.import.upload.abort',
        entityType: 'import_upload',
        entityId: uploadId,
        requestId: meta.requestId,
        summary: {},
      });
    });
    return { uploadId, status: 'aborted' };
  }

  /**
   * 标记会话已消费（应用导入成功后调用；幂等）。
   *
   * @param scope 家庭作用域。
   * @param uploadId 上传会话 id（可由 fileId 反查）。
   * @returns 是否更新。
   */
  public async markConsumed(scope: FamilyScope, uploadId: string): Promise<boolean> {
    const now = this.now();
    return this.uow.runSystem({ requestId: `admin.import.upload.consume:${uploadId}` }, async (tx) => {
      const result = await tx.query(
        `UPDATE admin_import_uploads SET status = 'consumed', consumed_at = $3
          WHERE id = $1 AND family_id = $2 AND status = 'completed'`,
        [uploadId, scope.familyId, now],
      );
      return (result.rowCount ?? 0) > 0;
    });
  }

  /**
   * 按文件 id 查询上传会话（应用成功后标记消费用）。
   *
   * @param scope 家庭作用域。
   * @param fileId 文件 id。
   * @returns 上传会话 id；无匹配返回 null。
   */
  public async findByFileId(scope: FamilyScope, fileId: string): Promise<string | null> {
    const result = await this.uow.run(
      scope,
      { requestId: `admin.import.upload.find:${fileId}` },
      async (tx) =>
        tx.query<{ id: string }>(
          `SELECT id FROM admin_import_uploads
            WHERE family_id = $1 AND file_id = $2
            ORDER BY created_at DESC LIMIT 1`,
          [scope.familyId, fileId],
        ),
    );
    return result.rows[0]?.id ?? null;
  }

  /** 读取 open 会话（不存在 404；已完成/取消/过期 409）。 */
  private async requireOpen(
    scope: FamilyScope,
    uploadId: string,
    now: Date,
    allowCompleted = false,
  ): Promise<ImportUploadRow> {
    const result = await this.uow.run(
      scope,
      { requestId: `admin.import.upload.open:${uploadId}` },
      async (tx) =>
        tx.query<ImportUploadRow>(
          `SELECT * FROM admin_import_uploads WHERE id = $1 AND family_id = $2`,
          [uploadId, scope.familyId],
        ),
    );
    const row = result.rows[0];
    if (row === undefined) {
      throw adminNotFound('导入上传');
    }
    if (row.status === 'completed' && allowCompleted) {
      throw adminStateConflict('上传已完成，不能取消');
    }
    if (row.status !== 'open') {
      throw adminStateConflict(`上传会话状态 ${row.status} 不允许写入内容`);
    }
    if (row.expires_at.getTime() <= now.getTime()) {
      await this.markAborted(scope, uploadId, now);
      throw adminStateConflict('上传会话已过期，请重新上传');
    }
    return row;
  }

  /** 标记会话 aborted（幂等）。 */
  private async markAborted(scope: FamilyScope, uploadId: string, now: Date): Promise<void> {
    await this.uow.runSystem({ requestId: `admin.import.upload.aborted:${uploadId}` }, async (tx) => {
      await tx.query(
        `UPDATE admin_import_uploads SET status = 'aborted', aborted_at = $3
          WHERE id = $1 AND family_id = $2 AND status = 'open'`,
        [uploadId, scope.familyId, now],
      );
    });
  }
}

/** 判断文件头是否像 CSV 文本（UTF-8 BOM / 可打印 ASCII / 中文 UTF-8 字节）。 */
function looksLikeCsv(head: Buffer): boolean {
  if (head.length === 0) {
    return false;
  }
  // UTF-8 BOM
  if (head.length >= 3 && head[0] === 0xef && head[1] === 0xbb && head[2] === 0xbf) {
    return true;
  }
  // 拒绝明显二进制（NUL / 控制字符），允许制表/换行/回车与多字节 UTF-8。
  for (const byte of head) {
    if (byte === 0x00) {
      return false;
    }
    if (byte < 0x09 || (byte > 0x0d && byte < 0x20)) {
      return false;
    }
  }
  return true;
}

/**
 * 创建导入上传服务。
 *
 * @param options 事务边界/存储/时钟/id 生成器。
 * @returns 上传服务实例。
 */
export function createImportUploadService(options: ImportUploadServiceOptions): ImportUploadService {
  return new ImportUploadService(options);
}
