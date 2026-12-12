/**
 * 商品目录路由（data-and-api §7.8 P0 范围）。
 *
 * 端点：`GET /catalog/resolve`（编辑）、`GET /catalog/products`（成员）、
 * `POST/PATCH/DELETE /catalog/family-products`（编辑/编辑/管理）、`POST /catalog/products/:id/merge`（管理 + 幂等）。
 * 分页/If-Match/幂等/权限由路由框架与共享 schema 校验；P1 的导入导出/快照端点不注册（契约边界）。
 */
import {
  CatalogProductsQuery,
  FamilyProductPatchRequest,
  FamilyProductRequest,
  MergeProductsRequest,
  ProductIdParams,
  ResolveQuery,
} from '@guiwei/shared';
import {
  createProductCatalogService,
  type ProductCatalogService,
  type FamilyProductFields,
  type FamilyProductPatch,
} from '@guiwei/backend';
import type { FastifyInstance } from 'fastify';

import type { ApiDependencies, SessionContext } from '../deps.js';
import { requireScope } from '../plugins/session.js';
import { defineRoute, type RouteContext } from '../plugins/validation.js';
import { requireIfMatchVersion } from './auth-family.js';

/** 服务缓存：同一依赖容器复用一个商品目录服务。 */
const servicesByDeps = new WeakMap<ApiDependencies, ProductCatalogService>();

/** 读取/创建商品目录服务。 */
function catalogService(deps: ApiDependencies): ProductCatalogService {
  const existing = servicesByDeps.get(deps);
  if (existing !== undefined) {
    return existing;
  }
  const service = createProductCatalogService({
    uow: deps.uow,
    catalogEnabled: deps.config.catalog.enabled,
    logger: deps.logger,
  });
  servicesByDeps.set(deps, service);
  return service;
}

/** 当前家庭作用域。 */
function currentScope(context: RouteContext) {
  const session = context.session as SessionContext | undefined;
  return requireScope(session as SessionContext);
}

/** If-Match 版本（必填；缺失/非法由 helper 抛 422/409）。 */
function ifMatch(context: RouteContext): number {
  const raw = context.request.headers['if-match'];
  return requireIfMatchVersion(Array.isArray(raw) ? raw[0] : raw);
}

/**
 * 注册商品目录路由。
 *
 * @param app Fastify 实例与注入依赖。
 */
export function registerCatalogRoutes(app: FastifyInstance): void {
  defineRoute(app, {
    method: 'GET',
    path: '/catalog/resolve',
    operation: 'catalog.resolve',
    auth: 'editor',
    query: ResolveQuery,
    rateLimit: { limit: 60, windowMs: 60_000 },
    handler: async (context) => {
      const scope = currentScope(context);
      const query = context.input.query as { barcode: string };
      return catalogService(context.deps).resolve(scope, query.barcode);
    },
  });

  defineRoute(app, {
    method: 'GET',
    path: '/catalog/products',
    operation: 'catalog.products.list',
    auth: 'member',
    query: CatalogProductsQuery,
    handler: async (context) => {
      const scope = currentScope(context);
      return catalogService(context.deps).listProducts(scope, context.input.query as never);
    },
  });

  defineRoute(app, {
    method: 'POST',
    path: '/catalog/family-products',
    operation: 'catalog.family_product.create',
    auth: 'editor',
    body: FamilyProductRequest,
    idempotency: true,
    successStatus: 201,
    handler: async (context) => {
      const scope = currentScope(context);
      const product = await catalogService(context.deps).createFamilyProduct(
        scope,
        context.input.body as FamilyProductFields,
        { requestId: context.request.id },
      );
      return { product };
    },
  });

  defineRoute(app, {
    method: 'PATCH',
    path: '/catalog/family-products/:id',
    operation: 'catalog.family_product.patch',
    auth: 'editor',
    params: ProductIdParams,
    body: FamilyProductPatchRequest,
    handler: async (context) => {
      const scope = currentScope(context);
      const params = context.input.params as { id: string };
      const product = await catalogService(context.deps).patchFamilyProduct(
        scope,
        params.id,
        ifMatch(context),
        context.input.body as FamilyProductPatch,
        { requestId: context.request.id },
      );
      return { product };
    },
  });

  defineRoute(app, {
    method: 'DELETE',
    path: '/catalog/family-products/:id',
    operation: 'catalog.family_product.delete',
    auth: 'admin',
    params: ProductIdParams,
    handler: async (context) => {
      const scope = currentScope(context);
      const params = context.input.params as { id: string };
      await catalogService(context.deps).deleteFamilyProduct(scope, params.id, {
        requestId: context.request.id,
      });
      context.reply.code(204).send();
      return undefined;
    },
  });

  defineRoute(app, {
    method: 'POST',
    path: '/catalog/products/:id/merge',
    operation: 'catalog.products.merge',
    auth: 'admin',
    params: ProductIdParams,
    body: MergeProductsRequest,
    idempotency: true,
    handler: async (context) => {
      const scope = currentScope(context);
      const params = context.input.params as { id: string };
      const body = context.input.body as { intoId: string };
      const product = await catalogService(context.deps).mergeProducts(scope, params.id, body.intoId, {
        requestId: context.request.id,
      });
      return { product };
    },
  });
}
