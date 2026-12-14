/**
 * 物品手动填写字段、价格/条码/尺寸/规格校验与详情展示行。
 *
 * 职责：把「厂家 / 型号 / 价格 / 条码 / 尺寸 / 规格」等手动字段的输入、校验、契约映射
 * 与详情展示统一收口为纯函数；添加表单、编辑回填与详情信息区共用同一套规则。
 *
 * 边界：
 * - 价格以「元」字符串录入、以「分」整数提交（契约 `purchasePriceCents` + `currency`）；
 *   当前币种固定 CNY，空价格提交 null 并同时清空币种；
 * - 条码按常见零售码长度（8/12/13/14 位纯数字）校验，空值合法；长度上限与契约一致；
 * - 尺寸以厘米录入，三边要么全空（不提交）、要么全为 0–1000 的正数；
 * - 规格行允许空白行（提交时丢弃），填写一半的行给出字段级错误；分类/标签会额外占用
 *   两条规格行，因此总行数上限按 20 条统一校验；
 * - 详情展示有两档口径：`itemCoreInfoRows`/`itemAttributeRows` 只返回有值字段（紧凑摘要）；
 *   `itemDetailInfoGroups` 面向详情信息区，缺失字段渲染「—」，以便区分「没填写」与「没有这个字段」；
 * - 颜色行统一显示中文 label 与规范色块；未知色名显示原文且不伪造色块。
 * - 形状不是物品字段：详情不输出形状行，也不从旧 `attributes` 值做展示兜底。
 */
import type { CreateItemRequest, ItemDTO, ItemSpec } from "@guiwei/shared";
import { itemColorLabel, normalizeItemColor } from "@guiwei/shared";

import { formatDateTime } from "../../lib/datetime";

/** 品牌最大长度（与 `CreateItemRequest.brand` 契约一致）。 */
export const BRAND_MAX = 80;

/** 厂家最大长度（与 `CreateItemRequest.manufacturer` 契约一致）。 */
export const MANUFACTURER_MAX = 80;

/** 型号最大长度（与 `CreateItemRequest.modelName` 契约一致）。 */
export const MODEL_NAME_MAX = 80;

/** 条码最大长度（与 `CreateItemRequest.barcode` 契约一致）。 */
export const BARCODE_MAX = 14;

/** 价格上限（分）：99,999,999.99 元。 */
export const PRICE_MAX_CENTS = 9_999_999_999;

/** 尺寸单边上限（厘米，与契约 `dimensionsCm` 一致）。 */
export const SIZE_MAX_CM = 1000;

/** 规格名称最大长度（与 `ItemSpec.label` 契约一致）。 */
export const SPEC_LABEL_MAX = 40;

/** 规格值最大长度（与 `ItemSpec.value` 契约一致）。 */
export const SPEC_VALUE_MAX = 200;

/** 规格总行数上限（与 `CreateItemRequest.specs` 契约一致）。 */
export const SPEC_MAX_ROWS = 20;

/** 手动填写的核心信息草稿（空串表示未填）。 */
export interface ItemInfoDraft {
  brand: string;
  manufacturer: string;
  modelName: string;
  /** 价格输入原值（元，字符串便于保留半成品输入）。 */
  priceYuan: string;
}

/** 尺寸输入原值（长/宽/高，厘米；空串表示未填）。 */
export type SizeDraft = [string, string, string];

/** 价格解析结果：空串合法（`cents=null`）。 */
export type PriceParse =
  | { ok: true; cents: number | null }
  | { ok: false; message: string };

/** 空的核心信息草稿。 */
export function createItemInfoDraft(): ItemInfoDraft {
  return { brand: "", manufacturer: "", modelName: "", priceYuan: "" };
}

/** 从服务端物品回填核心信息（旧数据/缺省字段按空串处理）。 */
export function itemInfoFromItem(item: ItemDTO): ItemInfoDraft {
  return {
    brand: item.brand ?? "",
    manufacturer: item.manufacturer ?? "",
    modelName: item.modelName ?? "",
    priceYuan: priceYuanFromCents(item.purchasePriceCents),
  };
}

/**
 * 分 → 元输入值。
 *
 * @param cents 分（整数，可空）。
 * @returns 元字符串；无价格返回空串，整数元不带小数，含角分时保留两位。
 */
export function priceYuanFromCents(cents: number | null | undefined): string {
  if (cents === null || cents === undefined || !Number.isInteger(cents) || cents < 0) return "";
  const whole = Math.floor(cents / 100);
  const fraction = cents % 100;
  return fraction === 0 ? String(whole) : `${whole}.${String(fraction).padStart(2, "0")}`;
}

/**
 * 元输入 → 分。
 *
 * @param raw 用户输入（允许空串；最多两位小数；不允许负数）。
 * @returns 合法时 `cents` 为整数或 null；非法时给出可读原因。
 */
export function priceCentsFromYuan(raw: string): PriceParse {
  const value = raw.trim();
  if (value.length === 0) return { ok: true, cents: null };
  if (!/^\d+(?:\.\d{1,2})?$/u.test(value)) {
    return { ok: false, message: "价格需为不小于 0 的数字，最多两位小数" };
  }
  const [whole = "0", fraction = ""] = value.split(".");
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  if (!Number.isSafeInteger(cents)) {
    return { ok: false, message: "价格超出可保存范围" };
  }
  if (cents > PRICE_MAX_CENTS) {
    return { ok: false, message: "价格不能超过 99,999,999.99 元" };
  }
  return { ok: true, cents };
}

/**
 * 展示价格（详情信息区）。
 *
 * @param cents 分（可空）。
 * @param currency 币种（空/CNY 用 ¥，其余显示币种代码）。
 * @returns 形如 `¥29.90`；无价格返回 null（调用方不渲染该行）。
 */
export function formatPrice(
  cents: number | null | undefined,
  currency: string | null | undefined,
): string | null {
  if (cents === null || cents === undefined || !Number.isInteger(cents) || cents < 0) return null;
  const amount = `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, "0")}`;
  if (!currency || currency === "CNY") return `¥${amount}`;
  return `${currency} ${amount}`;
}

/** 条码校验；空值合法（条码为可选手填字段）。 */
export function barcodeError(raw: string): string | null {
  const value = raw.trim();
  if (value.length === 0) return null;
  if (!/^\d+$/u.test(value)) return "条码只能包含数字";
  if (![8, 12, 13, 14].includes(value.length)) {
    return "条码应为 8、12、13 或 14 位数字";
  }
  return null;
}

/** 校验核心信息与条码；键与请求字段同名，便于 422 字段错误直接覆盖。 */
export function validateItemInfo(
  info: ItemInfoDraft,
  barcode: string,
): Record<string, string> {
  const errors: Record<string, string> = {};
  if (info.brand.trim().length > BRAND_MAX) errors.brand = `品牌最多 ${BRAND_MAX} 个字符`;
  if (info.manufacturer.trim().length > MANUFACTURER_MAX) {
    errors.manufacturer = `厂家最多 ${MANUFACTURER_MAX} 个字符`;
  }
  if (info.modelName.trim().length > MODEL_NAME_MAX) {
    errors.modelName = `型号最多 ${MODEL_NAME_MAX} 个字符`;
  }
  const price = priceCentsFromYuan(info.priceYuan);
  if (!price.ok) errors.purchasePriceCents = price.message;
  const barcodeMessage = barcodeError(barcode);
  if (barcodeMessage) errors.barcode = barcodeMessage;
  return errors;
}

/** 核心信息 → 创建请求字段（空串归一为 null）。 */
export function toCreateItemInfoFields(
  info: ItemInfoDraft,
): Pick<CreateItemRequest, "brand" | "manufacturer" | "modelName" | "purchasePriceCents" | "currency"> {
  const price = priceCentsFromYuan(info.priceYuan);
  return {
    brand: info.brand.trim() || null,
    manufacturer: info.manufacturer.trim() || null,
    modelName: info.modelName.trim() || null,
    purchasePriceCents: price.ok ? price.cents : null,
    currency: price.ok && price.cents !== null ? "CNY" : null,
  };
}

/** 核心信息 → PATCH 字段（清空价格时同时清空币种）。 */
export function toPatchItemInfoFields(
  info: ItemInfoDraft,
): Pick<CreateItemRequest, "brand" | "manufacturer" | "modelName" | "purchasePriceCents" | "currency"> {
  return toCreateItemInfoFields(info);
}

/** 从厘米值生成尺寸输入；不完整时返回 null（表示沿用既有 `sizeCm`）。 */
export function sizeTextFromCm(
  sizeCm: readonly number[] | null | undefined,
): SizeDraft | null {
  if (!sizeCm || sizeCm.length !== 3) return null;
  return [String(sizeCm[0]), String(sizeCm[1]), String(sizeCm[2])];
}

/**
 * 解析尺寸输入。
 *
 * @param sizeText 三边输入（null 表示用户未编辑，调用方回落到 AI/服务端尺寸）。
 * @returns 全空返回 null；填写不完整或越界返回错误。
 */
export function parseSizeDraft(sizeText: SizeDraft | null): {
  size: [number, number, number] | null;
  error: string | null;
} {
  if (sizeText === null) return { size: null, error: null };
  const values = sizeText.map((value) => value.trim());
  if (values.every((value) => value.length === 0)) return { size: null, error: null };
  if (values.some((value) => value.length === 0)) {
    return { size: null, error: "请填写完整的尺寸（长、宽、高）" };
  }
  const numbers = values.map(Number);
  if (numbers.some((value) => !Number.isFinite(value) || value <= 0 || value > SIZE_MAX_CM)) {
    return { size: null, error: `尺寸需为 0–${SIZE_MAX_CM} cm 的正数` };
  }
  return { size: numbers as [number, number, number], error: null };
}

/**
 * 合并手动尺寸与 AI/服务端尺寸。
 *
 * @param sizeText 用户手动输入（null 表示未编辑）。
 * @param sizeCm AI 识别或服务端已有尺寸。
 */
export function resolveSizeDraft(
  sizeText: SizeDraft | null,
  sizeCm: readonly number[] | null | undefined,
): { size: [number, number, number] | null; error: string | null } {
  if (sizeText !== null) return parseSizeDraft(sizeText);
  if (!sizeCm || sizeCm.length !== 3) return { size: null, error: null };
  const tuple = sizeCm.map(Number);
  if (tuple.some((value) => !Number.isFinite(value) || value < 0)) {
    return { size: null, error: null };
  }
  return { size: tuple as [number, number, number], error: null };
}

/** 规格行是否填写了任一字段。 */
export function specHasValue(spec: ItemSpec): boolean {
  return spec.label.trim().length > 0 || spec.value.trim().length > 0;
}

/** 提交前归一：去首尾空白、丢弃全空行、截断到契约上限之前由校验保证。 */
export function normalizeSpecs(specs: readonly ItemSpec[]): ItemSpec[] {
  return specs
    .filter(specHasValue)
    .map((spec) => ({ label: spec.label.trim(), value: spec.value.trim() }));
}

/**
 * 校验规格行。
 *
 * @param specs 规格草稿（可含空白行）。
 * @param baseCount 分类/标签等额外规格行数（它们也占用总上限）。
 */
export function validateSpecs(
  specs: readonly ItemSpec[],
  baseCount = 0,
): Record<string, string> {
  const errors: Record<string, string> = {};
  const filled = specs.filter(specHasValue).length;
  if (filled + baseCount > SPEC_MAX_ROWS) {
    errors.specs = `规格最多 ${SPEC_MAX_ROWS} 条（含分类与标签）`;
  }
  specs.forEach((spec, index) => {
    const label = spec.label.trim();
    const value = spec.value.trim();
    if (!label && !value) return;
    if (!label) errors[`specs.${index}.label`] = "请填写规格名称";
    else if (label.length > SPEC_LABEL_MAX) {
      errors[`specs.${index}.label`] = `规格名称最多 ${SPEC_LABEL_MAX} 个字符`;
    }
    if (!value) errors[`specs.${index}.value`] = "请填写规格值";
    else if (value.length > SPEC_VALUE_MAX) {
      errors[`specs.${index}.value`] = `规格值最多 ${SPEC_VALUE_MAX} 个字符`;
    }
  });
  return errors;
}

/** 追加一条空白规格行；达到上限时保持原样。 */
export function appendSpec(specs: readonly ItemSpec[]): ItemSpec[] {
  if (specs.length >= SPEC_MAX_ROWS) return [...specs];
  return [...specs, { label: "", value: "" }];
}

/** 修改一条规格行；索引越界时保持原样。 */
export function updateSpec(
  specs: readonly ItemSpec[],
  index: number,
  patch: Partial<ItemSpec>,
): ItemSpec[] {
  return specs.map((spec, current) => (current === index ? { ...spec, ...patch } : spec));
}

/** 删除一条规格行。 */
export function removeSpec(specs: readonly ItemSpec[], index: number): ItemSpec[] {
  return specs.filter((_, current) => current !== index);
}

/** 详情展示行（只包含有值字段）。 */
export interface ItemInfoRow {
  key: string;
  label: string;
  value: string;
  /** 颜色色块（仅颜色行）。 */
  swatch?: string;
}

/** 核心信息展示行：分类/品牌/厂家/型号/价格/条码/购买与保修信息。 */
export function itemCoreInfoRows(item: ItemDTO): ItemInfoRow[] {
  const rows: ItemInfoRow[] = [];
  if (item.categoryPath) rows.push({ key: "category", label: "分类", value: item.categoryPath });
  if (item.brand) rows.push({ key: "brand", label: "品牌", value: item.brand });
  if (item.manufacturer) rows.push({ key: "manufacturer", label: "厂家", value: item.manufacturer });
  if (item.modelName) rows.push({ key: "modelName", label: "型号", value: item.modelName });
  const price = formatPrice(item.purchasePriceCents, item.currency);
  if (price) rows.push({ key: "price", label: "价格", value: price });
  if (item.barcode) rows.push({ key: "barcode", label: "条码", value: item.barcode });
  if (item.purchaseDate) rows.push({ key: "purchaseDate", label: "购买日期", value: item.purchaseDate });
  if (item.warrantyUntil) rows.push({ key: "warranty", label: "保修至", value: item.warrantyUntil });
  if (item.expiresAt && item.inventory === null) {
    rows.push({ key: "expiresAt", label: "有效期至", value: item.expiresAt });
  }
  return rows;
}

/** 属性展示行：颜色/材质/尺寸/规格。 */
export function itemAttributeRows(item: ItemDTO): ItemInfoRow[] {
  const rows: ItemInfoRow[] = [];
  if (item.color) {
    const swatch = normalizeItemColor(item.color);
    rows.push({
      key: "color",
      label: "颜色",
      value: colorLabel(item.color),
      ...(swatch === null ? {} : { swatch }),
    });
  }
  if (item.material) rows.push({ key: "material", label: "材质", value: item.material });
  if (item.dimensionsCm) {
    const { w, h, d } = item.dimensionsCm;
    rows.push({ key: "dimensions", label: "尺寸", value: `${w} × ${h} × ${d} cm` });
  }
  item.specs.forEach((spec, index) => {
    if (spec.label && spec.value) {
      rows.push({ key: `spec-${index}`, label: spec.label, value: spec.value });
    }
  });
  return rows;
}

/** 详情信息分组（页面固定顺序：核心信息 → 属性 → 记录）。 */
export interface ItemDetailInfoGroups {
  /** 分类、品牌、厂家、型号、价格、条码、购买与保修日期。 */
  core: ItemInfoRow[];
  /** 颜色、材质、尺寸、规格、包装、标签。 */
  attributes: ItemInfoRow[];
  /** 数量、单位、备注与创建/更新/使用/移动记录、拆分来源。 */
  record: ItemInfoRow[];
}

/** 空值统一用「—」，让「没有填写」与「未渲染」在界面上可区分。 */
const EMPTY_VALUE = "—";

/** 可选文本行：null/空白统一渲染「—」，避免字段消失（信息完整性优先于省略）。 */
function valueRow(key: string, label: string, value: string | null | undefined): ItemInfoRow {
  const text = value?.trim() ?? "";
  return { key, label, value: text.length > 0 ? text : EMPTY_VALUE };
}

/** 时间行：无值显示「—」；有值按家庭时区格式化（与历史/借还同一实现）。 */
function timeRow(
  key: string,
  label: string,
  value: string | null | undefined,
  timeZone: string | undefined,
): ItemInfoRow {
  return {
    key,
    label,
    value: value ? formatDateTime(value, timeZone) : EMPTY_VALUE,
  };
}

/**
 * 颜色值 → 可读名称：规范色表命中显示中文 label，自定义值原样展示（提交仍是 hex）。
 *
 * @param value 物品颜色（历史数据可能是颜色名）。
 * @returns 中文色名；未知自定义值原样返回。
 */
export function colorLabel(value: string): string {
  return itemColorLabel(value);
}

/** 包装计量链 → 一句可读文案（外/内/基础单位 + 换算 + 计量基准）。 */
export function packagingText(packaging: ItemDTO["packaging"]): string {
  if (!packaging) return EMPTY_VALUE;
  const levelLabel =
    packaging.level === "outer" ? "外包装" : packaging.level === "inner" ? "内包装" : "基础单位";
  return `1 ${packaging.outer} = ${packaging.perOuter} ${packaging.inner}，1 ${packaging.inner} = ${packaging.perInner} ${packaging.base} · 按${levelLabel}计量`;
}

/**
 * 详情页全部字段行（只做分组与格式化，不判定业务可用性）。
 *
 * 与 `itemCoreInfoRows`/`itemAttributeRows` 的区别：本函数面向「详情页信息区」，
 * 缺失字段也渲染「—」（信息完整性优先），并补齐包装、数量/单位、创建/更新/使用/
 * 移动时间、拆分来源与备注；形状不是物品字段，详情不输出形状行。
 *
 * @param item 物品详情 DTO。
 * @param options.timeZone 家庭时区（历史/记录时间统一按它格式化）。
 * @returns 三组信息行；页面按组渲染可折叠卡片。
 */
export function itemDetailInfoGroups(
  item: ItemDTO,
  options: { timeZone?: string } = {},
): ItemDetailInfoGroups {
  const { timeZone } = options;
  const price = formatPrice(item.purchasePriceCents, item.currency);

  const core: ItemInfoRow[] = [
    valueRow("category", "分类", item.categoryPath),
    valueRow("brand", "品牌", item.brand),
    valueRow("manufacturer", "厂家", item.manufacturer),
    valueRow("modelName", "型号", item.modelName),
    valueRow("price", "价格", price),
    valueRow("barcode", "条码", item.barcode),
    valueRow("purchaseDate", "购买日期", item.purchaseDate),
    valueRow("warranty", "保修至", item.warrantyUntil),
  ];
  // 库存型物品的有效期由批次承担，物品级日期不适用，不渲染空行。
  if (item.inventory === null) {
    core.push(valueRow("expiresAt", "有效期至", item.expiresAt));
  }

  // 颜色行只对可归一色值渲染色块；未知色名仍展示原文，但不伪造色块。
  const colorSwatch = normalizeItemColor(item.color);
  const attributes: ItemInfoRow[] = [
    item.color
      ? {
          key: "color",
          label: "颜色",
          value: colorLabel(item.color),
          ...(colorSwatch === null ? {} : { swatch: colorSwatch }),
        }
      : { key: "color", label: "颜色", value: EMPTY_VALUE },
    valueRow("material", "材质", item.material),
    item.dimensionsCm
      ? {
          key: "dimensions",
          label: "尺寸",
          value: `${item.dimensionsCm.w} × ${item.dimensionsCm.h} × ${item.dimensionsCm.d} cm`,
        }
      : { key: "dimensions", label: "尺寸", value: EMPTY_VALUE },
  ];
  const specs = item.specs.filter((spec) => spec.label.trim() && spec.value.trim());
  if (specs.length === 0) {
    attributes.push({ key: "specs", label: "规格", value: EMPTY_VALUE });
  } else {
    specs.forEach((spec, index) => {
      attributes.push({ key: `spec-${index}`, label: spec.label, value: spec.value });
    });
  }
  attributes.push({
    key: "packaging",
    label: "包装",
    value: packagingText(item.packaging),
  });

  const record: ItemInfoRow[] = [
    valueRow("quantity", "数量", String(item.quantity)),
    valueRow("unit", "单位", item.unit),
    timeRow("createdAt", "添加时间", item.createdAt, timeZone),
    timeRow("updatedAt", "最近更新", item.updatedAt, timeZone),
    timeRow("lastUsedAt", "最近使用", item.lastUsedAt, timeZone),
    timeRow("lastMovedAt", "最近移动", item.lastMovedAt, timeZone),
    valueRow("splitFrom", "拆分来源", item.splitFromItemId ? "由集合拆分生成" : null),
    valueRow("description", "备注", item.description),
  ];

  return { core, attributes, record };
}
