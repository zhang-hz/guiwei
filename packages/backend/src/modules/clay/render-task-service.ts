/**
 * 渲染任务服务：作者自检 / 最终五视图 / 预览任务的创建、等待、取消与结果读取。
 *
 * 职责：为 worker（作者工具等待、最终渲染、租约扫描）与 API（任务创建/状态）提供统一入口；
 * 把「任务种类 → 用途/视图/截止时间」的映射、IR 下发、幂等与兜底取消收敛在一处。
 *
 * 边界：不做 HTTP/鉴权/媒体落盘（提交校验在 `render-lease.ts`，路由负责上传）；
 * 不直接调用服务端 renderer（由调用方在任务不可用时走既有渲染端口）。
 *
 * 依赖方向：依赖 `render-lease.ts` 与共享协议；禁止反向依赖 API/worker。
 *
 * 关键不变量：
 * - 只下发 IR，不下发 Source；作者自检默认 30s、最终五视图默认 120s；
 * - 同一 Run+IR 的作者自检任务幂等复用；同一 revision 的最终五视图任务幂等复用；
 * - 服务端兜底前先取消客户端任务（`cancelForFallback`），避免客户端重复渲染/提交。
 */
import type { SqlExecutor } from '../../db/query.js';
import type {
  ClayRenderClaimTask,
  ClayRenderClientPurpose,
  ClayRenderClientView,
  ClayRenderTaskResult,
} from '@guiwei/shared/schemas/clay-render-client';
import {
  cancelRenderTaskForFallback,
  createRenderLeaseTask,
  readRenderTaskResult,
  waitRenderLeaseTask,
  type ClayRenderLeaseDeps,
} from './render-lease.js';

/** 任务种类（与迁移 0023 的 kind CHECK 一致）。 */
export type ClayRenderTaskKind = 'author-check' | 'final-five' | 'preview';

/** 创建任务输入。 */
export interface CreateRenderTaskInput {
  readonly familyId: string;
  readonly userId: string | null;
  readonly modelId: string;
  /** author-check 可为 null（候选 revision 尚未落库）。 */
  readonly revision?: number | null;
  readonly runId?: string | null;
  readonly kind: ClayRenderTaskKind;
  /** 作者自检 IR（author-check 必需；final-five 缺省读 revision）。 */
  readonly ir?: unknown;
  readonly views?: readonly ClayRenderClientView[];
  readonly deadlineMs?: number;
}

/** 任务服务依赖。 */
export interface RenderTaskServiceDeps {
  readonly lease: ClayRenderLeaseDeps;
}

/** 任务创建结果（task=null 表示无在线客户端/灰度关闭，调用方立即服务端渲染）。 */
export interface CreatedRenderTask {
  readonly taskId: string | null;
  readonly kind: ClayRenderTaskKind;
  readonly replayed: boolean;
}

/** 任务种类 → 客户端用途。 */
function purposeOf(kind: ClayRenderTaskKind): ClayRenderClientPurpose {
  return kind === 'final-five' ? 'model_render' : 'authoring_preview';
}

/** 渲染任务服务。 */
export class RenderTaskService {
  private readonly deps: RenderTaskServiceDeps;

  /**
   * @param deps 租约依赖（配置/仓储/媒体）。
   */
  public constructor(deps: RenderTaskServiceDeps) {
    this.deps = deps;
  }

  /**
   * 创建任务（无在线客户端/灰度关闭时 taskId=null，由调用方走服务端）。
   *
   * @param executor 事务执行器。
   * @param input 家庭/模型/revision/IR/种类/截止时间。
   * @returns 任务 id 与是否幂等复用。
   */
  public async create(executor: SqlExecutor, input: CreateRenderTaskInput): Promise<CreatedRenderTask> {
    const created = await createRenderLeaseTask(this.deps.lease, executor, {
      familyId: input.familyId,
      userId: input.userId,
      modelId: input.modelId,
      revision: input.revision ?? null,
      runId: input.runId ?? null,
      purpose: purposeOf(input.kind),
      kind: input.kind,
      ...(input.ir === undefined ? {} : { ir: input.ir }),
      ...(input.views === undefined ? {} : { views: input.views }),
      ...(input.deadlineMs === undefined ? {} : { deadlineMs: input.deadlineMs }),
    });
    return { taskId: created.task?.id ?? null, kind: input.kind, replayed: created.replayed };
  }

  /**
   * 等待任务终态（作者工具 30s / 最终五视图 120s；超时返回当前状态）。
   *
   * @param executor 事务执行器。
   * @param input 任务 id 与等待上限。
   * @returns 任务结果（可能仍为 queued/claimed/server_fallback）。
   */
  public wait(
    executor: SqlExecutor,
    input: { readonly taskId: string; readonly timeoutMs: number; readonly pollMs?: number },
  ): Promise<ClayRenderTaskResult> {
    return waitRenderLeaseTask(this.deps.lease, executor, input);
  }

  /** 读取任务结果（诊断/幂等）。 */
  public read(executor: SqlExecutor, taskId: string): Promise<ClayRenderTaskResult> {
    return readRenderTaskResult(executor, taskId);
  }

  /**
   * 服务端兜底前取消客户端在途任务（避免重复渲染/提交）。
   *
   * @param executor 事务执行器。
   * @param input 任务 id 与原因。
   * @returns 是否已进入兜底终态。
   */
  public cancelForFallback(
    executor: SqlExecutor,
    input: { readonly taskId: string; readonly reason: string },
  ): Promise<boolean> {
    return cancelRenderTaskForFallback(this.deps.lease, executor, input);
  }

  /**
   * 等待超时后取消并返回结果（一个调用完成「等待 → 取消 → 读终态」）。
   *
   * @param executor 事务执行器。
   * @param input 任务 id/等待上限/兜底原因。
   * @returns 终态结果；超时且无法取消时返回当前结果。
   */
  public async waitOrFallback(
    executor: SqlExecutor,
    input: { readonly taskId: string; readonly timeoutMs: number; readonly reason: string; readonly pollMs?: number },
  ): Promise<ClayRenderTaskResult> {
    const result = await this.wait(executor, {
      taskId: input.taskId,
      timeoutMs: input.timeoutMs,
      ...(input.pollMs === undefined ? {} : { pollMs: input.pollMs }),
    });
    if (result.state === 'queued' || result.state === 'claimed') {
      await this.cancelForFallback(executor, { taskId: input.taskId, reason: input.reason });
      return this.read(executor, input.taskId);
    }
    return result;
  }
}

/** 从任务结果收窄客户端产物（调用方需保证 state=validated）。 */
export function taskResultImages(result: ClayRenderTaskResult): readonly {
  readonly view: ClayRenderClientView;
  readonly fileId: string;
  readonly width: number;
  readonly height: number;
  readonly sha256: string;
}[] {
  return result.images ?? [];
}

/** 领取任务中 IR 的形状（供类型收窄；不做完整校验）。 */
export type ClayClaimedTask = ClayRenderClaimTask;
