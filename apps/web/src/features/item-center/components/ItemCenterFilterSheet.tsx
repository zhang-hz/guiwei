/**
 * 物品中心筛选面板（移动端 Sheet）。
 *
 * 职责：房间 / 分类 / 标签 / 状态 / 排序 / 每页筛选与清除；筛选变化即写回 URL（页面持有状态）。
 * 边界：分类/标签选项来自服务端目录（无假数据）；房间来自位置树；不提供管理目录的写操作
 * （入口交给 `TaxonomyManagerSheet`）。触发按钮文案与计数由页面工具栏承担。
 */
import type { ItemStatus } from "@guiwei/shared";
import type { LocationTreeResponse } from "@guiwei/shared";

import { FormField } from "../../../components/layout";
import { Sheet } from "../../../components/layout/Sheet";
import { Button } from "../../../components/ui";
import { useCategoriesQuery, useTagsQuery } from "../../taxonomy/queries";
import {
  ITEM_CENTER_LIMITS,
  ITEM_CENTER_SORT_OPTIONS,
  ITEM_CENTER_STATUS_OPTIONS,
  hasCenterFilters,
  type ItemCenterSort,
  type ItemCenterState,
} from "../model";
import "../item-center.css";

export interface ItemCenterFilterSheetProps {
  open: boolean;
  state: ItemCenterState;
  tree: LocationTreeResponse | undefined;
  onClose: () => void;
  onFiltersChange: (patch: {
    roomId?: string | null;
    categoryId?: string | null;
    tagId?: string | null;
    status?: ItemStatus | null;
  }) => void;
  onSortChange: (sort: ItemCenterSort) => void;
  onLimitChange: (limit: number) => void;
  onClear: () => void;
}

/** 筛选面板。 */
export function ItemCenterFilterSheet({
  open,
  state,
  tree,
  onClose,
  onFiltersChange,
  onSortChange,
  onLimitChange,
  onClear,
}: ItemCenterFilterSheetProps) {
  const categories = useCategoriesQuery(open);
  const tags = useTagsQuery(open);
  const rooms = tree?.rooms ?? [];
  const activeCount = [
    state.roomId,
    state.categoryId,
    state.tagId,
    state.status,
  ].filter(Boolean).length;

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="筛选物品"
      subtitle={activeCount > 0 ? `已启用 ${activeCount} 个筛选` : "按房间、分类、标签与状态缩小范围"}
      detent="large"
      testId="item-center-filters"
      footer={
        <div className="item-center-filters__footer">
          <Button variant="ghost" size="sm" onClick={onClear} disabled={!hasCenterFilters(state)} testId="item-center-filters-clear">
            清除筛选
          </Button>
          <Button variant="primary" size="sm" onClick={onClose} testId="item-center-filters-done">
            查看结果
          </Button>
        </div>
      }
    >
      <div className="item-center-filters" data-testid="item-center-filter-form">
        <FormField label="房间" htmlFor="item-center-room">
          <select
            id="item-center-room"
            className="form-input"
            value={state.roomId ?? ""}
            onChange={(event) => onFiltersChange({ roomId: event.target.value || null })}
            data-testid="item-center-room-select"
          >
            <option value="">全部房间</option>
            {rooms.map((room) => (
              <option key={room.id} value={room.id}>
                {room.name}
              </option>
            ))}
          </select>
        </FormField>

        <FormField label="分类" htmlFor="item-center-category">
          <select
            id="item-center-category"
            className="form-input"
            value={state.categoryId ?? ""}
            onChange={(event) => onFiltersChange({ categoryId: event.target.value || null })}
            data-testid="item-center-category-select"
          >
            <option value="">全部分类</option>
            {(categories.data?.items ?? []).map((category) => (
              <option key={category.id} value={category.id}>
                {category.path}
              </option>
            ))}
          </select>
        </FormField>

        <FormField label="标签" htmlFor="item-center-tag">
          <select
            id="item-center-tag"
            className="form-input"
            value={state.tagId ?? ""}
            onChange={(event) => onFiltersChange({ tagId: event.target.value || null })}
            data-testid="item-center-tag-select"
          >
            <option value="">全部标签</option>
            {(tags.data?.items ?? []).map((tag) => (
              <option key={tag.id} value={tag.id}>
                {tag.name}
              </option>
            ))}
          </select>
        </FormField>

        <FormField label="状态" htmlFor="item-center-status">
          <select
            id="item-center-status"
            className="form-input"
            value={state.status ?? ""}
            onChange={(event) => onFiltersChange({ status: (event.target.value || null) as ItemStatus | null })}
            data-testid="item-center-status-select"
          >
            <option value="">全部状态</option>
            {ITEM_CENTER_STATUS_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </FormField>

        <div className="item-center-filters__row">
          <FormField label="排序" htmlFor="item-center-sort">
            <select
              id="item-center-sort"
              className="form-input"
              value={state.sort}
              onChange={(event) => onSortChange(event.target.value as ItemCenterSort)}
              data-testid="item-center-sort-select"
            >
              {ITEM_CENTER_SORT_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </FormField>
          <FormField label="每页" htmlFor="item-center-limit">
            <select
              id="item-center-limit"
              className="form-input"
              value={String(state.limit)}
              onChange={(event) => onLimitChange(Number(event.target.value))}
              data-testid="item-center-limit-select"
            >
              {ITEM_CENTER_LIMITS.map((limit) => (
                <option key={limit} value={limit}>
                  {limit} 条
                </option>
              ))}
            </select>
          </FormField>
        </div>
      </div>
    </Sheet>
  );
}
