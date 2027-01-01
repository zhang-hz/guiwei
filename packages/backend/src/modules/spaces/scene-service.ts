import { type UnitOfWork } from '../../db/uow.js';
import { resolveItemModel } from '../items/item-model-resolution.js';

import { cellDto, SpaceService, spaceNotFound, type SpaceScope } from './space-service.js';
import { containerDto } from './container-service.js';
import {
  cellUsage,
  getCabinet,
  getRoom,
  listActiveCells,
  listCabinets,
  listRooms,
} from './repository.js';
import { listContainers } from './container-repository.js';
import { cellLabel, cellLabelScale, parseStructure, sceneContentEtag } from './domain.js';

/**
 * 空间域场景服务（柜体场景 full/summary + ETag、位置树、柜内物品分组）。
 *
 * 职责：聚合柜体结构、格位、容器与物品为客户端渲染唯一输入；场景 ETag 为内容哈希，
 * 支持 If-None-Match 304；位置树按房间→柜体→格位→容器展开并含待归位计数，格位的
 * `containers` 只含顶层容器摘要，顶层摘要的 `children` 携带一层子盒摘要。
 *
 * 边界：物品明细字段仅提供渲染必需最小集（照片/模型按占位/空返回，待 items 域接入后补全）。
 */

/** 场景服务选项。 */
export interface SceneServiceOptions {
  readonly uow: UnitOfWork;
  readonly clock?: () => Date;
  readonly spaces: SpaceService;
}

/**
 * 场景服务。
 */
export class SceneService {
  private readonly uow: UnitOfWork;
  private readonly clock: () => Date;
  private readonly spaces: SpaceService;

  /**
   * @param options UoW、时钟与空间服务。
   */
  constructor(options: SceneServiceOptions) {
    this.uow = options.uow;
    this.clock = options.clock ?? (() => new Date());
    this.spaces = options.spaces;
  }

  /** 只读查询执行器。 */
  private poolQuery(): { query: <R extends Record<string, unknown>>(text: string, values?: readonly unknown[]) => Promise<{ rows: R[] }> } {
    return this.uow.pool as never;
  }

  /** 待归位计数（物品 cell/container NULL；容器顶层且不在格位）。 */
  private async inboxCounts(scope: SpaceScope): Promise<{ inboxItems: number; inboxContainers: number }> {
    const result = await this.poolQuery().query<{ items: string; containers: string }>(
      `SELECT
         (SELECT count(*)::text FROM items WHERE family_id = $1 AND cell_id IS NULL AND container_id IS NULL AND deleted_at IS NULL) AS items,
         (SELECT count(*)::text FROM containers WHERE family_id = $1 AND cell_id IS NULL AND parent_container_id IS NULL AND deleted_at IS NULL) AS containers`,
      [scope.familyId],
    );
    const row = result.rows[0];
    return { inboxItems: Number(row?.items ?? '0'), inboxContainers: Number(row?.containers ?? '0') };
  }

  /**
   * 柜体场景（`detail=full` 或 `summary`），返回 ETag 供条件请求。
   *
   * @param scope 家庭作用域。
   * @param cabinetId 柜体 id。
   * @param detail 详细度。
   * @returns 响应体与 ETag。
   */
  async getScene(scope: SpaceScope, cabinetId: string, detail: 'full' | 'summary'): Promise<{ etag: string; body: Record<string, unknown> }> {
    const cabinet = await getCabinet(this.poolQuery() as never, scope.familyId, cabinetId);
    if (cabinet === null) throw spaceNotFound('柜体不存在');
    const room = await getRoom(this.poolQuery() as never, scope.familyId, cabinet.room_id);
    const cells = await listActiveCells(this.poolQuery() as never, cabinetId);
    const usage = await cellUsage(this.poolQuery() as never, cabinetId);
    const usageByKey = new Map(usage.map((row) => [row.cell_key, row]));
    const containers = await listContainers(this.poolQuery() as never, scope.familyId, { cabinetId });
    const inbox = await this.inboxCounts(scope);
    const cellDtos = cells.map((cell) => {
      const used = usageByKey.get(cell.cell_key);
      return cellDto(cell, {
        itemCount: used?.item_count ?? 0,
        containerCount: used?.container_count ?? 0,
        usedPoints: used?.used_points ?? 0,
      });
    });
    const containerDtos = containers.map((row) =>
      containerDto(row, { usedPoints: row.item_count, capacityPoints: Number(row.capacity_points ?? 0) }),
    );
    const counts = {
      items: (await this.poolQuery().query<{ count: string }>(
        'SELECT count(*)::text AS count FROM items WHERE cabinet_id = $1 AND deleted_at IS NULL',
        [cabinetId],
      )).rows[0]?.count ?? '0',
      containers: containers.length,
      cells: cells.length,
      inboxItems: inbox.inboxItems,
      inboxContainers: inbox.inboxContainers,
    };
    const generatedAt = this.clock().toISOString();
    const countsDto = {
      items: Number(counts.items),
      containers: counts.containers,
      cells: counts.cells,
      inboxItems: counts.inboxItems,
      inboxContainers: counts.inboxContainers,
    };
    if (detail === 'summary') {
      const body: Record<string, unknown> = {
        cabinet: {
          id: cabinet.id,
          name: cabinet.name,
          template: cabinet.template,
          structureRevision: cabinet.structure_revision,
          version: cabinet.version,
          room: { id: room?.id ?? cabinet.room_id, name: room?.name ?? '' },
        },
        cells: cellDtos.map((cell) => ({
          key: cell['key'],
          kind: cell['kind'],
          capacity: cell['capacity'],
          itemCount: cell['itemCount'],
          containerCount: cell['containerCount'],
        })),
        counts: countsDto,
        generatedAt,
      };
      // ETag 在正文构造完成后按内容派生：房间名/容器/物品等聚合内容任何变化都会换 ETag。
      return { etag: sceneContentEtag(body), body };
    }
    const items = await this.sceneItems(cabinetId, scope.familyId);
    const body: Record<string, unknown> = {
      cabinet: {
        id: cabinet.id,
        name: cabinet.name,
        template: cabinet.template,
        dimsCm: (cabinet.structure as { dimsCm?: { w: number; h: number; d: number } }).dimsCm ?? { w: 0, h: 0, d: 0 },
        structure: cabinet.structure,
        structureRevision: cabinet.structure_revision,
        generatorVersion: cabinet.generator_version,
        version: cabinet.version,
        room: { id: room?.id ?? cabinet.room_id, name: room?.name ?? '' },
      },
      cells: cellDtos,
      containers: containerDtos,
      items,
      counts: countsDto,
      generatedAt,
    };
    return { etag: sceneContentEtag(body), body };
  }

  /** 柜内物品（渲染最小集；照片/模型占位）。 */
  private async sceneItems(cabinetId: string, familyId: string): Promise<Array<Record<string, unknown>>> {
    const result = await this.poolQuery().query<{
      id: string;
      name: string;
      quantity: string;
      unit: string;
      status: string;
      cell_key: string | null;
      container_id: string | null;
      model_id: string | null;
      model_revision: number | null;
      model_revision_digest: string | null;
    }>(
      `SELECT i.id, i.name, i.quantity::text, i.unit, i.status, c.cell_key, i.container_id, i.model_id, i.model_revision, i.model_revision_digest
         FROM items i LEFT JOIN cells c ON c.id = i.cell_id
        WHERE i.cabinet_id = $1 AND i.family_id = $2 AND i.deleted_at IS NULL
        ORDER BY i.sort_order ASC, i.created_at ASC`,
      [cabinetId, familyId],
    );
    return Promise.all(
      result.rows.map(async (row) => {
        // 已绑定模型走 Clay 四层回退链；未绑定保持旧的 null 绑定 + 占位解析状态。
        const resolution =
          row.model_id === null
            ? null
            : ((await resolveItemModel(this.poolQuery() as never, {
                familyId,
                modelId: row.model_id,
                modelRevision: row.model_revision,
                modelRevisionDigest: row.model_revision_digest,
              })) ?? null);
        return {
          id: row.id,
          name: row.name,
          quantity: Number(row.quantity),
          unit: row.unit,
          cellKey: row.cell_key,
          containerId: row.container_id,
          status: row.status,
          photos: [],
          model:
            resolution === null
              ? {
                  modelId: null,
                  revisionDigest: null,
                  manifestUrl: null,
                  thumbUrl: null,
                  resolvedStatus: null,
                }
              : {
                  modelId: resolution.modelId,
                  revisionDigest: resolution.revisionDigest,
                  manifestUrl: resolution.manifestUrl,
                  thumbUrl: resolution.thumbUrl,
                  resolvedStatus: resolution.status,
                },
        };
      }),
    );
  }

  /** 位置树（房间 → 柜体 → 格位 → 容器摘要 + 待归位计数）。 */
  async getLocationTree(scope: SpaceScope, withContainers: boolean): Promise<Record<string, unknown>> {
    const rooms = await listRooms(this.poolQuery() as never, scope.familyId);
    const cabinets = await listCabinets(this.poolQuery() as never, scope.familyId, {});
    const inbox = await this.inboxCounts(scope);
    const treeRooms: Array<Record<string, unknown>> = [];
    for (const room of rooms) {
      const roomCabinets: Array<Record<string, unknown>> = [];
      for (const cabinet of cabinets.filter((row) => row.room_id === room.id)) {
        const cells = await listActiveCells(this.poolQuery() as never, cabinet.id);
        // 结构规模用于可读格位标签（分区/行/格文案，禁止输出 raw cell_key）。
        const structure = parseStructure(cabinet.structure);
        const containers = withContainers
          ? await listContainers(this.poolQuery() as never, scope.familyId, { cabinetId: cabinet.id })
          : [];
        const cellDtos = cells.map((cell) => {
          const cellContainers = containers
            .filter(
              (row) =>
                row.parent_container_id === null && row.cell_id !== null && row.cell_key === cell.cell_key,
            )
            .map((row) => ({
              id: row.id,
              name: row.name,
              depth: row.depth,
              itemCount: row.item_count,
              children: containers
                .filter((child) => child.parent_container_id === row.id)
                .map((child) => ({
                  id: child.id,
                  name: child.name,
                  depth: child.depth,
                  itemCount: child.item_count,
                })),
            }));
          return {
            ...cellDto(cell, { itemCount: 0, containerCount: cellContainers.length, usedPoints: 0 }),
            label: `${cabinet.name} · ${cellLabel(
              {
                sectionIndex: cell.section_index,
                rowIndex: cell.row_index,
                slotIndex: cell.slot_index,
                kind: cell.kind,
              },
              cellLabelScale(structure, {
                sectionIndex: cell.section_index,
                rowIndex: cell.row_index,
              }),
            )}`,
            containers: cellContainers,
          };
        });
        roomCabinets.push({
          id: cabinet.id,
          name: cabinet.name,
          template: cabinet.template,
          structureRevision: cabinet.structure_revision,
          cells: cellDtos,
        });
      }
      treeRooms.push({ id: room.id, name: room.name, sortOrder: room.sort_order, cabinets: roomCabinets });
    }
    return {
      rooms: treeRooms,
      inbox: { itemCount: inbox.inboxItems, containerCount: inbox.inboxContainers },
    };
  }

  /** 柜内物品按格位分组（空格位也返回，容量只展示）。 */
  async getCabinetItems(scope: SpaceScope, cabinetId: string): Promise<Record<string, unknown>> {
    const cabinet = await this.spaces.requireCabinet(scope, cabinetId);
    const structure = parseStructure(cabinet.structure);
    const cells = await listActiveCells(this.poolQuery() as never, cabinetId);
    const items = await this.sceneItems(cabinetId, scope.familyId);
    const groups = cells.map((cell) => ({
      cellKey: cell.cell_key,
      // 展示标签必须可读；cellKey 仅作为数据键返回（契约字段保留）。
      cellLabel: cellLabel(
        {
          sectionIndex: cell.section_index,
          rowIndex: cell.row_index,
          slotIndex: cell.slot_index,
          kind: cell.kind,
        },
        cellLabelScale(structure, {
          sectionIndex: cell.section_index,
          rowIndex: cell.row_index,
        }),
      ),
      kind: cell.kind,
      capacity: {
        usedPoints: 0,
        capacityPoints: Number(cell.capacity_points),
        over: 0,
        displayOnly: true,
      },
      items: items.filter((item) => item['cellKey'] === cell.cell_key),
    }));
    return { groups };
  }
}
