/**
 * 模型库只读路由：目录、详情、工作台、revision 列表/manifest、target/run/batch 读取、资产字节。
 *
 * 职责：模型库读端点的传输层编排：鉴权标签、入参校验、家庭作用域执行者、ETag/条件请求、
 * 游标解码与响应组装；业务规则在 `@guiwei/backend` 的模型库服务。
 *
 * 边界：不写 SQL、不写业务状态；不返回其他家庭信息；私有资产字节为受鉴权流式响应，
 * 公开能力 URL 字节只用于不可变模型资产且拒绝导出归档。
 *
 * 权威文档：`docs/architecture/implementation/model-library.md` §5、§11.2、§11.5；
 * 全局传输约定见 `docs/architecture/implementation/data-and-api.md` §6。
 */
import {
  API_BASE_PATH,
  ModelAssetParams,
  ModelBatchListQuery,
  ModelCatalogQuery,
  ModelLibraryBatchParams,
  ModelLibraryModelParams,
  ModelLibraryRevisionParams,
  ModelLibraryRunParams,
  ModelRevisionListQuery,
  ModelTargetListQuery,
  WorkbenchQuery,
} from '@guiwei/shared';
import { runWithRequestContext, selectCommittedFileBySha } from '@guiwei/backend';
import type { FastifyInstance } from 'fastify';

import type { SessionContext } from '../deps.js';
import { HttpError } from '../plugins/errors.js';
import { replyNotModifiedIfMatched } from '../plugins/etag.js';
import {
  applyPublicContentHeaders,
  isPublicContentNotModified,
} from '../plugins/public-content.js';
import { authenticate, requireScope } from '../plugins/session.js';
import { defineRoute, parseInput } from '../plugins/validation.js';
import { mediaServices } from './media.js';
import {
  actorOf,
  currentSession,
  decodeCursorOrThrow,
  listEtag,
  modelLibraryServices,
} from './model-library-support.js';
import { createHash } from 'node:crypto';

/**
 * 注册模型库只读路由。
 *
 * @param app Fastify 实例（依赖经 `app.deps` 注入）。
 */
export function registerModelsCatalogRoutes(app: FastifyInstance): void {
  // ---------- 目录 ----------
  defineRoute(app, {
    method: 'GET',
    path: '/models',
    operation: 'models.catalog',
    auth: 'member',
    query: ModelCatalogQuery,
    handler: async (context) => {
      const session = currentSession(context.session);
      const query = context.input.query as import('@guiwei/shared').ModelCatalogQuery;
      const result = await modelLibraryServices(context.deps).catalog.catalog(
        { requestId: context.request.id, actor: actorOf(session) },
        {
          scope: query.scope ?? null,
          q: query.q ?? null,
          category: query.category ?? null,
          tag: query.tag ?? null,
          cursor: query.cursor ?? null,
          limit: query.limit,
        },
      );
      const predicateHash = createHash('sha256')
        .update(
          JSON.stringify({
            scope: query.scope ?? null,
            q: query.q ?? null,
            category: query.category ?? null,
            tag: query.tag ?? null,
            limit: query.limit,
          }),
        )
        .digest('hex')
        .slice(0, 16);
      const etag = `W/"catalog-${result.catalogVersion}-${predicateHash}"`;
      if (replyNotModifiedIfMatched(context.request, context.reply, etag)) {
        return undefined;
      }
      return result.page;
    },
  });

  // ---------- 工作台模型列表 ----------
  defineRoute(app, {
    method: 'GET',
    path: '/models/workbench',
    operation: 'models.workbench.list',
    auth: 'editor',
    query: WorkbenchQuery,
    handler: async (context) => {
      const session = currentSession(context.session);
      const query = context.input.query as import('@guiwei/shared').WorkbenchQuery;
      const page = await modelLibraryServices(context.deps).workbench.listWorkbench(
        { requestId: context.request.id, actor: actorOf(session) },
        {
          scope: query.scope ?? null,
          status: query.status ?? null,
          cursor: decodeCursorOrThrow(query.cursor),
          limit: query.limit,
        },
      );
      const etag = listEtag('workbench', page);
      if (replyNotModifiedIfMatched(context.request, context.reply, etag)) {
        return undefined;
      }
      return page;
    },
  });

  // ---------- 模型详情 ----------
  defineRoute(app, {
    method: 'GET',
    path: '/models/:modelId',
    operation: 'models.detail',
    auth: 'member',
    params: ModelLibraryModelParams,
    handler: async (context) => {
      const session = currentSession(context.session);
      const { modelId } = context.input.params as { modelId: string };
      const detail = await modelLibraryServices(context.deps).catalog.detail(
        { requestId: context.request.id, actor: actorOf(session) },
        modelId,
      );
      const etag = `W/"model-${detail.version}-${detail.currentRevision?.contentDigest ?? 'draft'}"`;
      if (replyNotModifiedIfMatched(context.request, context.reply, etag)) {
        return undefined;
      }
      return detail;
    },
  });

  // ---------- 工作台 revision 列表 ----------
  defineRoute(app, {
    method: 'GET',
    path: '/models/:modelId/revisions',
    operation: 'models.revisions.list',
    auth: 'editor',
    params: ModelLibraryModelParams,
    query: ModelRevisionListQuery,
    handler: async (context) => {
      const session = currentSession(context.session);
      const { modelId } = context.input.params as { modelId: string };
      const query = context.input.query as import('@guiwei/shared').ModelRevisionListQuery;
      return modelLibraryServices(context.deps).catalog.revisions(
        { requestId: context.request.id, actor: actorOf(session) },
        modelId,
        {
          reviewStatus: query.reviewStatus ?? null,
          cursor: query.cursor ?? null,
          limit: query.limit,
        },
      );
    },
  });

  // ---------- revision manifest ----------
  defineRoute(app, {
    method: 'GET',
    path: '/models/:modelId/revisions/:contentDigest',
    operation: 'models.revisions.manifest',
    auth: 'member',
    params: ModelLibraryRevisionParams,
    handler: async (context) => {
      const session = currentSession(context.session);
      const { modelId, contentDigest } = context.input.params as {
        modelId: string;
        contentDigest: string;
      };
      const manifest = await modelLibraryServices(context.deps).models.getManifest(
        { requestId: context.request.id, actor: actorOf(session) },
        modelId,
        contentDigest,
      );
      const etag = `W/"rev-${contentDigest}"`;
      if (replyNotModifiedIfMatched(context.request, context.reply, etag)) {
        return undefined;
      }
      return manifest;
    },
  });

  // ---------- target 列表 ----------
  defineRoute(app, {
    method: 'GET',
    path: '/models/:modelId/targets',
    operation: 'models.targets.list',
    auth: 'editor',
    params: ModelLibraryModelParams,
    query: ModelTargetListQuery,
    handler: async (context) => {
      const session = currentSession(context.session);
      const { modelId } = context.input.params as { modelId: string };
      const query = context.input.query as import('@guiwei/shared').ModelTargetListQuery;
      return modelLibraryServices(context.deps).workbench.listModelTargets(
        { requestId: context.request.id, actor: actorOf(session) },
        modelId,
        {
          status: query.status ?? null,
          cursor: cursorPositionOf(query.cursor),
          limit: query.limit,
        },
      );
    },
  });

  // ---------- 删除前置引用清单 ----------
  defineRoute(app, {
    method: 'GET',
    path: '/models/:modelId/references',
    operation: 'models.references',
    auth: 'editor',
    params: ModelLibraryModelParams,
    handler: async (context) => {
      const session = currentSession(context.session);
      const { modelId } = context.input.params as { modelId: string };
      return modelLibraryServices(context.deps).catalog.references(
        { requestId: context.request.id, actor: actorOf(session) },
        modelId,
      );
    },
  });

  // ---------- run 视图 ----------
  defineRoute(app, {
    method: 'GET',
    path: '/models/runs/:runId',
    operation: 'models.runs.get',
    auth: 'editor',
    params: ModelLibraryRunParams,
    handler: async (context) => {
      const session = currentSession(context.session);
      const { runId } = context.input.params as { runId: string };
      return modelLibraryServices(context.deps).workbench.getRun(
        { requestId: context.request.id, actor: actorOf(session) },
        runId,
      );
    },
  });

  // ---------- 批次列表与详情 ----------
  defineRoute(app, {
    method: 'GET',
    path: '/model-batches',
    operation: 'models.batches.list',
    auth: 'editor',
    query: ModelBatchListQuery,
    handler: async (context) => {
      const session = currentSession(context.session);
      const query = context.input.query as import('@guiwei/shared').ModelBatchListQuery;
      return modelLibraryServices(context.deps).workbench.listBatches(
        { requestId: context.request.id, actor: actorOf(session) },
        {
          modelId: query.modelId ?? null,
          cursor: decodeCursorOrThrow(query.cursor),
          limit: query.limit,
        },
      );
    },
  });

  defineRoute(app, {
    method: 'GET',
    path: '/model-batches/:batchId',
    operation: 'models.batches.get',
    auth: 'editor',
    params: ModelLibraryBatchParams,
    handler: async (context) => {
      const session = currentSession(context.session);
      const { batchId } = context.input.params as { batchId: string };
      return modelLibraryServices(context.deps).workbench.getBatch(
        { requestId: context.request.id, actor: actorOf(session) },
        batchId,
      );
    },
  });

  // ---------- 内容寻址资产读取（受鉴权流式响应） ----------
  // 直接注册而非 defineRoute：Fastify async handler 需要把流作为返回值交给框架发送。
  app.get(`${API_BASE_PATH}/model-assets/:sha256`, async (request, reply) => {
    const stream = await runWithRequestContext({ requestId: request.id }, async () => {
      const session = await authenticate(request, app.deps, 'member');
      const typedSession = session as SessionContext;
      const scope = requireScope(typedSession);
      const params = parseInput(ModelAssetParams, request.params, 'path');
      const actor = actorOf(typedSession);
      const services = modelLibraryServices(app.deps);
      const allowed = await services.catalog.canReadAsset(
        { requestId: request.id, actor },
        params.sha256,
      );
      if (!allowed) {
        throw new HttpError('NOT_FOUND', '资产不存在或不可见');
      }
      const file = await app.deps.uow.run(
        { familyId: scope.familyId, userId: scope.userId, memberId: scope.memberId, role: scope.role },
        { requestId: request.id, timeoutMs: 5_000 },
        async (tx) => selectCommittedFileBySha(tx, params.sha256, null),
      );
      if (file === null) {
        throw new HttpError('NOT_FOUND', '资产不存在或不可见');
      }
      if (file.family_id !== null && file.family_id !== scope.familyId) {
        throw new HttpError('NOT_FOUND', '资产不存在或不可见');
      }
      const store = mediaServices(app.deps).store;
      const stat = await store.statObject(file.storage_key);
      if (stat === null) {
        throw new HttpError('NOT_FOUND', '资产不存在或不可见');
      }
      const etag = `W/"${params.sha256}"`;
      const ifNoneMatch = request.headers['if-none-match'];
      if (
        typeof ifNoneMatch === 'string' &&
        ifNoneMatch.split(',').some((candidate) => candidate.trim() === etag)
      ) {
        await reply.code(304).send();
        return undefined;
      }
      reply
        .header('cache-control', 'private, max-age=31536000, immutable')
        .header('etag', etag)
        .header('content-type', file.mime)
        .header('content-length', String(stat.sizeBytes))
        .header('x-content-type-options', 'nosniff');
      return store.getStream(file.storage_key);
    });
    return stream;
  });

  // ---------- 公开 CDN 模型资产（能力 URL；无会话；拒绝导出归档） ----------
  // 内容摘要即读取权限：系统事务按 sha256 解析已提交文件，供 <img> 与 manifest fetch 直接消费。
  // 公开路由不检查模型可见性/家庭作用域；导出归档与导入暂存由服务层显式拒绝。
  app.get(`${API_BASE_PATH}/cdn/model-assets/:sha256`, async (request, reply) => {
    const stream = await runWithRequestContext({ requestId: request.id }, async () => {
      const params = parseInput(ModelAssetParams, request.params, 'path');
      const handle = await mediaServices(app.deps).access.openPublicModelAsset(params.sha256);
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
}

/**
 * 解析 target/run 列表游标（`createdAt` + id）。
 *
 * @param cursor 原始游标；undefined 表示首页。
 * @returns 解码后的位置。
 */
function cursorPositionOf(
  cursor: string | undefined,
): { readonly createdAt: Date; readonly id: string } | null {
  if (cursor === undefined) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    const record = parsed as { k?: unknown; id?: unknown };
    if (!Array.isArray(record.k) || record.k.length !== 1 || typeof record.id !== 'string') {
      throw new Error('bad cursor');
    }
    const createdAt = new Date(String(record.k[0]));
    if (Number.isNaN(createdAt.getTime())) {
      throw new Error('bad cursor date');
    }
    return { createdAt, id: record.id };
  } catch {
    throw new HttpError('INVALID_CURSOR', '分页游标损坏或与当前筛选组合不匹配');
  }
}
