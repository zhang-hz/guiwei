/**
 * 管理台物品位置投影：把位置树索引为物品行可复用的位置视图。
 *
 * 职责：构建格位 → 顶层容器/子盒名称索引，并把物品摘要的位置字段投影为主行/副行位置文案。
 * 边界：只读位置树，不读 React/网络/时钟，不修改位置树；不负责位置筛选与移动目标，
 * 位置选择器等顶层消费者仍只读取 `LocationTreeResponse.cells[].containers`。
 *
 * 依赖方向：仅依赖共享 DTO 类型；禁止依赖页面、数据层或 `items-model.ts`。
 *
 * 关键不变量：位置树缺失/位置已删除/待归位显式标注；顶层容器集合语义不变，子盒只在顶层
 * 容器的 `children` 中解析。
 */
import type { ItemSummaryDTO, LocationTreeResponse } from "@guiwei/shared";

/** 位置投影：主行「房间 · 柜子」，副行「格位 · 收纳盒」。 */
export interface ItemLocationView {
  primary: string;
  secondary: string;
  /** 位置树里找不到（柜子/格位已删除）。 */
  missing: boolean;
  /** 物品待归位（无格位且无容器）。 */
  inbox: boolean;
  roomName: string | null;
  cabinetName: string | null;
  cellLabel: string | null;
  containerName: string | null;
}

/** 位置树索引：避免每行重复遍历整棵树。 */
export interface LocationIndex {
  cells: ReadonlyMap<
    string,
    { roomName: string; cabinetName: string; cellLabel: string; containers: ReadonlyMap<string, string> }
  >;
}

/**
 * 构建位置索引。
 *
 * @param tree 位置树；未加载时为 undefined。
 * @returns 以格位 key 为键的位置索引；容器名称含顶层容器名与 `父盒 / 子盒` 链路。
 */
export function buildLocationIndex(tree: LocationTreeResponse | undefined): LocationIndex {
  const cells = new Map<string, { roomName: string; cabinetName: string; cellLabel: string; containers: Map<string, string> }>();
  for (const room of tree?.rooms ?? []) {
    for (const cabinet of room.cabinets) {
      for (const cell of cabinet.cells) {
        const containers = new Map<string, string>();
        for (const container of cell.containers) {
          containers.set(container.id, container.name);
          for (const child of container.children ?? []) {
            // 子盒名称带父盒链，管理台位置列与物品中心保持同一位置语义。
            containers.set(child.id, `${container.name} / ${child.name}`);
          }
        }
        cells.set(cell.key, {
          roomName: room.name,
          cabinetName: cabinet.name,
          cellLabel: cell.label,
          containers,
        });
      }
    }
  }
  return { cells };
}

const PENDING_LOCATION: ItemLocationView = {
  primary: "待归位",
  secondary: "尚未分配柜子与格位",
  missing: false,
  inbox: true,
  roomName: null,
  cabinetName: null,
  cellLabel: null,
  containerName: null,
};

/**
 * 把物品摘要的位置字段投影为可读位置；位置树缺失时显式标注。
 *
 * @param item 物品摘要的位置字段（`cellKey`/`containerId`）。
 * @param index 位置树索引；未加载时为 undefined。
 * @returns 主/副行位置视图；待归位与位置已删除均显式标注。
 */
export function resolveItemLocation(
  item: Pick<ItemSummaryDTO, "cellKey" | "containerId">,
  index: LocationIndex | undefined,
): ItemLocationView {
  if (!item.cellKey && !item.containerId) return PENDING_LOCATION;
  if (!index) {
    return {
      primary: "位置解析中…",
      secondary: "正在读取位置树",
      missing: false,
      inbox: false,
      roomName: null,
      cabinetName: null,
      cellLabel: null,
      containerName: null,
    };
  }
  const cell = item.cellKey ? index.cells.get(item.cellKey) : findCellOfContainer(index, item.containerId);
  if (!cell) {
    return {
      primary: "位置已删除",
      secondary: "柜子或格位已被移除",
      missing: true,
      inbox: false,
      roomName: null,
      cabinetName: null,
      cellLabel: null,
      containerName: null,
    };
  }
  const containerName = item.containerId ? cell.containers.get(item.containerId) ?? null : null;
  const secondaryParts = [cell.cellLabel];
  if (item.containerId) secondaryParts.push(containerName ?? "收纳盒已删除");
  return {
    primary: `${cell.roomName} · ${cell.cabinetName}`,
    secondary: secondaryParts.join(" · "),
    missing: false,
    inbox: false,
    roomName: cell.roomName,
    cabinetName: cell.cabinetName,
    cellLabel: cell.cellLabel,
    containerName,
  };
}

function findCellOfContainer(index: LocationIndex, containerId: string | null) {
  if (!containerId) return undefined;
  for (const cell of index.cells.values()) {
    if (cell.containers.has(containerId)) return cell;
  }
  return undefined;
}
