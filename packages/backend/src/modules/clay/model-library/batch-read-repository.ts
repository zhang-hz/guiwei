/**
 * 模型库批次只读查询：批次列表（按可管理模型过滤）与批次内模型 id 集合。
 *
 * 职责：把「批次可见性由包含 target 的模型管理权限派生」的查询谓词集中在一处；
 * 只读、参数绑定。
 *
 * 边界：不写批次状态（命令在 `workbench-repository.ts` 与工作台服务）；不做权限判定本身。
 * 依赖方向：`db/*` 执行器类型、本地类型与行映射函数。
 *
 * 权威文档：`docs/architecture/implementation/model-library.md` §3.5、§9.2、§11.3。
 */
import type { ModelLibrarySqlExecutor, ModelBatchRow } from './types.js';
import { mapBatch } from './workbench-repository.js';

/** 原始行形状。 */
type Raw = Record<string, unknown>;

/**
 * 分页读取批次列表（仅返回包含执行者可见/可管理模型 target 的批次；`updatedAt DESC, id DESC`）。
 *
 * @param executor 事务执行器。
 * @param filter 模型过滤与可见性谓词参数（`modelId`/`isAdmin`/`familyId`/`familyWrite`）。
 * @param cursor 游标（首页为 null）。
 * @param fetchLimit 查询条数（调用方多取一条判断 hasMore）。
 * @returns 批次行。
 */
export async function listBatches(
  executor: ModelLibrarySqlExecutor,
  filter: {
    readonly modelId: string | null;
    readonly isAdmin: boolean;
    readonly familyId: string | null;
    readonly familyWrite: boolean;
  },
  cursor: { readonly updatedAt: Date; readonly id: string } | null,
  fetchLimit: number,
): Promise<ModelBatchRow[]> {
  const params: unknown[] = [filter.modelId, filter.isAdmin, filter.familyId, filter.familyWrite, fetchLimit];
  const manageable = `(
    (m.scope = 'system' AND $2::boolean)
    OR (m.scope = 'family' AND m.family_id = $3::uuid AND $4::boolean)
  )`;
  let where = `($1::uuid IS NULL OR ti.model_id = $1)`;
  if (cursor !== null) {
    params.push(cursor.updatedAt, cursor.id);
    where += ` AND (b.updated_at, b.id) < ($6, $7)`;
  }
  const result = await executor.query<Raw>(
    `SELECT b.*
       FROM model_batches b
      WHERE ${where}
        AND EXISTS (
          SELECT 1
            FROM model_targets ti
            JOIN models m ON m.id = ti.model_id
           WHERE ti.batch_id = b.id AND ${manageable}
        )
      ORDER BY b.updated_at DESC, b.id DESC
      LIMIT $5`,
    params,
  );
  return result.rows.map(mapBatch);
}

/**
 * 读取批次内可管理模型 id 集合（加入 target 前权限复核）。
 *
 * @param executor 事务执行器。
 * @param batchId 批次 id。
 * @returns 模型 id 集合。
 */
export async function selectBatchModelIds(
  executor: ModelLibrarySqlExecutor,
  batchId: string,
): Promise<readonly string[]> {
  const result = await executor.query<{ model_id: string }>(
    `SELECT DISTINCT model_id FROM model_targets WHERE batch_id = $1`,
    [batchId],
  );
  return result.rows.map((row) => row.model_id);
}

