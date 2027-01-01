import { randomUUID } from 'node:crypto';

import type {
  ContainerDeleteQuery,
  CreateContainerRequest,
  MoveContainerRequest,
  PatchContainerRequest,
  PlacementRequest,
  ReorderContainersRequest,
} from '@guiwei/shared';
import type { UnitOfWork } from '../../db/uow.js';
import type { LabelsTxPort } from '../labels/index.js';

import {
  countContainerChildren,
  countContainerItems,
  getContainer,
  insertContainer,
  listContainers,
  lockContainer,
  lockContainerChildren,
  moveContainerChildren,
  moveContainerItems,
  promoteContainerChildren,
  purgeContainer,
  relocateContainer,
  reorderContainers,
  restoreContainer,
  softDeleteContainer,
  syncMovedContainerContent,
  updateContainer,
  updateContainerPlacement,
  type ContainerListRow,
  type ContainerRow,
} from './container-repository.js';
import { getCellByKey, type CellRow } from './repository.js';
import { allocatePromotedContainerSlots, displayCapacity } from './domain.js';
import {
  SpaceDomainError,
  spaceNotFound,
  structureConflict,
  versionConflict,
  cellDto,
  type SpaceMeta,
  type SpaceScope,
} from './space-service.js';

/**
 * 空间域容器服务（格位 → 收纳盒：创建/读取/更新/叠放/排序/移动/软删/恢复/彻底删除）。
 *
 * 职责：容器写操作走家庭作用域事务；叠放集合一致性用 `STACK_CONFLICT`（`CONFLICT` 码 + 明确文案），
 * 容量只展示不裁决；删除只软删并把内容物上移父级或移入待归位，绝不删除物品。
 * 整体移动同步子盒与全部内部物品的位置列；删除顶层盒时子盒提升到原格位并分配不冲突槽位。
 *
 * 边界：不跨柜体读取其它柜体的格位列表以外的业务表；嵌套只允许一层（顶层容器 → 子容器，depth 0/1）。
 */

/** 容器行 → DTO。 */
export function containerDto(
  row: ContainerListRow,
  capacity: { usedPoints: number; capacityPoints: number },
): Record<string, unknown> {
  const used = Math.round(capacity.usedPoints * 10) / 10;
  return {
    id: row.id,
    cabinetId: row.cabinet_id,
    cellKey: row.cell_key,
    parentContainerId: row.parent_container_id,
    kind: row.kind,
    name: row.name,
    color: row.color,
    capacity:
      capacity.capacityPoints > 0
        ? {
            usedPoints: used,
            capacityPoints: capacity.capacityPoints,
            over: Math.max(0, Math.round((used - capacity.capacityPoints) * 10) / 10),
            displayOnly: true,
          }
        : null,
    compartments: row.compartments,
    placement: { layer: row.placement_layer, column: row.placement_column, units: row.placement_units },
    depth: row.depth === 1 ? 1 : 0,
    version: row.version,
    itemCount: row.item_count,
    childCount: row.child_count,
    deletedAt: row.deleted_at === null ? null : row.deleted_at.toISOString(),
  };
}

/** 容器服务选项。 */
export interface ContainerServiceOptions {
  readonly uow: UnitOfWork;
  /** 标签域创建端口（创建即发码；生产必配，测试可按需省略）。 */
  readonly labels?: LabelsTxPort | undefined;
  readonly clock?: () => Date;
}

/**
 * 容器服务：格位内收纳盒的全生命周期。
 */
export class ContainerService {
  private readonly uow: UnitOfWork;
  private readonly labels: LabelsTxPort | undefined;
  private readonly clock: () => Date;

  /**
   * @param options UoW、标签创建端口与可注入时钟。
   */
  constructor(options: ContainerServiceOptions) {
    this.uow = options.uow;
    this.labels = options.labels;
    this.clock = options.clock ?? (() => new Date());
  }

  /** 只读查询执行器。 */
  private poolQuery(): { query: <R extends Record<string, unknown>>(text: string, values?: readonly unknown[]) => Promise<{ rows: R[] }> } {
    return this.uow.pool as never;
  }

  /**
   * 解析物品目标位置（供 items 模块通过端口调用，避免跨模块 SQL）。
   *
   * @param scope 家庭作用域。
   * @param target 目标（cellKey / containerId / inbox）。
   * @returns 规范化位置（含 cabinet/cell/container 与 cellKey）。
   * @throws SpaceDomainError 目标格位/容器不存在（404）。
   */
  async resolveItemPlacement(
    scope: Pick<SpaceScope, 'familyId'>,
    target: { cellKey?: string; containerId?: string; inbox?: true },
  ): Promise<{ cabinetId: string | null; cellId: string | null; containerId: string | null; cellKey: string | null }> {
    if (target.inbox === true) {
      return { cabinetId: null, cellId: null, containerId: null, cellKey: null };
    }
    if (target.cellKey !== undefined) {
      const cell = await this.requireCell(scope, target.cellKey);
      return { cabinetId: cell.cabinet_id, cellId: cell.id, containerId: null, cellKey: cell.cell_key };
    }
    if (target.containerId !== undefined) {
      const container = await getContainer(this.poolQuery() as never, scope.familyId, target.containerId);
      if (container === null) throw spaceNotFound('容器不存在');
      // 位置互斥（items_check）：容器内物品只落 container_id，格位由容器派生、不写入 items。
      return {
        cabinetId: container.cabinet_id,
        cellId: null,
        containerId: container.id,
        cellKey: null,
      };
    }
    throw spaceNotFound('目标位置非法');
  }
  /** 读取格位并按 id 过滤（家庭内）。 */
  private async requireCell(scope: Pick<SpaceScope, 'familyId'>, cellKey: string): Promise<CellRow> {
    const cell = await getCellByKey(this.poolQuery() as never, scope.familyId, cellKey);
    if (cell === null) throw spaceNotFound('格位不存在');
    return cell;
  }

  /** 容器列表（inbox/trash/cabinet 过滤；trash 路由层要求管理角色）。 */
  async list(scope: SpaceScope, query: { cabinetId?: string | undefined; inbox?: boolean | undefined; trash?: boolean | undefined }): Promise<{ items: Array<Record<string, unknown>> }> {
    const rows = await listContainers(this.poolQuery() as never, scope.familyId, query);
    return {
      items: rows.map((row) =>
        containerDto(row, { usedPoints: row.item_count, capacityPoints: Number(row.capacity_points ?? 0) }),
      ),
    };
  }

  /** 格位详情（格位 + 顶层容器）。 */
  async cellDetail(scope: SpaceScope, cellKey: string): Promise<Record<string, unknown>> {
    const cell = await this.requireCell(scope, cellKey);
    const containers = await listContainers(this.poolQuery() as never, scope.familyId, {
      cabinetId: cell.cabinet_id,
      cellId: cell.id,
    });
    const itemCount = containers.reduce((sum, row) => sum + row.item_count, 0);
    return {
      cell: cellDto(cell, {
        itemCount,
        containerCount: containers.length,
        usedPoints: cellCapacityUsed(cell, containers),
      }),
      containers: containers.map((row) =>
        containerDto(row, { usedPoints: row.item_count, capacityPoints: Number(row.capacity_points ?? 0) }),
      ),
    };
  }

  /** 格位内容器列表。 */
  async listInCell(scope: SpaceScope, cellKey: string): Promise<{ items: Array<Record<string, unknown>> }> {
    const cell = await this.requireCell(scope, cellKey);
    const rows = await listContainers(this.poolQuery() as never, scope.familyId, { cellId: cell.id });
    return {
      items: rows.map((row) =>
        containerDto(row, { usedPoints: row.item_count, capacityPoints: Number(row.capacity_points ?? 0) }),
      ),
    };
  }

  /** 在格位内创建容器（同格位叠放槽唯一，冲突 CONFLICT）。 */
  async createInCell(scope: SpaceScope, cellKey: string, input: CreateContainerRequest, meta: SpaceMeta): Promise<Record<string, unknown>> {
    const now = this.clock();
    return this.uow.run(scope, { requestId: meta.requestId }, async (tx) => {
      const cell = await getCellByKey(tx, scope.familyId, cellKey);
      if (cell === null) throw spaceNotFound('格位不存在');
      let parent: ContainerRow | null = null;
      if (input.parentContainerId !== null && input.parentContainerId !== undefined) {
        parent = await lockContainer(tx, scope.familyId, input.parentContainerId);
        // 子容器只能挂到同一格位的顶层容器；子盒不能再作为父盒。
        if (parent === null || parent.cell_id !== cell.id || parent.parent_container_id !== null) {
          throw spaceNotFound('父容器不存在');
        }
      }
      const siblings = await listContainers(tx, scope.familyId, { cellId: cell.id });
      const topLevel = siblings.filter((row) => row.parent_container_id === null);
      const layer = input.placement?.layer ?? 0;
      const column = input.placement?.column ?? (parent === null ? topLevel.length : siblings.length);
      const units = input.placement?.units ?? 1;
      try {
        const created = await insertContainer(tx, {
          id: randomUUID(),
          familyId: scope.familyId,
          cabinetId: cell.cabinet_id,
          // 子容器不写格位：位置由直接父容器派生，格位与父容器不可同时非空（INV-CONT-1）。
          cellId: parent === null ? cell.id : null,
          parentContainerId: parent?.id ?? null,
          kind: input.kind,
          name: input.name,
          color: input.color,
          capacityPoints: input.capacityPoints,
          compartments: input.compartments,
          placementLayer: layer,
          placementColumn: column,
          placementUnits: units,
          sortOrder: siblings.length,
          now,
        });
        const full = await getContainer(tx, scope.familyId, created.id);
        if (full === null) throw spaceNotFound('容器创建失败');
        // 创建即发码：同一事务内绑定；发码失败整体回滚（禁止「成功但无码」）。
        if (this.labels !== undefined) {
          await this.labels.issueAndBind(tx, {
            familyId: scope.familyId,
            entityType: 'container',
            entityId: created.id,
            entityName: full.name,
            source: 'create',
            requestId: meta.requestId,
            actorUserId: scope.userId,
          });
        }
        return {
          container: containerDto(full, { usedPoints: 0, capacityPoints: Number(full.capacity_points ?? 0) }),
          cell: cellDto(cell, {
            itemCount: 0,
            // cellDto 的容器计数是顶层容器数；创建子盒不改变该计数。
            containerCount: siblings.length + (parent === null ? 1 : 0),
            usedPoints: 0,
          }),
        };
      } catch (error) {
        if (isUniqueViolation(error)) throw structureConflict('该叠放位置已被占用');
        throw error;
      }
    });
  }

  /** 格位内顶层容器整组重排（ids 必须恰为当前集合）。 */
  async reorderInCell(scope: SpaceScope, cellKey: string, input: ReorderContainersRequest, meta: SpaceMeta): Promise<{ items: Array<Record<string, unknown>> }> {
    const now = this.clock();
    return this.uow.run(scope, { requestId: meta.requestId }, async (tx) => {
      const cell = await getCellByKey(tx, scope.familyId, cellKey);
      if (cell === null) throw spaceNotFound('格位不存在');
      const rows = await listContainers(tx, scope.familyId, { cellId: cell.id });
      const topIds = rows.filter((row) => row.parent_container_id === null).map((row) => row.id);
      const expected = new Set(topIds);
      if (input.ids.length !== expected.size || input.ids.some((id) => !expected.has(id))) {
        throw structureConflict('排序 ids 必须恰好覆盖该格位全部顶层容器');
      }
      await reorderContainers(tx, scope.familyId, input.ids, now);
      const updated = await listContainers(tx, scope.familyId, { cellId: cell.id });
      return {
        items: updated.map((row) =>
          containerDto(row, { usedPoints: row.item_count, capacityPoints: Number(row.capacity_points ?? 0) }),
        ),
      };
    });
  }

  /** 读取容器详情（含子容器与物品摘要）。 */
  async getDetail(scope: SpaceScope, containerId: string): Promise<Record<string, unknown>> {
    const container = await getContainer(this.poolQuery() as never, scope.familyId, containerId);
    if (container === null) throw spaceNotFound('容器不存在');
    const children = await listContainers(this.poolQuery() as never, scope.familyId, { cabinetId: container.cabinet_id });
    const items = await this.poolQuery().query<{
      id: string;
      name: string;
      quantity: string;
      unit: string;
    }>(
      `SELECT id, name, quantity::text, unit FROM items
        WHERE container_id = $1 AND family_id = $2 AND deleted_at IS NULL
        ORDER BY sort_order ASC, created_at ASC LIMIT 50`,
      [containerId, scope.familyId],
    );
    return {
      container: containerDto(container, {
        usedPoints: container.item_count,
        capacityPoints: Number(container.capacity_points ?? 0),
      }),
      children: children
        .filter((row) => row.parent_container_id === containerId)
        .map((row) =>
          containerDto(row, { usedPoints: row.item_count, capacityPoints: Number(row.capacity_points ?? 0) }),
        ),
      items: items.rows.map((row) => ({
        id: row.id,
        name: row.name,
        quantity: Number(row.quantity),
        unit: row.unit,
        thumbUrl: null,
      })),
    };
  }

  /** 更新容器属性（If-Match）。 */
  async patch(scope: SpaceScope, containerId: string, input: PatchContainerRequest, expectedVersion: number, meta: SpaceMeta): Promise<Record<string, unknown>> {
    const now = this.clock();
    return this.uow.run(scope, { requestId: meta.requestId }, async (tx) => {
      const existing = await lockContainer(tx, scope.familyId, containerId);
      if (existing === null) throw spaceNotFound('容器不存在');
      if (existing.version !== expectedVersion) throw versionConflict(existing.version);
      const updated = await updateContainer(tx, {
        familyId: scope.familyId,
        containerId,
        expectedVersion,
        kind: input.kind,
        name: input.name,
        color: input.color,
        capacityPoints: input.capacityPoints,
        compartments: input.compartments,
        sortOrder: input.sortOrder,
        now,
      });
      if (updated === null) throw versionConflict(expectedVersion + 1);
      const full = await getContainer(tx, scope.familyId, containerId);
      if (full === null) throw spaceNotFound('容器不存在');
      return { container: containerDto(full, { usedPoints: full.item_count, capacityPoints: Number(full.capacity_points ?? 0) }) };
    });
  }

  /** 更新叠放坐标（只改坐标，不校验容量；冲突 CONFLICT）。 */
  async setPlacement(scope: SpaceScope, containerId: string, input: PlacementRequest, expectedVersion: number, meta: SpaceMeta): Promise<Record<string, unknown>> {
    const now = this.clock();
    return this.uow.run(scope, { requestId: meta.requestId }, async (tx) => {
      const existing = await lockContainer(tx, scope.familyId, containerId);
      if (existing === null) throw spaceNotFound('容器不存在');
      if (existing.version !== expectedVersion) throw versionConflict(existing.version);
      try {
        const updated = await updateContainerPlacement(tx, {
          familyId: scope.familyId,
          containerId,
          expectedVersion,
          layer: input.layer,
          column: input.column,
          units: input.units,
          now,
        });
        if (updated === null) throw versionConflict(expectedVersion + 1);
        const full = await getContainer(tx, scope.familyId, containerId);
        if (full === null) throw spaceNotFound('容器不存在');
        return { container: containerDto(full, { usedPoints: full.item_count, capacityPoints: Number(full.capacity_points ?? 0) }) };
      } catch (error) {
        if (isUniqueViolation(error)) throw structureConflict('该叠放位置已被占用');
        throw error;
      }
    });
  }

  /** 容器整体移动（目标格位或待归位；内容物随之移动）。 */
  async move(scope: SpaceScope, containerId: string, input: MoveContainerRequest, expectedVersion: number, meta: SpaceMeta): Promise<Record<string, unknown>> {
    const now = this.clock();
    return this.uow.run(scope, { requestId: meta.requestId }, async (tx) => {
      const existing = await lockContainer(tx, scope.familyId, containerId);
      if (existing === null) throw spaceNotFound('容器不存在');
      if (existing.version !== expectedVersion) throw versionConflict(existing.version);
      const target = input.to;
      if ('inbox' in target) {
        const moved = await relocateContainer(tx, {
          familyId: scope.familyId,
          containerId,
          cabinetId: existing.cabinet_id,
          cellId: null,
          layer: 0,
          column: 0,
          units: existing.placement_units,
          now,
        });
        if (moved === null) throw spaceNotFound('容器不存在');
        const content = await syncMovedContainerContent(tx, {
          familyId: scope.familyId,
          containerId,
          // 待归位容器保留柜体上下文，内部物品与子盒沿用同一语义。
          cabinetId: existing.cabinet_id,
          now,
        });
        const full = await getContainer(tx, scope.familyId, containerId);
        return {
          container: containerDto(full!, { usedPoints: full!.item_count, capacityPoints: Number(full!.capacity_points ?? 0) }),
          movedItems: content.movedItems,
          movedContainers: content.movedContainers,
          cell: null,
        };
      }
      const targetCell = await getCellByKey(tx, scope.familyId, target.cellKey);
      if (targetCell === null) throw spaceNotFound('目标格位不存在');
      const moved = await relocateContainer(tx, {
        familyId: scope.familyId,
        containerId,
        cabinetId: targetCell.cabinet_id,
        cellId: targetCell.id,
        layer: 0,
        column: 0,
        units: existing.placement_units,
        now,
      });
      if (moved === null) throw spaceNotFound('容器不存在');
      const content = await syncMovedContainerContent(tx, {
        familyId: scope.familyId,
        containerId,
        cabinetId: targetCell.cabinet_id,
        now,
      });
      const full = await getContainer(tx, scope.familyId, containerId);
      return {
        container: containerDto(full!, { usedPoints: full!.item_count, capacityPoints: Number(full!.capacity_points ?? 0) }),
        movedItems: content.movedItems,
        movedContainers: content.movedContainers,
        cell: cellDto(targetCell, { itemCount: 0, containerCount: 0, usedPoints: 0 }),
      };
    });
  }

  /** 删除容器（总是软删；strategy 决定内容物去向）。 */
  async remove(scope: SpaceScope, containerId: string, query: ContainerDeleteQuery, expectedVersion: number, meta: SpaceMeta): Promise<Record<string, unknown>> {
    const now = this.clock();
    return this.uow.run(scope, { requestId: meta.requestId }, async (tx) => {
      const existing = await lockContainer(tx, scope.familyId, containerId);
      if (existing === null) throw spaceNotFound('容器不存在');
      if (existing.version !== expectedVersion) throw versionConflict(existing.version);
      const parentContainerId = existing.parent_container_id;
      const cellId = existing.cell_id;
      const cabinetId = existing.cabinet_id;

      // 先软删，释放被删盒的叠放槽位与唯一索引；后续事务内提升子盒才可复用该槽位。
      await softDeleteContainer(tx, scope.familyId, containerId, now);
      let movedItems: number;
      let movedContainers: number;
      if (query.strategy === 'move_to_parent' && parentContainerId !== null) {
        // 子盒：物品回到父盒；嵌套深度上限为 1，子盒没有更深子盒。
        movedItems = await moveContainerItems(
          tx,
          scope.familyId,
          containerId,
          { kind: 'container', parentContainerId },
          now,
        );
        movedContainers = 0;
      } else if (query.strategy === 'move_to_parent') {
        // 顶层盒：直达物品回到当前格位（无格位时进入待归位），子盒提升为同格位顶层盒。
        movedItems = await moveContainerItems(
          tx,
          scope.familyId,
          containerId,
          cellId === null
            ? { kind: 'inbox' }
            : { kind: 'cell', cabinetId, cellId },
          now,
        );
        if (cellId === null) {
          movedContainers = await moveContainerChildren(
            tx,
            scope.familyId,
            containerId,
            { parentContainerId: null, cabinetId },
            now,
          );
        } else {
          const children = await lockContainerChildren(tx, scope.familyId, containerId);
          const siblings = await listContainers(tx, scope.familyId, { cellId });
          const slots = allocatePromotedContainerSlots({
            occupied: [
              ...siblings
                .filter((row) => row.parent_container_id === null)
                .map((row) => ({ layer: row.placement_layer, column: row.placement_column })),
              // 预留被删盒原槽位，恢复回收站中的容器时不会与提升后的子盒冲突。
              { layer: existing.placement_layer, column: existing.placement_column },
            ],
            layer: existing.placement_layer,
            count: children.length,
          });
          movedContainers = await promoteContainerChildren(
            tx,
            scope.familyId,
            containerId,
            {
              cellId,
              cabinetId,
              placements: children.map((child, index) => ({
                containerId: child.id,
                layer: slots[index]!.layer,
                column: slots[index]!.column,
              })),
            },
            now,
          );
        }
      } else {
        // 待归位：直达物品清空位置；子盒提升为待归位顶层容器，子盒内物品随子盒保留。
        movedItems = await moveContainerItems(tx, scope.familyId, containerId, { kind: 'inbox' }, now);
        movedContainers = await moveContainerChildren(
          tx,
          scope.familyId,
          containerId,
          { parentContainerId: null, cabinetId },
          now,
        );
      }
      return { deletedContainerId: containerId, movedItems, movedContainers };
    });
  }

  /** 恢复容器（回收站）。 */
  async restore(scope: SpaceScope, containerId: string, meta: SpaceMeta): Promise<Record<string, unknown>> {
    const now = this.clock();
    return this.uow.run(scope, { requestId: meta.requestId }, async (tx) => {
      const existing = await getContainer(tx, scope.familyId, containerId, { includeDeleted: true });
      if (existing === null || existing.deleted_at === null) throw spaceNotFound('回收站中不存在该容器');
      await restoreContainer(tx, scope.familyId, containerId, now);
      const full = await getContainer(tx, scope.familyId, containerId);
      return { container: containerDto(full!, { usedPoints: full!.item_count, capacityPoints: Number(full!.capacity_points ?? 0) }) };
    });
  }

  /** 彻底删除容器（管理；有子容器/物品引用时 409）。 */
  async purge(scope: SpaceScope, containerId: string, meta: SpaceMeta): Promise<void> {
    await this.uow.run(scope, { requestId: meta.requestId }, async (tx) => {
      const existing = await getContainer(tx, scope.familyId, containerId, { includeDeleted: true });
      if (existing === null) throw spaceNotFound('容器不存在');
      const items = await countContainerItems(tx, containerId);
      const children = await countContainerChildren(tx, containerId);
      if (items > 0 || children > 0) {
        throw new SpaceDomainError('CONFLICT', '容器仍有物品或子容器引用，不能彻底删除');
      }
      await purgeContainer(tx, scope.familyId, containerId);
    });
  }

  /** 内部：某格位全部容器（场景/位置树复用）。 */
  async listCellContainers(scope: SpaceScope, cabinetId: string, cellId: string): Promise<ContainerListRow[]> {
    const rows = await listContainers(this.poolQuery() as never, scope.familyId, { cabinetId, cellId });
    return rows;
  }
}

/** 格位容量展示使用量（物品件数近似；只展示）。 */
export function cellCapacityUsed(cell: CellRow, containers: ContainerListRow[]): number {
  const base = displayCapacity(Number(cell.capacity_points), 0);
  const used = containers.reduce((sum, row) => sum + row.item_count, 0);
  return Math.max(base.usedPoints, used);
}

/** PostgreSQL 唯一约束冲突识别。 */
function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === '23505';
}
