/**
 * Clay 模型 Run 命令任务：`clay.continue`（同 Run 继续修订）与 `clay.review`（只重试评价）。
 *
 * 职责：读取命令载荷与已持久化检查点 → 校验 Run/工作区状态、版本与 Source 身份 →
 * 以内存工作区恢复 `authorClayModel` → 复用六阶段成功/等待/失败收尾（不重新创建空工作区）。
 *
 * 边界：不重新创作未失效的已通过阶段；不回放工具历史；不写物品绑定/目录；
 * 版本/身份不匹配、检查点缺失或工作区不兼容时显式失败并清理，不猜测内容。
 *
 * 依赖方向：`run-command-job.ts` → `generation-job.ts`（共享执行）/`generation-support.ts`/
 * 工作区仓储；不依赖 HTTP/Provider。
 *
 * 权威设计：`docs/architecture/implementation/model-harness.md` §2.3/§6.3/§8。
 */
import type { SqlExecutor } from '../../db/query.js';
import { JobExecutionError } from '../../jobs/errors.js';
import type { JobHandlerContext, JobHandlerResult } from '../../jobs/types.js';
import type { RunRow } from '../../runs/types.js';

import type { ClayRunCheckpoint, ClayWorkspaceSnapshot } from './authoring/index.js';
import type { ClayGenerationJobDeps } from './generation-deps.js';
import { readFrozenGenerationRequest } from './generation-deps.js';
import type { ClayGenerationFrozenRequest } from './generation-request.js';
import { executeClayAuthoringJob } from './generation-job.js';
import {
  executeModelLibraryCancelCommand,
  readModelLibraryRunBinding,
} from './generation-model-library.js';
import { assertClayRunCommand } from './run-commands.js';
import {
  readWorkspaceTarget,
  type ClayWorkspaceRow,
} from './workspace-repository.js';

/** 命令任务载荷版本；旧 Worker 不认识新载荷时显式拒绝。 */
export const CLAY_RUN_COMMAND_PAYLOAD_VERSION = 1;

/** Run 命令任务载荷（API 入队；正文不进入载荷）。 */
export interface ClayRunCommandJobPayload {
  /** 载荷版本。 */
  readonly payloadVersion: number;
  /** 命令；`cancel` 为模型库取消请求（执行侧收敛到终态并回调模型库）。 */
  readonly command: 'continue' | 'check' | 'cancel';
  /** 模型库 Run id（`cancel` 命令必填；其余命令为 null）。 */
  readonly modelRunId: string | null;
  /** 生产 Run id。 */
  readonly runId: string;
  /** 期望工作区版本。 */
  readonly expectedWorkspaceVersion: number;
  /** 期望 Source 哈希。 */
  readonly expectedSourceHash: string;
  /** 继续修订的补充要求。 */
  readonly feedback: string | null;
  /** 追加参考照片（可空）。 */
  readonly referenceFileIds: readonly string[];
}

/**
 * 读取并校验命令载荷。
 *
 * @param value job payload。
 * @returns 命令载荷。
 * @throws {@link JobExecutionError} 载荷缺失/版本不支持/字段非法时抛出（不可重试）。
 */
export function readClayRunCommandPayload(value: unknown): ClayRunCommandJobPayload {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new JobExecutionError({
      code: 'CLAY_PAYLOAD_INVALID',
      message: '模型 Run 命令载荷为空',
      retryable: false,
    });
  }
  const record = value as Record<string, unknown>;
  if (record['payloadVersion'] !== CLAY_RUN_COMMAND_PAYLOAD_VERSION) {
    throw new JobExecutionError({
      code: 'CLAY_HARNESS_VERSION_UNSUPPORTED',
      message: '模型 Run 命令载荷版本不受支持（旧 Worker 必须拒绝而不是猜测执行）',
      retryable: false,
    });
  }
  const command = record['command'];
  if (command !== 'continue' && command !== 'check' && command !== 'cancel') {
    throw new JobExecutionError({
      code: 'CLAY_PAYLOAD_INVALID',
      message: '模型 Run 命令非法',
      retryable: false,
    });
  }
  const runId = record['runId'];
  if (typeof runId !== 'string' || runId.length === 0) {
    throw new JobExecutionError({
      code: 'CLAY_PAYLOAD_INVALID',
      message: '模型 Run 命令缺少 runId',
      retryable: false,
    });
  }
  const rawModelRunId = record['modelRunId'];
  const modelRunId = typeof rawModelRunId === 'string' && rawModelRunId.length > 0 ? rawModelRunId : null;
  if (command === 'cancel' && modelRunId === null) {
    throw new JobExecutionError({
      code: 'CLAY_PAYLOAD_INVALID',
      message: '取消命令缺少模型库 Run id',
      retryable: false,
    });
  }
  const expectedSourceHash = record['expectedSourceHash'];
  const expectedWorkspaceVersion = record['expectedWorkspaceVersion'];
  if (
    command !== 'cancel' &&
    (typeof expectedSourceHash !== 'string' ||
      !/^[0-9a-f]{64}$/u.test(expectedSourceHash) ||
      typeof expectedWorkspaceVersion !== 'number' ||
      !Number.isInteger(expectedWorkspaceVersion) ||
      expectedWorkspaceVersion < 0)
  ) {
    throw new JobExecutionError({
      code: 'CLAY_PAYLOAD_INVALID',
      message: '模型 Run 命令载荷字段非法',
      retryable: false,
    });
  }
  const feedback = record['feedback'];
  if (feedback !== null && typeof feedback !== 'string') {
    throw new JobExecutionError({
      code: 'CLAY_PAYLOAD_INVALID',
      message: '继续修订要求必须是字符串',
      retryable: false,
    });
  }
  const refs = record['referenceFileIds'];
  if (refs !== undefined && (!Array.isArray(refs) || refs.some((entry) => typeof entry !== 'string'))) {
    throw new JobExecutionError({
      code: 'CLAY_PAYLOAD_INVALID',
      message: '追加参考照片字段非法',
      retryable: false,
    });
  }
  return {
    payloadVersion: CLAY_RUN_COMMAND_PAYLOAD_VERSION,
    command,
    runId,
    modelRunId,
    expectedWorkspaceVersion:
      typeof expectedWorkspaceVersion === 'number' && Number.isInteger(expectedWorkspaceVersion)
        ? expectedWorkspaceVersion
        : 0,
    expectedSourceHash: typeof expectedSourceHash === 'string' ? expectedSourceHash : '0'.repeat(64),
    feedback: typeof feedback === 'string' ? feedback : null,
    referenceFileIds: Array.isArray(refs) ? refs.filter((entry): entry is string => typeof entry === 'string') : [],
  };
}

/** 读取工作区行（类型由仓储保证）。 */
async function readWorkspace(
  deps: ClayGenerationJobDeps,
  executor: SqlExecutor,
  runId: string,
): Promise<ClayWorkspaceRow> {
  if (deps.workspace === undefined) {
    throw new JobExecutionError({
      code: 'CLAY_WORKSPACE_MISSING',
      message: '工作区持久化端口未接线',
      retryable: true,
    });
  }
  const row = (await deps.workspace.read(executor, runId)) as ClayWorkspaceRow | null;
  if (row === null) {
    throw new JobExecutionError({
      code: 'CLAY_WORKSPACE_MISSING',
      message: 'Run 缺少工作区（旧 Run 或已清理）',
      retryable: false,
    });
  }
  return row;
}

/**
 * 读取并校验 Run 检查点（恢复的唯一内容来源；不以日志/时间戳猜测）。
 *
 * @param run 生产 Run。
 * @returns 检查点。
 * @throws {@link JobExecutionError} 检查点缺失/结构非法时抛出（不可重试）。
 */
function readRunCheckpoint(run: RunRow): ClayRunCheckpoint {
  const value = run.checkpoint;
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new JobExecutionError({
      code: 'CLAY_CHECKPOINT_INVALID',
      message: 'Run 检查点缺失，不能恢复',
      retryable: false,
    });
  }
  const checkpoint = value as Partial<ClayRunCheckpoint>;
  const workspace = checkpoint.workspace as Partial<ClayWorkspaceSnapshot> | undefined;
  if (
    typeof checkpoint.workspaceVersion !== 'number' ||
    typeof checkpoint.sourceHash !== 'string' ||
    typeof checkpoint.targetSnapshotHash !== 'string' ||
    typeof checkpoint.round !== 'number' ||
    workspace === undefined ||
    typeof workspace.source !== 'string' ||
    typeof workspace.sourceHash !== 'string' ||
    typeof workspace.workspaceVersion !== 'number'
  ) {
    throw new JobExecutionError({
      code: 'CLAY_CHECKPOINT_INVALID',
      message: 'Run 检查点结构非法，不能恢复',
      retryable: false,
    });
  }
  return checkpoint as ClayRunCheckpoint;
}

/**
 * 执行 `clay.continue` / `clay.review` 任务。
 *
 * @param deps 生成依赖（必须注入工作区端口与 Run 读取/关联能力）。
 * @param context Worker 任务上下文。
 * @returns job 结果（等待确认/待修改/检查未完成时 `waitingHuman=true`）。
 * @throws {@link JobExecutionError} 载荷/状态/身份/端口不满足时抛出。
 * @internal
 */
export async function executeClayRunCommandJob(
  deps: ClayGenerationJobDeps,
  context: JobHandlerContext,
): Promise<JobHandlerResult> {
  const payload = readClayRunCommandPayload(context.job.payload);
  if (payload.command === 'cancel') {
    return executeModelLibraryCancelCommand(deps, context, payload);
  }
  if (deps.runs.getById === undefined || deps.workspace === undefined) {
    throw new JobExecutionError({
      code: 'CLAY_HARNESS_VERSION_UNSUPPORTED',
      message: 'Worker 缺少模型 Run 命令依赖（需要工作区持久化与 Run 读取）',
      retryable: false,
    });
  }
  const run = await deps.runs.getById(payload.runId);
  if (run === null || run.kind !== 'production') {
    throw new JobExecutionError({
      code: 'CLAY_RUN_MISSING',
      message: '模型 Run 不存在或不是生产 Run',
      retryable: false,
    });
  }
  if (run.job_id !== context.job.id) {
    throw new JobExecutionError({
      code: 'CLAY_RUN_SUPERSEDED',
      message: 'Run 已关联到更新的任务，拒绝迟到写入',
      retryable: false,
    });
  }
  if (run.status !== 'running') {
    throw new JobExecutionError({
      code: 'CLAY_RUN_STATE_INVALID',
      message: `Run 状态不允许命令执行：${run.status}`,
      retryable: false,
    });
  }
  const frozen: ClayGenerationFrozenRequest = readFrozenGenerationRequest(run.input);
  const workspace = await context.withTransaction((tx) => readWorkspace(deps, tx, run.id));
  const checkpoint = readRunCheckpoint(run);
  if (checkpoint.workspaceVersion !== workspace.workspace_version) {
    throw new JobExecutionError({
      code: 'CLAY_WORKSPACE_STALE',
      message: '检查点与工作区版本不一致，拒绝恢复',
      retryable: false,
    });
  }
  const workspaceSourceHash = workspace.source_hash === null ? null : workspace.source_hash.toString('hex');
  if (workspaceSourceHash !== payload.expectedSourceHash || checkpoint.sourceHash !== payload.expectedSourceHash) {
    throw new JobExecutionError({
      code: 'CLAY_SOURCE_CONFLICT',
      message: 'Source 已被更新，命令页面过期',
      retryable: false,
    });
  }
  try {
    assertClayRunCommand({
      command: payload.command,
      workspaceStatus: workspace.status,
      runStatus: run.status,
      expectedWorkspaceVersion: payload.expectedWorkspaceVersion,
      workspaceVersion: workspace.workspace_version,
      expectedSourceHash: payload.expectedSourceHash,
      sourceHash: workspaceSourceHash,
    });
  } catch (error) {
    throw new JobExecutionError({
      code: 'CLAY_RUN_CONFLICT',
      message: error instanceof Error ? error.message : '命令状态冲突',
      retryable: false,
    });
  }
  const target = readWorkspaceTarget(workspace);
  if (target === null) {
    throw new JobExecutionError({
      code: 'CLAY_CHECKPOINT_INVALID',
      message: '工作区目标快照不可读，不能恢复',
      retryable: false,
    });
  }
  const resume = {
    command: payload.command,
    checkpoint: {
      ...checkpoint,
      stage: payload.command === 'check' ? ('reviewing' as const) : ('authoring' as const),
    },
    snapshot: checkpoint.workspace,
    target,
    feedback: payload.command === 'continue' ? payload.feedback : null,
    ...(payload.command === 'continue' && workspace.revision !== null
      ? { baseRevision: workspace.revision }
      : {}),
  };
  const binding = readModelLibraryRunBinding(run.input);
  if (binding === null) {
    throw new JobExecutionError({
      code: 'CLAY_LEGACY_GENERATION_RETIRED',
      message: '旧生成链路已退役：Run 命令缺少模型库绑定',
      retryable: false,
    });
  }
  if (deps.modelLibrary === undefined) {
    throw new JobExecutionError({
      code: 'CLAY_MODEL_LIBRARY_PORT_MISSING',
      message: '模型库生成端口未装配，拒绝执行模型库 Run 命令',
      retryable: true,
    });
  }
  return executeClayAuthoringJob(deps, context, run, frozen, resume, binding);
}
