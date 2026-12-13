/**
 * 模型生产（Harness 网关）AI 调用计量适配：把 Harness `UsageSink` 落库到 `ai_usage`。
 *
 * 职责：Worker 组合根为模型生产网关注入本端口，使 `model.author`/`model.review` 的每次 Provider
 * 尝试都写一行 `ai_usage`（family/run 归因、provider/model/call_version、token/image、latency、
 * status、估算成本），供 `/ai/usage`、预算与审计使用。
 *
 * 约束：
 * - 只经 ai 模块仓储写 `ai_usage`，不写其它表；
 * - `family_id` 可空：系统库生成调用（`familyId=null`）落 `scope='system'`，家庭调用保持
 *   `scope='family'`；`kind` 仍是 `model.author`/`model.review`，作用域只做成本归因；
 * - 旧系统批次归因列随旧发行链退役移除；本适配只写作用域（`scope`）归因，不补批次维度；
 * - 计量失败只记录日志，不影响已完成的 AI 调用结果（避免计量故障放大为业务失败）；
 * - 不记录 prompt/响应正文、密钥或 Provider 原文。
 *
 * 权威文档：`docs/architecture/backend/ai-usage.md` §8；`data-and-api.md` §4.7（ai_usage）；
 * `model-and-ai.md` §9。
 *
 * 维护归属：AI Harness 与网关（backend-platform）。
 */
import type { AiCapability } from '@guiwei/shared';
import type { AiUsageRecord as HarnessUsageRecord, UsageSink } from '@guiwei/harness';

import type { UnitOfWork } from '../../db/uow.js';
import type { AppLogger } from '../../observability/logger.js';
import { insertUsage } from './repository.js';
import type { AiUsageRecord } from './types.js';

/** 计量适配构造选项。 */
export interface AiUsageSinkOptions {
  /** 事务边界（每条用量一个短事务）。 */
  readonly uow: UnitOfWork;
  /** 日志器（写入失败只告警）。 */
  readonly logger?: AppLogger;
}

/** 把 Harness 用量记录映射为 `ai_usage` 行（不含正文）。 */
function toUsageRow(record: HarnessUsageRecord): AiUsageRecord {
  return {
    familyId: record.familyId,
    scope: record.familyId === null ? 'system' : 'family',
    userId: null,
    kind: record.capability as AiCapability,
    provider: record.provider,
    model: record.model,
    callVersion: record.callVersion,
    inputTokens: record.usage.inputTokens ?? null,
    outputTokens: record.usage.outputTokens ?? null,
    imageCount: record.usage.imageCount ?? 0,
    estimatedCostMicros:
      Number.isFinite(record.estimatedCostMicros) && record.estimatedCostMicros > 0
        ? record.estimatedCostMicros
        : null,
    latencyMs: record.latencyMs,
    status: record.status,
    cacheHit: false,
    runId: record.runId,
  };
}

/**
 * 创建 Harness UsageSink → `ai_usage` 计量适配。
 *
 * @param options 事务边界与日志器。
 * @returns `UsageSink`；家庭与系统调用都计量，写入失败不抛错（只告警）。
 */
export function createAiUsageSink(options: AiUsageSinkOptions): UsageSink {
  return {
    async record(record: HarnessUsageRecord): Promise<void> {
      try {
        await options.uow.runSystem({ requestId: `ai.usage:${record.runId}` }, async (tx) =>
          insertUsage(tx, toUsageRow(record)),
        );
      } catch (error: unknown) {
        options.logger?.warn({ err: error, runId: record.runId, capability: record.capability }, 'AI 用量计量写入失败');
      }
    },
  };
}
