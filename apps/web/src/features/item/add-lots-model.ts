/**
 * 添加物品的批次草稿与校验纯函数。
 *
 * 职责：新建物品时逐批录入的批次行（批次号 / 到期日 / 数量 / 备注）、行增删与数量同步、
 * 批次校验、批次合计，以及草稿 → `CreateItemRequest.lots` 的映射。
 *
 * 边界：
 * - 只使用 `LotDTO` 已有字段（`batchNo` / `expiresAt` / `quantity` / `note`），
 *   契约没有生产日期与来源字段，批次号输入兼作来源文字，其他说明写入备注；
 * - 默认一条空白行表示「不登记批次」，填写任一业务字段或拆成多行后才提交并校验；
 * - 数量保存输入原值（字符串），提交前统一转正整数；错误键 `lots.<key>.<field>`
 *   与批次组件、服务端字段错误保持同一口径。
 */
import type { CreateItemRequest } from "@guiwei/shared";

/** 新建物品时逐批录入的批次草稿。 */
export interface AddItemLotDraft {
  /** 本地行键（React key 与错误定位；不提交）。 */
  key: string;
  /** 批次号 / 来源文字（契约 `batchNo`，可空）。 */
  batchNo: string;
  /** 到期自然日 `YYYY-MM-DD`（空串表示未填）。 */
  expiresAt: string;
  /** 批次数量输入原值（提交时转正整数）。 */
  quantity: string;
  /** 备注（契约 `note`，可空）。 */
  note: string;
}

/** 一次创建最多提交的批次数（与 `CreateItemRequest.lots` 契约一致）。 */
export const MAX_LOTS = 50;

/** 单批次数量上限（与 `CreateLotRequest.quantity` 契约一致）。 */
export const MAX_LOT_QUANTITY = 999999;

/** 批次号最大长度（与 `LotDTO.batchNo` 契约一致）。 */
export const LOT_BATCH_NO_MAX = 80;

/** 批次备注最大长度（与 `LotDTO.note` 契约一致）。 */
export const LOT_NOTE_MAX = 500;

/** 生成默认批次行：数量跟随物品数量，批次信息留空表示暂不登记批次。 */
export function createLotDraft(quantity: number, key = "lot-1"): AddItemLotDraft {
  return {
    key,
    batchNo: "",
    expiresAt: "",
    quantity: Number.isFinite(quantity) ? String(quantity) : "",
    note: "",
  };
}

/** 批次行是否填写了契约业务字段；留空表示用户没有登记批次。 */
export function lotHasDetails(lot: AddItemLotDraft): boolean {
  return (
    lot.batchNo.trim().length > 0 ||
    lot.expiresAt.trim().length > 0 ||
    lot.note.trim().length > 0
  );
}

/** 批次合计；空值与非正数量按 0 计，只用于展示与汇总校验。 */
export function lotsDraftTotal(lots: readonly AddItemLotDraft[]): number {
  let total = 0;
  for (const lot of lots) {
    const value = Number(lot.quantity.trim());
    if (Number.isSafeInteger(value) && value > 0) total += value;
  }
  return total;
}

/** 生成本批批次行没有用过的稳定行键（`lot-<n>`；不依赖时间/随机数）。 */
function nextLotKey(lots: readonly AddItemLotDraft[]): string {
  let max = 0;
  for (const lot of lots) {
    const match = /^lot-(\d+)$/u.exec(lot.key);
    if (match) max = Math.max(max, Number(match[1]));
  }
  return `lot-${max + 1}`;
}

/** 修改一行批次；键不存在时原样返回。 */
export function updateLotDraft(
  lots: readonly AddItemLotDraft[],
  key: string,
  patch: Partial<Omit<AddItemLotDraft, "key">>,
): AddItemLotDraft[] {
  return lots.map((lot) => (lot.key === key ? { ...lot, ...patch } : lot));
}

/**
 * 追加一行批次；达到上限时保持原样。
 *
 * 新行数量预填「物品数量 - 已有批次合计」，剩余为 0 时留空，
 * 让用户先调整已有分配，而不是静默生成一条合计超额的批次。
 */
export function appendLotDraft(
  lots: readonly AddItemLotDraft[],
  quantity: number,
): AddItemLotDraft[] {
  if (lots.length >= MAX_LOTS) return [...lots];
  const remaining = quantity - lotsDraftTotal(lots);
  return [
    ...lots,
    {
      key: nextLotKey(lots),
      batchNo: "",
      expiresAt: "",
      quantity: remaining > 0 ? String(remaining) : "",
      note: "",
    },
  ];
}

/** 删除一行批次；至少保留 1 行（默认行留空即表示不登记批次）。 */
export function removeLotDraft(
  lots: readonly AddItemLotDraft[],
  key: string,
): AddItemLotDraft[] {
  if (lots.length <= 1) return [...lots];
  return lots.filter((lot) => lot.key !== key);
}

/**
 * 物品数量变化时同步默认批次行。
 *
 * 只有「唯一且未填写批次信息」的默认行跟随物品数量；用户已录入批次号/到期日/备注
 * 或拆成多行后不再自动改数量，避免覆盖手动分配。
 */
export function syncLotsQuantity(
  lots: readonly AddItemLotDraft[],
  quantity: number,
): AddItemLotDraft[] {
  if (lots.length !== 1) return [...lots];
  const only = lots[0];
  if (!only || lotHasDetails(only)) return [...lots];
  const next = Number.isFinite(quantity) ? String(quantity) : "";
  if (only.quantity === next) return [...lots];
  return [{ ...only, quantity: next }];
}

/** 批次数量校验；`null` 表示合法。 */
export function lotQuantityError(raw: string): string | null {
  const value = raw.trim();
  if (!value) return "请填写批次数量";
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1) return "批次数量需为大于 0 的整数";
  if (parsed > MAX_LOT_QUANTITY) return `单批数量最多 ${MAX_LOT_QUANTITY}`;
  return null;
}

/**
 * 到期日校验；空值合法（契约允许无到期日）。
 *
 * 除格式外还校验真实日历日，避免 `2026-02-30` 这类被 `Date` 自动进位的日期。
 */
export function lotExpiryError(raw: string): string | null {
  const value = raw.trim();
  if (!value) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(value)) return "到期日格式应为 YYYY-MM-DD";
  const [year, month, day] = value.split("-").map(Number) as [number, number, number];
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return "到期日不是有效日期";
  }
  return null;
}

/** 重复批次号（忽略大小写与首尾空白）；返回行键 → 可读原因。 */
function duplicateBatchNoErrors(lots: readonly AddItemLotDraft[]): Map<string, string> {
  const firstIndex = new Map<string, number>();
  const errors = new Map<string, string>();
  lots.forEach((lot, index) => {
    const value = lot.batchNo.trim();
    if (!value) return;
    const normalized = value.toLowerCase();
    const first = firstIndex.get(normalized);
    if (first === undefined) {
      firstIndex.set(normalized, index);
      return;
    }
    errors.set(lot.key, `批次号「${value}」与第 ${first + 1} 行重复`);
  });
  return errors;
}

/**
 * 校验批次区。
 *
 * 只有用户开始登记批次（存在业务字段或超过 1 行）时才要求完整校验；
 * 默认的空白行代表「不登记批次」，不产生错误也不提交。
 *
 * @param quantity 物品数量；批次合计必须与它相等（库存与批次汇总口径一致）。
 */
export function validateLotsDraft(
  lots: readonly AddItemLotDraft[],
  quantity: number,
): Record<string, string> {
  const errors: Record<string, string> = {};
  if (lots.length > MAX_LOTS) errors.lots = `批次最多 ${MAX_LOTS} 条`;
  const registering = lots.length > 1 || lots.some(lotHasDetails);
  if (!registering) return errors;
  if (lots.length === 0) {
    errors.lots = "至少保留 1 条批次";
    return errors;
  }
  let quantitiesValid = true;
  for (const lot of lots) {
    const quantityError = lotQuantityError(lot.quantity);
    if (quantityError) {
      errors[`lots.${lot.key}.quantity`] = quantityError;
      quantitiesValid = false;
    }
    if (lot.batchNo.trim().length > LOT_BATCH_NO_MAX) {
      errors[`lots.${lot.key}.batchNo`] = `批次号最多 ${LOT_BATCH_NO_MAX} 个字符`;
    }
    const expiryError = lotExpiryError(lot.expiresAt);
    if (expiryError) errors[`lots.${lot.key}.expiresAt`] = expiryError;
    if (lot.note.trim().length > LOT_NOTE_MAX) {
      errors[`lots.${lot.key}.note`] = `批次备注最多 ${LOT_NOTE_MAX} 个字符`;
    }
  }
  for (const [key, message] of duplicateBatchNoErrors(lots)) {
    errors[`lots.${key}.batchNo`] = message;
  }
  if (quantitiesValid) {
    const total = lotsDraftTotal(lots);
    if (total !== quantity) {
      errors.lots = `批次合计 ${total}，与物品数量 ${quantity} 不一致`;
    }
  }
  return errors;
}

/** 契约里可提交的批次行（`LotDTO` 去掉服务端字段）。 */
export type CreateItemLotInput = NonNullable<CreateItemRequest["lots"]>[number];

/**
 * 草稿批次 → 创建请求的批次数组。
 *
 * 未登记批次（默认且没有业务字段）返回空数组；一旦用户填写批次或拆成多行，
 * 所有行都提交，数量与备注去空白后为空写成 `null`。
 */
export function toCreateLotInputs(lots: readonly AddItemLotDraft[]): CreateItemLotInput[] {
  const registering = lots.length > 1 || lots.some(lotHasDetails);
  if (!registering) return [];
  return lots.map((lot) => ({
    batchNo: lot.batchNo.trim() || null,
    expiresAt: lot.expiresAt.trim() || null,
    quantity: Number(lot.quantity),
    note: lot.note.trim() || null,
  }));
}
