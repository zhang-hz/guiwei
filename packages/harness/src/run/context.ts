/**
 * Run 执行上下文：一次执行切片的状态容器与检查点构造。
 *
 * 职责：把 Run 规格、Profile 快照、会话、预算、结果栈与阶段数据收拢为一个可变上下文；
 * 提供检查点构造，保证恢复所需状态最小化且不携带照片字节、Provider 原始响应。
 *
 * 权威文档：`docs/architecture/implementation/model-and-ai.md` §3.5「Run 生命周期」、
 * §4.2「阶段、产物与检查点」。
 *
 * 约束：
 * - 会话按 Run 独立；跨模型只交接固化产物/摘要（本上下文不跨 Run 共享）。
 * - 检查点不保存多模态分片（图片字节），恢复时由 Host 按媒体保留策略重新装配。
 *
 * 维护归属：AI Harness 与网关（backend-platform）。
 */
import type { LlmGateway } from '../providers/contracts.js';
import type { LlmMessage } from '../contracts/call.js';
import type { ArtifactStore, Clock, IdGenerator, RunStore } from '../contracts/ports.js';
import type { JsonValue } from '../schema/json-schema.js';
import type {
  ArtifactRef,
  HarnessHost,
  ToolDefinition,
} from '../contracts/tool.js';
import type { ProfileSnapshot } from '../contracts/profile.js';
import type {
  EngineCheckpointState,
  HumanGateState,
  RunCheckpoint,
  RunSpec,
  RunUsage,
  StageCheckpointData,
} from '../contracts/run.js';
import { EMPTY_RUN_USAGE } from '../contracts/run.js';
import type { RunKind } from '@guiwei/shared';
import type { ToolResultPrunePolicy } from '../context/prune.js';
import { ResultStack } from '../context/result-stack.js';import type { ProfileRegistry } from '../profiles/profile-registry.js';
import type { ToolRegistry } from '../tools/tool-registry.js';
import type { ToolExecutor } from '../tools/tool-executor.js';
import { RunBudgetTracker } from './budget.js';

/** RunEngine 依赖集合；全部为端口或内核组件，不依赖具体数据库/框架。 */
export interface RunEngineDeps {
  /** 工具注册表。 */
  readonly tools: ToolRegistry;
  /** Profile/Skill 注册表。 */
  readonly profiles: ProfileRegistry;
  /** Provider 网关。 */
  readonly gateway: LlmGateway;
  /** Run 存储端口。 */
  readonly store: RunStore;
  /** 工具产物存储端口。 */
  readonly artifacts: ArtifactStore;
  /** 时钟。 */
  readonly clock: Clock;
  /** ID 生成器。 */
  readonly ids: IdGenerator;
  /** 工具执行器。 */
  readonly executor: ToolExecutor;
  /** 陈旧工具结果剪枝策略。 */
  readonly prunePolicy: ToolResultPrunePolicy;
}

/** 空业务阶段数据；上层阶段机在模型生产管线中填充。 */
export function createEmptyStageData(): StageCheckpointData {
  return {
    stage: 'harness',
    draftRevision: null,
    contentHash: null,
    validation: null,
    compile: null,
    renders: null,
    reviewId: null,
  };
}

/** 执行上下文初始化参数。 */
export interface ExecutionInit {
  /** Run ID。 */
  readonly runId: string;
  /** Run 类型。 */
  readonly kind: RunKind;
  /** Harness 宿主（由 Profile 决定）。 */
  readonly host: HarnessHost;
  /** 冻结的 Run 规格。 */
  readonly spec: RunSpec;
  /** Profile 快照。 */
  readonly snapshot: ProfileSnapshot;
  /** 可见工具定义（含 `tool.result.read`）。 */
  readonly toolDefs: readonly ToolDefinition[];
  /** 初始会话消息。 */
  readonly messages: readonly LlmMessage[];
  /** 取消控制器。 */
  readonly controller: AbortController;
  /** 当前执行切片的取消信号。 */
  readonly signal: AbortSignal;
  /** 当前执行切片开始时刻（毫秒时间戳）；用于时长预算。 */
  readonly startedAtMs: number;
  /** 恢复时的可选初始状态。 */
  readonly restored?: {
    readonly turnIndex?: number;
    readonly usage?: RunUsage;
    readonly artifactRefs?: readonly ArtifactRef[];
    readonly output?: JsonValue | null;
    readonly outputText?: string | null;
    readonly gate?: HumanGateState | null;
    readonly stage?: StageCheckpointData;
    readonly callVersion?: string | null;
    readonly fallbackUsed?: boolean;
    readonly stepSeq?: number;
    readonly revisionCount?: number;
    readonly repairCount?: number;
  };
}

/**
 * Run 执行上下文；由 RunEngine 在每次执行切片开始时构造。
 *
 * @remarks 可变字段（`turnIndex`/`output`/`gate` 等）只在单线程异步循环内推进；
 * 并发 Run 各自持有独立上下文，不共享会话与结果栈。
 */
export interface RunExecutionContext {
  /** 依赖集合。 */
  readonly deps: RunEngineDeps;
  /** Run ID。 */
  readonly runId: string;
  /** Run 类型。 */
  readonly kind: RunKind;
  /** Harness 宿主。 */
  readonly host: HarnessHost;
  /** 冻结的 Run 规格。 */
  readonly spec: RunSpec;
  /** Profile 快照。 */
  readonly snapshot: ProfileSnapshot;
  /** 可见工具定义。 */
  readonly toolDefs: readonly ToolDefinition[];
  /** 取消控制器。 */
  readonly controller: AbortController;
  /** 取消信号。 */
  readonly signal: AbortSignal;
  /** 会话消息（可变）；每模型独立。 */
  readonly transcript: LlmMessage[];
  /** 预算跟踪器（含累计用量）。 */
  readonly budget: RunBudgetTracker;
  /** 工具产物引用（可变）。 */
  readonly artifactRefs: ArtifactRef[];
  /** 工具结果栈（本执行切片）。 */
  readonly resultStack: ResultStack;
  /** 累计完成的模型回合数。 */
  turnIndex: number;
  /** `run_steps` 序号；仅生产 Run 使用。 */
  stepSeq: number;
  /** 已通过校验的 canonical 输出。 */
  output: JsonValue | null;
  /** 纯文本输出（无输出 schema 时）。 */
  outputText: string | null;
  /** 人工闸门状态。 */
  gate: HumanGateState | null;
  /** 业务阶段数据。 */
  stage: StageCheckpointData;
  /** 最终调用版本。 */
  callVersion: string | null;
  /** 是否使用过回退 Provider。 */
  fallbackUsed: boolean;
}

/**
 * 构造执行上下文。
 *
 * @param deps Harness 依赖。
 * @param init 初始化参数（含恢复状态）。
 * @returns 新的执行上下文。
 */
export function createRunExecutionContext(deps: RunEngineDeps, init: ExecutionInit): RunExecutionContext {
  const restored = init.restored;
  const budget = new RunBudgetTracker(init.spec.budget, restored?.usage ?? EMPTY_RUN_USAGE, init.startedAtMs);
  if (restored?.revisionCount !== undefined || restored?.repairCount !== undefined) {
    budget.restoreCounters(restored.revisionCount ?? 0, restored.repairCount ?? 0);
  }
  return {
    deps,
    runId: init.runId,
    kind: init.kind,
    host: init.host,
    spec: init.spec,
    snapshot: init.snapshot,
    toolDefs: init.toolDefs,
    controller: init.controller,
    signal: init.signal,
    transcript: [...init.messages],
    budget,
    artifactRefs: [...(restored?.artifactRefs ?? [])],
    resultStack: new ResultStack(),
    turnIndex: restored?.turnIndex ?? 0,
    stepSeq: restored?.stepSeq ?? 0,
    output: restored?.output ?? null,
    outputText: restored?.outputText ?? null,
    gate: restored?.gate ?? null,
    stage: restored?.stage ?? createEmptyStageData(),
    callVersion: restored?.callVersion ?? null,
    fallbackUsed: restored?.fallbackUsed ?? false,
  };
}

/** 检查点中会话消息的存储形态：移除多模态分片（照片字节不得入检查点）。 */
function transcriptForCheckpoint(transcript: readonly LlmMessage[]): readonly LlmMessage[] {
  return transcript.map((message) => {
    if (message.parts === undefined || message.parts.length === 0) {
      return message;
    }
    const hasImage = message.parts.some((part) => part.type === 'image');
    const marker = hasImage ? '\n[图片输入未写入检查点，Host 按媒体保留策略恢复]' : '';
    const { parts: _parts, ...rest } = message;
    return { ...rest, content: `${message.content}${marker}` };
  });
}

/**
 * 构造生产 Run 检查点。
 *
 * @param context 执行上下文。
 * @param savedAt 保存时刻（UTC）。
 * @returns 可落 `runs.checkpoint` 的检查点对象。
 */
export function buildRunCheckpoint(context: RunExecutionContext, savedAt: Date): RunCheckpoint {
  const engine: EngineCheckpointState = {
    spec: context.spec,
    transcript: transcriptForCheckpoint(context.transcript),
    turnIndex: context.turnIndex,
    usage: context.budget.snapshotUsage(),
    artifactRefs: [...context.artifactRefs],
    output: context.output,
    outputText: context.outputText,
    revisionCount: context.budget.revisionCount,
    repairCount: context.budget.repairCount,
    loadedSkillIds: context.snapshot.skills.map((skill) => skill.id),
    callVersion: context.callVersion,
    fallbackUsed: context.fallbackUsed,
    stepSeq: context.stepSeq,
  };
  return {
    runId: context.runId,
    engine,
    stage: context.stage,
    gate: context.gate,
    savedAt: savedAt.toISOString(),
  };
}
