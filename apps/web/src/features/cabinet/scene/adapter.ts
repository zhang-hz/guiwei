/**
 * 柜体场景适配：服务端场景 DTO → 3D 与列表消费的视图模型。
 *
 * 权威来源：`SceneResponse`（`GET /cabinets/:id/scene?detail=full`）是格位坐标、容器叠放与
 * 物品位置的唯一来源；`ItemSummaryDTO`（`GET /items?cabinetId=`）只用于补充分类、库存等展示字段。
 *
 * 设计约束：
 * - 纯函数、不读时钟/随机/网络，便于单测与复用；
 * - 格位 key 使用服务端完整 `cellKey`（含柜体短 id），3D 布局不再自行推导；
 * - 容量取服务端 `Capacity`（只展示），容器未配置容量时用共享 `capacityOf`（与服务端同一实现）派生；
 * - 场景没有颜色/形状/分类字段：3D 外观按名称/分类确定性投影（颜色），未绑定物品用统一占位尺寸，
 *   分类与库存以列表摘要为准；物品数据模型不携带形状字段。
 */
import type {
  Capacity,
  CellDTO,
  ContainerDTO,
  ItemSummaryDTO,
  SceneResponse,
  SceneSummaryResponse,
} from "@guiwei/shared";
import {
  capacityOf,
  containerCapacity,
  formatCellLabel,
  parseCellKey,
  resolveStackPlacement,
} from "@guiwei/shared/pure";

import type {
  Cabinet,
  CabinetStructure,
  Cell,
  Container,
  ContainerCompartments,
  Item,
  ItemStatus,
  Room,
  StackPlacement,
} from "../../../data/model";

/** 场景视图中的格位：完整服务端 key、服务端容量与中文标签。 */
export interface SceneCell extends Cell {
  /** 服务端中文标签（与位置树/路径文案同源）。 */
  label: string;
  /** 容量展示值（件位，只展示）。 */
  capacity: Capacity;
  /** 格位内直接物品数。 */
  itemCount: number;
  /** 格位内顶层容器数。 */
  containerCount: number;
  /** 该行格位数（标签派生需要）。 */
  slotCount: number;
  /** 柜体分区总数（标签派生需要）。 */
  sectionCount: number;
}

/** 场景视图中的收纳盒：叠加版本、容量与计数，供只读展示与写操作版本判定。 */
export interface SceneContainer extends Container {
  /** 容器内部物品数（服务端计数）。 */
  itemCount: number;
  /** 直接子容器数（服务端计数）。 */
  childCount: number;
  /** 展示容量（服务端值优先，未配置时按共享规则派生）。 */
  displayCapacity: Capacity;
  /** 所在格位标签；待归位容器为 null。 */
  cellLabel: string | null;
  /** 乐观锁版本（PATCH/移动/删除的 If-Match 依据）。 */
  version: number;
}

/** 场景视图中的物品：3D 外观投影 + 列表摘要补充字段。 */
export interface SceneItem extends Item {
  /** 主图缩略 URL（可空）。 */
  thumbUrl: string | null;
  /** 服务端直接格位 key（容器内物品为 null）。 */
  serverCellKey: string | null;
  /** 由容器链解析出的有效格位 key；待归位为 null。 */
  resolvedCellKey: string | null;
  /** 是否待归位（无格位且容器链无落点）。 */
  inbox: boolean;
  /** 模型解析信息（仅展示；绑定身份为精确 revision 摘要）。 */
  modelInfo: {
    modelId: string | null;
    revisionDigest: string | null;
    thumbUrl: string | null;
    resolvedStatus: string;
  } | null;
}

/** 柜体页完整的场景视图。 */
export interface CabinetSceneModel {
  cabinet: Cabinet;
  room: Room;
  cells: SceneCell[];
  containers: SceneContainer[];
  items: SceneItem[];
  counts: SceneResponse["counts"];
  cellByKey: Map<string, SceneCell>;
  containerById: Map<string, SceneContainer>;
  /** 列表摘要是否已合并（网络失败时为 false，不影响 3D 与位置）。 */
  enriched: boolean;
}

/** 场景摘要视图：列表/概览只需要计数与格位摘要。 */
export interface CabinetSceneSummary {
  cabinet: { id: string; name: string; version: number; roomName: string };
  counts: SceneSummaryResponse["counts"];
  cells: { key: string; kind: SceneCell["kind"]; capacity: Capacity }[];
}

/** 物品外观投影色：固定陶土色板，按名称稳定取色（同一物品跨会话同色）。 */
const ITEM_PROJECTION_COLORS = [
  "#C9B6A0",
  "#B9C3B4",
  "#C08479",
  "#8FA2B8",
  "#C2B49A",
  "#D2A24C",
  "#7D8F72",
  "#9786A8",
] as const;

/** 未绑定模型物品的统一占位尺寸（cm）：确定性的默认盒子，不按名称/分类推导几何。 */
const DEFAULT_SCENE_ITEM_SIZE_CM: [number, number, number] = [20, 12, 16];

/** 稳定字符串哈希（FNV-1a），用于颜色/朝向投影。 */
function stableHash(value: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** 名称/分类 → 稳定投影色。 */
export function projectColor(name: string, category: string): string {
  const index = stableHash(`${name}/${category}`) % ITEM_PROJECTION_COLORS.length;
  return ITEM_PROJECTION_COLORS[index] as string;
}

/** 共享物品状态 → 原型展示状态（回收站/愿望清单不进入柜体场景）。 */
function projectStatus(status: string): ItemStatus {
  if (status === "lent" || status === "lost") return status;
  if (status === "wishlist") return "pending";
  return "stored";
}

/** 服务端结构 → 3D 布局输入（保留稳定 id、行类型与门/材质语义）。 */
export function adaptStructure(
  structure: SceneResponse["cabinet"]["structure"],
  revision: number,
): CabinetStructure {
  return {
    version: revision,
    sections: structure.sections.map((section) => ({
      id: section.id,
      widthRatio: section.widthRatio,
      rows: section.rows.map((row) => ({
        id: row.id,
        heightRatio: row.heightRatio,
        kind: row.kind,
        slots: row.slots,
      })),
    })),
    doors: structure.doors.type,
    doorCount: structure.doors.count,
    material: structure.material.front,
  };
}

/** 房间展示信息：场景只有 id/name，色调/图标按名称稳定投影。 */
export function adaptRoom(room: { id: string; name: string }): Room {
  const tint = projectColor(room.name, room.id);
  const glyph: Room["glyph"] = /厨房|餐/.test(room.name)
    ? "kitchen"
    : /卧|衣|床/.test(room.name)
      ? "bedroom"
      : /书|工作/.test(room.name)
        ? "study"
        : "shoe";
  return {
    id: room.id,
    name: room.name,
    glyph,
    tint,
    tintSoft: tint,
    caption: "柜体所在房间",
  };
}

/** 容器内部隔板 JSON → 视觉结构；结构不符时返回 undefined（按默认单格渲染）。 */
function adaptCompartments(
  record: Record<string, unknown>,
): ContainerCompartments | undefined {
  const columns = record.columns;
  if (!Array.isArray(columns) || columns.length === 0) return undefined;
  const parsed = columns.flatMap((column) => {
    if (typeof column !== "object" || column === null) return [];
    const source = column as Record<string, unknown>;
    const rows = Array.isArray(source.rows) ? source.rows : [];
    const parsedRows = rows.flatMap((row) => {
      if (typeof row !== "object" || row === null) return [];
      const entry = row as Record<string, unknown>;
      if (typeof entry.id !== "string" || typeof entry.heightRatio !== "number") return [];
      return [{ id: entry.id, heightRatio: entry.heightRatio }];
    });
    if (typeof source.id !== "string" || typeof source.widthRatio !== "number") return [];
    return [{ id: source.id, widthRatio: source.widthRatio, rows: parsedRows }];
  });
  return parsed.length > 0 ? { columns: parsed } : undefined;
}

/** 解析格位在结构中的序号；key 不合契约时回退 0（仍可展示，不影响点击定位）。 */
function cellIndexes(
  cell: CellDTO,
  structure: SceneResponse["cabinet"]["structure"],
): { sectionIndex: number; rowIndex: number; slotIndex: number; slotCount: number } {
  const parsed = parseCellKey(cell.key);
  if (!parsed) return { sectionIndex: 0, rowIndex: 0, slotIndex: 0, slotCount: 1 };
  const sectionIndex = structure.sections.findIndex((section) => section.id === parsed.sectionId);
  const section = structure.sections[sectionIndex];
  if (!section) return { sectionIndex: 0, rowIndex: 0, slotIndex: parsed.slotIndex, slotCount: 1 };
  const rowIndex = section.rows.findIndex((row) => row.id === parsed.rowId);
  const row = section.rows[rowIndex];
  if (!row) return { sectionIndex, rowIndex: 0, slotIndex: parsed.slotIndex, slotCount: 1 };
  return { sectionIndex, rowIndex, slotIndex: parsed.slotIndex, slotCount: row.slots };
}

/** 适配单个格位 DTO。 */
function adaptCell(
  cell: CellDTO,
  cabinetId: string,
  structure: SceneResponse["cabinet"]["structure"],
): SceneCell {
  const indexes = cellIndexes(cell, structure);
  const sectionCount = structure.sections.length;
  return {
    key: cell.key,
    cabinetId,
    sectionIndex: indexes.sectionIndex,
    rowIndex: indexes.rowIndex,
    slotIndex: indexes.slotIndex,
    kind: cell.kind,
    x: cell.x,
    y: cell.y,
    w: cell.w,
    h: cell.h,
    label: formatCellLabel({
      kind: cell.kind,
      sectionIndex: indexes.sectionIndex,
      sectionCount,
      rowIndex: indexes.rowIndex,
      slotIndex: indexes.slotIndex,
      slotCount: indexes.slotCount,
    }),
    capacity: cell.capacity,
    itemCount: cell.itemCount,
    containerCount: cell.containerCount,
    slotCount: indexes.slotCount,
    sectionCount,
  };
}

/** 由容器链解析物品的有效格位；容器链缺失或根容器无格位时按待归位处理。 */
export function resolveItemCell(
  item: { cellKey: string | null; containerId: string | null },
  containerById: ReadonlyMap<string, { cellKey: string | null; parentContainerId: string | null }>,
): { cellKey: string | null; inbox: boolean; containerDepth: 0 | 1 | null } {
  if (item.cellKey) return { cellKey: item.cellKey, inbox: false, containerDepth: null };
  if (!item.containerId) return { cellKey: null, inbox: true, containerDepth: null };
  let cursor = containerById.get(item.containerId);
  let depth: 0 | 1 = 0;
  let guard = 0;
  while (cursor && guard < 3) {
    if (cursor.cellKey) return { cellKey: cursor.cellKey, inbox: false, containerDepth: depth };
    cursor = cursor.parentContainerId
      ? containerById.get(cursor.parentContainerId)
      : undefined;
    depth = 1;
    guard += 1;
  }
  return { cellKey: null, inbox: true, containerDepth: 1 };
}

/** 查找格位 key：兼容完整 key 与旧版相对 key（`s0:r0:c0`）。 */
export function matchCellKey(
  cells: readonly SceneCell[],
  raw: string | null | undefined,
): string | null {
  if (!raw) return null;
  const exact = cells.find((cell) => cell.key === raw);
  if (exact) return exact.key;
  const legacy = cells.find(
    (cell) =>
      `s${cell.sectionIndex}:r${cell.rowIndex}:c${cell.slotIndex}` === raw ||
      cell.key.endsWith(`-${raw}`),
  );
  return legacy?.key ?? null;
}

/** 场景物品摘要 → 视图物品。 */
function adaptItem(
  item: SceneResponse["items"][number],
  context: {
    cabinetId: string;
    roomId: string;
    containerById: ReadonlyMap<string, { cellKey: string | null; parentContainerId: string | null }>;
    summaries: ReadonlyMap<string, ItemSummaryDTO>;
  },
): SceneItem {
  const summary = context.summaries.get(item.id);
  const category = summary?.categoryPath ?? "未分类";
  const placement = resolveItemCell(item, context.containerById);
  const color = projectColor(item.name, category);
  const quantity = Math.max(1, Math.round(item.quantity));
  const modelRef = item.model;
  return {
    id: item.id,
    name: item.name,
    category,
    color,
    size: [...DEFAULT_SCENE_ITEM_SIZE_CM],
    cabinetId: context.cabinetId,
    roomId: context.roomId,
    cellKey: placement.cellKey ?? "",
    containerId: item.containerId ?? undefined,
    quantity,
    tags: [],
    addedAt: summary?.updatedAt ?? "",
    lastUsed: summary?.updatedAt ?? "",
    favorite: summary?.isFavorite,
    status: projectStatus(item.status),
    rotationY: ((stableHash(item.id) % 9) - 4) * 0.08,
    // 绑定身份是精确 revision manifest；未绑定为 null（客户端用库形状回退）。
    model:
      modelRef !== null && modelRef.modelId !== null
        ? {
            modelId: modelRef.modelId,
            revisionDigest: modelRef.revisionDigest,
            manifestUrl: modelRef.manifestUrl,
            resolvedStatus: modelRef.resolvedStatus ?? undefined,
          }
        : null,
    // 场景 DTO 不下发实例参数；展示缩放保持中性（1），渲染正确性不依赖本地猜测。
    modelScale: 1,
    inventory: summary?.inventory
      ? {
          total: summary.inventory.total,
          remaining: summary.inventory.remaining,
          unit: summary.inventory.unit,
          lowThreshold: summary.inventory.effectiveThreshold,
        }
      : undefined,
    thumbUrl: item.photos[0]?.thumbUrl ?? summary?.photos[0]?.thumbUrl ?? null,
    serverCellKey: item.cellKey,
    resolvedCellKey: placement.cellKey,
    inbox: placement.inbox,
    modelInfo: modelRef
      ? {
          modelId: modelRef.modelId,
          revisionDigest: modelRef.revisionDigest,
          thumbUrl: modelRef.thumbUrl,
          resolvedStatus: modelRef.resolvedStatus ?? "unavailable",
        }
      : null,
  };
}

/** 场景容器 DTO → 视图容器（容量对比场景内直接内容派生）。 */
function adaptContainer(
  container: ContainerDTO,
  context: {
    cells: ReadonlyMap<string, SceneCell>;
    items: readonly SceneItem[];
    childKinds: readonly ContainerDTO[];
  },
): SceneContainer | null {
  if (!container.cellKey) return null;
  const cell = context.cells.get(container.cellKey);
  const directItems = context.items.filter(
    (item) => item.containerId === container.id,
  );
  const displayCapacity =
    container.capacity ??
    capacityOf({
      target: {
        kind: "container",
        containerKind: container.kind,
        capacityOverride: null,
      },
      directItems,
      childContainers: context.childKinds,
    });
  return {
    id: container.id,
    cabinetId: container.cabinetId,
    cellKey: container.cellKey,
    kind: container.kind,
    name: container.name,
    color: container.color ?? "#C9B6A0",
    parentContainerId: container.parentContainerId ?? undefined,
    placement: {
      layer: container.placement.layer,
      column: container.placement.column,
      units: container.placement.units,
    },
    compartments: adaptCompartments(container.compartments),
    itemCount: container.itemCount,
    childCount: container.childCount,
    displayCapacity,
    // 保留服务端容量覆盖原值：编辑面板需要区分「默认按类型」与「已配置」。
    capacity: container.capacity?.capacityPoints,
    cellLabel: cell?.label ?? container.cellLabel ?? null,
    version: container.version,
  };
}

/**
 * 完整场景 → 柜体页视图。
 *
 * @param input 场景 DTO 与可选的物品摘要（按 id 合并分类/库存等展示字段）。
 * @returns 3D 需要的柜体/格位/容器/物品，以及列表与容量展示所需的派生字段。
 */
export function adaptScene(input: {
  scene: SceneResponse;
  summaries?: readonly ItemSummaryDTO[];
}): CabinetSceneModel {
  const { scene } = input;
  const cabinetId = scene.cabinet.id;
  const roomId = scene.cabinet.room.id;
  const cells = scene.cells.map((cell) =>
    adaptCell(cell, cabinetId, scene.cabinet.structure),
  );
  const cellByKey = new Map(cells.map((cell) => [cell.key, cell]));
  const containerById = new Map(scene.containers.map((container) => [container.id, container]));
  const summaries = new Map((input.summaries ?? []).map((item) => [item.id, item]));
  const items = scene.items.map((item) =>
    adaptItem(item, { cabinetId, roomId, containerById, summaries }),
  );
  const containers = scene.containers
    .map((container) =>
      adaptContainer(container, {
        cells: cellByKey,
        items,
        childKinds: scene.containers.filter(
          (child) => child.parentContainerId === container.id,
        ),
      }),
    )
    .filter((container): container is SceneContainer => container !== null);

  return {
    cabinet: {
      id: cabinetId,
      roomId,
      name: scene.cabinet.name,
      template: scene.cabinet.template,
      dimsCm: [scene.cabinet.dimsCm.w, scene.cabinet.dimsCm.h, scene.cabinet.dimsCm.d],
      structure: adaptStructure(scene.cabinet.structure, scene.cabinet.structureRevision),
    },
    room: adaptRoom(scene.cabinet.room),
    cells,
    containers,
    items: items.filter((item) => !item.inbox),
    counts: scene.counts,
    cellByKey,
    containerById: new Map(containers.map((container) => [container.id, container])),
    enriched: summaries.size > 0,
  };
}

/**
 * 摘要场景 → 概览视图（列表/预取使用，不含坐标与物品明细）。
 *
 * @param summary `detail=summary` 的响应；格位只有 key/kind/capacity。
 */
export function adaptSceneSummary(summary: SceneSummaryResponse): CabinetSceneSummary {
  return {
    cabinet: {
      id: summary.cabinet.id,
      name: summary.cabinet.name,
      version: summary.cabinet.version,
      roomName: summary.cabinet.room.name,
    },
    counts: summary.counts,
    cells: summary.cells.map((cell) => ({
      key: cell.key,
      kind: cell.kind,
      capacity: cell.capacity,
    })),
  };
}

/**
 * 格位详情 → 格位与顶层容器视图。
 *
 * @param detail `GET /cells/:cellKey` 响应。
 * @param model 当前场景视图；用于补标签、物品计数与容器容量派生。
 * @returns 服务端最新的格位容量与容器版本，优先于场景快照。
 */
export function adaptCellDetail(
  detail: { cell: CellDTO; containers: ContainerDTO[] },
  model: CabinetSceneModel,
): { cell: SceneCell; containers: SceneContainer[] } {
  const known = model.cellByKey.get(detail.cell.key);
  // 场景快照先于格位详情到达时，用 DTO 自身构造一个可展示的格位；
  // 标签缺失时回退为「格位」，不臆造分区/行序号。
  const cell: SceneCell = known
    ? { ...known, capacity: detail.cell.capacity }
    : {
        key: detail.cell.key,
        cabinetId: model.cabinet.id,
        sectionIndex: 0,
        rowIndex: 0,
        slotIndex: 0,
        kind: detail.cell.kind,
        x: detail.cell.x,
        y: detail.cell.y,
        w: detail.cell.w,
        h: detail.cell.h,
        label: "格位",
        capacity: detail.cell.capacity,
        itemCount: detail.cell.itemCount,
        containerCount: detail.cell.containerCount,
        slotCount: 1,
        sectionCount: model.cells[0]?.sectionCount ?? 1,
      };
  const mergedCell: SceneCell = cell;
  const containers = detail.containers
    .map((container) =>
      adaptContainer(container, {
        cells: model.cellByKey,
        items: model.items,
        childKinds: [],
      }),
    )
    .filter((container): container is SceneContainer => container !== null);
  return { cell: mergedCell, containers };
}

/** 容器类型中文名。 */
export function containerKindLabel(kind: Container["kind"]): string {
  switch (kind) {
    case "basket":
      return "收纳篮";
    case "divider":
      return "分隔盒";
    case "stack":
      return "堆叠箱";
    default:
      return "收纳盒";
  }
}

/** 容器展示容量（服务端未配置时按共享默认值）。 */
export function containerCapacityPoints(container: {
  kind: Container["kind"];
  displayCapacity?: Capacity;
}): number {
  return (
    container.displayCapacity?.capacityPoints ?? containerCapacity(container.kind, null)
  );
}

/** 叠放坐标规整：写请求只接受非负整数与 1–4 占位（规则由共享纯函数归一）。 */
export function toPlacementInput(placement: StackPlacement): StackPlacement {
  const normalized = resolveStackPlacement({ id: "", placement });
  return {
    layer: normalized.layer,
    column: normalized.column,
    units: normalized.units,
  };
}
