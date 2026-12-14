/**
 * 模型库环境级管理路由：只读状态/健康、发行物导出/导入 dry-run/apply、Profile preflight/cutover、
 * 导入资产内容寻址暂存。
 *
 * 职责：管理员环境级操作的传输层编排：鉴权标签、入参校验、会话执行者快照、原始字节暂存与
 * 响应状态码；业务规则在 `@guiwei/backend` 的模型库 release/profile 服务。
 *
 * 边界：不写 SQL、不做权限判定；导出/dry-run/preflight 只读；apply/cutover 使用幂等键；
 * 资产暂存（`PUT /model-assets/:sha256`）只接受 `application/octet-stream` 原始字节。
 * 依赖方向：`@guiwei/backend` 模型库服务、API 传输插件与媒体服务；禁止路由间互相 import 业务实现。
 *
 * 权威文档：`docs/architecture/implementation/model-library.md` §7、§8、§11.4、§11.6。
 */
import {
  ModelAssetParams,
  ModelAssetStageQuery,
  ModelProfileCutoverRequest,
  ModelProfilePreflightRequest,
  ModelReleaseImportApplyRequest,
  ModelReleaseImportPreviewRequest,
  API_BASE_PATH,
  MAX_RELEASE_PACKAGE_BYTES,
} from '@guiwei/shared';
import { runWithRequestContext } from '@guiwei/backend';
import type { FastifyInstance } from 'fastify';

import type { SessionContext } from '../deps.js';
import { HttpError } from '../plugins/errors.js';
import { authenticate } from '../plugins/session.js';
import { defineRoute, parseInput } from '../plugins/validation.js';
import { actorOf, currentSession, modelLibraryServices } from './model-library-support.js';

/**
 * 注册模型库环境级管理路由。
 *
 * @param app Fastify 实例（依赖经 `app.deps` 注入）。
 */
export function registerAdminModelLibraryRoutes(app: FastifyInstance): void {
  // ---------- 只读状态/健康 ----------
  defineRoute(app, {
    method: 'GET',
    path: '/admin/model-library/state',
    operation: 'admin.modelLibrary.state',
    auth: 'admin',
    handler: async (context) => {
      const session = currentSession(context.session);
      return modelLibraryServices(context.deps).catalog.state({
        requestId: context.request.id,
        actor: actorOf(session),
      });
    },
  });

  defineRoute(app, {
    method: 'GET',
    path: '/admin/model-library/health',
    operation: 'admin.modelLibrary.health',
    auth: 'admin',
    handler: async (context) => {
      const session = currentSession(context.session);
      return modelLibraryServices(context.deps).catalog.health({
        requestId: context.request.id,
        actor: actorOf(session),
      });
    },
  });

  // ---------- 发行物 ----------
  defineRoute(app, {
    method: 'POST',
    path: '/admin/model-library/releases/export',
    operation: 'admin.modelLibrary.release.export',
    auth: 'admin',
    handler: async (context) => {
      const session = currentSession(context.session);
      return modelLibraryServices(context.deps).release.export({
        requestId: context.request.id,
        actor: actorOf(session),
      });
    },
  });

  defineRoute(app, {
    method: 'POST',
    path: '/admin/model-library/releases/import/preview',
    operation: 'admin.modelLibrary.release.import.preview',
    auth: 'admin',
    body: ModelReleaseImportPreviewRequest,
    handler: async (context) => {
      const session = currentSession(context.session);
      const body = context.input.body as import('@guiwei/shared').ModelReleaseImportPreviewRequest;
      return modelLibraryServices(context.deps).release.previewImport(
        { requestId: context.request.id, actor: actorOf(session) },
        body.manifest,
      );
    },
  });

  defineRoute(app, {
    method: 'POST',
    path: '/admin/model-library/releases/import/apply',
    operation: 'admin.modelLibrary.release.import.apply',
    auth: 'admin',
    body: ModelReleaseImportApplyRequest,
    // 应用是破坏性全量替换：要求幂等键，避免客户端重试重复执行。
    idempotency: true,
    handler: async (context) => {
      const session = currentSession(context.session);
      const body = context.input.body as import('@guiwei/shared').ModelReleaseImportApplyRequest;
      return modelLibraryServices(context.deps).release.applyImport(
        { requestId: context.request.id, actor: actorOf(session) },
        { manifest: body.manifest, planDigest: body.planDigest },
      );
    },
  });

  // ---------- RuntimeProfile ----------
  defineRoute(app, {
    method: 'POST',
    path: '/admin/model-library/profile/preflight',
    operation: 'admin.modelLibrary.profile.preflight',
    auth: 'admin',
    body: ModelProfilePreflightRequest,
    handler: async (context) => {
      const session = currentSession(context.session);
      const body = context.input.body as import('@guiwei/shared').ModelProfilePreflightRequest;
      return modelLibraryServices(context.deps).profile.preflight(
        { requestId: context.request.id, actor: actorOf(session) },
        body.targetProfile,
      );
    },
  });

  defineRoute(app, {
    method: 'POST',
    path: '/admin/model-library/profile/cutover',
    operation: 'admin.modelLibrary.profile.cutover',
    auth: 'admin',
    body: ModelProfileCutoverRequest,
    // 切换是原子破坏性操作：要求幂等键；同 targetProfile 重放是 no-op。
    idempotency: true,
    handler: async (context) => {
      const session = currentSession(context.session);
      const body = context.input.body as import('@guiwei/shared').ModelProfileCutoverRequest;
      return modelLibraryServices(context.deps).profile.cutover(
        { requestId: context.request.id, actor: actorOf(session) },
        {
          targetProfile: body.targetProfile,
          planDigest: body.planDigest,
          revisionMappings: body.revisionMappings,
        },
      );
    },
  });

  // ---------- 发行物整包上传（octet-stream 原始字节；服务端解包校验并暂存全部资产） ----------
  app.register(async (plugin) => {
    plugin.addContentTypeParser(
      'application/octet-stream',
      { parseAs: 'buffer' },
      (_request, body, done) => {
        done(null, body);
      },
    );
    plugin.post(
      `${API_BASE_PATH}/admin/model-library/releases/import/package`,
      { bodyLimit: MAX_RELEASE_PACKAGE_BYTES },
      async (request, reply) => {
        await runWithRequestContext({ requestId: request.id }, async () => {
          const session = (await authenticate(request, app.deps, 'admin')) as SessionContext;
          const contentType = (request.headers['content-type'] ?? '')
            .split(';')[0]
            ?.trim()
            .toLowerCase();
          if (contentType !== 'application/octet-stream') {
            throw new HttpError(
              'UNSUPPORTED_FORMAT',
              '发行物整包上传必须使用 application/octet-stream 字节流',
            );
          }
          const body = request.body;
          if (!Buffer.isBuffer(body) || body.length === 0) {
            throw new HttpError('VALIDATION_FAILED', '发行物整包内容不能为空');
          }
          const result = await modelLibraryServices(app.deps).release.uploadPackage(
            { requestId: request.id, actor: actorOf(session) },
            { bytes: body },
          );
          reply.code(200).send(result);
        });
      },
    );
  });

  // ---------- 导入资产暂存（octet-stream 原始字节；独立作用域注册该内容类型解析器） ----------
  app.register(async (plugin) => {
    plugin.addContentTypeParser(
      'application/octet-stream',
      { parseAs: 'buffer' },
      (_request, body, done) => {
        done(null, body);
      },
    );
    plugin.put(
      `${API_BASE_PATH}/model-assets/:sha256`,
      { bodyLimit: app.deps.config.media.uploadMaxBytes },
      async (request, reply) => {
        await runWithRequestContext({ requestId: request.id }, async () => {
          const session = (await authenticate(request, app.deps, 'admin')) as SessionContext;
          const params = parseInput(ModelAssetParams, request.params, 'path');
          const query = parseInput(ModelAssetStageQuery, request.query, 'query');
          const contentType = (request.headers['content-type'] ?? '')
            .split(';')[0]
            ?.trim()
            .toLowerCase();
          if (contentType !== 'application/octet-stream') {
            throw new HttpError(
              'UNSUPPORTED_FORMAT',
              '导入资产暂存必须使用 application/octet-stream 字节流',
            );
          }
          const body = request.body;
          if (!Buffer.isBuffer(body) || body.length === 0) {
            throw new HttpError('VALIDATION_FAILED', '导入资产暂存内容不能为空');
          }
          const result = await modelLibraryServices(app.deps).release.stageAsset(
            { requestId: request.id, actor: actorOf(session) },
            {
              sha256Hex: params.sha256,
              bytes: body,
              mime: query.mime ?? 'application/octet-stream',
            },
          );
          reply.code(200).send({
            digest: result.digest,
            sizeBytes: result.sizeBytes,
            mime: result.mime,
          });
        });
      },
    );
  });
}
