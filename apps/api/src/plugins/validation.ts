import { runWithRequestContext } from '@guiwei/backend';
import { API_BASE_PATH, EmptyRequest } from '@guiwei/shared';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { z } from 'zod';

import type { ApiDependencies, SessionContext } from '../deps.js';
import { HttpError } from './errors.js';
import {
  IDEMPOTENCY_ANONYMOUS_SESSION,
  executeIdempotent,
  type IdempotencyExecutionOptions,
} from './idempotency.js';
import { resolveClientIp } from './client-ip.js';
import { applyRateLimitHeaders } from './rate-limit.js';
import { authenticate, type AuthLevel } from './session.js';

/**
 * 路由注册框架与 Zod 入参校验。
 *
 * 职责：以声明式 `RouteDefinition` 统一每个路由的「鉴权 → 限流 → 入参校验 → 幂等包装 → handler」
 * 顺序，保证各模块路由文件只描述业务编排，不重复实现传输层关注点。
 *
 * 约定：
 * - 入参使用共享 Zod schema（`strict()`：未知字段 422），错误映射为 Problem+JSON 的字段级 `errors`；
 * - 成功状态码显式声明（ADR-153：资源创建 201、动作/计算 200、上传 201、导出 202）；
 * - 路由文件按模块拆分（`routes/<module>.ts`），只调用 `packages/backend` 的 service，不写 SQL。
 *
 * 权威文档：`docs/architecture/implementation/backend.md` §3.1、§3.4；
 * `docs/architecture/implementation/data-and-api.md` §6.1、§6.2、§6.3。
 */

/** 已校验的入参集合。 */
export interface ValidatedInput {
  /** 校验后的请求体。 */
  readonly body?: unknown;
  /** 校验后的查询参数。 */
  readonly query?: unknown;
  /** 校验后的路径参数。 */
  readonly params?: unknown;
}

/** 路由 handler 上下文。 */
export interface RouteContext {
  /** Fastify 实例（SSE 等需要应用级能力的 handler 使用）。 */
  readonly app: FastifyInstance;
  /** Fastify 请求。 */
  readonly request: FastifyRequest;
  /** Fastify 响应；需要自定义头/状态码时直接操作。 */
  readonly reply: FastifyReply;
  /** API 依赖容器。 */
  readonly deps: ApiDependencies;
  /** 已认证会话；公开端点 undefined。 */
  readonly session: SessionContext | undefined;
  /** 已校验入参。 */
  readonly input: ValidatedInput;
}

/** 限流维度：默认按会话成员或 IP 单键；`ip+session` 对同一请求同时消费两个键。 */
export type RouteRateLimitDimension = 'principal' | 'ip+session';

/** 限流配置。 */
export interface RouteRateLimit {
  /** 窗口内允许次数。 */
  readonly limit: number;
  /** 窗口长度（毫秒）。 */
  readonly windowMs: number;
  /**
   * 限流维度；默认 `principal`（有会话按成员，否则按 IP）。
   *
   * `ip+session` 用于“同一来源刷端点”和“同一账号跨来源刷端点”都需要限制的端点：
   * 两个键任一超限即拒绝，且响应头取触发拒绝的窗口。
   */
  readonly dimensions?: RouteRateLimitDimension;
}

/** 路由定义。 */
export interface RouteDefinition {
  /** HTTP 方法。 */
  readonly method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  /** 路由路径（不含 API 基路径前缀；由应用统一加 `/api/v1`）。 */
  readonly path: string;
  /** 端点标识（用于日志/幂等作用域），如 `jobs.cancel`。 */
  readonly operation: string;
  /** 权限标签。 */
  readonly auth: AuthLevel;
  /** 请求体 schema。 */
  readonly body?: z.ZodType;
  /** 查询参数 schema。 */
  readonly query?: z.ZodType;
  /** 路径参数 schema。 */
  readonly params?: z.ZodType;
  /**
   * 是否要求幂等键（写端点）。
   *
   * @remarks 传对象时启用幂等并要求响应脱敏：`redactResponseFields` 列出的顶层字段不会写入
   * `idempotency_keys`，重放也不返回（一次性凭据材料，如恢复码明文）。
   */
  readonly idempotency?: boolean | IdempotencyExecutionOptions;
  /** 限流配置。 */
  readonly rateLimit?: RouteRateLimit;
  /**
   * 路由级请求体上限（字节）；缺省沿用服务端全局上限。
   *
   * 只用于请求体天然大于全局 JSON 上限的端点（模型库发行物导入的 manifest）；普通 JSON
   * 端点保持全局 1MB 上限，避免放宽所有路由的滥用面。
   */
  readonly bodyLimit?: number;
  /** 成功状态码；默认 200（ADR-153）。 */
  readonly successStatus?: 200 | 201 | 202;
  /** 业务处理函数；返回值为 JSON 响应体，undefined 表示 handler 已自行发送。 */
  readonly handler: (context: RouteContext) => Promise<unknown> | unknown;
}

/**
 * 归一“无业务请求体”端点的缺省 body。
 *
 * @remarks 声明为 {@link EmptyRequest} 的写端点（如“全部已读”“退出家庭”）没有业务请求体：
 * 前端可以完全不发 body（无 Content-Type、`request.body === undefined`），也可以显式发送
 * `{}`。传输层把缺省 body 归一为 `{}` 再交给严格空对象校验，两种形式等价；未知字段仍 422。
 * 其它声明了 body 的端点缺省 body 仍按各自 schema 校验失败（422），不受本规则影响。
 *
 * @param schema 路由声明的 body schema；未声明时返回 undefined。
 * @param rawBody Fastify 解析后的原始 body。
 * @returns 交给 `parseInput` 的 body 值。
 */
export function resolveDeclaredBody(schema: z.ZodType | undefined, rawBody: unknown): unknown {
  if (schema === undefined) {
    return undefined;
  }
  if (rawBody === undefined && schema === EmptyRequest) {
    return {};
  }
  return rawBody;
}

/**
 * 用共享 Zod schema 校验入参。
 *
 * @typeParam T schema 推导类型。
 * @param schema Zod schema。
 * @param value 原始值。
 * @param location 入参位置（用于错误路径前缀）。
 * @returns 校验后的值。
 * @throws {@link HttpError} 校验失败时返回 422 `VALIDATION_FAILED`（带字段级 errors）。
 */
export function parseInput<T>(schema: z.ZodType<T>, value: unknown, location: string): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw new HttpError('VALIDATION_FAILED', `${location} 参数校验失败`, {
      errors: parsed.error.issues.map((issue) => ({
        path: issue.path.join('.'),
        message: issue.message,
      })),
    });
  }
  return parsed.data;
}

/**
 * 注册一个路由定义。
 *
 * @param app Fastify 实例。
 * @param definition 路由定义。
 */
export function defineRoute(app: FastifyInstance, definition: RouteDefinition): void {
  app.route({
    method: definition.method,
    url: `${API_BASE_PATH}${definition.path}`,
    ...(definition.bodyLimit === undefined ? {} : { bodyLimit: definition.bodyLimit }),
    handler: async (request, reply) =>
      // 在业务处理器入口建立 AsyncLocalStorage 请求上下文：Fastify 钩子与 handler 之间
      // 会跨越 Promise 边界，此处的 run() 能覆盖整个处理链（含 SSE 流与错误映射）。
      runWithRequestContext({ requestId: request.id }, async () => {
        const session = await authenticate(request, app.deps, definition.auth);

        const input: ValidatedInput = {
          ...(definition.params === undefined
            ? {}
            : { params: parseInput(definition.params, request.params, 'path') }),
          ...(definition.query === undefined
            ? {}
            : { query: parseInput(definition.query, request.query, 'query') }),
          ...(definition.body === undefined
            ? {}
            : {
                body: parseInput(
                  definition.body,
                  resolveDeclaredBody(definition.body, request.body),
                  'body',
                ),
              }),
        };
        request.validated = input;

        const rateLimit = definition.rateLimit;
        if (rateLimit !== undefined) {
          const ip = resolveClientIp(request);
          const memberId = session?.scope?.memberId;
          const keys =
            rateLimit.dimensions === 'ip+session' && memberId !== undefined
              ? [`${definition.operation}:ip:${ip}`, `${definition.operation}:member:${memberId}`]
              : [`${definition.operation}:${memberId ?? ip}`];
          const decisions = keys.map((key) =>
            app.deps.rateLimiter.consume(key, rateLimit.limit, rateLimit.windowMs),
          );
          const denial = decisions.find((decision) => !decision.allowed);
          const decision = denial ?? decisions[decisions.length - 1]!;
          applyRateLimitHeaders(reply, decision, rateLimit.limit);
          if (denial !== undefined) {
            throw new HttpError('RATE_LIMITED', '请求过于频繁，请稍后重试', {
              retryAfter: denial.retryAfterSeconds,
            });
          }
        }

        const context: RouteContext = {
          app,
          request,
          reply,
          deps: app.deps,
          session,
          input,
        };

        const idempotency = definition.idempotency;
        if (idempotency !== undefined && idempotency !== false) {
          // 公开/可选会话的幂等端点（邀请接受/恢复码变更）在认证前以匿名作用域记录幂等键：
          // 重放直接返回首次响应，不会再次执行副作用；成员端点仍要求登录会话。
          if (
            session === undefined &&
            definition.auth !== 'public' &&
            definition.auth !== 'optional'
          ) {
            throw new HttpError('AUTH_REQUIRED', '幂等写端点需要登录会话');
          }
          const idempotentSession: SessionContext = session ?? IDEMPOTENCY_ANONYMOUS_SESSION;
          const operation = `${definition.method} ${definition.path}`;
          await executeIdempotent(
            app,
            request,
            reply,
            idempotentSession,
            operation,
            async () => ({
              statusCode: definition.successStatus ?? 200,
              body: await definition.handler(context),
            }),
            typeof idempotency === 'object' ? idempotency : {},
          );
          return;
        }

        const result = await definition.handler(context);
        if (result !== undefined) {
          reply.code(definition.successStatus ?? 200).send(result);
        } else if (!reply.sent) {
          reply.code(definition.successStatus ?? 200).send();
        }
      }),
  });
}
