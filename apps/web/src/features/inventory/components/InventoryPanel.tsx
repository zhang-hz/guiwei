/**
 * 物品详情库存操作区。
 *
 * 数据流：概览读 `GET /items/:id/inventory`、批次读 `GET /items/:id/lots`、取用面板读 FEFO 建议；
 * 写操作全部经 `features/inventory/mutations`（If-Match 库存版本 + 幂等键）。
 *
 * 边界：
 * - 数量只展示服务端值；`remaining` 是唯一扣减口径，`total` 仅作概览基准；
 * - 有批次时盘点必须按批次录入，服务端要求 `lotCounts` 合计等于 `remaining`；
 * - viewer 与离线时按钮禁用并解释；409 文案区分「库存不足」与「版本冲突」；
 * - 专用库存/批次查询失败时回退物品详情里的服务端快照（DEV 预览与网络抖动不白屏）。
 * - 取用/补货/盘点/阈值输入框使用 `.field-affix` 把单位后缀放在框内，单位通过
 *   `aria-describedby` 关联到控件；标签只描述字段，不重复单位；
 * - 信息展示页面不出现设置/管理入口：卡片只保留取用/补货两个常规动作，走共享 `Button`（sm）；
 *   盘点/阈值 Sheet 与 mutation 保留但不在展示页提供入口；低库存卡只展示「该补货了」可行动
 *   徽标，不重复通用存量档位；四个 Sheet 表单字段由共享 `FormField`（标签在上、控件满宽）
 *   包裹，纵向节奏由共享 `Stack` 承担。
 */
import { useMemo, useState } from "react";
import type { ItemDTO, LotDTO } from "@guiwei/shared";

import { Icon } from "../../../lib/icons";
import { Sheet } from "../../../components/layout/Sheet";
import { FormField } from "../../../components/layout/FormField";
import { Stack } from "../../../components/layout/Stack";
import { Button } from "../../../components/ui";
import { useInventoryQuery, useFefoSuggestionQuery, useLotsQuery } from "../queries";
import { StockLogList } from "./StockLogList";
import { LotManageSheet } from "./LotManageSheet";
import {
  useAdjustStockMutation,
  useRestockStockMutation,
  useTakeStockMutation,
  useThresholdMutation,
} from "../mutations";
import {
  adjustLotDraft,
  amountError,
  describeStockError,
  fefoLines,
  lotExpiryText,
  lotsTotal,
  lotStatus,
  lotStatusLabel,
  lotTitle,
  remainingError,
  stockPercent,
  stockSuccessText,
  thresholdDraftError,
  thresholdDraftValue,
  thresholdSourceText,
  todayIsoDate,
} from "../model";
import type { StockErrorFeedback } from "../model";
import styles from "../../../components/screens/InventoryPanel.module.css";
import "../inventory.css";

/** 库存操作面板的四个 Sheet。 */
type StockSheet = "take" | "restock" | "adjust" | "threshold" | null;

export interface InventoryPanelProps {
  /** 物品详情（含库存与批次快照）。 */
  item: ItemDTO;
  /** 当前角色是否可写（viewer=false）。 */
  canWrite: boolean;
  /** 浏览器在线状态；离线时禁用写操作。 */
  online: boolean;
}

/** 内联反馈条。 */
function InventoryFeedback({ feedback }: { feedback: StockErrorFeedback | null }) {
  if (!feedback) return null;
  return (
    <div
      className={`inline-feedback inline-feedback--${feedback.tone}`}
      role="status"
      data-testid="inventory-feedback"
      data-tone={feedback.tone}
    >
      <Icon name={feedback.tone === "error" ? "shield" : "check"} size={14} strokeWidth={2} />
      <span>{feedback.text}</span>
    </div>
  );
}

/** 批次行：状态、到期日与数量；只展示服务端字段。 */
function LotRow({ lot }: { lot: LotDTO }) {
  const status = lotStatus(lot);
  return (
    <div className={`${styles.lotRoot} inv-lot`} data-testid={`inventory-lot-${lot.id}`} data-status={status}>
      <span className={`${styles.lotMark} inv-lot__mark`} aria-hidden="true">
        <Icon name="box" size={15} strokeWidth={1.9} />
      </span>
      <span className="inv-lot__body">
        <span className={`${styles.lotTitle} inv-lot__title`}>{lotTitle(lot)}</span>
        <span className={`${styles.lotMeta} inv-lot__meta`}>
          {lotExpiryText(lot)}
          {lot.note ? ` · ${lot.note}` : ""}
        </span>
      </span>
      <span className={`${styles.lotStatus} inv-lot__status is-${status}`}>{lotStatusLabel(status)}</span>
      <span className={`${styles.lotQty} inv-lot__qty`}>{lot.quantity}</span>
    </div>
  );
}

/** 库存操作面板根组件。 */
export function InventoryPanel({ item, canWrite, online }: InventoryPanelProps) {
  const [sheet, setSheet] = useState<StockSheet>(null);
  const [feedback, setFeedback] = useState<StockErrorFeedback | null>(null);
  const [takeAmount, setTakeAmount] = useState("1");
  const [takeNote, setTakeNote] = useState("");
  const [restockAmount, setRestockAmount] = useState("");
  const [restockBatchNo, setRestockBatchNo] = useState("");
  const [restockExpiresAt, setRestockExpiresAt] = useState("");
  const [restockNote, setRestockNote] = useState("");
  const [adjustRemaining, setAdjustRemaining] = useState("");
  const [adjustNote, setAdjustNote] = useState("");
  const [adjustDrafts, setAdjustDrafts] = useState<Record<string, string>>({});
  const [thresholdDraft, setThresholdDraft] = useState("");
  const [lotSheetOpen, setLotSheetOpen] = useState(false);

  const inventoryQuery = useInventoryQuery(item.id);
  const lotsQuery = useLotsQuery(item.id);
  const inventory = inventoryQuery.data?.inventory ?? item.inventory;
  const lots = lotsQuery.data?.lots ?? item.lots;
  const takeAmountNumber = Number(takeAmount);
  const fefo = useFefoSuggestionQuery(
    item.id,
    Number.isSafeInteger(takeAmountNumber) ? takeAmountNumber : 0,
    sheet === "take" && Number.isSafeInteger(takeAmountNumber) && takeAmountNumber >= 1,
  );

  const takeStock = useTakeStockMutation(item.id);
  const restockStock = useRestockStockMutation(item.id);
  const adjustStock = useAdjustStockMutation(item.id);
  const threshold = useThresholdMutation(item.id);

  const canOperate = canWrite && online;
  const lotDraft = useMemo(() => adjustLotDraft(lots, adjustDrafts), [lots, adjustDrafts]);

  if (!inventory) return null;

  const unit = inventory.unit;
  const today = todayIsoDate();
  const expiringCount = lots.filter((lot) => {
    const status = lotStatus(lot, today);
    return status === "expiring" || status === "expired";
  }).length;

  const reportError = (error: unknown) => {
    const mapped = describeStockError(error, unit);
    if (mapped.conflict) {
      void inventoryQuery.refetch();
      void lotsQuery.refetch();
    }
    setFeedback(mapped);
  };

  const openSheet = (next: Exclude<StockSheet, null>) => {
    setFeedback(null);
    if (next === "take") {
      setTakeAmount("1");
      setTakeNote("");
    } else if (next === "restock") {
      setRestockAmount("");
      setRestockBatchNo("");
      setRestockExpiresAt("");
      setRestockNote("");
    } else if (next === "adjust") {
      setAdjustRemaining(String(inventory.remaining));
      setAdjustNote("");
      setAdjustDrafts(Object.fromEntries(lots.map((lot) => [lot.id, String(lot.quantity)])));
    } else {
      setThresholdDraft(inventory.lowThreshold === null ? "" : String(inventory.lowThreshold));
    }
    setSheet(next);
  };

  const submitTake = () => {
    const error = amountError(takeAmount, { max: inventory.remaining, label: "取用数量" });
    if (error) {
      setFeedback({ tone: "error", text: error, conflict: false });
      return;
    }
    takeStock.mutate(
      {
        input: { amount: Number(takeAmount), note: takeNote.trim() || null },
        version: inventory.version,
      },
      {
        onSuccess: (response) => {
          setSheet(null);
          setFeedback({ tone: "notice", text: stockSuccessText("take", response, unit), conflict: false });
        },
        onError: reportError,
      },
    );
  };

  const submitRestock = () => {
    const error = amountError(restockAmount, { label: "补货数量" });
    if (error) {
      setFeedback({ tone: "error", text: error, conflict: false });
      return;
    }
    const expiresAt = restockExpiresAt.trim();
    if (expiresAt && !/^\d{4}-\d{2}-\d{2}$/u.test(expiresAt)) {
      setFeedback({ tone: "error", text: "到期日格式应为 YYYY-MM-DD", conflict: false });
      return;
    }
    const batchNo = restockBatchNo.trim();
    restockStock.mutate(
      {
        input: {
          amount: Number(restockAmount),
          ...(batchNo ? { batchNo } : {}),
          ...(expiresAt ? { expiresAt } : {}),
          note: restockNote.trim() || null,
        },
        version: inventory.version,
      },
      {
        onSuccess: (response) => {
          setSheet(null);
          setFeedback({ tone: "notice", text: stockSuccessText("restock", response, unit), conflict: false });
        },
        onError: reportError,
      },
    );
  };

  const submitAdjust = () => {
    const note = adjustNote.trim();
    if (!note) {
      setFeedback({ tone: "error", text: "盘点原因不能为空", conflict: false });
      return;
    }
    let remaining: number;
    let lotCounts: { lotId: string; quantity: number }[] | undefined;
    if (lots.length > 0) {
      if (lotDraft.error) {
        setFeedback({ tone: "error", text: lotDraft.error, conflict: false });
        return;
      }
      remaining = lotDraft.remaining;
      lotCounts = lotDraft.lotCounts;
    } else {
      const error = remainingError(adjustRemaining);
      if (error) {
        setFeedback({ tone: "error", text: error, conflict: false });
        return;
      }
      remaining = Number(adjustRemaining);
    }
    if (remaining === inventory.remaining) {
      setFeedback({ tone: "error", text: "盘点数量没有变化", conflict: false });
      return;
    }
    adjustStock.mutate(
      {
        input: { remaining, note, ...(lotCounts ? { lotCounts } : {}) },
        version: inventory.version,
      },
      {
        onSuccess: (response) => {
          setSheet(null);
          setFeedback({ tone: "notice", text: stockSuccessText("adjust", response, unit), conflict: false });
        },
        onError: reportError,
      },
    );
  };

  const submitThreshold = () => {
    const error = thresholdDraftError(thresholdDraft);
    if (error) {
      setFeedback({ tone: "error", text: error, conflict: false });
      return;
    }
    const lowThreshold = thresholdDraftValue(thresholdDraft);
    threshold.mutate(
      { lowThreshold, version: inventory.version },
      {
        onSuccess: (response) => {
          setSheet(null);
          setFeedback({
            tone: "notice",
            text: `低库存阈值已更新为 ${response.inventory.effectiveThreshold} ${unit}`,
            conflict: false,
          });
        },
        onError: reportError,
      },
    );
  };

  return (
    <section className="inv-panel" data-testid="inventory-panel" data-low={inventory.low ? "1" : "0"}>
      <div className={`${styles.cardRoot} inventory-card${inventory.low ? " is-low" : ""}`} data-testid="inventory-overview">
        <div className="inventory-card__head">
          <span className={`${styles.cardLabel} inventory-card__label`}>
            库存
            {inventory.low && <span className={`${styles.cardWarn} inventory-card__warn`}>该补货了</span>}
          </span>
          <span className={styles.cardValue}>
            {inventory.remaining}
            <span className={styles.cardOf}>
              {" "}/ {inventory.total} {unit}
            </span>
          </span>
        </div>
        <div className={`${styles.cardBar} inventory-card__bar`} aria-hidden="true">
          <span className={`${styles.cardFill} inventory-card__fill`} style={{ width: `${stockPercent(inventory)}%` }} />
        </div>
        <div className={`${styles.cardMeta} inventory-card__meta`}>
          低于 {inventory.effectiveThreshold} {unit} 时提醒 · {thresholdSourceText(inventory)}
        </div>
        <div className="inventory-card__actions">
          <Button
            variant="primary"
            size="sm"
            icon="minus"
            disabled={!canOperate}
            onClick={() => openSheet("take")}
            testId="inventory-action-take"
          >
            取用
          </Button>
          <Button
            variant="tint"
            size="sm"
            icon="plus"
            disabled={!canOperate}
            onClick={() => openSheet("restock")}
            testId="inventory-action-restock"
          >
            补货
          </Button>
        </div>
        {!online && (
          <p className={`${styles.notice} inv-notice`} data-testid="inventory-offline-notice">
            <Icon name="globe" size={13} strokeWidth={2} />
            当前离线：显示的数量可能不是最新，取用/补货需要联网。
          </p>
        )}
        {!canWrite && (
          <p className={`${styles.notice} inv-notice`} data-testid="inventory-permission-notice">
            <Icon name="lock" size={13} strokeWidth={2} />
            你是只读成员，可以查看库存与批次，但不能操作库存。
          </p>
        )}
      </div>

      <InventoryFeedback feedback={feedback} />

      <div className={`${styles.lotsRoot} inv-lots`} data-testid="inventory-lots">
        <div className="inv-lots__head">
          <span className={styles.lotsTitle}>批次</span>
          <span className={`${styles.lotsMeta} inv-lots__meta`}>
            {lots.length > 0
              ? `${lots.length} 个批次 · 合计 ${lotsTotal(lots)} ${unit}${expiringCount > 0 ? ` · ${expiringCount} 个临期/过期` : ""}`
              : "还没有批次记录"}
          </span>
          {lots.length > 0 && (
            <button
              type="button"
              className="btn btn--ghost btn--sm tap-target"
              disabled={!canOperate}
              title={!online ? "当前离线，批次维护需要联网" : !canWrite ? "你是只读成员，不能维护批次" : "编辑批次号/到期日或删除空批次"}
              onClick={() => setLotSheetOpen(true)}
              data-testid="inventory-manage-lots"
            >
              管理批次
            </button>
          )}
        </div>
        {lots.length === 0 && (
          <p className={`${styles.lotsEmpty} inv-lots__empty`}>补货时可填写批次号与到期日，之后按先到期先出（FEFO）取用。</p>
        )}
        {lots.map((lot) => (
          <LotRow key={lot.id} lot={lot} />
        ))}
      </div>

      <StockLogList itemId={item.id} unit={unit} />

      <Sheet open={sheet === "take"} onClose={() => setSheet(null)} title="取用库存" subtitle={`剩余 ${inventory.remaining} ${unit}`}>
        <Stack gap="group">
          <FormField label="取用数量" htmlFor="inventory-take-amount">
            <span className="field-affix">
              <input
                id="inventory-take-amount"
                className="field-affix__input"
                type="number"
                min={1}
                max={inventory.remaining}
                value={takeAmount}
                onChange={(event) => setTakeAmount(event.target.value)}
                aria-describedby="inventory-take-amount-unit"
                data-testid="inventory-take-amount"
              />
              <span className="field-affix__suffix" id="inventory-take-amount-unit">
                {unit}
              </span>
            </span>
          </FormField>
          <FormField label="备注（可选）" htmlFor="inventory-take-note">
            <input
              id="inventory-take-note"
              className="form-input"
              value={takeNote}
              maxLength={500}
              onChange={(event) => setTakeNote(event.target.value)}
            />
          </FormField>
          {lots.length > 0 && (
            <div className={`${styles.fefoRoot} inv-fefo`} data-testid="inventory-fefo">
              <div className={styles.fefoTitle}>FEFO 建议（先到期先出）</div>
              {fefo.isPending && <p className={`${styles.fefoHint} inv-fefo__hint`}>正在计算批次分配…</p>}
              {fefo.isError && (
                <p className={`${styles.fefoHint} inv-fefo__hint`}>建议暂不可用；提交后仍会按先到期先出分配。</p>
              )}
              {fefo.data && fefoLines(fefo.data, unit).length === 0 && (
                <p className={`${styles.fefoHint} inv-fefo__hint`}>现有批次不足以覆盖本次取用，无法提交。</p>
              )}
              {fefo.data && fefoLines(fefo.data, unit).length > 0 && (
                <ul className={`${styles.fefoList} inv-fefo__list`}>
                  {fefoLines(fefo.data, unit).map((line) => (
                    <li key={line.lotId}>
                      <strong>{line.title}</strong>
                      <span>{line.text}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
          <button
            className="btn btn--primary btn--block"
            type="button"
            disabled={!canOperate || takeStock.isPending}
            onClick={submitTake}
            data-testid="inventory-take-submit"
          >
            {takeStock.isPending ? "提交中…" : "确认取用"}
          </button>
        </Stack>
      </Sheet>

      <Sheet open={sheet === "restock"} onClose={() => setSheet(null)} title="补货" subtitle={`现有 ${inventory.remaining} ${unit}`}>
        <Stack gap="group">
          <FormField label="补货数量" htmlFor="inventory-restock-amount">
            <span className="field-affix">
              <input
                id="inventory-restock-amount"
                className="field-affix__input"
                type="number"
                min={1}
                value={restockAmount}
                onChange={(event) => setRestockAmount(event.target.value)}
                aria-describedby="inventory-restock-amount-unit"
                data-testid="inventory-restock-amount"
              />
              <span className="field-affix__suffix" id="inventory-restock-amount-unit">
                {unit}
              </span>
            </span>
          </FormField>
          <FormField label="批次号（可选）" htmlFor="inventory-restock-batch-no">
            <input
              id="inventory-restock-batch-no"
              className="form-input"
              value={restockBatchNo}
              maxLength={80}
              onChange={(event) => setRestockBatchNo(event.target.value)}
              placeholder="例如 2026-11-A"
            />
          </FormField>
          <FormField label="到期日（可选）" htmlFor="inventory-restock-expires-at">
            <input
              id="inventory-restock-expires-at"
              className="form-input"
              type="date"
              value={restockExpiresAt}
              onChange={(event) => setRestockExpiresAt(event.target.value)}
            />
          </FormField>
          <FormField label="备注（可选）" htmlFor="inventory-restock-note">
            <input
              id="inventory-restock-note"
              className="form-input"
              value={restockNote}
              maxLength={500}
              onChange={(event) => setRestockNote(event.target.value)}
            />
          </FormField>
          <button
            className="btn btn--primary btn--block"
            type="button"
            disabled={!canOperate || restockStock.isPending}
            onClick={submitRestock}
            data-testid="inventory-restock-submit"
          >
            {restockStock.isPending ? "提交中…" : "确认补货"}
          </button>
        </Stack>
      </Sheet>

      <Sheet open={sheet === "adjust"} onClose={() => setSheet(null)} title="盘点" subtitle={`账面剩余 ${inventory.remaining} ${unit}`}>
        <Stack gap="group">
          {lots.length > 0 ? (
            // 保留批次盘点区域的既有测试锚点；字段与提示的纵向节奏由共享 Stack 承担。
            <Stack gap="group" data-testid="inventory-adjust-lots">
              <p className={`${styles.adjustHint} inv-adjust__hint`}>有批次时必须逐批盘点；填 0 表示该批次用完并删除。</p>
              {lots.map((lot) => (
                <FormField
                  key={lot.id}
                  label={`${lotTitle(lot)} · ${lotExpiryText(lot)}`}
                  htmlFor={`inventory-adjust-lot-${lot.id}`}
                >
                  <span className="field-affix">
                    <input
                      id={`inventory-adjust-lot-${lot.id}`}
                      className="field-affix__input"
                      type="number"
                      min={0}
                      value={adjustDrafts[lot.id] ?? String(lot.quantity)}
                      onChange={(event) =>
                        setAdjustDrafts((current) => ({ ...current, [lot.id]: event.target.value }))
                      }
                      aria-describedby={`inventory-adjust-lot-${lot.id}-unit`}
                      data-testid={`inventory-adjust-lot-${lot.id}`}
                      data-lot-id={lot.id}
                    />
                    <span
                      className="field-affix__suffix"
                      id={`inventory-adjust-lot-${lot.id}-unit`}
                    >
                      {unit}
                    </span>
                  </span>
                </FormField>
              ))}
              <p className={`${styles.adjustHint} inv-adjust__hint`}>
                批次合计 {lotDraft.remaining} {unit}
                {lotDraft.error ? ` · ${lotDraft.error}` : ""}
              </p>
            </Stack>
          ) : (
            <FormField label="盘点后剩余" htmlFor="inventory-adjust-remaining">
              <span className="field-affix">
                <input
                  id="inventory-adjust-remaining"
                  className="field-affix__input"
                  type="number"
                  min={0}
                  value={adjustRemaining}
                  onChange={(event) => setAdjustRemaining(event.target.value)}
                  aria-describedby="inventory-adjust-remaining-unit"
                  data-testid="inventory-adjust-remaining"
                />
                <span className="field-affix__suffix" id="inventory-adjust-remaining-unit">
                  {unit}
                </span>
              </span>
            </FormField>
          )}
          <FormField label="盘点原因（必填）" htmlFor="inventory-adjust-note">
            <input
              id="inventory-adjust-note"
              className="form-input"
              value={adjustNote}
              maxLength={500}
              onChange={(event) => setAdjustNote(event.target.value)}
              placeholder="例如 月末盘点 / 包装破损"
              data-testid="inventory-adjust-note"
            />
          </FormField>
          <button
            className="btn btn--primary btn--block"
            type="button"
            disabled={!canOperate || adjustStock.isPending}
            onClick={submitAdjust}
            data-testid="inventory-adjust-submit"
          >
            {adjustStock.isPending ? "提交中…" : "确认盘点"}
          </button>
        </Stack>
      </Sheet>

      <LotManageSheet
        open={lotSheetOpen}
        item={item}
        canWrite={canWrite}
        onClose={() => setLotSheetOpen(false)}
        onFeedback={(next) =>
          setFeedback({ tone: next.tone === "error" ? "error" : "notice", text: next.text, conflict: false })
        }
      />

      <Sheet open={sheet === "threshold"} onClose={() => setSheet(null)} title="低库存阈值" subtitle={`当前生效 ${inventory.effectiveThreshold} ${unit}`}>
        <Stack gap="group">
          <FormField label="物品自定义阈值（留空使用家庭默认值）" htmlFor="inventory-threshold-input">
            <span className="field-affix">
              <input
                id="inventory-threshold-input"
                className="field-affix__input"
                type="number"
                min={0}
                value={thresholdDraft}
                onChange={(event) => setThresholdDraft(event.target.value)}
                placeholder={String(inventory.effectiveThreshold)}
                aria-describedby="inventory-threshold-input-unit"
                data-testid="inventory-threshold-input"
              />
              <span className="field-affix__suffix" id="inventory-threshold-input-unit">
                {unit}
              </span>
            </span>
          </FormField>
          <button
            className="btn btn--primary btn--block"
            type="button"
            disabled={!canOperate || threshold.isPending}
            onClick={submitThreshold}
            data-testid="inventory-threshold-submit"
          >
            {threshold.isPending ? "保存中…" : "保存阈值"}
          </button>
        </Stack>
      </Sheet>
    </section>
  );
}
