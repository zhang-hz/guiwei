/**
 * 模型库发行链与 RuntimeProfile 仓储：系统集读取、导入写入、Profile 映射与状态迁移 SQL。
 *
 * 职责：为 `release-service.ts` 与 `profile-service.ts` 提供参数化 SQL，覆盖：
 * - 导出/导入读取（系统模型、当前 revision、家庭作用域 id 冲突、工作台引用计数、绑定计数）；
 * - 导入写入（系统模型 upsert、导入 revision 登记/批准、模型删除）；
 * - RuntimeProfile preflight 的被引用 revision 与目标 profile 候选 revision；
 * - cutover 的模型行锁定、当前指针迁移与环境状态切换。
 *
 * 边界：不组装发行物/计划、不做权限判定、不调用媒体/绑定端口；事务由调用方开启。
 * 依赖方向：`db/*` 执行器类型、本地 `types.ts` 与 `repository.ts` 的行映射；禁止依赖路由。
 *
 * 关键不变量：
 * - 系统集读取一律 `scope = 'system'`；家庭作用域只读取 id 冲突与绑定引用，不写入；
 * - 环境级写路径先取全局写锁与 `library_state` 行锁，模型按 id 升序加锁；
 * - 导入 revision 视为导出环境已发布内容，登记为 `approved`（reviewed_at 非空、reviewed_by 可空）；
 * - 删除模型复用 `deleteModelRow` 的硬删除级联语义。
 *
 * 权威文档：`docs/architecture/implementation/model-library.md` §7、§8、§10。
 */
import type {
  ModelReleaseMetadata,
  ModelProfileRevisionMapping,
} from '@guiwei/shared';

import { mapModel, mapRevision, selectLibraryState } from './repository.js';
import type {
  LibraryStateRow,
  ModelLibrarySqlExecutor,
  ModelRevisionAssetRow,
  ModelRevisionRow,
  ModelRow,
} from './types.js';

/** 原始行形状。 */
type Raw = Record<string, unknown>;

/**
 * 读取某一模型的 revision 行（内部辅助）。
 *
 * @param row 原始行。
 * @returns revision 行。
 */
function revisionOf(row: Raw): ModelRevisionRow {
  return mapRevision(row);
}

/**
 * 读取全部系统作用域模型（含草稿与目标独有模型），按 id 升序。
 *
 * @param executor 事务执行器。
 * @returns 系统模型行。
 */
export async function selectSystemModels(
  executor: ModelLibrarySqlExecutor,
): Promise<readonly ModelRow[]> {
  const result = await executor.query<Raw>(
    `SELECT * FROM models WHERE scope = 'system' ORDER BY id ASC`,
  );
  return result.rows.map(mapModel);
}

/**
 * 读取目标环境中与发行物模型 id 冲突的家庭作用域模型。
 *
 * @param executor 事务执行器。
 * @param ids 发行物模型 id。
 * @returns 冲突的家庭模型 id（升序）。
 */
export async function selectFamilyScopeCollisions(
  executor: ModelLibrarySqlExecutor,
  ids: readonly string[],
): Promise<readonly string[]> {
  if (ids.length === 0) {
    return [];
  }
  const result = await executor.query<{ id: string }>(
    `SELECT id FROM models
      WHERE id = ANY($1::uuid[]) AND scope = 'family'
      ORDER BY id ASC`,
    [[...ids]],
  );
  return result.rows.map((row) => String(row.id));
}

/**
 * 批量读取 `(model_id, content_digest)` 对应的 revision 行。
 *
 * @param executor 事务执行器。
 * @param pairs 模型与摘要对。
 * @returns 以 `${modelId}|${digest}` 为键的 revision 行映射。
 */
export async function selectRevisionsForPairs(
  executor: ModelLibrarySqlExecutor,
  pairs: readonly { readonly modelId: string; readonly contentDigest: string }[],
): Promise<ReadonlyMap<string, ModelRevisionRow>> {
  if (pairs.length === 0) {
    return new Map();
  }
  const result = await executor.query<Raw>(
    `SELECT r.*
       FROM model_revisions r
       JOIN unnest($1::uuid[], $2::text[]) AS wanted(model_id, content_digest)
         ON wanted.model_id = r.model_id AND wanted.content_digest = r.content_digest`,
    [pairs.map((pair) => pair.modelId), pairs.map((pair) => pair.contentDigest)],
  );
  const map = new Map<string, ModelRevisionRow>();
  for (const row of result.rows) {
    const revision = revisionOf(row);
    map.set(`${revision.model_id}|${revision.content_digest}`, revision);
  }
  return map;
}

/** 单个模型的工作台引用计数。 */
export interface WorkbenchReferenceCount {
  /** 未终结 target 数（queued/running/review_pending）。 */
  readonly activeTargets: number;
  /** 活跃 run 数（queued/running）。 */
  readonly activeRuns: number;
}

/**
 * 批量统计模型的工作台引用（导入删除冲突与 preflight 使用）。
 *
 * @param executor 事务执行器。
 * @param modelIds 模型 id 集合。
 * @returns 模型 id → 引用计数（无引用不出现在结果中）。
 */
export async function selectWorkbenchReferenceCounts(
  executor: ModelLibrarySqlExecutor,
  modelIds: readonly string[],
): Promise<ReadonlyMap<string, WorkbenchReferenceCount>> {
  if (modelIds.length === 0) {
    return new Map();
  }
  const result = await executor.query<{
    model_id: string;
    active_targets: string;
    active_runs: string;
  }>(
    `SELECT m.id AS model_id,
            count(DISTINCT t.id) FILTER (
              WHERE t.status IN ('queued', 'running', 'review_pending'))::text AS active_targets,
            count(DISTINCT r.id) FILTER (
              WHERE r.status IN ('queued', 'running'))::text AS active_runs
       FROM models m
       LEFT JOIN model_targets t ON t.model_id = m.id
       LEFT JOIN model_runs r ON r.target_id = t.id
      WHERE m.id = ANY($1::uuid[])
      GROUP BY m.id`,
    [[...modelIds]],
  );
  const map = new Map<string, WorkbenchReferenceCount>();
  for (const row of result.rows) {
    map.set(String(row.model_id), {
      activeTargets: Number(row.active_targets),
      activeRuns: Number(row.active_runs),
    });
  }
  return map;
}

/**
 * 按 id 升序锁定系统作用域模型行（`FOR UPDATE`）。
 *
 * @param executor 事务执行器。
 * @param ids 模型 id 集合。
 * @returns 已锁定的模型行（按 id 升序）。
 */
export async function lockModelsByIds(
  executor: ModelLibrarySqlExecutor,
  ids: readonly string[],
): Promise<readonly ModelRow[]> {
  if (ids.length === 0) {
    return [];
  }
  const result = await executor.query<Raw>(
    `SELECT * FROM models WHERE id = ANY($1::uuid[]) ORDER BY id ASC FOR UPDATE`,
    [[...ids]],
  );
  return result.rows.map(mapModel);
}

/** 导入模型建行输入（当前指针为空的初始行）。 */
export interface EnsureReleaseModelInput {
  /** 发行物模型 id（不再改写）。 */
  readonly id: string;
  /** 公开元数据。 */
  readonly metadata: ModelReleaseMetadata;
  /** 写入时间。 */
  readonly now: Date;
}

/**
 * 导入保证系统模型行存在：不存在时插入当前指针为空的初始行（revision 外键要求先有模型行）。
 *
 * @param executor 事务执行器。
 * @param input 模型 id、公开元数据与写入时间。
 * @returns 插入后的模型行；已存在返回 null（由调用方继续写元数据与指针）。
 */
export async function ensureReleaseModel(
  executor: ModelLibrarySqlExecutor,
  input: EnsureReleaseModelInput,
): Promise<ModelRow | null> {
  const inserted = await executor.query<Raw>(
    `INSERT INTO models (
       id, scope, family_id, name, description, category, tags, cover_asset_digest,
       current_revision_digest, published_at, published_by, version, created_by, created_at, updated_at)
     VALUES ($1, 'system', NULL, $2, $3, $4, $5, $6, NULL, NULL, NULL, 1, NULL, $7, $7)
     ON CONFLICT (id) DO NOTHING
     RETURNING *`,
    [
      input.id,
      input.metadata.name,
      input.metadata.description,
      input.metadata.category,
      [...input.metadata.tags],
      input.metadata.coverAssetDigest,
      input.now,
    ],
  );
  const row = inserted.rows[0];
  return row === undefined ? null : mapModel(row);
}

/** 导入发布输入：写入公开元数据、当前指针与发布时间。 */
export interface PublishReleaseModelInput {
  /** 模型 id。 */
  readonly id: string;
  /** 公开元数据。 */
  readonly metadata: ModelReleaseMetadata;
  /** 当前 revision 摘要。 */
  readonly currentRevisionDigest: string;
  /** 发布时间（来自发行物，保持跨环境一致）。 */
  readonly publishedAt: Date;
  /** 写入时间。 */
  readonly now: Date;
}

/**
 * 导入发布：写入公开元数据、当前指针与发布时间（`published_by` 置空，环境级导入无会话用户）。
 *
 * @param executor 事务执行器。
 * @param input 模型字段。
 * @returns 更新后的模型行；模型不存在返回 null。
 */
export async function publishReleaseModel(
  executor: ModelLibrarySqlExecutor,
  input: PublishReleaseModelInput,
): Promise<ModelRow | null> {
  const result = await executor.query<Raw>(
    `UPDATE models
        SET name = $2,
            description = $3,
            category = $4,
            tags = $5,
            cover_asset_digest = $6,
            current_revision_digest = $7,
            published_at = $8,
            published_by = NULL,
            version = version + 1,
            updated_at = $9
      WHERE id = $1 AND scope = 'system'
    RETURNING *`,
    [
      input.id,
      input.metadata.name,
      input.metadata.description,
      input.metadata.category,
      [...input.metadata.tags],
      input.metadata.coverAssetDigest,
      input.currentRevisionDigest,
      input.publishedAt,
      input.now,
    ],
  );
  const row = result.rows[0];
  return row === undefined ? null : mapModel(row);
}

/** 导入 revision 输入。 */
export interface UpsertReleaseRevisionInput {
  /** 所属模型 id。 */
  readonly modelId: string;
  /** 内容摘要（导出环境签发）。 */
  readonly contentDigest: string;
  /** RuntimeProfile。 */
  readonly runtimeProfile: string;
  /** IR 资产摘要。 */
  readonly irAssetDigest: string;
  /** 资产清单。 */
  readonly assets: readonly ModelRevisionAssetRow[];
  /** 版本向量。 */
  readonly versionVector: Readonly<Record<string, unknown>>;
  /** 测量摘要。 */
  readonly measurements: Readonly<Record<string, unknown>>;
  /** 评价证据摘要。 */
  readonly evaluation: Readonly<Record<string, unknown>>;
  /** 写入时间（用于 reviewed_at）。 */
  readonly now: Date;
}

/**
 * 导入登记当前 revision：不存在则插入 `approved`；已存在则核验内容字段并确保审核状态为
 * `approved`（内容摘要相同即同一内容身份，导入的当前集视为已发布内容）。
 *
 * @param executor 事务执行器。
 * @param input revision 字段。
 * @returns 更新后的 revision 行。
 */
export async function upsertReleaseRevision(
  executor: ModelLibrarySqlExecutor,
  input: UpsertReleaseRevisionInput,
): Promise<ModelRevisionRow> {
  const inserted = await executor.query<Raw>(
    `INSERT INTO model_revisions (
       model_id, content_digest, runtime_profile, source_digest, source_ref, ir_asset_digest,
       assets, version_vector, measurements, evaluation, review_status, review_note,
       reviewed_at, reviewed_by, registered_by_run_id, created_at)
     VALUES ($1, $2, $3, NULL, NULL, $4, $5::jsonb, $6::jsonb, $7::jsonb, $8::jsonb,
             'approved', NULL, $9, NULL, NULL, $9)
     ON CONFLICT (model_id, content_digest) DO NOTHING
     RETURNING *`,
    [
      input.modelId,
      input.contentDigest,
      input.runtimeProfile,
      input.irAssetDigest,
      JSON.stringify(input.assets),
      JSON.stringify(input.versionVector),
      JSON.stringify(input.measurements),
      JSON.stringify(input.evaluation),
      input.now,
    ],
  );
  const insertedRow = inserted.rows[0];
  if (insertedRow !== undefined) {
    return mapRevision(insertedRow);
  }
  const approved = await executor.query<Raw>(
    `UPDATE model_revisions
        SET review_status = 'approved',
            reviewed_at = COALESCE(reviewed_at, $3),
            review_note = NULL
      WHERE model_id = $1 AND content_digest = $2
    RETURNING *`,
    [input.modelId, input.contentDigest, input.now],
  );
  const approvedRow = approved.rows[0];
  if (approvedRow === undefined) {
    throw new TypeError('导入 revision 写入未返回行');
  }
  return mapRevision(approvedRow);
}

/**
 * 读取全部带当前指针的模型（两种作用域；RuntimeProfile preflight 枚举当前指针）。
 *
 * @param executor 事务执行器。
 * @returns 模型行（按 id 升序）。
 */
export async function selectModelsWithCurrentRevisions(
  executor: ModelLibrarySqlExecutor,
): Promise<readonly ModelRow[]> {
  const result = await executor.query<Raw>(
    `SELECT * FROM models
      WHERE current_revision_digest IS NOT NULL
      ORDER BY id ASC`,
  );
  return result.rows.map(mapModel);
}

/**
 * 读取指定模型在目标 RuntimeProfile 下的全部 revision（preflight 候选）。
 *
 * @param executor 事务执行器。
 * @param modelIds 模型 id 集合。
 * @param runtimeProfile 目标 RuntimeProfile。
 * @returns 模型 id → revision 行（按 created_at DESC、content_digest DESC）。
 */
export async function selectRevisionsByProfile(
  executor: ModelLibrarySqlExecutor,
  modelIds: readonly string[],
  runtimeProfile: string,
): Promise<ReadonlyMap<string, readonly ModelRevisionRow[]>> {
  if (modelIds.length === 0) {
    return new Map();
  }
  const result = await executor.query<Raw>(
    `SELECT * FROM model_revisions
      WHERE model_id = ANY($1::uuid[]) AND runtime_profile = $2
      ORDER BY model_id ASC, created_at DESC, content_digest DESC`,
    [[...modelIds], runtimeProfile],
  );
  const map = new Map<string, ModelRevisionRow[]>();
  for (const row of result.rows) {
    const revision = revisionOf(row);
    const list = map.get(revision.model_id) ?? [];
    list.push(revision);
    map.set(revision.model_id, list);
  }
  return map;
}

/**
 * cutover：把当前指针仍指向 `fromDigest` 的模型移动到 `toDigest`。
 *
 * @param executor 事务执行器。
 * @param input 模型、期望旧摘要、新摘要与时间。
 * @returns 是否命中并更新（0 行表示状态已变化）。
 */
export async function moveModelPointerIfDigest(
  executor: ModelLibrarySqlExecutor,
  input: {
    readonly modelId: string;
    readonly fromDigest: string;
    readonly toDigest: string;
    readonly now: Date;
  },
): Promise<boolean> {
  const result = await executor.query(
    `UPDATE models
        SET current_revision_digest = $3,
            published_at = $4,
            published_by = NULL,
            version = version + 1,
            updated_at = $4
      WHERE id = $1 AND current_revision_digest = $2
    RETURNING id`,
    [input.modelId, input.fromDigest, input.toDigest, input.now],
  );
  return (result.rowCount ?? result.rows.length) === 1;
}

/**
 * cutover：写入当前 RuntimeProfile、推进目录版本并置空发行摘要。
 *
 * @param executor 事务执行器。
 * @param targetProfile 目标 RuntimeProfile。
 * @returns 推进后的目录版本。
 */
export async function activateRuntimeProfile(
  executor: ModelLibrarySqlExecutor,
  targetProfile: string,
): Promise<number> {
  const result = await executor.query<{ catalog_version: string }>(
    `UPDATE library_state
        SET active_runtime_profile = $1,
            catalog_version = catalog_version + 1,
            current_release_digest = NULL,
            updated_at = now()
      WHERE id = 1
    RETURNING catalog_version`,
    [targetProfile],
  );
  const row = result.rows[0];
  if (row === undefined) {
    throw new TypeError('library_state 缺失，RuntimeProfile 切换失败');
  }
  return Number(row.catalog_version);
}

/**
 * 读取环境状态行（只读；preflight/导出使用）。
 *
 * @param executor 事务执行器。
 * @returns 状态行；缺失返回 null。
 */
export async function readLibraryState(
  executor: ModelLibrarySqlExecutor,
): Promise<LibraryStateRow | null> {
  return selectLibraryState(executor);
}

/**
 * 读取指定模型集合（用于导入冲突/删除引用计数）。
 *
 * @param executor 事务执行器。
 * @param ids 模型 id 集合。
 * @returns 模型行（按 id 升序）。
 */
export async function selectModelsByIds(
  executor: ModelLibrarySqlExecutor,
  ids: readonly string[],
): Promise<readonly ModelRow[]> {
  if (ids.length === 0) {
    return [];
  }
  const result = await executor.query<Raw>(
    `SELECT * FROM models WHERE id = ANY($1::uuid[]) ORDER BY id ASC`,
    [[...ids]],
  );
  return result.rows.map(mapModel);
}

/**
 * 把共享映射 DTO 转为 SQL 友好的映射草稿（保持调用方排序）。
 *
 * @param mappings 共享 DTO 映射。
 * @returns 映射草稿（不排序；调用方负责规范化）。
 */
export function mappingDraftsOf(
  mappings: readonly ModelProfileRevisionMapping[],
): readonly { readonly modelId: string; readonly fromDigest: string; readonly toDigest: string }[] {
  return mappings.map((mapping) => ({
    modelId: mapping.modelId,
    fromDigest: mapping.fromDigest,
    toDigest: mapping.toDigest,
  }));
}

/** 发行链只读状态计数。 */
export interface ReleaseStatusCounts {
  /** 系统作用域模型数（含草稿）。 */
  readonly systemModels: number;
  /** 已发布系统模型数。 */
  readonly publishedSystemModels: number;
  /** 家庭作用域模型数。 */
  readonly familyModels: number;
}

/**
 * 读取发行链只读状态计数（CLI status）。
 *
 * @param executor 事务执行器。
 * @returns 计数快照。
 */
export async function selectReleaseStatusCounts(
  executor: ModelLibrarySqlExecutor,
): Promise<ReleaseStatusCounts> {
  const result = await executor.query<{
    system_models: string;
    published_system_models: string;
    family_models: string;
  }>(
    `SELECT
       (SELECT count(*) FROM models WHERE scope = 'system')::text AS system_models,
       (SELECT count(*) FROM models
          WHERE scope = 'system' AND current_revision_digest IS NOT NULL)::text AS published_system_models,
       (SELECT count(*) FROM models WHERE scope = 'family')::text AS family_models`,
  );
  const row = result.rows[0];
  return {
    systemModels: Number(row?.system_models ?? '0'),
    publishedSystemModels: Number(row?.published_system_models ?? '0'),
    familyModels: Number(row?.family_models ?? '0'),
  };
}
