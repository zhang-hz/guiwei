/**
 * BatchEntityList：批量打印页的实体选择列表（行状态/预检逐行结果/分页加载）。
 *
 * 职责：按行渲染可选性、类型与模板一致性原因、预检 needsAdjust/skipped 原因、
 * 预检警告（标签渲染类，仅本页内联）与缩略图；全选/取消全选受父级 100 上限与页面数据约束。
 *
 * 边界：
 * - 不做查询与选择状态（父级持有 `selected`）；只上报 toggle 回调；
 * - 不在错误/空态伪造可打印列表：加载失败给错误态与重试，空列表给筛选建议。
 *
 * 依赖方向：本模块 → 共享 DTO、labels/model 纯函数、BatchThumb 与共享 ui；
 * 禁止依赖数据层实现（列表数据由父级注入）。
 */
import type {
  BatchPreflightResponse,
  LabelEntityView,
  LabelLocationPrint,
  LabelTemplateView,
} from "@guiwei/shared";

import { describeLabelError, PRINT_STATE_TITLE, stripSentenceEnd } from "../../codes/model";
import {
  batchRowDisabledReason,
  batchRowTemplateMismatch,
  entityNoun,
  isSelectableEntity,
  warningTexts,
} from "../model";
import styles from "./labels-batch.module.css";
import centerStyles from "./labels-center.module.css";
import feedbackStyles from "./labels-feedback.module.css";
import { BatchThumb } from "./BatchThumb";
import { Button, LinkButton } from "../../../components/ui";
import type { BatchEntityFilter } from "../model";

export interface BatchEntityListProps {
  entityFilter: BatchEntityFilter;
  rows: readonly LabelEntityView[];
  selected: ReadonlySet<string>;
  template: LabelTemplateView | undefined;
  /** 当前位置打印模式：缩略图预览与批量生成使用同一模式。 */
  locationPrint: LabelLocationPrint;
  preflightByCode: ReadonlyMap<string, BatchPreflightResponse["items"][number]>;
  canRun: boolean;
  online: boolean;
  listPending: boolean;
  listError: unknown;
  hasNextPage: boolean;
  fetchingNextPage: boolean;
  pageSelectable: readonly LabelEntityView[];
  allPageSelected: boolean;
  onRetry: () => void;
  onLoadMore: () => void;
  onToggle: (row: LabelEntityView) => void;
  onToggleAll: () => void;
  onBack: () => void;
}

/** 渲染选择列表。 */
export function BatchEntityList({
  entityFilter,
  rows,
  selected,
  template,
  locationPrint,
  preflightByCode,
  canRun,
  online,
  listPending,
  listError,
  hasNextPage,
  fetchingNextPage,
  pageSelectable,
  allPageSelected,
  onRetry,
  onLoadMore,
  onToggle,
  onToggleAll,
  onBack,
}: BatchEntityListProps) {
  return (
    <div>
      <div className={styles.entityGroupTitle}>
        <span>
          {rows.length} 个{entityFilter === "all" ? "实体" : entityNoun(entityFilter)}
        </span>
        <LinkButton onClick={onToggleAll} disabled={!canRun || pageSelectable.length === 0} testId="batch-select-all">
          {allPageSelected ? "取消全选" : "全选本页"}
        </LinkButton>
      </div>
      {listPending ? (
        <p className={centerStyles.sectionNote}>正在读取标签…</p>
      ) : listError ? (
        <div className={feedbackStyles.inlineErrorBox} role="alert" data-testid="batch-list-error">
          <p>{stripSentenceEnd(describeLabelError(listError).title)}，列表没有加载出来。</p>
          <Button variant="ghost" size="sm" onClick={onRetry}>
            重试
          </Button>
        </div>
      ) : rows.length === 0 ? (
        <div className={styles.batchEmpty}>
          <p>没有可打印的标签。</p>
          <p className={centerStyles.sectionNote}>可以调整筛选，或先给物品生成标签码。</p>
          <Button variant="ghost" size="sm" onClick={onBack}>
            回到标签
          </Button>
        </div>
      ) : (
        rows.map((row) => {
          const selectable = isSelectableEntity(row) && !batchRowTemplateMismatch(row, template);
          const codeId = row.code?.id ?? "";
          const checked = selected.has(codeId);
          const reason = batchRowDisabledReason(row, template);
          const preflightItem = preflightByCode.get(codeId);
          return (
            <div
              key={`${row.entityType}-${row.entityId}`}
              className={`${styles.batchRow} ${selectable ? "" : styles.batchRowDisabled}`.trim()}
              data-testid={`batch-row-${row.entityId}`}
            >
              <input
                type="checkbox"
                className={styles.batchCheck}
                checked={checked}
                disabled={!selectable || !canRun}
                onChange={() => onToggle(row)}
                aria-label={`选择${row.entityName}`}
              />
              <BatchThumb
                codeId={codeId}
                templateId={template && template.kind === row.entityType ? template.id : undefined}
                enabled={selectable && online}
                locationPrint={locationPrint}
              />
              <span className={styles.batchRowBody}>
                <span className={styles.batchRowTitle}>{row.entityName}</span>
                <span className={styles.batchRowCaption}>
                  {row.locationShort ?? "还没有位置"}
                  {row.entityDeleted ? " · 在回收站" : ""}
                  {row.contentUpdated ? " · 内容有更新" : ""}
                  {row.printState === "exported"
                    ? ` · ${stripSentenceEnd(PRINT_STATE_TITLE.exported)}`
                    : ""}
                  {row.printState === "stuck" ? " · 已贴好" : ""}
                </span>
                {reason && <span className={styles.batchRowReason}>{reason}</span>}
                {preflightItem?.status === "needsAdjust" && (
                  <span className={styles.batchRowReason}>
                    需调整：{preflightItem.errors.map((item) => item.message).join("；")}
                  </span>
                )}
                {preflightItem?.status === "skipped" && (
                  <span className={styles.batchRowReason}>
                    {preflightItem.reason === "code_retired" ? "需要换新码后才能打印" : "对应实体已删除"}
                  </span>
                )}
                {/*
                 * 标签渲染警告（截断/字号/隐藏/家庭名）只在批量打印内联展示：
                 * 与预检逐行结果绑定、不阻断；不进入全局提示。
                 */}
                {preflightItem && preflightItem.warnings.length > 0 && (
                  <span
                    className={styles.batchRowReason}
                    data-testid={`batch-row-warnings-${row.entityId}`}
                  >
                    {warningTexts(preflightItem.warnings).join("；")}
                  </span>
                )}
              </span>
            </div>
          );
        })
      )}
      {hasNextPage && (
        <Button variant="ghost" block size="sm" disabled={fetchingNextPage} onClick={onLoadMore}>
          {fetchingNextPage ? "加载中…" : "加载更多"}
        </Button>
      )}
    </div>
  );
}
