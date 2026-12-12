/**
 * 模型库仓储：`library_state`、`models`、`model_revisions` 的参数化 SQL 与行映射。
 *
 * 职责：提供环境状态锁/目录版本推进、Model 聚合读写、Revision 只增登记与审核当前状态更新；
 * 所有方法接收调用方事务执行器（`Tx`/`SystemTx`），事务边界由命令服务持有。
 *
 * 边界：不实现权限判定（谓词在 `permissions.ts`，查询过滤在 `catalog-read-repository.ts`）；
 * 不写 target/batch/run（`workbench-repository.ts`）；不登记媒体引用（媒体资产端口负责）。
 * 禁止：拼接用户输入进 SQL（全部参数绑定）、事务外写、直接删除 revision（只随模型硬删除级联）。
 *
 * 依赖方向：只依赖 `db/uow` 类型、`db/advisory-lock` 约定的锁名与本模块类型/纯函数；
 * 禁止依赖 HTTP/Fastify 或内容生产链内部。
 *
 * 关键不变量：
 * - `models.current_revision_digest` 只由发布/预览确认/提升/导入/cutover 移动，且必须属于本模型；
 * - 目录版本在每个改变目录可观察状态的命令中恰好递增一次；
 * - revision 内容列没有更新路径；审核字段可被重审覆盖且状态与时间成对。
 *
 * 权威文档：`docs/architecture/implementation/model-library.md` §3、§4.3、§6、§10；
 * 物理 DDL：`packages/backend/migrations/0037_model_library.sql`。
 */
import type { ModelLibraryScope, ModelReviewStatus } from '@guiwei/shared';

import { ModelLibraryError, assetInvalid, notReady } from './errors.js';
import type {
  LibraryStateRow,
  ModelLibrarySqlExecutor,
  ModelRevisionAssetRow,
  ModelRevisionRow,
  ModelRow,
} from './types.js';

/** 全局模型库写锁名（环境级状态迁移串行化；元数据修改不取此锁）。 */
export const MODEL_LIBRARY_WRITE_LOCK = 'guiwei:model-library:write';

/** 原始行形状（pg 返回列名；jsonb/数组按驱动反序列化）。 */
type Raw = Record<string, unknown>;

/**
 * 读取环境状态单例行（不加锁）。
 *
 * @param executor 事务执行器。
 * @returns 环境状态行；行缺失（未初始化）返回 null，由命令 fail-closed。
 */
export async function selectLibraryState(
  executor: ModelLibrarySqlExecutor,
): Promise<LibraryStateRow | null> {
  const result = await executor.query<Raw>(
    `SELECT id, active_runtime_profile, catalog_version, current_release_digest, updated_at
       FROM library_state WHERE id = 1`,
  );
  const row = result.rows[0];
  return row === undefined ? null : mapLibraryState(row);
}

/**
 * 锁定并读取环境状态单例行（`SELECT ... FOR UPDATE`）。
 *
 * @param executor 事务执行器。
 * @returns 环境状态行。
 * @throws {@link import('./errors.js').ModelLibraryError} 行缺失时 `NOT_READY`（fail-closed）。
 */
export async function lockLibraryState(
  executor: ModelLibrarySqlExecutor,
): Promise<LibraryStateRow> {
  const result = await executor.query<Raw>(
    `SELECT id, active_runtime_profile, catalog_version, current_release_digest, updated_at
       FROM library_state WHERE id = 1 FOR UPDATE`,
  );
  const row = result.rows[0];
  if (row === undefined) {
    throw notReady('模型库环境状态未初始化（library_state 缺失）');
  }
  return mapLibraryState(row);
}

/**
 * 推进目录版本一次（只用于改变目录可观察状态的命令）。
 *
 * @param executor 事务执行器。
 * @returns 递增后的目录版本。
 */
export async function bumpCatalogVersion(executor: ModelLibrarySqlExecutor): Promise<number> {
  const result = await executor.query<{ catalog_version: string }>(
    `UPDATE library_state
        SET catalog_version = catalog_version + 1, updated_at = now()
      WHERE id = 1
    RETURNING catalog_version`,
  );
  const row = result.rows[0];
  if (row === undefined) {
    throw notReady('模型库环境状态未初始化（library_state 缺失）');
  }
  return Number(row.catalog_version);
}

/**
 * 置空 `current_release_digest`（系统当前集偏离最近导入发行物时）。
 *
 * @param executor 事务执行器。
 */
export async function clearReleaseDigest(executor: ModelLibrarySqlExecutor): Promise<void> {
  await executor.query(
    `UPDATE library_state SET current_release_digest = NULL WHERE id = 1 AND current_release_digest IS NOT NULL`,
  );
}

/**
 * 写入最近成功导入的发行物摘要。
 *
 * @param executor 事务执行器。
 * @param manifestDigest 发行物摘要（`sha256:` 格式）。
 */
export async function setReleaseDigest(
  executor: ModelLibrarySqlExecutor,
  manifestDigest: string,
): Promise<void> {
  await executor.query(
    `UPDATE library_state SET current_release_digest = $1, updated_at = now() WHERE id = 1`,
    [manifestDigest],
  );
}

/**
 * 尝试获取事务级全局模型库写锁（非阻塞）。
 *
 * @param executor 事务执行器。
 * @returns 获取成功返回 true；被其他导入/切换占用返回 false。
 */
export async function tryLockModelLibraryWrite(
  executor: ModelLibrarySqlExecutor,
): Promise<boolean> {
  const result = await executor.query<{ locked: boolean }>(
    `SELECT pg_try_advisory_xact_lock(hashtextextended($1, 0)) AS locked`,
    [MODEL_LIBRARY_WRITE_LOCK],
  );
  return result.rows[0]?.locked === true;
}

/** 等价的领域错误事实：写锁不可得时命令返回 `MODEL_RELEASE_LOCKED`。 */
export async function lockModelLibraryWriteOrThrow(
  executor: ModelLibrarySqlExecutor,
): Promise<void> {
  if (!(await tryLockModelLibraryWrite(executor))) {
    throw new ModelLibraryError(
      'MODEL_RELEASE_LOCKED',
      '模型库环境级写操作正在进行，请稍后重试',
    );
  }
}

/**
 * 插入草稿模型。
 *
 * @param executor 事务执行器。
 * @param input 模型字段（服务端生成 id；不接受客户端 id）。
 * @returns 插入后的模型行。
 */
export async function insertModel(
  executor: ModelLibrarySqlExecutor,
  input: {
    readonly id: string;
    readonly scope: ModelLibraryScope;
    readonly familyId: string | null;
    readonly name: string;
    readonly description: string | null;
    readonly category: string | null;
    readonly tags: readonly string[];
    readonly coverAssetDigest: string | null;
    readonly createdBy: string;
    readonly now: Date;
  },
): Promise<ModelRow> {
  const result = await executor.query<Raw>(
    `INSERT INTO models (
       id, scope, family_id, name, description, category, tags, cover_asset_digest,
       current_revision_digest, published_at, published_by, version, created_by, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NULL, NULL, NULL, 1, $9, $10, $10)
     RETURNING *`,
    [
      input.id,
      input.scope,
      input.familyId,
      input.name,
      input.description,
      input.category,
      input.tags,
      input.coverAssetDigest,
      input.createdBy,
      input.now,
    ],
  );
  return mapModel(requireRow(result.rows[0], '模型插入未返回行'));
}

/**
 * 按 id 读取模型（不加锁）。
 *
 * @param executor 事务执行器。
 * @param modelId 模型 id。
 * @returns 模型行；不存在返回 null。
 */
export async function selectModel(
  executor: ModelLibrarySqlExecutor,
  modelId: string,
): Promise<ModelRow | null> {
  const result = await executor.query<Raw>(`SELECT * FROM models WHERE id = $1`, [modelId]);
  const row = result.rows[0];
  return row === undefined ? null : mapModel(row);
}

/**
 * 按 id 锁定模型行（`SELECT ... FOR UPDATE`；锁序 `library_state → models`）。
 *
 * @param executor 事务执行器。
 * @param modelId 模型 id。
 * @returns 模型行；不存在返回 null。
 */
export async function lockModel(
  executor: ModelLibrarySqlExecutor,
  modelId: string,
): Promise<ModelRow | null> {
  const result = await executor.query<Raw>(`SELECT * FROM models WHERE id = $1 FOR UPDATE`, [modelId]);
  const row = result.rows[0];
  return row === undefined ? null : mapModel(row);
}

/**
 * 更新公开元数据（乐观锁：`version` 匹配才写，成功后 `version+1`）。
 *
 * @param executor 事务执行器。
 * @param modelId 模型 id。
 * @param expectedVersion `If-Match` 期望版本。
 * @param patch 待更新字段（undefined 表示不变）。
 * @param now 更新时间。
 * @returns 更新后的模型行；版本不匹配返回 null。
 */
export async function updateModelMetadata(
  executor: ModelLibrarySqlExecutor,
  modelId: string,
  expectedVersion: number,
  patch: {
    readonly name?: string;
    readonly description?: string | null;
    readonly category?: string | null;
    readonly tags?: readonly string[];
    readonly coverAssetDigest?: string | null;
  },
  now: Date,
): Promise<ModelRow | null> {
  const result = await executor.query<Raw>(
    `UPDATE models
        SET name = COALESCE($3, name),
            description = CASE WHEN $4::boolean THEN $5 ELSE description END,
            category = CASE WHEN $6::boolean THEN $7 ELSE category END,
            tags = CASE WHEN $8::boolean THEN $9::text[] ELSE tags END,
            cover_asset_digest = CASE WHEN $10::boolean THEN $11 ELSE cover_asset_digest END,
            version = version + 1,
            updated_at = $12
      WHERE id = $1 AND version = $2
    RETURNING *`,
    [
      modelId,
      expectedVersion,
      patch.name ?? null,
      patch.description !== undefined,
      patch.description ?? null,
      patch.category !== undefined,
      patch.category ?? null,
      patch.tags !== undefined,
      patch.tags === undefined ? null : [...patch.tags],
      patch.coverAssetDigest !== undefined,
      patch.coverAssetDigest ?? null,
      now,
    ],
  );
  const row = result.rows[0];
  return row === undefined ? null : mapModel(row);
}

/**
 * 移动当前发布指针（乐观锁；同 revision 重复发布是调用方判定后的 no-op）。
 *
 * @param executor 事务执行器。
 * @param input 模型 id、期望版本、目标 revision 摘要、发布者与时间。
 * @returns 更新后的模型行；版本不匹配返回 null。
 */
export async function moveModelPointer(
  executor: ModelLibrarySqlExecutor,
  input: {
    readonly modelId: string;
    readonly expectedVersion: number;
    readonly contentDigest: string;
    readonly publishedBy: string;
    readonly now: Date;
  },
): Promise<ModelRow | null> {
  const result = await executor.query<Raw>(
    `UPDATE models
        SET current_revision_digest = $3,
            published_at = $4,
            published_by = $5,
            version = version + 1,
            updated_at = $4
      WHERE id = $1 AND version = $2
    RETURNING *`,
    [input.modelId, input.expectedVersion, input.contentDigest, input.now, input.publishedBy],
  );
  const row = result.rows[0];
  return row === undefined ? null : mapModel(row);
}

/**
 * 把模型原地提升为系统作用域（不复制模型/revision，不移动当前指针）。
 *
 * @param executor 事务执行器。
 * @param modelId 模型 id。
 * @param expectedVersion 期望版本。
 * @param now 更新时间。
 * @returns 更新后的模型行；版本不匹配返回 null。
 */
export async function promoteModelToSystem(
  executor: ModelLibrarySqlExecutor,
  modelId: string,
  expectedVersion: number,
  now: Date,
): Promise<ModelRow | null> {
  const result = await executor.query<Raw>(
    `UPDATE models
        SET scope = 'system', family_id = NULL, version = version + 1, updated_at = $3
      WHERE id = $1 AND version = $2 AND scope = 'family'
    RETURNING *`,
    [modelId, expectedVersion, now],
  );
  const row = result.rows[0];
  return row === undefined ? null : mapModel(row);
}

/**
 * 硬删除模型（revision/target/run 由外键级联删除；批次关联由 `batch_id` SET NULL 清理）。
 *
 * @param executor 事务执行器。
 * @param modelId 模型 id。
 * @remarks
 * `file_refs` 不随 `model_revisions` 级联（通用引用表没有到模型域的 FK），必须在同一事务内先解除
 * 该模型的 revision 资产引用，否则删除后遗留 `file_refs.model_revision_orphan`，媒体 GC 与
 * reconcile 会判为悬空引用。删除顺序：先删引用再删模型（revision 随模型级联）。
 */
export async function deleteModelRow(
  executor: ModelLibrarySqlExecutor,
  modelId: string,
): Promise<void> {
  // revision 资产引用（owner_id=模型 id，owner_revision=content_digest）必须先解除；
  // 不清 release_staging 引用：暂存引用按摘要/发行物生命周期由 release service 释放。
  await executor.query(
    `DELETE FROM file_refs
      WHERE owner_type = 'model_revision' AND owner_id = $1`,
    [modelId],
  );
  await executor.query(`DELETE FROM models WHERE id = $1`, [modelId]);
}

/**
 * 更新模型 `updated_at`（target/run 状态变化使工作台排序前移；不改元数据版本）。
 *
 * @param executor 事务执行器。
 * @param modelId 模型 id。
 * @param now 更新时间。
 */
export async function touchModel(
  executor: ModelLibrarySqlExecutor,
  modelId: string,
  now: Date,
): Promise<void> {
  await executor.query(`UPDATE models SET updated_at = $2 WHERE id = $1`, [modelId, now]);
}

/**
 * 插入 revision（内容列只 INSERT；同一摘要已存在时返回既有行，不覆盖内容）。
 *
 * @param executor 事务执行器。
 * @param input revision 字段。
 * @returns 新插入或既有的 revision 行，以及是否为新插入。
 */
export async function insertRevision(
  executor: ModelLibrarySqlExecutor,
  input: {
    readonly modelId: string;
    readonly contentDigest: string;
    readonly runtimeProfile: string;
    readonly sourceDigest: string | null;
    readonly sourceRef: string | null;
    readonly irAssetDigest: string;
    readonly assets: readonly ModelRevisionAssetRow[];
    readonly versionVector: Readonly<Record<string, unknown>>;
    readonly measurements: Readonly<Record<string, unknown>>;
    readonly evaluation: Readonly<Record<string, unknown>>;
    readonly registeredByRunId: string | null;
    readonly now: Date;
  },
): Promise<{ readonly row: ModelRevisionRow; readonly created: boolean }> {
  const inserted = await executor.query<Raw>(
    `INSERT INTO model_revisions (
       model_id, content_digest, runtime_profile, source_digest, source_ref, ir_asset_digest,
       assets, version_vector, measurements, evaluation, review_status, review_note,
       reviewed_at, reviewed_by, registered_by_run_id, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9::jsonb, $10::jsonb, 'pending', NULL, NULL, NULL, $11, $12)
     ON CONFLICT (model_id, content_digest) DO NOTHING
     RETURNING *`,
    [
      input.modelId,
      input.contentDigest,
      input.runtimeProfile,
      input.sourceDigest,
      input.sourceRef,
      input.irAssetDigest,
      JSON.stringify(input.assets),
      JSON.stringify(input.versionVector),
      JSON.stringify(input.measurements),
      JSON.stringify(input.evaluation),
      input.registeredByRunId,
      input.now,
    ],
  );
  const insertedRow = inserted.rows[0];
  if (insertedRow !== undefined) {
    return { row: mapRevision(insertedRow), created: true };
  }
  const existing = await selectRevision(executor, input.modelId, input.contentDigest);
  if (existing === null) {
    throw assetInvalid('revision 登记冲突后未找到既有行');
  }
  return { row: existing, created: false };
}

/**
 * 按 `(model_id, content_digest)` 读取 revision（不加锁）。
 *
 * @param executor 事务执行器。
 * @param modelId 模型 id。
 * @param contentDigest revision 内容摘要。
 * @returns revision 行；不存在返回 null。
 */
export async function selectRevision(
  executor: ModelLibrarySqlExecutor,
  modelId: string,
  contentDigest: string,
): Promise<ModelRevisionRow | null> {
  const result = await executor.query<Raw>(
    `SELECT * FROM model_revisions WHERE model_id = $1 AND content_digest = $2`,
    [modelId, contentDigest],
  );
  const row = result.rows[0];
  return row === undefined ? null : mapRevision(row);
}

/**
 * 锁定 revision 行（`SELECT ... FOR UPDATE`）。
 *
 * @param executor 事务执行器。
 * @param modelId 模型 id。
 * @param contentDigest revision 内容摘要。
 * @returns revision 行；不存在返回 null。
 */
export async function lockRevision(
  executor: ModelLibrarySqlExecutor,
  modelId: string,
  contentDigest: string,
): Promise<ModelRevisionRow | null> {
  const result = await executor.query<Raw>(
    `SELECT * FROM model_revisions WHERE model_id = $1 AND content_digest = $2 FOR UPDATE`,
    [modelId, contentDigest],
  );
  const row = result.rows[0];
  return row === undefined ? null : mapRevision(row);
}

/**
 * 写审核当前状态（期望状态前置；状态与审核时间成对；同决定重复提交是 no-op 由调用方判定）。
 *
 * @param executor 事务执行器。
 * @param input 审核决定字段。
 * @returns 更新后的 revision 行；期望状态不匹配返回 null。
 */
export async function updateRevisionReview(
  executor: ModelLibrarySqlExecutor,
  input: {
    readonly modelId: string;
    readonly contentDigest: string;
    readonly decision: ModelReviewStatus;
    readonly note: string | null;
    readonly reviewedBy: string;
    readonly now: Date;
    readonly expectedReviewStatus: ModelReviewStatus;
  },
): Promise<ModelRevisionRow | null> {
  const result = await executor.query<Raw>(
    `UPDATE model_revisions
        SET review_status = $3,
            review_note = $4,
            reviewed_at = $5,
            reviewed_by = $6
      WHERE model_id = $1 AND content_digest = $2 AND review_status = $7
    RETURNING *`,
    [
      input.modelId,
      input.contentDigest,
      input.decision,
      input.note,
      input.now,
      input.reviewedBy,
      input.expectedReviewStatus,
    ],
  );
  const row = result.rows[0];
  return row === undefined ? null : mapRevision(row);
}

/**
 * 读取模型的当前发布 revision 行（当前指针为空返回 null）。
 *
 * @param executor 事务执行器。
 * @param model 模型行。
 * @returns 当前 revision 行或 null。
 */
export async function selectCurrentRevision(
  executor: ModelLibrarySqlExecutor,
  model: Pick<ModelRow, 'id' | 'current_revision_digest'>,
): Promise<ModelRevisionRow | null> {
  if (model.current_revision_digest === null) {
    return null;
  }
  return selectRevision(executor, model.id, model.current_revision_digest);
}

/**
 * 分页读取 revision 列表（`created_at DESC, content_digest DESC`）。
 *
 * @param executor 事务执行器。
 * @param modelId 模型 id。
 * @param filter 审核状态过滤（可空）。
 * @param cursor 游标（首页为 null）。
 * @param fetchLimit 多取一条用于判断 hasMore。
 * @returns revision 行（可能多一行）。
 */
export async function listRevisions(
  executor: ModelLibrarySqlExecutor,
  modelId: string,
  filter: { readonly reviewStatus: ModelReviewStatus | null },
  cursor: { readonly createdAt: Date; readonly contentDigest: string } | null,
  fetchLimit: number,
): Promise<ModelRevisionRow[]> {
  const params: unknown[] = [modelId, filter.reviewStatus, fetchLimit];
  let where = `model_id = $1 AND ($2::text IS NULL OR review_status = $2)`;
  if (cursor !== null) {
    params.push(cursor.createdAt, cursor.contentDigest);
    where += ` AND (created_at, content_digest) < ($4, $5)`;
  }
  const result = await executor.query<Raw>(
    `SELECT * FROM model_revisions WHERE ${where}
      ORDER BY created_at DESC, content_digest DESC LIMIT $3`,
    params,
  );
  return result.rows.map(mapRevision);
}

/**
 * 统计模型待审 revision 数。
 *
 * @param executor 事务执行器。
 * @param modelId 模型 id。
 * @returns 待审数。
 */
export async function countPendingRevisions(
  executor: ModelLibrarySqlExecutor,
  modelId: string,
): Promise<number> {
  const result = await executor.query<{ count: string }>(
    `SELECT count(*)::text AS count FROM model_revisions
      WHERE model_id = $1 AND review_status = 'pending'`,
    [modelId],
  );
  return Number(result.rows[0]?.count ?? '0');
}

/** 环境级计数（管理员状态视图）。 */
export interface ModelCounts {
  /** 系统作用域模型数。 */
  readonly system: number;
  /** 家庭作用域模型数。 */
  readonly family: number;
  /** 已发布模型数。 */
  readonly published: number;
  /** 草稿模型数。 */
  readonly draft: number;
  /** 待审 revision 数。 */
  readonly pendingRevisions: number;
}

/**
 * 读取环境级模型/revision 计数（只读，供管理员状态与健康视图）。
 *
 * @param executor 事务执行器。
 * @returns 计数快照。
 */
export async function selectModelCounts(executor: ModelLibrarySqlExecutor): Promise<ModelCounts> {
  const countResult = await executor.query<{
    system_models: string;
    family_models: string;
    published: string;
    draft: string;
    pending_revisions: string;
  }>(
    `SELECT
       (SELECT count(*) FROM models WHERE scope = 'system')::text AS system_models,
       (SELECT count(*) FROM models WHERE scope = 'family')::text AS family_models,
       (SELECT count(*) FROM models WHERE current_revision_digest IS NOT NULL)::text AS published,
       (SELECT count(*) FROM models WHERE current_revision_digest IS NULL)::text AS draft,
       (SELECT count(*) FROM model_revisions WHERE review_status = 'pending')::text AS pending_revisions`,
  );
  const row = countResult.rows[0];
  return {
    system: Number(row?.system_models ?? '0'),
    family: Number(row?.family_models ?? '0'),
    published: Number(row?.published ?? '0'),
    draft: Number(row?.draft ?? '0'),
    pendingRevisions: Number(row?.pending_revisions ?? '0'),
  };
}

/**
 * 统计当前指针 profile 过期的模型数（只读，健康视图）。
 *
 * @param executor 事务执行器。
 * @param activeProfile 当前 RuntimeProfile。
 * @returns 过期模型数。
 */
export async function countProfileStaleModels(
  executor: ModelLibrarySqlExecutor,
  activeProfile: string,
): Promise<number> {
  const result = await executor.query<{ count: string }>(
    `SELECT count(*)::text AS count
       FROM models m
       JOIN model_revisions r
         ON r.model_id = m.id AND r.content_digest = m.current_revision_digest
      WHERE m.current_revision_digest IS NOT NULL AND r.runtime_profile <> $1`,
    [activeProfile],
  );
  return Number(result.rows[0]?.count ?? '0');
}

/**
 * 读取模型行映射（pg 列 → 领域行）。
 *
 * @param row 原始行。
 * @returns 模型行。
 */
export function mapModel(row: Raw): ModelRow {
  return {
    id: String(row.id),
    scope: row.scope as ModelLibraryScope,
    family_id: row.family_id === null || row.family_id === undefined ? null : String(row.family_id),
    name: String(row.name),
    description: row.description === null || row.description === undefined ? null : String(row.description),
    category: row.category === null || row.category === undefined ? null : String(row.category),
    tags: Array.isArray(row.tags) ? row.tags.map(String) : [],
    cover_asset_digest:
      row.cover_asset_digest === null || row.cover_asset_digest === undefined
        ? null
        : String(row.cover_asset_digest),
    current_revision_digest:
      row.current_revision_digest === null || row.current_revision_digest === undefined
        ? null
        : String(row.current_revision_digest),
    published_at: row.published_at === null || row.published_at === undefined
      ? null
      : toDate(row.published_at),
    published_by: row.published_by === null || row.published_by === undefined ? null : String(row.published_by),
    version: Number(row.version),
    created_by: row.created_by === null || row.created_by === undefined ? null : String(row.created_by),
    created_at: toDate(row.created_at),
    updated_at: toDate(row.updated_at),
  };
}

/**
 * 读取 revision 行映射（pg 列 → 领域行）。
 *
 * @param row 原始行。
 * @returns revision 行。
 */
export function mapRevision(row: Raw): ModelRevisionRow {
  return {
    model_id: String(row.model_id),
    content_digest: String(row.content_digest),
    runtime_profile: String(row.runtime_profile),
    source_digest: row.source_digest === null || row.source_digest === undefined ? null : String(row.source_digest),
    source_ref: row.source_ref === null || row.source_ref === undefined ? null : String(row.source_ref),
    ir_asset_digest: String(row.ir_asset_digest),
    assets: Array.isArray(row.assets) ? (row.assets as ModelRevisionAssetRow[]) : [],
    version_vector: asObject(row.version_vector),
    measurements: asObject(row.measurements),
    evaluation: asObject(row.evaluation),
    review_status: row.review_status as ModelReviewStatus,
    review_note: row.review_note === null || row.review_note === undefined ? null : String(row.review_note),
    reviewed_at: row.reviewed_at === null || row.reviewed_at === undefined ? null : toDate(row.reviewed_at),
    reviewed_by: row.reviewed_by === null || row.reviewed_by === undefined ? null : String(row.reviewed_by),
    registered_by_run_id:
      row.registered_by_run_id === null || row.registered_by_run_id === undefined
        ? null
        : String(row.registered_by_run_id),
    created_at: toDate(row.created_at),
  };
}

/**
 * 读取环境状态行映射。
 *
 * @param row 原始行。
 * @returns 环境状态行。
 */
export function mapLibraryState(row: Raw): LibraryStateRow {
  return {
    id: Number(row.id),
    active_runtime_profile: String(row.active_runtime_profile),
    catalog_version: Number(row.catalog_version),
    current_release_digest:
      row.current_release_digest === null || row.current_release_digest === undefined
        ? null
        : String(row.current_release_digest),
    updated_at: toDate(row.updated_at),
  };
}

/**
 * 读取首行；缺失时抛实现缺陷错误（不可达路径显式失败，不返回伪造行）。
 *
 * @param row 原始行。
 * @param message 错误消息。
 * @returns 断言非空的行。
 */
function requireRow(row: Raw | undefined, message: string): Raw {
  if (row === undefined) {
    throw new TypeError(message);
  }
  return row;
}

/**
 * 把 pg 时间列转为 Date（驱动已返回 Date，字符串时兜底解析）。
 *
 * @param value 原始值。
 * @returns Date。
 */
function toDate(value: unknown): Date {
  return value instanceof Date ? value : new Date(String(value));
}

/**
 * 把 jsonb 对象值规范化为只读对象。
 *
 * @param value 原始值。
 * @returns JSON 对象；非法值返回空对象。
 */
function asObject(value: unknown): Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : {};
}
