/**
 * 物品编辑字段清单、校验与 `PatchItemRequest` 映射（客户端编辑页与管理台共用）。
 *
 * 边界：
 * - 字段范围与契约一致：名称/分类/标签/品牌/厂家/型号/价格/条码/规格/颜色/尺寸/状态/数量/备注/
 *   单位/购买日期/保修至/到期日；位置走移动接口、库存走库存流水、批次走批次接口，均不进入 PATCH；
 * - 分类与标签写实体关联（`categoryId`/`tagIds`，服务端校验系统或本家庭归属）；旧文字约定
 *   （`attributes.categoryLabel/tagLabels`）保留为回退通道，仅在调用方未提供实体 id 时使用；
 *   `attributes` 是整体替换，因此必须以服务端当前属性为基底合并；
 * - 价格在表单里是「元」字符串，提交时转「分」；条码/尺寸/规格校验复用 `item-info` 的纯函数，避免两套规则；
 * - 管理台保存要显示「没有修改」并支持 409 重放，因此这里另外提供与服务端当前值的差异比较；
 *   客户端 `add-model.toPatchItemRequest` 仍保留全字段映射（编辑页一次提交完整表单），两者共用底层的
 *   {@link buildItemPatchFromValues}。
 *
 * 本模块不读时钟/随机/网络，可在无浏览器环境单元测试。
 */
import type { ItemDTO, ItemSpec, PatchItemRequest, UnitChain } from "@guiwei/shared";

import {
  BARCODE_MAX,
  BRAND_MAX,
  MANUFACTURER_MAX,
  MODEL_NAME_MAX,
  itemInfoFromItem,
  normalizeSpecs,
  parseSizeDraft,
  priceCentsFromYuan,
  validateItemInfo,
  validateSpecs,
  type SizeDraft,
} from "./item-info";
import { itemStatusLabel, isWritableItemStatus, itemStatusOptions, type WritableItemStatus } from "./status";
import {
  packagingDraftFromItem,
  parsePackagingDraft,
  packagingEquals,
  type PackagingDraft,
} from "./packaging";

/** 名称长度上限（与 PATCH 契约一致）。 */
export const ITEM_NAME_MAX = 80;
/** 描述长度上限（与 PATCH 契约一致）。 */
export const ITEM_DESCRIPTION_MAX = 2000;
/** 分类文字长度上限（客户端写入 attributes.categoryLabel 的既有约定）。 */
export const ITEM_CATEGORY_MAX = 80;
/** 标签数量上限（与 `CreateItemRequest.tagIds` 的 20 条一致）。 */
export const ITEM_TAG_MAX = 20;
/** 单个标签文字长度上限（分类/标签写入规格行时受 `ItemSpec` 约束）。 */
export const ITEM_TAG_LENGTH_MAX = 40;

/** 管理台/客户端共用的字段标签（供校验错误、冲突提示与表单分组复用）。 */
export const ITEM_EDITOR_FIELD_LABELS = {
  name: "名称",
  category: "分类",
  categoryId: "分类",
  tags: "标签",
  tagIds: "标签",
  unit: "单位",
  purchaseDate: "购买日期",
  warrantyUntil: "保修至",
  expiresAt: "有效期至",
  brand: "品牌",
  manufacturer: "厂家",
  modelName: "型号",
  priceYuan: "价格",
  barcode: "条码",
  specs: "规格",
  color: "颜色",
  sizeText: "尺寸",
  status: "状态",
  material: "材质",
  packaging: "包装",
  quantity: "数量",
  description: "备注",
} as const;

/** 编辑字段清单（顺序即表单阅读顺序；只列 PATCH 可写字段）。 */
export const ITEM_EDITOR_FIELD_ORDER = [
  "name",
  "categoryId",
  "tagIds",
  "brand",
  "manufacturer",
  "modelName",
  "priceYuan",
  "barcode",
  "color",
  "sizeText",
  "specs",
  "status",
  "unit",
  "purchaseDate",
  "warrantyUntil",
  "expiresAt",
  "quantity",
  "material",
  "packaging",
  "description",
] as const satisfies readonly (keyof typeof ITEM_EDITOR_FIELD_LABELS)[];

/** 只读/独立入口字段：不在 PATCH 中，但属于物品编辑信息架构。 */
export const ITEM_EDITOR_READONLY_FIELDS = ["location", "inventory", "lots"] as const;

/** 校验键 → 可读字段名的补充别名（子字段/派生键）。 */
const ITEM_EDITOR_FIELD_ALIASES: Record<string, string> = {
  purchasePriceCents: "价格",
  dimensionsCm: "尺寸",
  description: "备注",
  note: "备注",
  placement: "存放位置",
  lots: "批次",
  specs: "规格",
  packaging: "包装",
  material: "材质",
};

/**
 * 把校验/服务端错误的字段键归一为可读字段名。
 *
 * 键可能是 `specs.0.label` / `lots.<key>.quantity` 这类子字段路径，按第一段归一；
 * 供底部操作区的「N 项需要修改」原因与字段错误摘要共用，避免页面各自维护一份词表。
 *
 * @param key 字段键（草稿键或 `a.b` 子键）。
 * @returns 中文可读字段名；未知键回退原键。
 */
export function itemEditorFieldLabel(key: string): string {
  const base = key.split(".")[0] ?? key;
  const alias = ITEM_EDITOR_FIELD_ALIASES[base];
  if (alias) return alias;
  return (ITEM_EDITOR_FIELD_LABELS as Record<string, string>)[base] ?? base;
}

/** 编辑草稿：所有输入保持字符串/数组，便于保留用户输入过程中的半成品状态。 */
export interface ItemEditorDraft {
  name: string;
  /** 分类文字（旧回退通道；有实体 id 时不使用）。 */
  category: string;
  /** 分类实体 id（null = 未分类；服务端校验系统/本家庭归属）。 */
  categoryId: string | null;
  /** 标签实体 id 列表（≤20；与 `tags` 文本二选一，有实体 id 时忽略文本）。 */
  tagIds: string[];
  /** 计量单位（库存型物品不提交，由库存维护）。 */
  unit: string;
  /** 购买日期（`YYYY-MM-DD`；空串表示未设置）。 */
  purchaseDate: string;
  /** 保修截止日（`YYYY-MM-DD`；空串表示未设置）。 */
  warrantyUntil: string;
  /** 非库存型物品有效期（库存型以批次为准；空串表示未设置）。 */
  expiresAt: string;
  brand: string;
  manufacturer: string;
  modelName: string;
  /** 价格输入原值（元）。 */
  priceYuan: string;
  barcode: string;
  color: string;
  /** 尺寸三边（cm）；全空表示不设置尺寸。 */
  sizeText: SizeDraft;
  specs: ItemSpec[];
  tags: string[];
  /** 仅可写状态；服务端 `lent` 不进入编辑草稿。 */
  status: WritableItemStatus;
  /** 集合件数（库存型物品只读，不提交）。 */
  quantity: string;
  /** 材质（PATCH 可写；空串表示未设置）。 */
  material: string;
  /** 包装计量链草稿（全空=未设置；清空提交 null）。 */
  packaging: PackagingDraft;
  description: string;
}

/** 字段级错误：键与草稿字段同名，表单据此定位。 */
export type ItemEditorFieldErrors = Partial<Record<keyof ItemEditorDraft, string>>;

/** 草稿校验结果。 */
export type ItemEditorPatchResult =
  | { ok: true; patch: PatchItemRequest; fieldErrors: ItemEditorFieldErrors }
  | { ok: false; errors: string[]; fieldErrors: ItemEditorFieldErrors };

/** PATCH 值集合：客户端全量表单与管理台差异表单共用的底层输入。 */
export interface ItemPatchValues {
  name: string;
  description: string;
  category: string;
  tags: string[];
  /** 分类实体 id；提供时写入 `categoryId` 而不是文字属性。 */
  categoryId?: string | null;
  /** 标签实体 id 列表；提供时写入 `tagIds` 而不是文字属性。 */
  tagIds?: string[];
  /** 单位（可选；库存型物品不传）。 */
  unit?: string;
  purchaseDate?: string | null;
  warrantyUntil?: string | null;
  expiresAt?: string | null;
  specs: ItemSpec[];
  brand: string;
  manufacturer: string;
  modelName: string;
  priceYuan: string;
  barcode: string;
  color: string;
  dimensions: [number, number, number] | null;
  /** 服务端当前属性基底；编辑只合并分类/标签等本表单维护的键。 */
  attributes: Record<string, unknown>;
  quantity?: number;
  status?: WritableItemStatus;
  /** 计量链（客户端编辑页维护；管理台不编辑时传 undefined 保持原值）。 */
  packaging?: UnitChain | null;
}

/** 去重并去空标签，顺序保持用户输入顺序。 */
export function normalizeEditorTags(tags: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const tag of tags) {
    const value = tag.trim();
    if (!value || seen.has(value)) continue;
    seen.add(value);
    result.push(value);
  }
  return result;
}

/**
 * 物品 DTO → 编辑草稿。
 *
 * 分类优先取客户端写入的 `attributes.categoryLabel`，缺省回退服务端分类路径；
 * 标签优先取 `attributes.tagLabels`，缺省回退标签实体名称。旧数据两种来源都可能缺失。
 */
export function itemEditorDraftFromItem(item: ItemDTO): ItemEditorDraft {
  const attributes = item.attributes ?? {};
  const attributeCategory =
    typeof attributes["categoryLabel"] === "string" ? attributes["categoryLabel"] : "";
  const attributeTags = Array.isArray(attributes["tagLabels"])
    ? (attributes["tagLabels"] as unknown[]).filter((tag): tag is string => typeof tag === "string")
    : [];
  const info = itemInfoFromItem(item);
  return {
    name: item.name,
    category: attributeCategory || item.categoryPath || "",
    categoryId: item.categoryId,
    tagIds: (item.tags ?? []).map((tag) => tag.id),
    unit: item.unit,
    purchaseDate: item.purchaseDate ?? "",
    warrantyUntil: item.warrantyUntil ?? "",
    expiresAt: item.expiresAt ?? "",
    brand: info.brand,
    manufacturer: info.manufacturer,
    modelName: info.modelName,
    priceYuan: info.priceYuan,
    barcode: item.barcode ?? "",
    color: item.color ?? "",
    sizeText: item.dimensionsCm
      ? [String(item.dimensionsCm.w), String(item.dimensionsCm.h), String(item.dimensionsCm.d)]
      : ["", "", ""],
    specs: (item.specs ?? []).filter((spec) => spec.label !== "分类" && spec.label !== "标签"),
    tags:
      attributeTags.length > 0
        ? normalizeEditorTags(attributeTags)
        : normalizeEditorTags((item.tags ?? []).map((tag) => tag.name)),
    status: isWritableItemStatus(item.status) ? item.status : "stored",
    quantity: String(item.quantity),
    material: item.material ?? "",
    packaging: packagingDraftFromItem(item.packaging),
    description: item.description ?? "",
  };
}

/** 状态选项：当前状态 + 迁移表允许的下一步（`lent`/终态没有可写下一步）。 */
export function itemEditorStatusOptions(item: ItemDTO): WritableItemStatus[] {
  const current = isWritableItemStatus(item.status) ? item.status : null;
  const options = current ? itemStatusOptions(item.status) : [];
  if (current && !options.includes(current)) return [current, ...options];
  return current ? [...options] : [];
}

/** 状态展示文案。 */
export function itemEditorStatusLabel(status: WritableItemStatus): string {
  return itemStatusLabel(status);
}

/**
 * 校验草稿并转换为 PATCH 请求。
 *
 * 返回的 patch 只包含与服务端当前值不同的字段；库存型物品不提交 quantity，
 * 借出中/终态不提交 status。调用方据此显示「没有需要保存的修改」。
 */
export function itemEditorPatchFromDraft(
  draft: ItemEditorDraft,
  item: ItemDTO,
): ItemEditorPatchResult {
  const fieldErrors = validateItemEditorDraft(draft, item);
  const errors = Object.values(fieldErrors);
  if (errors.length > 0) return { ok: false, errors, fieldErrors };

  // `attributes` 在 PATCH 中是整体替换：以服务端当前值为基底，保留其它扩展键。
  const attributes: Record<string, unknown> = { ...item.attributes };

  const full = buildItemPatchFromValues({
    name: draft.name,
    description: draft.description,
    category: draft.category,
    tags: draft.tags,
    categoryId: draft.categoryId,
    tagIds: draft.tagIds,
    specs: draft.specs,
    brand: draft.brand,
    manufacturer: draft.manufacturer,
    modelName: draft.modelName,
    priceYuan: draft.priceYuan,
    barcode: draft.barcode,
    color: draft.color,
    dimensions: parseSizeDraft(draft.sizeText).size,
    attributes,
    ...(item.inventory === null ? { unit: draft.unit.trim() || item.unit } : {}),
    purchaseDate: draft.purchaseDate || null,
    warrantyUntil: draft.warrantyUntil || null,
    ...(item.inventory === null ? { expiresAt: draft.expiresAt || null } : {}),
    quantity: item.inventory === null ? Number(draft.quantity) : undefined,
    status: isWritableItemStatus(item.status) && draft.status !== item.status ? draft.status : undefined,
  });
  const packagingParsed = parsePackagingDraft(draft.packaging);
  const packagingChanged =
    packagingParsed.ok && !packagingEquals(packagingParsed.value, item.packaging);
  const patch = diffItemPatch(full, item);
  if (packagingChanged && packagingParsed.ok) patch.packaging = packagingParsed.value;
  // 材质不在底层 ItemPatchValues 中：按服务端当前值做显式差异判断后补入。
  const nextMaterial = draft.material.trim();
  if ((item.material ?? "") !== nextMaterial) patch.material = nextMaterial || null;
  return { ok: true, patch, fieldErrors: {} };
}

/** 校验草稿；返回字段名 → 可读错误（空对象表示可提交）。 */
export function validateItemEditorDraft(
  draft: ItemEditorDraft,
  item: ItemDTO,
): ItemEditorFieldErrors {
  const errors: ItemEditorFieldErrors = {};
  const name = draft.name.trim();
  if (!name) errors.name = "请填写物品名称";
  else if ([...name].length > ITEM_NAME_MAX) errors.name = `物品名称最多 ${ITEM_NAME_MAX} 个字符`;

  if ([...draft.category.trim()].length > ITEM_CATEGORY_MAX) {
    errors.category = `分类最多 ${ITEM_CATEGORY_MAX} 个字符`;
  }
  if ([...draft.description].length > ITEM_DESCRIPTION_MAX) {
    errors.description = `备注最多 ${ITEM_DESCRIPTION_MAX} 个字符`;
  }

  const infoErrors = validateItemInfo(
    {
      brand: draft.brand,
      manufacturer: draft.manufacturer,
      modelName: draft.modelName,
      priceYuan: draft.priceYuan,
    },
    draft.barcode,
  );
  if (infoErrors.brand) errors.brand = infoErrors.brand;
  if (infoErrors.manufacturer) errors.manufacturer = infoErrors.manufacturer;
  if (infoErrors.modelName) errors.modelName = infoErrors.modelName;
  if (infoErrors.purchasePriceCents) errors.priceYuan = infoErrors.purchasePriceCents;
  if (infoErrors.barcode) errors.barcode = infoErrors.barcode;

  // 条码空值合法；`validateItemInfo` 已覆盖 8/12/13/14 位规则，这里补长度上限以便输入框 maxLength 与契约一致。
  if (draft.barcode.trim().length > BARCODE_MAX) {
    errors.barcode = `条码最多 ${BARCODE_MAX} 位数字`;
  }

  if ([...draft.material.trim()].length > 40) errors.material = "材质最多 40 个字符";
  const packaging = parsePackagingDraft(draft.packaging);
  if (!packaging.ok) errors.packaging = packaging.error;
  const size = parseSizeDraft(draft.sizeText);
  if (size.error) errors.sizeText = size.error;

  const tags = normalizeEditorTags(draft.tags);
  if (draft.tagIds.length > ITEM_TAG_MAX) errors.tagIds = `标签最多 ${ITEM_TAG_MAX} 个`;
  if (tags.length > ITEM_TAG_MAX) errors.tags = `标签最多 ${ITEM_TAG_MAX} 个`;
  else if (tags.some((tag) => [...tag].length > ITEM_TAG_LENGTH_MAX)) {
    errors.tags = `单个标签最多 ${ITEM_TAG_LENGTH_MAX} 个字符`;
  }

  if (item.inventory === null) {
    const unit = draft.unit.trim();
    if (unit.length === 0) errors.unit = "请填写单位";
    else if ([...unit].length > 10) errors.unit = "单位最多 10 个字符";
  }
  for (const key of ["purchaseDate", "warrantyUntil", "expiresAt"] as const) {
    if (draft[key] && !/^\d{4}-\d{2}-\d{2}$/u.test(draft[key])) {
      errors[key] = "日期格式应为 YYYY-MM-DD";
    }
  }

  const useEntityCatalog = Boolean(draft.categoryId) || draft.tagIds.length > 0;
  const baseSpecCount = useEntityCatalog
    ? 0
    : (draft.category.trim() ? 1 : 0) + (tags.length > 0 ? 1 : 0);
  const specErrors = validateSpecs(draft.specs, baseSpecCount);
  const specMessage =
    specErrors["specs"] ??
    Object.entries(specErrors)
      .filter(([key]) => key !== "specs")
      .map(([, message]) => message)[0];
  if (specMessage) errors.specs = specMessage;

  if (item.inventory === null) {
    const quantity = Number(draft.quantity);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 9999) {
      errors.quantity = "数量需为 1–9999 的整数";
    }
  }

  if ([...draft.color.trim()].length > 20) errors.color = "颜色最多 20 个字符";

  return errors;
}

/** 草稿是否有可提交的差异（按当前服务端值计算）。 */
export function itemEditorHasChanges(draft: ItemEditorDraft, item: ItemDTO): boolean {
  const result = itemEditorPatchFromDraft(draft, item);
  return result.ok && Object.keys(result.patch).length > 0;
}

/**
 * 字段值 → 完整 PATCH 载荷（客户端编辑页沿用全字段提交，管理台再裁掉未变化字段）。
 *
 * 分类/标签按客户端既有约定写入 `attributes` 与规格行；`attributes` 以调用方传入的
 * 服务端当前值为基底，避免整体替换时丢掉其他客户端写入的扩展属性。
 */
export function buildItemPatchFromValues(values: ItemPatchValues): PatchItemRequest {
  const category = values.category.trim();
  const tags = normalizeEditorTags(values.tags);
  const useEntityCategory = values.categoryId !== undefined;
  const useEntityTags = values.tagIds !== undefined;
  const specs: ItemSpec[] = [];
  if (!useEntityCategory && category) specs.push({ label: "分类", value: category });
  if (!useEntityTags && tags.length > 0) specs.push({ label: "标签", value: tags.join("、") });
  specs.push(...normalizeSpecs(values.specs));

  // `attributes` 以调用方传入的服务端当前值为基底（整体替换不丢扩展键）。
  const attributes: Record<string, unknown> = { ...values.attributes };
  // 实体关联与旧文字通道互斥：写实体时清理旧属性键，避免同一信息两份来源漂移。
  if (category && !useEntityCategory) attributes["categoryLabel"] = category;
  else delete attributes["categoryLabel"];
  if (tags.length > 0 && !useEntityTags) attributes["tagLabels"] = tags;
  else delete attributes["tagLabels"];

  const price = priceCentsFromYuan(values.priceYuan);
  const info = toPatchInfoFields(values, price);
  return {
    name: values.name.trim(),
    description: values.description.trim() || null,
    ...info,
    color: values.color.trim() || null,
    barcode: values.barcode.trim() || null,
    dimensionsCm: values.dimensions
      ? { w: values.dimensions[0], h: values.dimensions[1], d: values.dimensions[2] }
      : null,
    specs: specs.slice(0, 20),
    attributes,
    ...(useEntityCategory ? { categoryId: values.categoryId ?? null } : {}),
    ...(useEntityTags ? { tagIds: values.tagIds ?? [] } : {}),
    ...(values.unit === undefined ? {} : { unit: values.unit }),
    ...(values.purchaseDate === undefined ? {} : { purchaseDate: values.purchaseDate }),
    ...(values.warrantyUntil === undefined ? {} : { warrantyUntil: values.warrantyUntil }),
    ...(values.expiresAt === undefined ? {} : { expiresAt: values.expiresAt }),
    ...(values.packaging === undefined ? {} : { packaging: values.packaging }),
    ...(values.quantity === undefined ? {} : { quantity: values.quantity }),
    ...(values.status === undefined ? {} : { status: values.status }),
  };
}

/** 品牌/厂家/型号/价格 → PATCH 字段（空值归一为 null；无价格时币种清空）。 */
function toPatchInfoFields(
  values: Pick<ItemPatchValues, "brand" | "manufacturer" | "modelName">,
  price: ReturnType<typeof priceCentsFromYuan>,
): Pick<PatchItemRequest, "brand" | "manufacturer" | "modelName" | "purchasePriceCents" | "currency"> {
  const cents = price.ok ? price.cents : null;
  return {
    brand: values.brand.trim() || null,
    manufacturer: values.manufacturer.trim() || null,
    modelName: values.modelName.trim() || null,
    purchasePriceCents: cents,
    currency: cents === null ? null : "CNY",
  };
}

/**
 * 裁掉与服务端当前值相同的字段。
 *
 * 分类/标签即使没有直接对应 PATCH 字段，也会通过 attributes 与 specs 影响差异判断；
 * 比较使用稳定序列化，避免对象键顺序不同被误判为修改。
 */
export function diffItemPatch(patch: PatchItemRequest, item: ItemDTO): PatchItemRequest {
  const result: PatchItemRequest = {};
  for (const [key, value] of Object.entries(patch) as [keyof PatchItemRequest, unknown][]) {
    if (value === undefined) continue;
    if (patchFieldEquals(item, key, value)) continue;
    (result as Record<string, unknown>)[key] = value;
  }
  // 价格与币种是一对：价格变化时即使币种仍为 CNY 也显式提交，避免服务端按旧币种解释新价格。
  if ("purchasePriceCents" in result && patch.currency !== undefined) {
    result.currency = patch.currency;
  }
  return result;
}

/** 单个 PATCH 字段与服务端当前值是否等价（null/undefined 归一为 null）。 */
function patchFieldEquals(item: ItemDTO, key: keyof PatchItemRequest, value: unknown): boolean {
  switch (key) {
    case "name":
      return item.name === value;
    case "categoryId":
      return (item.categoryId ?? null) === (value ?? null);
    case "tagIds": {
      const current = (item.tags ?? []).map((tag) => tag.id).sort();
      const next = Array.isArray(value) ? [...(value as string[])].sort() : [];
      return stableStringify(current) === stableStringify(next);
    }
    case "unit":
      return item.unit === value;
    case "purchaseDate":
      return (item.purchaseDate ?? null) === (value ?? null);
    case "warrantyUntil":
      return (item.warrantyUntil ?? null) === (value ?? null);
    case "expiresAt":
      return (item.expiresAt ?? null) === (value ?? null);
    case "description":
      return (item.description ?? null) === (value ?? null);
    case "brand":
      return (item.brand ?? null) === (value ?? null);
    case "manufacturer":
      return (item.manufacturer ?? null) === (value ?? null);
    case "modelName":
      return (item.modelName ?? null) === (value ?? null);
    case "barcode":
      return (item.barcode ?? null) === (value ?? null);
    case "color":
      return (item.color ?? null) === (value ?? null);
    case "purchasePriceCents":
      return (item.purchasePriceCents ?? null) === (value ?? null);
    case "currency":
      return (item.currency ?? null) === (value ?? null);
    case "quantity":
      return item.quantity === value;
    case "status":
      return item.status === value;
    case "dimensionsCm": {
      const current = item.dimensionsCm;
      if (value === null || value === undefined) return current === null || current === undefined;
      if (!current) return false;
      const next = value as { w: number; h: number; d: number };
      return current.w === next.w && current.h === next.h && current.d === next.d;
    }
    case "specs":
      return stableStringify(item.specs ?? []) === stableStringify(value ?? []);
    case "attributes":
      return stableStringify(item.attributes ?? {}) === stableStringify(value ?? {});
    default:
      return false;
  }
}

/** 稳定序列化：记录键排序，数组保持顺序；用于比较 JSONB 字段是否真的变化。 */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "undefined";
  if (Array.isArray(value)) return `[${value.map((entry) => stableStringify(entry)).join(",")}]`;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  return `{${keys
    .filter((key) => record[key] !== undefined)
    .map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`)
    .join(",")}}`;
}

/** 状态字段是否可编辑（借出中与终态不提供编辑）。 */
export function itemStatusEditable(item: ItemDTO): boolean {
  return isWritableItemStatus(item.status) && itemStatusOptions(item.status).length > 0;
}

/** 字段上限：管理台表单 maxLength 与校验共用，避免 UI/规则漂移。 */
export const ITEM_EDITOR_LIMITS = {
  name: ITEM_NAME_MAX,
  description: ITEM_DESCRIPTION_MAX,
  category: ITEM_CATEGORY_MAX,
  brand: BRAND_MAX,
  manufacturer: MANUFACTURER_MAX,
  modelName: MODEL_NAME_MAX,
  barcode: BARCODE_MAX,
  tagLength: ITEM_TAG_LENGTH_MAX,
  tagCount: ITEM_TAG_MAX,
} as const;
