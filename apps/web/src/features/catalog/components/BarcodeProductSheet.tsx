/**
 * 「条码商品」对话框：一次商品查询的完整表面。
 *
 * 职责：重绘条码与数字、显示名称/品牌/厂家三列表格、承载查询中/命中/未收录/
 * 目录不可用/失败/离线状态，并提供唯一主按钮与「重新扫描」次级动作。
 *
 * 边界：不发起查询、不持有开关状态、不做导航；查询预算与路由交接由 `screens/Scan`
 * 持有。本组件只消费传入的状态并回调用户选择。对话框是扫码域私有组合（共享 Sheet +
 * 本域内容），不是共享组件；标签码 `/scan/code` 不复用。
 *
 * 依赖方向：features/catalog → components/layout（Sheet/ActionBar）与同域条码图形；
 * 不依赖页面、数据层或路由。
 *
 * 关键不变量：
 * - 主按钮只有「确认生成物品」（命中）与「手动生成物品」（其余）两种终态文案；
 * - 查询中主按钮禁用并显示查询文案，不出现「再次查询」；
 * - 表格固定三列「名称 / 品牌 / 厂家」，空值显示「—」且读屏为「暂无」；
 * - 条码图形可访问名称包含制式与完整数字。
 */
import type { CatalogProduct } from "@guiwei/shared";
import type { BarcodeFormat } from "@guiwei/shared/pure";

import { ActionBar } from "../../../components/layout/ActionBar";
import { Sheet } from "../../../components/layout/Sheet";
import { Icon } from "../../../lib/icons";
import { BARCODE_FORMAT_LABELS, BarcodeGraphic, barcodeGroups } from "../scan-visuals";
import styles from "./barcode-product-sheet.module.css";

/** 对话框可渲染的查询状态。 */
export type BarcodeProductDialogState =
  | { status: "loading" }
  | { status: "hit"; product: CatalogProduct }
  | { status: "miss" }
  | { status: "unavailable" }
  | { status: "failure"; message: string }
  | { status: "offline" };

/** 未命中时进入 `/add` 的查询口径。 */
export type BarcodeProductMissLookup = "miss" | "unavailable";

/** 「条码商品」对话框的展示与回调属性。 */
export interface BarcodeProductSheetProps {
  /** 是否打开；`false` 时 Sheet 播退出场。 */
  open: boolean;
  /** 展示数字；UPC-A 12 位、UPC-E 8 位，其余为规范化位数。 */
  barcode: string;
  /** 本地解码/校验得到的制式。 */
  format: BarcodeFormat;
  /** 当前查询状态（由页面按查询结果与离线标记归纳）。 */
  state: BarcodeProductDialogState;
  /** 关闭对话框并回到取景；Esc/遮罩/关闭钮/重新扫描共用。 */
  onClose: () => void;
  /** 命中后确认生成物品，携带商品资料进入 `/add`。 */
  onConfirm: (product: CatalogProduct) => void;
  /** 未收录/不可用/失败/离线时手动生成物品，保留条码但不携带商品字段。 */
  onManual: (lookup: BarcodeProductMissLookup) => void;
}

/** 状态 → 状态区文案与播报角色。 */
function stateMessage(state: BarcodeProductDialogState): { text: string; alert: boolean } {
  switch (state.status) {
    case "loading":
      return { text: "正在查询商品信息……", alert: false };
    case "hit":
      return { text: "已找到商品信息", alert: false };
    case "miss":
      return { text: "没查到这个条码的商品，可以手动填写", alert: false };
    case "unavailable":
      return { text: "商品目录暂时不可用，可以手动填写", alert: false };
    case "failure":
      return { text: state.message, alert: true };
    case "offline":
      return { text: "离线时不能查询商品，联网后可重新扫码", alert: true };
  }
}

/** 表格单元格：空值与空串一律显示「—」，读屏文案为「暂无」。 */
function TableValue({
  value,
  testId,
}: {
  value: string | null | undefined;
  testId: string;
}) {
  const text = (value ?? "").trim();
  if (text.length === 0) {
    return (
      <td data-testid={testId} data-empty="1">
        <span className={styles.emptyMark} aria-hidden="true">
          —
        </span>
        <span className="sr-only">暂无</span>
      </td>
    );
  }
  return (
    <td data-testid={testId} data-empty="0">
      {text}
    </td>
  );
}

/**
 * 渲染条码商品对话框。
 *
 * @param props 见 {@link BarcodeProductSheetProps}；所有查询状态由页面提供。
 */
export function BarcodeProductSheet({
  open,
  barcode,
  format,
  state,
  onClose,
  onConfirm,
  onManual,
}: BarcodeProductSheetProps) {
  const hit = state.status === "hit";
  const loading = state.status === "loading";
  const message = stateMessage(state);
  const formatLabel = BARCODE_FORMAT_LABELS[format];
  const lookup: BarcodeProductMissLookup = state.status === "miss" ? "miss" : "unavailable";

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="条码商品"
      detent="large"
      testId="barcode-product-sheet"
      initialFocus=".sheet__title"
      footer={
        <ActionBar
          primary={{
            label: hit ? "确认生成物品" : "手动生成物品",
            onClick: () => {
              if (state.status === "hit") onConfirm(state.product);
              else onManual(lookup);
            },
            icon: hit ? "check" : "pencil",
            busy: loading,
            busyLabel: "正在查询商品信息",
            testId: "barcode-product-primary",
          }}
          secondary={{
            label: "重新扫描",
            onClick: onClose,
            testId: "barcode-product-rescan",
          }}
        />
      }
    >
      <div
        className={styles.dialog}
        data-testid="barcode-product-dialog"
        data-state={state.status}
        data-lookup={
          hit ? "hit" : state.status === "miss" ? "miss" : loading ? "pending" : "unavailable"
        }
      >
        <div className={styles.barcodeCard}>
          <BarcodeGraphic barcode={barcode} format={format} className={styles.barcodeGraphic} />
          <div className={styles.barcodeMeta}>
            <span className={styles.barcodeDigits} data-testid="barcode-product-digits">
              {barcodeGroups(barcode, format).join(" ")}
            </span>
            <span className={styles.barcodeFormat} data-testid="barcode-product-format">
              {formatLabel}
            </span>
          </div>
        </div>

        <table
          className={styles.table}
          data-testid="barcode-product-table"
          aria-busy={loading || undefined}
        >
          <caption className="sr-only">商品资料</caption>
          <thead>
            <tr>
              <th scope="col">名称</th>
              <th scope="col">品牌</th>
              <th scope="col">厂家</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              [0, 1, 2].map((row) => (
                <tr key={row}>
                  <td className={styles.skeletonCell} colSpan={3}>
                    <span
                      className={styles.skeleton}
                      data-row={row}
                      data-testid={`barcode-product-skeleton-${row}`}
                    />
                  </td>
                </tr>
              ))
            ) : (
              <tr>
                <TableValue
                  value={state.status === "hit" ? state.product.name : null}
                  testId="barcode-product-name"
                />
                <TableValue
                  value={state.status === "hit" ? state.product.brand : null}
                  testId="barcode-product-brand"
                />
                <TableValue
                  value={state.status === "hit" ? state.product.manufacturer ?? "" : null}
                  testId="barcode-product-manufacturer"
                />
              </tr>
            )}
          </tbody>
        </table>

        {/* 命中时表格已表达结果，只保留读屏播报，避免在对话框里多一行状态文案。 */}
        <p
          className={hit ? "sr-only" : styles.message}
          data-tone={message.alert ? "alert" : "normal"}
          role={message.alert ? "alert" : "status"}
          aria-live={message.alert ? undefined : "polite"}
          aria-atomic="true"
          data-testid="barcode-product-status"
        >
          {message.alert && <Icon name="shield" size={15} strokeWidth={2} />}
          <span>{message.text}</span>
        </p>

        <p className={styles.privacy}>商品条码只用于查询商品资料。</p>
      </div>
    </Sheet>
  );
}
