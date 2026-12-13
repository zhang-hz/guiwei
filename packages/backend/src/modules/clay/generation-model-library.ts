/**
 * 内容生产链 → 模型库的生成适配：执行绑定读取、候选 revision 登记、等待/失败/取消回调与继续命令恢复。
 *
 * 职责：
 * 1. 从 `runs.input.modelLibrary` 读取模型库 Run 绑定（模型库 Run / target / model 身份）；
 * 2. 为模型库 Run 提供不写旧模型表的草稿端口（内容链内部草稿在本路径不落旧表）；
 * 3. 成功收尾：把内容链产物（Source/IR/五视图/版本向量/测量/评价）规范化为候选 revision 并回调
 *    模型库 `registerCandidate`，随后把执行侧生产 Run 收束为 done；
 * 4. 失败/取消：回调模型库 `failRun`，再由 {@link failClayJob} 收敛执行侧状态；
 * 5. 取消命令：等待态/排队态直接取消执行 Run 并清理工作区，运行态登记任务取消请求；
 * 6. 任务异常上报：把执行侧终态同步到模型库 Run（含取消信号）。
 *
 * 边界：不执行生成/编译/渲染/评价内部（六阶段仍由 `generation-job.ts` 调用 authoring）；
 * 不写模型库 revision/target 表（只经端口回调）；不写旧 `clay_*` 模型表与目录条目。
 * 依赖方向：`generation-job.ts`/`run-command-job.ts` → 本模块 → authoring 类型/内容链仓储/
 * 模型库端口类型；反向依赖禁止。
 *
 * 关键不变量：
 * - 模型库 Run 与执行侧生产 Run 一一对应，终态回调幂等（模型库 Run 已终态时不改）；
 * - 候选内容一次完整提交：内容摘要、RuntimeProfile、IR 资产、预览/证据资产、版本向量、测量与评价；
 * - 任何资产缺失/摘要不一致都在事务提交前 fail-closed，不写半成品 revision；
 * - 等待态不结束模型库 Run（用户可继续/重试），只有成功/失败/取消才转移模型库 Run 终态。
 *
 * 权威文档：`docs/architecture/implementation/model-library.md` §2.3、§3.3、§4.2、§11.3；
 * `docs/architecture/implementation/model-harness.md` §2、§7。
 */
import type { SqlExecutor } from '../../db/query.js';
import type { SystemTx } from '../../db/uow.js';
import { JobCanceledSignal, JobExecutionError } from '../../jobs/errors.js';
import { markJobCanceled, requestJobCancel } from '../../jobs/repository.js';
import type { JobHandlerContext, JobHandlerResult } from '../../jobs/types.js';
import type { RunRow } from '../../runs/types.js';
import {
  ClayAuthoringError,
  type ClayAuthoringSuccess,
  type ClayAuthoringWaiting,
  type ClayDraftPort,
  type ClayImageIdentity,
} from './authoring/index.js';
import { canonicalJson } from './clay-render-protocol.js';
import type { ClayGenerationJobDeps } from './generation-deps.js';
import { failClayJob, handleAuthoringWaiting, reviewEvidence } from './generation-support.js';
import type { ClayGenerationFrozenRequest } from './generation-request.js';
import { computeRevisionContentDigest } from './model-library/content.js';
import type {
  ModelCandidateRegistration,
  ModelRevisionAssetRow,
} from './model-library/types.js';
import type { ClayRunCommandJobPayload } from './run-command-job.js';
import { deleteClayWorkspace } from './workspace-repository.js';

/** 模型库 Run 绑定：内容链执行期识别「这是模型库 Run」并回调的稳定身份。 */
export interface ModelLibraryRunBinding {
  /** 模型库 Run id（`model_runs.id`）。 */
  readonly modelRunId: string;
  /** 模型库 target id。 */
  readonly targetId: string;
  /** 模型库模型 id。 */
  readonly modelId: string;
}

/**
 * 读取 `runs.input.modelLibrary` 绑定。
 *
 * @param input `runs.input`（未知 JSON）。
 * @returns 绑定；legacy 内容链 Run 返回 null。
 */
export function readModelLibraryRunBinding(input: unknown): ModelLibraryRunBinding | null {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    return null;
  }
  const marker = (input as Record<string, unknown>)['modelLibrary'];
  if (typeof marker !== 'object' || marker === null || Array.isArray(marker)) {
    return null;
  }
  const record = marker as Record<string, unknown>;
  const modelRunId = record['modelRunId'];
  const targetId = record['targetId'];
  const modelId = record['modelId'];
  if (typeof modelRunId !== 'string' || typeof targetId !== 'string' || typeof modelId !== 'string') {
    return null;
  }
  return { modelRunId, targetId, modelId };
}

/** 已落盘的 IR 资产（事务外 stage 的结果）。 */
export interface StagedModelIr {
  /** 内容寻址存储键。 */
  readonly storageKey: string;
  /** 内容 sha256（64 位小写十六进制）。 */
  readonly sha256Hex: string;
  /** 字节数。 */
  readonly sizeBytes: number;
}

/** 模型库生成回调与媒体资产端口（Worker 组合根装配）。 */
export interface ModelLibraryGenerationIntegration {
  /** 模型库命令回调（经模型库服务执行，各自独立事务）。 */
  readonly callbacks: {
    /** 标记模型库 Run 开始执行（幂等；非 queued 不改）。 */
    markRunRunning(modelRunId: string, requestId: string): Promise<void>;
    /** 登记候选 revision（校验摘要/资产并推进 run/target 状态）。 */
    registerCandidate(
      requestId: string,
      candidate: ModelCandidateRegistration,
    ): Promise<{ readonly created: boolean }>;
    /** 回调模型库 Run 失败/取消终态（幂等；已终态不改）。 */
    failRun(
      requestId: string,
      input: {
        readonly modelRunId: string;
        readonly cancelled: boolean;
        readonly errorCode: string | null;
        readonly errorSummary: string | null;
      },
    ): Promise<void>;
    /** 读取当前 RuntimeProfile（候选内容所属运行格式）。 */
    readRuntimeProfile(): Promise<string>;
  };
  /** 模型库资产端口需要的媒体写入/读取能力（IR 资产与预览资产元数据）。 */
  readonly assets: {
    /** 事务外把 IR canonical JSON 字节写入内容寻址存储。 */
    stageIr(bytes: Buffer): Promise<StagedModelIr>;
    /** 事务内登记 IR 文件行（同摘要复用；跨归属冲突 fail-closed）。 */
    persistIr(tx: SqlExecutor, staged: StagedModelIr, familyId: string | null): Promise<void>;
    /** 按摘要读取已提交文件元数据；缺失返回 null。 */
    stat(
      tx: SqlExecutor,
      sha256Hex: string,
      familyId: string | null,
    ): Promise<{ readonly sizeBytes: number; readonly mime: string } | null>;
  };
}

/** 视图 → revision 资产角色的固定映射（与模型库资产词表一致）。 */
const ASSET_ROLE_BY_VIEW: Readonly<Record<string, ModelRevisionAssetRow['role']>> = {
  hero: 'preview_hero',
  front: 'preview_front',
  right: 'preview_right',
  back: 'preview_back',
  left: 'preview_left',
};

/**
 * 创建模型库 Run 的草稿端口：内容链的中间草稿不写旧模型表，成功收尾时统一登记候选 revision。
 *
 * @param binding 模型库 Run 绑定。
 * @returns authoring `ClayDraftPort` 实现。
 */
export function createModelLibraryDraftPort(binding: ModelLibraryRunBinding): ClayDraftPort {
  // 模型库以内容摘要标识 revision，不使用旧 revision 序号；返回值仅用于内容链内部证据与展示。
  const resultOf = (): { readonly modelId: string; readonly revision: number } => ({
    modelId: binding.modelId,
    revision: 1,
  });
  return {
    async createDraft() {
      return resultOf();
    },
    async reviseDraft() {
      return resultOf();
    },
  };
}

/** 从图片身份构造预览资产（按视图顺序）。 */
function previewAssetsOf(
  images: ClayImageIdentity['images'],
  stats: ReadonlyMap<string, { readonly sizeBytes: number; readonly mime: string }>,
): ModelRevisionAssetRow[] {
  const assets: ModelRevisionAssetRow[] = [];
  for (const image of images) {
    const role = ASSET_ROLE_BY_VIEW[image.view];
    const stat = stats.get(image.sha256);
    if (role === undefined || stat === undefined) {
      throw new ClayAuthoringError('MODEL_GENERATION_FAILED', '渲染资产缺少预览元数据', {
        retryable: true,
        details: { view: image.view, sha256: image.sha256 },
      });
    }
    assets.push({
      digest: `sha256:${image.sha256}`,
      role,
      ordinal: 0,
      sizeBytes: stat.sizeBytes,
      mime: stat.mime,
    });
  }
  return assets;
}

/** 构造评价证据摘要（不写审核决定；审核是模型库命令）。 */
function evaluationSummaryOf(
  success: ClayAuthoringSuccess,
  evidenceAssets: readonly string[],
): Readonly<Record<string, unknown>> {
  const review = reviewEvidence(success.evaluation, success.conclusion);
  return {
    status: success.evaluation.status,
    ruleVersion: success.evaluation.rubricVersion,
    promptVersion: success.evaluation.promptVersion,
    outputSchemaVersion: success.evaluation.outputSchemaVersion,
    callVersion: success.evaluation.callVersion,
    decision: review.decision,
    score: review.score,
    issues: review.issues ?? [],
    criticalDefects: review.criticalDefects ?? [],
    evidenceAssets,
    targetSnapshotHash: success.evaluation.targetSnapshotHash,
    sourceHash: success.sourceHash,
    irHash: success.irHash,
    imageIdentityHash: success.imageIdentity.imageIdentityHash,
    generatedAt: success.evaluation.generatedAt,
    attempt: success.evaluation.attempt,
  };
}

/** 构造候选 revision 的评价证据摘要（含证据资产摘要集合；审核决定不在此写入）。 */

/** 构造编译测量摘要（尺寸取编译包围盒；缺失时退回冻结请求的目标尺寸）。 */
function measurementsOf(
  success: ClayAuthoringSuccess,
  fallbackDimsCm: readonly [number, number, number],
): Readonly<Record<string, unknown>> {
  const stats = success.stats;
  return {
    sizeCm: stats.bbox?.size ?? fallbackDimsCm,
    triangles: stats.triangles,
    nodes: stats.nodes,
    parts: stats.parts,
    ...(stats.irBytes === undefined ? {} : { irBytes: stats.irBytes }),
    ...(stats.sourceBytes === undefined ? {} : { sourceBytes: stats.sourceBytes }),
  };
}

/**
 * 成功收尾：登记候选 revision、回调模型库并把执行侧 Run 收束为 done。
 *
 * @param deps 生成依赖（必须注入 `modelLibrary` 集成）。
 * @param context Worker 任务上下文。
 * @param run 执行侧生产 Run。
 * @param binding 模型库 Run 绑定。
 * @param success authoring 成功结果。
 * @returns 任务结果（`waitingHuman=false`）。
 * @throws {@link JobExecutionError} 资产缺失/摘要不一致/模型库回调失败时抛出（不可重试）。
 */
export async function finalizeModelLibrarySuccess(
  deps: ClayGenerationJobDeps,
  context: JobHandlerContext,
  run: RunRow,
  binding: ModelLibraryRunBinding,
  success: ClayAuthoringSuccess,
  frozen: ClayGenerationFrozenRequest,
): Promise<JobHandlerResult> {
  const integration = requireIntegration(deps);
  const familyId = run.family_id;
  // 家庭任务使用家庭作用域事务（媒体/工作区行按家庭写入）；系统任务使用系统事务。
  const runWrite = <T>(work: (executor: SqlExecutor) => Promise<T>): Promise<T> =>
    familyId === null
      ? context.withTransaction((tx) => work(tx))
      : context.withFamilyTransaction(familyId, (tx) => work(tx));
  // IR canonical JSON 的 sha256 必须等于内容链 irHash；不一致说明执行结果被篡改或版本错配。
  const irBytes = Buffer.from(canonicalJson(success.ir), 'utf8');
  const stagedIr = await integration.assets.stageIr(irBytes);
  if (stagedIr.sha256Hex !== success.irHash) {
    throw new JobExecutionError({
      code: 'MODEL_ASSET_INVALID',
      message: 'IR canonical JSON 摘要与内容链 irHash 不一致',
      retryable: false,
      stage: 'drafting',
    });
  }
  await context.progress({
    stage: 'drafting',
    progress: 90,
    message: '登记候选 revision',
  });
  // 当前 RuntimeProfile 在事务外读取（回调自带事务），避免与工作区/资产事务嵌套。
  const runtimeProfile = await integration.callbacks.readRuntimeProfile();
  const prepared = await runWrite(async (tx) => {
    await integration.assets.persistIr(tx, stagedIr, familyId);
    const stats = new Map<string, { sizeBytes: number; mime: string }>();
    for (const digest of [
      stagedIr.sha256Hex,
      ...success.imageIdentity.images.map((image) => image.sha256),
    ]) {
      if (stats.has(digest)) {
        continue;
      }
      const stat = await integration.assets.stat(tx, digest, familyId);
      if (stat === null) {
        throw new JobExecutionError({
          code: 'MODEL_ASSET_INVALID',
          message: `内容链资产 sha256:${digest} 在媒体存储中不存在`,
          retryable: false,
          stage: 'drafting',
        });
      }
      stats.set(digest, stat);
    }
    const irStat = stats.get(stagedIr.sha256Hex);
    if (irStat === undefined) {
      throw new JobExecutionError({
        code: 'MODEL_ASSET_INVALID',
        message: 'IR 资产元数据缺失',
        retryable: false,
        stage: 'drafting',
      });
    }
    const assets: ModelRevisionAssetRow[] = [
      {
        digest: `sha256:${stagedIr.sha256Hex}`,
        role: 'ir',
        ordinal: 0,
        sizeBytes: irStat.sizeBytes,
        mime: irStat.mime,
      },
      ...previewAssetsOf(success.imageIdentity.images, stats),
    ];
    const versionVector: Readonly<Record<string, unknown>> = { ...success.versions };
    const contentDigest = computeRevisionContentDigest({
      runtimeProfile,
      sourceDigest: `sha256:${success.sourceHash}`,
      irAssetDigest: `sha256:${stagedIr.sha256Hex}`,
      assets,
      versionVector,
    });
    const candidate: ModelCandidateRegistration = {
      runId: binding.modelRunId,
      contentDigest,
      runtimeProfile,
      sourceDigest: `sha256:${success.sourceHash}`,
      // 内容链不保留可重编译 Source 存储引用；source_ref 为空表示不可重编译（导入内容同理）。
      sourceRef: null,
      irAssetDigest: `sha256:${stagedIr.sha256Hex}`,
      assets,
      versionVector,
      measurements: measurementsOf(success, frozen.dimsCm),
      evaluation: evaluationSummaryOf(success, assets.map((asset) => asset.digest)),
    };
    return { candidate };
  });
  try {
    await integration.callbacks.registerCandidate(
      `${context.job.id}:register-candidate`,
      prepared.candidate,
    );
  } catch (error) {
    throw new JobExecutionError({
      code: 'MODEL_VALIDATION_FAILED',
      message: error instanceof Error ? error.message.slice(0, 300) : '候选 revision 登记失败',
      retryable: false,
      stage: 'drafting',
      cause: error,
    });
  }
  await markExecutionRunDone(deps, context, run, prepared.candidate.contentDigest);
  return {
    result: {
      waitingHuman: false,
      modelId: binding.modelId,
      modelRunId: binding.modelRunId,
      contentDigest: prepared.candidate.contentDigest,
    },
  };
}

/** 把执行侧生产 Run 从 waiting_human 收束为 done（模型库 Run 已成功；无候选确认闸门）。 */
async function markExecutionRunDone(
  deps: ClayGenerationJobDeps,
  context: JobHandlerContext,
  run: RunRow,
  contentDigest: string,
): Promise<void> {
  await context.withTransaction(async (tx) => {
    const checkpointer = deps.runs.clearCheckpoint;
    if (run.status === 'running') {
      await deps.runs.requestHumanGate(tx as SystemTx, run.id, {
        reason: 'model_action',
        checkpoint: { stage: 'done', contentDigest },
        data: { modelLibrary: true, contentDigest },
      });
    }
    const resolve = deps.runs.resolveHumanGate;
    if (resolve !== undefined) {
      await resolve(tx as SystemTx, run.id, { decision: 'approved', needsContinue: false });
    } else if (checkpointer !== undefined) {
      // 缺少闸门收敛端口时保持等待态并清理检查点正文：模型库 Run 已成功，不阻塞 Worker。
      await checkpointer(tx as SystemTx, run.id);
    }
  });
}

/**
 * 等待态收尾：评价阻断/检查未完成时保留执行工作区，仅结束本次任务（模型库 Run 保持 running）。
 *
 * @param deps 生成依赖。
 * @param context Worker 任务上下文。
 * @param run 执行侧生产 Run。
 * @param result authoring 等待结果。
 * @returns 任务结果（`waitingHuman=true`）。
 */
export async function handleModelLibraryWaiting(
  deps: ClayGenerationJobDeps,
  context: JobHandlerContext,
  run: RunRow,
  result: ClayAuthoringWaiting,
): Promise<JobHandlerResult> {
  return handleAuthoringWaiting(deps, context, run, result);
}

/**
 * 失败/取消收尾：先回调模型库 `failRun`，再收敛执行侧 Run 并抛出任务错误。
 *
 * @param deps 生成依赖。
 * @param context Worker 任务上下文。
 * @param run 执行侧生产 Run。
 * @param binding 模型库 Run 绑定。
 * @param options 失败/取消摘要（与 {@link failClayJob} 一致）。
 * @returns 不返回（抛 `JobExecutionError`）。
 */
export async function failModelLibraryJob(
  deps: ClayGenerationJobDeps,
  context: JobHandlerContext,
  run: RunRow,
  binding: ModelLibraryRunBinding,
  options: Parameters<typeof failClayJob>[3],
): Promise<never> {
  const integration = deps.modelLibrary;
  if (integration !== undefined) {
    try {
      await integration.callbacks.failRun(`${context.job.id}:fail`, {
        modelRunId: binding.modelRunId,
        cancelled: options.canceled === true,
        errorCode: options.code.slice(0, 64),
        errorSummary: options.message.slice(0, 2_000),
      });
    } catch (error) {
      context.logger.error(
        { err: error, modelRunId: binding.modelRunId, code: options.code },
        '模型库 Run 失败回调未完成（执行侧仍按任务终态收敛）',
      );
    }
  }
  return failClayJob(deps, context, run, options);
}

/**
 * 任务异常上报：把执行侧异常/取消信号同步为模型库 Run 终态（handler catch 调用，不抛错）。
 *
 * @param deps 生成依赖。
 * @param context Worker 任务上下文。
 * @param error handler 捕获的异常。
 */
export async function reportModelLibraryJobFailure(
  deps: ClayGenerationJobDeps,
  context: JobHandlerContext,
  error: unknown,
): Promise<void> {
  const integration = deps.modelLibrary;
  if (integration === undefined) {
    return;
  }
  try {
    const binding = await resolveBindingOfJob(deps, context);
    if (binding === null) {
      return;
    }
    const cancelled =
      error instanceof JobCanceledSignal ||
      (error instanceof JobExecutionError && error.code === 'MODEL_CANCELED');
    const code = error instanceof JobExecutionError ? error.code : 'CLAY_JOB_FAILED';
    const message = error instanceof Error ? error.message : '内容链任务异常';
    await integration.callbacks.failRun(`${context.job.id}:report`, {
      modelRunId: binding.modelRunId,
      cancelled,
      errorCode: code.slice(0, 64),
      errorSummary: message.slice(0, 2_000),
    });
  } catch (callbackError) {
    context.logger.error({ err: callbackError, jobId: context.job.id }, '模型库 Run 异常回调失败');
  }
}

/** 由任务反查模型库 Run 绑定（生成任务按 job 反查 Run；命令任务读取载荷 runId）。 */
async function resolveBindingOfJob(
  deps: ClayGenerationJobDeps,
  context: JobHandlerContext,
): Promise<ModelLibraryRunBinding | null> {
  const payload = context.job.payload;
  const commandRunId =
    typeof payload === 'object' && payload !== null && !Array.isArray(payload)
      ? (payload as Record<string, unknown>)['runId']
      : undefined;
  const run =
    typeof commandRunId === 'string'
      ? await deps.runs.getById?.(commandRunId)
      : await deps.runs.getByJobId(context.job.id);
  if (run === null || run === undefined) {
    return null;
  }
  return readModelLibraryRunBinding(run.input);
}

/**
 * 取消命令：把模型库取消请求收敛到执行侧（等待/排队直接取消清理，运行中登记任务取消请求）。
 *
 * @remarks 模型库生成不写旧 `model_workspaces`；只有等待态发起继续/重试检查后才会存在内容链恢复用的
 * 临时桥接行（`model_id=NULL`），此处与其他终态清理路径一样做幂等回收，不会写旧 `clay_models` 关联。
 * @param deps 生成依赖。
 * @param context Worker 任务上下文。
 * @param payload 取消命令载荷（`command='cancel'`）。
 * @returns 任务结果。
 * @throws {@link JobExecutionError} 缺少模型库端口或执行绑定异常时抛出。
 */
export async function executeModelLibraryCancelCommand(
  deps: ClayGenerationJobDeps,
  context: JobHandlerContext,
  payload: ClayRunCommandJobPayload,
): Promise<JobHandlerResult> {
  const integration = requireIntegration(deps);
  const run =
    deps.runs.getByIdForUpdate !== undefined
      ? await context.withTransaction((tx) => deps.runs.getByIdForUpdate!(tx, payload.runId))
      : ((await deps.runs.getById?.(payload.runId)) ?? null);
  const modelRunId = payload.modelRunId;
  if (modelRunId === null) {
    throw new JobExecutionError({
      code: 'CLAY_PAYLOAD_INVALID',
      message: '取消命令缺少模型库 Run id',
      retryable: false,
    });
  }
  const reportCancelled = async (cancelled: boolean, code: string | null, summary: string | null) => {
    await integration.callbacks.failRun(`${context.job.id}:cancel`, {
      modelRunId,
      cancelled,
      errorCode: code,
      errorSummary: summary,
    });
  };
  if (run === null) {
    await reportCancelled(true, null, null);
    return { result: { canceled: true, replayed: true } };
  }
  if (run.status === 'done' || run.status === 'failed' || run.status === 'canceled') {
    await reportCancelled(
      run.status === 'canceled',
      run.status === 'failed' ? (run.error?.code ?? 'MODEL_GENERATION_FAILED') : null,
      run.status === 'failed' ? (run.error?.message ?? '内容链执行失败') : null,
    );
    return { result: { canceled: true, replayed: true } };
  }
  if (run.status === 'waiting_human' || run.status === 'queued') {
    await context.withTransaction(async (tx) => {
      const systemTx = tx as SystemTx;
      if (run.status === 'queued' && run.job_id !== null) {
        await markJobCanceled(systemTx, run.job_id, 'queued');
      }
      if (deps.runs.cancelInTransaction !== undefined) {
        await deps.runs.cancelInTransaction(systemTx, run.id, 'user_cancel');
      }
      if (deps.workspace !== undefined) {
        await deps.workspace.clear(systemTx, run.id);
      } else {
        await deleteClayWorkspace(systemTx, run.id);
      }
      if (deps.runs.clearCheckpoint !== undefined) {
        await deps.runs.clearCheckpoint(systemTx, run.id);
      }
    });
    await reportCancelled(true, null, null);
    return { result: { canceled: true } };
  }
  // running：登记任务取消请求，由在途执行在检查点/进度上报时响应并结算取消。
  if (run.job_id !== null) {
    await context.withTransaction((tx) => requestJobCancel(tx as SystemTx, run.job_id!));
  }
  return { result: { cancelRequested: true } };
}

/** 断言模型库生成集成已装配。 */
function requireIntegration(deps: ClayGenerationJobDeps): ModelLibraryGenerationIntegration {
  if (deps.modelLibrary === undefined) {
    throw new JobExecutionError({
      code: 'CLAY_MODEL_LIBRARY_PORT_MISSING',
      message: '模型库生成端口未装配（Worker 缺少模型库回调/媒体资产端口）',
      retryable: true,
      stage: 'authoring',
    });
  }
  return deps.modelLibrary;
}
