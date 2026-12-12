import type { FastifyReply } from 'fastify';

/**
 * 固定窗口限流器（单进程内存实现）。
 *
 * 职责：为写接口/搜索/AI 等端点提供 §6.7 的速率限制骨架，超限返回 429 `RATE_LIMITED`
 * 并携带 `Retry-After` 与 `RateLimit-*` 响应头。
 *
 * 边界：单进程内存计数，多副本部署时需要外部存储（首版单 API 进程，故保持无 Redis 依赖）；
 * 进程重启计数清零，属于可接受的限流语义（配额/预算类限制由数据库表承担）。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §6.7。
 */

/** 一次限流判定结果。 */
export interface RateLimitDecision {
  /** 是否放行。 */
  readonly allowed: boolean;
  /** 剩余可用次数。 */
  readonly remaining: number;
  /** 窗口重置时间（毫秒时间戳）。 */
  readonly resetAtMs: number;
  /** 建议等待秒数（超限时 ≥1）。 */
  readonly retryAfterSeconds: number;
}

/** 单键计数状态。 */
interface WindowCounter {
  count: number;
  resetAtMs: number;
}

/** 固定窗口限流器。 */
export class FixedWindowRateLimiter {
  private readonly counters = new Map<string, WindowCounter>();
  private readonly now: () => number;

  /**
   * @param now 时钟注入（测试确定性）；默认 Date.now。
   */
  constructor(now: () => number = Date.now) {
    this.now = now;
  }

  /**
   * 消费一次配额。
   *
   * @param key 限流键（端点 + 成员/家庭/IP）。
   * @param limit 窗口内允许次数。
   * @param windowMs 窗口长度（毫秒）。
   * @returns 判定结果。
   */
  consume(key: string, limit: number, windowMs: number): RateLimitDecision {
    const nowMs = this.now();
    const existing = this.counters.get(key);
    if (existing === undefined || existing.resetAtMs <= nowMs) {
      const resetAtMs = nowMs + windowMs;
      this.counters.set(key, { count: 1, resetAtMs });
      return { allowed: true, remaining: Math.max(0, limit - 1), resetAtMs, retryAfterSeconds: 0 };
    }
    if (existing.count >= limit) {
      return {
        allowed: false,
        remaining: 0,
        resetAtMs: existing.resetAtMs,
        retryAfterSeconds: Math.max(1, Math.ceil((existing.resetAtMs - nowMs) / 1_000)),
      };
    }
    existing.count += 1;
    return {
      allowed: true,
      remaining: Math.max(0, limit - existing.count),
      resetAtMs: existing.resetAtMs,
      retryAfterSeconds: 0,
    };
  }

  /** 清空计数（测试/停机使用）。 */
  reset(): void {
    this.counters.clear();
  }
}

/**
 * 写入 `RateLimit-*` 响应头。
 *
 * @param reply Fastify 响应。
 * @param decision 限流判定。
 * @param limit 窗口内允许次数。
 */
export function applyRateLimitHeaders(
  reply: FastifyReply,
  decision: RateLimitDecision,
  limit: number,
): void {
  reply.header('RateLimit-Limit', String(limit));
  reply.header('RateLimit-Remaining', String(decision.remaining));
  reply.header('RateLimit-Reset', String(Math.ceil(decision.resetAtMs / 1_000)));
}
