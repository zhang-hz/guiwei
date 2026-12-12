/**
 * 客户端优先渲染路由（P0）：渲染客户端注册/心跳/下线、任务领取/完成/取消确认、版本清单与任务创建。
 *
 * 端点（设计 `clay-client-model-system-design.md` §5.2）：
 * - GET    /render-clients/config                 灰度/租约配置（客户端启动读取）
 * - GET    /render-clients/versions               期望版本清单（IR/kit/compiler/preset/viewset/renderer/three）
 * - POST   /render-clients/register               注册渲染客户端（家庭成员；会话绑定 + 版本校验）
 * - POST   /render-clients/:id/heartbeat          心跳（刷新在线/任务租约；返回 revoke/needReload/canceledTaskIds）
 * - DELETE /render-clients/:id                    下线（尽力释放其任务）
 * - POST   /render-jobs                           创建客户端优先渲染任务（admin；无客户端/灰度关闭 → 服务端兜底入队）
 * - POST   /render-jobs/claim                     轮询领取任务（单客户端串行租约）
 * - POST   /render-jobs/:id/release               主动释放任务（回到队列）
 * - POST   /render-jobs/:id/complete              上传渲染产物（octet-stream 帧：u32 LE receiptLen | receipt | images）
 * - POST   /render-jobs/:id/cancel-ack            确认服务端取消/兜底（清理占用并停止渲染）
 *
 * 边界：只做鉴权/入参/响应组装；协调器状态机在 `packages/backend/src/modules/clay/render-lease.ts`；
 * 本文件不写 SQL。媒体落盘在 API 进程（与 worker 共享 media root），内容寻址去重。
 *
 * 灰度：`CLAY_CLIENT_RENDER_ENABLED=1` + 可选 `CLAY_CLIENT_RENDER_FAMILIES`（逗号分隔家庭 id）。
 * 该配置读取在组合根（`readClayRenderLeaseConfig`），未改根 config schema（P3 灰度开关最小实现）。
 */
import {
  clay,
  createLocalMediaStore,
  createMediaDerivativeService,
} from '@guiwei/backend';
import {
  ClayRenderClaimRequest,
  ClayRenderClientConfigResponse,
  ClayRenderClientRegisterRequest,
  ClayRenderHeartbeatRequest,
  ClayRenderReleaseRequest,
  CLAY_RENDER_CLIENT_MAX_FRAME_BYTES,
  type ClayRenderClientPurpose,
  type ClayRenderVersionManifestResponse,
} from '@guiwei/shared/schemas/clay-render-client';
import { API_BASE_PATH } from '@guiwei/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

import type { ApiDependencies, SessionContext } from '../deps.js';
import { HttpError } from '../plugins/errors.js';
import { authenticate, requireScope } from '../plugins/session.js';
import { defineRoute } from '../plugins/validation.js';

/** 客户端注册/心跳/领取/释放/完成统一缓存（按依赖容器复用）。 */
interface RenderLeaseBundle {
  readonly lease: clay.ClayRenderLeaseDeps;
  readonly revisions: clay.ClayRevisionService;
  readonly registry: clay.RenderClientRegistry;
  readonly tasks: clay.RenderTaskService;
}

const bundlesByDeps = new WeakMap<ApiDependencies, RenderLeaseBundle>();

/** 构造协调器依赖（API 进程：媒体根目录来自部署配置；渲染客户端不在 API 使用）。 */
function renderLeaseBundle(deps: ApiDependencies): RenderLeaseBundle {
  const existing = bundlesByDeps.get(deps);
  if (existing !== undefined) return existing;
  const revisions = new clay.ClayRevisionService({ compiler: clay.createClayCompilerPort() });
  const derivatives = createMediaDerivativeService(
    createLocalMediaStore({ root: deps.config.media.root }),
  );
  const lease: clay.ClayRenderLeaseDeps = {
    config: clay.readClayRenderLeaseConfig(process.env),
    revisions,
    derivatives,
    store: clay.createClayRenderJobStore(),
    logger: deps.logger,
  };
  const bundle: RenderLeaseBundle = {
    lease,
    revisions,
    registry: new clay.RenderClientRegistry(lease),
    tasks: new clay.RenderTaskService({ lease }),
  };
  bundlesByDeps.set(deps, bundle);
  return bundle;
}

/** 当前会话（公共辅助，与 models-clay 一致）。 */
function currentSession(context: { readonly session: SessionContext | undefined }): SessionContext {
  if (context.session === undefined) {
    throw new HttpError('AUTH_REQUIRED', '需要先登录');
  }
  return context.session;
}

/** 请求体 schema：创建渲染任务。 */
const CreateRenderTaskRequest = z.strictObject({
  modelId: z.string().uuid(),
  revision: z.number().int().min(1),
  purpose: z.enum(['model_render', 'authoring_preview']).optional(),
  deadlineMs: z.number().int().min(1_000).max(1_800_000).optional(),
});

/** 释放请求（路径参数 + body）。 */
const ReleaseParams = z.strictObject({ id: z.string().uuid() });
/** 客户端/任务路径参数。 */
const IdParams = z.strictObject({ id: z.string().uuid() });

/** 错误映射：协调器细码 → Problem 稳定码 + 细码扩展。 */
function toHttpError(error: unknown): never {
  if (error instanceof clay.ClayRenderLeaseError) {
    const code =
      error.httpStatus === 404
        ? 'NOT_FOUND'
        : error.httpStatus === 409
          ? 'CONFLICT'
          : error.httpStatus === 403
            ? 'FORBIDDEN'
            : 'VALIDATION_FAILED';
    throw new HttpError(code, error.message, {
      errors: [{ path: 'renderLease', message: error.code, ...(error.details as Record<string, unknown>) }],
    });
  }
  throw error;
}

/** 创建客户端优先任务的响应。 */
export interface ClayCreateRenderTaskResponse {
  /** 客户端优先任务 id；null 表示已走服务端兜底。 */
  readonly taskId: string | null;
  /** 兜底 job id；null 表示客户端优先。 */
  readonly jobId: string | null;
  /** 服务端/客户端分支（客户端只展示状态，不暴露内部实现差异以外的细节）。 */
  readonly mode: 'client' | 'server';
}

/**
 * 注册客户端优先渲染路由。
 *
 * @param app Fastify 实例（已装饰 deps）。
 */
export function registerClayRenderClientRoutes(app: FastifyInstance): void {
  defineRoute(app, {
    method: 'GET',
    path: '/render-clients/config',
    operation: 'render.clients.config',
    auth: 'member',
    handler: async ({ session, deps }) => {
      const scope = requireScope(currentSession({ session }));
      const bundle = renderLeaseBundle(deps);
      const enabled = clay.isClientRenderEnabled(bundle.lease, scope.familyId);
      const response: ClayRenderClientConfigResponse = {
        protocolVersion: 1,
        clientRenderEnabled: enabled,
        heartbeatTtlMs: bundle.lease.config.heartbeatTtlMs,
        leaseTtlMs: bundle.lease.config.leaseTtlMs,
        maxFrameBytes: CLAY_RENDER_CLIENT_MAX_FRAME_BYTES,
        views: ['hero', 'thumb', 'front', 'right', 'back', 'left'],
      };
      return response;
    },
  });

  defineRoute(app, {
    method: 'GET',
    path: '/render-clients/versions',
    operation: 'render.clients.versions',
    auth: 'member',
    handler: async ({ session, deps }): Promise<ClayRenderVersionManifestResponse> => {
      currentSession({ session });
      return renderLeaseBundle(deps).registry.versionManifest();
    },
  });

  defineRoute(app, {
    method: 'POST',
    path: '/render-clients/register',
    operation: 'render.clients.register',
    auth: 'member',
    body: ClayRenderClientRegisterRequest,
    rateLimit: { limit: 20, windowMs: 60_000 },
    handler: async ({ input, session, deps, request }) => {
      const scope = requireScope(currentSession({ session }));
      const body = input.body as z.infer<typeof ClayRenderClientRegisterRequest>;
      const bundle = renderLeaseBundle(deps);
      try {
        const registered = await deps.uow.run(scope, { requestId: request.id }, (tx) =>
          clay.registerRenderClient(bundle.lease, tx, {
            familyId: scope.familyId,
            userId: scope.userId,
            sessionId: currentSession({ session }).sessionId,
            request: body,
          }),
        );
        return registered.response;
      } catch (error: unknown) {
        toHttpError(error);
      }
    },
  });

  defineRoute(app, {
    method: 'POST',
    path: '/render-clients/:id/heartbeat',
    operation: 'render.clients.heartbeat',
    auth: 'member',
    params: IdParams,
    body: ClayRenderHeartbeatRequest,
    handler: async ({ input, session, deps, request }) => {
      const scope = requireScope(currentSession({ session }));
      const params = input.params as z.infer<typeof IdParams>;
      const body = input.body as z.infer<typeof ClayRenderHeartbeatRequest>;
      const bundle = renderLeaseBundle(deps);
      try {
        return await deps.uow.run(scope, { requestId: request.id }, (tx) =>
          clay.heartbeatRenderClient(bundle.lease, tx, {
            clientId: params.id,
            familyId: scope.familyId,
            sessionId: currentSession({ session }).sessionId,
            request: body,
          }),
        );
      } catch (error: unknown) {
        toHttpError(error);
      }
    },
  });

  defineRoute(app, {
    method: 'DELETE',
    path: '/render-clients/:id',
    operation: 'render.clients.release',
    auth: 'member',
    params: IdParams,
    successStatus: 200,
    handler: async ({ input, session, deps, request }) => {
      const scope = requireScope(currentSession({ session }));
      const params = input.params as z.infer<typeof IdParams>;
      const bundle = renderLeaseBundle(deps);
      await deps.uow.run(scope, { requestId: request.id }, (tx) =>
        clay.releaseRenderClient(bundle.lease, tx, {
          clientId: params.id,
          familyId: scope.familyId,
          sessionId: currentSession({ session }).sessionId,
        }),
      );
      return { released: true };
    },
  });

  defineRoute(app, {
    method: 'POST',
    path: '/render-jobs',
    operation: 'render.jobs.create',
    auth: 'admin',
    body: CreateRenderTaskRequest,
    successStatus: 202,
    rateLimit: { limit: 30, windowMs: 60_000 },
    handler: async ({ input, session, deps, request }): Promise<ClayCreateRenderTaskResponse> => {
      const scope = requireScope(currentSession({ session }));
      const body = input.body as z.infer<typeof CreateRenderTaskRequest>;
      const bundle = renderLeaseBundle(deps);
      const purpose: ClayRenderClientPurpose = body.purpose ?? 'model_render';
      const created = await deps.uow.run(scope, { requestId: request.id }, (tx) =>
        bundle.tasks.create(tx, {
          familyId: scope.familyId,
          userId: scope.userId,
          modelId: body.modelId,
          revision: body.revision,
          kind: purpose === 'model_render' ? 'final-five' : 'author-check',
          ...(body.deadlineMs === undefined ? {} : { deadlineMs: body.deadlineMs }),
        }),
      );
      if (created.taskId !== null) {
        return { taskId: created.taskId, jobId: null, mode: 'client' };
      }
      // 无在线客户端/灰度关闭：服务端兜底（与既有 admin render 端点一致的入队路径）。
      const enqueued = await deps.uow.run(scope, { requestId: request.id }, (tx) =>
        clay.enqueueClayRender({ jobs: deps.jobs, revisions: bundle.revisions }, tx, {
          modelId: body.modelId,
          revision: body.revision,
          familyId: scope.familyId,
          requestId: request.id,
        }),
      );
      return { taskId: null, jobId: enqueued.jobId, mode: 'server' };
    },
  });

  defineRoute(app, {
    method: 'POST',
    path: '/render-jobs/claim',
    operation: 'render.jobs.claim',
    auth: 'member',
    body: ClayRenderClaimRequest,
    rateLimit: { limit: 120, windowMs: 60_000 },
    handler: async ({ input, session, deps, request }) => {
      const scope = requireScope(currentSession({ session }));
      const body = input.body as z.infer<typeof ClayRenderClaimRequest>;
      const bundle = renderLeaseBundle(deps);
      // 领取凭据 = 客户端 id 由注册下发；这里用请求头 `x-clay-render-client-id` 传递（避免 Cookie 绑定多端冲突）。
      const clientId = readClientId(request.headers['x-clay-render-client-id']);
      try {
        return await deps.uow.run(scope, { requestId: request.id }, (tx) =>
          clay.claimRenderLeaseTask(bundle.lease, tx, {
            clientId,
            familyId: scope.familyId,
            sessionId: currentSession({ session }).sessionId,
            ...(body.purpose === undefined ? {} : { purpose: body.purpose }),
          }),
        );
      } catch (error: unknown) {
        toHttpError(error);
      }
    },
  });

  defineRoute(app, {
    method: 'POST',
    path: '/render-jobs/:id/release',
    operation: 'render.jobs.release',
    auth: 'member',
    params: ReleaseParams,
    body: ClayRenderReleaseRequest,
    handler: async ({ input, session, deps, request }) => {
      const scope = requireScope(currentSession({ session }));
      const params = input.params as z.infer<typeof ReleaseParams>;
      const body = input.body as z.infer<typeof ClayRenderReleaseRequest>;
      const bundle = renderLeaseBundle(deps);
      const clientId = readClientId(request.headers['x-clay-render-client-id']);
      try {
        await deps.uow.run(scope, { requestId: request.id }, (tx) =>
          clay.releaseRenderLeaseTask(bundle.lease, tx, {
            clientId,
            familyId: scope.familyId,
            taskId: params.id,
            sessionId: currentSession({ session }).sessionId,
            ...(body.reason === undefined ? {} : { reason: body.reason }),
          }),
        );
        return { released: true };
      } catch (error: unknown) {
        toHttpError(error);
      }
    },
  });

  defineRoute(app, {
    method: 'POST',
    path: '/render-jobs/:id/cancel-ack',
    operation: 'render.jobs.cancelAck',
    auth: 'member',
    params: IdParams,
    handler: async ({ input, session, deps, request }) => {
      const scope = requireScope(currentSession({ session }));
      const params = input.params as z.infer<typeof IdParams>;
      const clientId = readClientId(request.headers['x-clay-render-client-id']);
      const bundle = renderLeaseBundle(deps);
      try {
        const acknowledged = await deps.uow.run(scope, { requestId: request.id }, (tx) =>
          bundle.registry.acknowledgeCancel(tx, {
            clientId,
            familyId: scope.familyId,
            sessionId: currentSession({ session }).sessionId,
            taskId: params.id,
          }),
        );
        return { acknowledged };
      } catch (error: unknown) {
        toHttpError(error);
      }
    },
  });

  // 二进制上传（不走 defineRoute 的 JSON 校验；鉴权/错误映射与其它路由同源）。
  app.register(async (plugin) => {
    plugin.addContentTypeParser('application/octet-stream', { parseAs: 'buffer' }, (_request, body, done) => {
      done(null, body);
    });
    plugin.post(
    `${API_BASE_PATH}/render-jobs/:id/complete`,
    { bodyLimit: CLAY_RENDER_CLIENT_MAX_FRAME_BYTES },
    async (request, reply) => {
      const session = await authenticate(request, app.deps, 'member');
      const scope = requireScope(session as SessionContext);
      const params = IdParams.safeParse(request.params);
      if (!params.success) {
        throw new HttpError('VALIDATION_FAILED', 'path 参数校验失败');
      }
      const body = request.body;
      if (!Buffer.isBuffer(body) || body.byteLength === 0) {
        throw new HttpError('VALIDATION_FAILED', '上传体必须是非空 application/octet-stream');
      }
      const bundle = renderLeaseBundle(app.deps);
      const clientId = readClientId(request.headers['x-clay-render-client-id']);
      try {
        await app.deps.uow.run(scope, { requestId: request.id }, (tx) =>
          clay.assertRenderClientSession(tx, {
            clientId,
            familyId: scope.familyId,
            sessionId: currentSession({ session }).sessionId,
          }),
        );
        const begun = await app.deps.uow.run(scope, { requestId: request.id }, (tx) =>
          clay.beginClientUpload(bundle.lease, tx, {
            clientId,
            familyId: scope.familyId,
            taskId: params.data.id,
            frameBytes: body,
          }),
        );
        if ('replayed' in begun) {
          reply.header('x-idempotent-replay', '1');
          return reply.send(begun.replayed);
        }
        const completed = await app.deps.uow.run(
          scope,
          { requestId: request.id, statementTimeoutMs: 10_000, timeoutMs: 20_000 },
          (tx) => clay.commitClientUpload(bundle.lease, tx, begun.plan),
        );
        return reply.status(200).send(completed);
      } catch (error: unknown) {
        toHttpError(error);
      }
    },
    );
  });
}

/** 读取客户端 id 请求头（`x-clay-render-client-id`；缺失/非法 → 422）。 */
function readClientId(value: string | string[] | undefined): string {
  const raw = Array.isArray(value) ? value[0] : value;
  const parsed = z.string().uuid().safeParse(raw);
  if (!parsed.success) {
    throw new HttpError('VALIDATION_FAILED', '缺少/非法 x-clay-render-client-id 请求头');
  }
  return parsed.data;
}
