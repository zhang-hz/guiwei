/**
 * AI 能力路由（data-and-api §7.10 P0 子集）：识别、模型建议、AI 找物、用量。
 *
 * 职责：鉴权/限流 → 解析三层可用性（部署 + 家庭 + 成员）→ 调用 AI 能力服务；AI 只返回草稿/建议，
 * 不写业务数据；AI 关闭/未配置/Provider 失败/输出非法/限流/额度不足一律返回 Problem+JSON 错误，
 * 不返回 200 降级；成员未授予 403。错误码映射见 `packages/backend/src/modules/ai/errors.ts`。
 *
 * 边界：路由不读 process.env；Provider 由后端 `createDefaultAiProvider` 从注入配置惰性装配
 * （运行时 AI 禁用自动 Provider 回退）；识别所需图片经媒体模块鉴权读取后转 data URL
 * （不落日志、不写业务表）；模型建议的请求内模型索引经模型库只读目录投影装配，不写模型库。
 */
import { AiSearchRequest, ModelSuggestionRequest, RecognizeRequest } from '@guiwei/shared';
import {
  AI_MODEL_SNAPSHOT_READ_LIMIT,
  AiCapabilityService,
  AiUsageService,
  clay,
  createAiCapabilityService,
  createAiUsageService,
  createDefaultAiProvider,
  createItemLocationReader,
  createItemProjectionReader,
  createSearchAiPort,
  createSearchService,
  type AiAvailability,
  type AiImageLoaderPort,
  type AiModelSnapshotPort,
  type AiProviderPort,
} from '@guiwei/backend';
import type { FastifyInstance } from 'fastify';

import type { ApiDependencies, SessionContext } from '../deps.js';
import { HttpError } from '../plugins/errors.js';
import { requireScope } from '../plugins/session.js';
import { defineRoute } from '../plugins/validation.js';
import { mediaServices } from './media.js';

/** AI 服务集合（按依赖容器缓存）。 */
interface AiServices {
  readonly capability: AiCapabilityService;
  readonly usage: AiUsageService;
}

/** Provider 缓存：同一 API 依赖容器复用生产网关（检索端口按家庭请求绑定，不能缓存）。 */
const providerByDeps = new WeakMap<ApiDependencies, AiProviderPort | null>();

/** 读取/创建生产 Provider（生产拒绝 Mock；AI 关闭返回 null）。 */
function aiProvider(deps: ApiDependencies): AiProviderPort | null {
  if (providerByDeps.has(deps)) {
    return providerByDeps.get(deps) ?? null;
  }
  const environment =
    deps.config.nodeEnv === 'production' ? 'production' : deps.config.nodeEnv === 'test' ? 'test' : 'development';
  const provider = createDefaultAiProvider(deps.config.ai, environment);
  providerByDeps.set(deps, provider);
  return provider;
}

/** 把媒体文件读取为识别用 data URL；文件不存在/不可读时返回 null（服务返回 404 Problem）。 */
function createMediaImageLoader(deps: ApiDependencies, scope: { familyId: string }): AiImageLoaderPort {
  return {
    async load(familyId, fileId) {
      if (familyId !== scope.familyId) {
        return null;
      }
      try {
        const handle = await mediaServices(deps).access.openContent(
          { familyId, userId: '', memberId: '', role: 'viewer' } as never,
          fileId,
        );
        const chunks: Buffer[] = [];
        for await (const chunk of handle.stream as AsyncIterable<unknown>) {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array));
        }
        return { mediaType: handle.file.mime, base64: Buffer.concat(chunks).toString('base64') };
      } catch {
        return null;
      }
    },
  };
}

/**
 * 构造请求内模型索引端口：复用模型库目录投影的可见性谓词（可见、已发布、当前 RuntimeProfile、
 * 资产完整），一次读取系统与当前家庭模型，并用多读一条判断是否超过快照上限。
 *
 * @param deps API 依赖容器。
 * @returns 只读模型索引端口；不写任何表、不缓存跨请求结果。
 * @remarks 家庭隔离只来自服务端会话（`FamilyScope`），不接受客户端家庭标识；读取上限为
 * `AI_MODEL_SNAPSHOT_READ_LIMIT`，截断时由 AI 服务显式失败而不是静默生成不完整索引。
 */
function createModelSnapshotPort(deps: ApiDependencies): AiModelSnapshotPort {
  return {
    async read(scope) {
      return deps.uow.run(scope, { requestId: 'ai.model-snapshot' }, async (tx) => {
        const rows = await clay.selectCatalogPage(
          tx,
          {
            userId: scope.userId,
            memberId: scope.memberId,
            familyId: scope.familyId,
            role: scope.role,
          },
          {
            scope: null,
            q: null,
            category: null,
            tag: null,
            cursor: null,
            fetchLimit: AI_MODEL_SNAPSHOT_READ_LIMIT + 1,
          },
        );
        const visible = rows.slice(0, AI_MODEL_SNAPSHOT_READ_LIMIT);
        return {
          models: visible.map((row) => ({
            modelId: row.model.id,
            scope: row.model.scope,
            name: row.model.name,
            description: row.model.description,
            category: row.model.category,
            tags: row.model.tags,
            revisionDigest: row.contentDigest,
          })),
          truncated: rows.length > AI_MODEL_SNAPSHOT_READ_LIMIT,
        };
      });
    },
  };
}

/** 读取/创建 AI 服务（检索端口绑定当前家庭作用域，命中真实索引）。 */
function aiServices(deps: ApiDependencies, scope: { familyId: string }): AiServices {
  const projections = createItemProjectionReader({
    db: deps.uow.pool as never,
    location: createItemLocationReader({ uow: deps.uow }),
    photoUrl: (fileId: string) => mediaServices(deps).access.fileUrl(fileId),
  });
  const search = createSearchAiPort(createSearchService({ uow: deps.uow, projections }), scope as never);
  const capability = createAiCapabilityService({
    uow: deps.uow,
    provider: aiProvider(deps),
    search,
    imageLoader: createMediaImageLoader(deps, scope),
    modelSnapshot: createModelSnapshotPort(deps),
    ...(deps.clock === undefined ? {} : { now: deps.clock }),
    logger: deps.logger,
  });
  return {
    capability,
    usage: createAiUsageService({ uow: deps.uow, ...(deps.clock === undefined ? {} : { now: deps.clock }) }),
  };
}

/** 解析三层可用性：部署级配置 + 家庭设置 + 成员授予（会话 DTO 的 aiAvailable 已按三层合成）。 */
async function resolveAvailability(deps: ApiDependencies, session: SessionContext): Promise<AiAvailability> {
  const scope = requireScope(session);
  const described = (await deps.auth.describeSessionById(session.sessionId, session.userId)) as {
    features?: { aiAvailable?: boolean };
  };
  const family = (await deps.family.getFamily({
    sessionId: session.sessionId,
    userId: session.userId,
    familyId: scope.familyId,
    memberId: scope.memberId,
    role: scope.role,
  } as never)) as { family?: { settings?: { ai?: { enabled?: boolean } } } };
  return {
    deploymentEnabled: deps.config.ai.enabled,
    familyEnabled: family.family?.settings?.ai?.enabled !== false,
    memberAvailable: described.features?.aiAvailable === true,
  };
}

/** 当前家庭作用域（auth 标签保证会话存在）。 */
function currentScope(context: { readonly session: SessionContext | undefined }) {
  if (context.session === undefined) {
    throw new HttpError('AUTH_REQUIRED', '需要先登录');
  }
  return requireScope(context.session);
}

/**
 * 注册 AI 路由。
 *
 * @param app Fastify 实例与注入依赖。
 */
export function registerAiRoutes(app: FastifyInstance): void {
  defineRoute(app, {
    method: 'POST',
    path: '/ai/recognize',
    operation: 'ai.recognize',
    auth: 'member',
    body: RecognizeRequest,
    rateLimit: { limit: 10, windowMs: 60_000 },
    handler: async (context) => {
      const scope = currentScope(context);
      const availability = await resolveAvailability(context.deps, context.session as SessionContext);
      return aiServices(context.deps, scope).capability.recognize(
        scope,
        availability,
        context.input.body as { fileId: string; hint?: string | null },
      );
    },
  });

  defineRoute(app, {
    method: 'POST',
    path: '/ai/model-suggestion',
    operation: 'ai.modelSuggestion',
    auth: 'member',
    body: ModelSuggestionRequest,
    rateLimit: { limit: 10, windowMs: 60_000 },
    handler: async (context) => {
      const scope = currentScope(context);
      const availability = await resolveAvailability(context.deps, context.session as SessionContext);
      return aiServices(context.deps, scope).capability.suggestModel(
        scope,
        availability,
        context.input.body as { name: string; category?: string | null; tags: readonly string[] },
      );
    },
  });

  defineRoute(app, {
    method: 'POST',
    path: '/ai/search',
    operation: 'ai.search',
    auth: 'member',
    body: AiSearchRequest,
    rateLimit: { limit: 30, windowMs: 60_000 },
    handler: async (context) => {
      const scope = currentScope(context);
      const availability = await resolveAvailability(context.deps, context.session as SessionContext);
      return aiServices(context.deps, scope).capability.find(
        scope,
        availability,
        context.input.body as { q: string; limit: number; filters?: Record<string, unknown> },
      );
    },
  });

  defineRoute(app, {
    method: 'GET',
    path: '/ai/usage',
    operation: 'ai.usage.read',
    auth: 'member',
    handler: async (context) => {
      const scope = currentScope(context);
      const availability = await resolveAvailability(context.deps, context.session as SessionContext);
      return aiServices(context.deps, scope).usage.snapshot(scope, availability);
    },
  });
}
