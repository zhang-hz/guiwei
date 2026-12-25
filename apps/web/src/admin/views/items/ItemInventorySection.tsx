/**
 * Inspector 库存分区：取用 / 补货 / 盘点（写操作）。
 *
 * 复用口径（复核 P1-7 说明）：
 * - 复用 `features/inventory` 的领域 hooks/model（queries + mutations + 文案），不重写库存规则：
 *   写走 `useTakeStockMutation` / `useRestockStockMutation` / `useAdjustStockMutation`
 *   （If-Match 库存版本 + 幂等键 + 409 重取），展示复用 `stockLevel` / `stockPercent` /
 *   `stockSuccessText` / `describeStockError` / `thresholdSourceText`；
 * - `InventoryPanel` 是移动端 Sheet 交互（底部面板 + 分步表单），桌面 Inspector 需要单屏内联操作，
 *   因此这里用**同源逻辑重排展示**（复用逻辑、不复用页面），不复制业务规则；
 * - 数量只展示服务端值；有批次时盘点必须按批次录入（服务端契约），此处禁用并说明，不伪造批次扣减。
 * - 盘点后剩余输入框用 `.field-affix` 把库存单位放在框内，单位经 `aria-describedby` 关联。
 */
import { useState } from "react";

import type { ItemDTO } from "@guiwei/shared";

import { useLotsQuery, useInventoryQuery } from "../../../features/inventory/queries";
import {
  useAdjustStockMutation,
  useRestockStockMutation,
  useTakeStockMutation,
} from "../../../features/inventory/mutations";
import {
  describeStockError,
  remainingError,
  stockLevel,
  stockLevelLabel,
  stockPercent,
  stockSuccessText,
  thresholdSourceText,
} from "../../../features/inventory/model";
import type { StockErrorFeedback } from "../../../features/inventory/model";
import { Icon } from "../../../lib/icons";
import styles from "../../../components/screens/AdminItems.module.css";

export interface ItemInventorySectionProps {
  item: ItemDTO;
  /** 当前会话是否可写（只读成员禁用写入口）。 */
  canWrite: boolean;
  /** 离线时禁用写入口并解释。 */
  online: boolean;
}

/** 库存写反馈条。 */
function StockFeedback({ feedback }: { feedback: StockErrorFeedback | null }) {
  if (!feedback) return null;
  return (
    <div
      className={`adm-inline-${feedback.tone === "error" ? "error" : "notice"}`}
      role="status"
      data-testid="admin-inspector-stock-feedback"
      data-tone={feedback.tone}
    >
      {feedback.text}
    </div>
  );
}

/** 库存分区内容（放在 Inspector 分区容器内）。 */
export function ItemInventorySection({ item, canWrite, online }: ItemInventorySectionProps) {
  const inventoryQuery = useInventoryQuery(item.id);
  const lotsQuery = useLotsQuery(item.id);
  const inventory = inventoryQuery.data?.inventory ?? item.inventory;
  const lots = lotsQuery.data?.lots ?? item.lots;
  const take = useTakeStockMutation(item.id);
  const restock = useRestockStockMutation(item.id);
  const adjust = useAdjustStockMutation(item.id);

  const [feedback, setFeedback] = useState<StockErrorFeedback | null>(null);
  const [adjusting, setAdjusting] = useState(false);
  const [adjustValue, setAdjustValue] = useState("");
  const [adjustNote, setAdjustNote] = useState("管理台盘点");

  if (!inventory) {
    return (
      <p className="adm-hint">
        非库存型物品按件计数，不参与低库存提醒（当前 {item.quantity} {item.unit}）。
      </p>
    );
  }

  const percent = stockPercent(inventory);
  const level = stockLevel(inventory);
  const pending = take.isPending || restock.isPending || adjust.isPending;
  const blockedReason = !online
    ? "当前离线，库存写操作需要联网"
    : !canWrite
      ? "当前角色没有库存写权限"
      : pending
        ? "正在提交，请稍候"
        : null;
  const hasLots = lots.length > 0;
  const adjustDisabledReason = blockedReason
    ? blockedReason
    : hasLots
      ? "该物品有批次；盘点必须按批次录入（在客户端物品详情完成）"
      : null;

  const runTake = () => {
    setFeedback(null);
    take.mutate(
      { input: { amount: 1 }, version: inventory.version },
      {
        onSuccess: (response) =>
          setFeedback({
            tone: "notice",
            text: stockSuccessText("take", response, inventory.unit),
            conflict: false,
          }),
        onError: (error) => setFeedback(describeStockError(error, inventory.unit)),
      },
    );
  };

  const runRestock = () => {
    setFeedback(null);
    restock.mutate(
      { input: { amount: 1 }, version: inventory.version },
      {
        onSuccess: (response) =>
          setFeedback({
            tone: "notice",
            text: stockSuccessText("restock", response, inventory.unit),
            conflict: false,
          }),
        onError: (error) => setFeedback(describeStockError(error, inventory.unit)),
      },
    );
  };

  const submitAdjust = () => {
    const valueError = remainingError(adjustValue);
    if (valueError) {
      setFeedback({ tone: "error", text: valueError, conflict: false });
      return;
    }
    if (adjustNote.trim().length === 0) {
      setFeedback({ tone: "error", text: "请填写盘点原因", conflict: false });
      return;
    }
    setFeedback(null);
    adjust.mutate(
      {
        input: { remaining: Number(adjustValue), note: adjustNote.trim() },
        version: inventory.version,
      },
      {
        onSuccess: (response) => {
          setAdjusting(false);
          setFeedback({
            tone: "notice",
            text: stockSuccessText("adjust", response, inventory.unit),
            conflict: false,
          });
        },
        onError: (error) => setFeedback(describeStockError(error, inventory.unit)),
      },
    );
  };

  return (
    <div className="adm-stock" data-testid="admin-inspector-stock">
      <div className="adm-stock__head">
        <span className={`adm-stock__value ${styles.stockValue}`}>
          <b>{inventory.remaining}</b>
          <span>
            / {inventory.total} {inventory.unit}
          </span>
        </span>
        <span className={styles.stockPercent}>{percent}%</span>
      </div>
      <div
        className={`adm-stock__bar ${styles.bar}`}
        role="progressbar"
        aria-valuenow={inventory.remaining}
        aria-valuemin={0}
        aria-valuemax={inventory.total}
        aria-label={`剩余 ${inventory.remaining} / ${inventory.total} ${inventory.unit}`}
        data-level={level}
      >
        <span className={`adm-stock__fill ${styles.barFill}`} style={{ width: `${percent}%` }} />
      </div>
      <p className="adm-hint" data-testid="admin-inspector-stock-threshold">
        {level === "out" ? "已用完" : stockLevelLabel(inventory)} · {thresholdSourceText(inventory)} 为{" "}
        {inventory.effectiveThreshold} {inventory.unit}
        {hasLots ? ` · ${lots.length} 个批次` : ""}
      </p>

      <div className="adm-stock__actions">
        <button
          type="button"
          className="btn btn--ghost btn--sm"
          onClick={runTake}
          disabled={Boolean(blockedReason) || inventory.remaining <= 0}
          title={blockedReason ?? "取用 1 个最小单位"}
          data-testid="admin-inspector-action-take"
        >
          <Icon name="minus" size={13} strokeWidth={2.2} />
          取用 1
        </button>
        <button
          type="button"
          className="btn btn--ghost btn--sm"
          onClick={runRestock}
          disabled={Boolean(blockedReason)}
          title={blockedReason ?? "补货 1 个最小单位"}
          data-testid="admin-inspector-action-restock"
        >
          <Icon name="plus" size={13} strokeWidth={2.2} />
          补货 1
        </button>
        <button
          type="button"
          className="btn btn--ghost btn--sm"
          aria-expanded={adjusting}
          disabled={Boolean(adjustDisabledReason)}
          title={adjustDisabledReason ?? "盘点：直接设定剩余数量并填写原因"}
          onClick={() => {
            setAdjustValue(String(inventory.remaining));
            setAdjustNote("管理台盘点");
            setAdjusting((current) => !current);
          }}
          data-testid="admin-inspector-action-adjust"
        >
          <Icon name="sliders" size={13} strokeWidth={1.9} />
          盘点
        </button>
      </div>

      {adjusting && (
        <div className={`adm-stock__adjust ${styles.stockAdjust}`} data-testid="admin-inspector-adjust">
          <div className="adm-field">
            <label className={styles.fieldLabel} htmlFor="admin-inspector-adjust-value">
              盘点后剩余
            </label>
            <span className="field-affix">
              <input
                id="admin-inspector-adjust-value"
                className="field-affix__input"
                type="number"
                min={0}
                value={adjustValue}
                onChange={(event) => setAdjustValue(event.target.value)}
                aria-describedby="admin-inspector-adjust-value-unit"
                data-testid="admin-inspector-adjust-value"
              />
              <span className="field-affix__suffix" id="admin-inspector-adjust-value-unit">
                {inventory.unit}
              </span>
            </span>
          </div>
          <label className="adm-field">
            <span className={styles.fieldLabel}>盘点原因</span>
            <input
              value={adjustNote}
              maxLength={500}
              onChange={(event) => setAdjustNote(event.target.value)}
              data-testid="admin-inspector-adjust-note"
            />
          </label>
          <div className="adm-stock__adjust-actions">
            <button
              type="button"
              className="btn btn--primary btn--sm"
              onClick={submitAdjust}
              disabled={Boolean(blockedReason)}
              data-testid="admin-inspector-adjust-confirm"
            >
              确认盘点
            </button>
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              onClick={() => setAdjusting(false)}
            >
              取消
            </button>
          </div>
        </div>
      )}

      <StockFeedback feedback={feedback} />
    </div>
  );
}
