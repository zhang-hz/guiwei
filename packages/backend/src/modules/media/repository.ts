/**
 * 媒体模块仓储：files / file_refs / upload_sessions 的参数化 SQL。
 *
 * 职责：为上传、文件访问、配额、缩略图与 GC service 提供数据访问；所有查询使用绑定参数，
 * 家庭可见性通过显式 `familyId` 过滤（跨家庭统一 null/404，不泄露存在性）。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §4.6（表结构）、§6.8（上传协议）；
 * backend.md §6.1「上传完成/引用登记 = 单事务，upload_sessions 行锁，files unique sha」。
 *
 * 约束：只允许 service 层调用；本文件不开启事务，事务由调用方传入的 Tx 决定；
 * 行映射集中处理 bigint→number 与 jsonb 默认值，避免类型在 service 层扩散。
 */
import { randomUUID } from 'node:crypto';

import type { FileKind } from '@guiwei/shared';

import type { SqlExecutor } from '../../db/query.js';
import { FILE_LIVE_REFERENCE_SQL, FILE_RELEASE_GUARD_SQL } from './reference-guard.js';
import type { FileOwnerType, FileRow, UploadSessionRow } from './types.js';

/** `files` 行原始形态（pg 返回 snake_case；bigint 为 string）。 */
interface FileRowRaw {
  id: string;
  family_id: string | null;
  storage_key: string;
  sha256: Buffer;
  mime: string;
  original_name: string | null;
  size_bytes: string | number;
  kind: FileKind;
  state: 'pending' | 'committed' | 'deleted';
  source: string | null;
  width: number | null;
  height: number | null;
  meta: unknown;
  created_at: Date;
  committed_at: Date | null;
  deleted_at: Date | null;
}

/** `upload_sessions` 行原始形态。 */
interface UploadSessionRowRaw {
  id: string;
  family_id: string;
  user_id: string;
  kind: FileKind;
  mode: 'api_stream' | 'api_resumable' | 'presigned';
  declared_name: string | null;
  declared_mime: string;
  declared_size: string | number;
  sha256_expected: Buffer | null;
  received_bytes: string | number;
  part_size: number | null;
  total_parts: number | null;
  received_parts: number;
  status: 'open' | 'completed' | 'aborted' | 'expired';
  expires_at: Date;
  created_at: Date;
  completed_at: Date | null;
  final_sha256: Buffer | null;
}

/** bigint → number（媒体上限 200MB，安全）。 */
function toSafeNumber(value: string | number): number {
  return typeof value === 'number' ? value : Number.parseInt(value, 10);
}

/** 映射 files 行。 */
export function mapFileRow(raw: FileRowRaw): FileRow {
  return {
    id: raw.id,
    family_id: raw.family_id,
    storage_key: raw.storage_key,
    sha256: raw.sha256,
    mime: raw.mime,
    original_name: raw.original_name,
    size_bytes: toSafeNumber(raw.size_bytes),
    kind: raw.kind,
    state: raw.state,
    source: raw.source,
    width: raw.width,
    height: raw.height,
    meta:
      typeof raw.meta === 'object' && raw.meta !== null && !Array.isArray(raw.meta)
        ? (raw.meta as Record<string, unknown>)
        : {},
    created_at: raw.created_at,
    committed_at: raw.committed_at,
    deleted_at: raw.deleted_at,
  };
}

/** 映射 upload_sessions 行。 */
export function mapUploadSessionRow(raw: UploadSessionRowRaw): UploadSessionRow {
  return {
    id: raw.id,
    family_id: raw.family_id,
    user_id: raw.user_id,
    kind: raw.kind,
    mode: raw.mode,
    declared_name: raw.declared_name,
    declared_mime: raw.declared_mime,
    declared_size: toSafeNumber(raw.declared_size),
    sha256_expected: raw.sha256_expected,
    received_bytes: toSafeNumber(raw.received_bytes),
    part_size: raw.part_size,
    total_parts: raw.total_parts,
    received_parts: raw.received_parts,
    status: raw.status,
    expires_at: raw.expires_at,
    created_at: raw.created_at,
    completed_at: raw.completed_at,
    final_sha256: raw.final_sha256,
  };
}

/** 创建上传会话入参。 */
export interface InsertUploadSessionInput {
  readonly familyId: string;
  readonly userId: string;
  readonly kind: FileKind;
  readonly declaredName: string | null;
  readonly declaredMime: string;
  readonly declaredSize: number;
  readonly sha256ExpectedHex: string | null;
  readonly expiresAt: Date;
}

/** 插入上传会话。 */
export async function insertUploadSession(
  executor: SqlExecutor,
  input: InsertUploadSessionInput,
): Promise<UploadSessionRow> {
  const result = await executor.query<UploadSessionRowRaw>(
    `INSERT INTO upload_sessions
       (id, family_id, user_id, kind, mode, declared_name, declared_mime, declared_size,
        sha256_expected, status, expires_at)
     VALUES ($1, $2, $3, $4, 'api_stream', $5, $6, $7, $8, 'open', $9)
     RETURNING *`,
    [
      randomUUID(),
      input.familyId,
      input.userId,
      input.kind,
      input.declaredName,
      input.declaredMime,
      input.declaredSize,
      input.sha256ExpectedHex === null ? null : Buffer.from(input.sha256ExpectedHex, 'hex'),
      input.expiresAt,
    ],
  );
  return mapUploadSessionRow(result.rows[0] as UploadSessionRowRaw);
}

/** 读取上传会话（不加锁）。 */
export async function selectUploadSession(
  executor: SqlExecutor,
  uploadId: string,
): Promise<UploadSessionRow | null> {
  const result = await executor.query<UploadSessionRowRaw>('SELECT * FROM upload_sessions WHERE id = $1', [
    uploadId,
  ]);
  const row = result.rows[0];
  return row === undefined ? null : mapUploadSessionRow(row);
}

/** 读取上传会话并加行锁（完成/中止事务使用）。 */
export async function selectUploadSessionForUpdate(
  executor: SqlExecutor,
  uploadId: string,
): Promise<UploadSessionRow | null> {
  const result = await executor.query<UploadSessionRowRaw>(
    'SELECT * FROM upload_sessions WHERE id = $1 FOR UPDATE',
    [uploadId],
  );
  const row = result.rows[0];
  return row === undefined ? null : mapUploadSessionRow(row);
}

/** 更新已接收字节数（会话仍为 open）。 */
export async function updateReceivedBytes(
  executor: SqlExecutor,
  uploadId: string,
  receivedBytes: number,
): Promise<void> {
  await executor.query(
    `UPDATE upload_sessions SET received_bytes = $2 WHERE id = $1 AND status = 'open'`,
    [uploadId, receivedBytes],
  );
}

/** 标记会话完成。 */
export async function markUploadSessionCompleted(
  executor: SqlExecutor,
  uploadId: string,
  receivedBytes: number,
  finalSha256Hex?: string,
): Promise<void> {
  await executor.query(
    `UPDATE upload_sessions
        SET status = 'completed', received_bytes = $2, completed_at = now(),
            final_sha256 = COALESCE($3::bytea, final_sha256)
      WHERE id = $1 AND status = 'open'`,
    [uploadId, receivedBytes, finalSha256Hex === undefined ? null : Buffer.from(finalSha256Hex, 'hex')],
  );
}

/** 标记会话中止。 */
export async function markUploadSessionAborted(executor: SqlExecutor, uploadId: string): Promise<void> {
  await executor.query(
    `UPDATE upload_sessions SET status = 'aborted' WHERE id = $1 AND status = 'open'`,
    [uploadId],
  );
}

/** 统计家庭在有效期内的 open 会话数（并发上传上限）。 */
export async function countOpenUploadSessions(
  executor: SqlExecutor,
  familyId: string,
  now: Date,
): Promise<number> {
  const result = await executor.query<{ count: string }>(
    `SELECT count(*)::text AS count FROM upload_sessions
      WHERE family_id = $1 AND status = 'open' AND expires_at > $2`,
    [familyId, now],
  );
  return Number(result.rows[0]?.count ?? '0');
}

/** 统计家庭 open 会话声明的字节数（配额预占）。 */
export async function sumOpenUploadDeclaredBytes(
  executor: SqlExecutor,
  familyId: string,
  now: Date,
): Promise<number> {
  const result = await executor.query<{ total: string | null }>(
    `SELECT COALESCE(sum(declared_size), 0)::text AS total FROM upload_sessions
      WHERE family_id = $1 AND status = 'open' AND expires_at > $2`,
    [familyId, now],
  );
  return Number(result.rows[0]?.total ?? '0');
}

/** 过期 open 会话置 expired，返回影响行数。 */
export async function expireOpenUploadSessions(executor: SqlExecutor, now: Date): Promise<number> {
  const result = await executor.query(
    `UPDATE upload_sessions SET status = 'expired'
      WHERE status = 'open' AND expires_at <= $1`,
    [now],
  );
  return result.rowCount ?? 0;
}

/** 插入文件行入参。 */
export interface InsertFileInput {
  /** 归属家庭；null 表示系统资产（如系统目录模型派生图）。 */
  readonly familyId: string | null;
  readonly storageKey: string;
  readonly sha256Hex: string;
  readonly mime: string;
  readonly originalName: string | null;
  readonly sizeBytes: number;
  readonly kind: FileKind;
  readonly source: string;
  readonly width: number | null;
  readonly height: number | null;
  readonly meta: Readonly<Record<string, unknown>>;
}

/**
 * 插入已提交文件行。
 *
 * @remarks 唯一约束（全局 sha256 / storage_key）冲突时 `ON CONFLICT DO NOTHING` 返回 null，
 * 由调用方在**同一事务内**查询既有行判定秒传或跨家庭冲突；避免唯一冲突把事务置为 aborted。
 */
export async function insertCommittedFile(
  executor: SqlExecutor,
  input: InsertFileInput,
): Promise<FileRow | null> {
  const result = await executor.query<FileRowRaw>(
    `INSERT INTO files
       (id, family_id, storage_key, sha256, mime, original_name, size_bytes, kind, state,
        source, width, height, meta, committed_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'committed', $9, $10, $11, $12::jsonb, now())
     ON CONFLICT DO NOTHING
     RETURNING *`,
    [
      randomUUID(),
      input.familyId,
      input.storageKey,
      Buffer.from(input.sha256Hex, 'hex'),
      input.mime,
      input.originalName,
      input.sizeBytes,
      input.kind,
      input.source,
      input.width,
      input.height,
      JSON.stringify(input.meta),
    ],
  );
  const row = result.rows[0];
  return row === undefined ? null : mapFileRow(row);
}

/** 按内容哈希查询已提交文件（可选家庭过滤；全局唯一时用于跨家庭冲突判定）。 */
export async function selectCommittedFileBySha(
  executor: SqlExecutor,
  sha256Hex: string,
  familyId: string | null,
): Promise<FileRow | null> {
  const result = await executor.query<FileRowRaw>(
    `SELECT * FROM files
      WHERE sha256 = $1 AND state = 'committed' AND deleted_at IS NULL
        AND ($2::uuid IS NULL OR family_id = $2::uuid)
      LIMIT 1`,
    [Buffer.from(sha256Hex, 'hex'), familyId],
  );
  const row = result.rows[0];
  return row === undefined ? null : mapFileRow(row);
}

/**
 * 按内容哈希查询**归属完全匹配**的已提交文件（`family_id IS NOT DISTINCT FROM $2`）。
 *
 * @remarks 派生资产（系统模型 family_id=NULL、家庭模型 family_id=uuid）需要区分「不限家庭」与
 * 「仅系统资产」两种语义；上传去重用的 {@link selectCommittedFileBySha} 在传入 null 时不过滤家庭。
 *
 * @param executor 事务/池执行器。
 * @param sha256Hex 内容 sha256 十六进制。
 * @param familyId 归属家庭；null 表示仅系统资产。
 * @returns 命中文件行或 null。
 */
export async function selectCommittedFileByShaExactFamily(
  executor: SqlExecutor,
  sha256Hex: string,
  familyId: string | null,
): Promise<FileRow | null> {
  const result = await executor.query<FileRowRaw>(
    `SELECT * FROM files
      WHERE sha256 = $1 AND state = 'committed' AND deleted_at IS NULL
        AND family_id IS NOT DISTINCT FROM $2::uuid
      LIMIT 1`,
    [Buffer.from(sha256Hex, 'hex'), familyId],
  );
  const row = result.rows[0];
  return row === undefined ? null : mapFileRow(row);
}

/** 按派生键查询已生成资产（media 模块持有 files 表，models 模块经 service 调用）。 */
export async function selectFilesByDerivativeKey(
  executor: SqlExecutor,
  familyId: string | null,
  derivativeKey: string,
): Promise<readonly FileRow[]> {
  const result = await executor.query<FileRowRaw>(
    `SELECT * FROM files
      WHERE state = 'committed' AND deleted_at IS NULL
        AND family_id IS NOT DISTINCT FROM $1::uuid
        AND meta->>'derivativeKey' = $2
      ORDER BY created_at ASC`,
    [familyId, derivativeKey],
  );
  return result.rows.map(mapFileRow);
}

/** 按 ID 读取可访问文件（家庭可见：本家庭或系统文件；只返回已提交）。 */
export async function selectAccessibleFile(
  executor: SqlExecutor,
  fileId: string,
  familyId: string,
): Promise<FileRow | null> {
  const result = await executor.query<FileRowRaw>(
    `SELECT * FROM files
      WHERE id = $1 AND state = 'committed' AND deleted_at IS NULL
        AND (family_id = $2::uuid OR family_id IS NULL)
      LIMIT 1`,
    [fileId, familyId],
  );
  const row = result.rows[0];
  return row === undefined ? null : mapFileRow(row);
}

/**
 * 读取系统资产文件（`files.family_id IS NULL`、已提交、未删除）。
 *
 * @param executor 事务执行器。
 * @param fileId 文件 id。
 * @returns 文件行；不存在/非系统资产时 null。
 */
export async function selectCommittedSystemFile(
  executor: SqlExecutor,
  fileId: string,
): Promise<FileRow | null> {
  const result = await executor.query<FileRowRaw>(
    `SELECT * FROM files
      WHERE id = $1 AND family_id IS NULL AND state = 'committed' AND deleted_at IS NULL
      LIMIT 1`,
    [fileId],
  );
  const row = result.rows[0];
  return row === undefined ? null : mapFileRow(row);
}

/** 按 ID 读取文件（worker/系统用途，不做家庭过滤；调用方负责权限）。 */
export async function selectFileById(executor: SqlExecutor, fileId: string): Promise<FileRow | null> {
  const result = await executor.query<FileRowRaw>('SELECT * FROM files WHERE id = $1', [fileId]);
  const row = result.rows[0];
  return row === undefined ? null : mapFileRow(row);
}

/** 统计家庭已提交文件占用字节（配额）。 */
export async function sumFamilyCommittedBytes(
  executor: SqlExecutor,
  familyId: string,
): Promise<number> {
  const result = await executor.query<{ total: string | null }>(
    `SELECT COALESCE(sum(size_bytes), 0)::text AS total FROM files
      WHERE family_id = $1 AND state = 'committed'`,
    [familyId],
  );
  return Number(result.rows[0]?.total ?? '0');
}

/** 更新文件 meta（缩略图派生引用等）。 */
export async function updateFileMeta(
  executor: SqlExecutor,
  fileId: string,
  meta: Readonly<Record<string, unknown>>,
): Promise<void> {
  await executor.query('UPDATE files SET meta = $2::jsonb WHERE id = $1', [
    fileId,
    JSON.stringify(meta),
  ]);
}

/**
 * 给文件打上「被条码商品图导入复用」标记（只追加 meta，不改字节或 kind）。
 *
 * @param executor 事务执行器。
 * @param fileId 文件 ID。
 * @remarks 历史迁移据此排除条码来源文件；同内容被用户上传先登记时仍保守跳过迁移。
 */
export async function markFileBarcodeSource(executor: SqlExecutor, fileId: string): Promise<void> {
  await executor.query(
    `UPDATE files SET meta = meta || '{"barcodeSource":true}'::jsonb WHERE id = $1`,
    [fileId],
  );
}

/** 查询由某源文件派生的文件行（按 meta.sourceFileId）。 */
export async function selectDerivedFiles(
  executor: SqlExecutor,
  sourceFileId: string,
): Promise<readonly FileRow[]> {
  const result = await executor.query<FileRowRaw>(
    `SELECT * FROM files
      WHERE state = 'committed' AND deleted_at IS NULL
        AND meta->>'sourceFileId' = $1`,
    [sourceFileId],
  );
  return result.rows.map(mapFileRow);
}

/**
 * 登记文件引用（幂等；供 items/models 等模块在自身事务内调用）。
 *
 * 迁移 0016 把 `file_refs` 唯一键扩为 `(file_id, owner_type, owner_id, owner_revision)`
 * （`NULLS NOT DISTINCT`，模型资产按 revision 引用）；此处不区分 revision，显式写入 NULL 并按
 * 四列推断冲突目标，避免旧三列 ON CONFLICT 在新 schema 下报 42P10。
 */
export async function attachFileRef(
  executor: SqlExecutor,
  fileId: string,
  ownerType: FileOwnerType,
  ownerId: string,
): Promise<void> {
  await executor.query(
    `INSERT INTO file_refs (file_id, owner_type, owner_id, owner_revision)
     VALUES ($1, $2, $3, NULL)
     ON CONFLICT (file_id, owner_type, owner_id, owner_revision) DO NOTHING`,
    [fileId, ownerType, ownerId],
  );
}

/** 解除文件引用（幂等）。 */
export async function releaseFileRef(
  executor: SqlExecutor,
  fileId: string,
  ownerType: FileOwnerType,
  ownerId: string,
): Promise<void> {
  await executor.query(
    'DELETE FROM file_refs WHERE file_id = $1 AND owner_type = $2 AND owner_id = $3',
    [fileId, ownerType, ownerId],
  );
}

/**
 * 锁定 files 行（引用生命周期串行化）。
 *
 * @remarks 解引用/登记引用在检查「是否还有引用」前加行锁，避免并发 release 各自看到对方未提交
 * 的 file_refs 而都不软删（READ COMMITTED 竞态）。
 */
export async function lockFileRow(executor: SqlExecutor, fileId: string): Promise<void> {
  await executor.query('SELECT id FROM files WHERE id = $1 FOR UPDATE', [fileId]);
}

/** 统计文件引用数。 */
export async function countFileRefs(executor: SqlExecutor, fileId: string): Promise<number> {
  const result = await executor.query<{ count: string }>(
    'SELECT count(*)::text AS count FROM file_refs WHERE file_id = $1',
    [fileId],
  );
  return Number(result.rows[0]?.count ?? '0');
}

/**
 * 若无剩余 `file_refs` 引用，则软删文件（`state='deleted'`、`deleted_at=now()`）。
 *
 * @remarks 解引用事务内调用：软删后内容路由立即 404，物理字节保留给 GC 宽限回收。
 * 只处理 committed 且未删除的文件；返回是否发生了软删。
 */
export async function softDeleteFileIfUnreferenced(
  executor: SqlExecutor,
  fileId: string,
): Promise<boolean> {
  const result = await executor.query(
    `UPDATE files f
        SET state = 'deleted', deleted_at = now()
      WHERE f.id = $1 AND f.state = 'committed' AND f.deleted_at IS NULL
        AND NOT ${FILE_RELEASE_GUARD_SQL}`,
    [fileId],
  );
  return (result.rowCount ?? 0) > 0;
}

/**
 * 恢复软删文件为 committed（重新登记引用前调用；GC 宽限期内的恢复路径）。
 *
 * @param executor 事务执行器。
 * @param fileId 文件 ID。
 * @returns 是否恢复成功（文件不存在/未软删时为 false）。
 */
export async function reviveSoftDeletedFile(executor: SqlExecutor, fileId: string): Promise<boolean> {
  const result = await executor.query(
    `UPDATE files SET state = 'committed', deleted_at = NULL
      WHERE id = $1 AND state = 'deleted'`,
    [fileId],
  );
  return (result.rowCount ?? 0) > 0;
}

/** 对账结果：软删数与因“非终态 Run 资产”而保留的文件数（审计标记）。 */
export interface ReconcileUnreferencedFilesResult {
  /** 本次软删的 committed 文件数。 */
  readonly deleted: number;
  /** 满足删除条件但因属于非终态 Run 资产而保留的文件数。 */
  readonly protectedRunAssets: number;
}

/**
 * 非终态 Run 状态：其媒体资产在引用对账中受保护。
 *
 * @remarks 等待人工确认（`waiting_human`）的 Run 可能停留任意长（如 `needs_revision`），
 * 期间检查点/预览资产尚未登记 `file_refs`；若只按引用对账会被误删。
 */
const NON_TERMINAL_RUN_STATUSES = ['queued', 'running', 'waiting_human'] as const;

/** 非终态 Run 资产的保护范围（Run id + 检查点五视图文件 id）。 */
interface RunAssetScope {
  readonly runIds: readonly string[];
  readonly fileIds: readonly string[];
}

/**
 * 读取非终态 Run 的媒体归属范围（`files.meta.runId` + 检查点五视图 `imageIdentity.images[].fileId`）。
 *
 * @param executor 事务执行器。
 * @returns Run id 列表与检查点显式引用的文件 id 列表。
 * @internal
 */
async function selectRunAssetScope(executor: SqlExecutor): Promise<RunAssetScope> {
  const result = await executor.query<{ id: string; images: unknown }>(
    `SELECT r.id,
            CASE WHEN jsonb_typeof(r.checkpoint->'imageIdentity'->'images') = 'array'
                 THEN r.checkpoint->'imageIdentity'->'images'
                 ELSE '[]'::jsonb END AS images
       FROM runs r
      WHERE r.status = ANY($1::text[])`,
    [NON_TERMINAL_RUN_STATUSES],
  );
  const runIds: string[] = [];
  const fileIds: string[] = [];
  for (const row of result.rows) {
    runIds.push(row.id);
    if (!Array.isArray(row.images)) continue;
    for (const image of row.images) {
      const fileId = (image as { readonly fileId?: unknown } | null)?.fileId;
      if (typeof fileId === 'string') fileIds.push(fileId);
    }
  }
  return { runIds, fileIds };
}

/**
 * 统计“满足软删条件但被非终态 Run 资产保护”的文件数（审计标记用）。
 *
 * @param executor 事务执行器。
 * @param olderThanMs 宽限期（毫秒）。
 * @param scope 非终态 Run 资产范围。
 * @returns 被保留的文件数。
 * @internal
 */
async function countProtectedRunAssets(
  executor: SqlExecutor,
  olderThanMs: number,
  scope: RunAssetScope,
): Promise<number> {
  const result = await executor.query<{ count: string }>(
    `SELECT count(*)::text AS count
       FROM files f
      WHERE f.state = 'committed' AND f.deleted_at IS NULL
        AND f.created_at < now() - make_interval(secs => $1)
        AND NOT EXISTS (SELECT 1 FROM file_refs r WHERE r.file_id = f.id)
        AND (f.id::text = ANY($2::text[]) OR COALESCE(f.meta->>'runId', '') = ANY($3::text[]))`,
    [olderThanMs / 1000, scope.fileIds, scope.runIds],
  );
  return Number(result.rows[0]?.count ?? '0');
}

/**
 * 对账修复：把超过宽限期仍无任何 `file_refs` 引用的 committed 文件软删。
 *
 * @remarks 用于覆盖历史脏数据/漏解除引用的修复；正常路径由 {@link softDeleteFileIfUnreferenced}
 * 在解引用事务内即时软删。宽限期避免与「上传完成 → 业务登记引用」之间的窗口竞争。
 *
 * **非终态 Run 保护**：非终态 Run（`queued`/`running`/`waiting_human`）的媒体资产可能尚未登记
 * `file_refs`（生成中的检查点预览、待修改 Run 的五视图）；这类文件按 `files.meta.runId` 或
 * Run 检查点五视图引用排除在软删之外，否则 24h 后会把待确认/待修改 Run 的预览图删掉。
 *
 * @param executor 事务执行器。
 * @param olderThanMs 宽限期（毫秒）；默认 24 小时。
 * @returns 软删文件数与被 Run 资产保护而保留的文件数。
 */
export async function reconcileUnreferencedFiles(
  executor: SqlExecutor,
  olderThanMs = 24 * 60 * 60 * 1_000,
): Promise<ReconcileUnreferencedFilesResult> {
  const scope = await selectRunAssetScope(executor);
  const protectedRunAssets = await countProtectedRunAssets(executor, olderThanMs, scope);
  const result = await executor.query(
    `UPDATE files f
        SET state = 'deleted', deleted_at = now()
      WHERE f.state = 'committed' AND f.deleted_at IS NULL
        AND f.created_at < now() - make_interval(secs => $1)
        AND NOT ${FILE_LIVE_REFERENCE_SQL}
        AND NOT (f.id::text = ANY($2::text[]))
        AND NOT (COALESCE(f.meta->>'runId', '') = ANY($3::text[]))`,
    [olderThanMs / 1000, scope.fileIds, scope.runIds],
  );
  return { deleted: result.rowCount ?? 0, protectedRunAssets };
}

/** 列出可物理清理的软删文件（超过宽限期且无引用）。 */
export async function listPurgeableFiles(
  executor: SqlExecutor,
  olderThan: Date,
  limit: number,
): Promise<readonly FileRow[]> {
  const result = await executor.query<FileRowRaw>(
    `SELECT * FROM files f
      WHERE f.state = 'deleted' AND f.deleted_at IS NOT NULL AND f.deleted_at < $1
        AND NOT ${FILE_LIVE_REFERENCE_SQL}
      ORDER BY f.deleted_at ASC
      LIMIT $2`,
    [olderThan, limit],
  );
  return result.rows.map(mapFileRow);
}

/** 查询全部文件 storage_key（GC 判断对象是否仍被引用）。 */
export async function listAllStorageKeys(executor: SqlExecutor): Promise<ReadonlySet<string>> {
  const result = await executor.query<{ storage_key: string }>('SELECT DISTINCT storage_key FROM files');
  return new Set(result.rows.map((row) => row.storage_key));
}

/** 软删文件行（物理清理完成后标记；保留审计与历史）。 */
export async function markFilePurged(executor: SqlExecutor, fileId: string): Promise<void> {
  await executor.query(
    `UPDATE files SET meta = meta || '{"purged":true}'::jsonb WHERE id = $1 AND state = 'deleted'`,
    [fileId],
  );
}

/** 审计写入入参。 */
export interface MediaAuditInput {
  readonly familyId: string;
  readonly actorUserId: string;
  readonly action: string;
  readonly entityType: string;
  readonly entityId: string;
  readonly summary: Readonly<Record<string, unknown>>;
  readonly requestId: string | null;
}

/** 写入业务审计（只追加表；与业务写同事务）。 */
export async function insertMediaAudit(executor: SqlExecutor, input: MediaAuditInput): Promise<void> {
  await executor.query(
    `INSERT INTO audit_logs
       (id, family_id, actor_user_id, action, entity_type, entity_id, result, summary, request_id)
     VALUES ($1, $2, $3, $4, $5, $6, 'success', $7::jsonb, $8)`,
    [
      randomUUID(),
      input.familyId,
      input.actorUserId,
      input.action,
      input.entityType,
      input.entityId,
      JSON.stringify(input.summary),
      input.requestId,
    ],
  );
}

/** 上传拒绝审计入参（失败事件；`entityId` 可为 null，例如创建阶段即被拒绝）。 */
export interface MediaRejectionAuditInput {
  readonly familyId: string;
  readonly actorUserId: string;
  readonly action: string;
  readonly entityType: string;
  readonly entityId: string | null;
  readonly failureCode: string;
  readonly summary: Readonly<Record<string, unknown>>;
  readonly requestId: string | null;
}

/**
 * 写入上传拒绝审计（`result=failure`）。
 *
 * @remarks 用于在业务事务回滚后仍留下拒绝证据；摘要由调用方脱敏（不含文件名、原始字节或磁盘路径）。
 */
export async function insertMediaRejectionAudit(
  executor: SqlExecutor,
  input: MediaRejectionAuditInput,
): Promise<void> {
  await executor.query(
    `INSERT INTO audit_logs
       (id, family_id, actor_user_id, action, entity_type, entity_id, result, failure_code, summary, request_id)
     VALUES ($1, $2, $3, $4, $5, $6, 'failure', $7, $8::jsonb, $9)`,
    [
      randomUUID(),
      input.familyId,
      input.actorUserId,
      input.action,
      input.entityType,
      input.entityId,
      input.failureCode,
      JSON.stringify(input.summary),
      input.requestId,
    ],
  );
}
