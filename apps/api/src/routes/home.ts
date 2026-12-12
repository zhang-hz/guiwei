import type { FastifyInstance } from 'fastify';

import { defineRoute, type RouteContext } from '../plugins/validation.js';
import { HttpError } from '../plugins/errors.js';

/**
 * 首页聚合路由（data-and-api §7.15）。
 *
 * 职责：`GET /home/summary`（成员可读）一次性返回最近物品、计数、提醒/未读徽标与 AI 用量；
 * 聚合与占位口径由 {@link import('@guiwei/backend').HomeService} 负责，本层只做权限标签与响应。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §7.15；`docs/progress/p3-home.md`。
 */

/**
 * 注册首页路由。
 *
 * @param app Fastify 实例（依赖注入 HomeService）。
 */
export function registerHomeRoutes(app: FastifyInstance): void {
  defineRoute(app, {
    method: 'GET',
    path: '/home/summary',
    operation: 'home.summary',
    auth: 'member',
    handler: async (context: RouteContext) => {
      const session = context.session;
      const scope = session?.scope;
      if (session === undefined || scope === undefined) {
        throw new HttpError('AUTH_REQUIRED', '需要先加入家庭');
      }
      return context.deps.home.summary({
        familyId: scope.familyId,
        userId: session.userId,
        memberId: scope.memberId,
        role: scope.role,
      });
    },
  });
}
