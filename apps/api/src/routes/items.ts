import type { FastifyInstance } from 'fastify';
import {
  AddPhotosRequest,
  BorrowRequest,
  CreateItemRequest,
  FavoriteRequest,
  HistoryQuery,
  ItemIdParams,
  ItemsQuery,
  MoveItemRequest,
  PatchItemModelRequest,
  PatchItemRequest,
  PhotoParams,
  ReturnRequest,
  SplitItemRequest,
  UpdatePhotoRequest,
} from '@guiwei/shared';

import { HttpError } from '../plugins/errors.js';
import { defineRoute, type RouteContext } from '../plugins/validation.js';
import { requireIfMatchVersion } from './auth-family.js';
import { isUploadImageMime, selectAccessibleFile, type ItemScope } from '@guiwei/backend';

/**
 * 物品域路由（data-and-api §7.6）。
 *
 * 职责：物品 CRUD/列表/移动/拆分/状态/收藏/借还/历史/照片/模型/回收站端点；
 * 权限标签（成员/编辑/管理）、If-Match、幂等键、BooleanQuery 与 ETag 条件请求由路由框架执行。
 *
 * 边界：库存/批次端点属于 inventory 模块；容量只展示不裁决。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §7.6、§6.4、§7.17。
 */
function itemScope(context: RouteContext): ItemScope {
  const scope = context.session?.scope;
  if (scope === undefined) {
    throw new HttpError('AUTH_REQUIRED', '需要先登录');
  }
  return scope;
}

/** 请求元信息。 */
function itemMeta(context: RouteContext): { requestId: string; ip?: string; userAgent?: string } {
  return {
    requestId: context.request.id,
    ip: context.request.ip,
    userAgent: context.request.headers['user-agent'],
  };
}

/** If-Match 版本。 */
function ifMatch(context: RouteContext): number {
  const raw = context.request.headers['if-match'];
  return requireIfMatchVersion(Array.isArray(raw) ? raw[0] : raw);
}

/** 管理员判定（trash/restore/purge）。 */
function requireManager(context: RouteContext): void {
  const role = context.session?.scope?.role;
  if (role !== 'owner' && role !== 'admin') {
    throw new HttpError('FORBIDDEN', '该操作需要管理角色');
  }
}

/**
 * 位置互斥校验（在共享 union schema 之前读原始请求体）。
 *
 * @remarks 共享 `placement/to` 为非 strict union，Zod 会剥掉未选分支的键，导致
 * `{cellKey, containerId}` 静默按格位处理；这里对原始 body 严格校验，返回 422 VALIDATION_FAILED。
 */
function assertExclusivePlacement(raw: unknown): void {
  if (typeof raw !== 'object' || raw === null) return;
  const value = raw as Record<string, unknown>;
  const hasCell = typeof value['cellKey'] === 'string';
  const hasContainer = typeof value['containerId'] === 'string';
  const hasInbox = value['inbox'] === true;
  if (hasCell && hasContainer) {
    throw new HttpError('VALIDATION_FAILED', 'cellKey 与 containerId 互斥，请只提供一种位置');
  }
  if (hasInbox && (hasCell || hasContainer)) {
    throw new HttpError('VALIDATION_FAILED', 'inbox 不能与格位/容器同时提供');
  }
}

/** ETag 条件请求命中判定。 */
function notModified(context: RouteContext, etag: string): boolean {
  const raw = context.request.headers['if-none-match'];
  const value = Array.isArray(raw) ? raw[0] : raw;
  return value !== undefined && value.split(',').some((part: string) => part.trim() === etag);
}

/**
 * 校验照片文件可用性：必须存在、已提交、同家庭或系统内置、且 MIME 为图片。
 *
 * @remarks 通过 media 模块导出的只读查询（不跨模块写 SQL）；非法文件返回 422 VALIDATION_FAILED，
 * 避免把 DB 外键错误暴露为 500。文件引用登记（file_refs）由 media 域在后续联调中统一接入。
 */
async function validatePhotoFileIds(context: RouteContext, fileIds: readonly string[]): Promise<void> {
  const familyId = itemScope(context).familyId;
  for (const fileId of fileIds) {
    const file = await selectAccessibleFile(context.deps.pool as never, fileId, familyId);
    if (file === null) {
      throw new HttpError('VALIDATION_FAILED', '照片文件不存在、未提交或不可访问');
    }
    if (!isUploadImageMime(file.mime)) {
      throw new HttpError('VALIDATION_FAILED', '照片文件类型必须是受支持的图片格式');
    }
  }
}

/**
 * 注册物品域路由。
 *
 * @param app Fastify 实例（依赖中注入 ItemService）。
 */
export function registerItemRoutes(app: FastifyInstance): void {
  defineRoute(app, {
    method: 'GET',
    path: '/items',
    operation: 'items.list',
    auth: 'member',
    query: ItemsQuery,
    handler: async (context) => {
      const query = context.input.query as {
        trash?: boolean;
        inbox?: boolean;
        status?: string;
        roomId?: string;
        cabinetId?: string;
        containerId?: string;
        cellKey?: string;
        category?: string;
        tag?: string;
        favorite?: boolean;
        q?: string;
        sort: 'updatedAt' | 'createdAt' | 'name' | 'lastUsedAt';
        cursor?: string;
        limit?: number;
      };
      if (query.trash === true) requireManager(context);
      if (query.trash === true && query.inbox === true) {
        throw new HttpError('VALIDATION_FAILED', 'inbox 与 trash 互斥');
      }
      return context.deps.items.list(
        itemScope(context),
        {
          status: query.status,
          roomId: query.roomId,
          cabinetId: query.cabinetId,
          containerId: query.containerId,
          cellKey: query.cellKey,
          category: query.category,
          tag: query.tag,
          favorite: query.favorite,
          inbox: query.inbox,
          trash: query.trash,
          q: query.q,
          sort: query.sort,
        },
        query.cursor,
        query.limit ?? 50,
      );
    },
  });

  defineRoute(app, {
    method: 'POST',
    path: '/items',
    operation: 'items.create',
    auth: 'editor',
    body: CreateItemRequest,
    idempotency: true,
    successStatus: 201,
    handler: async (context) => {
      const rawBody = context.request.body as { placement?: unknown; photoFileIds?: string[] } | null;
      assertExclusivePlacement(rawBody?.placement);
      const body = context.input.body as { photoFileIds?: string[] };
      if (body.photoFileIds !== undefined && body.photoFileIds.length > 0) {
        await validatePhotoFileIds(context, body.photoFileIds);
      }
      return context.deps.items.create(itemScope(context), context.input.body as never, itemMeta(context));
    },
  });

  defineRoute(app, {
    method: 'GET',
    path: '/items/:id',
    operation: 'items.get',
    auth: 'member',
    params: ItemIdParams,
    handler: async (context) => {
      const body = (await context.deps.items.get(
        itemScope(context),
        (context.input.params as { id: string }).id,
      )) as { item: { version: number } };
      const etag = `W/"item-${body.item.version}"`;
      context.reply.header('etag', etag);
      if (notModified(context, etag)) {
        context.reply.code(304).send();
        return;
      }
      return body;
    },
  });

  defineRoute(app, {
    method: 'PATCH',
    path: '/items/:id',
    operation: 'items.patch',
    auth: 'editor',
    params: ItemIdParams,
    body: PatchItemRequest,
    handler: async (context) =>
      context.deps.items.patch(
        itemScope(context),
        (context.input.params as { id: string }).id,
        context.input.body as never,
        ifMatch(context),
        itemMeta(context),
      ),
  });

  defineRoute(app, {
    method: 'DELETE',
    path: '/items/:id',
    operation: 'items.delete',
    auth: 'editor',
    params: ItemIdParams,
    handler: async (context) =>
      context.deps.items.remove(
        itemScope(context),
        (context.input.params as { id: string }).id,
        ifMatch(context),
        itemMeta(context),
      ),
  });

  defineRoute(app, {
    method: 'POST',
    path: '/items/:id/move',
    operation: 'items.move',
    auth: 'editor',
    params: ItemIdParams,
    body: MoveItemRequest,
    idempotency: true,
    handler: async (context) => {
      const rawBody = context.request.body as { to?: unknown } | null;
      assertExclusivePlacement(rawBody?.to);
      return context.deps.items.move(
        itemScope(context),
        (context.input.params as { id: string }).id,
        context.input.body as never,
        ifMatch(context),
        itemMeta(context),
      );
    },
  });

  defineRoute(app, {
    method: 'POST',
    path: '/items/:id/split',
    operation: 'items.split',
    auth: 'editor',
    params: ItemIdParams,
    body: SplitItemRequest,
    idempotency: true,
    handler: async (context) =>
      context.deps.items.split(
        itemScope(context),
        (context.input.params as { id: string }).id,
        context.input.body as never,
        ifMatch(context),
        itemMeta(context),
      ),
  });

  defineRoute(app, {
    method: 'PATCH',
    path: '/items/:id/favorite',
    operation: 'items.favorite',
    auth: 'member',
    params: ItemIdParams,
    body: FavoriteRequest,
    handler: async (context) =>
      context.deps.items.setFavorite(
        itemScope(context),
        (context.input.params as { id: string }).id,
        (context.input.body as { isFavorite: boolean }).isFavorite,
        itemMeta(context),
      ),
  });

  defineRoute(app, {
    method: 'POST',
    path: '/items/:id/borrow',
    operation: 'items.borrow',
    auth: 'editor',
    params: ItemIdParams,
    body: BorrowRequest,
    idempotency: true,
    handler: async (context) =>
      context.deps.items.borrow(
        itemScope(context),
        (context.input.params as { id: string }).id,
        context.input.body as never,
        itemMeta(context),
      ),
  });

  defineRoute(app, {
    method: 'POST',
    path: '/items/:id/return',
    operation: 'items.return',
    auth: 'editor',
    params: ItemIdParams,
    body: ReturnRequest,
    idempotency: true,
    handler: async (context) =>
      context.deps.items.returnItem(
        itemScope(context),
        (context.input.params as { id: string }).id,
        context.input.body as never,
        itemMeta(context),
      ),
  });

  defineRoute(app, {
    method: 'GET',
    path: '/items/:id/history',
    operation: 'items.history',
    auth: 'member',
    params: ItemIdParams,
    query: HistoryQuery,
    handler: async (context) => {
      const query = context.input.query as { cursor?: string; limit?: number };
      return context.deps.items.history(
        itemScope(context),
        (context.input.params as { id: string }).id,
        query.cursor,
        query.limit ?? 20,
      );
    },
  });

  defineRoute(app, {
    method: 'POST',
    path: '/items/:id/restore',
    operation: 'items.restore',
    auth: 'admin',
    params: ItemIdParams,
    handler: async (context) =>
      context.deps.items.restore(itemScope(context), (context.input.params as { id: string }).id, itemMeta(context)),
  });

  defineRoute(app, {
    method: 'DELETE',
    path: '/items/:id/purge',
    operation: 'items.purge',
    auth: 'admin',
    params: ItemIdParams,
    handler: async (context) => {
      await context.deps.items.purge(itemScope(context), (context.input.params as { id: string }).id, itemMeta(context));
      context.reply.code(204).send();
    },
  });

  defineRoute(app, {
    method: 'POST',
    path: '/items/:id/photos',
    operation: 'items.photos.add',
    auth: 'editor',
    params: ItemIdParams,
    body: AddPhotosRequest,
    idempotency: true,
    handler: async (context) => {
      const fileIds = (context.input.body as { fileIds: string[] }).fileIds;
      await validatePhotoFileIds(context, fileIds);
      return context.deps.items.addPhotos(
        itemScope(context),
        (context.input.params as { id: string }).id,
        fileIds,
        itemMeta(context),
      );
    },
  });

  defineRoute(app, {
    method: 'PATCH',
    path: '/items/:id/photos/:photoId',
    operation: 'items.photos.update',
    auth: 'editor',
    params: PhotoParams,
    body: UpdatePhotoRequest,
    handler: async (context) => {
      const params = context.input.params as { id: string; photoId: string };
      return context.deps.items.updatePhoto(itemScope(context), params.id, params.photoId, context.input.body as never, itemMeta(context));
    },
  });

  defineRoute(app, {
    method: 'DELETE',
    path: '/items/:id/photos/:photoId',
    operation: 'items.photos.delete',
    auth: 'editor',
    params: PhotoParams,
    handler: async (context) => {
      const params = context.input.params as { id: string; photoId: string };
      return context.deps.items.deletePhoto(itemScope(context), params.id, params.photoId, itemMeta(context));
    },
  });

  defineRoute(app, {
    method: 'PATCH',
    path: '/items/:id/model',
    operation: 'items.model.patch',
    auth: 'editor',
    params: ItemIdParams,
    body: PatchItemModelRequest,
    handler: async (context) =>
      context.deps.items.patchModel(
        itemScope(context),
        (context.input.params as { id: string }).id,
        context.input.body as never,
        ifMatch(context),
        itemMeta(context),
      ),
  });
}
