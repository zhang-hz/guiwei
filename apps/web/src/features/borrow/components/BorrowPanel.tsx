/**
 * 物品详情的借还面板：展示当前借出信息（借出人/数量/借出时间/约定归还/逾期），
 * 提供「登记借出」与「归还」入口。
 *
 * 边界：
 * - 只消费服务端 `activeBorrow`（逾期由服务端派生，客户端只格式化剩余/逾期天数）；
 * - 归还需二次确认（归还后物品回到在库，家庭可见）；借出表单在 `BorrowSheet`；
 * - 只读/离线/回收站/终态给出原因并禁用，不隐藏入口。
 *
 * 依赖方向：features/borrow → components/{layout,ui}、lib/{datetime,icons}、app/providers（时区）；
 * 不反向依赖 screens。
 */
import { useState } from "react";
import type { ItemDTO } from "@guiwei/shared";

import { useFamilyTimezone } from "../../../app/providers/use-family-timezone";
import { Button } from "../../../components/ui";
import { Icon } from "../../../lib/icons";
import { formatDateTime } from "../../../lib/datetime";
import { activeBorrowSummary, borrowBlockedReason, describeBorrowError, returnBlockedReason } from "../model";
import { useReturnItemMutation } from "../mutations";
import { BorrowSheet } from "./BorrowSheet";
import "../borrow.css";

export interface BorrowPanelProps {
  item: ItemDTO;
  online: boolean;
  canWrite: boolean;
  onFeedback: (feedback: { tone: "notice" | "error"; text: string }) => void;
  /**
   * 嵌入模式：由外层 Section 提供标题与卡片表面时不再渲染自己的标题行，
   * 避免同一屏出现两个「借还」标题；状态事实由外层（身份块/状态卡）承担。
   */
  embedded?: boolean;
}

/** 详情页借还面板。 */
export function BorrowPanel({ item, online, canWrite, onFeedback, embedded = false }: BorrowPanelProps) {
  const timezone = useFamilyTimezone();
  const [sheetOpen, setSheetOpen] = useState(false);
  const [confirmReturn, setConfirmReturn] = useState(false);
  const returnMutation = useReturnItemMutation(item.id);
  const borrowBlocked = borrowBlockedReason(item, { online, canWrite });
  const returnBlocked = returnBlockedReason({ online, canWrite });
  const active = item.activeBorrow ?? null;

  const submitReturn = () => {
    returnMutation.mutate(
      {},
      {
        onSuccess: () => {
          setConfirmReturn(false);
          onFeedback({ tone: "notice", text: "已登记归还，物品回到在库。" });
        },
        onError: (error) => {
          setConfirmReturn(false);
          onFeedback({ tone: "error", text: describeBorrowError(error) });
        },
      },
    );
  };

  return (
    <section
      className="borrow-panel"
      data-testid="item-borrow-panel"
      data-embedded={embedded ? "1" : undefined}
      aria-labelledby={embedded ? undefined : "item-borrow-title"}
      aria-label={embedded ? "借还" : undefined}
    >
      {!embedded && (
      <header className="borrow-panel__head">
        <h3 className="borrow-panel__title" id="item-borrow-title">
          借还
        </h3>
        {active ? (
          <span className="borrow-panel__state" data-tone={active.overdue ? "danger" : "warning"}>
            <Icon name={active.overdue ? "bell" : "arrowRight"} size={13} strokeWidth={2} />
            {active.overdue ? "已逾期" : "借出中"}
          </span>
        ) : (
          <span className="borrow-panel__state" data-tone="neutral">
            在库
          </span>
        )}
      </header>
      )}

      {active ? (
        <div className="borrow-panel__active" data-testid="item-borrow-active">
          {(() => {
            const summary = activeBorrowSummary(active, timezone, new Date());
            return (
              <>
                <p className="borrow-panel__line">
                  借给 <strong>{summary.borrower}</strong> · {summary.quantity}
                </p>
                <p className="borrow-panel__line borrow-panel__line--meta">借出时间 {summary.outAt}</p>
                {summary.due ? (
                  <p
                    className="borrow-panel__due"
                    data-tone={summary.due.tone}
                    title={summary.due.detail}
                    data-testid="item-borrow-due"
                  >
                    {summary.due.label} · {summary.due.detail}
                  </p>
                ) : (
                  <p className="borrow-panel__line borrow-panel__line--meta">未约定归还日期</p>
                )}
              </>
            );
          })()}

          {confirmReturn ? (
            <div className="borrow-panel__confirm" role="alertdialog" aria-label="确认归还" data-testid="item-return-confirm">
              <p className="borrow-panel__confirm-text">
                确认归还？归还后物品恢复为在库，家人可见。
              </p>
              {returnBlocked && <p className="borrow-panel__hint">{returnBlocked}</p>}
              <div className="borrow-panel__actions">
                <Button
                  variant="primary"
                  size="sm"
                  onClick={submitReturn}
                  disabled={Boolean(returnBlocked) || returnMutation.isPending}
                  title={returnBlocked ?? "确认归还"}
                  testId="item-return-confirm-submit"
                >
                  {returnMutation.isPending ? "正在登记…" : "确认归还"}
                </Button>
                <Button variant="ghost" size="sm" onClick={() => setConfirmReturn(false)} testId="item-return-confirm-cancel">
                  取消
                </Button>
              </div>
              {returnMutation.isError && (
                <p className="borrow-panel__error" role="alert">
                  {describeBorrowError(returnMutation.error)}
                </p>
              )}
            </div>
          ) : (
            <Button
              variant="primary"
              size="sm"
              onClick={() => setConfirmReturn(true)}
              disabled={Boolean(returnBlocked)}
              title={returnBlocked ?? "登记归还"}
              testId="item-return-open"
            >
              登记归还
            </Button>
          )}
        </div>
      ) : (
        <div className="borrow-panel__idle">
          <p className="borrow-panel__line borrow-panel__line--meta">
            这件物品目前在家里。借给家人或家庭外的人时登记，约定归还日会进入提醒。
          </p>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setSheetOpen(true)}
            disabled={Boolean(borrowBlocked)}
            title={borrowBlocked ?? "登记借出"}
            testId="item-borrow-open"
          >
            登记借出
          </Button>
          {borrowBlocked && <p className="borrow-panel__hint">{borrowBlocked}</p>}
        </div>
      )}

      <BorrowSheet
        open={sheetOpen}
        item={item}
        online={online}
        canWrite={canWrite}
        onClose={() => setSheetOpen(false)}
        onBorrowed={(message) => onFeedback({ tone: "notice", text: message })}
      />
    </section>
  );
}

/** 列表/表格用的借出标记：无借出返回 null。 */
export function BorrowBadge({
  borrow,
}: {
  borrow: Pick<NonNullable<ItemDTO["activeBorrow"]>, "overdue" | "dueAt"> | null | undefined;
}) {
  if (!borrow) return null;
  return (
    <span className={`borrow-badge ${borrow.overdue ? "borrow-badge--danger" : "borrow-badge--warn"}`}>
      {borrow.overdue ? "借出 · 逾期" : "借出中"}
    </span>
  );
}

/** 借出到期时间（列表副行/详情用；无约定返回 null）。 */
export function borrowDueLabel(dueAt: string | null, timezone: string): string | null {
  if (!dueAt) return null;
  return formatDateTime(dueAt, timezone);
}
