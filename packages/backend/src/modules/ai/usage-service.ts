/**
 * AI 用量与配额快照服务。
 *
 * 职责：读取本周期 `ai_quotas` 与 `ai_usage` 聚合，返回共享 `AiUsageResponse`；只读，不调用
 * Provider、不消耗配额、不写业务数据。
 *
 * 边界：不负责 AI 调用与用量记账（见 `ai-service.ts` 的 `record`/`consume`）；不读取部署密钥。
 *
 * 依赖方向：`db/uow`、本地 repository 与 AI 类型；禁止依赖路由与 HTTP。
 *
 * 关键不变量：`used` 与 `quota` 来自同一周期；额度行缺失时使用部署默认值，不把缺失当 0 额度。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §7.10；
 * `docs/architecture/backend/ai-usage.md`。
 */
import type { AiUsageResponse } from '@guiwei/shared';

import type { FamilyScope } from '../../db/scope.js';
import type { UnitOfWork } from '../../db/uow.js';
import { countUsageByCapability, currentPeriod, listQuotas, periodRange } from './repository.js';
import type { AiAvailability, RuntimeAiCapability } from './types.js';
import { AI_DEFAULT_MONTHLY_QUOTA } from './types.js';

/** 用量与配额服务。 */
export class AiUsageService {
  private readonly uow: UnitOfWork;
  private readonly now: () => Date;

  public constructor(options: { readonly uow: UnitOfWork; readonly now?: () => Date }) {
    this.uow = options.uow;
    this.now = options.now ?? (() => new Date());
  }

  /**
   * 读取家庭 AI 用量与配额快照（不做 AI 调用）。
   *
   * @param scope 家庭作用域。
   * @param availability 三层可用性。
   * @returns 共享 `AiUsageResponse` DTO。
   */
  public async snapshot(scope: FamilyScope, availability: AiAvailability): Promise<AiUsageResponse> {
    const now = this.now();
    const period = currentPeriod(now);
    const range = periodRange(now);
    const data = await this.uow.run(scope, { requestId: 'ai.usage.snapshot' }, async (tx) => ({
      quotas: await listQuotas(tx, scope.familyId, period),
      usage: await countUsageByCapability(tx, scope.familyId, range.start),
    }));
    const capabilities = Object.keys(AI_DEFAULT_MONTHLY_QUOTA) as RuntimeAiCapability[];
    return {
      periodStart: range.start.toISOString().slice(0, 10),
      periodEnd: range.end.toISOString().slice(0, 10),
      resetAt: range.resetAt.toISOString(),
      byCapability: capabilities.map((capability) => {
        const quota = data.quotas.get(capability);
        const limit = quota?.limit ?? AI_DEFAULT_MONTHLY_QUOTA[capability];
        const used = quota?.used ?? data.usage.get(capability) ?? 0;
        return { capability, used, quota: limit, remaining: Math.max(0, limit - used) };
      }),
      enabled: availability.deploymentEnabled && availability.familyEnabled,
      memberAvailable: availability.memberAvailable,
    };
  }
}

/**
 * 创建 AI 用量服务。
 *
 * @param options 事务边界与时钟。
 * @returns 用量服务。
 */
export function createAiUsageService(options: {
  readonly uow: UnitOfWork;
  readonly now?: () => Date;
}): AiUsageService {
  return new AiUsageService(options);
}
