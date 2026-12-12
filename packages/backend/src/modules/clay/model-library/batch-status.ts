/**
 * 模型库批次状态派生：由 target 状态汇总批次状态并幂等写回。
 *
 * 职责：把「批次状态由 target 汇总」的规则收敛为唯一实现，供创建/启动/取消/候选登记/审核/
 * 预览确认等所有会改变 target 状态的命令调用，避免各命令各自复制汇总逻辑导致批次状态漂移。
 *
 * 边界：不写 target/run、不推进目录版本、不做权限判定；只读写 `model_batches` 行与 target 状态。
 * 依赖方向：`batch-status.ts` → `content.ts`（纯派生）/`workbench-repository.ts`（行读写）；
 * 反向依赖禁止（命令服务、publish-gate 均调用本模块）。
 *
 * 权威文档：`docs/architecture/implementation/model-library.md` §3.5、§4.2。
 */
import { computeBatchStatus } from './content.js';
import type { ModelLibrarySqlExecutor, ModelBatchRow } from './types.js';
import {
  selectBatch,
  selectBatchTargetStatuses,
  updateBatchStatus,
} from './workbench-repository.js';

/**
 * 重算批次状态并写回（状态未变化时不写）。
 *
 * @param executor 事务执行器。
 * @param batchId 批次 id。
 * @param now 更新时间（状态变化时写入 `updated_at`）。
 * @returns 更新后的批次行；批次不存在返回 null（调用方按 404/忽略处理）。
 */
export async function recomputeBatchStatus(
  executor: ModelLibrarySqlExecutor,
  batchId: string,
  now: Date,
): Promise<ModelBatchRow | null> {
  const batch = await selectBatch(executor, batchId);
  if (batch === null) {
    return null;
  }
  const statuses = await selectBatchTargetStatuses(executor, batchId);
  const status = computeBatchStatus(statuses, batch.status);
  if (status === batch.status) {
    return batch;
  }
  await updateBatchStatus(executor, batchId, status, now);
  return { ...batch, status, updated_at: now };
}

/**
 * 目标所属批次存在时重算批次状态（target 状态迁移后的统一钩子）。
 *
 * @param executor 事务执行器。
 * @param batchId target 的批次 id；null 表示不属于批次（no-op）。
 * @param now 更新时间。
 */
export async function refreshTargetBatch(
  executor: ModelLibrarySqlExecutor,
  batchId: string | null,
  now: Date,
): Promise<void> {
  if (batchId === null) {
    return;
  }
  await recomputeBatchStatus(executor, batchId, now);
}
