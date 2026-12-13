/**
 * 手机扫码登录路由（跨设备会话转移）。
 *
 * 职责：把 `/auth/pair/*` 请求映射到 `AuthService` 的扫码登录职责；服务端生成二维码 PNG
 * data URL（前端不引入 QR 编码器），PC 轮询命中批准后在同一响应设置 `__Host-` 会话 Cookie。
 *
 * 边界：路由只做入参/头/响应映射与限流声明，不写 SQL、不自行校验 WebAuthn；扫码 secret
 * 只出现在 POST body 或 URL fragment，绝不进入 query/日志；所有响应 `Cache-Control: no-store`。
 *
 * 权威设计：`docs/architecture/backend/auth-and-security.md` §5/§9；
 * 研究结论见 `docs/progress/pc-login-library-research.md`（RFC 8628 风格 + RFC 10027 风险缓解）。
 */
import type { FastifyInstance } from 'fastify';
import QRCode from 'qrcode';
import {
  PairApproveRequest,
  PairClaimRequest,
  PairDenyRequest,
  PairInspectRequest,
  PairStartRequest,
  PairStatusParams,
} from '@guiwei/shared';

import { AuthFamilyError, type AuthenticatedSession } from '@guiwei/backend';

import { defineRoute, type RouteContext } from '../plugins/validation.js';
import { currentSession, requestMeta, respondWithSession } from './auth-family.js';

/** 统一禁止缓存（票据/二维码/会话兑换响应不得被浏览器或 SW 缓存）。 */
const NO_STORE = 'no-store';

/**
 * 读取 PC 轮询凭证。
 *
 * @param context 路由上下文。
 * @returns 头部携带的 pollToken。
 * @throws {@link AuthFamilyError} 缺失时按 PAIR_INVALID 处理（不区分“缺失”和“错误”）。
 */
function readPollToken(context: RouteContext): string {
  const raw = context.request.headers['x-pair-poll-token'];
  const token = Array.isArray(raw) ? raw[0] : raw;
  if (typeof token !== 'string' || token.length < 32) {
    throw new AuthFamilyError('PAIR_INVALID', '配对请求无效或已失效');
  }
  return token;
}

/** 手机会话（路由已按 auth 标签保证非空）。 */
function mobileSession(context: RouteContext): AuthenticatedSession {
  return currentSession(context);
}

/**
 * 注册扫码登录路由。
 *
 * @param app Fastify 实例与注入的 API 依赖。
 */
export function registerPairRoutes(app: FastifyInstance): void {
  defineRoute(app, {
    method: 'POST',
    path: '/auth/pair/start',
    operation: 'auth.pair.start',
    auth: 'public',
    body: PairStartRequest,
    successStatus: 201,
    // 未登录 PC：只能按 IP 限流；每 IP 同时 pending 上限由服务层再收紧。
    rateLimit: { limit: 10, windowMs: 60_000 },
    handler: async (context) => {
      context.reply.header('cache-control', NO_STORE);
      const result = await context.deps.auth.startPairLogin(
        context.input.body as never,
        requestMeta(context),
      );
      const qrDataUrl = await QRCode.toDataURL(result.qrPayload, {
        type: 'image/png',
        errorCorrectionLevel: 'M',
        margin: 1,
        width: 320,
      });
      // qrSecret 只用于本次二维码 payload；响应体只返回图片与一次性轮询凭证，不回显 secret。
      const body = { ...result } as Record<string, unknown>;
      delete body['qrSecret'];
      return { ...body, qrDataUrl };
    },
  });

  defineRoute(app, {
    method: 'GET',
    path: '/auth/pair/status/:pairId',
    operation: 'auth.pair.status',
    auth: 'public',
    params: PairStatusParams,
    // PC 每 5 秒轮询一次；60 次/分钟为上限，超限返回 429。
    rateLimit: { limit: 60, windowMs: 60_000 },
    handler: async (context) => {
      context.reply.header('cache-control', NO_STORE);
      const result = await context.deps.auth.pollPairLogin(
        (context.input.params as { pairId: string }).pairId,
        readPollToken(context),
        requestMeta(context),
      );
      if (result.kind === 'pending') {
        context.reply.code(202).send({
          status: 'pending',
          expiresAt: result.expiresAt.toISOString(),
          intervalSeconds: result.intervalSeconds,
        });
        return undefined;
      }
      return respondWithSession(context, result.session);
    },
  });

  defineRoute(app, {
    method: 'POST',
    path: '/auth/pair/claim',
    operation: 'auth.pair.claim',
    auth: 'member',
    body: PairClaimRequest,
    rateLimit: { limit: 10, windowMs: 60_000, dimensions: 'ip+session' },
    handler: async (context) => {
      context.reply.header('cache-control', NO_STORE);
      return context.deps.auth.claimPairLogin(
        context.input.body as never,
        mobileSession(context),
        requestMeta(context),
      );
    },
  });

  defineRoute(app, {
    method: 'POST',
    path: '/auth/pair/inspect',
    operation: 'auth.pair.inspect',
    auth: 'member',
    body: PairInspectRequest,
    rateLimit: { limit: 20, windowMs: 60_000, dimensions: 'ip+session' },
    handler: async (context) => {
      context.reply.header('cache-control', NO_STORE);
      return context.deps.auth.inspectPairLogin(
        context.input.body as never,
        mobileSession(context),
        requestMeta(context),
      );
    },
  });

  defineRoute(app, {
    method: 'POST',
    path: '/auth/pair/approve',
    operation: 'auth.pair.approve',
    auth: 'member',
    body: PairApproveRequest,
    rateLimit: { limit: 10, windowMs: 60_000, dimensions: 'ip+session' },
    handler: async (context) => {
      context.reply.header('cache-control', NO_STORE);
      return context.deps.auth.approvePairLogin(
        context.input.body as never,
        mobileSession(context),
        requestMeta(context),
      );
    },
  });

  defineRoute(app, {
    method: 'POST',
    path: '/auth/pair/deny',
    operation: 'auth.pair.deny',
    auth: 'member',
    body: PairDenyRequest,
    rateLimit: { limit: 10, windowMs: 60_000, dimensions: 'ip+session' },
    handler: async (context) => {
      context.reply.header('cache-control', NO_STORE);
      await context.deps.auth.denyPairLogin(
        context.input.body as never,
        mobileSession(context),
        requestMeta(context),
      );
      context.reply.code(204).send();
    },
  });
}
