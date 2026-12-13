/**
 * Clay 生成任务执行：Worker 侧 `clay.generate` 编排（新生成仅经模型库端口）。
 *
 * 职责：读取 `runs.input` 冻结请求与模型库 Run 绑定 → 装配 `authoring/` 端口（编译/渲染/草稿/
 * 评价/模型）→ 执行六阶段 `authorClayModel`（新建或同一 Run 恢复）→ 阶段检查点与工作区镜像
 * 同事务 → 等待态/失败态经模型库回调收敛 → 成功经 `generation-model-library.ts` 统一登记候选
 * revision 并回调模型库。旧目录/发布/发行与源码管理模式已退役（无 `modelLibrary` 绑定的任务拒绝执行）。
 *
 * 边界：不写物品绑定、不写目录/发布表；不直连 Provider/HTTP（端口注入，见 `generation-deps.ts`）；
 * 未接线端口显式失败而非静默跳过。
 *
 * 依赖方向：`generation-job.ts` → `generation-support.ts`/`generation-model-library.ts`/
 * `generation-deps.ts`/authoring；continue/check 恢复复用本文件的 `executeClayAuthoringJob`。
 *
 * 权威设计：`docs/architecture/implementation/model-harness.md` §2–§7/§10；
 * `docs/architecture/implementation/model-library.md` §2.3/§4.2。
 */
import { JobExecutionError } from '../../jobs/errors.js';
import type { JobHandlerContext, JobHandlerResult } from '../../jobs/types.js';
import type { RunRow } from '../../runs/types.js';

import {
  authorClayModel,
  ClayAuthoringError,
  createMemoryWorkspace,
  type ClayAuthoringInput,
  type ClayAuthoringPorts,
  type ClayAuthoringSuccess,
  type ClayEvaluationPort,
  type ClayRunCheckpoint,
  type ClayTargetSnapshot,
  type ClayWorkspaceSnapshot,
} from './authoring/index.js';
import {
  adaptClayCompilePort,
  readClayGenerationJobPayload,
  readFrozenGenerationRequest,
  unavailableClayEvaluationPort,
  type ClayGenerationJobDeps,
} from './generation-deps.js';
import {
  createModelLibraryDraftPort,
  failModelLibraryJob,
  finalizeModelLibrarySuccess,
  handleModelLibraryWaiting,
  readModelLibraryRunBinding,
  type ModelLibraryRunBinding,
} from './generation-model-library.js';
import { createStageReporter } from './generation-support.js';
import { createClayTargetSnapshot, type ClayGenerationFrozenRequest } from './generation-request.js';

/**
 * 执行 `clay.generate` 任务（Worker handler 调用）。
 *
 * @param deps 端口与 Run 服务（必须注入模型库生成端口）。
 * @param context Worker 任务上下文（job/signal/progress/事务）。
 * @returns job 结果（等待预览确认时 `waitingHuman=true`）或抛 `JobExecutionError`。
 * @throws {@link JobExecutionError} 缺少模型库绑定/端口、载荷或 Run 状态非法时抛出。
 */
export async function executeClayGenerateJob(
  deps: ClayGenerationJobDeps,
  context: JobHandlerContext,
): Promise<JobHandlerResult> {
  const payload = readClayGenerationJobPayload(context.job.payload);
  const run = await requireProductionRun(deps, context.job.id);
  const frozen = readFrozenGenerationRequest(run.input);
  if (run.scope !== frozen.scope || run.family_id !== frozen.familyId) {
    throw new JobExecutionError({
      code: 'CLAY_PAYLOAD_INVALID',
      message: 'Run 作用域/家庭与冻结请求不一致',
      retryable: false,
    });
  }
  if (payload.mode !== frozen.mode) {
    throw new JobExecutionError({
      code: 'CLAY_PAYLOAD_INVALID',
      message: 'payload 与 Run 冻结请求模式不一致',
      retryable: false,
    });
  }
  if (
    payload.baseRevision !== frozen.baseRevision ||
    (payload.entryId !== null && payload.entryId !== frozen.entryId)
  ) {
    throw new JobExecutionError({
      code: 'CLAY_PAYLOAD_INVALID',
      message: 'payload 与 Run 冻结请求不一致',
      retryable: false,
    });
  }

  // 新生成只走模型库：没有 `runs.input.modelLibrary` 绑定的任务是已退役旧链路的残留，拒绝执行。
  const binding = readModelLibraryRunBinding(run.input);
  if (binding === null) {
    throw new JobExecutionError({
      code: 'CLAY_LEGACY_GENERATION_RETIRED',
      message: '旧生成链路已退役：任务缺少模型库 Run 绑定，请从模型工作台重新发起',
      retryable: false,
    });
  }
  if (deps.modelLibrary === undefined) {
    throw new JobExecutionError({
      code: 'CLAY_MODEL_LIBRARY_PORT_MISSING',
      message: '模型库生成端口未装配，拒绝执行模型库 Run',
      retryable: true,
    });
  }

  // 幂等恢复：重试/重复消费时 Run 已在闸门或已完成 → 不再执行生成。
  if (run.status === 'waiting_human') {
    return replayWaiting(run, frozen);
  }
  if (run.status === 'done') {
    return { result: { waitingHuman: false, modelId: frozen.modelId, replayed: true } };
  }
  if (run.status === 'canceled') {
    throw new JobExecutionError({ code: 'MODEL_CANCELED', message: 'Run 已取消', retryable: false });
  }
  if (run.status === 'failed') {
    // R8/G-12 守卫：通用 job 重试/中断后重排不得复活终态 Run 的副作用（写 revision/资产/证据）。
    throw new JobExecutionError({
      code: 'MODEL_RUN_TERMINAL',
      message: 'Run 已是失败终态，拒绝重新执行（重试请新建生成任务）',
      retryable: false,
    });
  }
  if (run.status === 'queued') {
    await deps.runs.markRunning(run.id);
  }
  await deps.modelLibrary.callbacks.markRunRunning(binding.modelRunId, `${context.job.id}:running`);

  return executeClayAuthoringJob(deps, context, run, frozen, undefined, binding);
}

/**
 * 恢复参数（continue/check 命令由 `run-command-job.ts` 构造）。
 * @internal
 */
export interface ClayAuthoringResume {
  /** 命令类型。 */
  readonly command: 'continue' | 'check';
  /** 已持久化检查点（含工作区快照）。 */
  readonly checkpoint: ClayRunCheckpoint;
  /** 工作区快照（来自检查点）。 */
  readonly snapshot: ClayWorkspaceSnapshot;
  /** 目标快照（继续修订时已追加用户要求）。 */
  readonly target: ClayTargetSnapshot;
  /** 继续修订的补充要求（只进入用户数据区，不进入系统提示）。 */
  readonly feedback: string | null;
  /** 修订基线（继续已写入候选 revision 的 Run 时取该候选 revision）。 */
  readonly baseRevision?: number;
}

/**
 * 执行 AI 六阶段（新建生成或同一 Run 的 continue/check 恢复），成功/等待/失败统一经模型库端口收尾。
 *
 * @param deps 生成依赖（必须注入模型库端口）。
 * @param context Worker 任务上下文。
 * @param run 生产 Run（状态 running）。
 * @param frozen 冻结请求。
 * @param resume 恢复参数；缺省表示从空 Source 新建。
 * @param modelLibraryBinding 模型库 Run 绑定（新生成路径必填）。
 * @returns job 结果。
 * @throws {@link JobExecutionError} 端口缺失/失败/取消时抛出。
 * @internal
 */
export async function executeClayAuthoringJob(
  deps: ClayGenerationJobDeps,
  context: JobHandlerContext,
  run: RunRow,
  frozen: ClayGenerationFrozenRequest,
  resume?: ClayAuthoringResume,
  modelLibraryBinding?: ModelLibraryRunBinding,
): Promise<JobHandlerResult> {
  if (modelLibraryBinding === undefined) {
    throw new JobExecutionError({
      code: 'CLAY_LEGACY_GENERATION_RETIRED',
      message: '旧生成链路已退役：缺少模型库 Run 绑定',
      retryable: false,
    });
  }
  const binding = modelLibraryBinding;
  const execContext = {
    runId: run.id,
    familyId: run.family_id,
    signal: context.signal,
    modelId: frozen.modelId,
    revisionHint:
      resume !== undefined
        ? (frozen.baseRevision ?? 0) + 1
        : frozen.mode === 'create'
          ? 1
          : (frozen.baseRevision ?? 0) + 1,
  };
  const modelPort = deps.model ?? deps.modelFactory?.(execContext);
  const rendererPort = deps.renderer ?? deps.rendererFactory?.(execContext);
  if (modelPort === undefined) {
    return failModelLibraryJob(deps, context, run, binding, {
      code: 'MODEL_GENERATION_FAILED',
      message: '模型候选端口未接线（等待 Harness Provider 适配注入）',
      retryable: true,
      stage: 'authoring',
    });
  }
  if (rendererPort === undefined) {
    return failModelLibraryJob(deps, context, run, binding, {
      code: 'MODEL_GENERATION_FAILED',
      message: '渲染端口未接线（等待 render-job/媒体落盘端口注入）',
      retryable: true,
      stage: 'rendering',
    });
  }
  const evaluationPort: ClayEvaluationPort =
    deps.evaluation ??
    deps.evaluationFactory?.({ runId: run.id, familyId: run.family_id, signal: context.signal }) ??
    unavailableClayEvaluationPort();
  const ports: ClayAuthoringPorts = {
    compiler: adaptClayCompilePort(deps.compiler),
    renderer: rendererPort,
    // 模型库 Run：内容链中间草稿不落旧模型表，成功收尾统一登记候选 revision。
    drafts: createModelLibraryDraftPort(binding),
    evaluator: evaluationPort,
  };
  const target = resume?.target ?? createClayTargetSnapshot(frozen);
  const authoringInput: ClayAuthoringInput = {
    // authoring 的 entryId 在本路径是「模型令牌」：草稿端口按 modelId 解析。
    entryId: frozen.modelId as string,
    request: frozen.request,
    target,
    color: frozen.color,
    dimsCm: frozen.dimsCm,
    seed: frozen.seed,
    mode: frozen.mode === 'create' ? 'create' : 'revise',
    ...(frozen.modelId === null ? {} : { modelId: frozen.modelId }),
    ...(resume?.baseRevision !== undefined
      ? { baseRevision: resume.baseRevision }
      : frozen.baseRevision === null
        ? {}
        : { baseRevision: frozen.baseRevision }),
    ...(resume?.feedback === null || resume?.feedback === undefined ? {} : { feedback: resume.feedback }),
    summary: resume === undefined && frozen.mode === 'create' ? `AI 生成：${frozen.name}` : `AI 修订：${frozen.name}`,
    inputHash: frozen.inputHash,
  };
  const stageReporter = createStageReporter(deps, context, run);
  const workspace = resume === undefined ? createMemoryWorkspace() : createMemoryWorkspace(resume.snapshot);

  await stageReporter.report('authoring');
  const result = await authorClayModel(ports, authoringInput, {
    model: modelPort,
    evaluator: evaluationPort,
    workspace,
    checkpoint: resume?.checkpoint,
    signal: context.signal,
    runId: run.id,
    logger: context.logger,
    onCheckpoint: (checkpoint) => stageReporter.checkpoint(checkpoint),
  });

  if (result.status === 'needs_revision' || result.status === 'check_incomplete') {
    return handleModelLibraryWaiting(deps, context, run, result);
  }

  if (result.status === 'failed' || result.status === 'canceled') {
    return failModelLibraryJob(deps, context, run, binding, {
      code: result.code,
      message: result.message,
      retryable: result.retryable,
      stage: result.stage === 'done' || result.stage === 'failed' ? 'reviewing' : result.stage,
      canceled: result.status === 'canceled',
      details: {
        toolCalls: result.toolUsage.total,
        modelCalls: result.modelCalls,
        repairRounds: result.repairRounds,
        ...result.details,
      },
    });
  }

  const success = result as ClayAuthoringSuccess;
  return finalizeModelLibrarySuccess(deps, context, run, binding, success, frozen);
}

/** 读取并校验生产 Run（`clay.generate` 必须由模型库端口创建）。 */
async function requireProductionRun(
  deps: ClayGenerationJobDeps,
  jobId: string,
): Promise<RunRow> {
  const run =
    deps.runs.getByJobId === undefined ? null : await deps.runs.getByJobId(jobId);
  if (run === null || run.kind !== 'production') {
    throw new JobExecutionError({
      code: 'CLAY_RUN_MISSING',
      message: 'clay.generate 缺少生产 Run',
      retryable: false,
    });
  }
  return run;
}

/** 等待态幂等重放（只返回状态与身份，不重新执行）。 */
function replayWaiting(run: RunRow, frozen: ClayGenerationFrozenRequest): JobHandlerResult {
  const checkpoint = (run.checkpoint ?? {}) as {
    readonly workspaceStatus?: unknown;
    readonly sourceHash?: unknown;
    readonly irHash?: unknown;
  };
  return {
    result: {
      waitingHuman: true,
      waitingReason: run.waiting_reason,
      modelId: frozen.modelId,
      ...(typeof checkpoint.workspaceStatus === 'string' ? { workspaceStatus: checkpoint.workspaceStatus } : {}),
      ...(typeof checkpoint.sourceHash === 'string' ? { sourceHash: checkpoint.sourceHash } : {}),
      ...(typeof checkpoint.irHash === 'string' ? { irHash: checkpoint.irHash } : {}),
      replayed: true,
    },
  };
}

/**
 * 兼容导出：供组合根映射端口错误时复用。
 * @internal
 */
export { ClayAuthoringError };
