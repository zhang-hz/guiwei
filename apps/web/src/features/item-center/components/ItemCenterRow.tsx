/**
 * 物品中心的列表行与空态。
 *
 * 职责：把物品摘要投影为一行（主图/名称/分类路径/位置/数量/状态徽标），整行进入详情；
 * 空态区分「无物品」与「筛选无结果」并给一个行动。
 *
 * 边界：只展示服务端摘要字段（`ItemSummaryDTO` 不含标签/到期/借出明细，不虚构）；
 * 位置文案来自位置树投影（`itemLocationText`）；不处理选择/批量（物品中心不做批量）。
 */
import type { ItemSummaryDTO } from "@guiwei/shared";
import type { LocationTreeResponse } from "@guiwei/shared";

import { Badge, ListRow } from "../../../components/layout";
import { Button } from "../../../components/ui";
import { Icon } from "../../../lib/icons";
import { itemLocationText, itemQuantityText, primaryPhoto } from "../../item/model";
import { ITEM_STATUS_LABELS } from "../../item/model";
import "../item-center.css";

export interface ItemCenterRowProps {
  item: ItemSummaryDTO;
  tree: LocationTreeResponse | undefined;
  onOpen: () => void;
}

/** 主图缩略（缺失时用 box 图标占位，不做假图）。 */
function Thumb({ item }: { item: ItemSummaryDTO }) {
  const photo = primaryPhoto(item.photos);
  if (photo) {
    return <img className="item-center-row__thumb" src={photo.thumbUrl || photo.url} alt="" loading="lazy" />;
  }
  return (
    <span className="item-center-row__thumb item-center-row__thumb--empty" aria-hidden="true">
      <Icon name="box" size={16} strokeWidth={1.8} />
    </span>
  );
}

/** 物品中心行。 */
export function ItemCenterRow({ item, tree, onOpen }: ItemCenterRowProps) {
  const location = itemLocationText(item, tree);
  const statusLabel = ITEM_STATUS_LABELS[item.status] ?? item.status;
  const low = item.inventory?.low ?? false;
  // 只补列表里没有独立列的信息；状态与数量已在尾列展示，不重复。
  const tags: string[] = [];
  if (item.isFavorite) tags.push("收藏");
  if (low) tags.push("低库存");

  return (
    <ListRow
      className="item-center-row"
      leading={<Thumb item={item} />}
      trailing={
        <span className="item-center-row__meta">
          <span className="item-center-row__qty">{itemQuantityText(item)}</span>
          <Badge tone={statusTone(item)}>{statusLabel}</Badge>
        </span>
      }
      testId={`item-center-row-${item.id}`}
      data-status={item.status}
      role="button"
      tabIndex={0}
      aria-label={`${item.name}，${statusLabel}，${location}`}
      onClick={onOpen}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onOpen();
        }
      }}
    >
      <span className="item-center-row__body">
        <span className="item-center-row__title u-clamp-1">{item.name}</span>
        <span className="item-center-row__caption u-clamp-1" title={`${item.categoryPath ?? "未分类"} · ${location}`}>
          {item.categoryPath ?? "未分类"} · {location}
        </span>
        {tags.length > 0 && (
          <span className="item-center-row__badges">
            {tags.map((tag) => (
              <span key={tag} className="item-center-row__badge">
                {tag}
              </span>
            ))}
          </span>
        )}
      </span>
    </ListRow>
  );
}

/** 状态徽标色调（只表达语义，不新增状态词）。 */
function statusTone(item: ItemSummaryDTO): "neutral" | "success" | "warning" | "danger" | "accent" {
  switch (item.status) {
    case "stored":
      return "success";
    case "lent":
      return "warning";
    case "lost":
      return "danger";
    case "wishlist":
      return "accent";
    default:
      return "neutral";
  }
}

/** 空态：区分无物品与筛选无结果。 */
export function ItemCenterEmpty({
  filtersActive,
  onClearFilters,
  onAdd,
  canAdd,
}: {
  filtersActive: boolean;
  onClearFilters: () => void;
  onAdd: () => void;
  canAdd: boolean;
}) {
  return (
    <div className="item-center-empty" data-testid="item-center-empty">
      <span className="item-center-empty__icon" aria-hidden="true">
        <Icon name="box" size={26} strokeWidth={1.6} />
      </span>
      <h2 className="item-center-empty__title">{filtersActive ? "没有符合条件的物品" : "还没有物品"}</h2>
      <p className="item-center-empty__caption">
        {filtersActive
          ? "换个关键词或清除筛选再看；也可以直接浏览全部物品。"
          : "添加第一件物品后，就能在这里按房间、分类、标签和状态浏览。"}
      </p>
      <div className="item-center-empty__actions">
        {filtersActive ? (
          <Button variant="primary" size="sm" onClick={onClearFilters} testId="item-center-clear-empty">
            清除筛选
          </Button>
        ) : (
          canAdd && (
            <Button variant="primary" size="sm" onClick={onAdd} testId="item-center-add-empty">
              添加物品
            </Button>
          )
        )}
      </div>
    </div>
  );
}
