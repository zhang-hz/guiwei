/**
 * 模型库发布门禁与提升前置：revision 可发布性、当前 profile、资产完整性与全局写锁获取。
 *
 * 职责：把发布/预览确认/提升共用的门禁校验与锁获取集中为可复用函数，避免命令服务复制规则。
 *
 * 边界：只读校验 + 获取事务级 advisory lock；不移动指针、不写 revision/模型行。
 * 依赖方向：`db/uow`、本地 repository/content/errors/ports；禁止依赖 HTTP。
 *
 * 关键不变量：
 * - 发布门禁：revision 属于本模型、`approved`、RuntimeProfile 为当前值、资产完整且含 hero；
 * - 全局写锁不可得时 409 `MODEL_RELEASE_LOCKED`，不阻塞等待、不写任何表；
 * - IR 资产缺失对迁移后的旧 revision 是已知缺口，发布前必须由内容链重新登记（fail-closed）。
 *
 * 权威文档：`docs/architecture/implementation/model-library.md` §4.3、§8.2、§11.7、§14。
 */
import type { Tx } from '../../../db/uow.js';

import {
  assetInvalid,
  ModelLibraryError,
  revisionNotPublishable,
} from './errors.js';
import {
  assertAssetInventory,
  hasHeroPreview,
  resolvableAssetShas,
} from './content.js';
import { refreshTargetBatch } from './batch-status.js';
import { requireLibraryState } from './service-support.js';
import { touchModel, tryLockModelLibraryWrite } from './repository.js';
import {
  selectReviewPendingTargetForRevision,
  updateTargetStatus,
} from './workbench-repository.js';
import type { ModelLibraryServiceDeps } from './service-support.js';
import type {
  LibraryStateRow,
  ModelLibrarySqlExecutor,
  ModelRevisionRow,
  ModelRow,
} from './types.js';

/** 发布门禁选项。 */
export interface PublishGateOptions {
  /**
   * 是否要求 revision 已 `approved`，默认 true。
   *
   * @remarks 家庭预览确认是「批准 revision + 设当前指针」的同一命令：门禁先校验归属/
   * RuntimeProfile/资产，随后由命令在事务内把 revision 置 `approved` 再移动指针，
   * 因此该路径传 `false`；系统发布与任何只读校验保持默认 true。
   */
  readonly requireApproved?: boolean;
}

/**
 * 发布/预览确认门禁：revision 属于本模型、RuntimeProfile 当前、资产完整（含 hero），
 * 默认还要求 `approved`（预览确认路径在批准前通过 {@link PublishGateOptions.requireApproved} 关闭该前置）。
 *
 * @param executor 事务执行器。
 * @param deps 服务依赖（资产端口）。
 * @param model 模型行。
 * @param revision revision 行。
 * @param state 环境状态行。
 * @param options 门禁选项（预览确认在批准前调用时 requireApproved=false）。
 * @throws {@link import('./errors.js').ModelLibraryError} 409/422。
 */
export async function assertPublishable(
  executor: ModelLibrarySqlExecutor,
  deps: ModelLibraryServiceDeps,
  model: ModelRow,
  revision: ModelRevisionRow,
  state: LibraryStateRow,
  options: PublishGateOptions = {},
): Promise<void> {
  if (revision.model_id !== model.id) {
    throw revisionNotPublishable('revision 不属于该模型');
  }
  if (options.requireApproved !== false && revision.review_status !== 'approved') {
    throw revisionNotPublishable('revision 未通过审核');
  }
  if (revision.runtime_profile !== state.active_runtime_profile) {
    throw revisionNotPublishable('revision 的 RuntimeProfile 不是当前值');
  }
  assertAssetInventory(revision.ir_asset_digest, revision.assets);
  if (!hasHeroPreview(revision.assets)) {
    throw revisionNotPublishable('revision 缺少 hero 预览资产');
  }
  for (const sha256Hex of resolvableAssetShas(revision.assets)) {
    const stat = await deps.assets.stat(executor, sha256Hex, model.family_id);
    if (stat === null) {
      throw assetInvalid(`revision 资产 sha256:${sha256Hex} 在媒体存储中不存在`);
    }
    const asset = revision.assets.find(
      (entry) => entry.digest === `sha256:${sha256Hex}` && entry.role !== 'ir',
    );
    if (asset !== undefined && (asset.sizeBytes !== stat.sizeBytes || asset.mime !== stat.mime)) {
      throw assetInvalid(`revision 资产 sha256:${sha256Hex} 元数据与清单不一致`);
    }
  }
  const irStat = await deps.assets.stat(
    executor,
    revision.ir_asset_digest.slice('sha256:'.length),
    model.family_id,
  );
  if (irStat === null) {
    throw assetInvalid('revision IR 资产在媒体存储中不存在（需内容链重新登记）');
  }
}

/**
 * 审核决定后收束对应 target（仅当该 revision 有等待审核 target 时）。
 *
 * @param tx 事务执行器。
 * @param model 模型行。
 * @param contentDigest revision 摘要。
 * @param status 目标 terminal 状态。
 * @param now 更新时间。
 */
export async function settleReviewTarget(
  tx: Tx,
  model: ModelRow,
  contentDigest: string,
  status: 'done' | 'failed',
  now: Date,
): Promise<void> {
  const target = await selectReviewPendingTargetForRevision(tx, model.id, contentDigest);
  if (target === null) {
    return;
  }
  await updateTargetStatus(tx, target.id, status, now);
  await refreshTargetBatch(tx, target.batch_id, now);
  await touchModel(tx, model.id, now);
}

/**
 * 提升前置：当前 revision 满足 approved 且 RuntimeProfile 为当前值。
 *
 * @param executor 事务执行器。
 * @param deps 服务依赖。
 * @param revision 当前 revision。
 * @returns 满足返回 true。
 */
export async function meetsPromotionCondition(
  executor: ModelLibrarySqlExecutor,
  deps: ModelLibraryServiceDeps,
  revision: ModelRevisionRow,
  familyId: string | null,
): Promise<boolean> {
  const state = await requireLibraryState(executor);
  if (revision.review_status !== 'approved') {
    return false;
  }
  if (revision.runtime_profile !== state.active_runtime_profile) {
    return false;
  }
  try {
    assertAssetInventory(revision.ir_asset_digest, revision.assets);
  } catch {
    return false;
  }
  for (const sha256Hex of resolvableAssetShas(revision.assets)) {
    const stat = await deps.assets.stat(executor, sha256Hex, familyId);
    if (stat === null) {
      return false;
    }
  }
  return true;
}

/**
 * 获取全局模型库写锁；失败 409 `MODEL_RELEASE_LOCKED`。
 *
 * @param executor 事务执行器。
 * @throws {@link import('./errors.js').ModelLibraryError} 锁不可得时 409。
 */
export async function lockModelLibraryWrite(
  executor: ModelLibrarySqlExecutor,
): Promise<void> {
  if (!(await tryLockModelLibraryWrite(executor))) {
    throw new ModelLibraryError('MODEL_RELEASE_LOCKED', '模型库环境级写操作正在进行，请稍后重试');
  }
}

