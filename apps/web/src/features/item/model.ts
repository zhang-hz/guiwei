/**
 * 物品详情视图模型：位置文案、状态/历史文案、照片与库存展示派生。
 *
 * 权威依据：`04-interaction-spec.md` §2.7、`05-system-flows.md` §7/§13、`frontend.md` §9。
 * 约束：位置文案由 `GET /locations` 的位置树解析（服务端为唯一位置来源），
 * 位置树只在顶层容器摘要下携带子盒摘要；子盒内物品的路径包含父盒与子盒名称；
 * 容量/库存只展示服务端值，不在客户端结算。
 */
import type {
  ItemDTO,
  ItemHistoryEvent,
  ItemPhoto,
  ItemSummaryDTO,
  LocationTreeResponse,
} from "@guiwei/shared";

import { isAppError } from "../../data/http/app-error";
import { formatDate } from "../../lib/datetime";

/**
 * 物品生命周期状态文案（lent 只能由借出接口写入，详情页只读展示）。
 *
 * `stored` 只表示生命周期仍在正常使用，不表示已有位置：位置是否归位由
 * `display-status.ts` 从格位/收纳盒派生，两套语义不共用同一个词。
 */
export const ITEM_STATUS_LABELS: Readonly<Record<string, string>> = {
  stored: "在库",
  lent: "借出中",
  lost: "遗失",
  discarded: "已丢弃",
  donated: "已捐出",
  wishlist: "愿望清单",
};

/** 历史事件文案：按类型给可读动作名（具体字段差异在数据区展示）。 */
export const HISTORY_EVENT_LABELS: Readonly<Record<string, string>> = {
  created: "创建物品",
  updated: "更新信息",
  moved: "移动位置",
  status_changed: "状态变更",
  split: "拆分集合",
  favorite: "收藏变更",
  deleted: "移入回收站",
  restored: "从回收站恢复",
  returned: "归还",
  model_changed: "模型变更",
  inventory_changed: "库存变更",
  lot_changed: "批次变更",
};

/** 主图：优先 isPrimary，否则取 sortOrder 最小。 */
export function primaryPhoto(photos: readonly ItemPhoto[]): ItemPhoto | null {
  if (photos.length === 0) return null;
  return photos.find((photo) => photo.isPrimary) ?? [...photos].sort((a, b) => a.sortOrder - b.sortOrder)[0] ?? null;
}

/** 详情主视觉 URL：主图优先，其次模型缩略图。 */
export function itemHeroUrl(item: ItemDTO): string | null {
  return primaryPhoto(item.photos)?.url ?? item.model?.thumbUrl ?? null;
}

/** 库存百分比（只展示：remaining / total）。 */
export function inventoryPercent(item: ItemDTO): number {
  const inventory = item.inventory;
  if (!inventory || inventory.total <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((inventory.remaining / inventory.total) * 100)));
}

/** 是否显示「该补货了」。 */
/** 是否低库存：只消费服务端库存展示值。 */
export function isLowStock(item: Pick<ItemDTO, "inventory">): boolean {
  return Boolean(item.inventory?.low);
}

/** 位置树中查找容器所需的结构子集（完整 DTO 与测试夹具均可传入）。 */
export interface LocationTreeLookup {
  readonly rooms: readonly {
    readonly id: string;
    readonly name: string;
    readonly cabinets: readonly {
      readonly id: string;
      readonly name: string;
      readonly cells: readonly {
        readonly key: string;
        readonly label: string;
        readonly containers: readonly {
          readonly id: string;
          readonly name: string;
          /** 顶层盒的直接子盒摘要；缺省按无子盒处理。 */
          readonly children?: readonly { readonly id: string; readonly name: string }[] | undefined;
        }[];
      }[];
    }[];
  }[];
}

/** 位置树中解析出的容器位置（顶层容器或子盒）。 */
export interface LocationContainerMatch {
  /** 房间 id。 */
  readonly roomId: string;
  /** 房间名称。 */
  readonly roomName: string;
  /** 柜体 id。 */
  readonly cabinetId: string;
  /** 柜体名称。 */
  readonly cabinetName: string;
  /** 容器所在格位 key（子盒取父盒所在格位）。 */
  readonly cellKey: string;
  /** 格位中文标签。 */
  readonly cellLabel: string;
  /** 子盒的父容器名称；顶层容器为 null。 */
  readonly parentName: string | null;
  /** 命中的直接容器 id。 */
  readonly containerId: string;
  /** 命中的直接容器名称。 */
  readonly containerName: string;
}

/**
 * 在位置树中查找容器（顶层容器或顶层容器的直接子盒）。
 *
 * @param tree 位置树；未加载时为 undefined。
 * @param containerId 物品所在容器 id。
 * @returns 命中的容器与位置上下文；树未加载或容器不在任何格位中（含待归位）时返回 null。
 */
export function findLocationContainer(
  tree: LocationTreeLookup | undefined,
  containerId: string,
): LocationContainerMatch | null {
  if (!tree) return null;
  for (const room of tree.rooms) {
    for (const cabinet of room.cabinets) {
      for (const cell of cabinet.cells) {
        for (const container of cell.containers) {
          if (container.id === containerId) {
            return {
              roomId: room.id,
              roomName: room.name,
              cabinetId: cabinet.id,
              cabinetName: cabinet.name,
              cellKey: cell.key,
              cellLabel: cell.label,
              parentName: null,
              containerId: container.id,
              containerName: container.name,
            };
          }
          for (const child of container.children ?? []) {
            if (child.id === containerId) {
              return {
                roomId: room.id,
                roomName: room.name,
                cabinetId: cabinet.id,
                cabinetName: cabinet.name,
                cellKey: cell.key,
                cellLabel: cell.label,
                parentName: container.name,
                containerId: child.id,
                containerName: child.name,
              };
            }
          }
        }
      }
    }
  }
  return null;
}

/**
 * 位置文案：房间 / 柜体 / 格位 / 收纳盒（/ 子盒）；没有有效放置祖先时固定「待归位」。
 *
 * 只有 `cellKey`/`containerId` 能证明物品已归位；`roomId` 只是位置上下文，
 * 仅凭房间不能把物品说成已归位（待归位物品也可能保留录入时的房间）。
 */
export function itemLocationText(
  item: Pick<ItemDTO, "containerId" | "cellKey">,
  tree: LocationTreeResponse | undefined,
): string {
  if (!item.containerId && !item.cellKey) return "待归位";
  if (!tree) return "位置解析中…";
  if (item.containerId) {
    const container = findLocationContainer(tree, item.containerId);
    if (container) {
      const segments = [container.roomName, container.cabinetName, container.cellLabel];
      if (container.parentName !== null) segments.push(container.parentName);
      segments.push(container.containerName);
      return segments.join(" / ");
    }
  }
  if (item.cellKey) {
    for (const room of tree.rooms) {
      for (const cabinet of room.cabinets) {
        const cell = cabinet.cells.find((entry) => entry.key === item.cellKey);
        if (cell) return `${room.name} / ${cabinet.name} / ${cell.label}`;
      }
    }
  }
  return "待归位";
}

/** 位置树的格位选项（移动目标）。 */
export function cellOptions(tree: LocationTreeResponse | undefined): { value: string; label: string }[] {
  if (!tree) return [];
  const options: { value: string; label: string }[] = [];
  for (const room of tree.rooms) {
    for (const cabinet of room.cabinets) {
      for (const cell of cabinet.cells) {
        options.push({ value: cell.key, label: `${room.name} / ${cabinet.name} / ${cell.label}` });
      }
    }
  }
  return options;
}

/** 是否可拆分：集合件且非库存型（契约：库存型物品不可拆分）。 */
export function canSplit(item: ItemDTO): boolean {
  return item.quantity > 1 && item.inventory === null && item.deletedAt === null;
}

/** 日期展示：唯一时间工具（家庭时区、同年省略年份）。 */
export function formatDay(value: string | null | undefined, timeZone?: string): string {
  if (!value) return "—";
  const text = formatDate(value, { timeZone });
  return text === "时间未知" ? value : text;
}

/** 历史事件可读摘要。 */
export function historySummary(event: ItemHistoryEvent): string {
  const label = HISTORY_EVENT_LABELS[event.type] ?? event.type;
  return `${label} · ${formatDay(event.at)}${event.actor ? ` · ${event.actor.displayName}` : ""}`;
}

/** 规格行（只展示有值字段）。 */
export function specRows(item: ItemDTO): { label: string; value: string }[] {
  const rows: { label: string; value: string }[] = [];
  if (item.categoryPath) rows.push({ label: "分类", value: item.categoryPath });
  if (item.brand) rows.push({ label: "品牌", value: item.brand });
  if (item.material) rows.push({ label: "材质", value: item.material });
  if (item.color) rows.push({ label: "颜色", value: item.color });
  if (item.dimensionsCm) {
    rows.push({
      label: "尺寸",
      value: `${item.dimensionsCm.w} × ${item.dimensionsCm.h} × ${item.dimensionsCm.d} cm`,
    });
  }
  if (item.barcode) rows.push({ label: "条码", value: item.barcode });
  if (item.purchaseDate) rows.push({ label: "购买日期", value: item.purchaseDate });
  if (item.warrantyUntil) rows.push({ label: "保修至", value: item.warrantyUntil });
  for (const spec of item.specs) rows.push({ label: spec.label, value: spec.value });
  return rows;
}

/** 删除状态提示。 */
export function deletedHint(
  item: Pick<ItemDTO, "deletedAt" | "deletedBy" | "purgeAt">,
): string | null {
  if (!item.deletedAt) return null;
  const who = item.deletedBy ? `（${item.deletedBy.displayName}）` : "";
  return `已移入回收站${who}，到期 ${formatDay(item.purgeAt)} 自动清理`;
}

/** 列表行的数量文案；库存型物品同时给出剩余量。 */
export function itemQuantityText(item: ItemSummaryDTO): string {
  if (item.inventory) {
    return `库存 ${item.inventory.remaining}/${item.inventory.total} ${item.inventory.unit}`;
  }
  return `${item.quantity} ${item.unit}`;
}

/** 回收站彻底删除的二次确认文案（不可恢复与照片一并清理）。 */
export function purgeWarning(item: ItemSummaryDTO): string {
  return `彻底删除「${item.name}」后不可恢复，照片与关联记录也会一并清理。`;
}

/** 物品列表写失败的可读原因；409 表示版本冲突，需要刷新后重试。 */
export function describeItemListError(error: unknown, action: "move" | "restore" | "purge"): string {
  if (isAppError(error)) {
    if (error.status === 403) return "当前角色没有执行该操作的权限。";
    if (error.status === 404) return "物品已经不在列表里，刷新后重试。";
    if (error.status === 409) return "物品刚被其他成员修改，已重新加载最新版本，请再试一次。";
    if (error.status === 422) return error.title || "填写内容不合法，请检查后再试。";
    return error.title || "操作失败，请稍后重试。";
  }
  if (error instanceof Error && error.message) return error.message;
  return action === "move" ? "移动失败，请稍后重试。" : "操作失败，请稍后重试。";
}
