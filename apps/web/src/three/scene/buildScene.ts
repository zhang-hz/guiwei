/**
 * 场景构建：格位/收纳盒/物品节点与可见性规则（纯数据）。
 *
 * 自 `three/Scene.tsx` 拆分；场景组合、状态与回调仍由 Scene 根组件编排，
 * 外部依赖统一经 `./shared` 门面引用。
 */
import * as Lib from "./shared";
import type { CabinetLayout } from "./layout";
import type { LayoutCell } from "./layout";
import { drawerOpenOffsetZ } from "./layout";

/**
 * 物品声明尺寸（cm）：用于格位适配缩放，以及在尚未量到渲染包围盒时作为拾取兜底。
 *
 * @remarks 绑定模型 DTO 不再下发绝对展示尺寸（由精确 revision manifest 的测量摘要表达）；
 * 占位 / 绑定 IR 的实际渲染几何可能与该声明尺寸不同，命中体优先使用 `ItemMesh` 量出的
 * 实际渲染包围盒（见 `pick.ts` 的 `ItemRenderBounds`），不按声明尺寸猜测渲染结果。
 */
export function visualSizeCmOf(item: Lib.Item): [number, number, number] {
  return item.size;
}

/**
 * 物品副本的固定错位（cm）。
 *
 * 同一物品的 `copies` 个副本共用格位适配缩放，第 N 个副本相对首个副本错开
 * X/Y/Z 三个方向；渲染与命中必须使用同一偏移，否则「看到的位置」和「点到的位置」分离。
 *
 * @param copyIndex 副本序号（从 0 开始）
 * @returns 该副本相对首副本的位置偏移
 */
export function itemCopyOffset(copyIndex: number): [number, number, number] {
  return copyIndex === 0 ? [0, 0, 0] : [copyIndex * 2.4, copyIndex * 0.4, copyIndex * 1];
}

/**
 * 物品副本的实际朝向（弧度，绕 Y 轴）。
 *
 * @param itemRotationY 物品级朝向（弧度）
 * @param copyIndex 副本序号（从 0 开始）
 * @returns 叠加副本微转角后的朝向
 */
export function itemCopyRotationY(itemRotationY: number, copyIndex: number): number {
  return itemRotationY + copyIndex * 0.14;
}

/**
 * 抽屉是否处于抽开状态。
 *
 * 抽屉可被手动抽开（`openDrawerKey`），也可被找物焦点自动抽开（`focusCellKey`）；
 * 抽屉面板、抽屉内物品前移、抽屉内物品命中都以该判断为准。
 *
 * @param cell 格位
 * @param openDrawerKey 手动抽开的抽屉格 key
 * @param focusCellKey 找物焦点所在格 key
 * @returns 抽屉是否抽开（非抽屉格恒为 false）
 */
export function isDrawerOpen(
  cell: Pick<LayoutCell, "key" | "kind">,
  openDrawerKey: string | null,
  focusCellKey: string | null,
): boolean {
  return cell.kind === "drawer" && (openDrawerKey === cell.key || focusCellKey === cell.key);
}

/**
 * 格位 / 收纳盒所在抽屉抽开后的 Z 前移量（cm）。
 *
 * 同一格位内的物品、顶层收纳盒与嵌套收纳盒必须共用该偏移，渲染与拾取也共用；
 * 非抽屉格或抽屉关闭时返回 0。
 *
 * @param cell 格位（取 key / kind）
 * @param layout 当前柜体布局
 * @param openDrawerKey 手动抽开的抽屉格 key
 * @param focusCellKey 找物焦点所在格 key
 * @returns 抽屉前移距离（cm）
 */
export function drawerOffsetZForCell(
  cell: Pick<LayoutCell, "key" | "kind">,
  layout: CabinetLayout,
  openDrawerKey: string | null,
  focusCellKey: string | null,
): number {
  return isDrawerOpen(cell, openDrawerKey, focusCellKey) ? drawerOpenOffsetZ(layout) : 0;
}

/**
 * 是否绑定「有绝对展示尺寸」的模型（决定是否按格位适配几何）。
 *
 * @remarks 模型展示尺寸改由精确 revision manifest 提供，场景构建阶段不持有该值，
 * 因此统一走格位适配；拿到 manifest 测量后的适配属于渲染期增强，不在本纯函数内。
 */
export function hasAbsoluteModelSize(_item: Lib.Item): boolean {
  return false;
}

export interface ScenePlacement {
  item: Lib.Item;
  cell: LayoutCell;
  position: [number, number, number];
  scale: number;
  copies: number;
  containerId?: string;
}

export interface ContainerNode {
  container: Lib.Container;
  cell: LayoutCell;
  base: [number, number, number];
  dims: [number, number, number];
  parentId: string | null;
  children: string[];
  items: ScenePlacement[];
  itemCount: number;
}

/** 场景构建结果：物品、容器节点、溢出计数与按 id 的容器索引。 */
export interface BuiltScene {
  direct: ScenePlacement[];
  contained: ScenePlacement[];
  containers: ContainerNode[];
  overflow: { cell: LayoutCell; count: number }[];
  nodeById: Map<string, ContainerNode>;
}

export function buildScene(
  layout: CabinetLayout,
  items: Lib.Item[],
  containers: Lib.Container[],
): BuiltScene {
  const direct: ScenePlacement[] = [];
  const overflow: { cell: LayoutCell; count: number }[] = [];
  const byCell = new Map<string, Lib.Item[]>();
  for (const item of items) {
    if (item.containerId) continue;
    const bucket = byCell.get(item.cellKey) ?? [];
    bucket.push(item);
    byCell.set(item.cellKey, bucket);
  }

  for (const [cellKey, cellItems] of byCell) {
    const cell = layout.cellByKey.get(cellKey);
    if (!cell) continue;
    const visible = cellItems.slice(0, 4);
    if (cellItems.length > visible.length) {
      overflow.push({ cell, count: cellItems.length - visible.length });
    }
    visible.forEach((item, index) => {
      const count = visible.length;
      const hanging = cell.kind === "hanging";
      const visual = visualSizeCmOf(item);
      const maxH = cell.ch * (hanging ? 0.86 : 0.7);
      const slotW = (cell.cw / Math.max(count, 1)) * (hanging ? 0.92 : 0.82);
      const maxW = Math.min(slotW, cell.cw * 0.82);
      const maxD = layout.innerD * 0.72;
      // 绑定模型：按模型绝对展示尺寸渲染，只应用物品级展示缩放（不按格位/相机 fit 缩放几何）；
      // 未绑定/旧数据：沿用格位适配，避免历史物品穿出柜体。
      const scale = hasAbsoluteModelSize(item)
        ? item.modelScale
        : Math.min(1, maxH / visual[1], maxW / visual[0], maxD / visual[2]);
      const spread = cell.cw / Math.max(count, 1);
      const x = cell.cx + (index - (count - 1) / 2) * spread * 0.96;
      const z = (index % 2 === 0 ? 1 : -1) * 1.6;
      const y = hanging ? cell.cyTop - visual[1] * scale - 6 : cell.cyBottom + 0.3;
      direct.push({
        item,
        cell,
        position: [x, y, z],
        scale,
        copies: Math.min(3, Math.max(1, Math.round(item.quantity))),
      });
    });
  }

  /* 收纳盒：顶层（支持同格位叠放/并排）+ 一层嵌套 */
  const nodes = new Map<string, ContainerNode>();
  const topByCell = new Map<string, Lib.Container[]>();
  for (const container of containers) {
    if (container.parentContainerId) continue;
    const cell = layout.cellByKey.get(container.cellKey);
    if (!cell) continue;
    const bucket = topByCell.get(container.cellKey) ?? [];
    bucket.push(container);
    topByCell.set(container.cellKey, bucket);
  }
  for (const [cellKey, group] of topByCell) {
    const cell = layout.cellByKey.get(cellKey);
    if (!cell) continue;
    const stack = Lib.layoutContainerStack(group);
    const depth = Math.min(cell.ch * 0.5, 22);
    const gap = 0.8;
    const layerCount = Math.max(1, stack.layerCount);
    const layerHeight = Math.max(
      8,
      (cell.ch * 0.86 - gap * (layerCount - 1)) / layerCount,
    );
    for (const slot of stack.slots) {
      const container = group.find((entry) => entry.id === slot.containerId);
      if (!container) continue;
      nodes.set(container.id, {
        container,
        cell,
        base: [
          cell.cx - cell.cw / 2 + slot.xRatio * cell.cw,
          cell.cyBottom + slot.layerIndex * (layerHeight + gap),
          -2,
        ],
        dims: [cell.cw * slot.widthRatio * 0.9, layerHeight, depth],
        parentId: null,
        children: [],
        items: [],
        itemCount: 0,
      });
    }
  }
  for (const container of containers) {
    if (!container.parentContainerId) continue;
    const parent = nodes.get(container.parentContainerId);
    if (!parent) continue;
    const dims: [number, number, number] = [
      parent.dims[0] * 0.52,
      parent.dims[1] * 0.55,
      parent.dims[2] * 0.52,
    ];
    nodes.set(container.id, {
      container,
      cell: parent.cell,
      base: [
        parent.base[0] - parent.dims[0] * 0.2,
        parent.base[1] + 0.6,
        parent.base[2] + parent.dims[2] * 0.16,
      ],
      dims,
      parentId: parent.container.id,
      children: [],
      items: [],
      itemCount: 0,
    });
    parent.children.push(container.id);
  }

  /* 把物品放进对应收纳盒，按网格排布 */
  const contained: ScenePlacement[] = [];
  for (const node of nodes.values()) {
    const inside = items.filter((item) => item.containerId === node.container.id);
    if (inside.length === 0) continue;
    const [w, , d] = node.dims;
    const cols = Math.max(1, Math.ceil(Math.sqrt(inside.length)));
    const rows = Math.max(1, Math.ceil(inside.length / cols));
    inside.forEach((item, index) => {
      const col = index % cols;
      const row = Math.floor(index / cols);
      const localX = -w / 2 + ((col + 0.5) * w) / cols;
      const localZ = -d / 2 + ((row + 0.5) * d) / rows;
      const visual = visualSizeCmOf(item);
      // 容器内同样是「绑定模型绝对尺寸、未绑定格位适配」，与柜体格位规则一致。
      const fit = hasAbsoluteModelSize(item)
        ? item.modelScale
        : Math.min(
            1,
            ((w / cols) * 0.68) / visual[0],
            ((d / rows) * 0.68) / visual[2],
            (node.dims[1] * 0.4) / visual[1],
          );
      const placement: ScenePlacement = {
        item,
        cell: node.cell,
        position: [node.base[0] + localX, node.base[1] + 0.8, node.base[2] + localZ],
        scale: fit,
        copies: Math.min(2, Math.max(1, Math.round(item.quantity))),
        containerId: node.container.id,
      };
      node.items.push(placement);
      contained.push(placement);
    });
  }

  for (const node of nodes.values()) {
    let count = node.items.length;
    for (const childId of node.children) {
      count += nodes.get(childId)?.itemCount ?? 0;
    }
    node.itemCount = count;
  }

  return {
    direct,
    contained,
    containers: [...nodes.values()],
    overflow,
    nodeById: nodes,
  };
}

export function isContainerVisible(node: ContainerNode, openIds: string[], nodeById: Map<string, ContainerNode>): boolean {
  let parentId = node.parentId;
  while (parentId) {
    if (!openIds.includes(parentId)) return false;
    parentId = nodeById.get(parentId)?.parentId ?? null;
  }
  return true;
}

export function isItemVisible(
  placement: ScenePlacement,
  openIds: string[],
  nodeById: Map<string, ContainerNode>,
): boolean {
  if (!placement.containerId) return true;
  const node = nodeById.get(placement.containerId);
  if (!node) return true;
  return isContainerVisible(node, openIds, nodeById) && openIds.includes(node.container.id);
}
