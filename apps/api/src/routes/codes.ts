import type { FastifyInstance } from 'fastify';
import {
  CodeIdParams,
  CodesQuery,
  CodesSummaryQuery,
  IssueCodeRequest,
  ResolveCodeRequest,
  RetireCodeRequest,
  TransferCodeRequest,
} from '@guiwei/shared';

import { HttpError } from '../plugins/errors.js';
import { applyRateLimitHeaders } from '../plugins/rate-limit.js';
import { defineRoute, type RouteContext } from '../plugins/validation.js';
import type { LabelsMeta, LabelsScope } from '@guiwei/backend';

/**
 * 标签码路由（18 端点中的 7 个：code 生命周期 + 实体口径列表/汇总）。
 *
 * 职责：HTTP 入参用共享 Zod schema 校验；权限标签（member 读 / editor 写）与限流由路由框架声明；
 * 业务全部委托 `deps.labels.codes`，路由不写 SQL、不拼 DTO。
 *
 * 边界：不实现渲染/模板/记录（见 `labels.ts`）；resolve 的扫码 120/分与手输 20/分按分支在
 * handler 内独立限流（同一 operation 不能按请求体分支声明）；无 Idempotency-Key。
 *
 * 权威文档：`docs/progress/code-feature-design-final-v2.1.md` §7.1（限流/错误/分页）、
 * §7.2 #1–#6，§7.4（resolve 流水线）。
 */

/** 家庭作用域 → 标签域作用域（成员标签保证存在）。 */
function labelsScope(context: RouteContext): LabelsScope {
  const scope = context.session?.scope;
  if (scope === undefined) {
    throw new HttpError('AUTH_REQUIRED', '需要先加入家庭');
  }
  return {
    familyId: scope.familyId,
    userId: scope.userId,
    memberId: scope.memberId,
    role: scope.role,
  };
}

/** 请求元信息（审计 requestId/ip/ua）。 */
function labelsMeta(context: RouteContext): LabelsMeta {
  return {
    requestId: context.request.id,
    ip: context.request.ip,
    userAgent: context.request.headers['user-agent'],
  };
}

/**
 * 在 handler 内按分支消费限流配额（扫码与手输独立 operation key）。
 *
 * @param context 路由上下文。
 * @param operation 限流 operation key（如 `codes.resolve.scan`）。
 * @param limit 窗口内允许次数。
 * @param windowMs 窗口长度（毫秒）。
 * @throws HttpError 429 `RATE_LIMITED`（携带 retryAfter 秒数）。
 */
function consumeBranchRateLimit(
  context: RouteContext,
  operation: string,
  limit: number,
  windowMs: number,
): void {
  const principal = context.session?.scope?.memberId ?? context.request.ip;
  const decision = context.deps.rateLimiter.consume(`${operation}:${principal}`, limit, windowMs);
  applyRateLimitHeaders(context.reply, decision, limit);
  if (!decision.allowed) {
    throw new HttpError('RATE_LIMITED', '请求过于频繁，请稍后重试', {
      retryAfter: decision.retryAfterSeconds,
    });
  }
}

/** 每分钟写操作限流档（码写 30/分、记录写 60/分）。 */
const WRITE_LIMIT = Object.freeze({ codes: { limit: 30, windowMs: 60_000 }, prints: { limit: 60, windowMs: 60_000 } });

/**
 * 注册标签码路由。
 *
 * @param app Fastify 实例（依赖容器注入 labels 服务包）。
 */
export function registerCodesRoutes(app: FastifyInstance): void {
  defineRoute(app, {
    method: 'POST',
    path: '/codes',
    operation: 'codes.issue',
    auth: 'editor',
    body: IssueCodeRequest,
    successStatus: 201,
    rateLimit: WRITE_LIMIT.codes,
    handler: async (context) =>
      context.deps.labels.codes.issue(
        labelsScope(context),
        context.input.body as IssueCodeRequest,
        labelsMeta(context),
      ),
  });

  defineRoute(app, {
    method: 'POST',
    path: '/codes/resolve',
    operation: 'codes.resolve',
    auth: 'member',
    body: ResolveCodeRequest,
    handler: async (context) => {
      const body = context.input.body as ResolveCodeRequest;
      if ('raw' in body) {
        consumeBranchRateLimit(context, 'codes.resolve.scan', 120, 60_000);
        return context.deps.labels.codes.resolve(labelsScope(context), { raw: body.raw });
      }
      consumeBranchRateLimit(context, 'codes.resolve.manual', 20, 60_000);
      return context.deps.labels.codes.resolve(labelsScope(context), { code: body.code });
    },
  });

  defineRoute(app, {
    method: 'GET',
    path: '/codes',
    operation: 'codes.list',
    auth: 'member',
    query: CodesQuery,
    handler: async (context) =>
      context.deps.labels.codes.list(labelsScope(context), context.input.query as never),
  });

  // 静态路径先于 `/codes/:id` 注册（Fastify 路由树同样优先静态段，保持可读顺序）。
  defineRoute(app, {
    method: 'GET',
    path: '/codes/summary',
    operation: 'codes.summary',
    auth: 'member',
    query: CodesSummaryQuery,
    handler: async (context) =>
      context.deps.labels.codes.summary(labelsScope(context), context.input.query as never),
  });

  defineRoute(app, {
    method: 'GET',
    path: '/codes/:id',
    operation: 'codes.detail',
    auth: 'member',
    params: CodeIdParams,
    handler: async (context) => {
      const { id } = context.input.params as { id: string };
      return context.deps.labels.codes.detail(labelsScope(context), id);
    },
  });

  defineRoute(app, {
    method: 'POST',
    path: '/codes/:id/transfer',
    operation: 'codes.transfer',
    auth: 'editor',
    params: CodeIdParams,
    body: TransferCodeRequest,
    rateLimit: WRITE_LIMIT.codes,
    handler: async (context) => {
      const { id } = context.input.params as { id: string };
      return context.deps.labels.codes.transfer(
        labelsScope(context),
        id,
        context.input.body as TransferCodeRequest,
        labelsMeta(context),
      );
    },
  });

  defineRoute(app, {
    method: 'POST',
    path: '/codes/:id/retire',
    operation: 'codes.retire',
    auth: 'editor',
    params: CodeIdParams,
    body: RetireCodeRequest,
    rateLimit: WRITE_LIMIT.codes,
    handler: async (context) => {
      const { id } = context.input.params as { id: string };
      return context.deps.labels.codes.retire(
        labelsScope(context),
        id,
        context.input.body as RetireCodeRequest,
        labelsMeta(context),
      );
    },
  });
}
