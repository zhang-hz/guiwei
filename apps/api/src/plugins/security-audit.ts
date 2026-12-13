import { insertAuditLog } from '@guiwei/backend';
import type { FastifyRequest } from 'fastify';

import type { ApiDependencies } from '../deps.js';
import { resolveClientIp } from './client-ip.js';

/**
 * 传输层安全事件审计。
 *
 * 职责：把写请求来源拒绝、内容安全策略违规报告等**在业务鉴权之前**发生的安全事件写入
 * `audit_logs`，使拒绝行为可追溯而不依赖路由 handler；同时限制单位时间内同一来源的审计
 * 写入量，避免攻击者用大量被拒请求放大数据库写入。
 *
 * 边界：只追加审计行，不修改业务数据、不签发 Cookie、不影响请求结果；审计写入失败只记日志，
 * 不改变已拒绝/已接受的判定。摘要只记录方法、路径、原因等结构化字段，绝不记录 Cookie、
 * 令牌、请求体、文件名或图片内容。
 *
 * 依赖方向：只依赖后端审计仓储、客户端 IP 解析与 API 依赖容器；被 request-security 插件与
 * 安全报告路由消费，禁止反向被业务路由导入。
 */

/** 传输层安全事件。 */
export interface SecurityAuditEvent {
  /** 审计动作名（`audit_logs.action`），如 `security.csrf.rejected`。 */
  readonly action: string;
  /** 结果；来源拒绝与策略违规记为 failure。 */
  readonly result: 'success' | 'failure';
  /** 失败原因码（稳定短字符串，不含用户输入）。 */
  readonly failureCode: string;
  /** 结构化摘要；调用方负责脱敏，不得包含请求体/Cookie/文件名。 */
  readonly summary: Readonly<Record<string, unknown>>;
  /** 关联实体类型；没有具体实体时为 null。 */
  readonly entityType?: string | null;
  /** 关联实体 id（UUID）；没有时为 null。 */
  readonly entityId?: string | null;
}

/** 每来源每动作每窗口允许写入的审计条数；防止被拒请求放大数据库写入。 */
export const SECURITY_AUDIT_LIMIT = 60;

/** 审计限流窗口（毫秒）。 */
export const SECURITY_AUDIT_WINDOW_MS = 60_000;

/** 用户代理落库上限（字符）；审计列不限制长度但不需要完整 UA。 */
const USER_AGENT_MAX_LENGTH = 512;

/** 截断字符串到固定长度。 */
function truncate(value: string, maxLength: number): string {
  return value.length <= maxLength ? value : value.slice(0, maxLength);
}

/**
 * 记录一条传输层安全事件。
 *
 * @param deps API 依赖容器（UoW、限流器、日志）。
 * @param request Fastify 请求；用于请求 ID、来源 IP 与 User-Agent。
 * @param event 事件描述。
 * @returns 写入完成（或限流/失败）时返回；从不抛错。
 */
export async function recordSecurityEvent(
  deps: ApiDependencies,
  request: FastifyRequest,
  event: SecurityAuditEvent,
): Promise<void> {
  const ip = resolveClientIp(request);
  const cap = deps.rateLimiter.consume(
    `security.audit:${event.action}:${ip ?? 'unknown'}`,
    SECURITY_AUDIT_LIMIT,
    SECURITY_AUDIT_WINDOW_MS,
  );
  if (!cap.allowed) {
    deps.logger.warn(
      { requestId: request.id, action: event.action, failureCode: event.failureCode },
      '安全审计写入已限流，仅保留进程日志',
    );
    return;
  }
  const userAgent = request.headers['user-agent'];
  try {
    await deps.uow.runSystem({ requestId: request.id, timeoutMs: 2_000 }, async (tx) => {
      await insertAuditLog(
        tx,
        {
          familyId: null,
          actorUserId: null,
          sessionId: null,
          action: event.action,
          entityType: event.entityType ?? null,
          entityId: event.entityId ?? null,
          result: event.result,
          failureCode: event.failureCode,
          summary: event.summary,
          requestId: request.id,
          ...(ip === undefined ? {} : { ip }),
          ...(typeof userAgent === 'string'
            ? { userAgent: truncate(userAgent, USER_AGENT_MAX_LENGTH) }
            : {}),
        },
        new Date(),
      );
    });
  } catch (error) {
    deps.logger.warn(
      { err: error, requestId: request.id, action: event.action },
      '安全审计写入失败，请求判定不受影响',
    );
  }
}
