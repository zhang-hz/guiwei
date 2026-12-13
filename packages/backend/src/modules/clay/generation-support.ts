/**
 * Clay 生成任务共享执行件（模型库生成路径）：阶段上报、失败收敛、评价证据与等待态。
 *
 * 职责：`generation-job.ts`（新建生成）与 `run-command-job.ts`（continue/check 恢复）共用的
 * 持久化动作：阶段检查点/工作区镜像、任务失败终态、评价证据摘要与等待态闸门。
 *
 * 边界：不决定阶段推进（Harness）；不写目录/发布表（旧目录/发布/发行链路已删除，候选 revision
 * 统一经模型库端口登记）；不实现编译/渲染/评价端口。
 * 依赖方向：`generation-deps.ts`/仓储/authoring 类型；禁止反向依赖 generation-job。
 *
 * 权威设计：`docs/architecture/implementation/model-harness.md` §2/§3/§6/§7；
 * `docs/architecture/implementation/model-library.md` §2.3。
 */

import type { SystemTx } from '../../db/uow.js';
import { JobExecutionError } from '../../jobs/errors.js';
import type { JobHandlerContext, JobHandlerResult } from '../../jobs/types.js';
import type { RunRow } from '../../runs/types.js';

import type {
  ClayAuthoringWaiting,
  ClayEvaluationConclusion,
  ClayEvaluationEvidence,
  ClayRunCheckpoint,
} from './authoring/index.js';
import { CLAY_GENERATION_STAGE_PROGRESS } from './generation-deps.js';
import type { ClayGenerationJobDeps, ClayGenerationReviewEvidenceInput } from './generation-deps.js';
import type { ClayWorkspaceStatus } from './run-commands.js';

/**
 * 阶段上报/检查点写入接口。
 * @internal
 */
export interface StageReporter {
  /** 上报阶段进度（不落检查点）。 */
  readonly report: (stage: string) => Promise<void>;
  /** 持久化 Harness 检查点并上报阶段（同事务镜像工作区）。 */
  readonly checkpoint: (checkpoint: ClayRunCheckpoint) => Promise<void>;
}

/** 按阶段推导工作区展示状态。 */
function workspaceStatusOfStage(stage: ClayRunCheckpoint['stage']): ClayWorkspaceStatus {
  if (stage === 'reviewing') return 'checking';
  return 'generating';
}

/**
 * 创建阶段上报器：检查点写入与工作区版本/身份镜像在同一事务内完成。
 *
 * @param deps 生成依赖（含可选工作区端口）。
 * @param context Worker 任务上下文。
 * @param run 生产 Run。
 * @param onCheckpoint 额外观察回调（测试/审计；可选）。
 * @returns 阶段上报器。
 * @internal
 */
export function createStageReporter(
  deps: ClayGenerationJobDeps,
  context: JobHandlerContext,
  run: RunRow,
  onCheckpoint?: (checkpoint: ClayRunCheckpoint) => void,
): StageReporter {
  return {
    async report(stage) {
      const meta = CLAY_GENERATION_STAGE_PROGRESS[stage];
      if (meta !== undefined) {
        await context.progress({ stage, progress: meta.progress, message: meta.message });
      }
    },
    async checkpoint(value) {
      const meta = CLAY_GENERATION_STAGE_PROGRESS[value.stage];
      if (meta !== undefined) {
        await context.progress({
          stage: value.stage,
          progress: meta.progress,
          message: meta.message,
        });
      }
      await context.withTransaction(async (tx) => {
        await deps.runs.saveCheckpoint(tx as SystemTx, run.id, {
          ...value,
          workspaceStatus: workspaceStatusOfStage(value.stage),
        });
        if (deps.workspace !== undefined) {
          await deps.workspace.mirror(
            tx as SystemTx,
            run.id,
            value,
            workspaceStatusOfStage(value.stage),
          );
        }
      });
      onCheckpoint?.(value);
    },
  };
}

/**
 * 失败收敛参数。
 * @internal
 */
export interface FailClayJobOptions {
  /** 稳定错误码。 */
  readonly code: string;
  /** 可读消息。 */
  readonly message: string;
  /** 是否可重试。 */
  readonly retryable: boolean;
  /** 失败阶段。 */
  readonly stage: string;
  /** 是否取消。 */
  readonly canceled?: boolean;
  /** 脱敏附加详情。 */
  readonly details?: Readonly<Record<string, unknown>>;
}

/**
 * 归一失败诊断详情：保留 Harness 预算证据，补充阶段与任务尝试次数。
 *
 * @param options 失败/取消摘要。
 * @param job 当前领取到的任务快照（attempts/maxAttempts）。
 * @returns 可写入 Run/Job 错误与 `run_steps` 的脱敏详情。
 * @internal
 */
function clayFailureDetails(
  options: FailClayJobOptions,
  job: JobHandlerContext['job'],
): Readonly<Record<string, unknown>> {
  const source = options.details ?? {};
  const max = source['max'];
  const used = source['used'];
  return {
    ...source,
    stage: options.stage,
    attempts: job.attempts,
    maxAttempts: job.maxAttempts,
    // 墙钟预算同时提供带单位的键，便于日志与前端直接展示 used/max 毫秒。
    ...(source['limit'] === 'maxDurationMs' && typeof max === 'number' && typeof used === 'number'
      ? { maxMs: max, usedMs: used }
      : {}),
  };
}

/**
 * 终态收敛：追加阶段步骤、清理工作区与检查点正文，再把 Run 置 failed/canceled，最后抛出任务错误。
 *
 * @remarks 先把步骤/清理写入，再迁移 Run 终态：`appendStep` 拒绝终态 Run 追加，若先置 failed
 * 会让失败证据（`run_steps`）与检查点清理全部丢失。错误详情写入 `runs.error`、`jobs.last_error`
 * （经 {@link JobExecutionError} 交给 Worker）与阶段步骤，不改变取消/失败的状态机语义。
 *
 * @param deps 生成依赖。
 * @param context Worker 任务上下文。
 * @param run 生产 Run。
 * @param options 失败/取消摘要。
 * @returns 不返回（抛 {@link JobExecutionError}）。
 * @internal
 */
export async function failClayJob(
  deps: ClayGenerationJobDeps,
  context: JobHandlerContext,
  run: RunRow,
  options: FailClayJobOptions,
): Promise<never> {
  const details = clayFailureDetails(options, context.job);
  try {
    await context.withTransaction(async (tx) => {
      await deps.runs.appendStep(tx as SystemTx, run.id, {
        type: 'stage',
        data: { stage: options.stage, code: options.code, details },
      });
      if (deps.runs.clearCheckpoint !== undefined) {
        await deps.runs.clearCheckpoint(tx as SystemTx, run.id);
      }
      if (deps.workspace !== undefined) {
        await deps.workspace.clear(tx as SystemTx, run.id);
      }
    });
  } catch {
    // 清理/步骤失败不改变终态语义；Run 仍会由下面的迁移收敛。
  }
  try {
    if (options.canceled === true && deps.runs.cancel !== undefined) {
      await deps.runs.cancel(run.id);
    } else {
      await deps.runs.fail(run.id, {
        code: options.code,
        message: options.message,
        retryable: options.retryable,
        details,
      });
    }
  } catch {
    // Run 已终态/并发收敛：保留原始失败语义，清理失败不改变终态。
  }
  throw new JobExecutionError({
    code: options.code,
    message: options.message,
    retryable: options.retryable,
    stage: options.stage,
    details,
  });
}

/**
 * 归一评价证据（authoring 结果 → 存储/审计结构）。
 *
 * @param evidence 评价证据。
 * @param conclusion 评价结论。
 * @returns 存储结构。
 * @internal
 */
export function reviewEvidence(
  evidence: ClayEvaluationEvidence,
  conclusion: ClayEvaluationConclusion,
): ClayGenerationReviewEvidenceInput {
  return {
    unavailable: false,
    decision: conclusion.decision,
    score: conclusion.score,
    issues: [...conclusion.issues],
    criticalDefects: [...conclusion.criticalDefects],
    notes: conclusion.notes,
    ...(evidence.callVersion === null ? {} : { callVersion: evidence.callVersion }),
    evidence: {
      rubricVersion: evidence.rubricVersion,
      promptVersion: evidence.promptVersion,
      outputSchemaVersion: evidence.outputSchemaVersion,
      callVersion: evidence.callVersion,
      targetSnapshotHash: evidence.targetSnapshotHash,
      sourceHash: evidence.sourceHash,
      irHash: evidence.irHash,
      imageIdentityHash: evidence.imageIdentity.imageIdentityHash,
      revision: evidence.revision,
      attempt: evidence.attempt,
      generatedAt: evidence.generatedAt,
    },
  };
}

/**
 * 评价阻断/检查未完成 → 工作区状态 + 人工闸门（释放 Worker）。
 *
 * @param deps 生成依赖。
 * @param context Worker 任务上下文。
 * @param run 生产 Run。
 * @param result authoring 等待结果。
 * @returns 任务结果（`waitingHuman=true`）。
 * @internal
 */
export async function handleAuthoringWaiting(
  deps: ClayGenerationJobDeps,
  context: JobHandlerContext,
  run: RunRow,
  result: ClayAuthoringWaiting,
): Promise<JobHandlerResult> {
  await context.withTransaction(async (tx) => {
    const systemTx = tx as SystemTx;
    if (deps.workspace !== undefined) {
      await deps.workspace.update(systemTx, run.id, {
        status: result.workspaceStatus,
        score: result.evaluation.status === 'ok' ? result.conclusion?.score ?? null : null,
        stopReason:
          result.workspaceStatus === 'needs_revision'
            ? '质量自检未通过，等待用户补充要求'
            : '评价不可用，等待重试检查',
      });
    }
    await deps.runs.requestHumanGate(systemTx, run.id, {
      reason: 'model_action',
      checkpoint: {
        ...result.checkpoint,
        workspaceStatus: result.workspaceStatus,
        evaluation: result.evaluation,
        attempt: result.attempt,
      },
      data: {
        workspaceStatus: result.workspaceStatus,
        sourceHash: result.sourceHash,
        irHash: result.irHash,
        imageIdentityHash: result.imageIdentity.imageIdentityHash,
        evaluation: result.evaluation,
        attempt: result.attempt,
        issues: [...result.issues],
      },
    });
  });
  await context.progress({
    stage: 'reviewing',
    progress: 75,
    message:
      result.workspaceStatus === 'needs_revision'
        ? '评价未通过，等待用户补充要求'
        : '评价不可用，检查未完成，可重试检查',
  });
  return {
    result: {
      waitingHuman: true,
      waitingReason: 'model_action',
      modelId: result.modelId,
      workspaceStatus: result.workspaceStatus,
      sourceHash: result.sourceHash,
      irHash: result.irHash,
      evaluation: result.evaluation,
      issues: [...result.issues],
      attempt: result.attempt,
      checkRetryable: result.workspaceStatus === 'check_incomplete',
    },
  };
}
