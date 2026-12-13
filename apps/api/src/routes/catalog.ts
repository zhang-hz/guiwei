/**
 * 商品目录路由（data-and-api §7.8）。
 *
 * 端点：`GET /catalog/resolve`（编辑；按家庭目录开关决定是否外呼）、
 * `POST /catalog/barcode/prepare`（编辑；只读永久缓存并下载商品图，不调用 ShowAPI）、
 * `GET /catalog/products`（成员）、`POST/PATCH/DELETE /catalog/family-products`（编辑/编辑/管理）、
 * `POST /catalog/products/:id/merge`（管理 + 幂等）、
 * `DELETE /catalog/third-party-products/:id`（管理 + If-Match；仅第三方缓存，硬删除）。
 * 分页/If-Match/幂等/权限由路由框架与共享 schema 校验；P1 的导入导出/快照端点不注册（契约边界）。
 */
import {
  BarcodePrepareRequest,
  CatalogProductsQuery,
  FamilyProductPatchRequest,
  FamilyProductRequest,
  MergeProductsRequest,
  ProductIdParams,
  ResolveQuery,
} from '@guiwei/shared';
import {
  createCatalogImageImporter,
  createHttpCatalogImageLoader,
  createProductCatalogService,
  createShowApiCatalogProvider,
  type ProductCatalogService,
  type FamilyProductFields,
  type FamilyProductPatch,
} from '@guiwei/backend';
import type { FastifyInstance } from 'fastify';

import type { ApiDependencies, SessionContext } from '../deps.js';
import { requireScope } from '../plugins/session.js';
import { defineRoute, type RouteContext } from '../plugins/validation.js';
import { requireIfMatchVersion } from './auth-family.js';
import { mediaServices } from './media.js';

/** 服务缓存：同一依赖容器复用一个商品目录服务。 */
const servicesByDeps = new WeakMap<ApiDependencies, ProductCatalogService>();

/** 读取/创建商品目录服务。 */
function catalogService(deps: ApiDependencies): ProductCatalogService {
  const existing = servicesByDeps.get(deps);
  if (existing !== undefined) {
    return existing;
  }
  const apiKey = deps.config.catalog.apiKey;
  // 商品图下载与归档是基础设施端口：目录服务只消费端口，媒体实现由本组合根注入。
  const imageImporter = createCatalogImageImporter({
    loader: createHttpCatalogImageLoader(),
    archiver: {
      archive: (scope, input) => mediaServices(deps).upload.importImage(scope, input),
    },
  });
  const service = createProductCatalogService({
    uow: deps.uow,
    catalogEnabled: deps.config.catalog.enabled,
    imageImporter,
    ...(apiKey === undefined
      ? {}
      : {
          provider: createShowApiCatalogProvider({
            baseUrl: deps.config.catalog.baseUrl,
            apiKey,
          }),
        }),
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

/** 读取家庭目录开关（部署开关 + 家庭 settings 的会话合成结果）。 */
async function familyCatalogEnabled(deps: ApiDependencies, session: SessionContext): Promise<boolean> {
  const described = (await deps.auth.describeSessionById(session.sessionId, session.userId)) as {
    features?: { catalogEnabled?: boolean };
  };
  return described.features?.catalogEnabled === true;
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
      const session = context.session as SessionContext;
      const scope = currentScope(context);
      const query = context.input.query as { barcode: string };
      const catalogEnabled = await familyCatalogEnabled(context.deps, session);
      return catalogService(context.deps).resolve(scope, query.barcode, { catalogEnabled });
    },
  });

  defineRoute(app, {
    method: 'POST',
    path: '/catalog/barcode/prepare',
    operation: 'catalog.barcode.prepare',
    auth: 'editor',
    body: BarcodePrepareRequest,
    rateLimit: { limit: 30, windowMs: 60_000 },
    handler: async (context) => {
      const scope = currentScope(context);
      const body = context.input.body as { barcode: string };
      return catalogService(context.deps).prepareBarcodeImage(scope, body.barcode, {
        requestId: context.request.id,
      });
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
    method: 'DELETE',
    path: '/catalog/third-party-products/:id',
    operation: 'catalog.third_party_product.delete',
    auth: 'admin',
    params: ProductIdParams,
    handler: async (context) => {
      const scope = currentScope(context);
      const params = context.input.params as { id: string };
      await catalogService(context.deps).deleteThirdPartyProduct(
        scope,
        params.id,
        ifMatch(context),
        { requestId: context.request.id },
      );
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
