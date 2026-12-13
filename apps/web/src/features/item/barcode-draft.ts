/**
 * 条码交接的目录 / AI 静默合并（纯函数）。
 *
 * 职责：把「扫码命中的商品目录字段」与「商品图视觉识别草稿」按字段语义合成为一份
 * 可编辑草稿；用户只看到合并后的值，不出现来源、冲突或切换控件。
 *
 * 边界：
 * - 不做请求、不读写 React 状态；调用方负责 `POST /catalog/barcode/prepare` 与
 *   `POST /ai/recognize`；
 * - 不覆盖用户已编辑字段：调用方把已编辑字段集合传入 `applyBarcodeDraft`；
 * - 不把目录 `note` 当描述，也不从 AI 草稿取品牌/厂家/包装/描述（这些字段只属于目录）；
 * - 尺寸上限只服务合并裁决（300cm）；手动输入的 1000cm 上限仍由 `item-info` 校验。
 *
 * 依赖方向：features/item → `@guiwei/shared` DTO；不依赖页面、数据源或组件。
 *
 * 关键不变量：
 * - AI 整体置信度低于 0.6 时名称、分类、颜色回退商品目录；
 * - 规格按 label 合并且同 label 目录优先；标签并集去重；
 * - 条码始终使用扫描值，目录/AI 都不能改写。
 */
import type { CatalogProduct, ItemSpec, RecognizedDraft, UnitChain } from "@guiwei/shared";

import type { AddItemDraft, AddItemMergeField } from "./add-model";

/** AI 名称/分类/颜色可采用的最低整体置信度。 */
export const BARCODE_AI_CONFIDENCE_THRESHOLD = 0.6;

/** 目录尺寸参与合并的单边上限（厘米）。 */
export const BARCODE_SIZE_MAX_CM = 300;

/** 名称长度上限（与 `CreateItemRequest.name` 一致）。 */
const NAME_MAX = 80;

/** 描述长度上限（与 `CreateItemRequest.description` 一致）。 */
const DESCRIPTION_MAX = 2000;

/** 标签数量上限（与物品标签契约一致）。 */
const TAGS_MAX = 20;

/** 规格行上限（与 `CreateItemRequest.specs` 一致）。 */
const SPECS_MAX = 20;

/** 识别提示长度上限（与 `RecognizeRequest.hint` 一致）。 */
const RECOGNIZE_HINT_MAX = 200;

/** 静默合并后的字段值；空串/null 表示该来源没有可用值。 */
export interface BarcodeDraftMerge {
  name: string;
  category: string;
  color: string;
  sizeCm: [number, number, number] | null;
  brand: string;
  manufacturer: string;
  specs: ItemSpec[];
  packaging: UnitChain | null;
  tags: string[];
  description: string;
  barcode: string;
}

/** {@link mergeBarcodeDraft} 的输入。 */
export interface BarcodeDraftMergeInput {
  /** 扫码命中的商品；未收录/不可用时为 null。 */
  product: CatalogProduct | null;
  /** 商品图视觉草稿；无图、下载失败或 AI 失败时为 null。 */
  ai?: RecognizedDraft | null;
  /** 扫描得到的规范化条码。 */
  barcode: string;
}

/** 去空白、去重并限制数量；保持首次出现顺序。 */
function uniqueLabels(values: readonly string[], limit: number): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values) {
    const label = value.trim();
    if (!label || seen.has(label)) continue;
    seen.add(label);
    result.push(label);
    if (result.length >= limit) break;
  }
  return result;
}

/** 截断到最大字符数；空值返回空串。 */
function truncate(value: string | null | undefined, max: number): string {
  const text = (value ?? "").trim();
  return text.length > max ? text.slice(0, max) : text;
}

/** 目录三边尺寸有效：正数且不超过合并上限。 */
function validCatalogSize(
  size: readonly number[] | null | undefined,
): [number, number, number] | null {
  if (!size || size.length !== 3) return null;
  const valid = size.every(
    (value) => Number.isFinite(value) && value > 0 && value <= BARCODE_SIZE_MAX_CM,
  );
  return valid ? [size[0]!, size[1]!, size[2]!] : null;
}

/** AI 三边尺寸有效：正数（契约上限 1000cm 由创建请求校验）。 */
function validAiSize(
  size: readonly number[] | null | undefined,
): [number, number, number] | null {
  if (!size || size.length !== 3) return null;
  const valid = size.every((value) => Number.isFinite(value) && value > 0);
  return valid ? [size[0]!, size[1]!, size[2]!] : null;
}

/** 规格行有效：label 非空；同 label 目录优先，AI 只补缺。 */
function mergeSpecs(
  catalogSpecs: readonly ItemSpec[],
  aiSpecs: readonly ItemSpec[],
): ItemSpec[] {
  const result: ItemSpec[] = [];
  const seen = new Set<string>();
  for (const spec of catalogSpecs) {
    const label = spec.label.trim();
    if (!label || seen.has(label)) continue;
    seen.add(label);
    result.push({ label, value: spec.value });
    if (result.length >= SPECS_MAX) return result;
  }
  for (const spec of aiSpecs) {
    const label = spec.label.trim();
    if (!label || seen.has(label)) continue;
    seen.add(label);
    result.push({ label, value: spec.value });
    if (result.length >= SPECS_MAX) break;
  }
  return result;
}

/**
 * 按字段规则合并商品目录与 AI 草稿。
 *
 * @param input 目录商品、AI 草稿与扫描条码。
 * @returns 归一后的字段值；缺失来源用空串/null 表示，不伪造占位。
 */
export function mergeBarcodeDraft(input: BarcodeDraftMergeInput): BarcodeDraftMerge {
  const { product, ai = null } = input;
  const aiConfident = ai !== null && ai.confidence >= BARCODE_AI_CONFIDENCE_THRESHOLD;
  const catalogName = truncate(product?.name, NAME_MAX);
  const aiName = aiConfident ? (ai?.name ?? "").trim() : "";
  const name = aiName && aiName.length <= NAME_MAX ? aiName : catalogName;
  const category = (aiConfident ? (ai?.category ?? "").trim() : "") || (product?.category ?? "").trim();
  const color = (aiConfident ? (ai?.color ?? "").trim() : "") || (product?.color ?? "").trim();
  const catalogDescription = (product?.description ?? "").trim();
  const description =
    catalogDescription.length > 0 && catalogDescription.length <= DESCRIPTION_MAX
      ? catalogDescription
      : "";
  return {
    name,
    category,
    color,
    sizeCm: validCatalogSize(product?.sizeCm) ?? validAiSize(ai?.sizeCm),
    brand: (product?.brand ?? "").trim(),
    manufacturer: (product?.manufacturer ?? "").trim(),
    specs: mergeSpecs(product?.specs ?? [], ai?.specs ?? []),
    packaging: product?.packaging ?? null,
    tags: uniqueLabels([...(product?.tags ?? []), ...(ai?.tags ?? [])], TAGS_MAX),
    description,
    barcode: input.barcode.trim(),
  };
}

/**
 * 把静默合并结果写入草稿，保持用户已编辑字段不变。
 *
 * 空值不覆盖当前草稿：目录/AI 都没有值时沿用用户已经输入的内容，避免清空。
 *
 * @param current 当前草稿。
 * @param input 目录商品、AI 草稿与扫描条码。
 * @param options.skipFields 用户已编辑字段；这些字段完全跳过。
 * @returns 新草稿（不修改入参）。
 */
export function applyBarcodeDraft(
  current: AddItemDraft,
  input: BarcodeDraftMergeInput,
  options: { skipFields?: ReadonlySet<AddItemMergeField> } = {},
): AddItemDraft {
  const merged = mergeBarcodeDraft(input);
  const skip = options.skipFields ?? new Set<AddItemMergeField>();
  const next: AddItemDraft = { ...current };
  if (!skip.has("name") && merged.name) next.name = merged.name;
  if (!skip.has("category") && merged.category) next.category = merged.category;
  if (!skip.has("color") && merged.color) next.color = merged.color;
  if (!skip.has("sizeCm") && merged.sizeCm) next.sizeCm = merged.sizeCm;
  if (!skip.has("brand") && merged.brand) {
    next.info = { ...next.info, brand: merged.brand };
  }
  if (!skip.has("manufacturer") && merged.manufacturer) {
    next.info = { ...next.info, manufacturer: merged.manufacturer };
  }
  if (!skip.has("specs") && merged.specs.length > 0) next.specs = merged.specs;
  if (!skip.has("packaging") && merged.packaging) next.packaging = merged.packaging;
  if (!skip.has("tags") && merged.tags.length > 0) next.tags = merged.tags;
  if (!skip.has("description") && merged.description) next.note = merged.description;
  if (!skip.has("barcode") && merged.barcode) next.barcode = merged.barcode;
  return next;
}

/**
 * 商品图视觉识别提示：名称/品牌/厂家拼成一句，帮助模型聚焦同一商品。
 *
 * @param product 扫码命中的商品。
 * @returns ≤200 字的提示；三项都为空时返回 null（不发送空提示）。
 */
export function barcodeRecognizeHint(product: CatalogProduct): string | null {
  const parts = [product.name, product.brand, product.manufacturer]
    .map((value) => (value ?? "").trim())
    .filter((value) => value.length > 0);
  if (parts.length === 0) return null;
  const hint = parts.join(" / ");
  return hint.length > RECOGNIZE_HINT_MAX ? hint.slice(0, RECOGNIZE_HINT_MAX) : hint;
}

/**
 * 根据一次表单更新记录用户编辑过的字段。
 *
 * 重新识别/条码合并只填充未编辑字段；分类与标签的实体选择同样视为编辑，
 * 避免 AI 文本覆盖用户已经选定的目录项。
 *
 * @param previous 之前记录的已编辑字段。
 * @param patch 当前表单变更（与 `AddItemForm.onChange` 同形状）。
 * @param current 变更前的草稿（用于判断信息区块里的具体字段）。
 * @returns 新的已编辑字段集合；不修改入参。
 */
export function editedFieldsAfterPatch(
  previous: ReadonlySet<AddItemMergeField>,
  patch: Partial<AddItemDraft>,
  current: AddItemDraft,
): Set<AddItemMergeField> {
  const fields = new Set(previous);
  if (patch.name !== undefined) fields.add("name");
  if (patch.category !== undefined || patch.categoryId !== undefined) fields.add("category");
  if (patch.color !== undefined) fields.add("color");
  if (patch.sizeCm !== undefined || patch.sizeText !== undefined) fields.add("sizeCm");
  if (patch.tags !== undefined || patch.tagIds !== undefined) fields.add("tags");
  if (patch.specs !== undefined) fields.add("specs");
  if (patch.packaging !== undefined) fields.add("packaging");
  if (patch.note !== undefined) fields.add("description");
  if (patch.barcode !== undefined) fields.add("barcode");
  if (patch.info !== undefined) {
    if (patch.info.brand !== current.info.brand) fields.add("brand");
    if (patch.info.manufacturer !== current.info.manufacturer) fields.add("manufacturer");
  }
  return fields;
}
