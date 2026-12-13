import {
  API_BASE_PATH,
  CompleteUploadRequest,
  CreateUploadRequest,
  FileIdParams,
  UploadIdParams,
} from '@guiwei/shared';
import { runWithRequestContext, createMediaServices, type MediaServices } from '@guiwei/backend';
import type { FastifyInstance } from 'fastify';

import type { ApiDependencies, SessionContext } from '../deps.js';
import { HttpError } from '../plugins/errors.js';
import {
  applyPublicContentHeaders,
  isPublicContentNotModified,
} from '../plugins/public-content.js';
import { authenticate, requireScope } from '../plugins/session.js';
import { defineRoute, parseInput } from '../plugins/validation.js';

/**
 * 媒体与上传域路由（data-and-api §7.11、§6.8、§6.10）。
 *
 * 端点：
 * - `POST /media/uploads`（编辑 + 幂等）：创建上传会话，返回 contentUrl/maxBytes/expiresAt；
 * - `PUT /media/uploads/:id/content`（编辑，仅创建者）：`application/octet-stream` 原始字节流；
 * - `GET /media/uploads/:id`（编辑，仅创建者）：上传状态；
 * - `POST /media/uploads/:id/complete`（编辑 + 幂等）：哈希/格式校验后提交文件并排队缩略图；
 * - `POST /media/uploads/:id/abort`（编辑，仅创建者）：取消上传；
 * - `GET /media/:fileId/content`（成员，同家庭）：内容寻址二进制访问（ETag/长期缓存/nosniff）；
 * - `GET /cdn/media/:fileId/content`（公开能力 URL，无会话）：只允许家庭图片类文件，
 *   长期公共缓存 + CORS/CORP；导出归档等敏感 kind 返回 404。
 *
 * 边界：路由只做鉴权标签、入参校验、流式响应与状态码；不写 SQL、不读 `process.env`；
 * 媒体服务按依赖容器懒装配（组合根在 `createMediaServices`）；公开路由不读取 Cookie。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §7.11、§6.8、§6.10；
 * `docs/architecture/backend/media-and-models.md` §5。ADR-158（HEIC/MIME/去重口径）。
 */

/** 媒体服务缓存：同一依赖容器复用一份服务图（含本地存储实例）。 */
const servicesByDeps = new WeakMap<ApiDependencies, MediaServices>();

/**
 * 读取/创建媒体服务集合。
 *
 * @param deps API 依赖容器。
 * @returns 媒体服务集合。
 */
export function mediaServices(deps: ApiDependencies): MediaServices {
  const existing = servicesByDeps.get(deps);
  if (existing !== undefined) {
    return existing;
  }
  const created = createMediaServices({
    uow: deps.uow,
    config: deps.config.media,
    jobs: deps.jobs,
    ...(deps.config.cdnBaseUrl === undefined ? {} : { cdnBaseUrl: deps.config.cdnBaseUrl }),
    ...(deps.logger === undefined ? {} : { logger: deps.logger }),
    ...(deps.clock === undefined ? {} : { now: deps.clock }),
  });
  servicesByDeps.set(deps, created);
  return created;
}

/** 当前已认证会话（编辑器端点由 auth 标签保证非空）。 */
function currentSession(context: { readonly session: SessionContext | undefined }): SessionContext {
  if (context.session === undefined) {
    throw new HttpError('AUTH_REQUIRED', '需要先登录');
  }
  return context.session;
}

/**
 * 注册媒体路由。
 *
 * @param app Fastify 实例与注入依赖。
 */
export function registerMediaRoutes(app: FastifyInstance): void {
  // ---------- 上传三段式：begin → content → complete ----------
  defineRoute(app, {
    method: 'POST',
    path: '/media/uploads',
    operation: 'media.upload.create',
    auth: 'editor',
    body: CreateUploadRequest,
    idempotency: true,
    successStatus: 201,
    rateLimit: { limit: 30, windowMs: 60_000 },
    handler: async (context) => {
      const scope = requireScope(currentSession(context));
      return mediaServices(context.deps).upload.createUpload(scope, context.input.body as never, context.request.id);
    },
  });

  defineRoute(app, {
    method: 'GET',
    path: '/media/uploads/:id',
    operation: 'media.upload.status',
    auth: 'editor',
    params: UploadIdParams,
    handler: async (context) => {
      const scope = requireScope(currentSession(context));
      return mediaServices(context.deps).upload.getStatus(scope, (context.input.params as { id: string }).id);
    },
  });

  defineRoute(app, {
    method: 'POST',
    path: '/media/uploads/:id/complete',
    operation: 'media.upload.complete',
    auth: 'editor',
    params: UploadIdParams,
    body: CompleteUploadRequest,
    idempotency: true,
    successStatus: 201,
    handler: async (context) => {
      const scope = requireScope(currentSession(context));
      const params = context.input.params as { id: string };
      const body = context.input.body as { sha256: string };
      return mediaServices(context.deps).upload.complete(scope, params.id, body.sha256, context.request.id);
    },
  });

  defineRoute(app, {
    method: 'POST',
    path: '/media/uploads/:id/abort',
    operation: 'media.upload.abort',
    auth: 'editor',
    params: UploadIdParams,
    handler: async (context) => {
      const scope = requireScope(currentSession(context));
      await mediaServices(context.deps).upload.abort(
        scope,
        (context.input.params as { id: string }).id,
        context.request.id,
      );
      return { ok: true as const };
    },
  });

  // ---------- 文件下载（成员，同家庭；不透明 fileId） ----------
  // 直接注册而非 defineRoute：Fastify 的 async handler 需把流作为「返回值」交给框架发送；
  // 若在 handler 内 reply.send(stream) 后返回 undefined，响应会丢失流内容（已用最小探针验证）。
  app.get(`${API_BASE_PATH}/media/:fileId/content`, async (request, reply) => {
    const stream = await runWithRequestContext({ requestId: request.id }, async () => {
      const session = await authenticate(request, app.deps, 'member');
      const scope = requireScope(session as SessionContext);
      const params = parseInput(FileIdParams, request.params, 'path');
      const handle = await mediaServices(app.deps).access.openContent(scope, params.fileId);
      const ifNoneMatch = request.headers['if-none-match'];
      if (
        typeof ifNoneMatch === 'string' &&
        ifNoneMatch.split(',').some((candidate) => candidate.trim() === handle.etag)
      ) {
        await reply.code(304).send();
        return undefined;
      }
      reply
        .header('cache-control', 'private, max-age=31536000, immutable')
        .header('etag', handle.etag)
        .header('x-content-type-options', 'nosniff')
        .header('content-type', handle.file.mime)
        .header('content-disposition', handle.file.kind === 'export_archive' ? 'attachment' : 'inline');
      return handle.stream;
    });
    return stream;
  });

  // ---------- 公开 CDN 媒体内容（能力 URL；无会话；只允许家庭图片类） ----------
  // 与私有路由共用同一文件行与存储读取，但跳过会话解析：URL 中的不可枚举 UUID 即读取权限。
  // 响应使用长期公共缓存与 CORS/CORP，供 <img> 与 CDN 边缘直接消费；导出归档等 kind 由服务层 404。
  app.get(`${API_BASE_PATH}/cdn/media/:fileId/content`, async (request, reply) => {
    const stream = await runWithRequestContext({ requestId: request.id }, async () => {
      const params = parseInput(FileIdParams, request.params, 'path');
      const handle = await mediaServices(app.deps).access.openPublicContent(params.fileId);
      applyPublicContentHeaders(reply, handle.etag);
      if (isPublicContentNotModified(request, handle.etag)) {
        await reply.code(304).send();
        return undefined;
      }
      reply
        .header('content-type', handle.file.mime)
        .header('content-length', String(handle.file.size_bytes))
        .header('content-disposition', 'inline');
      return handle.stream;
    });
    return stream;
  });

  // ---------- 原始字节上传（octet-stream 流式；独立作用域只注册该 content-type parser） ----------
  app.register(async (plugin) => {
    plugin.addContentTypeParser('application/octet-stream', (_request, payload, done) => {
      done(null, payload);
    });
    plugin.put(
      `${API_BASE_PATH}/media/uploads/:id/content`,
      { bodyLimit: app.deps.config.media.uploadMaxBytes },
      async (request, reply) => {
        await runWithRequestContext({ requestId: request.id }, async () => {
          const session = await authenticate(request, app.deps, 'editor');
          const scope = requireScope(session as SessionContext);
          const params = parseInput(UploadIdParams, request.params, 'path');
          const contentType = (request.headers['content-type'] ?? '').split(';')[0]?.trim().toLowerCase();
          if (contentType !== 'application/octet-stream') {
            throw new HttpError('UNSUPPORTED_FORMAT', '上传内容必须使用 application/octet-stream 字节流');
          }
          const body = request.body;
          if (typeof body !== 'object' || body === null || !(Symbol.asyncIterator in (body as object))) {
            throw new HttpError('VALIDATION_FAILED', '上传内容必须是 application/octet-stream 字节流');
          }
          const result = await mediaServices(app.deps).upload.writeContent(
            scope,
            params.id,
            body as AsyncIterable<Uint8Array>,
            request.id,
          );
          reply.code(200).send(result);
        });
      },
    );
  });
}

/** 上传分片（P1 边界）不注册路由：首版前端不渲染分片入口，保留契约与 DDL。 */
