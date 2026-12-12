/**
 * 库存与批次视图模型。
 *
 * 职责：把 `InventoryDTO`/`LotDTO` 映射为概览、批次状态、FEFO 建议文案与库存写错误文案。
 * 边界：数量只展示服务端值，不在客户端结算；`remaining` 是唯一扣减口径，
 * `total` 只是历史入账基准。批次过期判断按自然日比较，避免时区把当天到期提前成“已过期”。
 */
import type {
  FefoSuggestionResponse,
  InventoryDTO,
  LotDTO,
  StockLog,
  StockMutationResponse,
} from "@guiwei/shared";

import { isAppError } from "../../data/http/app-error";
import { formatCompactDateTime } from "../../lib/datetime";

/** 库存操作种类（用于成功反馈文案）。 */
export type StockActionKind = "take" | "restock" | "adjust" | "threshold";

/** 库存写错误的展示模型。 */
export interface StockErrorFeedback {
  tone: "error" | "notice";
  text: string;
  /** 版本冲突：调用方应重新拉取物品/库存/批次。 */
  conflict: boolean;
}

/** 批次状态：无到期日 / 已过期 / 7 天内到期 / 正常。 */
export type LotStatus = "undated" | "expired" | "expiring" | "ok";

/** 默认临期窗口（天）；家庭设置未下发时用于展示，不影响服务端提醒口径。 */
export const LOT_EXPIRING_DAYS = 7;

/** 库存存量档位：零库存 / 低库存 / 正常。 */
export function stockLevel(inventory: Pick<InventoryDTO, "remaining" | "low">): "out" | "low" | "ok" {
  if (inventory.remaining <= 0) return "out";
  return inventory.low ? "low" : "ok";
}

/** 库存存量档位文案。 */
export function stockLevelLabel(inventory: Pick<InventoryDTO, "remaining" | "low">): string {
  switch (stockLevel(inventory)) {
    case "out":
      return "已用完";
    case "low":
      return "低库存";
    default:
      return "库存充足";
  }
}

/** 阈值来源说明：物品覆盖值或家庭比例派生值。 */
export function thresholdSourceText(
  inventory: Pick<InventoryDTO, "lowThreshold" | "effectiveThreshold">,
): string {
  return inventory.lowThreshold === null ? "家庭默认阈值" : "物品自定义阈值";
}

/** 剩余量百分比，仅用于概览条。 */
export function stockPercent(inventory: Pick<InventoryDTO, "remaining" | "total">): number {
  if (inventory.total <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((inventory.remaining / inventory.total) * 100)));
}

/** 数量输入校验结果；`null` 表示合法。 */
export function amountError(
  raw: string,
  options: { max?: number; label: string } = { label: "数量" },
): string | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return `请填写${options.label}`;
  if (!/^\d+$/u.test(trimmed)) return `${options.label}必须是整数`;
  const value = Number(trimmed);
  if (!Number.isSafeInteger(value) || value < 1) return `${options.label}至少为 1`;
  if (options.max !== undefined && value > options.max) {
    return `${options.label}不能超过 ${options.max}`;
  }
  return null;
}

/** 盘点数量输入校验（允许 0）。 */
export function remainingError(raw: string, max = 999999): string | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return "请填写盘点后的剩余量";
  if (!/^\d+$/u.test(trimmed)) return "剩余量必须是整数";
  const value = Number(trimmed);
  if (!Number.isSafeInteger(value) || value < 0) return "剩余量不能为负";
  if (value > max) return `剩余量不能超过 ${max}`;
  return null;
}

/** 今日自然日（本地时区，`YYYY-MM-DD`）。 */
export function todayIsoDate(now: Date = new Date()): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/** 两个自然日之间的整天差（`to - from`，按 ISO 日期解析为 UTC 零点）。 */
function dayDifference(fromIso: string, toIso: string): number {
  const from = Date.parse(`${fromIso}T00:00:00Z`);
  const to = Date.parse(`${toIso}T00:00:00Z`);
  if (Number.isNaN(from) || Number.isNaN(to)) return Number.NaN;
  return Math.round((to - from) / 86_400_000);
}

/** 批次状态：以今日自然日为基准，7 天内到期算临期。 */
export function lotStatus(lot: Pick<LotDTO, "expiresAt">, today: string = todayIsoDate()): LotStatus {
  if (!lot.expiresAt) return "undated";
  const diff = dayDifference(today, lot.expiresAt);
  if (Number.isNaN(diff)) return "undated";
  if (diff < 0) return "expired";
  if (diff <= LOT_EXPIRING_DAYS) return "expiring";
  return "ok";
}

/** 批次状态文案。 */
export function lotStatusLabel(status: LotStatus): string {
  switch (status) {
    case "expired":
      return "已过期";
    case "expiring":
      return `${LOT_EXPIRING_DAYS} 天内到期`;
    case "undated":
      return "无到期日";
    default:
      return "保质期内";
  }
}

/** 批次标题：批次号缺失时用可读占位，不伪造编号。 */
export function lotTitle(lot: Pick<LotDTO, "batchNo">): string {
  return lot.batchNo?.trim() ? lot.batchNo : "未标注批次";
}

/** 批次到期文案。 */
export function lotExpiryText(lot: Pick<LotDTO, "expiresAt">): string {
  return lot.expiresAt ? `到期 ${lot.expiresAt}` : "无到期日";
}

/** 批次合计（服务端 `remaining` 的批次口径）。 */
export function lotsTotal(lots: readonly Pick<LotDTO, "quantity">[]): number {
  return lots.reduce((sum, lot) => sum + lot.quantity, 0);
}

/** FEFO 建议行文案；服务端只建议，实际事务可能因并发变化。 */
export function fefoLines(
  response: FefoSuggestionResponse | undefined,
  unit: string,
): { lotId: string; title: string; text: string }[] {
  if (!response) return [];
  return response.suggestions.map((suggestion) => ({
    lotId: suggestion.lotId,
    title: lotTitle(suggestion),
    text: `${lotExpiryText(suggestion)} · 从该批次取 ${suggestion.amount} ${unit}（现有 ${suggestion.quantity} ${unit}）`,
  }));
}

/** 盘点批次草稿：按批次输入数量的合计与校验。 */
export function adjustLotDraft(
  lots: readonly LotDTO[],
  drafts: Readonly<Record<string, string>>,
): { remaining: number; lotCounts: { lotId: string; quantity: number }[]; error: string | null } {
  let remaining = 0;
  const lotCounts: { lotId: string; quantity: number }[] = [];
  for (const lot of lots) {
    const raw = drafts[lot.id] ?? String(lot.quantity);
    const trimmed = raw.trim();
    if (!/^-?\d+$/u.test(trimmed)) {
      return { remaining: 0, lotCounts: [], error: `批次「${lotTitle(lot)}」数量必须是整数` };
    }
    const quantity = Number(trimmed);
    if (!Number.isSafeInteger(quantity) || quantity < 0) {
      return { remaining: 0, lotCounts: [], error: `批次「${lotTitle(lot)}」数量不能为负` };
    }
    remaining += quantity;
    lotCounts.push({ lotId: lot.id, quantity });
  }
  return { remaining, lotCounts, error: null };
}

/** 阈值草稿校验：空串表示恢复派生阈值，否则必须是非负整数。 */
export function thresholdDraftError(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;
  if (!/^\d+$/u.test(trimmed)) return "阈值必须是非负整数";
  return null;
}

/** 把阈值草稿转成请求值：空串 → `null`（回到派生值）。 */
export function thresholdDraftValue(raw: string): number | null {
  const trimmed = raw.trim();
  return trimmed.length === 0 ? null : Number(trimmed);
}

/**
 * 库存写失败的可读文案。
 *
 * 409 两种语义要分开：
 * - `STOCK_INSUFFICIENT`：数量不足，服务端不截断，提示实际剩余与请求量；
 * - `STOCK_CONFLICT` / `CONFLICT`：版本已被家人更新，提示已重新加载后重试。
 */
export function describeStockError(error: unknown, unit = "件"): StockErrorFeedback {
  if (isAppError(error)) {
    if (error.code === "STOCK_INSUFFICIENT") {
      const remaining = error.remaining;
      const requested = error.requested;
      const detail =
        remaining !== undefined && requested !== undefined
          ? `当前只剩 ${remaining} ${unit}，本次需要 ${requested} ${unit}`
          : "剩余数量不足";
      return { tone: "error", text: `库存不足：${detail}，数量没有变化。`, conflict: true };
    }
    if (error.code === "STOCK_CONFLICT" || (error.status === 409 && error.code === "CONFLICT")) {
      return {
        tone: "notice",
        text: "库存刚被其他成员改动，已重新加载最新数量；请确认后再试。",
        conflict: true,
      };
    }
    if (error.status === 409) {
      return {
        tone: "notice",
        text: "库存状态已变化，已重新加载最新数量；请确认后再试。",
        conflict: true,
      };
    }
    if (error.status === 428) {
      return { tone: "error", text: "页面已过期，请刷新后重试。", conflict: false };
    }
    if (error.status === 403) {
      return { tone: "error", text: "你没有操作库存的权限。", conflict: false };
    }
    if (error.status === 404) {
      return { tone: "error", text: "物品或批次已经不存在，刷新后再试。", conflict: false };
    }
    if (error.status === 422) {
      const field = error.fieldErrors?.[0]?.message;
      return {
        tone: "error",
        text: field || "数量或原因不合法，请检查后再试。",
        conflict: false,
      };
    }
    if (error.status === 429) {
      return { tone: "error", text: "操作太频繁，请稍后再试。", conflict: false };
    }
    if (error.isNetworkError) {
      return {
        tone: "error",
        text: "网络不可用，库存操作没有提交；恢复网络后重试。",
        conflict: false,
      };
    }
    if (error.status >= 500) {
      return { tone: "error", text: "库存服务暂时不可用，请稍后重试。", conflict: false };
    }
    return { tone: "error", text: error.title || "库存操作没有完成，请重试。", conflict: false };
  }
  if (error instanceof Error && error.message) {
    return { tone: "error", text: error.message, conflict: false };
  }
  return { tone: "error", text: "库存操作没有完成，请重试。", conflict: false };
}

/** 库存写成功的一句话反馈。 */
export function stockSuccessText(
  kind: StockActionKind,
  response: Pick<StockMutationResponse, "inventory" | "lowStock" | "log">,
  unit: string,
): string {
  const { inventory, lowStock, log } = response;
  const lowSuffix = lowStock ? `，已低于阈值 ${inventory.effectiveThreshold} ${unit}` : "";
  switch (kind) {
    case "take":
      return `已取用 ${Math.abs(log.amount)} ${unit}，剩余 ${inventory.remaining} ${unit}${lowSuffix}`;
    case "restock":
      return `已补货 ${log.amount} ${unit}，现有 ${inventory.remaining} ${unit}`;
    case "adjust":
      return `盘点完成，剩余 ${inventory.remaining} ${unit}${lowSuffix}`;
    case "threshold":
      return `低库存阈值已更新为 ${inventory.effectiveThreshold} ${unit}`;
  }
}

/** 库存流水动作的可读名；未知值原样展示，不吞掉服务端数据。 */
export function stockActionLabel(action: StockLog["action"] | string): string {
  switch (action) {
    case "in":
      return "补货入库";
    case "out":
      return "取用出库";
    case "adjust":
      return "盘点调整";
    default:
      return String(action);
  }
}

/** 带符号数量文案：out 为负、in 为正、adjust 为差值。 */
export function stockLogAmountText(log: Pick<StockLog, "amount">, unit: string): string {
  const sign = log.amount > 0 ? "+" : "";
  return `${sign}${log.amount} ${unit}`;
}

/** 流水标题：动作 + 数量，例如「取用出库 · -1 件」。 */
export function stockLogTitle(log: Pick<StockLog, "action" | "amount">, unit: string): string {
  return `${stockActionLabel(log.action)} · ${stockLogAmountText(log, unit)}`;
}

/** 流水时间：转发到唯一时间工具（家庭时区、同年省略年份、不显示秒）。 */
export function stockLogTimeText(at: string, timeZone?: string): string {
  return formatCompactDateTime(at, { timeZone });
}

/** 流水次要信息：操作成员（系统任务为空）+ 备注。 */
export function stockLogMetaText(log: Pick<StockLog, "byMember" | "note">): string {
  const parts: string[] = [];
  if (log.byMember) parts.push(log.byMember.displayName);
  if (log.note?.trim()) parts.push(log.note.trim());
  return parts.join(" · ");
}

/** 多页流水扁平化（页面只需顺序渲染）。 */
export function flattenStockLogs(
  pages: readonly { items: readonly StockLog[] }[] | undefined,
): StockLog[] {
  return (pages ?? []).flatMap((page) => [...page.items]);
}
