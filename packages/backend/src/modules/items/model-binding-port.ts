/**
 * 物品域 → 模型库绑定端口实现：读取绑定计数/清单，并在调用方事务内切换物品绑定。
 *
 * 职责：实现模型库对物品域的绑定端口（删除守卫计数、预览确认同事务绑定）。
 *
 * 边界：写只写 `items` 的绑定列与实例参数列；读仅按 `(model_id, content_digest)` 校验 revision
 * 存在性、按迁移桥为旧绑定推导摘要，不把模型发布状态复制进物品域。不迁移绑定历史、不写审计。
 *
 * 依赖方向：只依赖 `db/query` 执行器与 `@guiwei/shared` 错误码语义；禁止依赖 clay 模块实现
 * （避免 items ↔ clay 循环依赖）。
 *
 * 关键不变量：
 * - 绑定写入前该物品必须存在、未删除且属于调用方声明的家庭；
 * - 绑定 revision 必须存在于 `model_revisions(model_id, content_digest)`，缺失 404 而不是写半行；
 * - 新生成内容绑定写 `model_revision_digest`；能经迁移桥解析到旧 revision 时同时回写
 *   `model_revision`，保证旧读取路径在 P2-09 前仍可解析；解析不到时旧列置空；
 * - 同事务内切换；失败整体回滚，物品保留原绑定；
 * - 锁序：先对 `models` 行加 `FOR KEY SHARE` 再写物品行，与模型删除的 `FOR UPDATE` 互斥。
 *
 * 权威文档：`docs/architecture/implementation/model-library.md` §2.3、§6.3、§11.3；
 * `docs/architecture/backend/media-and-models.md`（媒体引用边界）；
 * `docs/architecture/implementation/data-and-api.md` §4.8（模型引用必须指向可用内容）。
 */
import type { SqlExecutor } from '../../db/query.js';

/** 绑定端口执行器（与 `db/query` 的 `SqlExecutor` 同形）。 */
export type BindingSqlExecutor = SqlExecutor;

/** 绑定端口实现接口（结构化，避免 items → clay 的反向类型依赖）。 */
export interface ItemModelBindingPort {
  /** 统计指向模型的物品绑定数。 */
  countBindings(executor: BindingSqlExecutor, modelId: string): Promise<number>;
  /** 读取绑定清单（删除守卫与健康视图；最多 `limit` 条）。 */
  listBindings(
    executor: BindingSqlExecutor,
    modelId: string,
    limit: number,
  ): Promise<readonly { readonly itemId: string; readonly boundDigest: string | null }[]>;
  /** 校验物品可绑定到该 revision（与绑定写同一事务）。 */
  assertBindable(executor: BindingSqlExecutor, input: {
    readonly modelId: string;
    readonly contentDigest: string;
    readonly itemId: string;
    readonly familyId: string | null;
  }): Promise<void>;
  /**
   * 在调用方事务内切换绑定并写入实例参数。
   *
   * @param executor 调用方事务执行器。
   * @param input 绑定字段；`expectedVersion` 提供时按物品版本做 CAS（不匹配抛 CONFLICT），
   *   未提供时用于模型库预览确认（版本前置由模型库命令持有）。
   */
  bind(
    executor: BindingSqlExecutor,
    input: {
      readonly itemId: string;
      readonly modelId: string;
      readonly contentDigest: string;
      readonly instance: Readonly<Record<string, unknown>> | null;
      readonly actorId: string;
      readonly familyId: string | null;
      readonly expectedVersion?: number;
    },
  ): Promise<void>;
  /**
   * 清除物品模型绑定（解绑；不删除物品）。
   *
   * @param executor 调用方事务执行器。
   * @param input 物品/家庭/执行者与可选版本前置。
   * @throws {@link ItemBindingError} 物品不存在/跨家庭（404）或版本不匹配（409）。
   */
  clear(
    executor: BindingSqlExecutor,
    input: {
      readonly itemId: string;
      readonly familyId: string;
      readonly actorId: string;
      readonly expectedVersion: number;
    },
  ): Promise<void>;
  /**
   * 列出全部物品绑定指向的 revision（RuntimeProfile preflight 枚举被引用 revision）。
   *
   * @param executor 调用方事务执行器。
   * @param limit 最多返回条数（≥1）；调用方按超出上限报缺口，不做静默截断。
   * @returns 绑定清单；旧序号绑定经迁移桥推导摘要，推导不到时 `boundDigest` 为 null。
   */
  listBoundRevisions(
    executor: BindingSqlExecutor,
    limit: number,
  ): Promise<
    readonly {
      readonly itemId: string;
      readonly modelId: string;
      readonly familyId: string | null;
      readonly boundDigest: string | null;
    }[]
  >;
  /**
   * RuntimeProfile cutover：把命中映射的绑定从 `fromDigest` 切到 `toDigest`（保留实例参数）。
   *
   * @param executor 调用方事务执行器。
   * @param input 映射清单；同一模型同一原摘要只迁移一次。
   * @returns 实际迁移的绑定数。
   */
  migrateRevisionMappings(
    executor: BindingSqlExecutor,
    input: {
      readonly mappings: readonly {
        readonly modelId: string;
        readonly fromDigest: string;
        readonly toDigest: string;
      }[];
    },
  ): Promise<number>;
}

/** 错误码：物品绑定域返回的业务错误（由路由/错误处理器映射）。 */
export class ItemBindingError extends Error {
  /** 稳定错误码。 */
  public readonly code: 'NOT_FOUND' | 'CONFLICT' | 'NOT_READY';
  /** HTTP 状态。 */
  public readonly statusCode: number;
  /** 可读详情。 */
  public readonly detail: string;

  /**
   * @param code 错误码。
   * @param detail 详情。
   */
  public constructor(code: ItemBindingError['code'], detail: string) {
    super(`${code}: ${detail}`);
    this.name = 'ItemBindingError';
    this.code = code;
    this.statusCode = code === 'NOT_FOUND' ? 404 : code === 'CONFLICT' ? 409 : 503;
    this.detail = detail;
  }
}

/**
 * 校验物品存在、未删除且属于声明家庭。
 *
 * @param executor 调用方事务执行器。
 * @param itemId 物品 id。
 * @param familyId 调用方声明的家庭；null 表示系统模型绑定，跳过家庭校验。
 * @throws {@link ItemBindingError} 物品不存在、已删除或跨家庭（统一 404，不泄露存在性）。
 */
async function assertItemBindable(
  executor: BindingSqlExecutor,
  itemId: string,
  familyId: string | null,
): Promise<void> {
  const item = await executor.query<{ family_id: string }>(
    `SELECT family_id FROM items WHERE id = $1 AND deleted_at IS NULL`,
    [itemId],
  );
  const itemRow = item.rows[0];
  if (itemRow === undefined) {
    throw new ItemBindingError('NOT_FOUND', '物品不存在或不可见');
  }
  if (familyId !== null && String(itemRow.family_id) !== familyId) {
    throw new ItemBindingError('NOT_FOUND', '物品不存在或不可见');
  }
}

/**
 * 校验 revision 属于该模型且已登记；同时按锁序对模型行加共享锁。
 *
 * @param executor 调用方事务执行器。
 * @param modelId 模型 id。
 * @param contentDigest revision 内容摘要。
 * @throws {@link ItemBindingError} 模型或 revision 不存在（404）。
 */
async function assertRevisionBindable(
  executor: BindingSqlExecutor,
  modelId: string,
  contentDigest: string,
): Promise<void> {
  // 锁序：绑定写入先对 Model 行加 FOR KEY SHARE，与模型删除的 FOR UPDATE 互斥。
  const model = await executor.query(
    `SELECT 1 FROM models WHERE id = $1 FOR KEY SHARE`,
    [modelId],
  );
  if (model.rows[0] === undefined) {
    throw new ItemBindingError('NOT_FOUND', '模型不存在或不可见');
  }
  const revision = await executor.query(
    `SELECT 1 FROM model_revisions WHERE model_id = $1 AND content_digest = $2`,
    [modelId, contentDigest],
  );
  if (revision.rows[0] === undefined) {
    throw new ItemBindingError('NOT_FOUND', '模型 revision 不存在或不可用');
  }
}

/**
 * 创建物品绑定端口（生产实现）。
 *
 * @returns 绑定端口实现。
 */
export function createItemModelBindingPort(): ItemModelBindingPort {
  return {
    async countBindings(executor, modelId) {
      // 必须统计含回收站软删物品：items.model_revision_digest 的复合外键对软删行仍然生效，
      // 只统计 deleted_at IS NULL 会漏掉 RESTRICT 引用，导致删除模型时由数据库 23503 兜底。
      const result = await executor.query<{ count: string }>(
        `SELECT count(*)::text AS count FROM items WHERE model_id = $1`,
        [modelId],
      );
      return Number(result.rows[0]?.count ?? '0');
    },

    async listBindings(executor, modelId, limit) {
      // 旧序号绑定优先用迁移桥推导摘要（旧写入路径可能只更新 model_revision）；
      // 新生成摘要没有迁移桥记录时直接读物理列。
      const result = await executor.query<{
        id: string;
        bound_digest: string | null;
      }>(
        `SELECT i.id,
                COALESCE(map.content_digest, i.model_revision_digest) AS bound_digest
           FROM items i
           LEFT JOIN model_revision_legacy_map map
             ON map.model_id = i.model_id AND map.legacy_revision = i.model_revision
          WHERE i.model_id = $1 AND i.deleted_at IS NULL
          ORDER BY i.id ASC
          LIMIT $2`,
        [modelId, limit],
      );
      return result.rows.map((row) => ({
        itemId: String(row.id),
        boundDigest: row.bound_digest === null ? null : String(row.bound_digest),
      }));
    },

    async assertBindable(executor, input) {
      await assertItemBindable(executor, input.itemId, input.familyId);
      await assertRevisionBindable(executor, input.modelId, input.contentDigest);
    },

    async bind(executor, input) {
      await assertItemBindable(executor, input.itemId, input.familyId);
      await assertRevisionBindable(executor, input.modelId, input.contentDigest);
      // 旧读取路径仍按 revision 序号解析；能映射到旧 revision 时回写旧列，新生成摘要置空旧列。
      const legacy = await executor.query<{ legacy_revision: number }>(
        `SELECT legacy_revision FROM model_revision_legacy_map
          WHERE model_id = $1 AND content_digest = $2`,
        [input.modelId, input.contentDigest],
      );
      const legacyRevision = legacy.rows[0]?.legacy_revision ?? null;
      const instance = JSON.stringify(input.instance ?? {});
      const updated = await executor.query(
        `UPDATE items
            SET model_id = $2,
                model_revision = $3,
                model_revision_digest = $4,
                model_override = (COALESCE(model_override, '{}'::jsonb) - 'modelRevisionDigest') || $5::jsonb,
                version = version + 1,
                updated_by = $6,
                updated_at = now()
          WHERE id = $1 AND deleted_at IS NULL
            AND ($7::uuid IS NULL OR family_id = $7)
            AND ($8::int IS NULL OR version = $8)`,
        [
          input.itemId,
          input.modelId,
          legacyRevision,
          input.contentDigest,
          instance,
          input.actorId,
          input.familyId,
          input.expectedVersion ?? null,
        ],
      );
      // 并发删除/跨家庭/版本过期在写入时复核：0 行说明物品已不可按期望写入，整体回滚而不是静默跳过。
      if (updated.rowCount !== 1) {
        throw new ItemBindingError('CONFLICT', '物品绑定在事务内被并发修改，请重试');
      }
    },

    async clear(executor, input) {
      const updated = await executor.query(
        `UPDATE items
            SET model_id = NULL,
                model_revision = NULL,
                model_revision_digest = NULL,
                model_override = COALESCE(model_override, '{}'::jsonb) - 'modelRevisionDigest',
                version = version + 1,
                updated_by = $3,
                updated_at = now()
          WHERE id = $1 AND family_id = $2 AND version = $4 AND deleted_at IS NULL`,
        [input.itemId, input.familyId, input.actorId, input.expectedVersion],
      );
      if (updated.rowCount !== 1) {
        throw new ItemBindingError('CONFLICT', '物品绑定在事务内被并发修改，请重试');
      }
    },

    async listBoundRevisions(executor, limit) {
      const result = await executor.query<{
        id: string;
        model_id: string;
        family_id: string;
        bound_digest: string | null;
      }>(
        `SELECT i.id,
                i.model_id,
                i.family_id,
                COALESCE(map.content_digest, i.model_revision_digest) AS bound_digest
           FROM items i
           LEFT JOIN model_revision_legacy_map map
             ON map.model_id = i.model_id AND map.legacy_revision = i.model_revision
          WHERE i.model_id IS NOT NULL AND i.deleted_at IS NULL
          ORDER BY i.id ASC
          LIMIT $1`,
        [limit],
      );
      return result.rows.map((row) => ({
        itemId: String(row.id),
        modelId: String(row.model_id),
        familyId: String(row.family_id),
        boundDigest: row.bound_digest === null ? null : String(row.bound_digest),
      }));
    },

    async migrateRevisionMappings(executor, input) {
      let migrated = 0;
      for (const mapping of input.mappings) {
        const legacy = await executor.query<{ legacy_revision: number }>(
          `SELECT legacy_revision FROM model_revision_legacy_map
            WHERE model_id = $1 AND content_digest = $2`,
          [mapping.modelId, mapping.toDigest],
        );
        const legacyRevision = legacy.rows[0]?.legacy_revision ?? null;
        const updated = await executor.query(
          `UPDATE items i
              SET model_revision = $3,
                  model_revision_digest = $4,
                  version = version + 1,
                  updated_at = now()
            WHERE i.model_id = $1 AND i.deleted_at IS NULL
              AND COALESCE((
                    SELECT map.content_digest
                      FROM model_revision_legacy_map map
                     WHERE map.model_id = i.model_id
                       AND map.legacy_revision = i.model_revision
                  ), i.model_revision_digest) = $2`,
          [mapping.modelId, mapping.fromDigest, legacyRevision, mapping.toDigest],
        );
        migrated += updated.rowCount ?? 0;
      }
      return migrated;
    },
  };
}
