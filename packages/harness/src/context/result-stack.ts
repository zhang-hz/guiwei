/**
 * 工具结果栈：记录一次 Run 内全部工具结果与 artifact 引用。
 *
 * 职责：为审计、重放与 `tool.result.read` 提供按调用顺序的结果索引；栈内只保留剪枝后的
 * 模型可见 content 与 artifact 引用，canonical value 全量在 artifact 存储，剪枝不改变事实。
 *
 * 权威文档：`docs/architecture/implementation/model-and-ai.md` §3.4「工具契约与结果栈」；
 * 概念边界见 `docs/architecture/backend/ai-harness.md` §10.3「结果栈」。
 *
 * 约束：结果栈是 Run 内内存结构，不跨家庭、不跨 Run；生产 Run 由 `run_steps`/`tool_artifacts`
 * 持久化，本栈不直接依赖数据库。
 *
 * 维护归属：AI Harness 与网关（backend-platform）。
 */
import type { ArtifactRef } from '../contracts/tool.js';

/** 单条工具结果记录。 */
export interface ToolResultEntry {
  /** 工具调用稳定 ID；与 `ToolExecutionContext.callId` 一致。 */
  readonly callId: string;
  /** 工具名。 */
  readonly toolName: string;
  /** 是否成功；失败记录不产生 artifact，但保留结构化错误摘要。 */
  readonly ok: boolean;
  /** 已按工具 retention 剪枝的模型可见 content；失败时为结构化错误 JSON。 */
  readonly content: string;
  /** artifact 引用；失败或未落库为 `null`。 */
  readonly artifact: ArtifactRef | null;
  /** content 相对完整结果被省略的字符数；未剪枝为 0。 */
  readonly omittedChars: number;
  /** 执行耗时，毫秒；含重试。 */
  readonly durationMs: number;
  /** 实际尝试次数。 */
  readonly attempts: number;
  /** 记录时刻（UTC）。 */
  readonly recordedAt: Date;
}

/**
 * 工具结果栈；一次 Run 一个实例。
 *
 * @remarks 工具串行执行，因此追加顺序即模型看到结果的顺序；`rank` 由调用方按执行序维护。
 */
export class ResultStack {
  private readonly entries: ToolResultEntry[] = [];

  /**
   * 追加一条工具结果。
   *
   * @param entry 结果记录；调用方负责保证 `callId` 在同一 Run 内唯一（重复追加直接忽略，防止恢复重放产生重复栈项）。
   * @returns 实际追加返回 `true`；`callId` 已存在返回 `false`。
   */
  public append(entry: ToolResultEntry): boolean {
    if (this.find(entry.callId) !== undefined) {
      return false;
    }
    this.entries.push(entry);
    return true;
  }

  /**
   * 按调用 ID 查找结果。
   *
   * @param callId 工具调用 ID。
   * @returns 命中的记录；不存在返回 `undefined`。
   */
  public find(callId: string): ToolResultEntry | undefined {
    return this.entries.find((entry) => entry.callId === callId);
  }

  /**
   * 按调用 ID 替换结果（恢复场景幂等重放使用）。
   *
   * @param entry 新记录；`callId` 必须已存在。
   * @returns 替换成功返回 `true`；不存在返回 `false`。
   */
  public replace(entry: ToolResultEntry): boolean {
    const index = this.entries.findIndex((candidate) => candidate.callId === entry.callId);
    if (index < 0) {
      return false;
    }
    this.entries[index] = entry;
    return true;
  }

  /** 按执行顺序返回只读结果列表。 */
  public all(): readonly ToolResultEntry[] {
    return this.entries;
  }

  /** 结果数量。 */
  public get size(): number {
    return this.entries.length;
  }

  /** 提取全部 artifact 引用；用于检查点与审计。 */
  public artifactRefs(): readonly ArtifactRef[] {
    return this.entries.flatMap((entry) => (entry.artifact === null ? [] : [entry.artifact]));
  }

  /** 清空结果栈；Run 结束时释放引用。 */
  public clear(): void {
    this.entries.length = 0;
  }
}
