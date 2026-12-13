/**
 * 检索路由（data-and-api §7.9）：`GET /search` 与 `GET /search/suggest`。
 *
 * 职责：鉴权（member）→ 共享 SearchQuery 校验 → SearchService 查询（索引 + items 投影补水）；
 * 30/min/用户限流；结果含 location.pathText/深链/匹配原因/缩略图；零结果 mode=empty 不伪造。
 */
import { SearchQuery, SuggestQuery } from '@guiwei/shared';
import {
  createFavoriteItemReader,
  createItemLocationReader,
  createItemProjectionReader,
  createSearchService,
  type SearchService,
} from '@guiwei/backend';
import type { FastifyInstance } from 'fastify';

import type { ApiDependencies, SessionContext } from '../deps.js';
import { HttpError } from '../plugins/errors.js';
import { requireScope } from '../plugins/session.js';
import { defineRoute } from '../plugins/validation.js';
import { mediaServices } from './media.js';

/** 按依赖容器缓存检索服务。 */
const servicesByDeps = new WeakMap<ApiDependencies, SearchService>();

/** 读取/创建检索服务（items 投影读取器 + spaces 位置端口 + media 照片 URL）。 */
function searchService(deps: ApiDependencies): SearchService {
  const existing = servicesByDeps.get(deps);
  if (existing !== undefined) {
    return existing;
  }
  const projections = createItemProjectionReader({
    db: deps.uow.pool as never,
    location: createItemLocationReader({ uow: deps.uow }),
    photoUrl: (fileId: string) => mediaServices(deps).access.fileUrl(fileId),
  });
  const service = createSearchService({
    uow: deps.uow,
    projections,
    favorites: createFavoriteItemReader({ db: deps.uow.pool as never }),
  });
  servicesByDeps.set(deps, service);
  return service;
}

/** 当前家庭作用域。 */
function currentScope(context: { readonly session: SessionContext | undefined }) {
  if (context.session === undefined) {
    throw new HttpError('AUTH_REQUIRED', '需要先登录');
  }
  return requireScope(context.session);
}

/**
 * 注册检索路由。
 *
 * @param app Fastify 实例与注入依赖。
 */
export function registerSearchRoutes(app: FastifyInstance): void {
  defineRoute(app, {
    method: 'GET',
    path: '/search',
    operation: 'search.query',
    auth: 'member',
    query: SearchQuery,
    rateLimit: { limit: 30, windowMs: 60_000 },
    handler: async (context) => {
      const scope = currentScope(context);
      return searchService(context.deps).search(scope, context.input.query as never);
    },
  });

  defineRoute(app, {
    method: 'GET',
    path: '/search/suggest',
    operation: 'search.suggest',
    auth: 'member',
    query: SuggestQuery,
    rateLimit: { limit: 60, windowMs: 60_000 },
    handler: async (context) => {
      const scope = currentScope(context);
      const query = context.input.query as { q?: string; limit: number };
      return {
        suggestions: await searchService(context.deps).suggest(scope, query.q ?? '', query.limit),
      };
    },
  });
}
