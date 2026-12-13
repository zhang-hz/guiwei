import type { UnitOfWork } from '../../db/uow.js';
import type { ItemLocationReader, ItemLocationSnapshot } from '../items/projection.js';

import { cellLabel } from './domain.js';

/**
 * 物品位置读取端口的 spaces 实现（BIM-4 边界：items/search 不直读空间表）。
 *
 * 职责：按家庭作用域把物品的 `{cabinetId, cellId, containerId}` 解析为房间/柜体/格位/容器名称与
 * 中文位置路径；容器内物品的格位由容器派生（`container.cell_id` 或 depth=1 父容器的 cell）。
 * 该工厂供 API 与 Worker 组合根注入 `ItemService.location` 或 `createItemProjectionReader`。
 *
 * 边界：只读 cabinets/cells/containers/rooms；不修改位置、不校验容量；路径文本仅用于展示与检索索引。
 *
 * 权威文档：`docs/architecture/backend/placement-and-capacity.md` §7–§8；
 * `docs/architecture/decisions.md` ADR-161（检索数据通路）。
 */

/** 位置读取器选项。 */
export interface ItemLocationReaderOptions {
  /** 事务边界（只使用连接池只读查询）。 */
  readonly uow: UnitOfWork;
}

/** 柜体 + 房间展示行。 */
interface CabinetLocationRow {
  id: string;
  name: string;
  room_id: string | null;
  room_name: string | null;
}

/** 格位展示行。 */
interface CellLocationRow {
  cell_key: string;
  section_index: number;
  row_index: number;
  slot_index: number;
  kind: 'shelf' | 'drawer' | 'hanging';
}

/** 容器展示行。 */
interface ContainerLocationRow {
  id: string;
  name: string;
  cabinet_id: string;
  cell_id: string | null;
  parent_container_id: string | null;
}

/** 组合后的位置路径片段。 */
function joinPath(parts: Array<string | null>): string {
  const filtered = parts.filter((part): part is string => part !== null && part.length > 0);
  return filtered.length === 0 ? '待归位' : filtered.join(' · ');
}

/**
 * 创建 spaces 位置读取器。
 *
 * @param options 事务边界（只读连接池）。
 * @returns `ItemLocationReader` 实现；无位置（inbox）时 pathText 为「待归位」。
 */
export function createItemLocationReader(options: ItemLocationReaderOptions): ItemLocationReader {
  const db = options.uow.pool as unknown as {
    query: <R>(text: string, values?: readonly unknown[]) => Promise<{ rows: R[] }>;
  };

  /** 读取柜体与房间名称（家庭过滤）。 */
  async function readCabinet(familyId: string, cabinetId: string | null): Promise<CabinetLocationRow | null> {
    if (cabinetId === null) return null;
    const result = await db.query<CabinetLocationRow>(
      `SELECT c.id, c.name, c.room_id, r.name AS room_name
         FROM cabinets c LEFT JOIN rooms r ON r.id = c.room_id
        WHERE c.id = $1 AND c.family_id = $2`,
      [cabinetId, familyId],
    );
    return result.rows[0] ?? null;
  }

  /** 读取格位行（家庭过滤）。 */
  async function readCell(familyId: string, cellId: string | null): Promise<CellLocationRow | null> {
    if (cellId === null) return null;
    const result = await db.query<CellLocationRow>(
      `SELECT cell_key, section_index, row_index, slot_index, kind
         FROM cells WHERE id = $1 AND family_id = $2`,
      [cellId, familyId],
    );
    return result.rows[0] ?? null;
  }

  /** 读取容器行（家庭过滤）。 */
  async function readContainer(familyId: string, containerId: string | null): Promise<ContainerLocationRow | null> {
    if (containerId === null) return null;
    const result = await db.query<ContainerLocationRow>(
      `SELECT id, name, cabinet_id, cell_id, parent_container_id
         FROM containers WHERE id = $1 AND family_id = $2`,
      [containerId, familyId],
    );
    return result.rows[0] ?? null;
  }

  /** 解析容器所在格位 id（容器自身或 depth=1 父容器）。 */
  async function resolveContainerCellId(familyId: string, container: ContainerLocationRow): Promise<string | null> {
    if (container.cell_id !== null) return container.cell_id;
    const parent = await readContainer(familyId, container.parent_container_id);
    return parent?.cell_id ?? null;
  }

  return {
    async describeLocation(familyId, target): Promise<ItemLocationSnapshot> {
      const container = await readContainer(familyId, target.containerId);
      const cabinetId = target.cabinetId ?? container?.cabinet_id ?? null;
      const cabinet = await readCabinet(familyId, cabinetId);
      const cellId = target.cellId ?? (container === null ? null : await resolveContainerCellId(familyId, container));
      const cell = await readCell(familyId, cellId);
      const parentContainer =
        container === null ? null : await readContainer(familyId, container.parent_container_id);

      const cellText = cell === null ? null : cellLabel({
        sectionIndex: cell.section_index,
        rowIndex: cell.row_index,
        slotIndex: cell.slot_index,
        kind: cell.kind,
      });
      const containerText =
        container === null
          ? null
          : parentContainer === null
            ? container.name
            : `${parentContainer.name} · ${container.name}`;

      return {
        roomId: cabinet?.room_id ?? null,
        roomName: cabinet?.room_name ?? null,
        cabinetId: cabinet?.id ?? (cabinetId === null ? null : cabinetId),
        cabinetName: cabinet?.name ?? null,
        cellKey: cell?.cell_key ?? null,
        containerId: container?.id ?? null,
        pathText: joinPath([cabinet?.room_name ?? null, cabinet?.name ?? null, cellText, containerText]),
      };
    },
  };
}
