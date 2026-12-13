/**
 * Clay 生成任务执行依赖：端口/类型、job 载荷与 `runs.input` 读取、编译端口适配、默认端口工厂。
 *
 * 职责：为 `generation-job.ts` 提供可注入依赖与纯读取/适配逻辑；不执行编排（编排在同目录
 * `generation-job.ts`）。本文件保持与 DB/网络无关（除类型与纯函数），便于单测。
 *
 * 权威设计：`implementation/06-generation-ai.md` §1/§3；`implementation/10-i2-integration-plan.md` §3.1。
 */
import type { ClayGenerateModelRequest, ClayHashHex, ClayVersionVector } from '@guiwei/shared';
import {
  CLAY_COMPILER_VERSION,
  CLAY_IR_VERSION,
  CLAY_KIT_VERSION,
  SANDBOX_VERSION,
} from '@guiwei/shared';

import type { SqlExecutor } from '../../db/query.js';
import type { SystemTx } from '../../db/uow.js';
import { JobExecutionError } from '../../jobs/errors.js';
import type { RunErrorInfo, RunRow } from '../../runs/types.js';

import {
  ClayAuthoringError,
  type ClayAuthorModelPort,
  type ClayCompileFailure as AuthoringCompileFailure,
  type ClayCompileIssue as AuthoringCompileIssue,
  type ClayCompilePort as AuthoringCompilePort,
  type ClayCompileResult as AuthoringCompileResult,
  type ClayCompileSuccess as AuthoringCompileSuccess,
  type ClayEvaluationPort,
  type ClayRenderPort,
  type ClayRunCheckpoint,
} from './authoring/index.js';
import {
  CLAY_AUTHOR_PROFILE_ID,
  CLAY_AUTHOR_PROFILE_VERSION,
  CLAY_AUTHOR_PROMPT_VERSION,
  CLAY_EVALUATION_OUTPUT_SCHEMA_VERSION,
  CLAY_EVALUATION_PROMPT_VERSION,
  CLAY_EVALUATION_RUBRIC_VERSION,
} from './authoring/profile.js';
import { hashTargetSnapshot } from './authoring/evaluation.js';
import { isClayDomainError } from './errors.js';
import { assertFrozenRequest, type ClayGenerationFrozenRequest, type ClayGenerationJobPayload } from './generation-request.js';
import type { ModelLibraryGenerationIntegration } from './generation-model-library.js';
import type { ClayRevisionService } from './revision-service.js';
import type { ClayWorkspaceStatus } from './run-commands.js';
import { canonicalJsonString, type ClayCompilePort } from './types.js';

/** 生成任务阶段进度表（job stage → 百分比/文案）。 */
export const CLAY_GENERATION_STAGE_PROGRESS: Readonly<Record<string, { readonly progress: number; readonly message: string }>> =
  Object.freeze({
    authoring: { progress: 10, message: 'AI 创作受限 Clay 源码' },
    validating: { progress: 30, message: '校验源码（AST/白名单/结构）' },
    compiling: { progress: 45, message: '编译 Clay Scene IR v2' },
    rendering: { progress: 60, message: '渲染五视图与图像身份' },
    reviewing: { progress: 75, message: '九维评价（阻断/检查未完成）' },
    drafting: { progress: 85, message: '写入候选 revision' },
    awaiting_preview: { progress: 95, message: '等待家庭预览确认' },
    awaiting_approval: { progress: 95, message: '等待部署级人工审批' },
    done: { progress: 100, message: '生成完成' },
  });

/** 评价证据摘要（写入候选 revision 评价摘要的最小结构）。 */
export interface ClayGenerationReviewEvidenceInput {
  /** 是否不可用（Provider 缺失/超时/图片/输出非法）。 */
  readonly unavailable: boolean;
  /** 评价结论（可用时）。 */
  readonly decision?: 'approved' | 'changes_requested' | 'rejected';
  /** 综合评分 0–1（可用时）。 */
  readonly score?: number;
  /** 结构化问题（可用时）。 */
  readonly issues?: readonly string[];
  /** 关键缺陷（不可抵消）。 */
  readonly criticalDefects?: readonly { readonly kind: string; readonly message: string }[];
  /** 备注（可用时）。 */
  readonly notes?: string;
  /** 调用版本（可用时）。 */
  readonly callVersion?: string;
  /** 目标快照/内容/图片/规则证据身份。 */
  readonly evidence?: Readonly<Record<string, unknown>>;
}

/** 执行上下文（按 job/run 构造端口所需的运行期信息）。 */
export interface ClayGenerationExecContext {
  /** 生产 Run id（Harness 调用版本/审计）。 */
  readonly runId: string;
  /** 家庭 id（系统任务为 null）。 */
  readonly familyId: string | null;
  /** 取消信号（端口长耗时协作检查）。 */
  readonly signal: AbortSignal;
  /** 目标模型 id（已知；create 模式为提交时创建的模型）。 */
  readonly modelId?: string | null;
  /** revision 提示：create=1，instruction/source=baseRevision+1（仅用于 authoring 资产 meta/审计）。 */
  readonly revisionHint?: number;
}

/**
 * Worker 执行依赖（组合根注入；测试用 fake）。
 */
export interface ClayGenerationJobDeps {
  /** 编译端口（`createClayCompilerPort()` 或 fake）。 */
  readonly compiler: ClayCompilePort;
  /** revision 服务（落 revision/读最新基线）。 */
  readonly revisions: Pick<ClayRevisionService, 'createFromCompiled' | 'list'>;
  /** Run 服务子集（检查点/步骤/闸门/失败）。 */
  readonly runs: {
    getByJobId(jobId: string): Promise<RunRow | null>;
    markRunning(runId: string): Promise<unknown>;
    saveCheckpoint(tx: SystemTx, runId: string, checkpoint: Readonly<Record<string, unknown>>): Promise<unknown>;
    appendStep(
      tx: SystemTx,
      runId: string,
      input: { readonly type: 'model' | 'tool' | 'human' | 'stage'; readonly data: Readonly<Record<string, unknown>> },
    ): Promise<number>;
    requestHumanGate(
      tx: SystemTx,
      runId: string,
      input: {
        readonly reason: 'family_preview' | 'human_approval' | 'sampling_review' | 'model_action';
        readonly checkpoint?: Readonly<Record<string, unknown>>;
        readonly data?: Readonly<Record<string, unknown>>;
      },
    ): Promise<unknown>;
    fail(runId: string, error: RunErrorInfo): Promise<unknown>;
    /** 取消 Run（继续/检查任务收到取消信号时；生产注入）。 */
    cancel?(runId: string): Promise<unknown>;
    /** 读取 Run（continue/check 任务按 runId 恢复；生产注入）。 */
    getById?(runId: string): Promise<RunRow | null>;
    /** 把 Run 关联到新任务（continue/check；生产注入）。 */
    attachJob?(tx: SystemTx, runId: string, jobId: string): Promise<unknown>;
    /** 清空检查点正文（终态清理；生产注入）。 */
    clearCheckpoint?(tx: SystemTx, runId: string): Promise<unknown>;
    /** 加锁读取 Run（取消命令守卫；生产注入）。 */
    getByIdForUpdate?(tx: SystemTx, runId: string): Promise<RunRow | null>;
    /** 在调用方事务内取消 Run（取消命令直接收敛等待/排队态；生产注入）。 */
    cancelInTransaction?(tx: SystemTx, runId: string, reason: string): Promise<unknown>;
    /** 解析人工闸门并迁移 Run 状态（模型库生成成功后把执行 Run 收束为 done；生产注入）。 */
    resolveHumanGate?(
      tx: SystemTx,
      runId: string,
      input: { readonly decision: 'approved'; readonly needsContinue: false },
    ): Promise<unknown>;
  };
  /**
   * 工作区持久化端口（生产组合根注入；缺省时 AI 路径显式失败，不静默跳过）。
   *
   * @remarks 生成任务要求该端口存在；单元测试可注入内存实现。
   */
  readonly workspace?: {
    read(executor: SqlExecutor, runId: string): Promise<unknown>;
    mirror(
      tx: SystemTx,
      runId: string,
      checkpoint: ClayRunCheckpoint,
      status?: ClayWorkspaceStatus,
    ): Promise<unknown>;
    update(
      tx: SystemTx,
      runId: string,
      patch: {
        readonly status?: ClayWorkspaceStatus;
        readonly revision?: number | null;
        readonly score?: number | null;
        readonly stopReason?: string | null;
      },
    ): Promise<unknown>;
    clear(tx: SystemTx, runId: string): Promise<unknown>;
  };
  /** AI 渲染端口（authoring 自检；由 render-job/组合根提供）。 */
  readonly renderer?: ClayRenderPort;
  /**
   * 渲染端口按执行上下文构造（生产用：authoring 渲染适配器需要 runId/familyId/signal）。
   *
   * @remarks 与 `renderer` 二选一；`renderer` 优先（测试/静态装配）。
   */
  readonly rendererFactory?: (context: ClayGenerationExecContext) => ClayRenderPort;
  /** 模型候选端口（Harness Provider 适配；06/07 章组合根提供）。 */
  readonly model?: ClayAuthorModelPort;
  /**
   * 模型候选端口按执行上下文构造（生产用：Provider 调用需要 runId/familyId/signal）。
   *
   * @remarks 与 `model` 二选一；`model` 优先（测试/静态装配）。
   */
  readonly modelFactory?: (context: ClayGenerationExecContext) => ClayAuthorModelPort;
  /** 九维评价端口（`review-port.ts`；缺省=不可用证据，不判失败、不绕过）。 */
  readonly evaluation?: ClayEvaluationPort;
  /**
   * 九维评价端口按执行上下文构造（生产用；需要 runId/familyId/signal）。
   *
   * @remarks 与 `evaluation` 二选一；两者都缺省时使用不可用端口（检查未完成）。
   */
  readonly evaluationFactory?: (context: {
    readonly runId: string;
    readonly familyId: string | null;
    readonly signal: AbortSignal;
  }) => ClayEvaluationPort;
  /**
   * 模型库生成集成（Worker 组合根注入）：模型库 Run 绑定存在时，生成收尾改为登记候选 revision 并
   * 回调模型库 Run 状态；缺省时只处理 legacy 内容链 Run（模型库 Run 显式失败，不静默降级）。
   */
  readonly modelLibrary?: ModelLibraryGenerationIntegration;
  /** id 生成器（测试注入确定性 id）。 */
  readonly newId?: () => string;
}

/** 缺省评价端口：显式不可用（检查未完成，不伪造通过、不判失败）。 */
export function unavailableClayEvaluationPort(): ClayEvaluationPort {
  return {
    async evaluate(request) {
      return {
        available: false,
        diagnostics: {
          code: 'evaluation_unavailable',
          message: '九维评价端口未接线（等待 review-port 注入）',
          retryable: false,
        },
        evidence: {
          status: 'unavailable',
          rubricVersion: CLAY_EVALUATION_RUBRIC_VERSION,
          promptVersion: CLAY_EVALUATION_PROMPT_VERSION,
          outputSchemaVersion: CLAY_EVALUATION_OUTPUT_SCHEMA_VERSION,
          callVersion: null,
          providerId: null,
          model: null,
          targetSnapshotHash: hashTargetSnapshot(request.target),
          sourceHash: request.sourceHash,
          irHash: request.irHash,
          imageIdentity: request.imageIdentity,
          revision: request.revision ?? null,
          generatedAt: new Date().toISOString(),
          attempt: request.attempt ?? 0,
          unavailableCode: 'evaluation_unavailable',
        },
      };
    },
  };
}

/** 读取并校验 job payload（`clay.generate`）。 */
export function readClayGenerationJobPayload(value: unknown): ClayGenerationJobPayload {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new JobExecutionError({ code: 'CLAY_PAYLOAD_INVALID', message: 'clay.generate payload 为空', retryable: false });
  }
  const record = value as Record<string, unknown>;
  const mode = record['mode'];
  if (mode !== 'create' && mode !== 'instruction') {
    throw new JobExecutionError({ code: 'CLAY_PAYLOAD_INVALID', message: 'payload.mode 非法', retryable: false });
  }
  const inputHash = record['inputHash'];
  if (typeof inputHash !== 'string' || inputHash.length === 0) {
    throw new JobExecutionError({ code: 'CLAY_PAYLOAD_INVALID', message: 'payload.inputHash 非法', retryable: false });
  }
  const entryId = record['entryId'];
  if (entryId !== null && entryId !== undefined && typeof entryId !== 'string') {
    throw new JobExecutionError({ code: 'CLAY_PAYLOAD_INVALID', message: 'payload.entryId 非法', retryable: false });
  }
  const baseRevision = record['baseRevision'];
  if (baseRevision !== null && baseRevision !== undefined && typeof baseRevision !== 'number') {
    throw new JobExecutionError({ code: 'CLAY_PAYLOAD_INVALID', message: 'payload.baseRevision 非法', retryable: false });
  }
  return {
    mode,
    entryId: typeof entryId === 'string' ? entryId : null,
    inputHash,
    baseRevision: typeof baseRevision === 'number' ? baseRevision : null,
  };
}

function readStringArray(value: unknown): readonly string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

/** 读取 `runs.input` 冻结请求（执行期唯一事实来源；job payload 不放正文）。 */
export function readFrozenGenerationRequest(value: unknown): ClayGenerationFrozenRequest {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new JobExecutionError({ code: 'CLAY_PAYLOAD_INVALID', message: 'Run 冻结请求缺失', retryable: false });
  }
  const record = value as Record<string, unknown>;
  const familyId = typeof record['familyId'] === 'string' ? record['familyId'] : null;
  const rawScope = record['scope'];
  const scope =
    rawScope === 'system' || rawScope === 'family'
      ? rawScope
      : familyId === null
        ? ('system' as const)
        : ('family' as const);
  const frozen: ClayGenerationFrozenRequest = {
    mode: record['mode'] as ClayGenerationFrozenRequest['mode'],
    scope,
    familyId,
    modelId: typeof record['modelId'] === 'string' ? record['modelId'] : null,
    entryId: typeof record['entryId'] === 'string' ? record['entryId'] : null,
    request: record['request'] as ClayGenerateModelRequest,
    name: record['name'] as string,
    category: record['category'] as string,
    referenceFileIds: readStringArray(record['referenceFileIds']),
    shapeHints: readStringArray(record['shapeHints']),
    instruction: typeof record['instruction'] === 'string' ? record['instruction'] : null,
    source: typeof record['source'] === 'string' ? record['source'] : null,
    baseRevision: typeof record['baseRevision'] === 'number' ? record['baseRevision'] : null,
    color: typeof record['color'] === 'string' ? record['color'] : '#D8C7B2',
    dimsCm: Array.isArray(record['dimsCm']) && record['dimsCm'].length === 3
      ? (record['dimsCm'] as unknown as readonly [number, number, number])
      : [20, 20, 20],
    seed: typeof record['seed'] === 'number' ? record['seed'] : 1,
    inputHash: typeof record['inputHash'] === 'string' ? record['inputHash'] : '',
  };
  try {
    assertFrozenRequest(frozen);
  } catch (error) {
    throw new JobExecutionError({
      code: 'CLAY_PAYLOAD_INVALID',
      message: isClayDomainError(error) ? error.detail : 'Run 冻结请求非法',
      retryable: false,
    });
  }
  if (frozen.modelId === null) {
    throw new JobExecutionError({ code: 'CLAY_PAYLOAD_INVALID', message: 'Run 冻结请求缺少 modelId', retryable: false });
  }
  return frozen;
}

/** 共享默认版本向量（失败路径审计/错误结果）。 */
export function defaultClayVersionVector(): ClayVersionVector {
  return {
    kitVersion: CLAY_KIT_VERSION,
    clayIrVersion: CLAY_IR_VERSION,
    compilerVersion: CLAY_COMPILER_VERSION,
    sandboxVersion: SANDBOX_VERSION,
    qualityProfile: 'standard',
  };
}

/** 把后端编译器结果适配为 authoring 端口结果。 */
export function adaptClayCompilePort(compiler: ClayCompilePort): AuthoringCompilePort {
  return {
    async compile(input): Promise<AuthoringCompileResult> {
      const outcome = await compiler.compile({
        source: input.source,
        color: input.color ?? '#D8C7B2',
        dimsCm: input.size ?? [20, 20, 20],
        seed: input.seed ?? 1,
        ...(input.signal === undefined ? {} : { signal: input.signal }),
        expected: {
          kitVersion: CLAY_KIT_VERSION,
          irVersion: CLAY_IR_VERSION,
          compilerVersion: CLAY_COMPILER_VERSION,
          sandboxVersion: SANDBOX_VERSION,
        },
      });
      if (!outcome.ok) {
        const issues: AuthoringCompileIssue[] = outcome.issues.map((issue) => ({
          severity: issue.severity,
          code: issue.code,
          path: issue.path,
          message: issue.message,
          ...(issue.hint === undefined ? {} : { hint: issue.hint }),
        }));
        const stageMap = { lint: 'lint', eval: 'eval', normalize: 'normalize', guards: 'gates' } as const;
        const failure: AuthoringCompileFailure = {
          ok: false,
          stage: stageMap[outcome.stage],
          issues,
          versions: defaultClayVersionVector(),
        };
        return failure;
      }
      const payload = outcome.result;
      const success: AuthoringCompileSuccess = {
        ok: true,
        stage: 'done',
        issues: [],
        ir: payload.ir,
        irJson: canonicalJsonString(payload.ir),
        sourceHash: payload.sourceHash as ClayHashHex,
        irHash: payload.irHash as ClayHashHex,
        stats: {
          nodes: payload.stats.nodes,
          parts: payload.stats.parts,
          triangles: payload.stats.triangles,
          ...(payload.stats.irBytes === undefined ? {} : { irBytes: payload.stats.irBytes }),
          ...(payload.stats.sourceBytes === undefined ? {} : { sourceBytes: payload.stats.sourceBytes }),
        },
        versions: payload.versions,
      };
      return success;
    },
  };
}

/**
 * 创建生成 job 执行依赖（组合根用；测试可直接构造 `ClayGenerationJobDeps`）。
 *
 * @param options 编译/渲染/模型/审查端口与可选覆盖。
 * @returns 可直接传给 `executeClayGenerateJob` 的依赖。
 */
export function createClayGenerationJobDeps(options: {
  readonly compiler: ClayCompilePort;
  readonly revisions: ClayGenerationJobDeps['revisions'];
  readonly runs: ClayGenerationJobDeps['runs'];
  readonly renderer?: ClayRenderPort;
  readonly rendererFactory?: ClayGenerationJobDeps['rendererFactory'];
  readonly model?: ClayAuthorModelPort;
  readonly modelFactory?: ClayGenerationJobDeps['modelFactory'];
  readonly evaluation?: ClayEvaluationPort;
  readonly evaluationFactory?: ClayGenerationJobDeps['evaluationFactory'];
  readonly workspace: NonNullable<ClayGenerationJobDeps['workspace']>;
  readonly modelLibrary?: ClayGenerationJobDeps['modelLibrary'];
  readonly newId?: () => string;
}): ClayGenerationJobDeps {
  return {
    workspace: options.workspace,
    compiler: options.compiler,
    revisions: options.revisions,
    runs: options.runs,
    ...(options.renderer === undefined ? {} : { renderer: options.renderer }),
    ...(options.model === undefined ? {} : { model: options.model }),
    ...(options.evaluation === undefined ? {} : { evaluation: options.evaluation }),
    ...(options.evaluationFactory === undefined ? {} : { evaluationFactory: options.evaluationFactory }),
    ...(options.rendererFactory === undefined ? {} : { rendererFactory: options.rendererFactory }),
    ...(options.modelFactory === undefined ? {} : { modelFactory: options.modelFactory }),
    ...(options.modelLibrary === undefined ? {} : { modelLibrary: options.modelLibrary }),
    ...(options.newId === undefined ? {} : { newId: options.newId }),
  };
}

/** 生成 Profile 标识（审计/组装根共用）。 */
export const CLAY_GENERATION_PROFILE_BINDING = Object.freeze({
  profileId: CLAY_AUTHOR_PROFILE_ID,
  profileVersion: CLAY_AUTHOR_PROFILE_VERSION,
  promptVersion: CLAY_AUTHOR_PROMPT_VERSION,
});

/** 草稿端口错误类型（兼容导出）。 */
export { ClayAuthoringError };
