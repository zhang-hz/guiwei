/**
 * 共享桌面筛选栏：搜索 + 下拉/chips 筛选 + 生效筛选 + 排序 + 计数 + 唯一的清除入口 + 视图动作插槽。
 *
 * 约束：
 * - 完全受控：搜索框输入值由视图持有并在提交时写 URL（回车或点「搜索」）；
 *   筛选/排序变化立即回调，视图负责 URL 与游标栈重置。
 * - 生效筛选展示为可移除 chips：默认从各筛选维度的当前值派生，视图也可用
 *   `activeFilters` 显式提供（搜索词、URL 深链筛选等）。无生效筛选时「清除筛选」隐藏，
 *   全栏只保留这一个全量清除入口。
 * - 控件描边消费 `--field-border`（对比度 ≥3:1），focus 态消费 accent 环；
 *   视觉组合共享原语（`Button`、`.chip`）与组件私有 Module（FilterBar.module.css）。
 * - 批量条是独立插槽而不是内部状态：批量选择由视图持有，筛选栏只决定它出现在筛选行下方。
 * - 不提供「按已加载行客户端过滤」能力：筛选一律走服务端，避免两套筛选语义。
 */
import type { ReactNode } from "react";

import { Icon } from "../../lib/icons";
import { Button } from "../ui";
import styles from "./FilterBar.module.css";

/** 单个筛选项。 */
export interface FilterBarOption {
  value: string;
  label: string;
  /** 可选的条目计数（服务端给出时展示）。 */
  count?: number;
}

/** 一个筛选维度：下拉或平铺 chips。 */
export interface FilterBarFilter {
  /** 锚点后缀：`admin-filter-<id>`。 */
  id: string;
  label: string;
  /** 当前值；`""` 表示「全部」。 */
  value: string;
  options: readonly FilterBarOption[];
  onChange: (value: string) => void;
  /** 默认 select；chips 适合 2–5 个快捷筛选。 */
  variant?: "select" | "chips";
  disabled?: boolean;
  /** 禁用原因（tooltip），只禁用不隐藏。 */
  disabledReason?: string;
}

/** 排序维度。 */
export interface FilterBarSort {
  /** 当前排序字段。 */
  value: string;
  options: readonly FilterBarOption[];
  onChange: (value: string) => void;
  /** 控件前的标签，默认「排序」。 */
  label?: string;
}

/** 搜索框（受控）。 */
export interface FilterBarSearch {
  value: string;
  onChange: (value: string) => void;
  /** 回车或点击搜索按钮时提交；视图据此写 URL 并重置游标。 */
  onSubmit?: () => void;
  placeholder?: string;
  label?: string;
  /** 提交按钮文案；传 `""` 隐藏按钮（仍然回车提交）。 */
  submitLabel?: string;
}

/** 结果计数。 */
export interface FilterBarCount {
  /** 筛选后总数（服务端 total）。 */
  total: number;
  /** 已加载行数。 */
  loaded?: number;
  /** 覆盖默认文案「筛选结果 N 件」。 */
  label?: string;
}

/** 生效筛选的可移除 chip；视图显式提供时覆盖从 `filters` 自动派生的展示。 */
export interface FilterBarActiveFilter {
  /** 稳定标识：锚点后缀 `admin-filter-active-<id>`。 */
  id: string;
  /** 展示文案（建议含维度名与当前值，如「房间：书房」）。 */
  label: string;
  /** 移除该筛选项：视图写 URL、重置游标并刷新查询。 */
  onRemove: () => void;
}

/** 筛选栏属性。 */
export interface FilterBarProps {
  search?: FilterBarSearch;
  filters?: readonly FilterBarFilter[];
  sort?: FilterBarSort;
  count?: FilterBarCount;
  /**
   * 生效筛选展示；不传时从 `filters` 当前值自动派生（非默认值才展示）。
   * 视图需要展示搜索词或 URL 深链产生的筛选时显式传入。
   */
  activeFilters?: readonly FilterBarActiveFilter[];
  /**
   * 是否处于筛选态，控制「清除筛选」显隐；不传时按生效筛选、搜索词与
   * `resetDisabled === false` 推导（现有调用点的 `resetDisabled` 都表达「无筛选」）。
   */
  hasActiveFilters?: boolean;
  onReset?: () => void;
  resetDisabled?: boolean;
  /** 数据同步中（保留旧结果并提示）。 */
  loading?: boolean;
  /** 右侧视图动作（导出、新建等）。 */
  actions?: ReactNode;
  /** 排序左侧的额外控件（密度等），由壳层或视图提供。 */
  tools?: ReactNode;
  /** 批量条插槽：渲染在筛选行下方，不覆盖结果。 */
  batchBar?: ReactNode;
  testId?: string;
  ariaLabel?: string;
}

function filterLabelText(filter: FilterBarFilter): string {
  const current = filter.options.find((option) => option.value === filter.value);
  return current?.label ?? filter.label;
}

/** 桌面筛选栏。 */
export function FilterBar({
  search,
  filters,
  sort,
  count,
  activeFilters,
  hasActiveFilters,
  onReset,
  resetDisabled,
  loading = false,
  actions,
  tools,
  batchBar,
  testId = "admin-filterbar",
  ariaLabel = "筛选与排序",
}: FilterBarProps) {
  const countText =
    count?.label ??
    (count
      ? `筛选结果 ${count.total}${count.loaded !== undefined ? ` · 已加载 ${count.loaded}` : ""} 件`
      : null);

  // 未显式提供生效筛选时，从各筛选维度的当前值自动派生；默认值（""）不产生 chip。
  const derivedActiveFilters: FilterBarActiveFilter[] = (filters ?? []).flatMap((filter) => {
    if (filter.value === "") return [];
    const current = filter.options.find((option) => option.value === filter.value);
    return [
      {
        id: filter.id,
        label: `${filter.label}：${current?.label ?? filter.value}`,
        onRemove: () => filter.onChange(""),
      },
    ];
  });
  const shownActiveFilters = activeFilters ?? derivedActiveFilters;
  // 现有调用点用 `resetDisabled` 表达「无筛选」；把它作为判定信号之一，避免深链筛选被隐藏。
  const hasActive =
    hasActiveFilters ??
    (shownActiveFilters.length > 0 ||
      Boolean(search?.value.trim()) ||
      resetDisabled === false);

  return (
    <div className={styles.root} data-testid={testId} data-loading={loading ? "1" : undefined}>
      <div className={styles.row} role="search" aria-label={ariaLabel}>
        {search && (
          <div className={styles.searchWrap} data-testid="admin-toolbar-search">
            <label className={styles.search}>
              <Icon name="search" size={14} strokeWidth={2} className={styles.searchIcon} />
              <input
                type="search"
                className={styles.searchInput}
                value={search.value}
                placeholder={search.placeholder ?? "搜索…"}
                aria-label={search.label ?? "搜索"}
                data-testid="admin-filter-search"
                data-admin-search-input
                onChange={(event) => search.onChange(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    search.onSubmit?.();
                  }
                  if (event.key === "Escape") {
                    // 搜索框内的 Esc 只清空输入，不冒泡到全局分层关闭。
                    event.stopPropagation();
                  }
                }}
              />
            </label>
            {search.submitLabel !== "" && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => search.onSubmit?.()}
                testId="admin-filter-submit"
              >
                {search.submitLabel ?? "搜索"}
              </Button>
            )}
          </div>
        )}

        {filters?.map((filter) => (
          <div
            className={styles.control}
            key={filter.id}
            data-testid={`admin-toolbar-filter-${filter.id}`}
          >
            {filter.variant === "chips" ? (
              <>
                <span className={styles.label}>{filter.label}</span>
                <div className={styles.chips} role="group" aria-label={filter.label}>
                  {filter.options.map((option) => {
                    const active = option.value === filter.value;
                    return (
                      <button
                        type="button"
                        key={option.value}
                        className={`chip ${styles.chip}`}
                        aria-pressed={active}
                        disabled={filter.disabled}
                        title={filter.disabled ? filter.disabledReason : undefined}
                        onClick={() => filter.onChange(option.value)}
                        data-testid={`admin-filter-${filter.id}-${option.value || "all"}`}
                      >
                        {option.label}
                        {option.count !== undefined ? ` · ${option.count}` : ""}
                      </button>
                    );
                  })}
                </div>
              </>
            ) : (
              <>
                <span className={styles.label}>{filter.label}</span>
                <select
                  className={styles.select}
                  value={filter.value}
                  aria-label={`${filter.label}：${filterLabelText(filter)}`}
                  disabled={filter.disabled}
                  title={filter.disabled ? filter.disabledReason : undefined}
                  onChange={(event) => filter.onChange(event.target.value)}
                  data-testid={`admin-filter-${filter.id}`}
                >
                  {filter.options.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.count !== undefined ? `${option.label}（${option.count}）` : option.label}
                    </option>
                  ))}
                </select>
              </>
            )}
          </div>
        ))}

        {sort && (
          <div className={styles.control} data-testid="admin-toolbar-sort">
            <span className={styles.label}>{sort.label ?? "排序"}</span>
            <select
              className={styles.select}
              value={sort.value}
              aria-label={sort.label ?? "排序"}
              onChange={(event) => sort.onChange(event.target.value)}
              data-testid="admin-sort"
            >
              {sort.options.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>
        )}

        {tools}

        {onReset && hasActive && (
          // 全台唯一「清除筛选」入口：生效筛选各自的可移除 chip 只移除单项，不重复提供第二个全量清除。
          <Button
            variant="ghost"
            size="sm"
            onClick={onReset}
            disabled={resetDisabled}
            testId="admin-filter-clear"
          >
            清除筛选
          </Button>
        )}

        <div className={styles.spacer} aria-hidden="true" />

        {loading && (
          <span className={styles.syncing} role="status" data-testid="admin-filter-syncing">
            同步中…
          </span>
        )}

        {countText && (
          <span
            className={styles.count}
            data-testid="admin-filter-count"
            aria-live="polite"
          >
            {countText}
          </span>
        )}

        {actions && (
          <div className={styles.actions} data-testid="admin-toolbar-primary">
            {actions}
          </div>
        )}
      </div>

      {shownActiveFilters.length > 0 && (
        <div
          className={styles.activeRow}
          role="group"
          aria-label="生效筛选"
          data-testid="admin-filter-active"
        >
          <span className={styles.label}>生效筛选</span>
          {shownActiveFilters.map((filter) => (
            <button
              key={filter.id}
              type="button"
              className={`chip ${styles.activeChip}`}
              title={`移除筛选：${filter.label}`}
              aria-label={`移除筛选：${filter.label}`}
              onClick={filter.onRemove}
              data-testid={`admin-filter-active-${filter.id}`}
            >
              {filter.label}
              <Icon name="close" size={11} strokeWidth={2.2} className={styles.activeChipIcon} />
            </button>
          ))}
        </div>
      )}

      {batchBar && <div className={styles.batch}>{batchBar}</div>}
    </div>
  );
}
