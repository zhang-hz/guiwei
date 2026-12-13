/**
 * 模型库工作台命令/查询服务：target、batch、run 状态机与工作台列表。
 *
 * 职责：实现设计 §4.2 的工作台状态机与 §11 的工作台端点：创建 target/batch、启动/取消 run、
 * 继续/检查重试、取消 target/batch、工作台列表与行级读取；生成执行只经内容生产链端口入队，
 * 不执行生成内部。
 *
 * 边界：不写模型元数据/当前指针（`model-service.ts`）；不写物品绑定；不解释内容链阶段结构。
 * 依赖方向：`db/uow`、本地仓储/权限/端口/视图；禁止依赖路由或内容链内部。
 *
 * 关键不变量：
 * - 每个 target 至多一个 run；run 终态不可逆；重试是新建 target+run，不覆盖原记录；
 * - 同一模型至多一个未终结 target；启动 run 前校验 target 尚无 run；
 * - 批次状态由 target 汇总推进；取消批次不删除已登记 revision。
 *
 * 权威文档：`docs/architecture/implementation/model-library.md` §3.4–§3.7、§4.2、§11.3。
 */
import type {
  AddModelTargetToBatchRequest,
  ModelBatchDetailView,
  CreateModelBatchRequest,
  CreateModelTargetRequest,
  ModelBatchListResponse,
  ModelBatchView,
  ModelRunView,
  ModelTargetListResponse,
  ModelTargetStatus,
  ModelTargetView,
  StartModelRunResponse,
  WorkbenchModelListResponse,
  WorkbenchModelView,
} from '@guiwei/shared';

import {
  batchNotFound,
  forbidden,
  modelNotFound,
  runNotCancelable,
  runNotFound,
  targetConflict,
  targetNotFound,
} from './errors.js';
import { refreshTargetBatch, recomputeBatchStatus } from './batch-status.js';
import { normalizeModelTargetSpec } from './target-spec.js';
import { canManage, canWriteFamily } from './permissions.js';
import { selectModel, touchModel } from './repository.js';
import { selectCurrentRevisions, selectPendingReviewCounts } from './read-repository.js';
import { listBatches } from './batch-read-repository.js';
import type { ModelLibraryServiceDeps } from './service-support.js';
import {
  lockManageableModel,
  newModelId,
  nowOf,
  readProfile,
  requireGenerationPort,
  runCommand,
  writeProfile,
  type CommandContext,
} from './service-support.js';
import {
  insertBatch,
  insertRun,
  insertTarget,
  listTargets,
  lockBatch,
  lockRun,
  lockTarget,
  markRunCancelRequested,
  markRunFinished,
  selectActiveRuns,
  selectBatchTargets,
  selectTargetById,
  selectBatch,
  selectLatestTargets,
  selectRun,
  selectRunByTarget,
  selectTarget,
  setTargetBatch,
  updateBatchStatus,
  updateTargetStatus,
} from './workbench-repository.js';
import { selectWorkbenchModels } from './catalog-read-repository.js';
import { batchViewOf, runViewOf, targetViewOf, workbenchModelOf } from './views.js';
import { encodeCatalogCursor } from './cursors.js';
import type { ModelLibrarySqlExecutor, ModelTargetRow } from './types.js';

/** 工作台命令/查询服务。 */
export class ModelLibraryWorkbenchService {
  private readonly deps: ModelLibraryServiceDeps;

  /**
   * @param deps 事务、端口与时钟。
   */
  public constructor(deps: ModelLibraryServiceDeps) {
    this.deps = deps;
  }

  /**
   * 工作台模型列表（管理员 system + 本家庭；家庭写成员本家庭；viewer 403）。
   *
   * @param context 命令上下文。
   * @param query 查询参数。
   * @returns 工作台分页响应。
   * @throws {@link import('./errors.js').ModelLibraryError} 403。
   */
  public async listWorkbench(
    context: CommandContext,
    query: {
      readonly scope: 'system' | 'family' | null;
      readonly status: 'draft' | 'published' | null;
      readonly cursor: { readonly updatedAt: Date; readonly id: string } | null;
      readonly limit: number;
    },
  ): Promise<WorkbenchModelListResponse> {
    const writeAllowed = canWriteFamily(context.actor);
    if (!writeAllowed) {
      throw forbidden('只读成员不能进入模型库工作台');
    }
    const isAdmin = context.actor.role === 'owner' || context.actor.role === 'admin';
    return runCommand(this.deps, context, readProfile(), async (tx) => {
      const rows = await selectWorkbenchModels(tx, context.actor, {
        scope: query.scope,
        status: query.status,
        isAdmin,
        familyWrite: writeAllowed,
        cursor: query.cursor,
        fetchLimit: query.limit + 1,
      });
      const hasMore = rows.length > query.limit;
      const pageModels = hasMore ? rows.slice(0, query.limit) : rows;
      const modelIds = pageModels.map((model) => model.id);
      const currentRevisions = await selectCurrentRevisions(tx, pageModels);
      const pendingCounts = await selectPendingReviewCounts(tx, modelIds);
      const latestTargets = await selectLatestTargets(tx, modelIds);
      const activeRuns = await selectActiveRuns(tx, modelIds);
      const items: WorkbenchModelView[] = pageModels.map((model) =>
        workbenchModelOf({
          model,
          currentRevision: currentRevisions.get(model.id) ?? null,
          pendingReviewCount: pendingCounts.get(model.id) ?? 0,
          latestTarget: latestTargets.get(model.id) ?? null,
          activeRun: activeRuns.get(model.id) ?? null,
          manageable: canManage(context.actor, model),
        }),
      );
      const last = pageModels.at(-1);
      return {
        items,
        nextCursor:
          hasMore && last !== undefined
            ? encodeCatalogCursor({ updatedAt: last.updated_at, id: last.id })
            : null,
        hasMore,
      };
    });
  }

  /**
   * 读取模型 target 列表（仅管理者）。
   *
   * @param context 命令上下文。
   * @param modelId 模型 id。
   * @param query 查询参数。
   * @returns target 分页响应。
   */
  public async listModelTargets(
    context: CommandContext,
    modelId: string,
    query: {
      readonly status: ModelTargetStatus | null;
      readonly cursor: { readonly createdAt: Date; readonly id: string } | null;
      readonly limit: number;
    },
  ): Promise<ModelTargetListResponse> {
    return runCommand(this.deps, context, readProfile(), async (tx) => {
      await requireManageableModel(tx, context, modelId);
      const rows = await listTargets(tx, modelId, { status: query.status }, query.cursor, query.limit + 1);
      const hasMore = rows.length > query.limit;
      const page = hasMore ? rows.slice(0, query.limit) : rows;
      const last = page.at(-1);
      return {
        items: page.map(targetViewOf),
        nextCursor:
          hasMore && last !== undefined
            ? encodeCatalogCursor({ updatedAt: last.created_at, id: last.id })
            : null,
        hasMore,
      };
    });
  }

  /**
   * 读取 run 视图（管理者；合并内容链只读执行视图，端口不可用时不阻塞状态字段）。
   *
   * @param context 命令上下文。
   * @param runId run id。
   * @returns run 视图。
   */
  public async getRun(context: CommandContext, runId: string): Promise<ModelRunView> {
    const locked = await runCommand(this.deps, context, readProfile(), async (tx) => {
      const run = await selectRun(tx, runId);
      if (run === null) {
        throw runNotFound();
      }
      const target = await selectTargetForRun(tx, run.target_id);
      if (target === null) {
        throw runNotFound();
      }
      const model = await selectModel(tx, target.model_id);
      if (model === null) {
        throw modelNotFound();
      }
      if (!canManage(context.actor, model)) {
        if (model.scope === 'family' && context.actor.familyId !== model.family_id) {
          throw modelNotFound();
        }
        throw forbidden('当前角色不能查看该 run');
      }
      return { run, modelId: model.id };
    });
    // 执行视图在事务外读取（端口自带连接/事务），避免命令事务再借连接造成池等待。
    const execution: import('./types.js').ModelExecutionView | undefined =
      this.deps.generation === undefined
        ? undefined
        : await this.deps.generation.readExecution({ runId });
    return runViewOf(locked.run, locked.modelId, execution);
  }

  /**
   * 创建 target（`queued`；同一模型已有未终结 target 时 409）。
   *
   * @param context 命令上下文。
   * @param modelId 模型 id。
   * @param input 创建请求。
   * @returns target 视图。
   */
  public async createTarget(
    context: CommandContext,
    modelId: string,
    input: CreateModelTargetRequest,
  ): Promise<ModelTargetView> {
    const now = nowOf(this.deps);
    // 生产规格由内容生产链 schema 校验（早失败 422；模型库不解释内部字段）。
    normalizeModelTargetSpec(input.spec);
    return runCommand(this.deps, context, writeProfile(), async (tx) => {
      const model = await lockManageableModel(tx, context.actor, modelId);
      if (input.batchId !== undefined) {
        const batch = await lockBatch(tx, input.batchId);
        if (batch === null) {
          throw batchNotFound();
        }
      }
      const activeTargets = await countActiveWorkbench(tx, modelId);
      if (activeTargets > 0) {
        throw targetConflict('同一模型已有未终结 target，需等待其终结后再创建');
      }
      const target = await insertTarget(tx, {
        id: newModelId(now),
        modelId: model.id,
        batchId: input.batchId ?? null,
        itemId: input.itemId ?? null,
        spec: input.spec,
        createdBy: context.actor.userId,
        now,
      });
      if (input.batchId !== undefined) {
        await recomputeBatchStatus(tx, input.batchId, now);
      }
      await touchModel(tx, modelId, now);
      return targetViewOf(target);
    });
  }

  /**
   * 启动 run（插入 `queued` run → target `running` → 内容链端口入队；同事务）。
   *
   * @param context 命令上下文。
   * @param modelId 模型 id。
   * @param targetId target id。
   * @returns 新建 run id。
   * @throws {@link import('./errors.js').ModelLibraryError} 404/409/503。
   */
  public async startRun(
    context: CommandContext,
    modelId: string,
    targetId: string,
  ): Promise<StartModelRunResponse> {
    const now = nowOf(this.deps);
    const generation = requireGenerationPort(this.deps);
    return runCommand(this.deps, context, writeProfile(), async (tx) => {
      const model = await lockManageableModel(tx, context.actor, modelId);
      const target = await lockTarget(tx, targetId);
      if (target === null || target.model_id !== model.id) {
        throw targetNotFound();
      }
      if (target.status !== 'queued') {
        throw targetConflict('仅 queued target 可以启动 run');
      }
      const existing = await selectRunByTarget(tx, targetId);
      if (existing !== null) {
        throw targetConflict('target 已有 run；重试需新建 target 与 run');
      }
      const run = await insertRun(tx, {
        id: newModelId(now),
        targetId,
        createdBy: context.actor.userId,
        now,
      });
      await updateTargetStatus(tx, targetId, 'running', now);
      if (target.batch_id !== null) {
        await recomputeBatchStatus(tx, target.batch_id, now);
      }
      await touchModel(tx, modelId, now);
      await generation.enqueueRun(tx, {
        runId: run.id,
        targetId,
        modelId,
        familyId: model.family_id,
        spec: target.spec,
        itemId: target.item_id,
        // 成员 AI 可用性以服务端会话快照为准（不读请求体）。
        actor: { userId: context.actor.userId, memberId: context.actor.memberId },
      });
      return { runId: run.id };
    });
  }

  /**
   * 取消 queued target（已启动返回 409；重复取消 no-op）。
   *
   * @param context 命令上下文。
   * @param modelId 模型 id。
   * @param targetId target id。
   * @returns 取消后的 target 视图。
   */
  public async cancelTarget(
    context: CommandContext,
    modelId: string,
    targetId: string,
  ): Promise<ModelTargetView> {
    const now = nowOf(this.deps);
    return runCommand(this.deps, context, writeProfile(), async (tx) => {
      const model = await lockManageableModel(tx, context.actor, modelId);
      const target = await lockTarget(tx, targetId);
      if (target === null || target.model_id !== model.id) {
        throw targetNotFound();
      }
      if (target.status === 'cancelled') {
        return targetViewOf(target);
      }
      if (target.status !== 'queued') {
        throw targetConflict('仅 queued target 可以直接取消；已启动 target 请取消其 run');
      }
      const updated = await updateTargetStatus(tx, targetId, 'cancelled', now);
      if (updated === null) {
        throw targetNotFound();
      }
      if (target.batch_id !== null) {
        await recomputeBatchStatus(tx, target.batch_id, now);
      }
      await touchModel(tx, modelId, now);
      return targetViewOf(updated);
    });
  }

  /**
   * 取消 run：queued 直接取消；running 登记取消请求并调内容链端口；终态 409。
   *
   * @param context 命令上下文。
   * @param runId run id。
   * @param modelIdHint 模型 id（可选；缺省时由 run 反查，供 `POST /models/runs/:runId/cancel` 复用）。
   * @returns 取消后的 run 视图。
   */
  public async cancelRun(
    context: CommandContext,
    runId: string,
    modelIdHint?: string,
  ): Promise<ModelRunView> {
    const now = nowOf(this.deps);
    return runCommand(this.deps, context, writeProfile(), async (tx) => {
      const modelId = modelIdHint ?? (await modelIdOfRun(tx, runId));
      const model = await lockManageableModel(tx, context.actor, modelId);
      const run = await lockRun(tx, runId);
      if (run === null) {
        throw runNotFound();
      }
      const target = await selectTargetForRun(tx, run.target_id);
      if (target === null || target.model_id !== model.id) {
        throw runNotFound();
      }
      if (run.status === 'succeeded' || run.status === 'failed') {
        throw runNotCancelable();
      }
      if (run.status === 'cancelled') {
        return runViewOf(run, model.id, undefined);
      }
      if (run.status === 'queued') {
        const finished = await markRunFinished(tx, {
          runId,
          status: 'cancelled',
          errorCode: null,
          errorSummary: null,
          now,
        });
        await updateTargetStatus(tx, target.id, 'cancelled', now);
        await refreshTargetBatch(tx, target.batch_id, now);
        await touchModel(tx, modelId, now);
        // 执行侧任务/生产 Run 与模型库 Run 同事务取消，避免取消后任务继续生成。
        if (this.deps.generation !== undefined) {
          await this.deps.generation.cancelExecution(tx, { runId });
        }
        return runViewOf(finished ?? run, model.id, undefined);
      }
      const generation = requireGenerationPort(this.deps);
      const requested = await markRunCancelRequested(tx, runId, now);
      await generation.cancelExecution(tx, { runId });
      return runViewOf(requested ?? run, model.id, undefined);
    });
  }

  /**
   * 继续执行中的 run（仅内容链端口报告等待补充要求时可用）。
   *
   * @param context 命令上下文。
   * @param runId run id。
   * @param feedback 用户补充反馈。
   */
  public async continueRun(
    context: CommandContext,
    runId: string,
    feedback: string,
  ): Promise<void> {
    const generation = requireGenerationPort(this.deps);
    // 执行视图在事务外读取；事务内由端口复核执行状态（等待原因过期返回 409）。
    const execution = await generation.readExecution({ runId });
    if (execution.waitingReason === undefined) {
      // 模型库 Run 不存在/无执行引用时由命令事务给出 404/409，这里不提前判定可见性。
    } else if (execution.waitingReason !== 'needs_revision') {
      throw targetConflict('内容链等待原因不是补充要求，不能继续');
    }
    await runCommand(this.deps, context, writeProfile(), async (tx) => {
      const modelId = await modelIdOfRun(tx, runId);
      const model = await lockManageableModel(tx, context.actor, modelId);
      const run = await lockRun(tx, runId);
      if (run === null || run.status !== 'running') {
        throw targetConflict('仅执行中的 run 可以继续');
      }
      const target = await selectTargetForRun(tx, run.target_id);
      if (target === null || target.model_id !== model.id) {
        throw runNotFound();
      }
      await generation.continueRun(tx, { runId, feedback });
    });
  }

  /**
   * 重试 run 内缺失的检查（仅内容链端口报告检查未完成时可用）。
   *
   * @param context 命令上下文。
   * @param runId run id。
   */
  public async retryCheck(
    context: CommandContext,
    runId: string,
  ): Promise<void> {
    const generation = requireGenerationPort(this.deps);
    // 执行视图在事务外读取；事务内由端口复核工作区状态（过期返回 409）。
    const execution = await generation.readExecution({ runId });
    if (execution.waitingReason !== undefined && execution.waitingReason !== 'check_incomplete') {
      throw targetConflict('内容链等待原因不是检查未完成，无需重试检查');
    }
    await runCommand(this.deps, context, writeProfile(), async (tx) => {
      const modelId = await modelIdOfRun(tx, runId);
      const model = await lockManageableModel(tx, context.actor, modelId);
      const run = await lockRun(tx, runId);
      if (run === null || run.status !== 'running') {
        throw targetConflict('仅执行中的 run 可以重试检查');
      }
      const target = await selectTargetForRun(tx, run.target_id);
      if (target === null || target.model_id !== model.id) {
        throw runNotFound();
      }
      await generation.retryCheck(tx, { runId });
    });
  }

  /**
   * 创建批次（`open`；管理员或家庭写成员）。
   *
   * @param context 命令上下文。
   * @param input 创建请求。
   * @returns 批次视图。
   */
  public async createBatch(
    context: CommandContext,
    input: CreateModelBatchRequest,
  ): Promise<ModelBatchView> {
    if (!canWriteFamily(context.actor)) {
      throw forbidden('当前角色不能创建批次');
    }
    const now = nowOf(this.deps);
    const batch = await runCommand(this.deps, context, writeProfile(), async (tx) =>
      insertBatch(tx, {
        id: newModelId(now),
        name: input.name,
        createdBy: context.actor.userId,
        now,
      }),
    );
    return batchViewOf(batch);
  }

  /**
   * 把 target 加入批次（重复加入 no-op）。
   *
   * @param context 命令上下文。
   * @param batchId 批次 id。
   * @param input 模型与 target。
   * @returns 更新后的批次视图。
   */
  public async addTargetToBatch(
    context: CommandContext,
    batchId: string,
    input: AddModelTargetToBatchRequest,
  ): Promise<ModelBatchView> {
    const now = nowOf(this.deps);
    return runCommand(this.deps, context, writeProfile(), async (tx) => {
      const batch = await lockBatch(tx, batchId);
      if (batch === null) {
        throw batchNotFound();
      }
      if (batch.status === 'done' || batch.status === 'failed' || batch.status === 'cancelled') {
        throw targetConflict('终态批次不能再加入 target');
      }
      const model = await lockManageableModel(tx, context.actor, input.modelId);
      const target = await selectTarget(tx, model.id, input.targetId);
      if (target === null) {
        throw targetNotFound();
      }
      await setTargetBatch(tx, input.targetId, batchId);
      const updated = await recomputeBatchStatus(tx, batchId, now);
      return batchViewOf(updated ?? batch);
    });
  }

  /**
   * 取消批次：queued target 置 cancelled、running target 请求取消、批次置 cancelled。
   *
   * @param context 命令上下文。
   * @param batchId 批次 id。
   * @returns 取消后的批次视图。
   */
  public async cancelBatch(context: CommandContext, batchId: string): Promise<ModelBatchView> {
    const now = nowOf(this.deps);
    return runCommand(this.deps, context, writeProfile(), async (tx) => {
      const batch = await lockBatch(tx, batchId);
      if (batch === null) {
        throw batchNotFound();
      }
      if (batch.status === 'cancelled') {
        return batchViewOf(batch);
      }
      const targets = await selectBatchTargets(tx, batchId);
      for (const target of targets) {
        const model = await selectModel(tx, target.model_id);
        if (model === null || !canManage(context.actor, model)) {
          if (model !== null && model.scope === 'family' && context.actor.familyId !== model.family_id) {
            throw batchNotFound();
          }
          throw forbidden('批次包含当前角色不能管理的模型');
        }
      }
      const generation = this.deps.generation;
      const touchedModels = new Set<string>();
      for (const target of targets) {
        touchedModels.add(target.model_id);
        if (target.status === 'queued') {
          await updateTargetStatus(tx, target.id, 'cancelled', now);
        } else if (target.status === 'running') {
          const run = await selectRunByTarget(tx, target.id);
          if (run !== null && (run.status === 'queued' || run.status === 'running')) {
            if (run.status === 'queued') {
              await markRunFinished(tx, {
                runId: run.id,
                status: 'cancelled',
                errorCode: null,
                errorSummary: null,
                now,
              });
              await updateTargetStatus(tx, target.id, 'cancelled', now);
              if (generation !== undefined) {
                await generation.cancelExecution(tx, { runId: run.id });
              }
            } else {
              await markRunCancelRequested(tx, run.id, now);
              if (generation !== undefined) {
                await generation.cancelExecution(tx, { runId: run.id });
              }
            }
          }
        }
      }
      await updateBatchStatus(tx, batchId, 'cancelled', now);
      for (const modelId of touchedModels) {
        await touchModel(tx, modelId, now);
      }
      return batchViewOf({ ...batch, status: 'cancelled', updated_at: now });
    });
  }

  /**
   * 批次列表（仅返回执行者可管理模型相关的批次）。
   *
   * @param context 命令上下文。
   * @param query 查询参数。
   * @returns 批次分页响应。
   */
  public async listBatches(
    context: CommandContext,
    query: {
      readonly modelId: string | null;
      readonly cursor: { readonly updatedAt: Date; readonly id: string } | null;
      readonly limit: number;
    },
  ): Promise<ModelBatchListResponse> {
    if (!canWriteFamily(context.actor)) {
      throw forbidden('只读成员不能查看批次');
    }
    const isAdmin = context.actor.role === 'owner' || context.actor.role === 'admin';
    return runCommand(this.deps, context, readProfile(), async (tx) => {
      const rows = await listBatches(
        tx,
        {
          modelId: query.modelId,
          isAdmin,
          familyId: context.actor.familyId,
          familyWrite: canWriteFamily(context.actor),
        },
        query.cursor,
        query.limit + 1,
      );
      const hasMore = rows.length > query.limit;
      const page = hasMore ? rows.slice(0, query.limit) : rows;
      const last = page.at(-1);
      return {
        items: page.map(batchViewOf),
        nextCursor:
          hasMore && last !== undefined
            ? encodeCatalogCursor({ updatedAt: last.updated_at, id: last.id })
            : null,
        hasMore,
      };
    });
  }

  /**
   * 批次详情（含批次内全部模型的可管理校验）。
   *
   * @param context 命令上下文。
   * @param batchId 批次 id。
   * @returns 批次视图。
   */
  public async getBatch(context: CommandContext, batchId: string): Promise<ModelBatchDetailView> {
    return runCommand(this.deps, context, readProfile(), async (tx) => {
      const batch = await selectBatch(tx, batchId);
      if (batch === null) {
        throw batchNotFound();
      }
      const targets = await selectBatchTargets(tx, batchId);
      for (const target of targets) {
        const model = await selectModel(tx, target.model_id);
        if (model === null) {
          continue;
        }
        if (!canManage(context.actor, model)) {
          if (model.scope === 'family' && context.actor.familyId !== model.family_id) {
            throw batchNotFound();
          }
          throw forbidden('批次包含当前角色不能管理的模型');
        }
      }
      return { ...batchViewOf(batch), targets: targets.map(targetViewOf) };
    });
  }

}


/**
 * 读取并校验可管理模型（工作台读取路径）。
 *
 * @param executor 事务执行器。
 * @param context 命令上下文。
 * @param modelId 模型 id。
 * @returns 模型行。
 */
async function requireManageableModel(
  executor: ModelLibrarySqlExecutor,
  context: CommandContext,
  modelId: string,
): Promise<import('./types.js').ModelRow> {
  const model = await selectModel(executor, modelId);
  if (model === null) {
    throw modelNotFound();
  }
  if (!canManage(context.actor, model)) {
    if (model.scope === 'family' && context.actor.familyId !== model.family_id) {
      throw modelNotFound();
    }
    throw forbidden('当前角色不能查看该模型工作台');
  }
  return model;
}

/**
 * 读取 run 所属 target（不校验归属，调用方校验模型）。
 *
 * @param executor 事务执行器。
 * @param targetId target id。
 * @returns target 行或 null。
 */
async function selectTargetForRun(
  executor: ModelLibrarySqlExecutor,
  targetId: string,
): Promise<ModelTargetRow | null> {
  return selectTargetById(executor, targetId);
}

/**
 * 统计模型未终结 target 数。
 *
 * @param executor 事务执行器。
 * @param modelId 模型 id。
 * @returns 未终结 target 数。
 */
async function countActiveWorkbench(
  executor: ModelLibrarySqlExecutor,
  modelId: string,
): Promise<number> {
  const { countActiveTargets } = await import('./workbench-repository.js');
  return countActiveTargets(executor, modelId);
}

/**
 * 由 run 反查所属模型 id（run 端点不带 modelId；权限在锁模型后复核）。
 *
 * @param executor 事务执行器。
 * @param runId run id。
 * @returns 模型 id。
 * @throws {@link import('./errors.js').ModelLibraryError} run/target 不存在时 404。
 */
async function modelIdOfRun(
  executor: ModelLibrarySqlExecutor,
  runId: string,
): Promise<string> {
  const run = await selectRun(executor, runId);
  if (run === null) {
    throw runNotFound();
  }
  const target = await selectTargetForRun(executor, run.target_id);
  if (target === null) {
    throw runNotFound();
  }
  return target.model_id;
}


