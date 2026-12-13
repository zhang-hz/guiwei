/* =========================================================================
   数据模型（原型用，契约与 docs/architecture/data-model-and-api.md 对齐）
   ========================================================================= */

import {
  capacityOf as sharedCapacityOf,
  formatCellLabel as sharedFormatCellLabel,
  formatLocationPath as sharedFormatLocationPath,
  generateCells as sharedGenerateCells,
  itemUnits as sharedItemUnits,
  layoutContainerStack as sharedLayoutContainerStack,
  resolveStackPlacement as sharedResolveStackPlacement,
} from "@guiwei/shared/pure";
import type { StackPlacement as SharedStackPlacement } from "@guiwei/shared/pure";

/**
 * 空间、容量、格位、叠放与路径规则的唯一来源：`@guiwei/shared/pure`。
 *
 * 本模块只保留原型数据模型与薄适配：
 * - 容量默认值/物品与容器占位/格位容量全部直接转发共享纯函数，不在这里重算；
 * - 叠放坐标、布局、预设与格位坐标同样来自共享纯函数；
 * - `generateCells`/`layoutContainerStack`/`locationPath` 保留旧导出名，是为了让仍以
 *   `data/mock` 相对 key 存储的原型/离线路径继续工作，内部只做形状与历史 key 适配。
 */

export type Mood = "porcelain" | "studio" | "dusk";
export type GlassLevel = "full" | "reduced" | "opaque";
/** 对比度档：标准（AA）与增强（更深的文字与动作色，只影响本设备显示）。 */
export type ContrastLevel = "standard" | "enhanced";

export type RowKind = "shelf" | "drawer" | "hanging";

export interface StructureRow {
  id: string;
  heightRatio: number;
  kind: RowKind;
  slots: number;
}

export interface StructureSection {
  id: string;
  widthRatio: number;
  rows: StructureRow[];
}

export interface CabinetStructure {
  version: number;
  sections: StructureSection[];
  doors: "hinged" | "sliding" | "none";
  doorCount: number;
  material: "cream" | "oak" | "walnut" | "ash";
}

export interface Room {
  id: string;
  name: string;
  glyph: "shoe" | "kitchen" | "bedroom" | "study";
  tint: string;
  tintSoft: string;
  caption: string;
}

export interface Cabinet {
  id: string;
  roomId: string;
  name: string;
  template: string;
  dimsCm: [number, number, number];
  structure: CabinetStructure;
}

/** 柜体中的一个格位（由 structure 确定性生成，坐标 0..1，原点左上） */
export interface Cell {
  key: string;
  cabinetId: string;
  sectionIndex: number;
  rowIndex: number;
  slotIndex: number;
  kind: RowKind;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** 叠放坐标与共享纯函数同一类型（含旧数据 `preset` 标记）。 */
export type StackPlacement = SharedStackPlacement;

export interface ContainerCompartmentRow {
  id: string;
  heightRatio: number;
}

export interface ContainerCompartmentColumn {
  id: string;
  widthRatio: number;
  rows: ContainerCompartmentRow[];
}

/** 收纳盒内部隔板：每列有独立层高，因此可以不对称。 */
export interface ContainerCompartments {
  columns: ContainerCompartmentColumn[];
}

export interface Container {
  id: string;
  cabinetId: string;
  cellKey: string;
  kind: "box" | "basket" | "divider" | "stack";
  name: string;
  color: string;
  /** 放在另一个收纳盒内部（嵌套），与叠放不同 */
  parentContainerId?: string;
  /** 叠放布局；缺省时按单层并排处理 */
  placement?: StackPlacement;
  /** 兼容旧数据：等价于 placement.layer，写入新数据时由迁移函数转换 */
  stackIndex?: number;
  /** 盒内容量（单位：件位）；不填按类型默认 */
  capacity?: number;
  /** 内部隔板布局；缺省按单格处理 */
  compartments?: ContainerCompartments;
}

/* ---------------- 库存与商品参数 ---------------- */

export type ItemStatus = "stored" | "lent" | "lost" | "pending";

/** 商品规格参数，例如“层数 / 3 层”“单包抽数 / 100 抽” */
export interface ItemSpec {
  label: string;
  value: string;
}

/** 包装层级：外包装 → 内包装 → 最小计量单位 */
export interface ItemPackaging {
  outer: string;
  inner: string;
  perOuter: number;
  unit: string;
  description?: string;
}

/** 库存：以最小计量单位计数，remaining 与 quantity 同步维护 */
export interface ItemInventory {
  total: number;
  remaining: number;
  unit: string;
  lowThreshold?: number;
}

export type StockAction = "in" | "out" | "adjust";

export interface StockLog {
  id: string;
  at: string;
  action: StockAction;
  amount: number;
  note?: string;
  by?: string;
}

export interface Item {
  id: string;
  name: string;
  category: string;
  color: string;
  size: [number, number, number];
  cabinetId: string;
  roomId: string;
  cellKey: string;
  containerId?: string;
  quantity: number;
  tags: string[];
  note?: string;
  addedAt: string;
  lastUsed: string;
  favorite?: boolean;
  status: ItemStatus;
  modelScale: number;
  /**
   * 绑定的模型（未绑定为 null/缺省）。
   *
   * 绑定身份是精确 revision 内容摘要；`manifestUrl` 指向该 revision 的不可变 manifest，
   * 客户端据此读取 IR/测量，不随模型新发布 revision 漂移。不可用时由服务端标记
   * `resolvedStatus='unavailable'`，客户端显示明确原因，不回退其他 revision 或占位模型。
   */
  model?: {
    modelId: string;
    /** 绑定 revision 内容摘要（`sha256:`；旧绑定无法解析时缺省）。 */
    revisionDigest?: string | null;
    /** 精确 revision manifest 地址（不可用/未绑定时缺省）。 */
    manifestUrl?: string | null;
    /** 服务端解析状态（exact / unavailable）。 */
    resolvedStatus?: string;
  } | null;
  rotationY: number;
  /** 品牌（扫码录入时由商品库带出） */
  brand?: string;
  /** EAN-13 / UPC 条码 */
  barcode?: string;
  /** 规格参数（可扩展） */
  specs?: ItemSpec[];
  /** 包装层级 */
  packaging?: ItemPackaging;
  /** 消耗型库存；无库存语义的物品为空 */
  inventory?: ItemInventory;
  /** 出入库流水 */
  logs?: StockLog[];
}

/* ---------------- 叠放布局（共享纯函数的兼容视图） ---------------- */

export interface ContainerSlot {
  containerId: string;
  /** 原始层号（旧视图字段；`layerIndex` 才是连续层序） */
  layer: number;
  /** 原始列序（旧视图字段；`xRatio` 由共享函数按同层占位重新归一） */
  column: number;
  units: number;
  /** 在格位宽度中的中心位置（0..1） */
  xRatio: number;
  /** 在格位宽度中的占比（0..1） */
  widthRatio: number;
  /** 连续层序（0 起） */
  layerIndex: number;
  layerCount: number;
}

export interface ContainerStackLayout {
  slots: ContainerSlot[];
  layerCount: number;
}

/**
 * 把同格位的顶层收纳盒排成 2.5D 叠放。
 *
 * 布局算法（分层、层内排序、宽度归一）来自共享 `layoutContainerStack`；
 * 本函数只把共享槽位映射回 3D 场景既有字段（`layerIndex`/`layerCount`/原始层列）。
 */
export function layoutContainerStack(containers: Container[]): ContainerStackLayout {
  const topLevel = containers.filter((container) => !container.parentContainerId);
  const layout = sharedLayoutContainerStack(topLevel);
  const placements = new Map(
    topLevel.map((container) => [container.id, sharedResolveStackPlacement(container)]),
  );
  return {
    slots: layout.slots.map((slot) => {
      const placement = placements.get(slot.containerId);
      return {
        containerId: slot.containerId,
        layer: placement?.layer ?? slot.layer,
        column: placement?.column ?? slot.column,
        units: slot.units,
        xRatio: slot.xRatio,
        widthRatio: slot.widthRatio,
        layerIndex: slot.layer,
        layerCount: layout.layerCount,
      };
    }),
    layerCount: layout.layerCount,
  };
}

/* ---------------- 库存辅助 ---------------- */

export function stockRemaining(item: Item): number | undefined {
  return item.inventory?.remaining;
}

export function stockRatio(item: Item): number | undefined {
  if (!item.inventory || item.inventory.total <= 0) return undefined;
  return Math.max(0, Math.min(1, item.inventory.remaining / item.inventory.total));
}

export function isLowStock(item: Item): boolean {
  if (!item.inventory) return false;
  const threshold = item.inventory.lowThreshold ?? Math.max(1, item.inventory.total * 0.25);
  return item.inventory.remaining <= threshold;
}

export function stockLabel(item: Item): string | undefined {
  if (!item.inventory) return undefined;
  return `剩 ${item.inventory.remaining} / ${item.inventory.total} ${item.inventory.unit}`;
}

export function packagingLabel(item: Item): string | undefined {
  if (!item.packaging) return undefined;
  return `${item.packaging.outer} · ${item.packaging.inner} × ${item.packaging.perOuter}`;
}

export interface Member {
  id: string;
  name: string;
  role: "owner" | "admin" | "editor" | "viewer" | "child";
  roleLabel: string;
  color: string;
  initial: string;
}

/* ---------------- 格位生成（共享算法的兼容视图） ---------------- */

/**
 * 原型数据的历史相对格位 key。
 *
 * 共享 `generateCells` 产出带柜体短 id 与稳定分区/行 id 的 key
 * （`cab-{柜体短 id}-s{sectionId}:r{rowId}:c{slotIndex}`）；`data/mock` 与离线路径仍以
 * 「分区/行下标」的相对 key（`s0:r0:c0`）存储物品位置。兼容层按共享格位的下标重建旧 key，
 * 坐标、顺序与类型仍完全来自共享结果。
 */
function legacyCellKey(cell: {
  sectionIndex: number;
  rowIndex: number;
  slotIndex: number;
}): string {
  return `s${cell.sectionIndex}:r${cell.rowIndex}:c${cell.slotIndex}`;
}

/**
 * 由结构确定性生成格位（坐标/顺序/类型全部来自共享 `generateCells`）。
 *
 * @remarks 原型 `CabinetStructure` 与共享 schema 只在柜门、材质等渲染字段上不同；
 * 共享生成器只读取 `sections`（分区/行/格数），因此这里做一次显式类型桥接，
 * 不复制结构转换或坐标算法。返回值保留旧视图字段，供 `data/mock` 与离线 3D 使用；
 * 容量展示不经过本视图（见 `@guiwei/shared/pure` 的 `capacityOf`）。
 */
export function generateCells(cabinetId: string, structure: CabinetStructure): Cell[] {
  const sharedCells = sharedGenerateCells(
    cabinetId,
    structure as unknown as Parameters<typeof sharedGenerateCells>[1],
    0,
  );
  return sharedCells.map((cell) => ({
    key: legacyCellKey(cell),
    cabinetId,
    sectionIndex: cell.sectionIndex,
    rowIndex: cell.rowIndex,
    slotIndex: cell.slotIndex,
    kind: cell.kind,
    x: cell.x,
    y: cell.y,
    w: cell.w,
    h: cell.h,
  }));
}

/* ---------------- 选择器 ---------------- */

export function roomOfCabinet(cabinet: Cabinet, rooms: Room[]): Room | undefined {
  return rooms.find((r) => r.id === cabinet.roomId);
}

export function cabinetSizeLabel(cabinet: Cabinet): string {
  const [w, h, d] = cabinet.dimsCm;
  return `${w} × ${h} × ${d} cm`;
}

/* ---------------- 容量与位置校验（组合共享规则） ---------------- */

export interface CapacityCheck {
  ok: boolean;
  used: number;
  capacity: number;
  reason?: string;
}

/**
 * 校验一条物品是否还能放进目标格位/收纳盒（既有保存前提示，不是容量裁决）。
 *
 * 已用件位、物品占位、格位/容器容量与是否超出全部由共享 `capacityOf` 计算；本函数只负责
 * 从原型数据中挑出目标的直接物品与直接子容器，并把展示投影翻译成旧的提示结构。
 * 容量规则本身（ADR-131「只展示不限制」）不在 Web 重写。
 */
export function checkItemFits(
  item: Pick<Item, "quantity" | "cellKey" | "containerId">,
  options: { cabinetId: string; items: Item[]; containers: Container[]; cellKind?: RowKind },
): CapacityCheck {
  const { items, containers } = options;
  const units = sharedItemUnits(item);
  if (item.containerId) {
    const container = containers.find((entry) => entry.id === item.containerId);
    if (!container) return { ok: true, used: 0, capacity: 0 };
    const projected = sharedCapacityOf({
      target: {
        kind: "container",
        containerKind: container.kind,
        capacityOverride: container.capacity ?? null,
      },
      directItems: [...items.filter((entry) => entry.containerId === container.id), item],
      childContainers: containers.filter((entry) => entry.parentContainerId === container.id),
    });
    const ok = projected.over === 0;
    const used = projected.usedPoints - units;
    return {
      ok,
      used,
      capacity: projected.capacityPoints,
      reason: ok
        ? undefined
        : `「${container.name}」已满（${used}/${projected.capacityPoints}）`,
    };
  }
  const cellKind = options.cellKind ?? "shelf";
  const projected = sharedCapacityOf({
    target: { kind: "cell", cellKind },
    directItems: [
      ...items.filter(
        (entry) =>
          entry.cellKey === item.cellKey &&
          !entry.containerId &&
          entry.cabinetId === options.cabinetId,
      ),
      item,
    ],
    childContainers: containers.filter(
      (entry) =>
        entry.cellKey === item.cellKey &&
        !entry.parentContainerId &&
        entry.cabinetId === options.cabinetId,
    ),
  });
  const ok = projected.over === 0;
  const used = projected.usedPoints - units;
  return {
    ok,
    used,
    capacity: projected.capacityPoints,
    reason: ok ? undefined : `这个格位已满（${used}/${projected.capacityPoints}）`,
  };
}

/**
 * 位置完整路径（房间 · 柜子 · 格位 · 收纳盒链）。
 *
 * 格位标签与路径拼接由共享 `formatCellLabel`/`formatLocationPath` 生成；本函数只做
 * 原型数据解析与容器链名称收集，不维护第二套中文位置规则。
 */
export function locationPath(
  item: Item,
  cabinets: Cabinet[],
  rooms: Room[],
  containers: Container[] = [],
): { room?: Room; cabinet?: Cabinet; cell?: Cell; container?: Container; text: string } {
  const cabinet = cabinets.find((c) => c.id === item.cabinetId);
  const room = cabinet ? rooms.find((r) => r.id === cabinet.roomId) : undefined;
  const cell = cabinet
    ? generateCells(cabinet.id, cabinet.structure).find((c) => c.key === item.cellKey)
    : undefined;
  const container = item.containerId
    ? containers.find((c) => c.id === item.containerId)
    : undefined;

  const chain: string[] = [];
  let cursor = container;
  let guard = 0;
  while (cursor && guard < 4) {
    chain.unshift(cursor.name);
    cursor = cursor.parentContainerId
      ? containers.find((c) => c.id === cursor?.parentContainerId)
      : undefined;
    guard += 1;
  }

  const section = cell && cabinet ? cabinet.structure.sections[cell.sectionIndex] : undefined;
  const row = section && cell ? section.rows[cell.rowIndex] : undefined;
  const cellLabel = cell
    ? sharedFormatCellLabel({
        kind: cell.kind,
        sectionIndex: cell.sectionIndex,
        sectionCount: cabinet?.structure.sections.length ?? 1,
        rowIndex: cell.rowIndex,
        slotIndex: cell.slotIndex,
        slotCount: row?.slots ?? 1,
      })
    : null;

  return {
    room,
    cabinet,
    cell,
    container,
    text: sharedFormatLocationPath({
      roomName: room?.name,
      cabinetName: cabinet?.name,
      cellLabel,
      containerNames: chain,
    }),
  };
}

/* ---------------- 共享纯函数导出面（单一来源） ---------------- */

export {
  CONTAINER_CAPACITY_DEFAULTS,
  CONTAINER_OCCUPANCY_UNITS,
  DEFAULT_CELL_CAPACITY_POINTS,
  ITEM_QUANTITY_PER_UNIT,
  ITEM_UNIT_CAP,
  STACK_LAYOUT_LIMITS,
  buildStackPreset,
  capacityOf,
  cellCapacity,
  containerCapacity,
  containerUnits,
  formatCellLabel,
  formatLocationPath,
  itemUnits,
  resolveStackPlacement,
  usedUnitsOf,
  validateStackPlacement,
} from "@guiwei/shared/pure";
export type { StackContainerInput } from "@guiwei/shared/pure";
