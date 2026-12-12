/**
 * 物品表格列定义与单元格渲染。
 *
 * 拆出原因：视图文件同时承担 URL 状态、批量、导出与 Inspector 编排，已接近单文件上限；
 * 列布局元数据在 `items-model.ts`（可单测），本文件只把渲染器与元数据组合成 DataTable 列。
 */
import type { ReactNode } from "react";
import type { ItemSummaryDTO } from "@guiwei/shared";

import type { DataTableColumn } from "../../../components/desktop/DataTable";
import { TableRowAction } from "../../../components/ui";
import { Badge } from "../../../components/layout";
import { Icon } from "../../../lib/icons";
import {
  ITEMS_COLUMN_META,
  categoryLeaf,
  formatUpdatedAt,
  itemNameMeta,
  itemStatusBadge,
  itemStockView,
  itemThumbUrl,
  resolveItemLocation,
  type ItemsColumnId,
  type LocationIndex,
} from "./items-model";
import styles from "../../../components/screens/AdminItems.module.css";

/** 名称单元：缩略图（缺失时 clay 图标占位）+ 名称 + 分类副行。 */
function NameCell({ item }: { item: ItemSummaryDTO }) {
  const thumb = itemThumbUrl(item);
  return (
    <span className="adm-itemcell">
      {thumb ? (
        <img className={styles.thumb} src={thumb} alt="" loading="lazy" />
      ) : (
        <span className={styles.thumb} data-empty="1" aria-hidden="true">
          <Icon name="box" size={14} strokeWidth={1.8} />
        </span>
      )}
      <span className="adm-itemcell__text">
        <span className={styles.name}>{item.name}</span>
        <span className={styles.meta}>{itemNameMeta(item)}</span>
      </span>
    </span>
  );
}

/** 位置单元：主行「房间 · 柜子」，副行「格位 · 收纳盒」；待归位/已删除显式标注。 */
function LocationCell({ item, index }: { item: ItemSummaryDTO; index: LocationIndex | undefined }) {
  const location = resolveItemLocation(item, index);
  return (
    <span className="adm-loc">
      <span className={styles.locMain} data-missing={location.missing ? "1" : undefined}>
        {location.primary}
      </span>
      <span className={styles.locSub}>{location.secondary}</span>
    </span>
  );
}

/** 库存单元：库存型给进度条与补货徽标，非库存型只展示数量。 */
function StockCell({ item }: { item: ItemSummaryDTO }) {
  const stock = itemStockView(item);
  if (stock.kind === "quantity") {
    return (
      <span className={styles.qty}>
        <b>{stock.quantity}</b> {stock.unit}
      </span>
    );
  }
  return (
    <span className="adm-stockcell">
      <span className={styles.stockTop}>
        <b>{stock.remaining}</b>
        <span>
          / {stock.total} {stock.unit}
        </span>
        {stock.low && <Badge tone="danger">补货</Badge>}
      </span>
      <span className={styles.cellTrack} aria-hidden="true">
        <span
          className={styles.cellFill}
          data-low={stock.low ? "1" : undefined}
          style={{ width: `${stock.percent}%` }}
        />
      </span>
    </span>
  );
}

/** 单个单元格渲染器。 */
function renderCell(
  id: ItemsColumnId,
  item: ItemSummaryDTO,
  index: LocationIndex | undefined,
): ReactNode {
  switch (id) {
    case "name":
      return <NameCell item={item} />;
    case "category":
      return <Badge>{categoryLeaf(item.categoryPath)}</Badge>;
    case "location":
      return <LocationCell item={item} index={index} />;
    case "stock":
      return <StockCell item={item} />;
    case "status": {
      // 徽标统一 Badge：tone 只表达语义，不再使用原生 badge 类（同表两种徽标实现）。
      const status = itemStatusBadge(item.status);
      return (
        <Badge tone={badgeToneOf(status.tone)} testId={`admin-item-status-${item.id}`}>
          {status.label}
        </Badge>
      );
    }
    case "updatedAt":
      return <span className="adm-muted">{formatUpdatedAt(item.updatedAt)}</span>;
  }
}

/** 物品状态色调（旧视图模型词汇）→ 共享 Badge 色调。 */
function badgeToneOf(tone: "ok" | "warn" | "danger" | "muted" | "accent"): "success" | "warning" | "danger" | "neutral" | "accent" {
  switch (tone) {
    case "ok":
      return "success";
    case "warn":
      return "warning";
    case "danger":
      return "danger";
    case "accent":
      return "accent";
    default:
      return "neutral";
  }
}

/** 行内动作回调：打开行菜单（编辑/移动/回收站）或回收站视图的恢复。 */
export interface ItemsColumnActions {
  /** 打开行菜单（位置取点击点，便于浮层不遮挡操作列）。 */
  onMenu: (item: ItemSummaryDTO, position: { x: number; y: number }) => void;
  /** 回收站视图：恢复物品。 */
  onRestore?: (item: ItemSummaryDTO) => void;
  /** 写操作被禁用的原因；提供时行内动作禁用并说明。 */
  disabledReason?: string | null;
}

/** 组合列定义：布局来自元数据，渲染器按列 id 分派。 */
export function buildItemsColumns(
  locationIndex: LocationIndex | undefined,
  actions: ItemsColumnActions,
): DataTableColumn<ItemSummaryDTO>[] {
  return ITEMS_COLUMN_META.map((meta) => ({
    ...meta,
    ...(meta.id === "actions" ? { pin: "right" as const } : {}),
    render: (item: ItemSummaryDTO) =>
      meta.id === "actions" ? (
        actions.onRestore ? (
          <TableRowAction
            tone="primary"
            disabled={Boolean(actions.disabledReason)}
            title={actions.disabledReason ?? `恢复「${item.name}」`}
            onClick={() => actions.onRestore?.(item)}
            testId={`admin-item-restore-${item.id}`}
          >
            恢复
          </TableRowAction>
        ) : (
          <TableRowAction
            disabled={Boolean(actions.disabledReason)}
            title={actions.disabledReason ?? `打开「${item.name}」操作菜单`}
            onClick={(event) => {
              // 点击点作为菜单锚点：菜单向上/向左自动避让，避免超出视口。
              actions.onMenu(item, { x: event.clientX, y: event.clientY });
            }}
            testId={`admin-item-menu-${item.id}`}
          >
            更多
          </TableRowAction>
        )
      ) : (
        renderCell(meta.id, item, locationIndex)
      ),
  }));
}
