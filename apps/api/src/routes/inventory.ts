import type { FastifyInstance } from 'fastify';
import {
  CreateLotRequest,
  FefoQuery,
  InventoryLogsQuery,
  ItemIdParams,
  LotParams,
  PatchInventoryRequest,
  PatchLotRequest,
  RepackRequest,
  StockAdjustRequest,
  StockRestockRequest,
  StockTakeRequest,
} from '@guiwei/shared';

import { HttpError } from '../plugins/errors.js';
import { defineRoute, type RouteContext } from '../plugins/validation.js';
import { requireIfMatchVersion } from './auth-family.js';
import type { InventoryScope } from '@guiwei/backend';

/**
 * 库存与批次路由（data-and-api §7.7）。
 *
 * 职责：库存读取/流水/B 取用/补货/盘点/阈值、批次 CRUD 与 FEFO 建议、拆零（P1 端点保留）；
 * 权限标签、Idempotency-Key、If-Match（缺头 428 / 过期 409 附 current/currentVersion）由路由框架与
 * {@link requireIfMatchVersion} 执行；所有写入交给 InventoryService/LotService 原子处理器。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §7.7；`inventory-and-catalog.md` §4–§5.5。
 */

/** 库存作用域（成员）。 */
function inventoryScope(context: RouteContext): InventoryScope {
  const scope = context.session?.scope;
  if (scope === undefined) throw new HttpError('AUTH_REQUIRED', '需要先加入家庭');
  return scope;
}

/** 请求元信息。 */
function inventoryMeta(context: RouteContext): { requestId: string; ip?: string; userAgent?: string } {
  return {
    requestId: context.request.id,
    ip: context.request.ip,
    userAgent: context.request.headers['user-agent'],
  };
}

/** If-Match 版本（库存/批次版本；缺失 428、非法 428）。 */
function expectedVersion(context: RouteContext): number {
  const raw = context.request.headers['if-match'];
  return requireIfMatchVersion(Array.isArray(raw) ? raw[0] : raw);
}

/**
 * 注册库存与批次路由。
 *
 * @param app Fastify 实例（依赖注入 InventoryService/LotService）。
 */
export function registerInventoryRoutes(app: FastifyInstance): void {
  defineRoute(app, {
    method: 'GET',
    path: '/items/:id/inventory',
    operation: 'inventory.get',
    auth: 'member',
    params: ItemIdParams,
    handler: async (context) =>
      context.deps.inventory.getInventory(
        inventoryScope(context),
        (context.input.params as { id: string }).id,
      ),
  });

  defineRoute(app, {
    method: 'GET',
    path: '/items/:id/inventory/logs',
    operation: 'inventory.logs',
    auth: 'member',
    params: ItemIdParams,
    query: InventoryLogsQuery,
    handler: async (context) => {
      const query = context.input.query as { cursor?: string; limit?: number };
      return context.deps.inventory.listLogs(
        inventoryScope(context),
        (context.input.params as { id: string }).id,
        query.cursor,
        query.limit ?? 50,
      );
    },
  });

  defineRoute(app, {
    method: 'POST',
    path: '/items/:id/inventory/take',
    operation: 'inventory.take',
    auth: 'editor',
    params: ItemIdParams,
    body: StockTakeRequest,
    idempotency: true,
    handler: async (context) =>
      context.deps.inventory.take(
        inventoryScope(context),
        (context.input.params as { id: string }).id,
        context.input.body as never,
        expectedVersion(context),
        inventoryMeta(context),
      ),
  });

  defineRoute(app, {
    method: 'POST',
    path: '/items/:id/inventory/restock',
    operation: 'inventory.restock',
    auth: 'editor',
    params: ItemIdParams,
    body: StockRestockRequest,
    idempotency: true,
    handler: async (context) =>
      context.deps.inventory.restock(
        inventoryScope(context),
        (context.input.params as { id: string }).id,
        context.input.body as never,
        expectedVersion(context),
        inventoryMeta(context),
      ),
  });

  defineRoute(app, {
    method: 'POST',
    path: '/items/:id/inventory/adjust',
    operation: 'inventory.adjust',
    auth: 'editor',
    params: ItemIdParams,
    body: StockAdjustRequest,
    idempotency: true,
    handler: async (context) =>
      context.deps.inventory.adjust(
        inventoryScope(context),
        (context.input.params as { id: string }).id,
        context.input.body as never,
        expectedVersion(context),
        inventoryMeta(context),
      ),
  });

  defineRoute(app, {
    method: 'PATCH',
    path: '/items/:id/inventory',
    operation: 'inventory.patch',
    auth: 'editor',
    params: ItemIdParams,
    body: PatchInventoryRequest,
    handler: async (context) =>
      context.deps.inventory.patchThreshold(
        inventoryScope(context),
        (context.input.params as { id: string }).id,
        (context.input.body as { lowThreshold: number | null }).lowThreshold,
        expectedVersion(context),
        inventoryMeta(context),
      ),
  });

  defineRoute(app, {
    method: 'GET',
    path: '/items/:id/lots',
    operation: 'inventory.lots.list',
    auth: 'member',
    params: ItemIdParams,
    handler: async (context) =>
      context.deps.lots.listLots(inventoryScope(context), (context.input.params as { id: string }).id),
  });

  defineRoute(app, {
    method: 'POST',
    path: '/items/:id/lots',
    operation: 'inventory.lots.create',
    auth: 'editor',
    params: ItemIdParams,
    body: CreateLotRequest,
    idempotency: true,
    handler: async (context) =>
      context.deps.lots.createLot(
        inventoryScope(context),
        (context.input.params as { id: string }).id,
        context.input.body as never,
        inventoryMeta(context),
      ),
  });

  defineRoute(app, {
    method: 'PATCH',
    path: '/items/:id/lots/:lotId',
    operation: 'inventory.lots.patch',
    auth: 'editor',
    params: LotParams,
    body: PatchLotRequest,
    handler: async (context) => {
      const params = context.input.params as { id: string; lotId: string };
      return context.deps.lots.patchLot(
        inventoryScope(context),
        params.id,
        params.lotId,
        context.input.body as never,
        expectedVersion(context),
        inventoryMeta(context),
      );
    },
  });

  defineRoute(app, {
    method: 'DELETE',
    path: '/items/:id/lots/:lotId',
    operation: 'inventory.lots.delete',
    auth: 'editor',
    params: LotParams,
    handler: async (context) => {
      const params = context.input.params as { id: string; lotId: string };
      return context.deps.lots.deleteLot(
        inventoryScope(context),
        params.id,
        params.lotId,
        expectedVersion(context),
        inventoryMeta(context),
      );
    },
  });

  defineRoute(app, {
    method: 'GET',
    path: '/items/:id/lots/fefo-suggestion',
    operation: 'inventory.lots.fefo',
    auth: 'member',
    params: ItemIdParams,
    query: FefoQuery,
    handler: async (context) => {
      const query = context.input.query as { amount: number };
      return context.deps.lots.fefoSuggestion(
        inventoryScope(context),
        (context.input.params as { id: string }).id,
        query.amount,
      );
    },
  });

  defineRoute(app, {
    method: 'POST',
    path: '/items/:id/inventory/repack',
    operation: 'inventory.repack',
    auth: 'editor',
    params: ItemIdParams,
    body: RepackRequest,
    idempotency: true,
    handler: async (context) =>
      context.deps.inventory.repack(
        inventoryScope(context),
        (context.input.params as { id: string }).id,
        context.input.body as never,
        inventoryMeta(context),
      ),
  });
}
