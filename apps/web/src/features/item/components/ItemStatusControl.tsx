/**
 * 物品状态切换（详情页）。
 *
 * 交互依据 `ui-contract-matrix.md` 物品状态行：入口不隐藏，只读/离线/终态时禁用并解释；
 * 遗失、丢弃、捐出需要二次确认；`lent` 只读（借还入口首版不渲染）。
 *
 * 写路径：`features/item/mutations.useItemStatusMutation`（If-Match + 详情缓存覆盖 + 失效矩阵）。
 * 本组件只持有打开/待确认的瞬时状态，不复制状态机。
 */
import { useState } from "react";
import type { ItemDTO } from "@guiwei/shared";

import { Icon } from "../../../lib/icons";
import { Sheet } from "../../../components/layout/Sheet";
import { useItemStatusMutation } from "../mutations";
import {
  describeItemStatusError,
  itemStatusCaption,
  itemStatusLabel,
  itemStatusOptions,
  itemStatusReason,
  statusChangeNeedsConfirm,
  statusConfirmText,
  type WritableItemStatus,
} from "../status";
import styles from "../../../components/screens/ItemActions.module.css";
import "../item-actions.css";

type StatusFeedback = { tone: "error" | "notice"; text: string };

/** 内联反馈条（详情页与弹层共用）。 */
function StatusFeedback({ feedback }: { feedback: StatusFeedback | null }) {
  if (!feedback) return null;
  return (
    <div
      className={`inline-feedback inline-feedback--${feedback.tone} item-status__feedback`}
      role="status"
      data-testid="item-status-feedback"
      data-tone={feedback.tone}
    >
      <Icon name={feedback.tone === "error" ? "shield" : "check"} size={14} strokeWidth={2} />
      <span>{feedback.text}</span>
    </div>
  );
}

export interface ItemStatusControlProps {
  item: ItemDTO;
  canWrite: boolean;
  online: boolean;
}

/** 物品生命周期状态行 + 切换弹层（位置状态由 `ItemPlacementSummary` 单独展示）。 */
export function ItemStatusControl({ item, canWrite, online }: ItemStatusControlProps) {
  const [open, setOpen] = useState(false);
  const [pendingTarget, setPendingTarget] = useState<WritableItemStatus | null>(null);
  const [feedback, setFeedback] = useState<StatusFeedback | null>(null);
  const mutation = useItemStatusMutation(item.id);

  const reason = itemStatusReason(item, canWrite, online);
  const options = itemStatusOptions(item.status);

  const submit = (target: WritableItemStatus) => {
    setFeedback(null);
    mutation.mutate(
      { status: target, version: item.version },
      {
        onSuccess: (response) => {
          setPendingTarget(null);
          setOpen(false);
          setFeedback({ tone: "notice", text: `状态已改为「${itemStatusLabel(response.item.status)}」` });
        },
        onError: (error) => {
          setFeedback({ tone: "error", text: describeItemStatusError(error) });
          setPendingTarget(null);
          // 版本冲突后继续停留在弹层只会用过期 If-Match 反复失败；关闭后由详情缓存展示最新状态。
          if (error.status === 409 || error.status === 404 || error.status === 428) setOpen(false);
        },
      },
    );
  };

  const choose = (target: WritableItemStatus) => {
    setFeedback(null);
    if (statusChangeNeedsConfirm(target)) {
      setPendingTarget(target);
      return;
    }
    submit(target);
  };

  return (
    <section className="item-status" data-testid="item-status" data-status={item.status}>
      <div className="item-status__row">
        <span className={styles.statusLabel}>物品状态</span>
        <span className={`${styles.statusChip} chip`} data-testid="item-status-current">
          {itemStatusLabel(item.status)}
        </span>
        <button
          type="button"
          className="btn btn--ghost btn--sm item-status__open"
          data-testid="item-status-open"
          aria-label={`更改物品状态（当前${itemStatusLabel(item.status)}）`}
          disabled={reason !== null || mutation.isPending}
          onClick={() => {
            setFeedback(null);
            setPendingTarget(null);
            setOpen(true);
          }}
        >
          更改
        </button>
      </div>

      {reason && (
        <p className={`${styles.statusReason} item-status__reason`} data-testid="item-status-reason">
          <Icon name="lock" size={12} strokeWidth={2} />
          {reason}
        </p>
      )}

      {!open && <StatusFeedback feedback={feedback} />}

      <Sheet
        open={open}
        onClose={() => {
          setOpen(false);
          setPendingTarget(null);
        }}
        title="更改物品状态"
        subtitle={`当前：${itemStatusLabel(item.status)}`}
      >
        <div className="item-status__options" data-testid="item-status-options">
          {options.length === 0 && (
            <p className={`${styles.statusEmpty} item-status__empty`} data-testid="item-status-no-options">
              当前状态没有可变更的方向。
            </p>
          )}
          {options.map((option) => (
            <button
              key={option}
              type="button"
              className={`${styles.statusOption} item-status__option`}
              data-testid={`item-status-option-${option}`}
              disabled={mutation.isPending}
              onClick={() => choose(option)}
            >
              <span className="item-status__option-body">
                <span className={styles.statusOptionLabel}>{itemStatusLabel(option)}</span>
                <span className={styles.statusOptionCaption}>{itemStatusCaption(option)}</span>
              </span>
              <Icon name="chevronRight" size={15} strokeWidth={2} />
            </button>
          ))}
        </div>

        {pendingTarget && (
          <div className={`${styles.statusConfirm} item-status__confirm`} data-testid="item-status-confirm" role="alert">
            <p>{statusConfirmText(pendingTarget)}</p>
            <div className="item-status__confirm-actions">
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                data-testid="item-status-cancel"
                disabled={mutation.isPending}
                onClick={() => setPendingTarget(null)}
              >
                取消
              </button>
              <button
                type="button"
                className="btn btn--primary btn--sm"
                data-testid="item-status-confirm-button"
                disabled={mutation.isPending}
                onClick={() => submit(pendingTarget)}
              >
                {mutation.isPending ? "提交中…" : `确认改为「${itemStatusLabel(pendingTarget)}」`}
              </button>
            </div>
          </div>
        )}

        <StatusFeedback feedback={feedback} />
      </Sheet>
    </section>
  );
}
