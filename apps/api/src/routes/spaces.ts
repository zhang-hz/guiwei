import type { FastifyInstance, FastifyReply } from 'fastify';
import {
  CabinetIdParams,
  CabinetItemsQuery,
  CabinetPatchRequest,
  CabinetsQuery,
  CabinetWriteRequest,
  CellKeyParams,
  ContainerDeleteQuery,
  ContainerIdParams,
  ContainersQuery,
  CopyCabinetRequest,
  CreateContainerRequest,
  DeleteCabinetQuery,
  LocationsQuery,
  MoveContainerRequest,
  PatchContainerRequest,
  PlacementRequest,
  ReorderContainersRequest,
  ReorderRequest,
  RoomIdParams,
  RoomPatchRequest,
  RoomsQuery,
  RoomWriteRequest,
  SceneQuery,
  StructureApplyRequest,
  StructureValidateRequest,
} from '@guiwei/shared';

import { parseIfMatch } from './auth-family.js';
import { contentEtag } from '../plugins/etag.js';
import { defineRoute, type RouteContext } from '../plugins/validation.js';

/**
 * 空间域路由（data-and-api §7.3–7.5：房间/柜体/结构/场景/位置树/格位/收纳盒）。
 *
 * 职责：HTTP 入参用共享 Zod schema 校验；权限标签（成员/编辑/管理）与 If-Match/幂等由路由框架执行；
 * 业务全部委托空间域服务，容量只展示不裁决。
 *
 * 边界：路由不写 SQL；跨家庭统一由服务层返回 404；`trash=1` 列表与恢复/彻底删除为管理端点。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §7.3–7.5、§6.4（If-Match/ETag）、
 * §7.17（幂等必填表）。
 */
function spaceScope(context: RouteContext): NonNullable<RouteContext['session']>['scope'] & object {
  const scope = context.session?.scope;
  if (scope === undefined) {
    throw Object.assign(new Error('需要先登录'), { statusCode: 401, code: 'AUTH_REQUIRED', detail: '需要先登录' });
  }
  return scope;
}

/** 请求元信息。 */
function spaceMeta(context: RouteContext): { requestId: string; ip?: string; userAgent?: string } {
  return {
    requestId: context.request.id,
    ip: context.request.ip,
    userAgent: context.request.headers['user-agent'],
  };
}

/** 解析 If-Match 家庭/资源版本。 */
function ifMatch(context: RouteContext): number {
  const raw = context.request.headers['if-match'];
  return parseIfMatch(Array.isArray(raw) ? raw[0] : raw);
}

/** ETag 条件命中返回 304。 */
function etagNotModified(context: RouteContext, etag: string): boolean {
  const header = context.request.headers['if-none-match'];
  const value = Array.isArray(header) ? header[0] : header;
  return value !== undefined && value.split(',').some((part: string) => part.trim() === etag);
}

/**
 * 注册空间域路由。
 *
 * @param app Fastify 实例（依赖中注入三个空间域服务）。
 */
export function registerSpacesRoutes(app: FastifyInstance): void {
  const deps = (context: RouteContext): RouteContext['deps'] => context.deps;
  const scope = (context: RouteContext) => spaceScope(context) as never;

  // ---------- 房间 §7.3 ----------
  defineRoute(app, {
    method: 'GET',
    path: '/rooms',
    operation: 'spaces.rooms.list',
    auth: 'member',
    query: RoomsQuery,
    handler: async (context) => deps(context).spaces.listRooms(scope(context)),
  });
  defineRoute(app, {
    method: 'POST',
    path: '/rooms',
    operation: 'spaces.rooms.create',
    auth: 'editor',
    body: RoomWriteRequest,
    successStatus: 201,
    handler: async (context) =>
      deps(context).spaces.createRoom(scope(context), context.input.body as never, spaceMeta(context)),
  });
  defineRoute(app, {
    method: 'PATCH',
    path: '/rooms/:id',
    operation: 'spaces.rooms.patch',
    auth: 'editor',
    params: RoomIdParams,
    body: RoomPatchRequest,
    handler: async (context) =>
      deps(context).spaces.patchRoom(
        scope(context),
        (context.input.params as { id: string }).id,
        context.input.body as never,
        ifMatch(context),
        spaceMeta(context),
      ),
  });
  defineRoute(app, {
    method: 'DELETE',
    path: '/rooms/:id',
    operation: 'spaces.rooms.delete',
    auth: 'editor',
    params: RoomIdParams,
    handler: async (context) => {
      await deps(context).spaces.deleteRoom(
        scope(context),
        (context.input.params as { id: string }).id,
        spaceMeta(context),
      );
      context.reply.code(204).send();
    },
  });
  defineRoute(app, {
    method: 'POST',
    path: '/rooms/reorder',
    operation: 'spaces.rooms.reorder',
    auth: 'editor',
    body: ReorderRequest,
    handler: async (context) =>
      deps(context).spaces.reorderRooms(scope(context), (context.input.body as { ids: string[] }).ids, spaceMeta(context)),
  });

  // ---------- 柜体/结构/场景 §7.4 ----------
  defineRoute(app, {
    method: 'GET',
    path: '/cabinets',
    operation: 'spaces.cabinets.list',
    auth: 'member',
    query: CabinetsQuery,
    handler: async (context) => {
      const query = context.input.query as { roomId?: string; trash?: boolean };
      return deps(context).spaces.listCabinets(scope(context), query);
    },
  });
  defineRoute(app, {
    method: 'POST',
    path: '/cabinets',
    operation: 'spaces.cabinets.create',
    auth: 'editor',
    body: CabinetWriteRequest,
    successStatus: 201,
    handler: async (context) =>
      deps(context).spaces.createCabinet(scope(context), context.input.body as never, spaceMeta(context)),
  });
  defineRoute(app, {
    method: 'GET',
    path: '/cabinets/:id',
    operation: 'spaces.cabinets.get',
    auth: 'member',
    params: CabinetIdParams,
    handler: async (context) =>
      deps(context).spaces.getCabinet(scope(context), (context.input.params as { id: string }).id),
  });
  defineRoute(app, {
    method: 'PATCH',
    path: '/cabinets/:id',
    operation: 'spaces.cabinets.patch',
    auth: 'editor',
    params: CabinetIdParams,
    body: CabinetPatchRequest,
    handler: async (context) =>
      deps(context).spaces.patchCabinet(
        scope(context),
        (context.input.params as { id: string }).id,
        context.input.body as never,
        ifMatch(context),
        spaceMeta(context),
      ),
  });
  defineRoute(app, {
    method: 'DELETE',
    path: '/cabinets/:id',
    operation: 'spaces.cabinets.delete',
    auth: 'editor',
    params: CabinetIdParams,
    query: DeleteCabinetQuery,
    handler: async (context) =>
      deps(context).spaces.deleteCabinet(
        scope(context),
        (context.input.params as { id: string }).id,
        ifMatch(context),
        spaceMeta(context),
      ),
  });
  defineRoute(app, {
    method: 'POST',
    path: '/cabinets/:id/restore',
    operation: 'spaces.cabinets.restore',
    auth: 'admin',
    params: CabinetIdParams,
    handler: async (context) =>
      deps(context).spaces.restoreCabinet(scope(context), (context.input.params as { id: string }).id, spaceMeta(context)),
  });
  defineRoute(app, {
    method: 'POST',
    path: '/cabinets/:id/copy',
    operation: 'spaces.cabinets.copy',
    auth: 'editor',
    params: CabinetIdParams,
    body: CopyCabinetRequest,
    idempotency: true,
    successStatus: 201,
    handler: async (context) =>
      deps(context).spaces.copyCabinet(
        scope(context),
        (context.input.params as { id: string }).id,
        (context.input.body as { name?: string }).name,
        spaceMeta(context),
      ),
  });
  defineRoute(app, {
    method: 'GET',
    path: '/cabinets/:id/scene',
    operation: 'spaces.cabinets.scene',
    auth: 'member',
    params: CabinetIdParams,
    query: SceneQuery,
    handler: async (context) => {
      const detail = (context.input.query as { detail: 'full' | 'summary' }).detail;
      const result = await deps(context).scenes.getScene(
        scope(context),
        (context.input.params as { id: string }).id,
        detail,
      );
      context.reply.header('etag', result.etag);
      if (etagNotModified(context, result.etag)) {
        context.reply.code(304).send();
        return;
      }
      return result.body;
    },
  });
  defineRoute(app, {
    method: 'POST',
    path: '/cabinets/:id/structure/validate',
    operation: 'spaces.structure.validate',
    auth: 'editor',
    params: CabinetIdParams,
    body: StructureValidateRequest,
    handler: async (context) => {
      const body = context.input.body as { structure: never; version: number };
      return deps(context).spaces.validateStructure(
        scope(context),
        (context.input.params as { id: string }).id,
        body.structure,
        body.version,
      );
    },
  });
  defineRoute(app, {
    method: 'PUT',
    path: '/cabinets/:id/structure',
    operation: 'spaces.structure.apply',
    auth: 'editor',
    params: CabinetIdParams,
    body: StructureApplyRequest,
    idempotency: true,
    handler: async (context) =>
      deps(context).spaces.applyStructure(
        scope(context),
        (context.input.params as { id: string }).id,
        (context.input.body as { structure: never }).structure,
        ifMatch(context),
        spaceMeta(context),
      ),
  });
  defineRoute(app, {
    method: 'GET',
    path: '/cabinets/:id/revisions',
    operation: 'spaces.cabinets.revisions',
    auth: 'member',
    params: CabinetIdParams,
    handler: async (context) =>
      deps(context).spaces.listRevisions(scope(context), (context.input.params as { id: string }).id),
  });
  defineRoute(app, {
    method: 'GET',
    path: '/cabinets/:id/items',
    operation: 'spaces.cabinets.items',
    auth: 'member',
    params: CabinetIdParams,
    query: CabinetItemsQuery,
    handler: async (context) =>
      deps(context).scenes.getCabinetItems(scope(context), (context.input.params as { id: string }).id),
  });
  defineRoute(app, {
    method: 'GET',
    path: '/locations/tree',
    operation: 'spaces.locations.tree',
    auth: 'member',
    query: LocationsQuery,
    handler: async (context) => {
      const withContainers = (context.input.query as { withContainers: boolean }).withContainers;
      const body = await deps(context).scenes.getLocationTree(scope(context), withContainers);
      // 内容哈希而非长度哈希：等长改名（同字数不同内容）也必须让条件读返回 200。
      const etag = contentEtag(JSON.stringify(body));
      context.reply.header('etag', etag);
      if (etagNotModified(context, etag)) {
        context.reply.code(304).send();
        return;
      }
      return body;
    },
  });

  // ---------- 格位与容器 §7.5 ----------
  defineRoute(app, {
    method: 'GET',
    path: '/cells/:cellKey',
    operation: 'spaces.cells.get',
    auth: 'member',
    params: CellKeyParams,
    handler: async (context) =>
      deps(context).containers.cellDetail(scope(context), (context.input.params as { cellKey: string }).cellKey),
  });
  defineRoute(app, {
    method: 'GET',
    path: '/cells/:cellKey/containers',
    operation: 'spaces.cells.containers.list',
    auth: 'member',
    params: CellKeyParams,
    handler: async (context) =>
      deps(context).containers.listInCell(scope(context), (context.input.params as { cellKey: string }).cellKey),
  });
  defineRoute(app, {
    method: 'POST',
    path: '/cells/:cellKey/containers',
    operation: 'spaces.cells.containers.create',
    auth: 'editor',
    params: CellKeyParams,
    body: CreateContainerRequest,
    idempotency: true,
    successStatus: 201,
    handler: async (context) =>
      deps(context).containers.createInCell(
        scope(context),
        (context.input.params as { cellKey: string }).cellKey,
        context.input.body as never,
        spaceMeta(context),
      ),
  });
  defineRoute(app, {
    method: 'PATCH',
    path: '/cells/:cellKey/containers/order',
    operation: 'spaces.cells.containers.reorder',
    auth: 'editor',
    params: CellKeyParams,
    body: ReorderContainersRequest,
    idempotency: true,
    handler: async (context) =>
      deps(context).containers.reorderInCell(
        scope(context),
        (context.input.params as { cellKey: string }).cellKey,
        context.input.body as never,
        spaceMeta(context),
      ),
  });
  defineRoute(app, {
    method: 'GET',
    path: '/containers',
    operation: 'spaces.containers.list',
    auth: 'member',
    query: ContainersQuery,
    handler: async (context) => {
      const query = context.input.query as { cabinetId?: string; inbox?: boolean; trash?: boolean };
      return deps(context).containers.list(scope(context), query);
    },
  });
  defineRoute(app, {
    method: 'GET',
    path: '/containers/:id',
    operation: 'spaces.containers.get',
    auth: 'member',
    params: ContainerIdParams,
    handler: async (context) =>
      deps(context).containers.getDetail(scope(context), (context.input.params as { id: string }).id),
  });
  defineRoute(app, {
    method: 'PATCH',
    path: '/containers/:id',
    operation: 'spaces.containers.patch',
    auth: 'editor',
    params: ContainerIdParams,
    body: PatchContainerRequest,
    handler: async (context) =>
      deps(context).containers.patch(
        scope(context),
        (context.input.params as { id: string }).id,
        context.input.body as never,
        ifMatch(context),
        spaceMeta(context),
      ),
  });
  defineRoute(app, {
    method: 'DELETE',
    path: '/containers/:id',
    operation: 'spaces.containers.delete',
    auth: 'editor',
    params: ContainerIdParams,
    query: ContainerDeleteQuery,
    handler: async (context) =>
      deps(context).containers.remove(
        scope(context),
        (context.input.params as { id: string }).id,
        context.input.query as never,
        ifMatch(context),
        spaceMeta(context),
      ),
  });
  defineRoute(app, {
    method: 'DELETE',
    path: '/containers/:id/purge',
    operation: 'spaces.containers.purge',
    auth: 'admin',
    params: ContainerIdParams,
    handler: async (context) => {
      await deps(context).containers.purge(scope(context), (context.input.params as { id: string }).id, spaceMeta(context));
      context.reply.code(204).send();
    },
  });
  defineRoute(app, {
    method: 'PATCH',
    path: '/containers/:id/placement',
    operation: 'spaces.containers.placement',
    auth: 'editor',
    params: ContainerIdParams,
    body: PlacementRequest,
    handler: async (context) =>
      deps(context).containers.setPlacement(
        scope(context),
        (context.input.params as { id: string }).id,
        context.input.body as never,
        ifMatch(context),
        spaceMeta(context),
      ),
  });
  defineRoute(app, {
    method: 'POST',
    path: '/containers/:id/move',
    operation: 'spaces.containers.move',
    auth: 'editor',
    params: ContainerIdParams,
    body: MoveContainerRequest,
    idempotency: true,
    handler: async (context) =>
      deps(context).containers.move(
        scope(context),
        (context.input.params as { id: string }).id,
        context.input.body as never,
        ifMatch(context),
        spaceMeta(context),
      ),
  });
  defineRoute(app, {
    method: 'POST',
    path: '/containers/:id/restore',
    operation: 'spaces.containers.restore',
    auth: 'admin',
    params: ContainerIdParams,
    handler: async (context) =>
      deps(context).containers.restore(scope(context), (context.input.params as { id: string }).id, spaceMeta(context)),
  });
}

/** 从回复对象读取条件请求头（供组合根/测试复用）。 */
export function readIfNoneMatch(reply: FastifyReply): string | undefined {
  const header = reply.getHeader('etag');
  return typeof header === 'string' ? header : undefined;
}
