/**
 * 物品详情的扩展信息区（独立组件，不依赖 `screens/ItemDetail`）。
 *
 * 职责：把物品的全部字段按「核心信息 / 属性 / 批次 / 记录」分组展示，并为每组提供
 * 折叠能力；分组标题与顺序由本组件固定，页面只决定插在信息架构的哪一段。
 *
 * 信息完整性：缺失字段渲染「—」，不隐藏行——详情页是物品事实的唯一全集，
 * 用户需要能区分「没有填写」与「页面没有这个字段」。
 *
 * 集成边界：
 * - 位置主卡由详情页 `ItemPlacementSummary` 承担；本组件的 `locationText` 仅为
 *   旧调用方保留（详情页不再传入，避免同一位置事实出现两处）；
 * - 历史列表由详情页底部历史区承担；`history` 插槽仅为旧调用方保留；
 * - 批次列表在库存型物品上由 `InventoryPanel` 展示（同一事实只出现一次），
 *   页面用 `showLots={false}` 关闭本组；无库存但有批次时仍在这里展示并保留管理入口。
 */
import type { ReactNode } from "react";
import type { ItemDTO } from "@guiwei/shared";

import { CardSection, SettingsRow } from "../../../components/layout";
import {
  itemDetailInfoGroups,
  itemCoreInfoRows,
  itemAttributeRows,
  type ItemInfoRow,
} from "../item-info";
import styles from "../../../components/screens/ItemInfo.module.css";
import "../item-info.css";

export interface ItemInfoSectionProps {
  /** 物品详情 DTO（manufacturer/modelName 为可选字段，旧响应按缺失处理）。 */
  item: ItemDTO;
  /** 已解析的位置文案；仅旧调用方使用，详情页已由位置卡承担。 */
  locationText?: string | null;
  /** 历史区内容（旧调用方使用）；详情页历史在页面底部独立区块。 */
  history?: ReactNode;
  /** 批次区尾部动作（如「管理批次」）；不传时不渲染。 */
  lotsAction?: ReactNode;
  /** 是否在信息区展示批次组；库存型物品由库存面板展示，页面传 false。 */
  showLots?: boolean;
  /** 家庭时区（记录时间的唯一格式化依据）；缺省用浏览器时区。 */
  timeZone?: string;
  /** 是否把各组做成可折叠卡片；默认折叠，信息区仍完整可达。 */
  collapsible?: boolean;
  className?: string;
}

/** 折叠态摘要：只列该组最常用的字段名，帮助用户判断是否展开。 */
function groupSummary(rows: readonly ItemInfoRow[], fallback: string): string {
  const labels = rows
    .filter((row) => row.value !== "—")
    .slice(0, 3)
    .map((row) => row.label);
  return labels.length > 0 ? labels.join(" / ") : fallback;
}

/** 渲染一组只读信息行；行原语固定 SettingsRow（标签左、值右、空值—）。 */
function InfoRows({ rows }: { rows: readonly ItemInfoRow[] }) {
  return (
    <>
      {rows.map((row) => (
        <SettingsRow
          key={row.key}
          density="compact"
          label={row.label}
          value={
            row.swatch ? (
              <span className="item-info-color">
                <span
                  className={`${styles.colorSwatch} item-info-color__swatch`}
                  style={{ background: row.swatch }}
                  aria-hidden="true"
                />
                {row.value}
              </span>
            ) : (
              row.value
            )
          }
        />
      ))}
    </>
  );
}

/** 物品详情信息区（核心 / 属性 / 批次 / 记录四组）。 */
export function ItemInfoSection({
  item,
  locationText,
  history,
  lotsAction,
  showLots = true,
  timeZone,
  collapsible = true,
  className,
}: ItemInfoSectionProps) {
  // 新分组函数覆盖全部字段（含空值「—」）；旧行函数仅用于批次/位置/历史的兼容槽。
  const groups = itemDetailInfoGroups(item, { timeZone });
  const hasTags = item.tags.length > 0;
  const location = locationText?.trim() ?? "";
  const lots = showLots ? item.lots : [];

  return (
    <div className={className ? `item-info-section ${className}` : "item-info-section"} data-testid="item-info-section">
      <CardSection
        title="核心信息"
        testId="item-core-info"
        density="compact"
        collapsible={collapsible}
        defaultOpen
        summary={groupSummary(groups.core, "分类 / 品牌 / 价格 / 条码")}
      >
        <InfoRows rows={groups.core} />
      </CardSection>

      <CardSection
        title="属性"
        testId="item-attributes"
        density="compact"
        collapsible={collapsible}
        defaultOpen
        summary={groupSummary(groups.attributes, "颜色 / 尺寸 / 规格 / 包装")}
      >
        <InfoRows rows={groups.attributes} />
        <div className="item-info-tags" data-testid="item-info-tags">
          <span className="item-info-tags__label">标签</span>
          {hasTags ? (
            item.tags.map((tag) => (
              <span key={tag.id} className="chip">
                {tag.name ?? tag.id}
              </span>
            ))
          ) : (
            <span className="item-info-tags__empty">—</span>
          )}
        </div>
      </CardSection>

      <CardSection
        title="记录"
        testId="item-record-info"
        density="compact"
        collapsible={collapsible}
        defaultOpen={false}
        summary={groupSummary(groups.record, "数量 / 添加时间 / 备注")}
      >
        <InfoRows rows={groups.record} />
      </CardSection>

      {lots.length > 0 && (
        <CardSection title="批次" testId="item-lots-info" density="compact">
          {lotsAction}
          <div className="item-info-lots">
            {lots.map((lot, index) => (
              <div className={`${styles.lot} item-info-lot`} key={lot.id}>
                <span className={styles.lotTitle}>{lot.batchNo || `批次 ${index + 1}`}</span>
                <span className={`${styles.lotMeta} item-info-lot__meta`}>
                  <span>
                    剩余 {lot.quantity} {item.unit}
                  </span>
                  {lot.expiresAt && <span>到期 {lot.expiresAt}</span>}
                  {lot.note && <span>{lot.note}</span>}
                </span>
              </div>
            ))}
          </div>
        </CardSection>
      )}

      {location.length > 0 && (
        <CardSection title="位置" testId="item-location-info" density="compact">
          <SettingsRow label="当前位置" value={location} />
        </CardSection>
      )}

      {history !== undefined && history !== null && (
        <CardSection title="历史" testId="item-info-history" density="compact">
          <div className="item-info-history">{history}</div>
        </CardSection>
      )}
    </div>
  );
}

/** 旧行函数的再导出：保持既有调用方契约（详情页已改用 `itemDetailInfoGroups`）。 */
export { itemCoreInfoRows, itemAttributeRows };
