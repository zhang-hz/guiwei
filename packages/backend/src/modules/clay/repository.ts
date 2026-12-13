/**
 * Clay 旧 revision 域仓储（渲染/内容链保留部分）：`clay_model_revisions` 读取与派生列写入。
 *
 * 职责：`clay_models` 身份读取与 `clay_model_revisions` 不可变内容写入/读取、revision 序号
 * advisory lock、渲染派生列更新；行类型保持数据库 snake_case（`types.ts`），事务边界由调用方持有。
 *
 * 边界：旧目录/发布/发行/审查表与代码已删除（新模型库走 `model-library/**` 与 `models`/
 * `model_revisions`）；本文件仅保留生成/渲染内部仍依赖的 `clay_models`/`clay_model_revisions`
 * 读路径，不再提供目录/发布/元数据生命周期操作（旧目录/发布/审查表已删除）。
 *
 * 依赖方向：`db/query` 执行器与本地 `types.ts`；禁止依赖 model-library 写服务。
 *
 * 关键不变量：revision 内容列只 INSERT；派生列只 UPDATE；revision 序号由 advisory lock 串行分配。
 *
 * 权威文档：`docs/architecture/implementation/model-harness.md`（渲染/内容链）；
 * `docs/architecture/implementation/model-library.md` §2.3（新模型库边界）。
 */
import type { SqlExecutor } from '../../db/query.js';
import type { ClayModelRow, ClayRevisionRow } from './types.js';

/** 行查询结果（pg 结果行按列名取值；类型由 SQL 保证）。 */
type Row = Record<string, unknown>;

/** 把 unknown 行读取为指定类型（仅做结构信任，不做运行时校验）。 */
function asRows<T>(rows: readonly Row[]): T[] {
  return rows as unknown as T[];
}

/**
 * 判断是否为唯一键冲突（PostgreSQL 23505）。
 *
 * @param error 任意错误值。
 * @returns 唯一冲突返回 true。
 */
export function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: unknown }).code === '23505'
  );
}

/**
 * 按 id 读取旧模型行（不过滤软删，由调用方判断）。
 *
 * @param executor 事务/池执行器。
 * @param modelId 模型 id。
 * @returns 模型行或 null。
 */
export async function selectClayModel(
  executor: SqlExecutor,
  modelId: string,
): Promise<ClayModelRow | null> {
  const result = await executor.query<Row>(`SELECT * FROM clay_models WHERE id = $1`, [modelId]);
  const row = result.rows[0];
  return row === undefined ? null : (asRows<ClayModelRow>([row])[0] as ClayModelRow);
}

/**
 * 触碰模型 updated_at（revision 写入后调用；不产全局 version）。
 *
 * @param executor 事务执行器。
 * @param modelId 模型 id。
 * @param updatedBy 更新者用户 id（可空）。
 */
export async function touchClayModel(
  executor: SqlExecutor,
  modelId: string,
  updatedBy: string | null,
): Promise<void> {
  await executor.query(
    `UPDATE clay_models SET updated_at = now(), updated_by = $2 WHERE id = $1`,
    [modelId, updatedBy],
  );
}

/**
 * 取得模型下一个 revision 号（advisory lock 保证同模型串行分配）。
 *
 * @param executor 事务执行器。
 * @param modelId 模型 id。
 * @returns 下一个 revision 号（从 1 开始）。
 */
export async function lockClayRevisionSequence(
  executor: SqlExecutor,
  modelId: string,
): Promise<number> {
  await executor.query('SELECT pg_advisory_xact_lock(hashtext($1))', [modelId]);
  const result = await executor.query<{ next: number }>(
    `SELECT COALESCE(MAX(revision), 0) + 1 AS next
       FROM clay_model_revisions WHERE model_id = $1`,
    [modelId],
  );
  return Number(result.rows[0]?.next ?? 1);
}

/**
 * 插入不可变 revision 行。
 *
 * @param executor 事务执行器。
 * @param input revision 内容与版本向量。
 * @returns 插入后的 revision 行。
 * @throws {Error} 插入未返回行时抛出（不可达路径显式失败）。
 */
export async function insertClayRevision(
  executor: SqlExecutor,
  input: {
    readonly modelId: string;
    readonly revision: number;
    readonly revisionHash: string;
    readonly sourceHash: string;
    readonly irHash: string;
    readonly source: string;
    readonly sourceBytes: number;
    readonly ir: unknown;
    readonly irBytes: number;
    readonly versions: {
      readonly kitVersion: string;
      readonly clayIrVersion: number;
      readonly compilerVersion: string;
      readonly sandboxVersion: string;
      readonly qualityProfile: string;
    };
    readonly compileColor: string;
    readonly compileDimsCm: readonly [number, number, number];
    readonly nodeCount: number;
    readonly partCount: number;
    readonly triangleCount: number;
    readonly origin: string;
    readonly generator: string | null;
    readonly runId: string | null;
    readonly referenceFileIds: readonly string[];
    readonly paletteRemap: unknown;
    readonly status: 'processing' | 'available';
    readonly createdBy: string | null;
  },
): Promise<ClayRevisionRow> {
  const result = await executor.query<Row>(
    `INSERT INTO clay_model_revisions (
       model_id, revision, revision_hash, source_hash, ir_hash, source, source_bytes, ir, ir_bytes,
       kit_version, clay_ir_version, compiler_version, sandbox_version, quality_profile,
       compile_color, compile_dims_cm, node_count, part_count, triangle_count, origin, generator,
       run_id, reference_file_ids, palette_remap, status, created_by)
     VALUES ($1, $2, $3::bytea, $4::bytea, $5::bytea, $6, $7, $8::jsonb, $9,
             $10, $11, $12, $13, $14, $15, $16::jsonb, $17, $18, $19, $20, $21,
             $22, $23::uuid[], $24::jsonb, $25, $26)
     RETURNING *`,
    [
      input.modelId,
      input.revision,
      Buffer.from(input.revisionHash, 'hex'),
      Buffer.from(input.sourceHash, 'hex'),
      Buffer.from(input.irHash, 'hex'),
      input.source,
      input.sourceBytes,
      JSON.stringify(input.ir),
      input.irBytes,
      input.versions.kitVersion,
      input.versions.clayIrVersion,
      input.versions.compilerVersion,
      input.versions.sandboxVersion,
      input.versions.qualityProfile,
      input.compileColor,
      JSON.stringify(input.compileDimsCm),
      input.nodeCount,
      input.partCount,
      input.triangleCount,
      input.origin,
      input.generator,
      input.runId,
      [...input.referenceFileIds],
      JSON.stringify(input.paletteRemap),
      input.status,
      input.createdBy,
    ],
  );
  const row = result.rows[0];
  if (row === undefined) {
    throw new Error('clay_model_revisions 插入未返回行');
  }
  return asRows<ClayRevisionRow>([row])[0] as ClayRevisionRow;
}

/**
 * 按 `(model_id, revision)` 读取 revision。
 *
 * @param executor 事务/池执行器。
 * @param modelId 模型 id。
 * @param revision revision 号。
 * @returns revision 行或 null。
 */
export async function selectClayRevision(
  executor: SqlExecutor,
  modelId: string,
  revision: number,
): Promise<ClayRevisionRow | null> {
  const result = await executor.query<Row>(
    `SELECT * FROM clay_model_revisions WHERE model_id = $1 AND revision = $2`,
    [modelId, revision],
  );
  const row = result.rows[0];
  return row === undefined ? null : (asRows<ClayRevisionRow>([row])[0] as ClayRevisionRow);
}

/**
 * 按内容哈希读取同模型既有 revision（去重）。
 *
 * @param executor 事务/池执行器。
 * @param modelId 模型 id。
 * @param revisionHash revision 哈希（64 位十六进制）。
 * @returns revision 行或 null。
 */
export async function selectClayRevisionByHash(
  executor: SqlExecutor,
  modelId: string,
  revisionHash: string,
): Promise<ClayRevisionRow | null> {
  const result = await executor.query<Row>(
    `SELECT * FROM clay_model_revisions WHERE model_id = $1 AND revision_hash = $2::bytea`,
    [modelId, Buffer.from(revisionHash, 'hex')],
  );
  const row = result.rows[0];
  return row === undefined ? null : (asRows<ClayRevisionRow>([row])[0] as ClayRevisionRow);
}

/**
 * 读取模型全部 revision（新→旧）。
 *
 * @param executor 事务/池执行器。
 * @param modelId 模型 id。
 * @returns revision 行（按 revision 降序）。
 */
export async function selectClayRevisions(
  executor: SqlExecutor,
  modelId: string,
): Promise<ClayRevisionRow[]> {
  const result = await executor.query<Row>(
    `SELECT * FROM clay_model_revisions WHERE model_id = $1 ORDER BY revision DESC`,
    [modelId],
  );
  return asRows<ClayRevisionRow>(result.rows);
}

/**
 * 批量读取 revision（`(model_id, revision)` 键）。
 *
 * @param executor 事务/池执行器。
 * @param keys 模型 id 与 revision 号组合。
 * @returns revision 行；空输入返回空数组。
 */
export async function selectClayRevisionsByKeys(
  executor: SqlExecutor,
  keys: readonly { readonly modelId: string; readonly revision: number }[],
): Promise<ClayRevisionRow[]> {
  if (keys.length === 0) {
    return [];
  }
  const result = await executor.query<Row>(
    `SELECT r.*
       FROM clay_model_revisions r
       JOIN unnest($1::uuid[], $2::int[]) AS k(model_id, revision)
         ON r.model_id = k.model_id AND r.revision = k.revision`,
    [keys.map((key) => key.modelId), keys.map((key) => key.revision)],
  );
  return asRows<ClayRevisionRow>(result.rows);
}

/**
 * revision 派生列更新（内容列/哈希列禁止 UPDATE）。
 *
 * @param executor 事务执行器。
 * @param modelId 模型 id。
 * @param revision revision 号。
 * @param patch 派生列（状态/渲染键/缩略图/预览/评价摘要）。
 */
export async function updateClayRevisionDerived(
  executor: SqlExecutor,
  modelId: string,
  revision: number,
  patch: {
    readonly status?: 'available' | 'deprecated' | 'archived';
    readonly renderKey?: string | null;
    readonly thumbFileId?: string | null;
    readonly previewFileIds?: readonly string[];
    readonly reviewSummary?: unknown;
  },
): Promise<void> {
  const sets: string[] = [];
  const params: unknown[] = [modelId, revision];
  const push = (column: string, value: unknown, cast = ''): void => {
    params.push(value);
    sets.push(`${column} = $${params.length}${cast}`);
  };
  if (patch.status !== undefined) push('status', patch.status);
  if (patch.renderKey !== undefined) push('render_key', patch.renderKey);
  if (patch.thumbFileId !== undefined) push('thumb_file_id', patch.thumbFileId);
  if (patch.previewFileIds !== undefined) push('preview_file_ids', [...patch.previewFileIds], '::uuid[]');
  if (patch.reviewSummary !== undefined) push('review_summary', JSON.stringify(patch.reviewSummary), '::jsonb');
  if (sets.length === 0) {
    return;
  }
  sets.push('updated_at = now()');
  await executor.query(
    `UPDATE clay_model_revisions SET ${sets.join(', ')} WHERE model_id = $1 AND revision = $2`,
    params,
  );
}

/**
 * 查询模型上另一个进行中的 Clay 任务（单写者校验）。
 *
 * @param executor 事务/池执行器。
 * @param modelId 目标模型 id。
 * @param excludeJobId 正在写入该模型内容的当前任务 id；自身不算并发写者。
 * @returns 另一个进行中任务 id；无则 null。
 */
export async function selectActiveClayJobId(
  executor: SqlExecutor,
  modelId: string,
  excludeJobId: string | null = null,
): Promise<string | null> {
  const result = await executor.query<{ id: string }>(
    `SELECT j.id FROM jobs j
       LEFT JOIN LATERAL (
         SELECT r.input
           FROM runs r
          WHERE r.job_id = j.id
          ORDER BY r.created_at DESC
          LIMIT 1
       ) r ON true
      WHERE COALESCE(NULLIF(j.payload->>'modelId', ''), NULLIF(r.input->>'modelId', '')) = $1
        AND j.type LIKE 'clay.%'
        AND j.status IN ('queued', 'running')
        AND ($2::uuid IS NULL OR j.id <> $2::uuid)
      ORDER BY j.created_at DESC LIMIT 1`,
    [modelId, excludeJobId],
  );
  return result.rows[0]?.id ?? null;
}
