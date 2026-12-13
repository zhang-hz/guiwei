/**
 * 管理与运维路由（data-and-api §7.16 + §7.2 家庭导出）。
 *
 * 端点（owner/admin）：
 * - `GET /admin/users`：家庭用户目录（账号/角色/状态/最近登录；owner 只读，不含密码与凭据）；
 * - `POST /admin/users`：添加用户（账号 + 家庭关系，一个事务；直接设置密码；幂等；审计）；
 * - `PATCH /admin/users/:id/username`：改用户名（唯一性 409；不影响现有会话；审计）；
 * - `PATCH /admin/users/:id/password`：管理员直接改密码（Argon2id；同事务吊销该用户其它会话；审计）；
 * - `GET /admin/stats`：管理台统计（KPI/分类/房间/模型覆盖/存储）；
 * - `GET /admin/items`：物品表格（含 total；低库存/临期筛选经库存风险读模型回填）；
 * - `POST /admin/items/bulk`：批量物品操作（幂等；逐行结果，失败不吞行）；
 * - `POST /admin/items/exports`：管理台物品导出（幂等；202 导出任务）；
 * - `GET /admin/jobs`：任务列表（模型工作室 `typePrefix=clay.` 与全量任务共用投影，统一收口；
 *   旧 `model.*` 任务不迁移、不做前缀兼容，只在全量任务视图作为历史出现）；
 * - `GET /admin/audit`：审计视图（P1 边界只读，游标分页）；
 * - `POST /admin/items/import/preview` / `apply`：CSV 导入预览/应用（P1 边界；apply 幂等）；
 * - `GET /admin/ops/storage`：存储用量（媒体/文件/配额/磁盘水位，只读）；
 * - `GET /admin/ops/status`：运维中心聚合状态（经本机控制代理读取脱敏投影；缺失区块降级 null+warnings）；
 * - `POST /admin/ops/actions`：一键运维操作（仅 owner；动作白名单；同 action 排队/运行中 409；审计；
 *   `replayOf` 只重放已失败且动作一致的原请求）；
 * - `GET /admin/ops/actions/:requestId`：一键操作状态（经代理查结果/排队/近期记录；不存在 404、代理故障 503）；
 * - `POST /family/export` + `GET /family/export/:exportJobId`：家庭导出任务（契约归属家庭域，暂由 admin
 *   路由承载；管理权限）。
 *
 * 边界：路由只做鉴权标签、入参校验与响应组装；业务规则在 `packages/backend` 的 admin service；
 * 不写 SQL、不读 `process.env`；升级/恢复/演练/回滚等危险运维操作不提供 Web 端点，仅 CLI。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §7.16、§7.2、§6.3、§6.5；
 * 运维平台目标设计与队列协议：`docs/architecture/operations/devops-platform.md` §7；
 * ADR-143（管理台鉴权=家庭 owner/admin）、ADR-151（审计/CSV 为 P1 边界）。
 */
import {
  AdminAuditQuery,
  AdminDisplayNamePatch,
  AdminExportQuery,
  AdminItemsQuery,
  AdminJobsQuery,
  AdminOpsActionParams,
  AdminOpsActionRequest,
  AdminPasswordPatch,
  AdminUserPasskeyParams,
  AdminUserSessionParams,
  AdminUserStatusRequest,
  AdminUserIdParams,
  AdminUsernamePatch,
  AdminUsersQuery,
  BulkItemsRequest,
  CreateAdminUserRequest,
  EmptyRequest,
  ExportFamilyRequest,
  ExportJobIdParams,
  AdminImportUploadParams,
  AdminImportUploadRequest,
  AdminJobParams,
  ImportApplyRequest,
  ImportBatchParams,
  ImportPreviewRequest,
  IMPORT_CSV_MAX_BYTES,
} from '@guiwei/shared';
import type { FastifyInstance } from 'fastify';

import type { AdminServices } from '@guiwei/backend';

import type { ApiDependencies, SessionContext } from '../deps.js';
import { HttpError } from '../plugins/errors.js';
import { authenticate, requireScope } from '../plugins/session.js';
import { defineRoute } from '../plugins/validation.js';
import { currentSession, requestMeta } from './auth-family.js';

/** 导出/批量事务超时档位（导出创建为轻量写；批量逐项事务由 service 控制）。 */
const ADMIN_WRITE_TIMEOUT = { statementTimeoutMs: 5_000, timeoutMs: 10_000 };

/** CSV 导入上传的原始字节 content-type（服务端唯一接受）。 */
const IMPORT_CSV_CONTENT_TYPE = 'text/csv';

/** 取路由依赖容器（成员治理路由使用 `context.deps` 的 auth 服务）。 */
function currentDeps(context: { readonly deps: ApiDependencies }): ApiDependencies {
  return context.deps;
}

/** 当前会话与家庭作用域。 */
function adminContext(context: {
  readonly session: SessionContext | undefined;
  readonly deps: ApiDependencies;
}): { readonly scope: NonNullable<SessionContext['scope']>; readonly admin: AdminServices } {
  if (context.session === undefined) {
    throw new HttpError('AUTH_REQUIRED', '需要先登录');
  }
  const scope = requireScope(context.session);
  const admin = context.deps.admin;
  if (admin === undefined) {
    throw new HttpError('NOT_READY', '管理服务尚未装配');
  }
  return { scope, admin };
}

/**
 * 注册管理与运维路由。
 *
 * @param app Fastify 实例与注入依赖。
 */
export function registerAdminRoutes(app: FastifyInstance): void {
  // ---------- 用户管理（家庭 owner-only；管理台人员表与三个轻量操作） ----------
  // 目录与写操作都限定当前请求家庭：跨家庭目标统一 404，不泄露账号存在性；
  // 用户名唯一性由数据库唯一索引裁决（23505 → 409），密码 Argon2id 哈希在事务外完成。
  defineRoute(app, {
    method: 'GET',
    path: '/admin/users',
    operation: 'admin.users.list',
    auth: 'owner',
    query: AdminUsersQuery,
    rateLimit: { limit: 60, windowMs: 60_000 },
    handler: async (context) =>
      context.deps.auth.listAdminUsers(
        currentSession(context),
        context.input.query as AdminUsersQuery,
      ),
  });

  defineRoute(app, {
    method: 'POST',
    path: '/admin/users',
    operation: 'admin.users.create',
    auth: 'owner',
    body: CreateAdminUserRequest,
    idempotency: true,
    successStatus: 201,
    rateLimit: { limit: 10, windowMs: 60_000 },
    handler: async (context) =>
      context.deps.auth.createAdminUser(
        currentSession(context),
        context.input.body as CreateAdminUserRequest,
        requestMeta(context),
      ),
  });

  defineRoute(app, {
    method: 'PATCH',
    path: '/admin/users/:id/username',
    operation: 'admin.users.username',
    auth: 'owner',
    params: AdminUserIdParams,
    body: AdminUsernamePatch,
    rateLimit: { limit: 20, windowMs: 60_000 },
    handler: async (context) =>
      context.deps.auth.changeAdminUsername(
        currentSession(context),
        (context.input.params as AdminUserIdParams).id,
        context.input.body as AdminUsernamePatch,
        requestMeta(context),
      ),
  });

  defineRoute(app, {
    method: 'PATCH',
    path: '/admin/users/:id/password',
    operation: 'admin.users.password',
    auth: 'owner',
    params: AdminUserIdParams,
    body: AdminPasswordPatch,
    rateLimit: { limit: 10, windowMs: 60_000 },
    handler: async (context) => {
      await context.deps.auth.resetAdminUserPassword(
        currentSession(context),
        (context.input.params as AdminUserIdParams).id,
        context.input.body as AdminPasswordPatch,
        requestMeta(context),
      );
      // 204：不返回任何密码状态或凭据信息。
      context.reply.code(204).send();
      return undefined;
    },
  });

  // ---------- 成员治理：显示名 / 停用启用 / 安全总览 / 定向吊销 ----------
  defineRoute(app, {
    method: 'PATCH',
    path: '/admin/users/:id/display-name',
    operation: 'admin.users.displayName',
    auth: 'owner',
    params: AdminUserIdParams,
    body: AdminDisplayNamePatch,
    rateLimit: { limit: 20, windowMs: 60_000 },
    handler: async (context) =>
      currentDeps(context).auth.setAdminDisplayName(
        currentSession(context),
        (context.input.params as AdminUserIdParams).id,
        context.input.body as AdminDisplayNamePatch,
        requestMeta(context),
      ),
  });

  defineRoute(app, {
    method: 'POST',
    path: '/admin/users/:id/suspend',
    operation: 'admin.users.suspend',
    auth: 'owner',
    params: AdminUserIdParams,
    body: AdminUserStatusRequest,
    rateLimit: { limit: 10, windowMs: 60_000 },
    handler: async (context) =>
      currentDeps(context).auth.suspendAdminUser(
        currentSession(context),
        (context.input.params as AdminUserIdParams).id,
        context.input.body as AdminUserStatusRequest,
        requestMeta(context),
      ),
  });

  defineRoute(app, {
    method: 'POST',
    path: '/admin/users/:id/resume',
    operation: 'admin.users.resume',
    auth: 'owner',
    params: AdminUserIdParams,
    body: AdminUserStatusRequest,
    rateLimit: { limit: 10, windowMs: 60_000 },
    handler: async (context) =>
      currentDeps(context).auth.resumeAdminUser(
        currentSession(context),
        (context.input.params as AdminUserIdParams).id,
        context.input.body as AdminUserStatusRequest,
        requestMeta(context),
      ),
  });

  defineRoute(app, {
    method: 'GET',
    path: '/admin/users/:id/security',
    operation: 'admin.users.security',
    auth: 'owner',
    params: AdminUserIdParams,
    rateLimit: { limit: 30, windowMs: 60_000 },
    handler: async (context) =>
      currentDeps(context).auth.getMemberSecurity(
        currentSession(context),
        (context.input.params as AdminUserIdParams).id,
      ),
  });

  defineRoute(app, {
    method: 'DELETE',
    path: '/admin/users/:id/sessions/:sessionId',
    operation: 'admin.users.sessionRevoke',
    auth: 'owner',
    params: AdminUserSessionParams,
    rateLimit: { limit: 20, windowMs: 60_000 },
    handler: async (context) => {
      const params = context.input.params as AdminUserSessionParams;
      return currentDeps(context).auth.revokeMemberSession(
        currentSession(context),
        params.id,
        params.sessionId,
        requestMeta(context),
      );
    },
  });

  defineRoute(app, {
    method: 'DELETE',
    path: '/admin/users/:id/sessions',
    operation: 'admin.users.sessionsRevoke',
    auth: 'owner',
    params: AdminUserIdParams,
    rateLimit: { limit: 10, windowMs: 60_000 },
    handler: async (context) =>
      currentDeps(context).auth.revokeMemberSessions(
        currentSession(context),
        (context.input.params as AdminUserIdParams).id,
        requestMeta(context),
      ),
  });

  defineRoute(app, {
    method: 'DELETE',
    path: '/admin/users/:id/passkeys/:passkeyId',
    operation: 'admin.users.passkeyRevoke',
    auth: 'owner',
    params: AdminUserPasskeyParams,
    rateLimit: { limit: 20, windowMs: 60_000 },
    handler: async (context) => {
      const params = context.input.params as AdminUserPasskeyParams;
      return currentDeps(context).auth.revokeMemberPasskey(
        currentSession(context),
        params.id,
        params.passkeyId,
        requestMeta(context),
      );
    },
  });

  defineRoute(app, {
    method: 'DELETE',
    path: '/admin/users/:id/recovery-codes',
    operation: 'admin.users.recoveryCodesRevoke',
    auth: 'owner',
    params: AdminUserIdParams,
    rateLimit: { limit: 10, windowMs: 60_000 },
    handler: async (context) =>
      currentDeps(context).auth.revokeMemberRecoveryCodes(
        currentSession(context),
        (context.input.params as AdminUserIdParams).id,
        requestMeta(context),
      ),
  });

  defineRoute(app, {
    method: 'GET',
    path: '/admin/stats',
    operation: 'admin.stats',
    auth: 'admin',
    query: EmptyRequest,
    rateLimit: { limit: 60, windowMs: 60_000 },
    handler: async ({ session, deps }) => {
      const { scope, admin } = adminContext({ session, deps });
      return admin.admin.stats(scope);
    },
  });

  defineRoute(app, {
    method: 'GET',
    path: '/admin/ops/status',
    operation: 'admin.ops.status',
    auth: 'admin',
    query: EmptyRequest,
    rateLimit: { limit: 60, windowMs: 60_000 },
    handler: async ({ session, deps }) => {
      const { admin } = adminContext({ session, deps });
      return admin.opsCenter.getStatus();
    },
  });

  defineRoute(app, {
    method: 'POST',
    path: '/admin/ops/actions',
    operation: 'admin.ops.action.create',
    auth: 'owner',
    body: AdminOpsActionRequest,
    successStatus: 202,
    rateLimit: { limit: 6, windowMs: 60_000 },
    handler: async ({ input, session, deps, request }) => {
      const { scope, admin } = adminContext({ session, deps });
      const body = input.body as AdminOpsActionRequest;
      return admin.opsCenter.createAction(scope, body, { requestId: request.id });
    },
  });

  defineRoute(app, {
    method: 'GET',
    path: '/admin/ops/actions/:requestId',
    operation: 'admin.ops.action.get',
    auth: 'admin',
    params: AdminOpsActionParams,
    rateLimit: { limit: 120, windowMs: 60_000 },
    handler: async ({ input, session, deps }) => {
      const { admin } = adminContext({ session, deps });
      const params = input.params as AdminOpsActionParams;
      return admin.opsCenter.getAction(params.requestId);
    },
  });

  defineRoute(app, {
    method: 'GET',
    path: '/admin/items',
    operation: 'admin.items.list',
    auth: 'admin',
    query: AdminItemsQuery,
    rateLimit: { limit: 120, windowMs: 60_000 },
    handler: async ({ input, session, deps }) => {
      const { scope, admin } = adminContext({ session, deps });
      // 查询已由共享 AdminItemsQuery 校验/补默认值；此处映射到 admin service 输入（undefined 字段不传）。
      const query = input.query as AdminItemsQuery;
      return admin.items.list(scope, {
        ...(query.status === undefined ? {} : { status: query.status }),
        ...(query.roomId === undefined ? {} : { roomId: query.roomId }),
        ...(query.cabinetId === undefined ? {} : { cabinetId: query.cabinetId }),
        ...(query.containerId === undefined ? {} : { containerId: query.containerId }),
        ...(query.cellKey === undefined ? {} : { cellKey: query.cellKey }),
        ...(query.category === undefined ? {} : { category: query.category }),
        ...(query.categoryId === undefined ? {} : { categoryId: query.categoryId }),
        ...(query.tag === undefined ? {} : { tag: query.tag }),
        ...(query.tagId === undefined ? {} : { tagId: query.tagId }),
        ...(query.favorite === undefined ? {} : { favorite: query.favorite }),
        ...(query.borrowed === undefined ? {} : { borrowed: query.borrowed }),
        ...(query.inbox === undefined ? {} : { inbox: query.inbox }),
        ...(query.trash === undefined ? {} : { trash: query.trash }),
        ...(query.q === undefined ? {} : { q: query.q }),
        sort: query.sort,
        ...(query.lowOnly === undefined ? {} : { lowOnly: query.lowOnly }),
        ...(query.filter === undefined ? {} : { filter: query.filter }),
        ...(query.filter === undefined && query.low === true ? { filter: 'low' as const } : {}),
        ...(query.filter === undefined && query.expiring === true ? { filter: 'expiring' as const } : {}),
        ...(query.cursor === undefined ? {} : { cursor: query.cursor }),
        limit: query.limit,
      });
    },
  });

  defineRoute(app, {
    method: 'POST',
    path: '/admin/items/bulk',
    operation: 'admin.items.bulk',
    auth: 'admin',
    body: BulkItemsRequest,
    idempotency: true,
    successStatus: 200,
    handler: async ({ input, session, deps, request }) => {
      const { scope, admin } = adminContext({ session, deps });
      const body = input.body as BulkItemsRequest;
      return admin.items.bulk(scope, body, request.id);
    },
  });

  defineRoute(app, {
    method: 'POST',
    path: '/admin/items/exports',
    operation: 'admin.items.exports',
    auth: 'admin',
    body: AdminExportQuery,
    idempotency: true,
    successStatus: 202,
    handler: async ({ input, session, deps, request }) => {
      const { scope, admin } = adminContext({ session, deps });
      const body = input.body as AdminExportQuery;
      return deps.uow.run(scope, { requestId: request.id, ...ADMIN_WRITE_TIMEOUT }, async (tx) =>
        admin.exports.createAdminItemsExport(
          tx,
          { format: body.format, filters: body.filters },
          { userId: session?.userId ?? '', requestId: request.id },
        ),
      );
    },
  });

  defineRoute(app, {
    method: 'GET',
    path: '/admin/jobs',
    operation: 'admin.jobs.list',
    auth: 'admin',
    query: AdminJobsQuery,
    rateLimit: { limit: 120, windowMs: 60_000 },
    handler: async ({ input, session, deps }) => {
      const { scope, admin } = adminContext({ session, deps });
      const query = input.query as AdminJobsQuery;
      return admin.jobsAdmin.list(scope.familyId, {
        ...(query.status === undefined ? {} : { status: query.status }),
        ...(query.type === undefined ? {} : { type: query.type }),
        ...(query.typePrefix === undefined ? {} : { typePrefix: query.typePrefix }),
        ...(query.cursor === undefined ? {} : { cursor: query.cursor }),
        limit: query.limit,
      });
    },
  });

  defineRoute(app, {
    method: 'GET',
    path: '/admin/audit',
    operation: 'admin.audit.list',
    auth: 'admin',
    query: AdminAuditQuery,
    rateLimit: { limit: 120, windowMs: 60_000 },
    handler: async ({ input, session, deps }) => {
      const { scope, admin } = adminContext({ session, deps });
      const query = input.query as AdminAuditQuery;
      return admin.admin.audit(scope.familyId, {
        ...(query.action === undefined ? {} : { action: query.action }),
        ...(query.actionPrefix === undefined ? {} : { actionPrefix: query.actionPrefix }),
        ...(query.actorId === undefined ? {} : { actorId: query.actorId }),
        ...(query.entityType === undefined ? {} : { entityType: query.entityType }),
        ...(query.entityId === undefined ? {} : { entityId: query.entityId }),
        ...(query.result === undefined ? {} : { result: query.result }),
        ...(query.createdFrom === undefined ? {} : { createdFrom: query.createdFrom }),
        ...(query.createdTo === undefined ? {} : { createdTo: query.createdTo }),
        ...(query.cursor === undefined ? {} : { cursor: query.cursor }),
        limit: query.limit,
      });
    },
  });

  defineRoute(app, {
    method: 'GET',
    path: '/admin/items/import/template',
    operation: 'admin.items.import.template',
    auth: 'admin',
    handler: async ({ session, deps }) => {
      const { admin } = adminContext({ session, deps });
      return admin.items.getImportTemplate();
    },
  });

  defineRoute(app, {
    method: 'POST',
    path: '/admin/items/import/preview',
    operation: 'admin.items.import.preview',
    auth: 'admin',
    body: ImportPreviewRequest,
    successStatus: 200,
    handler: async ({ input, session, deps }) => {
      const { scope, admin } = adminContext({ session, deps });
      const body = input.body as ImportPreviewRequest;
      return admin.items.previewImport(scope, body.fileId);
    },
  });

  defineRoute(app, {
    method: 'POST',
    path: '/admin/items/import/apply',
    operation: 'admin.items.import.apply',
    auth: 'admin',
    body: ImportApplyRequest,
    idempotency: true,
    successStatus: 200,
    handler: async ({ input, session, deps, request }) => {
      const { scope, admin } = adminContext({ session, deps });
      const body = input.body as ImportApplyRequest;
      return admin.items.applyImport(scope, body, request.id);
    },
  });

  defineRoute(app, {
    method: 'POST',
    path: '/admin/items/import/:batchId/rollback',
    operation: 'admin.items.import.rollback',
    auth: 'admin',
    params: ImportBatchParams,
    idempotency: true,
    successStatus: 200,
    handler: async ({ input, session, deps, request }) => {
      const { scope, admin } = adminContext({ session, deps });
      const params = input.params as ImportBatchParams;
      return admin.items.rollbackImport(scope, params.batchId, request.id);
    },
  });

  defineRoute(app, {
    method: 'GET',
    path: '/admin/ops/storage',
    operation: 'admin.ops.storage',
    auth: 'admin',
    query: EmptyRequest,
    handler: async ({ session, deps }) => {
      const { scope, admin } = adminContext({ session, deps });
      return admin.admin.storage(scope.familyId);
    },
  });

  // ---------- CSV 导入上传（替代「运维预置 fileId」；owner/admin） ----------
  defineRoute(app, {
    method: 'POST',
    path: '/admin/items/import/uploads',
    operation: 'admin.items.import.upload.create',
    auth: 'admin',
    body: AdminImportUploadRequest,
    idempotency: true,
    successStatus: 201,
    rateLimit: { limit: 10, windowMs: 60_000 },
    handler: async ({ input, session, deps, request }) => {
      const { scope, admin } = adminContext({ session, deps });
      return admin.importUploads.create(scope, input.body as AdminImportUploadRequest, {
        requestId: request.id,
      });
    },
  });

  defineRoute(app, {
    method: 'GET',
    path: '/admin/items/import/uploads/:uploadId',
    operation: 'admin.items.import.upload.status',
    auth: 'admin',
    params: AdminImportUploadParams,
    rateLimit: { limit: 120, windowMs: 60_000 },
    handler: async ({ input, session, deps }) => {
      const { scope, admin } = adminContext({ session, deps });
      const params = input.params as AdminImportUploadParams;
      return admin.importUploads.getStatus(scope, params.uploadId);
    },
  });

  defineRoute(app, {
    method: 'POST',
    path: '/admin/items/import/uploads/:uploadId/abort',
    operation: 'admin.items.import.upload.abort',
    auth: 'admin',
    params: AdminImportUploadParams,
    rateLimit: { limit: 30, windowMs: 60_000 },
    handler: async ({ input, session, deps, request }) => {
      const { scope, admin } = adminContext({ session, deps });
      const params = input.params as AdminImportUploadParams;
      return admin.importUploads.abort(scope, params.uploadId, { requestId: request.id });
    },
  });

  // 原始字节流上传（独立作用域只注册该 content-type parser；与媒体上传同模式）。
  app.register(async (plugin) => {
    plugin.addContentTypeParser(IMPORT_CSV_CONTENT_TYPE, (_request, payload, done) => {
      done(null, payload);
    });
    plugin.put(
      '/api/v1/admin/items/import/uploads/:uploadId/content',
      { bodyLimit: IMPORT_CSV_MAX_BYTES },
      async (request, reply) => {
        const session = await authenticate(request, app.deps, 'admin');
        const scope = requireScope(session as SessionContext);
        const params = AdminImportUploadParams.parse(request.params);
        const contentType = (request.headers['content-type'] ?? '').split(';')[0]?.trim().toLowerCase();
        if (contentType !== IMPORT_CSV_CONTENT_TYPE) {
          throw new HttpError('UNSUPPORTED_FORMAT', '导入文件必须使用 text/csv（UTF-8）字节流上传');
        }
        const body = request.body;
        if (typeof body !== 'object' || body === null || !(Symbol.asyncIterator in (body as object))) {
          throw new HttpError('VALIDATION_FAILED', '导入内容必须是 text/csv 字节流');
        }
        const { admin } = adminContext({ session: session as SessionContext, deps: app.deps });
        const result = await admin.importUploads.writeContent(
          scope,
          params.uploadId,
          body as AsyncIterable<Uint8Array>,
          { requestId: request.id },
        );
        reply.code(200).send(result);
      },
    );
  });

  // ---------- 低风险任务操作（重试/取消；任务管理服务已具备能力，补齐 Web 入口） ----------
  defineRoute(app, {
    method: 'POST',
    path: '/admin/jobs/:id/retry',
    operation: 'admin.jobs.retry',
    auth: 'admin',
    params: AdminJobParams,
    idempotency: true,
    rateLimit: { limit: 20, windowMs: 60_000 },
    handler: async ({ input, session, deps, request }) => {
      const { scope, admin } = adminContext({ session, deps });
      const params = input.params as AdminJobParams;
      return admin.jobsAdmin.retry({
        familyId: scope.familyId,
        jobId: params.id,
        actorUserId: session?.userId ?? null,
        requestId: request.id,
      });
    },
  });

  defineRoute(app, {
    method: 'POST',
    path: '/admin/jobs/:id/cancel',
    operation: 'admin.jobs.cancel',
    auth: 'admin',
    params: AdminJobParams,
    idempotency: true,
    rateLimit: { limit: 20, windowMs: 60_000 },
    handler: async ({ input, session, deps }) => {
      const { scope, admin } = adminContext({ session, deps });
      const params = input.params as AdminJobParams;
      return admin.jobsAdmin.cancel(scope.familyId, params.id);
    },
  });

  // ---------- 家庭导出（契约归属 §7.2 家庭域；暂由 admin 路由承载） ----------
  defineRoute(app, {
    method: 'POST',
    path: '/family/export',
    operation: 'family.export.create',
    auth: 'admin',
    body: ExportFamilyRequest,
    idempotency: true,
    successStatus: 202,
    handler: async ({ input, session, deps, request }) => {
      const { scope, admin } = adminContext({ session, deps });
      const body = input.body as ExportFamilyRequest;
      return deps.uow.run(scope, { requestId: request.id, ...ADMIN_WRITE_TIMEOUT }, async (tx) =>
        admin.exports.createFamilyExport(
          tx,
          { format: body.format, includePhotos: body.includePhotos },
          { userId: session?.userId ?? '', requestId: request.id },
        ),
      );
    },
  });

  defineRoute(app, {
    method: 'GET',
    path: '/family/export/:exportJobId',
    operation: 'family.export.status',
    auth: 'admin',
    params: ExportJobIdParams,
    handler: async ({ input, session, deps }) => {
      const { scope, admin } = adminContext({ session, deps });
      const params = input.params as ExportJobIdParams;
      return admin.exports.getStatus(scope.familyId, params.exportJobId);
    },
  });
}
