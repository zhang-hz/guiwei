/**
 * 内存端口实现：测试与运行时摘要收集使用的确定性实现。
 *
 * 职责：为单元测试、本地集成与运行时 Run 的「只写摘要」提供无数据库的 RunStore/ArtifactStore/UsageSink，
 * 并提供默认时钟与 ID 生成器；生产 Host 用 PostgreSQL 事务实现替换这些端口。
 *
 * 权威文档：`docs/architecture/backend/ai-harness.md` §5「Harness 组件」（端口最少）、
 * `docs/architecture/implementation/model-and-ai.md` §3.5「Run 生命周期」（运行时只写摘要）。
 *
 * 约束：内存实现不持久化、不跨进程；不得在 API/Worker 生产路径替代 PostgreSQL 实现。
 *
 * 维护归属：AI Harness 与网关（backend-platform）。
 */
import { randomUUID } from 'node:crypto';

import type { ArtifactStore, ArtifactWrite, Clock, IdGenerator, RunStore, StoredArtifact, UsageSink } from '../contracts/ports.js';
import type { AiUsageRecord } from '../contracts/call.js';
import type {
  RunCheckpoint,
  RunRecordInput,
  RunRecordPatch,
  RunStatusSnapshot,
  RunStepRecord,
} from '../contracts/run.js';
import type { ArtifactRef } from '../contracts/tool.js';

/** 系统时钟实现；测试应注入固定时钟而不是使用它。 */
export function createSystemClock(): Clock {
  return {
    now: () => new Date(),
  };
}

/** 基于 UUID 的 ID 生成器；测试可注入可预测序列实现。 */
export function createUuidIdGenerator(): IdGenerator {
  return {
    next(prefix?: string): string {
      const id = randomUUID();
      return prefix === undefined ? id : `${prefix}${id}`;
    },
  };
}

/** 固定时钟；测试用 `advance` 推进时间，保证超时/熔断/预算可确定。 */
export class FixedClock implements Clock {
  private currentMs: number;

  /**
   * @param startIso 起始时刻（ISO-8601）；默认 `2026-01-01T00:00:00.000Z`。
   */
  public constructor(startIso = '2026-01-01T00:00:00.000Z') {
    this.currentMs = Date.parse(startIso);
  }

  /** 返回当前时刻。 */
  public now(): Date {
    return new Date(this.currentMs);
  }

  /**
   * 推进时钟。
   *
   * @param deltaMs 推进毫秒数，非负。
   */
  public advance(deltaMs: number): void {
    this.currentMs += deltaMs;
  }
}

/** 递增 ID 生成器；测试断言稳定。 */
export class SequenceIdGenerator implements IdGenerator {
  private counter = 0;

  public constructor(private readonly prefix = 'id_') {}

  /** 返回下一个序列 ID。 */
  public next(prefix?: string): string {
    this.counter += 1;
    const effectivePrefix = prefix ?? this.prefix;
    return `${effectivePrefix}${String(this.counter).padStart(4, '0')}`;
  }
}

/** 内存 Run 存储；同时暴露只读查询供断言。 */
export class MemoryRunStore implements RunStore {
  private readonly runs = new Map<string, RunRecordInput>();
  private readonly statuses = new Map<string, RunRecordInput['status']>();
  private readonly patches = new Map<string, RunRecordPatch[]>();
  private readonly checkpoints = new Map<string, RunCheckpoint>();
  private readonly steps = new Map<string, RunStepRecord[]>();

  /** 创建 Run 记录。 */
  public async createRun(record: RunRecordInput): Promise<void> {
    this.runs.set(record.runId, record);
    this.statuses.set(record.runId, record.status);
  }

  /** 读取 Run 状态快照。 */
  public async loadRun(runId: string): Promise<RunStatusSnapshot | null> {
    const record = this.runs.get(runId);
    const status = this.statuses.get(runId);
    if (record === undefined || status === undefined) {
      return null;
    }
    return { runId, kind: record.kind, status, capability: record.capability };
  }

  /** 更新 Run 记录；保留补丁历史供断言。 */
  public async updateRun(runId: string, patch: RunRecordPatch): Promise<void> {
    const history = this.patches.get(runId) ?? [];
    history.push(patch);
    this.patches.set(runId, history);
    this.statuses.set(runId, patch.status);
  }

  /** 保存检查点。 */
  public async saveCheckpoint(checkpoint: RunCheckpoint): Promise<void> {
    this.checkpoints.set(checkpoint.runId, checkpoint);
  }

  /** 读取检查点。 */
  public async loadCheckpoint(runId: string): Promise<RunCheckpoint | null> {
    return this.checkpoints.get(runId) ?? null;
  }

  /** 追加步骤。 */
  public async appendStep(step: RunStepRecord): Promise<void> {
    const list = this.steps.get(step.runId) ?? [];
    list.push(step);
    this.steps.set(step.runId, list);
  }

  /** 读取 Run 创建记录；未创建返回 `undefined`。 */
  public getRun(runId: string): RunRecordInput | undefined {
    return this.runs.get(runId);
  }

  /** 读取 Run 状态补丁历史。 */
  public getPatchHistory(runId: string): readonly RunRecordPatch[] {
    return this.patches.get(runId) ?? [];
  }

  /** 读取 Run 步骤。 */
  public getSteps(runId: string): readonly RunStepRecord[] {
    return this.steps.get(runId) ?? [];
  }

  /** 读取检查点（同步版本，便于测试断言）。 */
  public peekCheckpoint(runId: string): RunCheckpoint | undefined {
    return this.checkpoints.get(runId);
  }
}

/** 内存 artifact 存储；同时暴露只读查询供断言。 */
export class MemoryArtifactStore implements ArtifactStore {
  private readonly artifacts = new Map<string, StoredArtifact>();
  private counter = 0;

  /**
   * @param idGenerator artifact ID 生成器；省略使用递增序列。
   */
  public constructor(private readonly idGenerator: IdGenerator = new SequenceIdGenerator('artifact_')) {}

  /** 写入 artifact。 */
  public async put(write: ArtifactWrite): Promise<ArtifactRef> {
    const artifactId = this.idGenerator.next();
    const ref: ArtifactRef = {
      artifactId,
      toolName: write.toolName,
      callId: write.callId,
      contentChars: [...write.renderedContent].length,
      canonicalBytes: Buffer.byteLength(JSON.stringify(write.canonicalValue), 'utf8'),
    };
    this.artifacts.set(artifactId, {
      ref,
      runId: write.runId,
      canonicalValue: write.canonicalValue,
      renderedContent: write.renderedContent,
      createdAt: write.createdAt,
    });
    this.counter += 1;
    return ref;
  }

  /** 读取 artifact；不存在返回 `null`。 */
  public async get(artifactId: string): Promise<StoredArtifact | null> {
    return this.artifacts.get(artifactId) ?? null;
  }

  /** 写入数量；用于断言失败路径没有落库。 */
  public get size(): number {
    return this.counter;
  }

  /** 全部存储产物（按写入顺序）；测试断言使用。 */
  public all(): readonly StoredArtifact[] {
    return [...this.artifacts.values()];
  }

  /** 清空；测试隔离使用。 */
  public clear(): void {
    this.artifacts.clear();
    this.counter = 0;
  }
}

/** 内存用量记录端口；测试断言每次尝试一行。 */
export class MemoryUsageSink implements UsageSink {
  private readonly records: AiUsageRecord[] = [];

  /** 记录一次用量。 */
  public async record(record: AiUsageRecord): Promise<void> {
    this.records.push(record);
  }

  /** 已记录用量列表。 */
  public all(): readonly AiUsageRecord[] {
    return this.records;
  }

  /** 清空。 */
  public clear(): void {
    this.records.length = 0;
  }
}

/** 可手动切换的 kill switch；测试与部署开关接入使用。 */
export class ManualKillSwitch {
  private killed = false;

  /** 是否已打开。 */
  public isKilled(): boolean {
    return this.killed;
  }

  /**
   * 设置开关状态。
   *
   * @param killed 为 `true` 时停止新的外发调用。
   */
  public setKilled(killed: boolean): void {
    this.killed = killed;
  }
}

/** 一组内存端口；测试装配便捷入口。 */
export interface MemoryStores {
  /** Run 存储。 */
  readonly runStore: MemoryRunStore;
  /** 产物存储。 */
  readonly artifacts: MemoryArtifactStore;
  /** 用量记录。 */
  readonly usageSink: MemoryUsageSink;
}

/**
 * 创建一组共享 ID 序列的内存端口。
 *
 * @returns 测试用 RunStore/ArtifactStore/UsageSink。
 */
export function createMemoryStores(): MemoryStores {
  const runStore = new MemoryRunStore();
  const artifacts = new MemoryArtifactStore(new SequenceIdGenerator('artifact_'));
  const usageSink = new MemoryUsageSink();
  return { runStore, artifacts, usageSink };
}
