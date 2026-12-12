/**
 * 物品「显示状态」派生：位置状态与生命周期状态分离。
 *
 * 背景：`items.status` 只有 stored/lent/lost/discarded/donated/wishlist，没有 inbox；
 * 「待归位」是位置派生结果（无格位且容器链无落点）。因此不能把 `stored` 直接写成
 * 「已归位」——待归位物品会同时出现「状态=已归位、位置=待归位」的自相矛盾。
 *
 * 规则：
 * - 生命周期状态 lent/lost/discarded/donated/wishlist 优先显示；
 * - `stored` 时由位置派生：没有格位/收纳盒 → 待归位；有 → 已归位；
 * - 容器内物品在位置树未加载时返回「位置确认中」，不臆造已归位；
 * - 全部为纯函数，页面/列表/测试只消费结果，不复制规则，也不写回服务端。
 *
 * 文案边界：徽标只给结论（待归位/已归位/遗失…），不附带解释句。位置文案、生命周期
 * 状态行与主操作已经表达了「是什么、在哪里、下一步做什么」；再解释「已归位是什么意思」
 * 会把结论重复一遍，属于开发文档语言而不是界面文案。
 *
 * 权威依据：`domain-model.md` §5.3（唯一位置与待归位派生）、交互规格 §2.5。
 */
import type { ItemDTO, ItemStatus, LocationTreeResponse } from "@guiwei/shared";

import { ITEM_STATUS_LABELS } from "./model";

/** 位置派生的三种结果；`resolving` 只出现在位置树缺失且物品在容器内时。 */
export type ItemPlacementKind = "inbox" | "placed" | "resolving";

/** 位置状态视图。 */
export interface ItemPlacementView {
  kind: ItemPlacementKind;
  /** 位置徽标文案：待归位 / 已归位 / 位置确认中。 */
  label: string;
}

/** 徽标色调；只表达语义，不绑定具体颜色 token。 */
export type ItemStatusTone = "ok" | "warn" | "danger" | "muted" | "accent";

/** 显示状态：生命周期 + 位置 + 最终优先展示的一项。 */
export interface ItemDisplayStatus {
  /** 最终优先展示的状态键：生命周期值，或 inbox/placed/resolving。 */
  key: ItemStatus | "inbox" | "placed" | "resolving";
  /** 最终优先展示的状态文案。 */
  label: string;
  tone: ItemStatusTone;
  /** 生命周期状态文案（stored = 在库）。 */
  lifecycleLabel: string;
  lifecycleTone: ItemStatusTone;
  placement: ItemPlacementView;
}

/** 生命周期状态色调：与设计系统徽标语义一致。 */
const STATUS_TONES: Readonly<Record<ItemStatus, ItemStatusTone>> = {
  stored: "ok",
  lent: "warn",
  lost: "danger",
  discarded: "muted",
  donated: "muted",
  wishlist: "accent",
};

/** 位置徽标文案；只给结论，不附带解释句。 */
const PLACEMENT_VIEWS: Readonly<Record<ItemPlacementKind, ItemPlacementView>> = {
  inbox: {
    kind: "inbox",
    label: "待归位",
  },
  placed: {
    kind: "placed",
    label: "已归位",
  },
  resolving: {
    kind: "resolving",
    label: "位置确认中",
  },
};

/** 判断位置树中是否存在该格位。 */
function treeHasCell(cellKey: string, tree: LocationTreeResponse): boolean {
  for (const room of tree.rooms) {
    for (const cabinet of room.cabinets) {
      if (cabinet.cells.some((cell) => cell.key === cellKey)) return true;
    }
  }
  return false;
}

/** 判断位置树中是否存在该容器（顶层容器即可归属到格位）。 */
function treeHasContainer(containerId: string, tree: LocationTreeResponse): boolean {
  for (const room of tree.rooms) {
    for (const cabinet of room.cabinets) {
      for (const cell of cabinet.cells) {
        if (cell.containers.some((container) => container.id === containerId)) return true;
      }
    }
  }
  return false;
}

/**
 * 由物品位置字段派生位置状态。
 *
 * @param item 至少包含 `cellKey`/`containerId` 的物品。
 * @param tree 位置树；容器内物品需要它来证明容器仍落在格位上。
 */
export function itemPlacementView(
  item: Pick<ItemDTO, "cellKey" | "containerId">,
  tree: LocationTreeResponse | undefined,
): ItemPlacementView {
  if (item.cellKey) {
    // 格位 key 是直接证据；位置树已加载但找不到格位时按待归位兜底，与位置文案一致。
    if (!tree || treeHasCell(item.cellKey, tree)) return PLACEMENT_VIEWS.placed;
    return PLACEMENT_VIEWS.inbox;
  }
  if (!item.containerId) return PLACEMENT_VIEWS.inbox;
  if (!tree) return PLACEMENT_VIEWS.resolving;
  // 容器不在位置树中：可能是待归位容器，也可能已删除；两种都不能声称已归位。
  return treeHasContainer(item.containerId, tree) ? PLACEMENT_VIEWS.placed : PLACEMENT_VIEWS.inbox;
}

/** 生命周期状态文案与色调；未知值按原样展示并降级为 muted。 */
export function itemLifecycleView(status: ItemStatus | string): {
  label: string;
  tone: ItemStatusTone;
} {
  return {
    label: ITEM_STATUS_LABELS[status] ?? String(status),
    tone: STATUS_TONES[status as ItemStatus] ?? "muted",
  };
}

/**
 * 物品最终显示状态。
 *
 * 生命周期异常状态（借出/遗失/丢弃/捐出/愿望）优先，避免被位置状态盖住；
 * 生命周期正常（stored）时，位置待归位优先于「在库」，让用户先看到真正要处理的事。
 */
export function itemDisplayStatus(
  item: Pick<ItemDTO, "cellKey" | "containerId" | "status">,
  tree: LocationTreeResponse | undefined,
): ItemDisplayStatus {
  const placement = itemPlacementView(item, tree);
  const lifecycle = itemLifecycleView(item.status);
  if (item.status !== "stored") {
    return {
      key: item.status,
      label: lifecycle.label,
      tone: lifecycle.tone,
      lifecycleLabel: lifecycle.label,
      lifecycleTone: lifecycle.tone,
      placement,
    };
  }
  return {
    key: placement.kind,
    label: placement.label,
    tone: placement.kind === "placed" ? "ok" : placement.kind === "inbox" ? "warn" : "muted",
    lifecycleLabel: lifecycle.label,
    lifecycleTone: lifecycle.tone,
    placement,
  };
}

/**
 * 归位/移动入口不可用的原因；可用时返回 null。
 *
 * 入口始终可见，只禁用并解释（权限/离线/回收站都不隐藏能力）。
 */
export function itemPlacementReason(
  item: Pick<ItemDTO, "deletedAt">,
  canWrite: boolean,
  online: boolean,
): string | null {
  if (item.deletedAt) return "物品在回收站，先恢复后再移动";
  if (!online) return "当前离线，移动位置需要联网；恢复网络后再试";
  if (!canWrite) return "你是只读成员，不能移动物品";
  return null;
}
