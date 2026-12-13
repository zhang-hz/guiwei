/**
 * 模型库 Model/Revision 命令服务：创建、元数据、审核、发布、家庭预览确认、提升、硬删除，
 * 以及内容生产链的 revision 登记/失败/开始回调。
 *
 * 职责：把设计 §4.3 的命令事务序列实现为单事务写路径：权限在锁前判定、锁后复核状态；
 * 发布/预览确认/提升/删除持全局模型库写锁与 `library_state` 行锁；审核不移动当前指针。
 *
 * 边界：不生成/评价/渲染内容（端口回调只登记结果）；不写物品表（绑定经端口在同一事务内执行）；
 * 不写审计与发布/审核历史；`review` 无历史，`current_revision_digest` 是唯一发布指针。
 *
 * 依赖方向：`db/uow`、本地 repository/permissions/content/ports；禁止依赖路由与内容链内部。
 *
 * 关键不变量：
 * - 发布/预览确认提交后当前指针指向 approved、profile 当前、资产完整的 revision（同属本模型）；
 * - 家庭预览确认与绑定同事务，任一步失败整体回滚，物品保留原绑定；
 * - 硬删除前置零绑定、零未终结 target/活跃 run，失败 409 `MODEL_IN_USE` 且不删除任何行；
 * - 审核状态与时间成对；同一决定重复提交 no-op；重审覆盖当前值。
 *
 * 权威文档：`docs/architecture/implementation/model-library.md` §4.3、§6.3、§9、§11.3、§14。
 */
import type {
  CreateModelRequest,
  ModelLibraryDetail,
  ModelRevisionManifest,
  PreviewConfirmModelRequest,
  PreviewConfirmModelResponse,
  ReviewModelRevisionRequest,
  UpdateModelMetadataRequest,
} from '@guiwei/shared';

import {
  assetInvalid,
  forbidden,
  modelInUse,
  modelNotFound,
  notPromotable,
  reviewConflict,
  revisionNotFound,
  revisionNotPublishable,
  scopeInvalid,
  targetConflict,
} from './errors.js';
import { refreshTargetBatch } from './batch-status.js';
import {
  assertAssetInventory,
  computeRevisionContentDigest,
  hasHeroPreview,
} from './content.js';
import { assertCanCreateModel, canManage, canManageFamily, canManageSystem } from './permissions.js';
import {
  bumpCatalogVersion,
  clearReleaseDigest,
  insertModel,
  insertRevision,
  lockLibraryState,
  lockModel,
  lockRevision,
  moveModelPointer,
  promoteModelToSystem,
  selectCurrentRevision,
  selectModel,
  selectRevision,
  deleteModelRow,
  touchModel,
  updateModelMetadata,
  updateRevisionReview,
} from './repository.js';
import {
  assertPublishable,
  lockModelLibraryWrite,
  meetsPromotionCondition,
  settleReviewTarget,
} from './publish-gate.js';
import type { ModelLibraryServiceDeps } from './service-support.js';
import {
  assertModelVersion,
  lockManageableModel,
  newModelId,
  nowOf,
  requireLibraryState,
  runCommand,
  runSystemCommand,
  writeProfile,
  type CommandContext,
} from './service-support.js';
import {
  countActiveRuns,
  countActiveTargets,
  lockRun,
  lockTarget,
  markRunFinished,
  markRunRunning,
  markRunSucceeded,
  selectReviewPendingTargetForRevision,
  selectRun,
  selectTargetById as selectRunTarget,
  updateTargetStatus,
} from './workbench-repository.js';
import { detailOf, manifestOf } from './views.js';
import { ModelLibraryError } from './errors.js';
import type {
  ModelCandidateRegistration,
  ModelLibrarySqlExecutor,
  ModelRevisionRow,
} from './types.js';

/** Model/Revision 命令服务。 */
export class ModelLibraryModelService {
  private readonly deps: ModelLibraryServiceDeps;

  /**
   * @param deps 事务、端口与时钟。
   */
  public constructor(deps: ModelLibraryServiceDeps) {
    this.deps = deps;
  }

  /**
   * 创建草稿模型（家庭作用域从会话取 family_id；系统作用域仅管理员）。
   *
   * @param context 命令上下文。
   * @param input 创建请求。
   * @returns 模型详情（草稿）。
   * @throws {@link import('./errors.js').ModelLibraryError} 403/422。
   */
  public async createModel(
    context: CommandContext,
    input: CreateModelRequest,
  ): Promise<ModelLibraryDetail> {
    assertCanCreateModel(context.actor, input.scope);
    const now = nowOf(this.deps);
    const familyId = input.scope === 'family' ? context.actor.familyId : null;
    if (input.scope === 'family' && familyId === null) {
      throw forbidden('家庭作用域需要家庭成员会话');
    }
    const model = await runCommand(this.deps, context, writeProfile(), async (tx) => {
      return insertModel(tx, {
        id: newModelId(now),
        scope: input.scope,
        familyId,
        name: input.name,
        description: input.description ?? null,
        category: input.category ?? null,
        tags: input.tags ?? [],
        coverAssetDigest: input.coverAssetDigest ?? null,
        createdBy: context.actor.userId,
        now,
      });
    });
    return detailOf(model, null, true);
  }

  /**
   * 更新公开元数据（`library_state` 行锁 + 模型行锁；推进目录版本）。
   *
   * @param context 命令上下文。
   * @param modelId 模型 id。
   * @param expectedVersion `If-Match` 期望版本。
   * @param patch 元数据补丁。
   * @returns 更新后的模型详情。
   * @throws {@link import('./errors.js').ModelLibraryError} 403/404/409。
   */
  public async updateMetadata(
    context: CommandContext,
    modelId: string,
    expectedVersion: number,
    patch: UpdateModelMetadataRequest,
  ): Promise<ModelLibraryDetail> {
    const now = nowOf(this.deps);
    return runCommand(this.deps, context, writeProfile(), async (tx) => {
      const model = await lockManageableModel(tx, context.actor, modelId);
      assertModelVersion(model, expectedVersion);
      await lockLibraryState(tx);
      const updated = await updateModelMetadata(
        tx,
        modelId,
        expectedVersion,
        patch,
        now,
      );
      if (updated === null) {
        assertModelVersion(model, expectedVersion);
        throw revisionNotPublishable('元数据更新并发失败');
      }
      await bumpCatalogVersion(tx);
      if (updated.scope === 'system' && updated.current_revision_digest !== null) {
        await clearReleaseDigest(tx);
      }
      const revision = await selectCurrentRevision(tx, updated);
      return detailOf(updated, revision, true);
    });
  }

  /**
   * 审核 revision（期望状态前置；同决定重复提交 no-op；系统/家庭按模型作用域授权）。
   *
   * @param context 命令上下文。
   * @param modelId 模型 id。
   * @param contentDigest revision 内容摘要。
   * @param input 审核请求。
   * @returns 审核后的 manifest（含审核当前状态）。
   * @throws {@link import('./errors.js').ModelLibraryError} 403/404/409/422。
   */
  public async reviewRevision(
    context: CommandContext,
    modelId: string,
    contentDigest: string,
    input: ReviewModelRevisionRequest,
  ): Promise<ModelRevisionManifest> {
    const now = nowOf(this.deps);
    return runCommand(this.deps, context, writeProfile(), async (tx) => {
      const model = await lockManageableModel(tx, context.actor, modelId);
      const revision = await lockRevision(tx, modelId, contentDigest);
      if (revision === null) {
        throw revisionNotFound();
      }
      if (revision.review_status === input.decision) {
        const approved = revision.review_status === 'approved';
        if (approved) {
          await settleReviewTarget(tx, model, contentDigest, 'done', now);
        } else {
          await settleReviewTarget(tx, model, contentDigest, 'failed', now);
        }
        return manifestOf(revision, model.current_revision_digest === contentDigest, true);
      }
      if (revision.review_status !== input.expectedReviewStatus) {
        throw reviewConflict('期望审核状态与当前状态不一致，请刷新后重试');
      }
      const updated = await updateRevisionReview(tx, {
        modelId,
        contentDigest,
        decision: input.decision,
        note: input.note ?? null,
        reviewedBy: context.actor.userId,
        now,
        expectedReviewStatus: input.expectedReviewStatus,
      });
      if (updated === null) {
        throw reviewConflict('审核状态已被并发修改，请刷新后重试');
      }
      await settleReviewTarget(
        tx,
        model,
        contentDigest,
        input.decision === 'approved' ? 'done' : 'failed',
        now,
      );
      return manifestOf(updated, model.current_revision_digest === contentDigest, true);
    });
  }

  /**
   * 发布系统/家庭模型（设置当前指针；不迁移既有绑定）。
   *
   * 同一 revision 重复发布是 no-op；发布门禁不满足 409 `MODEL_REVISION_NOT_PUBLISHABLE`。
   *
   * @param context 命令上下文。
   * @param modelId 模型 id。
   * @param contentDigest 目标 revision。
   * @param expectedVersion `If-Match` 期望版本。
   * @returns 发布后的模型详情。
   * @throws {@link import('./errors.js').ModelLibraryError} 403/404/409/422。
   */
  public async publish(
    context: CommandContext,
    modelId: string,
    contentDigest: string,
    expectedVersion: number,
  ): Promise<ModelLibraryDetail> {
    const now = nowOf(this.deps);
    return runCommand(this.deps, context, writeProfile(), async (tx) => {
      await lockModelLibraryWrite(tx);
      const state = await lockLibraryState(tx);
      const model = await lockManageableModel(tx, context.actor, modelId);
      assertModelVersion(model, expectedVersion);
      if (model.current_revision_digest === contentDigest) {
        const revision = await selectCurrentRevision(tx, model);
        return detailOf(model, revision, true);
      }
      const revision = await lockRevision(tx, modelId, contentDigest);
      if (revision === null) {
        throw revisionNotFound();
      }
      await assertPublishable(tx, this.deps, model, revision, state);
      const updated = await moveModelPointer(tx, {
        modelId,
        expectedVersion,
        contentDigest,
        publishedBy: context.actor.userId,
        now,
      });
      if (updated === null) {
        throw revisionNotPublishable('发布并发冲突，请刷新后重试');
      }
      await bumpCatalogVersion(tx);
      if (updated.scope === 'system') {
        await clearReleaseDigest(tx);
      }
      return detailOf(updated, revision, true);
    });
  }

  /**
   * 家庭预览确认：同事务批准 revision + 设置 current 指针 + 绑定 target 关联物品 + target done。
   *
   * 仅家庭作用域；系统模型使用 review + publish 分离命令。
   *
   * @param context 命令上下文。
   * @param modelId 模型 id。
   * @param input 预览确认请求。
   * @param expectedVersion `If-Match` 期望版本。
   * @returns 模型详情与绑定摘要。
   * @throws {@link import('./errors.js').ModelLibraryError} 403/404/409/422。
   */
  public async previewConfirm(
    context: CommandContext,
    modelId: string,
    input: PreviewConfirmModelRequest,
    expectedVersion: number,
  ): Promise<PreviewConfirmModelResponse> {
    const now = nowOf(this.deps);
    return runCommand(this.deps, context, writeProfile(), async (tx) => {
      await lockModelLibraryWrite(tx);
      const state = await lockLibraryState(tx);
      const model = await lockModel(tx, modelId);
      if (model === null) {
        throw modelNotFound();
      }
      if (model.scope !== 'family') {
        throw scopeInvalid('预览确认仅适用于家庭作用域模型；系统模型使用审核+发布');
      }
      if (!canManageFamily(context.actor, model)) {
        if (context.actor.familyId !== model.family_id) {
          throw modelNotFound();
        }
        throw forbidden('当前角色不能执行家庭预览确认');
      }
      assertModelVersion(model, expectedVersion);
      const revision = await lockRevision(tx, modelId, input.contentDigest);
      if (revision === null) {
        throw revisionNotFound();
      }
      if (revision.review_status === 'rejected') {
        // 预览确认是家庭质量门的批准动作：不能借它绕过既有拒绝，需内容链重新生成/重审。
        throw reviewConflict('已被拒绝的 revision 不能预览确认，请重新生成或重审后再确认');
      }
      // 顺序：先跑发布门禁（归属/RuntimeProfile/资产完整性；此时允许 pending），
      // 再在事务内批准 revision，最后才移动当前指针——保证最终 current revision 为 approved。
      await assertPublishable(tx, this.deps, model, revision, state, { requireApproved: false });

      const target = await selectReviewPendingTargetForRevision(tx, modelId, input.contentDigest);
      const itemId = target?.item_id ?? null;
      if (itemId !== null) {
        await this.deps.binding.assertBindable(tx, {
          modelId,
          contentDigest: input.contentDigest,
          itemId,
          familyId: model.family_id,
        });
      }

      // 审核置 approved（已 approved 则保持当前时间/执行者，不重复写）。
      const reviewed =
        revision.review_status === 'approved'
          ? revision
          : await updateRevisionReview(tx, {
              modelId,
              contentDigest: input.contentDigest,
              decision: 'approved',
              note: revision.review_note,
              reviewedBy: context.actor.userId,
              now,
              expectedReviewStatus: revision.review_status,
            });
      if (reviewed === null) {
        throw reviewConflict('审核状态已被并发修改，请刷新后重试');
      }
      if (reviewed.review_status !== 'approved') {
        // 防御式不变量：预览确认后 revision 必须 approved，指针不能指向未审核内容。
        throw revisionNotPublishable('预览确认后 revision 未处于 approved 状态');
      }
      const updated = await moveModelPointer(tx, {
        modelId,
        expectedVersion,
        contentDigest: input.contentDigest,
        publishedBy: context.actor.userId,
        now,
      });
      if (updated === null) {
        throw new ModelLibraryError('CONFLICT', '模型版本已变化，请刷新后重试', {
          currentVersion: model.version,
        });
      }
      if (itemId !== null) {
        await this.deps.binding.bind(tx, {
          itemId,
          modelId,
          contentDigest: input.contentDigest,
          instance: input.instance ?? null,
          actorId: context.actor.userId,
          familyId: model.family_id,
        });
      }
      if (target !== null) {
        await updateTargetStatus(tx, target.id, 'done', now);
        await refreshTargetBatch(tx, target.batch_id, now);
        await touchModel(tx, modelId, now);
      }
      await bumpCatalogVersion(tx);
      return {
        model: detailOf(updated, reviewed, true),
        boundItemId: itemId,
        contentDigest: input.contentDigest,
      };
    });
  }

  /**
   * 家庭 → 系统作用域原地提升（不复制模型/revision，不移动当前指针）。
   *
   * @param context 命令上下文。
   * @param modelId 模型 id。
   * @param expectedVersion `If-Match` 期望版本。
   * @returns 提升后的模型详情（system）。
   * @throws {@link import('./errors.js').ModelLibraryError} 403/404/409。
   */
  public async promote(
    context: CommandContext,
    modelId: string,
    expectedVersion: number,
  ): Promise<ModelLibraryDetail> {
    const now = nowOf(this.deps);
    return runCommand(this.deps, context, writeProfile(), async (tx) => {
      if (!canManageSystem(context.actor)) {
        throw forbidden('仅管理员可以提升模型为系统作用域');
      }
      await lockModelLibraryWrite(tx);
      await lockLibraryState(tx);
      const model = await lockModel(tx, modelId);
      if (model === null) {
        throw modelNotFound();
      }
      if (model.scope === 'system') {
        throw notPromotable('模型已是系统作用域');
      }
      assertModelVersion(model, expectedVersion);
      const current = await selectCurrentRevision(tx, model);
      if (current !== null) {
        const meetsGate = await meetsPromotionCondition(tx, this.deps, current, model.family_id);
        if (!meetsGate) {
          throw notPromotable('当前发布 revision 不满足 approved 且为当前 RuntimeProfile');
        }
      } else {
        const countResult = await tx.query<{ count: string }>(
          `SELECT count(*)::text AS count
             FROM model_revisions r
             CROSS JOIN library_state s
            WHERE r.model_id = $1 AND r.review_status = 'approved'
              AND r.runtime_profile = s.active_runtime_profile AND s.id = 1`,
          [modelId],
        );
        if (Number(countResult.rows[0]?.count ?? '0') === 0) {
          throw notPromotable('缺少 approved 且为当前 RuntimeProfile 的 revision');
        }
      }
      const promoted = await promoteModelToSystem(tx, modelId, expectedVersion, now);
      if (promoted === null) {
        throw new ModelLibraryError('CONFLICT', '模型版本已变化，请刷新后重试', {
          currentVersion: model.version,
        });
      }
      await bumpCatalogVersion(tx);
      await clearReleaseDigest(tx);
      return detailOf(promoted, current, true);
    });
  }

  /**
   * 硬删除模型（引用守卫：绑定/未终结 target/活跃 run 任一非零即 409 `MODEL_IN_USE`）。
   *
   * @param context 命令上下文。
   * @param modelId 模型 id。
   * @param expectedVersion `If-Match` 期望版本。
   * @throws {@link import('./errors.js').ModelLibraryError} 403/404/409。
   */
  public async deleteModel(
    context: CommandContext,
    modelId: string,
    expectedVersion: number,
  ): Promise<void> {
    await runCommand(this.deps, context, writeProfile(), async (tx) => {
      await lockModelLibraryWrite(tx);
      await lockLibraryState(tx);
      const model = await lockModel(tx, modelId);
      if (model === null) {
        throw modelNotFound();
      }
      if (!canManage(context.actor, model)) {
        if (model.scope === 'family' && context.actor.familyId !== model.family_id) {
          throw modelNotFound();
        }
        throw forbidden('当前角色不能删除该模型');
      }
      assertModelVersion(model, expectedVersion);
      const bindings = await this.deps.binding.countBindings(tx, modelId);
      const activeTargets = await countActiveTargets(tx, modelId);
      const activeRuns = await countActiveRuns(tx, modelId);
      if (bindings > 0 || activeTargets > 0 || activeRuns > 0) {
        throw modelInUse({ bindings, activeTargets, activeRuns });
      }
      await deleteModelRow(tx, modelId);
      await bumpCatalogVersion(tx);
      if (model.scope === 'system') {
        await clearReleaseDigest(tx);
      }
    });
  }

  /**
   * 端口回调：标记 run 开始执行（按 runId 幂等；已终态不改）。
   *
   * @param context 命令上下文。
   * @param runId run id。
   */
  public async markRunRunning(context: CommandContext, runId: string): Promise<void> {
    const now = nowOf(this.deps);
    await runSystemCommand(this.deps, context, writeProfile(), async (tx) => {
      const run = await lockRun(tx, runId);
      if (run === null || run.status !== 'queued') {
        return;
      }
      await markRunRunning(tx, runId, now);
    });
  }

  /**
   * 端口回调：登记候选 revision（摘要幂等；校验内容身份、RuntimeProfile 与资产存在）。
   *
   * @param context 命令上下文（内部调用者；不再做用户权限判定）。
   * @param candidate 候选内容（端口一次提交完整）。
   * @returns 登记的 revision manifest。
   * @throws {@link import('./errors.js').ModelLibraryError} 422/409。
   */
  public async registerCandidate(
    context: CommandContext,
    candidate: ModelCandidateRegistration,
  ): Promise<{ readonly revision: ModelRevisionRow; readonly created: boolean }> {
    const now = nowOf(this.deps);
    return runSystemCommand(this.deps, context, writeProfile(), async (tx) => {
      const run = await selectRun(tx, candidate.runId);
      if (run === null) {
        throw revisionNotFound();
      }
      const target = await selectRunTarget(tx, run.target_id);
      if (target === null) {
        throw targetConflict('候选登记的 target 不存在');
      }
      const model = await lockModel(tx, target.model_id);
      if (model === null) {
        throw modelNotFound();
      }
      const lockedRun = await lockRun(tx, candidate.runId);
      if (lockedRun === null) {
        throw targetConflict('候选登记的 run 不存在');
      }
      if (lockedRun.status === 'succeeded') {
        const existing = await selectRevision(tx, model.id, candidate.contentDigest);
        if (existing !== null && lockedRun.content_digest === candidate.contentDigest) {
          return { revision: existing, created: false };
        }
        throw targetConflict('run 已登记其他候选，不能重复登记');
      }
      if (lockedRun.status !== 'queued' && lockedRun.status !== 'running') {
        throw targetConflict('run 已终结，不能再登记候选');
      }
      await lockTarget(tx, target.id);
      const registered = await this.registerCandidateInTransaction(tx, model.id, candidate, now);
      await markRunSucceeded(tx, candidate.runId, candidate.contentDigest, now);
      await updateTargetStatus(tx, target.id, 'review_pending', now);
      await refreshTargetBatch(tx, target.batch_id, now);
      await touchModel(tx, model.id, now);
      return { revision: registered.row, created: registered.created };
    });
  }

  /**
   * 端口回调：run 失败/取消（按 runId 幂等；已终态不改）。
   *
   * @param context 命令上下文。
   * @param input run id、终态、错误码与脱敏摘要。
   */
  public async failRun(
    context: CommandContext,
    input: {
      readonly runId: string;
      readonly cancelled: boolean;
      readonly errorCode: string | null;
      readonly errorSummary: string | null;
    },
  ): Promise<void> {
    const now = nowOf(this.deps);
    await runSystemCommand(this.deps, context, writeProfile(), async (tx) => {
      const run = await selectRun(tx, input.runId);
      if (run === null) {
        return;
      }
      const target = await selectRunTarget(tx, run.target_id);
      const lockedRun = await lockRun(tx, input.runId);
      if (lockedRun === null || (lockedRun.status !== 'queued' && lockedRun.status !== 'running')) {
        return;
      }
      const finished = await markRunFinished(tx, {
        runId: input.runId,
        status: input.cancelled ? 'cancelled' : 'failed',
        errorCode: input.errorCode,
        errorSummary: input.errorSummary,
        now,
      });
      if (finished === null) {
        return;
      }
      if (target !== null) {
        await updateTargetStatus(tx, target.id, input.cancelled ? 'cancelled' : 'failed', now);
        await refreshTargetBatch(tx, target.batch_id, now);
        await touchModel(tx, target.model_id, now);
      }
    });
  }

  /**
   * 读取 revision manifest（可见性：当前 revision 对所有可见成员；其他 revision 仅管理者）。
   *
   * @param context 命令上下文。
   * @param modelId 模型 id。
   * @param contentDigest revision 摘要。
   * @returns manifest。
   */
  public async getManifest(
    context: CommandContext,
    modelId: string,
    contentDigest: string,
  ): Promise<ModelRevisionManifest> {
    return runCommand(this.deps, context, writeProfile(), async (tx) => {
      const model = await selectModel(tx, modelId);
      if (model === null) {
        throw modelNotFound();
      }
      const visible = model.scope === 'system' || model.family_id === context.actor.familyId;
      if (!visible) {
        throw modelNotFound();
      }
      const revision = await selectRevision(tx, modelId, contentDigest);
      if (revision === null) {
        throw revisionNotFound();
      }
      const manageable = canManage(context.actor, model);
      const isCurrent = model.current_revision_digest === contentDigest;
      if (!isCurrent && !manageable) {
        throw modelNotFound();
      }
      return manifestOf(revision, isCurrent, manageable);
    });
  }

  /**
   * 在已锁事务内校验候选并登记 revision + 资产引用。
   *
   * @param tx 事务执行器。
   * @param modelId 模型 id。
   * @param candidate 候选内容。
   * @param now 登记时间。
   * @returns 登记的 revision 行。
   */
  private async registerCandidateInTransaction(
    tx: ModelLibrarySqlExecutor,
    modelId: string,
    candidate: ModelCandidateRegistration,
    now: Date,
  ): Promise<{ readonly row: ModelRevisionRow; readonly created: boolean }> {
    assertAssetInventory(candidate.irAssetDigest, candidate.assets);
    const expectedDigest = computeRevisionContentDigest({
      runtimeProfile: candidate.runtimeProfile,
      sourceDigest: candidate.sourceDigest,
      irAssetDigest: candidate.irAssetDigest,
      assets: candidate.assets,
      versionVector: candidate.versionVector,
    });
    if (expectedDigest !== candidate.contentDigest) {
      throw assetInvalid('候选内容摘要与规范化内容不一致（登记环境必须使用同一规范化口径）');
    }
    const state = await requireLibraryState(tx);
    if (!hasHeroPreview(candidate.assets)) {
      throw assetInvalid('候选 revision 缺少 preview_hero 预览资产');
    }
    const model = await selectModel(tx, modelId);
    if (model === null) {
      throw modelNotFound();
    }
    const familyId = model.family_id;
    const sha256Hexes: string[] = [];
    for (const asset of candidate.assets) {
      const sha256Hex = asset.digest.slice('sha256:'.length);
      const stat = await this.deps.assets.stat(tx, sha256Hex, familyId);
      if (stat === null) {
        throw assetInvalid(`资产 ${asset.digest} 在媒体存储中不存在`);
      }
      if (stat.sizeBytes !== asset.sizeBytes || stat.mime !== asset.mime) {
        throw assetInvalid(`资产 ${asset.digest} 的大小或媒体类型与媒体元数据不一致`);
      }
      sha256Hexes.push(sha256Hex);
    }
    if (candidate.runtimeProfile !== state.active_runtime_profile) {
      // 准备期允许登记目标 profile 的 revision（不能发布/进目录），因此不拒绝。
    }
    const inserted = await insertRevision(tx, {
      modelId,
      contentDigest: candidate.contentDigest,
      runtimeProfile: candidate.runtimeProfile,
      sourceDigest: candidate.sourceDigest,
      sourceRef: candidate.sourceRef,
      irAssetDigest: candidate.irAssetDigest,
      assets: candidate.assets,
      versionVector: candidate.versionVector,
      measurements: candidate.measurements,
      evaluation: candidate.evaluation,
      registeredByRunId: candidate.runId,
      now,
    });
    if (inserted.created) {
      await this.deps.assets.attachRevision(tx, {
        modelId,
        contentDigest: candidate.contentDigest,
        sha256Hexes,
      });
    }
    return inserted;
  }
}

