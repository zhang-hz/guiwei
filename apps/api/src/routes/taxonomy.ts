/**
 * 物品目录路由：分类/标签（实体化目录）与借还记录查询。
 *
 * 职责：把 `deps.taxonomy`（分类/标签 CRUD）与 `deps.items`（借还记录读模型）暴露为
 * `/categories`、`/tags`、`/borrows`；只做鉴权标签、入参校验与响应组装。
 *
 * 边界：不写 SQL、不直接改物品；物品与分类/标签的关联仍走物品创建/更新端点；
 * 借出/归还动作在 `/items/:id/borrow|return`（items 路由）。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §4.3、§7.6；迁移 0027。
 */
import {
  BorrowRecordsQuery,
  CategoryIdParams,
  CreateCategoryRequest,
  CreateTagRequest,
  PatchCategoryRequest,
  PatchTagRequest,
  TagIdParams,
} from '@guiwei/shared';
import type { FastifyInstance } from 'fastify';

import { HttpError } from '../plugins/errors.js';
import { defineRoute, type RouteContext } from '../plugins/validation.js';

/**
 * 家庭作用域（分类/标签/借还都要求已加入家庭）。
 *
 * @param context 路由上下文。
 * @returns 会话家庭作用域。
 * @throws {@link HttpError} 401 AUTH_REQUIRED（无家庭会话）。
 */
function familyScope(context: RouteContext) {
  const scope = context.session?.scope;
  if (scope === undefined) {
    throw new HttpError('AUTH_REQUIRED', '需要先登录并加入家庭');
  }
  return scope;
}

/** 请求元信息（审计链路）。 */
function meta(context: RouteContext): { requestId: string } {
  return { requestId: context.request.id };
}

/**
 * 注册分类/标签/借还记录路由。
 *
 * @param app Fastify 实例（依赖中注入 taxonomy 与 items 服务）。
 */
export function registerTaxonomyRoutes(app: FastifyInstance): void {
  defineRoute(app, {
    method: 'GET',
    path: '/categories',
    operation: 'categories.list',
    auth: 'member',
    handler: async (context) => context.deps.taxonomy.listCategories(familyScope(context)),
  });

  defineRoute(app, {
    method: 'POST',
    path: '/categories',
    operation: 'categories.create',
    auth: 'editor',
    body: CreateCategoryRequest,
    idempotency: true,
    successStatus: 201,
    handler: async (context) =>
      context.deps.taxonomy.createCategory(
        familyScope(context),
        context.input.body as CreateCategoryRequest,
        meta(context),
      ),
  });

  defineRoute(app, {
    method: 'PATCH',
    path: '/categories/:id',
    operation: 'categories.patch',
    auth: 'editor',
    params: CategoryIdParams,
    body: PatchCategoryRequest,
    handler: async (context) =>
      context.deps.taxonomy.patchCategory(
        familyScope(context),
        (context.input.params as CategoryIdParams).id,
        context.input.body as PatchCategoryRequest,
        meta(context),
      ),
  });

  defineRoute(app, {
    method: 'DELETE',
    path: '/categories/:id',
    operation: 'categories.delete',
    auth: 'editor',
    params: CategoryIdParams,
    handler: async (context) => {
      await context.deps.taxonomy.deleteCategory(
        familyScope(context),
        (context.input.params as CategoryIdParams).id,
        meta(context),
      );
      context.reply.code(204).send();
    },
  });

  defineRoute(app, {
    method: 'GET',
    path: '/tags',
    operation: 'tags.list',
    auth: 'member',
    handler: async (context) => context.deps.taxonomy.listTags(familyScope(context)),
  });

  defineRoute(app, {
    method: 'POST',
    path: '/tags',
    operation: 'tags.create',
    auth: 'editor',
    body: CreateTagRequest,
    idempotency: true,
    successStatus: 201,
    handler: async (context) =>
      context.deps.taxonomy.createTag(
        familyScope(context),
        context.input.body as CreateTagRequest,
        meta(context),
      ),
  });

  defineRoute(app, {
    method: 'PATCH',
    path: '/tags/:id',
    operation: 'tags.patch',
    auth: 'editor',
    params: TagIdParams,
    body: PatchTagRequest,
    handler: async (context) =>
      context.deps.taxonomy.patchTag(
        familyScope(context),
        (context.input.params as TagIdParams).id,
        context.input.body as PatchTagRequest,
        meta(context),
      ),
  });

  defineRoute(app, {
    method: 'DELETE',
    path: '/tags/:id',
    operation: 'tags.delete',
    auth: 'editor',
    params: TagIdParams,
    handler: async (context) => {
      await context.deps.taxonomy.deleteTag(
        familyScope(context),
        (context.input.params as TagIdParams).id,
        meta(context),
      );
      context.reply.code(204).send();
    },
  });

  defineRoute(app, {
    method: 'GET',
    path: '/borrows',
    operation: 'borrows.list',
    auth: 'member',
    query: BorrowRecordsQuery,
    handler: async (context) => {
      const query = context.input.query as BorrowRecordsQuery;
      return context.deps.items.borrowRecords(
        familyScope(context),
        {
          status: query.status,
          ...(query.cursor === undefined ? {} : { cursor: query.cursor }),
        },
        query.limit,
      );
    },
  });
}
