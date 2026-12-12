/**
 * 物品详情历史区：最底部、默认折叠的事件列表（含分页与空态）。
 *
 * 职责：把 `GET /items/:id/history` 的事件按「动作 + 时间 + 操作者」结构渲染；
 * 默认折叠，避免低频信息占据首屏与主任务路径，但数据仍可一条一条展开/分页查看。
 *
 * 边界：
 * - 不发起查询：分页游标与 refetch 由页面 `useItemHistoryQuery` 持有后传入；
 * - 不解释「为什么折叠」或架构语义（空态只给一句事实）；
 * - 不改写事件字段：动作名来自 `HISTORY_EVENT_LABELS`，时间统一走家庭时区。
 */
import type { ItemHistoryEvent } from "@guiwei/shared";

import { CardSection } from "../../../components/layout";
import { Button } from "../../../components/ui";
import { Icon, type IconName } from "../../../lib/icons";
import { formatDateTime } from "../../../lib/datetime";
import { HISTORY_EVENT_LABELS } from "../model";
import "../item-actions.css";

/** 事件类型 → 行首图标；未收录事件用通用历史图标，不隐藏。 */
const EVENT_ICONS: Readonly<Record<string, IconName>> = {
  created: "plus",
  updated: "pencil",
  moved: "move",
  status_changed: "tag",
  split: "layers",
  favorite: "star",
  deleted: "trash",
  restored: "history",
  returned: "arrowRight",
  model_changed: "cube",
  inventory_changed: "box",
  lot_changed: "box",
};

export interface ItemHistorySectionProps {
  /** 已扁平化的事件（按时间倒序）。 */
  events: readonly ItemHistoryEvent[];
  /** 是否还有更早记录（游标分页）。 */
  hasMore: boolean;
  /** 加载更早记录中。 */
  loadingMore: boolean;
  /** 加载更早记录。 */
  onLoadMore: () => void;
  /** 家庭时区（记录时间唯一格式依据）。 */
  timeZone?: string;
}

/** 物品历史区（默认折叠）。 */
export function ItemHistorySection({
  events,
  hasMore,
  loadingMore,
  onLoadMore,
  timeZone,
}: ItemHistorySectionProps) {
  return (
    <CardSection
      title="历史"
      testId="item-history-section"
      density="compact"
      collapsible
      defaultOpen={false}
      summary={events.length > 0 ? `${events.length} 条记录` : "还没有记录"}
    >
      <div className="item-history" data-testid="item-history">
        {events.length === 0 && (
          <div className="item-history__empty">
            <Icon name="history" size={16} strokeWidth={1.9} />
            <span>还没有历史记录。创建、移动、状态与库存变化会记录在这里。</span>
          </div>
        )}

        {events.map((event) => (
          <div className="item-history__row" key={event.id} data-event={event.type}>
            <span className="item-history__icon" aria-hidden="true">
              <Icon name={EVENT_ICONS[event.type] ?? "history"} size={16} strokeWidth={1.9} />
            </span>
            <span className="item-history__body">
              <span className="item-history__title">
                {HISTORY_EVENT_LABELS[event.type] ?? event.type}
              </span>
              <span className="item-history__meta">
                {formatDateTime(event.at, timeZone)}
                {event.actor ? ` · ${event.actor.displayName}` : ""}
              </span>
            </span>
          </div>
        ))}

        {hasMore && (
          <div className="item-history__more">
            <Button
              variant="ghost"
              size="sm"
              loading={loadingMore}
              loadingLabel="加载中…"
              onClick={onLoadMore}
              testId="item-history-more"
            >
              加载更早记录
            </Button>
          </div>
        )}
      </div>
    </CardSection>
  );
}
