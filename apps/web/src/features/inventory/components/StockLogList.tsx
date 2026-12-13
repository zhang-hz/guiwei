/**
 * 库存流水列表（只读）。
 *
 * 数据流：`GET /items/:id/inventory/logs` 游标分页；流水是服务端只追加事实，
 * 数量带符号（in 正 / out 负 / adjust 差值），本组件不重算余额。
 *
 * 边界：查询失败不影响库存卡与批次区——它们仍以物品详情快照为准；
 * 流水区单独显示「暂不可用」与重试，避免把一次局部读失败放大成整页错误。
 */
import { useMemo } from "react";

import { Icon } from "../../../lib/icons";
import {
  flattenStockLogs,
  stockActionLabel,
  stockLogAmountText,
  stockLogMetaText,
  stockLogTimeText,
} from "../model";
import { useInventoryLogsQuery } from "../queries";
import styles from "../../../components/screens/InventoryPanel.module.css";

export interface StockLogListProps {
  itemId: string;
  /** 库存计量单位（件/瓶…），只用于数量文案。 */
  unit: string;
}

/** 库存流水区。 */
export function StockLogList({ itemId, unit }: StockLogListProps) {
  const query = useInventoryLogsQuery(itemId);
  const logs = useMemo(() => flattenStockLogs(query.data?.pages), [query.data?.pages]);
  const hasError = query.isError && !query.data;
  const pending = query.isPending && !query.data;

  return (
    <section className="inv-logs" data-testid="inventory-history" data-state={
      pending ? "loading" : hasError ? "error" : logs.length === 0 ? "empty" : "ready"
    }>
      <div className="inv-logs__head">
        <span className="inv-logs__title">库存流水</span>
        <span className={`${styles.logsMeta} inv-logs__meta`} data-testid="inventory-history-count">
          {hasError ? "暂不可用" : logs.length > 0 ? `最近 ${logs.length} 条` : "按时间倒序"}
        </span>
      </div>

      {pending && (
        <p className={`${styles.logsHint} inv-logs__hint`} data-testid="inventory-history-loading" role="status">
          正在读取库存流水…
        </p>
      )}

      {hasError && (
        <div className={`${styles.logsError} inv-logs__error`} data-testid="inventory-history-error" role="status">
          <span>库存流水暂时读不到；库存数量与批次仍可查看。</span>
          <button
            type="button"
            className="btn btn--ghost btn--sm"
            data-testid="inventory-history-retry"
            disabled={query.isFetching}
            onClick={() => void query.refetch()}
          >
            {query.isFetching ? "重试中…" : "重试"}
          </button>
        </div>
      )}

      {!pending && !hasError && logs.length === 0 && (
        <p className={`${styles.logsHint} inv-logs__hint`} data-testid="inventory-history-empty">
          还没有库存流水；取用、补货或盘点后会在这里留下记录。
        </p>
      )}

      {logs.map((log) => (
        <div
          key={log.id}
          className={`${styles.logRoot} inv-log`}
          data-testid={`inventory-log-${log.id}`}
          data-action={log.action}
          data-amount={log.amount}
        >
          <span className={`${styles.logMark} inv-log__mark is-${log.action}`} aria-hidden="true">
            <Icon
              name={log.action === "in" ? "plus" : log.action === "out" ? "minus" : "history"}
              size={13}
              strokeWidth={2.2}
            />
          </span>
          <span className="inv-log__body">
            <span className={`${styles.logTitle} inv-log__title`}>
              {stockActionLabel(log.action)}
              <span className={`${styles.logQty} inv-log__qty`}>{stockLogAmountText(log, unit)}</span>
            </span>
            <span className={`${styles.logMeta} inv-log__meta`}>
              {stockLogTimeText(log.at)}
              {stockLogMetaText(log) ? ` · ${stockLogMetaText(log)}` : ""}
            </span>
          </span>
        </div>
      ))}

      {query.hasNextPage && (
        <button
          type="button"
          className="btn btn--ghost btn--sm inv-logs__more"
          data-testid="inventory-history-more"
          disabled={query.isFetchingNextPage}
          onClick={() => void query.fetchNextPage()}
        >
          {query.isFetchingNextPage ? "加载中…" : "加载更早流水"}
        </button>
      )}
    </section>
  );
}
