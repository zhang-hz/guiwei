/**
 * 位置选择器的纯逻辑与固定文案。
 *
 * 职责：把位置树归一为「是否有可用目标」、可搜索的目标列表、目标可读路径与件位展示，
 * 供待归位单件/批量移动、添加物品位置选择与空态行动共用；不依赖 React。
 *
 * 约束：
 * - 目标只来自服务端位置树（房间 → 柜体 → 格位 → 收纳盒 → 子盒），不在客户端拼物理位置；
 * - 容量只展示不裁决（ADR-131），件位已满仍是合法目标；
 * - 「待归位」不是位置树节点，只能作为显式清空位置的选择。
 */
import type { LocationTreeResponse } from "@guiwei/shared";

import { isAppError } from "../../data/http/app-error";

/** 移动目标：格位或收纳盒（与 `MoveItemRequest.to` 的前两种形状一致）。 */
export type PlacementTarget = { cellKey: string } | { containerId: string };

/** 选择结果：格位 / 收纳盒 / 待归位。 */
export type PlacementSelection = PlacementTarget | { inbox: true };

/** 位置树为空时的统一文案（交互规格 §5.5）。 */
export const EMPTY_PLACEMENT_TITLE = "还没有可用的格位。先新建柜子，或把物品放进收纳盒。";

/** 空态行动文案。 */
export const EMPTY_PLACEMENT_ACTION = "去新建柜子";

/** 空态里的收纳盒引导文案。 */
export const EMPTY_CONTAINER_ACTION = "去添加收纳盒";

/** 位置树里的可选目标总数（格位 + 顶层容器 + 子盒）。 */
export function countPlacementTargets(tree: LocationTreeResponse | undefined): number {
  if (!tree) return 0;
  let count = 0;
  for (const room of tree.rooms) {
    for (const cabinet of room.cabinets) {
      for (const cell of cabinet.cells) {
        count += 1 + cell.containers.length;
        for (const container of cell.containers) {
          count += container.children.length;
        }
      }
    }
  }
  return count;
}

/** 位置树是否已有可移动目标；已加载且为 0 时才展示空态。 */
export function hasPlacementTargets(tree: LocationTreeResponse | undefined): boolean {
  return countPlacementTargets(tree) > 0;
}

/** 目标的可读路径：房间 / 柜体 / 格位（/ 收纳盒 / 子盒）。 */
export function placementTargetLabel(target: PlacementTarget, tree: LocationTreeResponse | undefined): string {
  if (!tree) return "已选位置";
  for (const room of tree.rooms) {
    for (const cabinet of room.cabinets) {
      if ("cellKey" in target) {
        const cell = cabinet.cells.find((entry) => entry.key === target.cellKey);
        if (cell) return `${room.name} / ${cabinet.name} / ${cell.label}`;
      } else {
        for (const cell of cabinet.cells) {
          for (const container of cell.containers) {
            const base = `${room.name} / ${cabinet.name} / ${cell.label}`;
            if (container.id === target.containerId) return `${base} / ${container.name}`;
            const child = container.children.find((entry) => entry.id === target.containerId);
            if (child) return `${base} / ${container.name} / ${child.name}`;
          }
        }
      }
    }
  }
  return "位置已变化";
}

/** 单个可选目标的展示模型；搜索、最近位置与层级列表共用同一份数据。 */
export interface PlacementTargetOption {
  target: PlacementTarget;
  /** `cell`/`container`，用于图标与副文案。 */
  kind: "cell" | "container";
  /** 房间 / 柜体 / 格位（/ 收纳盒 / 子盒）。 */
  path: string;
  roomId: string;
  roomName: string;
  cabinetId: string;
  cabinetName: string;
  cellKey: string;
  cellLabel: string;
  containerId: string | null;
  containerName: string | null;
  /** 子盒的父容器；格位与顶层容器为 null。 */
  parentContainerId: string | null;
  parentContainerName: string | null;
  /** 件位展示：格位 `已用 / 容量 件位`；收纳盒 `已放 N 件`。 */
  capacityText: string;
  itemCount: number;
}

/**
 * 把位置树展平为可搜索目标；格位在前，其下依次为顶层收纳盒和该盒的直接子盒。
 *
 * 子盒紧随父盒出现，父盒行之后是子盒行，顺序与空间层级一致；
 * 子盒仍以 `{ containerId }` 作为写入目标，父盒路径只用于展示与搜索。
 */
export function flattenPlacementTargets(
  tree: LocationTreeResponse | undefined,
): PlacementTargetOption[] {
  if (!tree) return [];
  const options: PlacementTargetOption[] = [];
  for (const room of tree.rooms) {
    for (const cabinet of room.cabinets) {
      for (const cell of cabinet.cells) {
        const base = {
          roomId: room.id,
          roomName: room.name,
          cabinetId: cabinet.id,
          cabinetName: cabinet.name,
          cellKey: cell.key,
          cellLabel: cell.label,
        };
        options.push({
          ...base,
          target: { cellKey: cell.key },
          kind: "cell",
          path: `${room.name} / ${cabinet.name} / ${cell.label}`,
          containerId: null,
          containerName: null,
          parentContainerId: null,
          parentContainerName: null,
          capacityText: `${cell.capacity.usedPoints}/${cell.capacity.capacityPoints} 件位`,
          itemCount: cell.itemCount,
        });
        for (const container of cell.containers) {
          options.push({
            ...base,
            target: { containerId: container.id },
            kind: "container",
            path: `${room.name} / ${cabinet.name} / ${cell.label} / ${container.name}`,
            containerId: container.id,
            containerName: container.name,
            parentContainerId: null,
            parentContainerName: null,
            capacityText: `已放 ${container.itemCount} 件`,
            itemCount: container.itemCount,
          });
          for (const child of container.children) {
            options.push({
              ...base,
              target: { containerId: child.id },
              kind: "container",
              path: `${room.name} / ${cabinet.name} / ${cell.label} / ${container.name} / ${child.name}`,
              containerId: child.id,
              containerName: child.name,
              parentContainerId: container.id,
              parentContainerName: container.name,
              capacityText: `已放 ${child.itemCount} 件`,
              itemCount: child.itemCount,
            });
          }
        }
      }
    }
  }
  return options;
}

/** 目标稳定键：最近位置持久化与选中态比较共用。 */
export function placementTargetKey(target: PlacementTarget): string {
  return "cellKey" in target ? `cell:${target.cellKey}` : `container:${target.containerId}`;
}

/** 选择稳定键（含待归位）。 */
export function placementSelectionKey(selection: PlacementSelection): string {
  return "inbox" in selection ? "inbox" : placementTargetKey(selection);
}

/** 类型守卫：是否为「待归位」选择。 */
export function isInboxSelection(
  selection: PlacementSelection | null,
): selection is { inbox: true } {
  return selection !== null && "inbox" in selection;
}

/** 在展平目标中按选择查找；找不到说明位置已变化。 */
export function findPlacementOption(
  options: readonly PlacementTargetOption[],
  selection: PlacementSelection | null,
): PlacementTargetOption | undefined {
  if (!selection || isInboxSelection(selection)) return undefined;
  const key = placementSelectionKey(selection);
  return options.find((option) => placementTargetKey(option.target) === key);
}

/** 选择的可读路径；待归位固定显示「待归位」。 */
export function placementSelectionLabel(
  selection: PlacementSelection,
  tree: LocationTreeResponse | undefined,
): string {
  if (isInboxSelection(selection)) return "待归位";
  return placementTargetLabel(selection, tree);
}

/** 选择的短标签（按钮与选中行用）：格位标签或收纳盒名。 */
export function placementSelectionShortLabel(
  selection: PlacementSelection,
  options: readonly PlacementTargetOption[],
): string {
  if (isInboxSelection(selection)) return "待归位";
  const option = findPlacementOption(options, selection);
  if (!option) return "已选位置";
  return option.containerName ?? option.cellLabel;
}

/** 底部唯一确认按钮的文案：未选择时说明下一步，选择后复述目标。 */
export function placementConfirmLabel(
  selection: PlacementSelection | null,
  options: readonly PlacementTargetOption[],
): string {
  if (!selection) return "选择位置后确认";
  if (isInboxSelection(selection)) return "确认移到待归位";
  return `确认归位到「${placementSelectionShortLabel(selection, options)}」`;
}

/**
 * 目标搜索：空格分词，全部词命中完整路径才保留。
 *
 * 不引入拼音/模糊搜索——位置数量有限，全路径子串匹配已经足够，
 * 且结果可预期（输入「书房 收纳」只会留下书房下的收纳盒）。
 */
export function filterPlacementTargets(
  options: readonly PlacementTargetOption[],
  query: string,
): PlacementTargetOption[] {
  const tokens = query.trim().toLowerCase().split(/\s+/u).filter(Boolean);
  if (tokens.length === 0) return [...options];
  return options.filter((option) => {
    const haystack = option.path.toLowerCase();
    return tokens.every((token) => haystack.includes(token));
  });
}

/**
 * 归位写失败的可读文案。
 *
 * 409 明确说明版本冲突与下一步；422 优先展示服务端字段错误；
 * 网络失败保留「稍后再试」语义，不把离线伪装成普通失败。
 */
export function describePlacementError(error: unknown): string {
  if (!isAppError(error)) return "位置没有更新，请稍后再试。";
  if (error.status === 403) return "当前成员没有移动物品的权限。";
  if (error.status === 404) return "这件物品已经不存在，请回到列表刷新后再试。";
  if (error.status === 409) return "家人刚修改过这件物品，位置已变化；请刷新后再归位。";
  if (error.status === 428) return "页面版本过旧，请刷新后再移动。";
  if (error.status === 422) return error.fieldErrors?.[0]?.message ?? "这个位置不能作为归位目标，请换一个。";
  if (error.status === 429) return "操作太频繁，请稍等片刻再试。";
  if (error.isNetworkError) return "网络连接失败，位置没有更新；恢复网络后再试。";
  return error.title || "位置没有更新，请稍后再试。";
}
