/**
 * Harness 端口：存储、产物、时钟/ID、用量与外部闸门。
 *
 * 职责：把 Harness 内核与 PostgreSQL、HTTP、日志系统解耦——内核只依赖这些最小端口，
 * Host（API/Worker）提供实现；运行时 Run 只写 `runs` 摘要，生产 Run 额外写检查点与 `run_steps`。
 *
 * 权威文档：`docs/architecture/backend/ai-harness.md` §5「Harness 组件」（内部端口保持最少：LLM、Store、
 * ToolRegistry、Clock/IDs）；`docs/architecture/implementation/model-and-ai.md` §3.2「包与依赖方向」。
 *
 * 约束：
 * - 端口实现不得把 Provider 密钥、Prompt 全文、照片字节写入 `runs`/`run_steps`/日志。
 * - 存储端口以参数对象交互，Host 可用事务包裹（生产 Run 与 `jobs` 同事务创建由 Host 负责）。
 * - 本包不依赖 `pg`、Fastify、pino 或任何领域模块。
 *
 * 维护归属：AI Harness 与网关（backend-platform）。
 */
import type { AiUsageRecord } from './call.js';
import type {
  RunCheckpoint,
  RunRecordInput,
  RunRecordPatch,
  RunStatusSnapshot,
  RunStepRecord,
} from './run.js';
import type { ArtifactRef } from './tool.js';
import type { AiCapability } from '@guiwei/shared';
import type { JsonValue } from '../schema/json-schema.js';

/** 可注入时钟；测试用固定时钟保证超时/熔断/预算是确定性的。 */
export interface Clock {
  /** 返回当前时刻（UTC）。 */
  now(): Date;
}

/** 可注入 ID 生成器；生产使用 UUID/ULID，测试使用可预测序列。 */
export interface IdGenerator {
  /**
   * 生成唯一 ID。
   *
   * @param prefix 可选前缀（如 `run_`）；由调用方决定语义。
   * @returns 全局唯一字符串。
   */
  next(prefix?: string): string;
}

/**
 * Run 存储端口。
 *
 * @remarks 运行时 Run 只调用 `createRun` 与 `updateRun`；生产 Run 额外调用 `saveCheckpoint`、
 * `loadCheckpoint` 与 `appendStep`。Host 可用 UoW 事务包裹多个调用。
 */
export interface RunStore {
  /** 创建 Run 记录；生产 Run 由 Host 与 `jobs` 同事务调用。 */
  createRun(record: RunRecordInput): Promise<void>;
  /** 读取 Run 当前状态；不存在返回 `null`。 */
  loadRun(runId: string): Promise<RunStatusSnapshot | null>;
  /** 更新 Run 状态与摘要；终态必须带 `finishedAt`。 */
  updateRun(runId: string, patch: RunRecordPatch): Promise<void>;
  /** 保存生产 Run 检查点（覆盖写；同一 Run 只有一个当前检查点）。 */
  saveCheckpoint(checkpoint: RunCheckpoint): Promise<void>;
  /** 读取生产 Run 检查点；不存在返回 `null`。 */
  loadCheckpoint(runId: string): Promise<RunCheckpoint | null>;
  /** 追加生产 Run 步骤；运行时 Run 不得调用。 */
  appendStep(step: RunStepRecord): Promise<void>;
}

/** 工具产物写入参数；canonical value 与完整 content 全量落库/文件。 */
export interface ArtifactWrite {
  /** 所属 Run ID。 */
  readonly runId: string;
  /** 产生该结果的工具名。 */
  readonly toolName: string;
  /** 工具调用 ID。 */
  readonly callId: string;
  /** canonical value 全量。 */
  readonly canonicalValue: JsonValue;
  /** 工具 `render` 的完整 content（未剪枝）。 */
  readonly renderedContent: string;
  /** 写入时刻（UTC）。 */
  readonly createdAt: Date;
}

/** 已存储的工具产物。 */
export interface StoredArtifact {
  /** 产物引用。 */
  readonly ref: ArtifactRef;
  /** 所属 Run ID。 */
  readonly runId: string;
  /** canonical value 全量。 */
  readonly canonicalValue: JsonValue;
  /** 完整 content。 */
  readonly renderedContent: string;
  /** 写入时刻（UTC）。 */
  readonly createdAt: Date;
}

/**
 * 工具产物存储端口。
 *
 * @remarks 全量 canonical value 与格式化大结果必须落 `tool_artifacts` 一类的持久存储；
 * 上下文中只保留剪枝后的 content 与 `artifactId` 引用。按保留期清理由 Host 负责。
 */
export interface ArtifactStore {
  /** 写入产物并返回引用；ID 由实现生成。 */
  put(write: ArtifactWrite): Promise<ArtifactRef>;
  /** 按 artifact ID 读取；不存在返回 `null`（可由 `tool.result.read` 转为结构化错误）。 */
  get(artifactId: string): Promise<StoredArtifact | null>;
}

/**
 * 用量记录端口；每次 Provider 尝试记录一行，落 `ai_usage`。
 *
 * @remarks 实现必须保证记录中不含正文与密钥；缓存命中记 `status='ok'` 且成本为 0。
 */
export interface UsageSink {
  /** 记录一次调用尝试；失败记录同样写入（不计供应商成本但计尝试指标）。 */
  record(record: AiUsageRecord): Promise<void>;
}

/**
 * 部署级 kill switch 端口。
 *
 * @remarks 打开后立即停止新的外发调用；在途请求由超时结束。运行时降级、生产任务暂停由 Host 处理。
 */
export interface KillSwitch {
  /** 是否已停止新的 Provider 外发。 */
  isKilled(): boolean;
}

/** 限流判定结果。 */
export interface RateLimitDecision {
  /** 是否允许该次调用。 */
  readonly allowed: boolean;
  /** 被拒绝时建议的重试等待，毫秒；省略表示不提供建议。 */
  readonly retryAfterMs?: number;
}

/**
 * 速率限制端口；按家庭/能力/成员预占，防止超卖。
 *
 * @remarks 超限时网关返回 `rate_limited` 分类，不调用 Provider、不计供应商成本。
 */
export interface RateLimiter {
  /**
   * 检查并预占一次调用额度。
   *
   * @param request 能力、Run ID 与家庭作用域（系统级为 `null`）。
   * @returns 允许或拒绝（含可选重试等待）。
   */
  check(request: {
    readonly capability: AiCapability;
    readonly runId: string;
    readonly familyId: string | null;
  }): RateLimitDecision;
}
