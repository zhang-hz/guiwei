/**
 * 添加物品的库存批次区。
 *
 * 职责：
 * - 新建模式：逐批录入契约字段（数量、批次号 / 来源、到期日、备注），默认 1 条、最多 50 条；
 *   数量合计必须等于物品数量，错误按行内联展示；
 * - 编辑模式：只读展示服务端已有批次，并提示到详情页库存卡调整，保存时不提交批次覆盖。
 *
 * 约束：
 * - 只使用 `LotDTO` 已有字段；契约没有生产日期与来源列，批次号输入兼作来源文字，其他说明写备注；
 * - 权限与离线由调用方决定是否渲染/禁用：viewer 不渲染本区，editor 离线时禁用并说明；
 * - 数量输入保持字符串原值，校验与提交转换在 `add-model` 纯函数层完成。
 * - 每行数量输入把单位放在 `.field-affix` 框内后缀，单位经 `aria-describedby` 关联；
 *   单位缺省为「件」，与新建物品默认提交单位一致。
 *
 * 视觉归属：本组件全部视觉在 `components/screens/AddItemLots.module.css`；
 * 不一致态只用 `data-state="mismatch"` 表达，不依赖状态类。
 */
import type { LotDTO } from "@guiwei/shared";

import { Icon } from "../../../lib/icons";
import {
  appendLotDraft,
  LOT_BATCH_NO_MAX,
  LOT_NOTE_MAX,
  lotHasDetails,
  lotsDraftTotal,
  MAX_LOTS,
  removeLotDraft,
  updateLotDraft,
  type AddItemFieldErrors,
  type AddItemLotDraft,
} from "../add-model";
import { lotExpiryText, lotTitle, lotsTotal } from "../../inventory/model";
import styles from "../../../components/screens/AddItemLots.module.css";

/** 单行字段错误的读取键；与 `add-model` 的校验键保持一致。 */
function lotFieldError(
  fieldErrors: AddItemFieldErrors,
  lot: AddItemLotDraft,
  field: "batchNo" | "expiresAt" | "quantity" | "note",
): string | undefined {
  return fieldErrors[`lots.${lot.key}.${field}`];
}

/** 行内错误文案；空错误不占位。 */
function RowError({ message, testId }: { message: string | undefined; testId: string }) {
  if (!message) return null;
  return (
    <span className={styles.error} role="alert" data-testid={testId}>
      {message}
    </span>
  );
}

/**
 * 新建模式的批次编辑区。
 *
 * @param lots 批次草稿行（至少 1 行；空白默认行表示不登记批次）。
 * @param quantity 物品数量；批次合计必须与它相等。
 * @param unit 数量单位（框内后缀；默认「件」）。
 * @param fieldErrors `validateAddItemDraft` 产出的字段错误（按行键定位）。
 * @param trackInventory 是否同时创建库存记录（默认开启）。
 * @param disabled 写不可用（离线）；禁用输入并给出说明。
 * @param onChange 新的批次行数组。
 * @param onTrackInventoryChange 切换是否同时记录库存。
 */
export function AddItemLots({
  lots,
  quantity,
  unit = "件",
  fieldErrors,
  trackInventory = true,
  disabled = false,
  onChange,
  onTrackInventoryChange,
}: {
  lots: readonly AddItemLotDraft[];
  quantity: number;
  /** 数量单位（框内后缀；默认「件」）。 */
  unit?: string;
  fieldErrors: AddItemFieldErrors;
  /** 是否同时创建库存记录（默认开启；关闭后批次只作信息记录）。 */
  trackInventory?: boolean;
  /** 写不可用（离线）；禁用输入并给出说明。 */
  disabled?: boolean;
  /** 新的批次行数组。 */
  onChange: (lots: AddItemLotDraft[]) => void;
  /** 切换是否同时记录库存。 */
  onTrackInventoryChange?: (value: boolean) => void;
}) {
  const total = lotsDraftTotal(lots);
  const registering = lots.length > 1 || lots.some(lotHasDetails);
  const mismatch = registering && total !== quantity;
  const sectionError = fieldErrors.lots;
  const full = lots.length >= MAX_LOTS;

  return (
    <section
      className={`form-section ${styles.addLots}`}
      data-testid="add-lots"
      data-state={registering ? (mismatch ? "mismatch" : "ok") : "idle"}
      aria-disabled={disabled ? "true" : undefined}
    >
      <div className={styles.head}>
        <span className="form-label">库存批次</span>
        <span
          className={styles.total}
          data-testid="add-lots-total"
          data-state={registering ? (mismatch ? "mismatch" : "ok") : "idle"}
        >
          批次合计 {total} / 物品数量 {quantity}
        </span>
      </div>
      <p className={styles.hint} data-testid="add-lots-hint">
        {trackInventory
          ? "登记批次后按库存型物品保存，批次合计必须等于物品数量；不填批次信息则按普通物品保存。"
          : "批次只作信息记录，不生成库存卡；数量合计仍需等于物品数量。"}
        最多 {MAX_LOTS} 条。
      </p>

      <label className={`${styles.toggle} tap-target`}>
        <input
          type="checkbox"
          checked={trackInventory}
          disabled={disabled || !onTrackInventoryChange}
          onChange={(event) => onTrackInventoryChange?.(event.target.checked)}
          data-testid="add-lots-track-inventory"
        />
        <span>同时记录库存（详情页显示库存卡，剩余量按批次合计维护）</span>
      </label>

      {disabled && (
        <p className={styles.notice} role="status" data-testid="add-lots-offline">
          <Icon name="globe" size={13} strokeWidth={2} />
          当前离线：批次需要联网保存，恢复网络后可编辑。
        </p>
      )}

      {sectionError ? (
        <p className={`${styles.error} ${styles.errorSection}`} role="alert" data-testid="add-lots-error">
          {sectionError}
        </p>
      ) : (
        mismatch && (
          <p
            className={`${styles.notice} ${styles.noticeWarn}`}
            role="status"
            data-testid="add-lots-mismatch"
          >
            批次合计与物品数量不一致，保存前请调整。
          </p>
        )
      )}

      {lots.map((lot, index) => {
        const batchNoError = lotFieldError(fieldErrors, lot, "batchNo");
        const expiresAtError = lotFieldError(fieldErrors, lot, "expiresAt");
        const quantityError = lotFieldError(fieldErrors, lot, "quantity");
        const noteError = lotFieldError(fieldErrors, lot, "note");
        return (
          <div className={styles.row} key={lot.key} data-testid={`add-lot-${index}`}>
            <div className={styles.rowHead}>
              <span className={styles.rowTitle}>批次 {index + 1}</span>
              <button
                className={`${styles.remove} tap-target`}
                type="button"
                disabled={disabled || lots.length <= 1}
                onClick={() => onChange(removeLotDraft(lots, lot.key))}
                data-testid={`add-lot-remove-${index}`}
              >
                删除
              </button>
            </div>
            <label className={styles.field}>
              <span className={styles.label}>批次号 / 来源</span>
              <input
                className={`add-lots__input ${styles.input}`}
                value={lot.batchNo}
                maxLength={LOT_BATCH_NO_MAX}
                placeholder="例如 2026-11-A / 山姆会员店"
                disabled={disabled}
                aria-invalid={batchNoError ? "true" : undefined}
                onChange={(event) =>
                  onChange(updateLotDraft(lots, lot.key, { batchNo: event.target.value }))
                }
                data-testid={`add-lot-batch-no-${index}`}
              />
              <RowError message={batchNoError} testId={`add-lot-error-batch-no-${index}`} />
            </label>
            <div className={styles.grid}>
              <div className={styles.field}>
                <label className={styles.label} htmlFor={`add-lot-quantity-${index}`}>
                  数量
                </label>
                <span
                  className="field-affix"
                  data-disabled={disabled ? "1" : "0"}
                  data-invalid={quantityError ? "1" : "0"}
                >
                  <input
                    id={`add-lot-quantity-${index}`}
                    className="field-affix__input"
                    type="number"
                    inputMode="numeric"
                    min={1}
                    step={1}
                    value={lot.quantity}
                    disabled={disabled}
                    aria-invalid={quantityError ? "true" : undefined}
                    aria-describedby={`add-lot-quantity-${index}-unit`}
                    onChange={(event) =>
                      onChange(updateLotDraft(lots, lot.key, { quantity: event.target.value }))
                    }
                    data-testid={`add-lot-quantity-${index}`}
                  />
                  <span className="field-affix__suffix" id={`add-lot-quantity-${index}-unit`}>
                    {unit}
                  </span>
                </span>
                <RowError message={quantityError} testId={`add-lot-error-quantity-${index}`} />
              </div>
              <label className={styles.field}>
                <span className={styles.label}>到期日</span>
                <input
                  className={`add-lots__input ${styles.input}`}
                  type="date"
                  value={lot.expiresAt}
                  disabled={disabled}
                  aria-invalid={expiresAtError ? "true" : undefined}
                  onChange={(event) =>
                    onChange(updateLotDraft(lots, lot.key, { expiresAt: event.target.value }))
                  }
                  data-testid={`add-lot-expires-at-${index}`}
                />
                <RowError message={expiresAtError} testId={`add-lot-error-expires-at-${index}`} />
              </label>
            </div>
            <label className={styles.field}>
              <span className={styles.label}>备注</span>
              <input
                className={`add-lots__input ${styles.input}`}
                value={lot.note}
                maxLength={LOT_NOTE_MAX}
                placeholder="例如 开封后冷藏"
                disabled={disabled}
                aria-invalid={noteError ? "true" : undefined}
                onChange={(event) =>
                  onChange(updateLotDraft(lots, lot.key, { note: event.target.value }))
                }
                data-testid={`add-lot-note-${index}`}
              />
              <RowError message={noteError} testId={`add-lot-error-note-${index}`} />
            </label>
          </div>
        );
      })}

      <button
        className={`${styles.add} tap-target`}
        type="button"
        disabled={disabled || full}
        onClick={() => onChange(appendLotDraft(lots, quantity))}
        data-testid="add-lots-add"
      >
        <Icon name="plus" size={14} strokeWidth={2.4} />
        {full ? `已达上限 ${MAX_LOTS} 条` : "添加批次"}
      </button>
    </section>
  );
}

/**
 * 编辑模式的批次只读区。
 *
 * 批次调整不在本页提交：PATCH 不负责批次，入口在物品详情页库存卡。
 *
 * @param lots 服务端物品快照里的批次列表。
 * @param unit 批次数量单位（来自物品，默认「件」）。
 */
export function EditItemLots({ lots, unit = "件" }: { lots: readonly LotDTO[]; unit?: string }) {
  return (
    <div className={`form-section ${styles.addLots}`} data-testid="add-lots-readonly">
      <div className={styles.head}>
        <span className="form-label">库存批次</span>
        <span className={styles.total}>
          {lots.length > 0 ? `${lots.length} 条 · 合计 ${lotsTotal(lots)} ${unit}` : "—"}
        </span>
      </div>
      <p className={styles.hint} data-testid="add-lots-readonly-hint">
        {lots.length > 0
          ? "批次在详情页库存卡调整。"
          : "还没有批次记录。批次在详情页库存卡调整。"}
      </p>
      {lots.map((lot, index) => (
        <div
          className={styles.readRow}
          key={lot.id}
          data-testid={`add-lots-readonly-row-${index}`}
        >
          <span className={styles.readBody}>
            <span className={styles.readTitle}>{lotTitle(lot)}</span>
            <span className={styles.readMeta}>
              {lotExpiryText(lot)}
              {lot.note ? ` · ${lot.note}` : ""}
            </span>
          </span>
          <span className={styles.readQty}>{lot.quantity}</span>
        </div>
      ))}
    </div>
  );
}
