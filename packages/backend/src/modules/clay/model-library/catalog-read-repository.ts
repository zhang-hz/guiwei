/**
 * 模型库只读投影仓储：目录、工作台、详情摘要、删除引用与健康视图的查询 SQL。
 *
 * 职责：把所有读投影的过滤谓词（家庭隔离、当前指针、RuntimeProfile、资产完整、可管理集合）
 * 固化在 SQL 中，保证路由/服务不手写家庭过滤；目录与工作台共用同一套可见性口径。
 *
 * 边界：只读（不写任何表）；不做权限判定本身，谓词参数由 `permissions.ts` 计算后传入；
 * 不返回其他家庭标识、草稿计数或存在性信息。
 *
 * 依赖方向：只依赖执行器类型、模型库类型与 `library_state` 行；禁止依赖 HTTP。
 *
 * 关键不变量：
 * - 目录只返回已发布且当前 revision profile=当前值、非 IR 资产完整的模型；
 * - 家庭目录先绑定会话家庭集合，跨家庭统一 404（查询为空）；
 * - 工作台只返回执行者可管理的模型；工作台列表 ETag 按返回行内容哈希派生（服务层计算）。
 *
 * 权威文档：`docs/architecture/implementation/model-library.md` §5、§9、§11.2。
 */
import type { ModelLibraryActor, ModelLibrarySqlExecutor, ModelRow } from './types.js';
import { mapModel } from './repository.js';

/** 原始行形状。 */
type Raw = Record<string, unknown>;

/** 目录查询行：模型 + 当前 revision 投影。 */
export interface CatalogRow {
  /** 模型行。 */
  readonly model: ModelRow;
  /** 当前 revision 内容摘要。 */
  readonly contentDigest: string;
  /** 当前 revision RuntimeProfile。 */
  readonly runtimeProfile: string;
  /** 当前 revision 资产清单 JSON。 */
  readonly assets: readonly {
    readonly digest: string;
    readonly role: string;
    readonly ordinal: number;
    readonly sizeBytes: number;
    readonly mime: string;
  }[];
  /** 当前 revision 测量。 */
  readonly measurements: Readonly<Record<string, unknown>>;
}

/** 目录查询参数。 */
export interface CatalogSqlQuery {
  /** 作用域过滤；null 表示 system + 当前家庭。 */
  readonly scope: 'system' | 'family' | null;
  /** 名称/描述包含匹配。 */
  readonly q: string | null;
  /** 分类过滤。 */
  readonly category: string | null;
  /** 标签过滤。 */
  readonly tag: string | null;
  /** 游标（已解码）。 */
  readonly cursor: { readonly updatedAt: Date; readonly id: string } | null;
  /** 每页条数（多取 1 条由 SQL LIMIT 控制）。 */
  readonly fetchLimit: number;
}

/** 目录可见性谓词（可与工作台/资产读取复用）。 */
function catalogVisibilitySql(): string {
  return `(
    m.scope = 'system'
    OR (m.scope = 'family' AND m.family_id = $1::uuid)
  )`;
}

/** 当前 revision 资产完整谓词：除 IR 外每个资产都必须在媒体域存在已提交文件。 */
function assetCompleteSql(): string {
  return `NOT EXISTS (
    SELECT 1
      FROM jsonb_array_elements(r.assets) AS asset
     WHERE asset ->> 'role' <> 'ir'
       AND NOT EXISTS (
         SELECT 1 FROM files f
          WHERE f.sha256 = decode(substring(asset ->> 'digest' FROM 8), 'hex')
            AND f.state = 'committed'
            AND f.deleted_at IS NULL
       )
  )`;
}

/**
 * 查询目录页（`updatedAt DESC, id DESC`；多取一条由调用方判断 hasMore）。
 *
 * @param executor 事务执行器。
 * @param actor 执行者（只使用 familyId 做家庭隔离；管理员与普通成员目录口径相同）。
 * @param query 规范化查询参数。
 * @returns 目录行。
 */
export async function selectCatalogPage(
  executor: ModelLibrarySqlExecutor,
  actor: ModelLibraryActor,
  query: CatalogSqlQuery,
): Promise<CatalogRow[]> {
  const params: unknown[] = [actor.familyId, query.scope ?? null, query.q, query.category, query.tag, query.fetchLimit];
  const where: string[] = [
    catalogVisibilitySql(),
    `($2::text IS NULL OR m.scope = $2)`,
    `($3::text IS NULL OR m.name ILIKE '%' || $3 || '%' OR COALESCE(m.description, '') ILIKE '%' || $3 || '%')`,
    `($4::text IS NULL OR m.category = $4)`,
    `($5::text IS NULL OR $5 = ANY(m.tags))`,
    `m.current_revision_digest IS NOT NULL`,
    `r.runtime_profile = s.active_runtime_profile`,
    assetCompleteSql(),
  ];
  if (query.cursor !== null) {
    params.push(query.cursor.updatedAt, query.cursor.id);
    where.push(`(m.updated_at, m.id) < ($7, $8)`);
  }
  const result = await executor.query<Raw>(
    `SELECT m.*,
            r.content_digest AS rev_content_digest,
            r.runtime_profile AS rev_runtime_profile,
            r.assets AS rev_assets,
            r.measurements AS rev_measurements
       FROM models m
       JOIN model_revisions r ON r.model_id = m.id AND r.content_digest = m.current_revision_digest
       CROSS JOIN library_state s
      WHERE s.id = 1 AND ${where.join(' AND ')}
      ORDER BY m.updated_at DESC, m.id DESC
      LIMIT $6`,
    params,
  );
  return result.rows.map(mapCatalogRow);
}

/**
 * 查询工作台模型页（可管理集合 + 草稿/已发布过滤；`updatedAt DESC, id DESC`）。
 *
 * @param executor 事务执行器。
 * @param actor 执行者快照。
 * @param query 查询参数与可管理谓词参数。
 * @returns 模型行。
 */
export async function selectWorkbenchModels(
  executor: ModelLibrarySqlExecutor,
  actor: ModelLibraryActor,
  query: {
    readonly scope: 'system' | 'family' | null;
    readonly status: 'draft' | 'published' | null;
    readonly isAdmin: boolean;
    readonly familyWrite: boolean;
    readonly cursor: { readonly updatedAt: Date; readonly id: string } | null;
    readonly fetchLimit: number;
  },
): Promise<ModelRow[]> {
  const params: unknown[] = [
    actor.familyId,
    query.isAdmin,
    query.familyWrite,
    query.scope ?? null,
    query.status ?? null,
    query.fetchLimit,
  ];
  const where: string[] = [
    `(
      (m.scope = 'system' AND $2::boolean)
      OR (m.scope = 'family' AND m.family_id = $1::uuid AND $3::boolean)
    )`,
    `($4::text IS NULL OR m.scope = $4)`,
    `($5::text IS NULL OR ($5 = 'draft' AND m.current_revision_digest IS NULL)
                     OR ($5 = 'published' AND m.current_revision_digest IS NOT NULL))`,
  ];
  if (query.cursor !== null) {
    params.push(query.cursor.updatedAt, query.cursor.id);
    where.push(`(m.updated_at, m.id) < ($7, $8)`);
  }
  const result = await executor.query<Raw>(
    `SELECT m.* FROM models m
      WHERE ${where.join(' AND ')}
      ORDER BY m.updated_at DESC, m.id DESC
      LIMIT $6`,
    params,
  );
  return result.rows.map(mapModel);
}

/**
 * 统计模型 target/run 摘要（详情 `workbenchSummary`）。
 *
 * @param executor 事务执行器。
 * @param modelId 模型 id。
 * @returns revision/target/run 计数。
 */
export async function selectWorkbenchCounts(
  executor: ModelLibrarySqlExecutor,
  modelId: string,
): Promise<{
  readonly revisionCount: number;
  readonly pendingReviewCount: number;
  readonly activeTargetCount: number;
  readonly activeRunCount: number;
}> {
  const result = await executor.query<{
    revision_count: string;
    pending_review_count: string;
    active_target_count: string;
    active_run_count: string;
  }>(
    `SELECT
       (SELECT count(*) FROM model_revisions WHERE model_id = $1)::text AS revision_count,
       (SELECT count(*) FROM model_revisions WHERE model_id = $1 AND review_status = 'pending')::text
         AS pending_review_count,
       (SELECT count(*) FROM model_targets WHERE model_id = $1
           AND status IN ('queued', 'running', 'review_pending'))::text AS active_target_count,
       (SELECT count(*) FROM model_runs r
          JOIN model_targets ti ON ti.id = r.target_id
         WHERE ti.model_id = $1 AND r.status IN ('queued', 'running'))::text AS active_run_count`,
    [modelId],
  );
  const row = result.rows[0];
  return {
    revisionCount: Number(row?.revision_count ?? '0'),
    pendingReviewCount: Number(row?.pending_review_count ?? '0'),
    activeTargetCount: Number(row?.active_target_count ?? '0'),
    activeRunCount: Number(row?.active_run_count ?? '0'),
  };
}

/**
 * 判断资产摘要是否被执行者可见模型的任一 revision 引用（资产读取授权）。
 *
 * 规则：管理员可读任意资产；成员可读系统模型 revision 与本家庭模型 revision 引用的资产。
 *
 * @param executor 事务执行器。
 * @param actor 执行者快照。
 * @param sha256Hex 内容 sha256（64 位小写十六进制）。
 * @returns 引用存在返回 true。
 */
export async function isAssetReferenced(
  executor: ModelLibrarySqlExecutor,
  actor: ModelLibraryActor,
  sha256Hex: string,
): Promise<boolean> {
  const digest = `sha256:${sha256Hex}`;
  const result = await executor.query<{ exists: boolean }>(
    `SELECT EXISTS (
       SELECT 1
         FROM model_revisions r
         JOIN models m ON m.id = r.model_id
        WHERE r.assets @> jsonb_build_array(jsonb_build_object('digest', $2::text))
          AND (
            $3::boolean
            OR m.scope = 'system'
            OR (m.scope = 'family' AND m.family_id = $1::uuid)
          )
     ) AS exists`,
    [actor.familyId, digest, actor.role === 'owner' || actor.role === 'admin'],
  );
  return result.rows[0]?.exists === true;
}

/**
 * 统计当前 revision 资产缺失的模型数（健康视图；不含 IR 迁移缺口）。
 *
 * @param executor 事务执行器。
 * @returns 缺失资产模型数。
 */
export async function countAssetMissingModels(executor: ModelLibrarySqlExecutor): Promise<number> {
  const result = await executor.query<{ count: string }>(
    `SELECT count(*)::text AS count
       FROM models m
       JOIN model_revisions r ON r.model_id = m.id AND r.content_digest = m.current_revision_digest
      WHERE m.current_revision_digest IS NOT NULL
        AND EXISTS (
          SELECT 1
            FROM jsonb_array_elements(r.assets) AS asset
           WHERE asset ->> 'role' <> 'ir'
             AND NOT EXISTS (
               SELECT 1 FROM files f
                WHERE f.sha256 = decode(substring(asset ->> 'digest' FROM 8), 'hex')
                  AND f.state = 'committed'
                  AND f.deleted_at IS NULL
             )
        )`,
  );
  return Number(result.rows[0]?.count ?? '0');
}

/**
 * 目录行映射。
 *
 * @param row 原始行。
 * @returns 目录行。
 */
function mapCatalogRow(row: Raw): CatalogRow {
  return {
    model: mapModel(row),
    contentDigest: String(row.rev_content_digest),
    runtimeProfile: String(row.rev_runtime_profile),
    assets: Array.isArray(row.rev_assets)
      ? (row.rev_assets as CatalogRow['assets'])
      : [],
    measurements:
      typeof row.rev_measurements === 'object' && row.rev_measurements !== null
        ? (row.rev_measurements as Readonly<Record<string, unknown>>)
        : {},
  };
}
