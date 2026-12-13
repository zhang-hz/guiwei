/**
 * 模型库 → 内容生产链的生成端口实现：把 target/run 映射为生产 Run + `clay.generate` 任务。
 *
 * 职责：
 * 1. `enqueueRun`：校验生产规格/参考资产/AI 可用性，在同一事务内创建 `jobs`（`clay.generate`）与
 *    生产 Run，并把执行引用写回 `model_runs.execution_ref`；模型身份与作用域以
 *    `models`/`model_targets`/`model_runs` 为准，不写旧 `clay_models` 关联的 `model_workspaces`；
 * 2. `continueRun` / `retryCheck`：从 `runs.checkpoint` 读取等待态身份（状态/工作内容版本/Source
 *    哈希），为内容链恢复创建临时 `model_workspaces` 桥接行（`model_id` 恒为 NULL，不引用旧
 *    `clay_models`），入队 `clay.continue` / `clay.review` 命令任务并恢复等待态 Run；
 * 3. `cancelExecution`：入队取消命令任务，由 Worker 在内容链检查点结算终态并回调模型库；
 * 4. `readExecution`：只读执行侧 Run 检查点，输出阶段、等待原因、候选预览引用与评价摘要。
 *
 * 边界：不执行生成/编译/渲染/评价；不写模型库 revision、target 状态与当前指针；
 * 不把执行侧状态复制成第二套模型库状态（仅 `execution_ref` 引用与只读视图）。
 * 依赖方向：模型库内部 → `jobs`/`runs` 基础设施与 clay 生成适配（`generation-request`/工作区仓储）；
 * 禁止被内容生产链反向依赖，禁止路由层直接调用本文件。
 *
 * 关键不变量：
 * - 正常生成路径（入队/执行/成功/等待）不写旧 `model_workspaces`；等待态身份保存在
 *   `runs.checkpoint`（`workspaceStatus`/`workspaceVersion`/`sourceHash`），模型身份以
 *   `model_runs`/`model_targets` 为准；不得新增旧 `clay_models` 兼容行；
 * - `model_workspaces` 只在用户继续/重试检查时作为内容链恢复的临时桥接行创建（`model_id=NULL`），
 *   不构成第二套模型库状态，取消/终态清理会回收；
 * - 端口调用发生在模型库命令事务内时，job/Run 与 `execution_ref` 同事务提交，不产生半状态；
 * - 执行侧 Run 与模型库 Run 一一对应；同一模型库 Run 重复入队按幂等键返回既有任务；
 * - 生成能力不可用 fail-closed：部署关闭 AI/家庭生成（503 `NOT_READY`）、家庭或成员关闭 AI
 *   （403 `FORBIDDEN`）、缺少调用者身份（503 `NOT_READY`）。
 *
 * 权威文档：`docs/architecture/implementation/model-library.md` §2.3、§4.2、§11.3；
 * `docs/architecture/implementation/model-harness.md` §2、§8。
 */
import { randomUUID } from 'node:crypto';

import type { Pool } from 'pg';
import type { SqlExecutor } from '../../../db/query.js';
import type { SystemTx } from '../../../db/uow.js';
import type { JobsService } from '../../../jobs/service.js';
import { markJobCanceled, requestJobCancel } from '../../../jobs/repository.js';
import type { RunRow } from '../../../runs/types.js';
import { selectRunById, selectRunByIdForUpdate } from '../../../runs/repository.js';
import type { RunsService } from '../../../runs/service.js';
import type { ClayTargetSnapshot } from '../authoring/index.js';
import {
  CLAY_AUTHOR_PROFILE_ID,
  CLAY_AUTHOR_PROFILE_VERSION,
  CLAY_AUTHOR_PROMPT_VERSION,
} from '../authoring/profile.js';
import { CLAY_GENERATE_JOB_TYPE } from '../generation-request.js';
import {
  assertClayGenerationAvailability,
  assertClayReferenceFiles,
  createClayTargetSnapshot,
  type ClayGenerationFrozenRequest,
  type ClayGenerationJobPayload,
} from '../generation-request.js';
import { readFrozenGenerationRequest } from '../generation-deps.js';
import { canonicalJsonString, sha256Hex } from '../types.js';
import {
  CLAY_RUN_COMMAND_PAYLOAD_VERSION,
  type ClayRunCommandJobPayload,
} from '../run-command-job.js';
import {
  appendWorkspaceRequirement,
  deleteClayWorkspace,
  insertClayWorkspace,
  updateClayWorkspace,
} from '../workspace-repository.js';
import { modelAssetUrl } from './content.js';
import { modelNotFound, notReady, runNotFound, targetConflict, validationFailed } from './errors.js';
import { selectModel } from './repository.js';
import type {
  ModelExecutionView,
  ModelGenerationPort,
  ModelLibrarySqlExecutor,
} from './types.js';
import {
  normalizeModelTargetSpec,
  type NormalizedModelTargetSpec,
} from './target-spec.js';
import {
  selectRun as selectModelRun,
  selectTargetById,
  setRunExecutionRef,
} from './workbench-repository.js';

/** 生成端口依赖。 */
export interface ModelLibraryGenerationPortOptions {
  /** 只读执行视图查询用的连接池（`readExecution` 不在命令事务内）。 */
  readonly pool: Pool;
  /** 任务服务（同事务写 `jobs`）。 */
  readonly jobs: Pick<JobsService, 'enqueue'>;
  /** Run 服务（同事务创建生产 Run、恢复/取消等待态与关联任务）。 */
  readonly runs: Pick<
    RunsService,
    'createProductionRun' | 'resumeWaitingRun' | 'attachJob' | 'cancelInTransaction' | 'clearCheckpoint'
  >;
  /** 部署级 AI 开关；关闭时生成命令 fail-closed 503。 */
  readonly aiEnabled: boolean;
  /** 部署级家庭生成开关。 */
  readonly generationEnabled: boolean;
}

/** 等待态标识：内容链等待用户继续修订或重试检查（来自 Run 检查点）。 */
type ModelLibraryWaitingStatus = 'needs_revision' | 'check_incomplete';

/** 内容链恢复所需的等待态身份（来自执行侧 Run 检查点，不读旧 workspace）。 */
interface ModelLibraryWaitingState {
  /** 等待态：待修改/检查未完成。 */
  readonly status: ModelLibraryWaitingStatus;
  /** 工作内容版本（命令版本栅栏）。 */
  readonly workspaceVersion: number;
  /** 当前 canonical Source 哈希（64 位小写十六进制；命令身份栅栏）。 */
  readonly sourceHash: string;
  /** 恢复用的目标快照（由冻结请求重建；用户补充要求另经工作区追加）。 */
  readonly target: ClayTargetSnapshot;
}

/**
 * 从执行侧 Run 检查点读取等待态身份。
 *
 * @param run 执行侧生产 Run（`status='waiting_human'`）。
 * @returns 等待态身份。
 * @throws {@link import('./errors.js').ModelLibraryError} 检查点缺少等待态身份时 409 `MODEL_TARGET_CONFLICT`。
 */
function waitingStateOf(run: RunRow): ModelLibraryWaitingState {
  const checkpoint =
    typeof run.checkpoint === 'object' && run.checkpoint !== null
      ? (run.checkpoint as Record<string, unknown>)
      : {};
  const status = checkpoint['workspaceStatus'];
  const workspaceVersion = checkpoint['workspaceVersion'];
  const sourceHash = checkpoint['sourceHash'];
  if (
    (status !== 'needs_revision' && status !== 'check_incomplete') ||
    typeof workspaceVersion !== 'number' ||
    !Number.isInteger(workspaceVersion) ||
    workspaceVersion < 0 ||
    typeof sourceHash !== 'string' ||
    !/^[0-9a-f]{64}$/u.test(sourceHash)
  ) {
    throw targetConflict('执行检查点缺少等待态身份（状态/版本/Source），不能恢复');
  }
  let target: ClayTargetSnapshot;
  try {
    target = createClayTargetSnapshot(readFrozenGenerationRequest(run.input));
  } catch {
    throw targetConflict('执行冻结请求不可读，不能恢复');
  }
  return { status, workspaceVersion, sourceHash, target };
}

/**
 * 为内容链恢复建立临时工作区桥接行（只供冻结内容链的继续/检查命令读取）。
 *
 * @remarks 模型库生成不写旧 `model_workspaces`；该行仅在用户在等待态发起继续/重试检查时创建，
 * `model_id` 恒为 NULL（不引用旧 `clay_models` 身份），模型身份仍以 `model_runs`/`model_targets`
 * 为准；取消/终态清理负责回收。已存在时 `run_id` 唯一约束使其幂等保留。
 * @param executor 命令事务执行器。
 * @param run 执行侧生产 Run。
 * @param waiting 等待态身份。
 */
async function ensureResumeWorkspace(
  executor: ModelLibrarySqlExecutor,
  run: RunRow,
  waiting: ModelLibraryWaitingState,
): Promise<void> {
  await insertClayWorkspace(executor as unknown as SqlExecutor, {
    id: randomUUID(),
    familyId: run.family_id,
    runId: run.id,
    itemId: null,
    // 不把新模型库 model_id 写入旧 workspace（旧 clay_models 外键只服务 legacy 内容链）。
    modelId: null,
    target: waiting.target,
    sourceHash: waiting.sourceHash,
  });
  await updateClayWorkspace(executor as unknown as SqlExecutor, run.id, {
    status: waiting.status,
    workspaceVersion: waiting.workspaceVersion,
  });
}

/**
 * 由模型行与归一化规格构造冻结生成请求（写入 `runs.input`，执行期唯一事实来源）。
 *
 * @param model 模型行（名称/分类/描述）。
 * @param spec 归一化生产规格。
 * @param familyId 作用域家庭（系统模型为 null）。
 * @param modelId 目标模型 id。
 * @param inputHash 内容哈希（幂等键输入）。
 * @returns 冻结请求。
 */
function frozenRequestOf(
  model: { readonly name: string; readonly category: string | null; readonly description: string | null },
  spec: NormalizedModelTargetSpec,
  familyId: string | null,
  modelId: string,
  inputHash: string,
): ClayGenerationFrozenRequest {
  const description = spec.description ?? model.description;
  const category = model.category ?? 'storage';
  return {
    mode: spec.mode,
    scope: familyId === null ? 'system' : 'family',
    familyId,
    modelId,
    entryId: null,
    request: {
      name: model.name,
      category,
      ...(description === null ? {} : { description }),
      referenceFileIds: [...spec.referenceFileIds],
      baseShapeHints: [...spec.shapeHints],
      authoringMode: 'clay',
    },
    name: model.name,
    category,
    referenceFileIds: [...spec.referenceFileIds],
    shapeHints: [...spec.shapeHints],
    instruction: spec.instruction,
    source: null,
    // 内容链的修订模式要求基线 revision ≥1；模型库以内容摘要标识 revision，不使用该序号，
    // 这里取固定基线 1 仅用于执行侧 revisionHint 与冻结请求结构完整性。
    baseRevision: spec.mode === 'instruction' ? 1 : null,
    color: spec.color,
    dimsCm: spec.dimsCm,
    seed: spec.seed,
    inputHash,
  };
}

/** 计算冻结请求内容哈希（幂等键输入；含模式/模型/要求/参考资产/尺寸颜色 seed）。 */
function inputHashOf(
  modelId: string,
  spec: NormalizedModelTargetSpec,
  description: string | null,
): string {
  return sha256Hex(
    canonicalJsonString({
      modelId,
      mode: spec.mode,
      referenceFileIds: [...spec.referenceFileIds],
      shapeHints: [...spec.shapeHints],
      description: spec.description ?? description,
      instruction: spec.instruction,
      color: spec.color,
      dimsCm: [...spec.dimsCm],
      seed: spec.seed,
    }),
  );
}

/** 读取 active RuntimeProfile（端口不缓存：profile cutover 后新登记内容必须用当前值）。 */
async function readActiveRuntimeProfile(pool: Pool): Promise<string | null> {
  const result = await pool.query<{ active_runtime_profile: string }>(
    `SELECT active_runtime_profile FROM library_state WHERE id = 1`,
  );
  return result.rows[0]?.active_runtime_profile ?? null;
}

/** 模型所属家庭与 run 归属校验用：读取 run 的模型家庭。 */
async function familyIdOfRun(
  executor: ModelLibrarySqlExecutor,
  modelRunId: string,
): Promise<{ readonly familyId: string | null; readonly targetId: string } | null> {
  const run = await selectModelRun(executor, modelRunId);
  if (run === null) {
    return null;
  }
  const target = await selectTargetById(executor, run.target_id);
  if (target === null) {
    return null;
  }
  const model = await selectModel(executor, target.model_id);
  if (model === null) {
    return null;
  }
  return { familyId: model.family_id, targetId: target.id };
}

/**
 * 只读执行侧生产 Run（`readExecution` 使用；不在模型库命令事务内）。
 *
 * @param pool 连接池。
 * @param executionRef 生产 Run id。
 * @returns Run 行；缺失返回 null（执行侧已被运维清理）。
 */
async function readExecutionRun(pool: Pool, executionRef: string): Promise<RunRow | null> {
  const executor: SqlExecutor = { query: pool.query.bind(pool) };
  return selectRunById(executor, executionRef);
}

/**
 * 读取检查点中的阶段/评价/图片身份与等待原因（只读视图；结构由内容链定义，模型库不解释）。
 *
 * @param run 执行侧生产 Run。
 * @returns 执行只读视图。
 */
function executionViewOf(run: RunRow): ModelExecutionView {
  const checkpoint =
    typeof run.checkpoint === 'object' && run.checkpoint !== null
      ? (run.checkpoint as Record<string, unknown>)
      : {};
  const stage = typeof checkpoint['stage'] === 'string' ? checkpoint['stage'] : undefined;
  const evaluation =
    typeof checkpoint['evaluation'] === 'object' && checkpoint['evaluation'] !== null
      ? (checkpoint['evaluation'] as Readonly<Record<string, unknown>>)
      : undefined;
  const identity = checkpoint['imageIdentity'];
  const previewRefs =
    typeof identity === 'object' && identity !== null
      ? imageDigestsOf(identity).map((sha256Hex) => modelAssetUrl(`sha256:${sha256Hex}`))
      : undefined;
  const workspaceStatus = checkpoint['workspaceStatus'];
  if (run.status === 'waiting_human') {
    // 等待原因以 Run 检查点为准（生成路径不写旧 workspace）；旧运行缺该字段时按用户动作表示。
    const waitingReason =
      workspaceStatus === 'check_incomplete' || workspaceStatus === 'needs_revision'
        ? workspaceStatus
        : 'model_action';
    return {
      ...(stage === undefined ? {} : { stage }),
      waitingReason,
      ...(previewRefs === undefined || previewRefs.length === 0 ? {} : { previewRefs }),
      ...(evaluation === undefined ? {} : { evaluation }),
    };
  }
  const mappedStage =
    run.status === 'queued'
      ? 'queued'
      : run.status === 'done'
        ? 'done'
        : run.status === 'failed'
          ? 'failed'
          : run.status === 'canceled'
            ? 'canceled'
            : (stage ??
              (typeof workspaceStatus === 'string' ? workspaceStatus : 'running'));
  return {
    stage: mappedStage,
    ...(previewRefs === undefined || previewRefs.length === 0 ? {} : { previewRefs }),
    ...(evaluation === undefined ? {} : { evaluation }),
  };
}

/** 从检查点图片身份提取预览摘要（只取形如 64 位十六进制的 sha256）。 */
function imageDigestsOf(identity: object): readonly string[] {
  const images = (identity as { readonly images?: unknown }).images;
  if (!Array.isArray(images)) {
    return [];
  }
  const digests: string[] = [];
  for (const image of images) {
    if (typeof image !== 'object' || image === null) {
      continue;
    }
    const sha256 = (image as { readonly sha256?: unknown }).sha256;
    if (typeof sha256 === 'string' && /^[0-9a-f]{64}$/u.test(sha256)) {
      digests.push(sha256);
    }
  }
  return digests;
}

/**
 * 创建模型库生成端口（生产实现）。
 *
 * @param options 连接池、任务/Run 服务与部署开关。
 * @returns 生成端口实现。
 */
export function createModelLibraryGenerationPort(
  options: ModelLibraryGenerationPortOptions,
): ModelGenerationPort {
  return {
    async enqueueRun(executor, input): Promise<void> {
      const model = await selectModel(executor, input.modelId);
      if (model === null) {
        throw modelNotFound();
      }
      if ((model.scope === 'system') !== (input.familyId === null)) {
        throw validationFailed('Run 作用域与模型作用域不一致');
      }
      const spec = normalizeModelTargetSpec(input.spec);
      if (spec.mode === 'instruction' && input.familyId === null && spec.instruction === null) {
        throw validationFailed('系统模型修订必须提供 instruction');
      }
      if (input.familyId === null) {
        if (!options.aiEnabled) {
          throw notReady('部署未启用 AI，不能生成系统模型');
        }
      } else {
        if (input.actor === undefined) {
          throw notReady('缺少调用者身份快照，无法校验家庭成员 AI 可用性');
        }
        // 部署级关闭是「能力未就绪」（503）：关闭后生成命令整体不可用。
        if (!options.aiEnabled) {
          throw notReady('部署未启用 AI，不能生成模型');
        }
        if (!options.generationEnabled) {
          throw notReady('部署已关闭家庭模型生成能力');
        }
        // 部署开关已通过预检；此调用只判定家庭/成员维度，家庭或成员关闭 AI → 403 `FORBIDDEN`。
        await assertClayGenerationAvailability(
          executor as unknown as SqlExecutor,
          { familyId: input.familyId, memberId: input.actor.memberId },
          { aiEnabled: true, generationEnabled: true },
        );
      }
      await assertClayReferenceFiles(
        executor as unknown as SqlExecutor,
        input.familyId,
        spec.referenceFileIds,
      );
      const inputHash = inputHashOf(model.id, spec, model.description);
      const frozen = frozenRequestOf(model, spec, input.familyId, model.id, inputHash);
      const payload: ClayGenerationJobPayload = {
        mode: frozen.mode,
        entryId: null,
        inputHash,
        baseRevision: frozen.baseRevision,
      };
      const job = await options.jobs.enqueue(executor as unknown as SystemTx, {
        type: CLAY_GENERATE_JOB_TYPE,
        familyId: input.familyId,
        payload: payload as unknown as Readonly<Record<string, unknown>>,
        // 同一模型库 Run 只入队一个内容链任务；重复命令由幂等键返回既有任务。
        idempotencyKey: `clay.generate:${input.runId}`,
        maxAttempts: 10,
      });
      const run = await options.runs.createProductionRun(executor as unknown as SystemTx, {
        jobId: job.id,
        familyId: input.familyId,
        scope: input.familyId === null ? 'system' : 'family',
        capability: 'model.author',
        profile: CLAY_AUTHOR_PROFILE_ID,
        profileVersion: Number(CLAY_AUTHOR_PROFILE_VERSION),
        callVersion: `${CLAY_AUTHOR_PROFILE_ID}@${CLAY_AUTHOR_PROFILE_VERSION}+${CLAY_AUTHOR_PROMPT_VERSION}`,
        // 执行期读取 `runs.input`：冻结请求 + 模型库 Run 绑定（端口回调据此定位模型库 Run）。
        input: {
          ...frozen,
          modelLibrary: {
            modelRunId: input.runId,
            targetId: input.targetId,
            modelId: input.modelId,
          },
        },
      });
      // 正常生成路径不写旧 `model_workspaces`：执行状态与候选 revision 由生产 Run/checkpoint 与
      // 模型库 Run 承载；继续/检查时再按需建立内容链恢复用的临时桥接行（见 ensureResumeWorkspace）。
      await setRunExecutionRef(executor, input.runId, run.id);
    },

    async continueRun(executor, input): Promise<void> {
      const modelRun = await selectModelRun(executor, input.runId);
      if (modelRun === null) {
        throw runNotFound();
      }
      const executionRef = modelRun.execution_ref;
      if (executionRef === null) {
        throw notReady('模型库 Run 缺少内容链执行引用，不能继续');
      }
      const run = await selectRunByIdForUpdate(executor as unknown as SqlExecutor, executionRef);
      if (run === null) {
        throw notReady('内容链执行 Run 不存在，不能继续');
      }
      if (run.status !== 'waiting_human') {
        throw targetConflict('内容链不在等待用户补充状态，不能继续');
      }
      const waiting = waitingStateOf(run);
      if (waiting.status !== 'needs_revision') {
        throw targetConflict('内容链等待原因不是补充要求，不能继续');
      }
      // 继续命令由冻结内容链执行：创建一次临时工作区桥接行（不写旧 clay_models 身份），
      // 并把等待态身份（工作内容版本/Source 哈希）与 Run 检查点对齐。
      await ensureResumeWorkspace(executor, run, waiting);
      const payload: ClayRunCommandJobPayload = {
        payloadVersion: CLAY_RUN_COMMAND_PAYLOAD_VERSION,
        command: 'continue',
        runId: executionRef,
        modelRunId: null,
        expectedWorkspaceVersion: waiting.workspaceVersion,
        expectedSourceHash: waiting.sourceHash,
        feedback: input.feedback,
        referenceFileIds: [],
      };
      const job = await options.jobs.enqueue(executor as unknown as SystemTx, {
        type: 'clay.continue',
        familyId: run.family_id,
        payload: payload as unknown as Readonly<Record<string, unknown>>,
        idempotencyKey: `clay.continue:${executionRef}:${waiting.workspaceVersion}:${waiting.sourceHash}`,
        maxAttempts: 10,
      });
      await appendWorkspaceRequirement(
        executor as unknown as SqlExecutor,
        executionRef,
        input.feedback,
      );
      await options.runs.resumeWaitingRun(executor as unknown as SystemTx, executionRef, 'continue');
      await options.runs.attachJob(executor as unknown as SystemTx, executionRef, job.id);
    },

    async retryCheck(executor, input): Promise<void> {
      const modelRun = await selectModelRun(executor, input.runId);
      if (modelRun === null) {
        throw runNotFound();
      }
      const executionRef = modelRun.execution_ref;
      if (executionRef === null) {
        throw notReady('模型库 Run 缺少内容链执行引用，不能重试检查');
      }
      const run = await selectRunByIdForUpdate(executor as unknown as SqlExecutor, executionRef);
      if (run === null) {
        throw notReady('内容链执行 Run 不存在，不能重试检查');
      }
      if (run.status !== 'waiting_human') {
        throw targetConflict('内容链不在等待用户状态，不能重试检查');
      }
      const waiting = waitingStateOf(run);
      if (waiting.status !== 'check_incomplete') {
        throw targetConflict('内容链等待原因不是检查未完成，无需重试检查');
      }
      await ensureResumeWorkspace(executor, run, waiting);
      const payload: ClayRunCommandJobPayload = {
        payloadVersion: CLAY_RUN_COMMAND_PAYLOAD_VERSION,
        command: 'check',
        runId: executionRef,
        modelRunId: null,
        expectedWorkspaceVersion: waiting.workspaceVersion,
        expectedSourceHash: waiting.sourceHash,
        feedback: null,
        referenceFileIds: [],
      };
      const job = await options.jobs.enqueue(executor as unknown as SystemTx, {
        type: 'clay.review',
        familyId: run.family_id,
        payload: payload as unknown as Readonly<Record<string, unknown>>,
        idempotencyKey: `clay.review:${executionRef}:${waiting.workspaceVersion}:${waiting.sourceHash}`,
        maxAttempts: 10,
      });
      await options.runs.resumeWaitingRun(executor as unknown as SystemTx, executionRef, 'check');
      await options.runs.attachJob(executor as unknown as SystemTx, executionRef, job.id);
    },

    async cancelExecution(executor, input): Promise<void> {
      const modelRun = await selectModelRun(executor, input.runId);
      if (modelRun === null) {
        throw runNotFound();
      }
      const executionRef = modelRun.execution_ref;
      if (executionRef === null) {
        // 入队事务失败时不会有执行引用；无内容链执行可取消（模型库命令自身完成终态）。
        return;
      }
      const family = await familyIdOfRun(executor, input.runId);
      const run = await selectRunByIdForUpdate(executor as unknown as SqlExecutor, executionRef);
      // 排队/等待态没有在途 Worker：直接取消执行 Run 并回收工作区，避免取消后仍被 Worker 领取执行。
      if (run !== null && (run.status === 'queued' || run.status === 'waiting_human')) {
        if (run.status === 'queued' && run.job_id !== null) {
          await markJobCanceled(executor as unknown as SqlExecutor, run.job_id, 'queued');
        }
        await options.runs.cancelInTransaction(
          executor as unknown as SystemTx,
          run.id,
          'model_library_cancel',
        );
        await deleteClayWorkspace(executor as unknown as SqlExecutor, run.id);
        await options.runs.clearCheckpoint(executor as unknown as SystemTx, run.id);
      } else if (run !== null && run.status === 'running' && run.job_id !== null) {
        // 运行中：先登记任务取消请求，让在途执行尽快在检查点停止（Worker 回调模型库终态）。
        await requestJobCancel(executor as unknown as SqlExecutor, run.job_id);
      }
      // 取消命令负责把模型库 Run 收敛到终态（执行已终态/缺失时也幂等回调）；
      // 同一执行 Run 的取消命令幂等：重复请求返回同一活跃任务。
      const payload: ClayRunCommandJobPayload = {
        payloadVersion: CLAY_RUN_COMMAND_PAYLOAD_VERSION,
        command: 'cancel',
        runId: executionRef,
        modelRunId: input.runId,
        expectedWorkspaceVersion: 0,
        expectedSourceHash: '0'.repeat(64),
        feedback: null,
        referenceFileIds: [],
      };
      await options.jobs.enqueue(executor as unknown as SystemTx, {
        type: 'clay.review',
        familyId: family?.familyId ?? null,
        payload: payload as unknown as Readonly<Record<string, unknown>>,
        idempotencyKey: `clay.cancel:${executionRef}`,
        maxAttempts: 10,
      });
    },

    async readExecution(input): Promise<ModelExecutionView> {
      const result = await options.pool.query<{ status: string; execution_ref: string | null }>(
        `SELECT status, execution_ref FROM model_runs WHERE id = $1`,
        [input.runId],
      );
      const modelRun = result.rows[0];
      if (modelRun === undefined) {
        throw runNotFound();
      }
      if (modelRun.execution_ref === null) {
        return {};
      }
      const run = await readExecutionRun(options.pool, modelRun.execution_ref);
      if (run === null) {
        return { stage: 'unavailable' };
      }
      return executionViewOf(run);
    },
  };
}

/**
 * 读取 active RuntimeProfile（供 Worker 登记候选时取值；端口不缓存）。
 *
 * @param pool 连接池。
 * @returns 当前 RuntimeProfile 标识。
 * @throws {@link import('./errors.js').ModelLibraryError} 环境状态缺失时 503 `NOT_READY`。
 */
export async function requireActiveRuntimeProfile(pool: Pool): Promise<string> {
  const profile = await readActiveRuntimeProfile(pool);
  if (profile === null) {
    throw notReady('模型库环境状态未初始化（library_state 缺失）');
  }
  return profile;
}

