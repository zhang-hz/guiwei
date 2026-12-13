/**
 * 物品视图的批量条、逐行结果、导出进度与行内反馈。
 *
 * 只负责展示与事件转发：选择集合、批量请求与导出任务由 `ItemsView` 持有；
 * 逐行结果只展示服务端 `BulkItemsResponse`，不聚合、不重试单行。
 */
import type { ReactNode } from "react";
import type { BulkItemsResponse } from "@guiwei/shared";

import { Icon } from "../../../lib/icons";
import { bulkResultSummary } from "../../../features/admin/selection";

/** 导出任务状态文案：导出任务 DTO 与通用 Job DTO 的状态枚举不同，这里合并展示。 */
const EXPORT_STATUS_LABELS: Readonly<Record<string, string>> = {
  queued: "排队中",
  processing: "进行中",
  running: "进行中",
  ready: "已完成",
  done: "已完成",
  failed: "失败",
  dead: "失败",
  canceled: "已取消",
  expired: "已过期",
};

/** 导出任务终态集合。 */
const EXPORT_TERMINAL_STATUSES: readonly string[] = [
  "ready",
  "done",
  "failed",
  "dead",
  "canceled",
  "expired",
];

/** 批量条：已选数量 + 动作 + 全选/清空。 */
export interface BulkBarProps {
  count: number;
  loadedCount: number;
  allSelected: boolean;
  pending: boolean;
  disabledReason: string | null;
  /** 回收站视图：只保留「恢复」动作与选择工具。 */
  trashMode?: boolean;
  actions: {
    move: () => void;
    inbox: () => void;
    /** 批量状态：标记已归位（`action:"status"` + `payload.status:"stored"`）。 */
    markStored: () => void;
    /** 批量恢复（仅回收站视图）：`action:"restore"`。 */
    restore: () => void;
    remove: () => void;
    toggleAll: () => void;
    clear: () => void;
    close: () => void;
  };
}

export function ItemsBulkBar({
  count,
  loadedCount,
  allSelected,
  pending,
  disabledReason,
  trashMode = false,
  actions,
}: BulkBarProps) {
  if (count === 0) return null;
  const disabled = pending || Boolean(disabledReason);
  return (
    <div className="adm-bulkbar" data-testid="admin-bulk-bar" data-count={count} role="status">
      <span className="adm-bulkbar__count">
        <Icon name="check" size={13} strokeWidth={2.4} />
        已选 <b>{count}</b> 件
      </span>
      <div className="adm-bulkbar__actions">
        {trashMode ? (
          <button
            type="button"
            className="btn btn--primary btn--sm"
            onClick={actions.restore}
            disabled={disabled}
            title={disabledReason ?? "把所选物品从回收站恢复"}
            data-testid="admin-bulk-restore"
          >
            <Icon name="history" size={13} strokeWidth={1.9} />
            恢复所选
          </button>
        ) : (
        <button
          type="button"
          className="btn btn--ghost btn--sm"
          onClick={actions.move}
          disabled={disabled}
          title={disabledReason ?? "移动到格位"}
          data-testid="admin-bulk-move"
        >
          <Icon name="move" size={13} strokeWidth={1.9} />
          移动到…
        </button>
        )}
        {!trashMode && (
        <>
        <button
          type="button"
          className="btn btn--ghost btn--sm"
          onClick={actions.inbox}
          disabled={disabled}
          title={disabledReason ?? "移入待归位"}
          data-testid="admin-bulk-inbox"
        >
          <Icon name="pin" size={13} strokeWidth={1.9} />
          移入待归位
        </button>
        <button
          type="button"
          className="btn btn--ghost btn--sm"
          onClick={actions.markStored}
          disabled={disabled}
          title={disabledReason ?? "把所选物品批量标记为已归位"}
          data-testid="admin-bulk-mark-stored"
        >
          <Icon name="check" size={13} strokeWidth={2.2} />
          标记已归位
        </button>
        <button
          type="button"
          className="btn btn--danger btn--sm"
          onClick={actions.remove}
          disabled={disabled}
          title={disabledReason ?? "移入回收站"}
          data-testid="admin-bulk-delete"
        >
          <Icon name="trash" size={13} strokeWidth={1.9} />
          移入回收站
        </button>
        </>
        )}
        <span className="adm-bulkbar__divider" aria-hidden="true" />
        <button
          type="button"
          className="btn btn--ghost btn--sm"
          onClick={actions.toggleAll}
          data-testid="admin-bulk-select-all"
        >          {allSelected ? "取消全选" : `全选已加载 ${loadedCount} 行`}
        </button>
        <button
          type="button"
          className="btn btn--ghost btn--sm"
          onClick={actions.clear}
          data-testid="admin-bulk-clear"
        >
          清空选择
        </button>
        <button
          type="button"
          className="adm-bulkbar__close"
          onClick={actions.close}
          aria-label="收起批量条"
        >
          <Icon name="close" size={13} strokeWidth={2.2} />
        </button>
      </div>
      {pending && (
        <span className="adm-bulkbar__note" role="status">
          正在执行批量操作…
        </span>
      )}
    </div>
  );
}

/** 批量逐行结果面板。 */
export function ItemsBulkResult({
  result,
  onDismiss,
  onRetryFailed,
  retryPending,
}: {
  result: BulkItemsResponse | null;
  onDismiss: () => void;
  /** 失败行重试；全部成功时为 undefined。 */
  onRetryFailed?: () => void;
  retryPending?: boolean;
}) {
  if (!result) return null;
  const failedIds = result.items.filter((row) => !row.ok).map((row) => row.itemId);
  return (
    <section className="adm-bulkresult" data-testid="admin-bulk-result" aria-live="polite">
      <header className="adm-bulkresult__head">
        <strong className="adm-bulkresult__title">批量结果</strong>
        <span className={`badge badge--${result.failed > 0 ? "warn" : "ok"}`}>
          {bulkResultSummary(result)}
        </span>
        {failedIds.length > 0 && onRetryFailed && (
          <button
            type="button"
            className="btn btn--ghost btn--sm"
            onClick={onRetryFailed}
            disabled={retryPending}
            data-testid="admin-bulk-retry"
          >
            重试失败项（{failedIds.length}）
          </button>
        )}
        <button type="button" className="btn btn--ghost btn--sm" onClick={onDismiss}>
          收起
        </button>
      </header>
      <ul className="adm-bulkresult__rows">
        {result.items.map((row) => {
          // 结果说明可能来自服务端长文本：单行省略，完整文本由 title 承载。
          const message = row.message ?? row.code ?? (row.ok ? "已完成" : "未完成");
          return (
            <li
              key={`${row.index}-${row.itemId}`}
              className="adm-bulkresult__row"
              data-ok={row.ok ? "1" : "0"}
              data-testid={`admin-bulk-result-row-${row.index}`}
            >
              <span className={`badge badge--${row.ok ? "ok" : "danger"}`}>
                {row.ok ? "成功" : "失败"}
              </span>
              <span className="adm-bulkresult__id">{row.itemId}</span>
              <span className="adm-bulkresult__message u-clamp-1" title={message}>
                {message}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** 导出任务进度条：任务完成后给出下载链接。 */
export function ItemsExportStrip({
  jobId,
  status,
  progress,
  downloadUrl,
  onDismiss,
}: {
  jobId: string;
  status: string | undefined;
  progress: number;
  downloadUrl: string | null;
  onDismiss: () => void;
}) {
  const percent = Math.max(0, Math.min(100, progress));
  const terminal = status !== undefined && EXPORT_TERMINAL_STATUSES.includes(status);
  const statusLabel = status ? EXPORT_STATUS_LABELS[status] ?? status : "排队中";
  const tone =
    status === "ready" || status === "done"
      ? "ok"
      : status === "failed" || status === "dead" || status === "expired"
        ? "danger"
        : "muted";
  return (
    <div className="adm-export" data-testid="admin-export-status">
      <span className="adm-export__label">
        导出任务 <code>{jobId}</code>
      </span>
      <span className={`badge badge--${tone}`}>{statusLabel}</span>
      <span
        className="adm-export__bar"
        role="progressbar"
        aria-valuenow={percent}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label="导出进度"
      >
        <span className="adm-export__fill" style={{ width: `${percent}%` }} />
      </span>
      {downloadUrl ? (
        <a className="btn btn--ghost btn--sm" href={downloadUrl} data-testid="admin-items-export-download">
          <Icon name="download" size={13} strokeWidth={2} />
          下载
        </a>
      ) : (
        <span className="adm-hint">{terminal ? "任务未产出下载地址" : "任务完成后可下载"}</span>
      )}
      <button type="button" className="adm-export__close" onClick={onDismiss} aria-label="收起导出进度">
        <Icon name="close" size={13} strokeWidth={2.2} />
      </button>
    </div>
  );
}

/** 行内反馈条（成功/失败）。 */
export function ItemsFeedback({ tone, text }: { tone: "notice" | "error"; text: string }) {
  return (
    <div
      className={`adm-inline-${tone === "error" ? "error" : "notice"}`}
      role={tone === "error" ? "alert" : "status"}
      data-testid="admin-feedback"
      data-tone={tone}
    >
      <Icon name={tone === "error" ? "shield" : "check"} size={14} strokeWidth={2} />
      <span>{text}</span>
    </div>
  );
}

/** 视图级空态插槽。 */
export function ItemsEmpty({
  filtersActive,
  onClearFilters,
  onAddHint,
}: {
  filtersActive: boolean;
  onClearFilters: () => void;
  /** 无筛选时的空态主操作（新建物品）。 */
  onAddHint: ReactNode;
}) {
  return (
    <div className="adm-empty">
      <div className="adm-empty__glyph">
        <Icon name={filtersActive ? "search" : "box"} size={30} strokeWidth={1.5} />
      </div>
      <p className="adm-empty__title">{filtersActive ? "没有匹配的物品" : "还没有物品"}</p>
      <p className="adm-hint">
        {filtersActive
          ? "换一个筛选条件，或清除筛选后重试。"
          : "管理台支持新建与编辑；照片/扫码录入请在客户端完成。"}
      </p>
      {filtersActive ? (
        <button type="button" className="btn btn--ghost" onClick={onClearFilters}>
          清除筛选
        </button>
      ) : (
        onAddHint
      )}
    </div>
  );
}
