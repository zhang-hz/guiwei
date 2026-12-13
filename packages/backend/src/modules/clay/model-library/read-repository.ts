/**
 * 模型库只读统计仓储：多个模型的当前 revision/待审数批量读取与环境级计数。
 *
 * 职责：为目录/工作台/管理员状态与健康视图提供只读聚合查询，避免命令仓储文件膨胀；
 * 所有查询参数绑定、无写入。
 *
 * 边界：不返回目录页（`catalog-read-repository.ts`）；不做权限判定（谓词参数由调用方传入）。
 * 依赖方向：`db/*` 执行器类型、本地类型与行映射函数。
 *
 * 权威文档：`docs/architecture/implementation/model-library.md` §5、§11.5、§13.3。
 */
import type {
  ModelLibrarySqlExecutor,
  ModelRevisionRow,
  ModelRow,
} from './types.js';
import { mapRevision } from './repository.js';

/** 原始行形状。 */
type Raw = Record<string, unknown>;

/**
 * 批量读取多个模型当前发布 revision（工作台/详情列表装配用）。
 *
 * @param executor 事务执行器。
 * @param models 模型行集合（只读取有当前指针的模型）。
 * @returns 模型 id → 当前 revision 行（无当前指针的模型不出现在结果中）。
 */
export async function selectCurrentRevisions(
  executor: ModelLibrarySqlExecutor,
  models: readonly ModelRow[],
): Promise<ReadonlyMap<string, ModelRevisionRow>> {
  const pairs = models
    .filter((model) => model.current_revision_digest !== null)
    .map((model) => ({ modelId: model.id, digest: model.current_revision_digest as string }));
  if (pairs.length === 0) {
    return new Map();
  }
  const modelIds = pairs.map((pair) => pair.modelId);
  const digests = pairs.map((pair) => pair.digest);
  const result = await executor.query<Raw>(
    `SELECT r.*
       FROM model_revisions r
       JOIN unnest($1::uuid[], $2::text[]) AS wanted(model_id, content_digest)
         ON wanted.model_id = r.model_id AND wanted.content_digest = r.content_digest`,
    [modelIds, digests],
  );
  const map = new Map<string, ModelRevisionRow>();
  for (const row of result.rows) {
    const revision = mapRevision(row);
    map.set(revision.model_id, revision);
  }
  return map;
}

/**
 * 批量统计多个模型的待审 revision 数（工作台列表装配用）。
 *
 * @param executor 事务执行器。
 * @param modelIds 模型 id 集合。
 * @returns 模型 id → 待审数（无待审的模型不出现在结果中）。
 */
export async function selectPendingReviewCounts(
  executor: ModelLibrarySqlExecutor,
  modelIds: readonly string[],
): Promise<ReadonlyMap<string, number>> {
  if (modelIds.length === 0) {
    return new Map();
  }
  const result = await executor.query<{ model_id: string; count: string }>(
    `SELECT model_id, count(*)::text AS count
       FROM model_revisions
      WHERE model_id = ANY($1::uuid[]) AND review_status = 'pending'
      GROUP BY model_id`,
    [[...modelIds]],
  );
  return new Map(result.rows.map((row) => [String(row.model_id), Number(row.count)]));
}
