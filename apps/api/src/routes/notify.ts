/**
 * 通知与提醒路由（data-and-api §7.13）。
 *
 * 端点：
 * - `GET /notify/notifications`：通知列表（游标分页 + 状态/类型筛选 + 未读总数，成员）；
 * - `POST /notify/notifications/:id/read`：标记单条已读（成员，幂等）；
 * - `POST /notify/notifications/:id/dismiss`：忽略单条通知（成员，幂等；进入 dismiss 免打扰窗口）；
 * - `POST /notify/read-all`：全部标记已读（成员，幂等）；
 * - `POST /notify/clear`：全部清空（成员，幂等；删除当前家庭中本人可见的通知并写审计）；
 * - `GET /notify/reminders`：家庭提醒规则（成员只读）；
 * - `PATCH /notify/reminders/:id`：切换提醒开关（管理）。
 *
 * 边界：路由只做鉴权标签、入参校验与响应；跨家庭/不存在统一 404；不写 SQL、不读 `process.env`。
 * 首版**不新增通知 SSE 端点**：按 ADR-147 与 §6.9，SSE 只承载任务/导出/模型进度，业务数据失效用
 * ETag + 聚焦重取；提醒扫描任务进度经既有 `GET /jobs/:id/events` 观察。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §7.13、§6.9；
 * `docs/architecture/backend/notifications.md`；ADR-110/147。
 */
import {
  EmptyRequest,
  NotificationIdParams,
  NotificationsQuery,
  ReminderIdParams,
  ReminderPatchRequest,
} from '@guiwei/shared';
import type { FastifyInstance } from 'fastify';

import type { ApiDependencies, SessionContext } from '../deps.js';
import { HttpError } from '../plugins/errors.js';
import { requireScope } from '../plugins/session.js';
import { defineRoute } from '../plugins/validation.js';

/** 查看者作用域（由会话推导）。 */
interface NotifyViewerContext {
  readonly familyId: string;
  readonly memberId: string;
  readonly userId: string;
}

/** 当前会话与家庭作用域。 */
function viewer(context: { readonly session: SessionContext | undefined }): NotifyViewerContext {
  if (context.session === undefined) {
    throw new HttpError('AUTH_REQUIRED', '需要先登录');
  }
  const scope = requireScope(context.session);
  return {
    familyId: scope.familyId,
    memberId: scope.memberId,
    userId: context.session.userId,
  };
}

/** 只读连接池执行器（列表/未读等读路径）。 */
function poolExecutor(deps: ApiDependencies): { query: ApiDependencies['pool']['query'] } {
  return { query: deps.pool.query.bind(deps.pool) };
}

/** 当前时刻（注入时钟优先）。 */
function now(deps: ApiDependencies): Date {
  return deps.clock === undefined ? new Date() : deps.clock();
}

/**
 * 注册通知路由。
 *
 * @param app Fastify 实例与注入依赖。
 */
export function registerNotifyRoutes(app: FastifyInstance): void {
  defineRoute(app, {
    method: 'GET',
    path: '/notify/notifications',
    operation: 'notify.notifications.list',
    auth: 'member',
    query: NotificationsQuery,
    rateLimit: { limit: 120, windowMs: 60_000 },
    handler: async ({ input, session, deps }) => {
      const who = viewer({ session });
      const query = input.query as {
        state?: 'unread' | 'read' | 'dismissed' | 'handled';
        kind?: import('@guiwei/shared').NotificationKind;
        cursor?: string;
        limit: number;
      };
      return deps.notify.notifications.list(poolExecutor(deps), who, {
        ...(query.state === undefined ? {} : { state: query.state }),
        ...(query.kind === undefined ? {} : { kind: query.kind }),
        ...(query.cursor === undefined ? {} : { cursor: query.cursor }),
        limit: query.limit,
      });
    },
  });

  defineRoute(app, {
    method: 'POST',
    path: '/notify/notifications/:id/read',
    operation: 'notify.notifications.read',
    auth: 'member',
    params: NotificationIdParams,
    rateLimit: { limit: 120, windowMs: 60_000 },
    handler: async ({ input, session, deps, request }) => {
      const who = viewer({ session });
      const scope = requireScope(session as SessionContext);
      const params = input.params as { id: string };
      return deps.uow.run(scope, { requestId: request.id }, async (tx) =>
        deps.notify.notifications.markRead(tx, who, params.id, now(deps)),
      );
    },
  });

  defineRoute(app, {
    method: 'POST',
    path: '/notify/notifications/:id/dismiss',
    operation: 'notify.notifications.dismiss',
    auth: 'member',
    params: NotificationIdParams,
    rateLimit: { limit: 120, windowMs: 60_000 },
    handler: async ({ input, session, deps, request }) => {
      const who = viewer({ session });
      const scope = requireScope(session as SessionContext);
      const params = input.params as { id: string };
      return deps.uow.run(scope, { requestId: request.id }, async (tx) =>
        deps.notify.notifications.dismiss(tx, who, params.id),
      );
    },
  });

  defineRoute(app, {
    method: 'POST',
    path: '/notify/read-all',
    operation: 'notify.notifications.readAll',
    auth: 'member',
    body: EmptyRequest,
    successStatus: 200,
    rateLimit: { limit: 30, windowMs: 60_000 },
    handler: async ({ session, deps, request }) => {
      const who = viewer({ session });
      const scope = requireScope(session as SessionContext);
      const updated = await deps.uow.run(scope, { requestId: request.id }, async (tx) =>
        deps.notify.notifications.readAll(tx, who, now(deps)),
      );
      return { updated };
    },
  });

  defineRoute(app, {
    method: 'POST',
    path: '/notify/clear',
    operation: 'notify.notifications.clear',
    auth: 'member',
    body: EmptyRequest,
    successStatus: 200,
    rateLimit: { limit: 30, windowMs: 60_000 },
    handler: async ({ session, deps, request }) => {
      const who = viewer({ session });
      const current = session as SessionContext;
      const scope = requireScope(current);
      return deps.uow.run(scope, { requestId: request.id }, async (tx) =>
        deps.notify.notifications.clearAll(tx, who, {
          actorUserId: current.userId,
          sessionId: current.sessionId,
          requestId: request.id,
        }),
      );
    },
  });

  defineRoute(app, {
    method: 'GET',
    path: '/notify/reminders',
    operation: 'notify.reminders.list',
    auth: 'member',
    rateLimit: { limit: 120, windowMs: 60_000 },
    handler: async ({ session, deps, request }) => {
      const who = viewer({ session });
      const scope = requireScope(session as SessionContext);
      return deps.uow.run(scope, { requestId: request.id }, async (tx) =>
        deps.notify.reminders.list(tx, who, now(deps)),
      );
    },
  });

  defineRoute(app, {
    method: 'PATCH',
    path: '/notify/reminders/:id',
    operation: 'notify.reminders.update',
    auth: 'admin',
    params: ReminderIdParams,
    body: ReminderPatchRequest,
    successStatus: 200,
    handler: async ({ input, session, deps, request }) => {
      const who = viewer({ session });
      const scope = requireScope(session as SessionContext);
      const params = input.params as { id: string };
      const body = input.body as { enabled?: boolean };
      const patch: { enabled?: boolean } = body.enabled === undefined ? {} : { enabled: body.enabled };
      return deps.uow.run(scope, { requestId: request.id }, async (tx) =>
        deps.notify.reminders.update(tx, who, params.id, patch),
      );
    },
  });
}

