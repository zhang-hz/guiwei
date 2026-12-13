/**
 * 格位确定性生成与 `cellKey` 编解码。
 *
 * 职责：由柜体结构（稳定分区 id / 行 id / 格序号）确定性地生成格位集合与坐标；
 * 同一结构在服务端物化、客户端预览与 3D 渲染中必须得到逐字节相同的结果。
 *
 * 权威文档：`docs/architecture/backend/placement-and-capacity.md` §4.3（稳定 cell_key 与确定性生成）、
 * `docs/architecture/implementation/data-and-api.md` §4.2（`cells` 表与坐标）；
 * 不变量：INV-CELL-1（cell_key 全局唯一）、INV-CELL-2（物化格位与生成器一致）。
 *
 * 约束：
 * - 纯函数：不读时钟、不随机、不访问 IO；相同输入产生相同输出；
 * - 坐标约定：x 向右、y 自上而下，均为 0–1 归一化（相对柜体宽/高）；
 * - `cellKey` 形如 `cab-{cabinetShortId}-s{sectionId}:r{rowId}:c{slotIndex}`，
 *   section/row id 的稳定性决定格位语义稳定性，插入/删除/重排行不改变既有 key；
 * - 输入结构必须已通过 `validateStructure`；本模块不重复做结构合法性校验。
 */
import type { CellKind } from '../enums.js';
import type { CabinetStructure, CabinetStructureRow } from '../schemas/cabinet-structure.js';

/** 柜体短 id 长度：柜体 UUID 前 8 位小写十六进制（去掉分隔符）。 */
export const CABINET_SHORT_ID_LENGTH = 8;

/** 格位默认件位容量（展示用，单位：件位）；行 `capacity` 覆盖时优先取行值。 */
export const DEFAULT_CELL_CAPACITY_POINTS: Readonly<Record<CellKind, number>> = {
  /** 层板默认 6 件位。 */
  shelf: 6,
  /** 抽屉默认 8 件位。 */
  drawer: 8,
  /** 挂衣区默认 4 件位。 */
  hanging: 4,
};

/** 由结构确定性生成的一个格位；坐标与容量均为展示/物化用途，不含物品或容器计数。 */
export interface CabinetCell {
  /** 全局唯一格位 key；含柜体短 id，软删不占位。 */
  readonly key: string;
  /** 分区序号（结构数组下标，从 0 开始）。 */
  readonly sectionIndex: number;
  /** 分区内行序号（从 0 开始）。 */
  readonly rowIndex: number;
  /** 行内格位序号（从 0 开始）。 */
  readonly slotIndex: number;
  /** 格位类型。 */
  readonly kind: CellKind;
  /** 归一化 x（0–1，格位左上角距柜体左边缘）。 */
  readonly x: number;
  /** 归一化 y（0–1，格位左上角距柜体顶部）。 */
  readonly y: number;
  /** 归一化宽（0–1）。 */
  readonly w: number;
  /** 归一化高（0–1）。 */
  readonly h: number;
  /** 展示件位容量（行覆盖值或类型默认值）。 */
  readonly capacityPoints: number;
  /** 生成该格位时的结构修订号；与 `cabinets.structure_revision` 对应。 */
  readonly structureRevision: number;
}

/** 解析后的 cellKey 组成部分；不含柜体完整 UUID，服务端按短 id 前缀解析柜体。 */
export interface ParsedCellKey {
  /** 柜体短 id（8 位小写十六进制）。 */
  readonly cabinetShortId: string;
  /** 分区稳定 id。 */
  readonly sectionId: string;
  /** 行稳定 id。 */
  readonly rowId: string;
  /** 行内格位序号（非负整数）。 */
  readonly slotIndex: number;
}

/** cellKey 结构：`cab-` + 8 位短 id + `-s` 分区 + `:r` 行 + `:c` 格序号。 */
const CELL_KEY_PATTERN =
  /^cab-([0-9a-f]{8})-s([A-Za-z0-9_-]{1,16}):r([A-Za-z0-9_-]{1,16}):c(0|[1-9][0-9]*)$/;

/**
 * 取柜体短 id：柜体 UUID 前 8 位小写十六进制，去掉连字符。
 *
 * @param cabinetId 柜体 UUID（服务端生成的 UUIDv7）；调用前应确保是合法 UUID。
 * @returns 8 位小写十六进制短 id。
 */
export function cabinetShortId(cabinetId: string): string {
  return cabinetId.replaceAll('-', '').slice(0, CABINET_SHORT_ID_LENGTH).toLowerCase();
}

/**
 * 生成格位 key。
 *
 * @param cabinetId 柜体 UUID。
 * @param sectionId 分区稳定 id（`^[a-z0-9_-]{1,16}$`）。
 * @param rowId 行稳定 id（`^[a-z0-9_-]{1,16}$`）。
 * @param slotIndex 行内格位序号（非负整数）。
 * @returns 全局唯一 cellKey。
 */
export function buildCellKey(
  cabinetId: string,
  sectionId: string,
  rowId: string,
  slotIndex: number,
): string {
  return `cab-${cabinetShortId(cabinetId)}-s${sectionId}:r${rowId}:c${slotIndex}`;
}

/**
 * 解析 cellKey。
 *
 * @param cellKey 形如 `cab-0193a1f2-s0:r2:c1` 的格位 key。
 * @returns 解析结果；前缀缺失（历史序号 key）、分隔符或段格式非法时返回 `null`。
 * @remarks 读路径不解析历史 key；历史 key 的映射只在迁移事务内由调用方完成。
 */
export function parseCellKey(cellKey: string): ParsedCellKey | null {
  const matched = CELL_KEY_PATTERN.exec(cellKey);
  if (!matched) {
    return null;
  }
  const [, shortId, sectionId, rowId, slot] = matched;
  return {
    cabinetShortId: shortId as string,
    sectionId: sectionId as string,
    rowId: rowId as string,
    slotIndex: Number.parseInt(slot as string, 10),
  };
}

/** 该行每个格位的件位容量：行覆盖值优先，否则取类型默认值。 */
function capacityPointsOfRow(row: CabinetStructureRow): number {
  return row.capacity ?? DEFAULT_CELL_CAPACITY_POINTS[row.kind];
}

/**
 * 由结构确定性生成格位集合。
 *
 * @param cabinetId 柜体 UUID（决定 cellKey 的短 id 前缀）。
 * @param structure 已通过 `validateStructure` 校验的柜体结构。
 * @param structureRevision 该结构对应的修订号（写入每个格位，供物化对照）。
 * @returns 按 `(sectionIndex, rowIndex, slotIndex)` 升序排列的格位数组，保证跨端顺序一致。
 * @remarks 坐标算法：`x = 前分区宽度和 + (分区宽 / 格数) × 格序号`；
 * `y = 同分区上方行高度和`；`w = 分区宽 / 格数`；`h = 行高度比例`。
 * 列数变化会改变格序号（缩列时被移除 key 上的物品进入待归位）。
 */
export function generateCells(
  cabinetId: string,
  structure: CabinetStructure,
  structureRevision: number,
): CabinetCell[] {
  const shortId = `cab-${cabinetShortId(cabinetId)}`;
  const cells: CabinetCell[] = [];
  let xOffset = 0;

  structure.sections.forEach((section, sectionIndex) => {
    let yOffset = 0;

    section.rows.forEach((row, rowIndex) => {
      const rowSlotWidth = section.widthRatio / row.slots;
      for (let slotIndex = 0; slotIndex < row.slots; slotIndex += 1) {
        cells.push({
          key: `${shortId}-s${section.id}:r${row.id}:c${slotIndex}`,
          sectionIndex,
          rowIndex,
          slotIndex,
          kind: row.kind,
          x: xOffset + rowSlotWidth * slotIndex,
          y: yOffset,
          w: rowSlotWidth,
          h: row.heightRatio,
          capacityPoints: capacityPointsOfRow(row),
          structureRevision,
        });
      }
      yOffset += row.heightRatio;
    });

    xOffset += section.widthRatio;
  });

  return cells;
}
