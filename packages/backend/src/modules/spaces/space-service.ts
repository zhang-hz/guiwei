/**
 * 空间域服务（房间/柜体/结构 validate 与 apply 迁移/结构修订）。
 *
 * 职责：在家庭作用域事务内完成房间与柜体 CRUD、结构 apply 的格位/物品/容器迁移、
 * 修订记录与恢复/复制；保留格位的物化字段由共享 `generateCells` 计算并在同一事务内校验。
 *
 * 边界：容量只计算展示值，不阻断任何写入；删除柜体只把内容物移入待归位，绝不级联删除物品；
 * 不负责标签渲染、场景 ETag 聚合与 3D/前端投影（分别在 label/scene 模块与客户端）。
 *
 * 依赖方向：依赖 `repository` 的 SQL、`domain` 的纯函数与 DTO 构造、`UnitOfWork` 事务边界与共享
 * `@guiwei/shared`；被 API、场景与容器服务调用；不得反向依赖 API/前端层。
 *
 * 关键不变量：结构 apply 单事务内保持物品总数；活动格位的 key、分区/行/格序号、类型、坐标、
 * 容量与结构修订号必须与共享 `generateCells` 逐项一致（INV-CELL-2），不一致以 `MIGRATION_FAILED`
 * 回滚，不返回部分迁移结果。
 */
import { randomUUID } from 'node:crypto';

import { ERROR_CATALOG, type ErrorCode } from '@guiwei/shared';
import type {
  CabinetPatchRequest,
  CabinetStructure,
  CabinetWriteRequest,
  RoomPatchRequest,
  RoomWriteRequest,
} from '@guiwei/shared';

import type { UnitOfWork } from '../../db/uow.js';

import type { Queryable } from './repository.js';
import {
  capacityWarnings,
  defaultStructure,
  diffMaterializedCells,
  evaluateMigration,
  generateStructureCells,
  parseStructure,
  toIso,
} from './domain.js';
import {
  applyCabinetStructure,
  countCabinetsInRoom,
  countItemsOnCellKeys,
  countTopContainersOnCellKeys,
  deleteRoom,
  getCabinet,
  getRoom,
  insertCabinet,
  insertCell,
  insertRoom,
  insertStructureRevision,
  listActiveCells,
  listStructureRevisions,
  listCabinets,
  listRooms,
  lockCabinet,
  lockRoom,
  moveItemsToInboxOnCells,
  moveTopContainersToInboxOnCells,
  reorderRooms,
  restoreCabinet,
  softDeleteCabinet,
  softDeleteCells,
  updateCabinet,
  updateCellMaterialized,
  updateRoom,
  type CabinetRow,
  type CellRow,
  type RoomRow,
} from './repository.js';

/** 空间域错误（结构上可直接映射为 Problem+JSON）。 */
export class SpaceDomainError extends Error {
  /** 稳定错误码。 */
  readonly code: ErrorCode;
  /** HTTP 状态码。 */
  readonly statusCode: number;
  /** 可读详情。 */
  readonly detail: string;

  /**
   * @param code 共享错误码。
   * @param detail 详情说明。
   */
  constructor(code: ErrorCode, detail: string) {
    super(`${code}: ${detail}`);
    this.name = 'SpaceDomainError';
    this.code = code;
    this.statusCode = ERROR_CATALOG[code]!.httpStatus;
    this.detail = detail;
  }
}

/** 资源不存在（跨家庭统一 404）。 */
export function spaceNotFound(what = '资源不存在'): SpaceDomainError {
  return new SpaceDomainError('NOT_FOUND', what);
}

/** 版本冲突（If-Match 不匹配；detail 附当前版本）。 */
export function versionConflict(currentVersion: number): SpaceDomainError {
  return new SpaceDomainError('CONFLICT', `版本已变化，当前版本 ${currentVersion}`);
}

/** 房间非空（拒绝删除）。 */
export function roomNotEmpty(): SpaceDomainError {
  return new SpaceDomainError('ROOM_NOT_EMPTY', '房间内仍有柜体，不能删除');
}

/** 结构应用冲突（并发放大 / 幂等键复用）。 */
export function structureConflict(detail: string): SpaceDomainError {
  return new SpaceDomainError('CONFLICT', detail);
}

/** 家庭作用域（由 API 会话解析注入）。 */
export interface SpaceScope {
  readonly familyId: string;
  readonly userId: string;
  readonly memberId: string;
  readonly role: 'owner' | 'admin' | 'editor' | 'viewer' | 'child';
}

/** 请求元信息（审计与幂等）。 */
export interface SpaceMeta {
  readonly requestId: string;
  readonly ip?: string | undefined;
  readonly userAgent?: string | undefined;
}

/** 空间服务选项。 */
export interface SpaceServiceOptions {
  readonly uow: UnitOfWork;
  readonly clock?: () => Date;
}

/** 房间行 → DTO。 */
function roomDto(row: RoomRow): Record<string, unknown> {
  return {
    id: row.id,
    name: row.name,
    icon: row.icon,
    color: row.color,
    sortOrder: row.sort_order,
    coverFileId: row.cover_file_id,
    note: row.note,
    version: row.version,
    createdAt: toIso(row.created_at) ?? new Date(0).toISOString(),
    updatedAt: toIso(row.updated_at),
  };
}

/** 柜体行 → DTO。 */
export function cabinetDto(row: CabinetRow): Record<string, unknown> {
  return {
    id: row.id,
    roomId: row.room_id,
    name: row.name,
    template: row.template,
    structure: parseStructure(row.structure),
    structureRevision: row.structure_revision,
    generatorVersion: row.generator_version,
    version: row.version,
    coverFileId: row.cover_file_id,
    sortOrder: row.sort_order,
    note: row.note,
    deletedAt: toIso(row.deleted_at),
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
}

/** 格位行 → DTO（容量为展示值，`displayOnly=true`）。 */
export function cellDto(
  row: Pick<CellRow, 'cell_key' | 'kind' | 'x' | 'y' | 'w' | 'h' | 'capacity_points' | 'structure_revision'>,
  counts: { itemCount: number; containerCount: number; usedPoints: number },
): Record<string, unknown> {
  const capacityPoints = Number(row.capacity_points);
  const used = Math.round(counts.usedPoints * 10) / 10;
  return {
    key: row.cell_key,
    kind: row.kind,
    x: Number(row.x),
    y: Number(row.y),
    w: Number(row.w),
    h: Number(row.h),
    capacity: {
      usedPoints: used,
      capacityPoints,
      over: Math.max(0, Math.round((used - capacityPoints) * 10) / 10),
      displayOnly: true,
    },
    itemCount: counts.itemCount,
    containerCount: counts.containerCount,
    structureRevision: row.structure_revision,
  };
}

/**
 * 空间服务：房间、柜体与结构迁移。
 */
export class SpaceService {
  private readonly uow: UnitOfWork;
  private readonly clock: () => Date;

  /**
   * @param options UoW 与可注入时钟。
   */
  constructor(options: SpaceServiceOptions) {
    this.uow = options.uow;
    this.clock = options.clock ?? (() => new Date());
  }

  /** 只读查询执行器（连接池形状收敛为 QueryFn）。 */
  private poolQuery(): Queryable {
    return this.uow.pool as unknown as Queryable;
  }

  /** 房间列表。 */
  async listRooms(scope: SpaceScope): Promise<{ items: Array<Record<string, unknown>> }> {
    const rows = await listRooms(this.uow.pool as never, scope.familyId);
    return { items: rows.map(roomDto) };
  }

  /** 创建房间。 */
  async createRoom(scope: SpaceScope, input: RoomWriteRequest, meta: SpaceMeta): Promise<{ room: Record<string, unknown> }> {
    const now = this.clock();
    return this.uow.run(scope, { requestId: meta.requestId }, async (tx) => {
      const row = await insertRoom(tx, {
        id: randomUUID(),
        familyId: scope.familyId,
        name: input.name,
        icon: input.icon,
        color: input.color,
        sortOrder: input.sortOrder,
        coverFileId: input.coverFileId,
        note: input.note,
        now,
      });
      return { room: roomDto(row) };
    });
  }

  /** 更新房间（If-Match 必填）。 */
  async patchRoom(scope: SpaceScope, roomId: string, input: RoomPatchRequest, expectedVersion: number, meta: SpaceMeta): Promise<{ room: Record<string, unknown> }> {
    const now = this.clock();
    return this.uow.run(scope, { requestId: meta.requestId }, async (tx) => {
      const existing = await lockRoom(tx, scope.familyId, roomId);
      if (existing === null) throw spaceNotFound('房间不存在');
      if (existing.version !== expectedVersion) throw versionConflict(existing.version);
      const row = await updateRoom(tx, {
        familyId: scope.familyId,
        roomId,
        expectedVersion,
        name: input.name,
        icon: input.icon,
        color: input.color,
        sortOrder: input.sortOrder,
        coverFileId: input.coverFileId,
        note: input.note,
        now,
      });
      if (row === null) throw versionConflict(expectedVersion + 1);
      return { room: roomDto(row) };
    });
  }

  /** 删除房间（要求为空）。 */
  async deleteRoom(scope: SpaceScope, roomId: string, meta: SpaceMeta): Promise<void> {
    await this.uow.run(scope, { requestId: meta.requestId }, async (tx) => {
      const existing = await lockRoom(tx, scope.familyId, roomId);
      if (existing === null) throw spaceNotFound('房间不存在');
      const cabinetCount = await countCabinetsInRoom(tx, scope.familyId, roomId);
      if (cabinetCount > 0) throw roomNotEmpty();
      await deleteRoom(tx, scope.familyId, roomId);
    });
  }

  /** 房间整组重排（ids 必须覆盖全部未删除房间）。 */
  async reorderRooms(scope: SpaceScope, ids: readonly string[], meta: SpaceMeta): Promise<{ items: Array<Record<string, unknown>> }> {
    const now = this.clock();
    return this.uow.run(scope, { requestId: meta.requestId }, async (tx) => {
      const current = await listRooms(tx, scope.familyId);
      const currentIds = new Set(current.map((room) => room.id));
      if (ids.length !== currentIds.size || ids.some((id) => !currentIds.has(id))) {
        throw structureConflict('排序 ids 必须恰好覆盖当前全部房间');
      }
      await reorderRooms(tx, scope.familyId, ids, now);
      const rows = await listRooms(tx, scope.familyId);
      return { items: rows.map(roomDto) };
    });
  }

  /** 柜体列表。 */
  async listCabinets(scope: SpaceScope, query: { roomId?: string | undefined; trash?: boolean | undefined }): Promise<{ items: Array<Record<string, unknown>> }> {
    const rows = await listCabinets(this.uow.pool as never, scope.familyId, query);
    return { items: rows.map(cabinetDto) };
  }

  /** 读取柜体。 */
  async getCabinet(scope: SpaceScope, cabinetId: string): Promise<{ cabinet: Record<string, unknown> }> {
    const row = await getCabinet(this.uow.pool as never, scope.familyId, cabinetId);
    if (row === null) throw spaceNotFound('柜体不存在');
    return { cabinet: cabinetDto(row) };
  }

  /** 创建柜体（物化格位；structure 缺省按模板生成）。 */
  async createCabinet(scope: SpaceScope, input: CabinetWriteRequest, meta: SpaceMeta): Promise<{ cabinet: Record<string, unknown> }> {
    const now = this.clock();
    return this.uow.run(scope, { requestId: meta.requestId }, async (tx) => {
      const room = await getRoom(tx, scope.familyId, input.roomId);
      if (room === null) throw spaceNotFound('房间不存在');
      const cabinetId = randomUUID();
      const structure = input.structure ?? defaultStructure(input.template);
      const cells = generateStructureCells(cabinetId, structure, 1);
      const cabinet = await insertCabinet(tx, {
        id: cabinetId,
        familyId: scope.familyId,
        roomId: input.roomId,
        name: input.name,
        template: input.template,
        structure,
        structureRevision: 1,
        generatorVersion: structure.generatorVersion,
        coverFileId: input.coverFileId,
        sortOrder: input.sortOrder,
        note: input.note,
        now,
      });
      for (const cell of cells) {
        await insertCell(tx, {
          id: randomUUID(),
          familyId: scope.familyId,
          cabinetId,
          cellKey: cell.key,
          sectionIndex: cell.sectionIndex,
          rowIndex: cell.rowIndex,
          slotIndex: cell.slotIndex,
          kind: cell.kind,
          x: cell.x,
          y: cell.y,
          w: cell.w,
          h: cell.h,
          capacityPoints: cell.capacityPoints,
          structureRevision: 1,
          now,
        });
      }
      return { cabinet: cabinetDto(cabinet) };
    });
  }

  /** 更新柜体属性（If-Match 必填；结构走 validate/apply）。 */
  async patchCabinet(scope: SpaceScope, cabinetId: string, input: CabinetPatchRequest, expectedVersion: number, meta: SpaceMeta): Promise<{ cabinet: Record<string, unknown> }> {
    const now = this.clock();
    return this.uow.run(scope, { requestId: meta.requestId }, async (tx) => {
      const existing = await lockCabinet(tx, scope.familyId, cabinetId);
      if (existing === null || existing.deleted_at !== null) throw spaceNotFound('柜体不存在');
      if (existing.version !== expectedVersion) throw versionConflict(existing.version);
      if (input.roomId !== undefined) {
        const room = await getRoom(tx, scope.familyId, input.roomId);
        if (room === null) throw spaceNotFound('房间不存在');
      }
      const row = await updateCabinet(tx, {
        familyId: scope.familyId,
        cabinetId,
        expectedVersion,
        name: input.name,
        roomId: input.roomId,
        sortOrder: input.sortOrder,
        coverFileId: input.coverFileId,
        note: input.note,
        template: input.template,
        now,
      });
      if (row === null) throw versionConflict(expectedVersion + 1);
      return { cabinet: cabinetDto(row) };
    });
  }

  /** 删除柜体（strategy=inbox：内容物进入待归位；软删进入回收站）。 */
  async deleteCabinet(scope: SpaceScope, cabinetId: string, expectedVersion: number, meta: SpaceMeta): Promise<{ deletedCabinetId: string; version: number; movedItems: number; movedContainers: number }> {
    const now = this.clock();
    return this.uow.run(scope, { requestId: meta.requestId }, async (tx) => {
      const existing = await lockCabinet(tx, scope.familyId, cabinetId);
      if (existing === null || existing.deleted_at !== null) throw spaceNotFound('柜体不存在');
      if (existing.version !== expectedVersion) throw versionConflict(existing.version);
      const cells = await listActiveCells(tx, cabinetId);
      const keys = cells.map((cell) => cell.cell_key);
      const movedItems = await moveItemsToInboxOnCells(tx, scope.familyId, cabinetId, keys, now);
      const movedContainers = await moveTopContainersToInboxOnCells(tx, scope.familyId, cabinetId, keys, now);
      const row = await softDeleteCabinet(tx, scope.familyId, cabinetId, expectedVersion, now);
      if (row === null) throw versionConflict(expectedVersion + 1);
      return { deletedCabinetId: cabinetId, version: row.version, movedItems, movedContainers };
    });
  }

  /** 恢复柜体（回收站）。 */
  async restoreCabinet(scope: SpaceScope, cabinetId: string, meta: SpaceMeta): Promise<{ cabinet: Record<string, unknown>; itemsToReposition: number }> {
    const now = this.clock();
    return this.uow.run(scope, { requestId: meta.requestId }, async (tx) => {
      const row = await restoreCabinet(tx, scope.familyId, cabinetId, now);
      if (row === null) throw spaceNotFound('回收站中不存在该柜体');
      return { cabinet: cabinetDto(row), itemsToReposition: 0 };
    });
  }

  /** 复制柜体（只复制结构与属性，不复制容器/物品）。 */
  async copyCabinet(scope: SpaceScope, cabinetId: string, name: string | undefined, meta: SpaceMeta): Promise<{ cabinet: Record<string, unknown> }> {
    const now = this.clock();
    return this.uow.run(scope, { requestId: meta.requestId }, async (tx) => {
      const source = await getCabinet(tx, scope.familyId, cabinetId);
      if (source === null) throw spaceNotFound('柜体不存在');
      const newId = randomUUID();
      const structure = parseStructure(source.structure);
      const cells = generateStructureCells(newId, structure, 1);
      const cabinet = await insertCabinet(tx, {
        id: newId,
        familyId: scope.familyId,
        roomId: source.room_id,
        name: name ?? `${source.name} 副本`,
        template: source.template,
        structure,
        structureRevision: 1,
        generatorVersion: structure.generatorVersion,
        coverFileId: null,
        sortOrder: source.sort_order,
        note: source.note,
        now,
      });
      for (const cell of cells) {
        await insertCell(tx, {
          id: randomUUID(),
          familyId: scope.familyId,
          cabinetId: newId,
          cellKey: cell.key,
          sectionIndex: cell.sectionIndex,
          rowIndex: cell.rowIndex,
          slotIndex: cell.slotIndex,
          kind: cell.kind,
          x: cell.x,
          y: cell.y,
          w: cell.w,
          h: cell.h,
          capacityPoints: cell.capacityPoints,
          structureRevision: 1,
          now,
        });
      }
      return { cabinet: cabinetDto(cabinet) };
    });
  }

  /** 结构 validate（无副作用；返回迁移影响与软警告）。 */
  async validateStructure(scope: SpaceScope, cabinetId: string, structure: CabinetStructure, requestedVersion: number): Promise<Record<string, unknown>> {
    const cabinet = await getCabinet(this.uow.pool as never, scope.familyId, cabinetId);
    if (cabinet === null) throw spaceNotFound('柜体不存在');
    const oldCells = await listActiveCells(this.uow.pool as never, cabinetId);
    const newCells = generateStructureCells(cabinetId, structure, cabinet.structure_revision + 1);
    const impact = evaluateMigration(oldCells.map((cell) => ({ key: cell.cell_key })), newCells);
    const warnings = capacityWarnings(
      oldCells.map((cell) => ({ key: cell.cell_key, capacityPoints: Number(cell.capacity_points), kind: cell.kind })),
      newCells.map((cell) => ({ key: cell.key, capacityPoints: cell.capacityPoints, kind: cell.kind })),
    );
    const itemsMoved = await countItemsOnCellKeys(this.uow.pool as never, scope.familyId, cabinetId, impact.removedKeys);
    const containersMoved = await countTopContainersOnCellKeys(this.uow.pool as never, scope.familyId, cabinetId, impact.removedKeys);
    return {
      ok: requestedVersion === cabinet.version,
      errors: [],
      cells: { kept: impact.kept, added: impact.added, removed: impact.removed },
      impact: { itemsMovedToInbox: itemsMoved, containersMovedToInbox: containersMoved, itemsUnaffected: 0 },
      warnings,
      previewCells: newCells.map((cell) => ({ key: cell.key, x: cell.x, y: cell.y, w: cell.w, h: cell.h })),
    };
  }

  /** 结构 apply（If-Match + 幂等；事务内迁移物品/容器并写修订）。 */
  async applyStructure(scope: SpaceScope, cabinetId: string, structure: CabinetStructure, expectedVersion: number, meta: SpaceMeta): Promise<Record<string, unknown>> {
    const now = this.clock();
    return this.uow.run(scope, { requestId: meta.requestId }, async (tx) => {
      const cabinet = await lockCabinet(tx, scope.familyId, cabinetId);
      if (cabinet === null || cabinet.deleted_at !== null) throw spaceNotFound('柜体不存在');
      if (cabinet.version !== expectedVersion) throw versionConflict(cabinet.version);
      const oldCells = await listActiveCells(tx, cabinetId);
      const newRevision = cabinet.structure_revision + 1;
      const newCells = generateStructureCells(cabinetId, structure, newRevision);
      const impact = evaluateMigration(oldCells.map((cell) => ({ key: cell.cell_key })), newCells);
      const warnings = capacityWarnings(
        oldCells.map((cell) => ({ key: cell.cell_key, capacityPoints: Number(cell.capacity_points), kind: cell.kind })),
        newCells.map((cell) => ({ key: cell.key, capacityPoints: cell.capacityPoints, kind: cell.kind })),
      );
      const movedToInbox = await moveItemsToInboxOnCells(tx, scope.familyId, cabinetId, impact.removedKeys, now);
      const containersMovedToInbox = await moveTopContainersToInboxOnCells(tx, scope.familyId, cabinetId, impact.removedKeys, now);
      await softDeleteCells(tx, scope.familyId, cabinetId, impact.removedKeys, now);
      for (const cell of newCells) {
        if (impact.addedKeys.includes(cell.key)) {
          await insertCell(tx, {
            id: randomUUID(),
            familyId: scope.familyId,
            cabinetId,
            cellKey: cell.key,
            sectionIndex: cell.sectionIndex,
            rowIndex: cell.rowIndex,
            slotIndex: cell.slotIndex,
            kind: cell.kind,
            x: cell.x,
            y: cell.y,
            w: cell.w,
            h: cell.h,
            capacityPoints: cell.capacityPoints,
            structureRevision: newRevision,
            now,
          });
        } else {
          await updateCellMaterialized(tx, cell.key, {
            sectionIndex: cell.sectionIndex,
            rowIndex: cell.rowIndex,
            slotIndex: cell.slotIndex,
            kind: cell.kind,
            x: cell.x,
            y: cell.y,
            w: cell.w,
            h: cell.h,
            capacityPoints: cell.capacityPoints,
            structureRevision: newRevision,
            now,
          });
        }
      }
      const activeCells = await listActiveCells(tx, cabinetId);
      const mismatches = diffMaterializedCells(
        newCells,
        activeCells.map((cell) => ({
          key: cell.cell_key,
          sectionIndex: cell.section_index,
          rowIndex: cell.row_index,
          slotIndex: cell.slot_index,
          kind: cell.kind,
          x: Number(cell.x),
          y: Number(cell.y),
          w: Number(cell.w),
          h: Number(cell.h),
          capacityPoints: Number(cell.capacity_points),
          structureRevision: cell.structure_revision,
        })),
      );
      if (mismatches.length > 0) {
        const preview = mismatches
          .slice(0, 5)
          .map((mismatch) => `${mismatch.key}.${mismatch.field}: 期望 ${mismatch.expected}，实际 ${mismatch.actual}`)
          .join('; ');
        throw new SpaceDomainError(
          'MIGRATION_FAILED',
          `格位物化与结构生成不一致（共 ${mismatches.length} 项）：${preview}`,
        );
      }
      const updated = await applyCabinetStructure(tx, {
        familyId: scope.familyId,
        cabinetId,
        expectedVersion,
        structure,
        generatorVersion: structure.generatorVersion,
        now,
      });
      if (updated === null) throw versionConflict(expectedVersion + 1);
      await insertStructureRevision(tx, {
        id: randomUUID(),
        familyId: scope.familyId,
        cabinetId,
        revision: newRevision,
        structureBefore: cabinet.structure,
        structureAfter: structure,
        migrationReport: {
          kept: impact.kept,
          added: impact.added,
          removed: impact.removed,
          movedToInbox,
          containersMovedToInbox,
          warnings,
        },
        createdBy: scope.userId,
        now,
      });
      return {
        cabinet: { id: cabinetId, structureRevision: newRevision, version: updated.version },
        cells: activeCells.map((cell) =>
          cellDto(cell, { itemCount: 0, containerCount: 0, usedPoints: 0 }),
        ),
        migration: {
          kept: impact.kept,
          added: impact.added,
          removed: impact.removed,
          movedToInbox,
          containersMovedToInbox,
          reportRevision: newRevision,
          warnings,
        },
      };
    });
  }

  /** 结构修订列表。 */
  async listRevisions(scope: SpaceScope, cabinetId: string): Promise<{ items: Array<Record<string, unknown>> }> {
    const cabinet = await getCabinet(this.uow.pool as never, scope.familyId, cabinetId);
    if (cabinet === null) throw spaceNotFound('柜体不存在');
    const rows = await listStructureRevisions(this.poolQuery(), scope.familyId, cabinetId);
    return {
      items: rows.map((row) => ({
        revision: row.revision,
        createdAt: toIso(row.created_at),
        createdBy:
          row.created_by === null
            ? null
            : { id: row.created_by, displayName: row.display_name ?? '未知成员' },
        migrationReport: row.migration_report,
      })),
    };
  }

  /** 内部：按 id 取柜体（场景/容器服务复用）。 */
  async requireCabinet(scope: SpaceScope, cabinetId: string): Promise<CabinetRow> {
    const row = await getCabinet(this.uow.pool as never, scope.familyId, cabinetId);
    if (row === null) throw spaceNotFound('柜体不存在');
    return row;
  }
}
