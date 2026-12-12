import { randomUUID } from 'node:crypto';

import { RequestId } from '@guiwei/shared';
import type { FastifyInstance } from 'fastify';

/**
 * 请求上下文插件。
 *
 * 职责：为每个请求生成/透传 `X-Request-Id`，并把同一个 ID 写入 Fastify `request.id`（日志键
 * `reqId`）与响应头，保证「响应头 / 日志 / 错误体 / 审计」可互相串联。
 *
 * 约定：
 * - 客户端可传符合共享 `RequestId` 约束（1–64 字符）的 ID；不合法或缺失时由服务端生成 UUID；
 * - Fastify 的请求 ID 由 `genReqId`（见 `app.ts`）在请求创建时确定，因此首条请求日志即携带最终 ID；
 * - AsyncLocalStorage 上下文在路由注册框架（`defineRoute`）入口建立：Fastify 生命周期钩子与
 *   handler 之间会跨越 Promise 边界，在 onRequest 钩子内 `run()` 无法稳定传递到 handler；
 * - 上下文只放请求 ID 与内部 ID，不放用户内容；认证后的 family/user 由后续 session 插件补充。
 *
 * 权威文档：`docs/architecture/implementation/backend.md` §3.4、§11.1。
 */

/**
 * 由请求头解析请求 ID。
 *
 * @param headersIn 原始请求头（Node `IncomingHttpHeaders`）。
 * @returns 合法客户端 ID；缺失/非法时生成 UUID。
 */
export function resolveRequestId(headersIn: Record<string, string | string[] | undefined>): string {
  const headerValue = headersIn['x-request-id'];
  const parsed =
    typeof headerValue === 'string' ? RequestId.safeParse(headerValue) : { success: false as const };
  return parsed.success ? parsed.data : randomUUID();
}

/**
 * 注册请求上下文插件。
 *
 * @param app Fastify 实例。
 */
export function registerRequestContext(app: FastifyInstance): void {
  app.addHook('onRequest', (request, reply, done) => {
    reply.header('x-request-id', request.id);
    done();
  });
}
