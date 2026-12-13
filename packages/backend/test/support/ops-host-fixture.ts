/**
 * 管理台运维控制端口的内存替身（后端单测与 API 集成测试共用）。
 *
 * 职责：在进程内实现 `OpsHostPort`，让管理台运维中心端点在不启动宿主代理、
 * 不挂载队列/状态目录的情况下验证鉴权、映射、冲突与 503 降级；可选把提交的
 * 内部请求写入临时目录，便于断言队列文件内容。
 *
 * 边界：只用于测试；不执行动作、不启动 systemd、不访问 `.51`/生产。
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import {
  OpsHostConflictError,
  OpsHostNotFoundError,
  OpsHostUnavailableError,
  type OpsHostLookup,
  type OpsHostPort,
  type OpsHostRequest,
  type OpsHostStatusSnapshot,
  type OpsHostSubmitResult,
  type OpsOperation,
} from '../../src/modules/admin/ops-host.js';

/** 内存控制端口。 */
export class FakeOpsHost implements OpsHostPort {
  /** 原始状态对象。 */
  public status: unknown = null;

  /** 状态是否可读（默认缺失，模拟尚未生成状态快照）。 */
  public available = false;

  /** 状态缺失/非法原因。 */
  public reason: 'missing' | 'invalid' | null = 'missing';

  /** 是否模拟代理不可用。 */
  public unavailable = false;

  /** 提交的请求（内部 id → 请求）。 */
  public readonly requests = new Map<string, OpsHostRequest>();

  /** 结果（公开 requestId 或内部 id → 结果对象）。 */
  public readonly results = new Map<string, Record<string, unknown>>();

  /** 近期记录（公开 requestId → 条目）。 */
  public readonly recent = new Map<string, Record<string, unknown>>();

  /** 可选：把提交请求写到该队列目录，便于断言文件内容。 */
  public queueDir: string | null = null;

  /** 覆盖排队计数（模拟队列不可读为 null）。 */
  public pendingOverride: number | null | undefined;

  /** 设置状态快照。 */
  public setStatus(status: unknown): void {
    this.status = status;
    this.available = true;
    this.reason = null;
  }

  /** 模拟代理不可用。 */
  public setUnavailable(value: boolean): void {
    this.unavailable = value;
  }

  /** 写入一条结果。 */
  public setResult(requestId: string, result: Record<string, unknown>): void {
    this.results.set(requestId, result);
  }

  /** 写入一条近期记录。 */
  public setRecent(requestId: string, entry: Record<string, unknown>): void {
    this.recent.set(requestId, entry);
  }

  /** @inheritdoc */
  public async getStatus(): Promise<OpsHostStatusSnapshot> {
    if (this.unavailable) throw new OpsHostUnavailableError();
    const operations = new Set<OpsOperation>();
    for (const request of this.requests.values()) operations.add(request.operation);
    return {
      available: this.available,
      reason: this.available ? null : this.reason,
      status: this.available ? this.status : null,
      pending: this.pendingOverride === undefined ? this.requests.size : this.pendingOverride,
      pendingOperations: operations,
    };
  }

  /** @inheritdoc */
  public async submit(request: OpsHostRequest): Promise<OpsHostSubmitResult> {
    if (this.unavailable) throw new OpsHostUnavailableError();
    const existing = this.requests.get(request.requestId);
    if (existing !== undefined) {
      return { requestId: request.requestId, state: 'existing' };
    }
    for (const stored of this.requests.values()) {
      if (stored.operation === request.operation) throw new OpsHostConflictError();
    }
    this.requests.set(request.requestId, request);
    if (this.queueDir !== null) {
      await mkdir(join(this.queueDir, 'requests'), { recursive: true });
      await writeFile(
        join(this.queueDir, 'requests', `${request.requestId}.json`),
        `${JSON.stringify(request)}\n`,
        'utf8',
      );
    }
    return { requestId: request.requestId, state: 'queued' };
  }

  /** @inheritdoc */
  public async get(requestId: string): Promise<OpsHostLookup> {
    if (this.unavailable) throw new OpsHostUnavailableError();
    const result = this.results.get(requestId) ?? this.results.get(requestId.replace(/^opreq_/u, ''));
    if (result !== undefined) return { result, request: null, recent: null };
    const request = this.requests.get(requestId);
    if (request !== undefined) return { result: null, request, recent: null };
    const recent =
      this.recent.get(requestId) ?? this.recent.get(requestId.replace(/^opreq_/u, ''));
    if (recent !== undefined) return { result: null, request: null, recent };
    throw new OpsHostNotFoundError();
  }

  /** 清空提交请求（模拟 agent 消费完成）。 */
  public consumeRequests(): void {
    this.requests.clear();
  }
}
