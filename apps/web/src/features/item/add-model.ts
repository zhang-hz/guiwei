/**
 * 添加物品的表单模型、位置选择与创建请求映射。
 *
 * 职责：把页面状态收敛为可测试的纯函数——草稿校验、AI 预填合并、单一位置选择、
 * `CreateItemRequest` 组装与创建失败文案；页面与表单组件只消费结果。
 *
 * 边界：
 * - 位置严格三选一（待归位 / 格位 / 收纳盒），一次创建只提交一个位置键；
 * - 容量只展示不裁决（ADR-131），选择格位时不因件位已满而阻止保存；
 * - 分类与标签优先写实体关联（`categoryId` / `tagIds`，服务端校验系统或本家庭归属）；
 *   旧文字通道（`attributes.categoryLabel/tagLabels`）只在没有实体 id 时作为回退，保证
 *   识别草稿里的自由文本不丢；
 * - 颜色经共享色表归一为规范 hex：AI 草稿与服务端回填中的已知色名转 hex，未知文本保留原值；
 * - 批次只使用 `LotDTO` 已有字段（`batchNo` / `expiresAt` / `quantity` / `note`），
 *   契约没有生产日期与来源字段，不新增字段；批次号输入兼作来源文字，其余说明写入备注；
 * - 新建时登记批次可同时创建库存记录（默认开启，便于详情页库存卡可见）；
 *   关闭后批次只作信息记录、物品保持非库存型（ADR-140）。
 */
import type {
  CreateItemRequest,
  ItemDTO,
  ItemPhoto,
  ItemSpec,
  ModelSuggestion,
  PatchItemRequest,
  RecognizedDraft,
  UnitChain,
} from "@guiwei/shared";
import { normalizeItemColor } from "@guiwei/shared";

import { isAppError } from "../../data/http/app-error";
import type { Item } from "../../data/model";
import { createLotDraft, toCreateLotInputs, validateLotsDraft } from "./add-lots-model";
import type { AddItemLotDraft } from "./add-lots-model";
import {
  createItemInfoDraft,
  itemInfoFromItem,
  normalizeSpecs,
  resolveSizeDraft,
  toCreateItemInfoFields,
  validateItemInfo,
  validateSpecs,
} from "./item-info";
import type { ItemInfoDraft, SizeDraft } from "./item-info";
import { DEFAULT_PREVIEW_SIZE_CM, ITEM_PHOTO_LIMIT } from "./detail-model";
import { buildItemPatchFromValues } from "./editor-fields";
import { findLocationContainer, type LocationTreeLookup } from "./model";
import { ITEM_CATEGORIES, ITEM_COLORS, ITEM_TAG_OPTIONS } from "./options";

export * from "./add-lots-model";

/** 添加页的位置选择：三选一，容器路径不再附带格位键。 */
export type AddItemLocation =
  | { kind: "inbox" }
  | { kind: "cell"; cellKey: string }
  | { kind: "container"; containerId: string; cellKey?: string };

/** 表单草稿；成功页预览与创建请求都从这里派生。 */
export interface AddItemDraft {
  name: string;
  /** 分类展示名（旧文字回退；有实体 id 时不提交）。 */
  category: string;
  /** 分类实体 id（null = 未分类）。 */
  categoryId: string | null;
  quantity: number;
  /** 展示用颜色值（十六进制或颜色名）。 */
  color: string;
  tags: string[];
  /** 标签实体 id 列表（≤20；有实体 id 时不提交文字标签）。 */
  tagIds: string[];
  note: string;
  barcode: string;
  /** 识别建议尺寸（cm，三边）；手动填写时为 null。 */
  sizeCm: [number, number, number] | null;
  /**
   * 手动尺寸输入（长/宽/高，字符串）。
   *
   * null 表示用户未编辑，继续沿用 `sizeCm`（AI 识别/服务端回填）；
   * 非 null 时以手动输入为准，全部清空即表示不保存尺寸。
   */
  sizeText: SizeDraft | null;
  /** 手动填写的品牌/厂家/型号/价格（与 AI 预填互不限制）。 */
  info: ItemInfoDraft;
  /** 计量单位（1–10 字符；库存型物品的单位随之初始化库存单位）。 */
  unit: string;
  /** 购买日期（`YYYY-MM-DD`；空串表示未设置）。 */
  purchaseDate: string;
  /** 保修截止日（`YYYY-MM-DD`；空串表示未设置）。 */
  warrantyUntil: string;
  /** 非库存型物品有效期（库存型以批次为准；空串表示未设置）。 */
  expiresAt: string;
  specs: ItemSpec[];
  packaging: UnitChain | null;
  location: AddItemLocation;
  /**
   * 已上传的照片文件 id（有序，第一张为主图）。
   *
   * 创建流程在本地维护顺序并随 `photoFileIds` 一次提交；编辑流程的增删/排序
   * 直接走照片接口，草稿只用于创建。
   */
  photoFileIds: string[];
  /**
   * 条码交接下载的商品图文件 id（固定排在用户照片之后）。
   *
   * 独立于 `photoFileIds` 保存，使「商品图末位」由数据结构保证而不是依赖排序操作；
   * 创建请求把两者拼接后提交，商品图可删除，且与用户照片合计不超过 10 张。
   */
  catalogPhotoFileId: string | null;
  /**
   * 新建模式的批次行（默认 1 条）。
   *
   * 编辑模式固定为空：已有批次只读展示，调整走详情页库存卡；
   * 批次行没有填写任何业务字段时视为「未登记批次」，不随请求提交。
   */
  lots: AddItemLotDraft[];
  /**
   * 新建时是否同时创建库存记录（仅新建模式使用）。
   *
   * 开启（默认）：提交 `inventory`，总量 = 批次合计 = 物品数量，物品成为库存型，
   * 详情页库存卡可见且数量由库存维护；关闭：批次只作信息记录（ADR-140），
   * 物品保持非库存型，批次通过批次接口读取。
   */
  trackInventory: boolean;
}

/** 位置树中解析出的可读位置。 */
export interface ResolvedLocation {
  roomId: string;
  roomName: string;
  cabinetId: string;
  cabinetName: string;
  cellKey: string;
  cellLabel: string;
  containerId: string | null;
  containerName: string | null;
}

/** 位置树的结构子集（同位置树查找所需字段）：只读取展示需要的分支，避免模型依赖完整 DTO。 */
export type LocationTreeLike = LocationTreeLookup;

/** 表单字段错误：键与 `CreateItemRequest` 字段同名，便于 422 字段错误直接覆盖。 */
export type AddItemFieldErrors = Record<string, string>;

/** 创建失败的可读视图：一条总提示 + 字段级提示。 */
export interface CreateItemErrorView {
  message: string;
  fieldErrors: AddItemFieldErrors;
}

/** 静默合并可能覆盖、且用户编辑后必须保持不变的草稿字段。 */
export type AddItemMergeField =
  | "name"
  | "category"
  | "color"
  | "sizeCm"
  | "brand"
  | "manufacturer"
  | "specs"
  | "packaging"
  | "tags"
  | "description"
  | "barcode";

/**
 * 添加页预选模型：只保存在本地，创建成功后由成功阶段 best-effort 绑定。
 *
 * `scope` 来自模型建议或目录选择，仅用于表单作用域徽标；不参与绑定请求。
 */
export interface AddItemPreselectedModel {
  modelId: string;
  revisionDigest: string;
  modelName: string;
  scope: "system" | "family";
}

/** 分类选项：已知分类在前，AI 返回的未收录分类补在末尾。 */
export function categoryOptions(current: string): string[] {
  return uniqueLabels([current, ...ITEM_CATEGORIES]);
}

/** 标签选项：已选标签在前，预设标签去重后补在后面。 */
export function tagOptions(current: readonly string[]): string[] {
  return uniqueLabels([...current, ...ITEM_TAG_OPTIONS]);
}

/** 去重并丢弃空白标签，保持首次出现的顺序。 */
function uniqueLabels(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values) {
    const label = value.trim();
    if (!label || seen.has(label)) continue;
    seen.add(label);
    result.push(label);
  }
  return result;
}

/** 生成默认草稿；位置缺省为待归位，颜色取第一个展示色。 */
export function createAddItemDraft(overrides: Partial<AddItemDraft> = {}): AddItemDraft {
  const quantity = overrides.quantity ?? 1;
  return {
    name: "",
    category: "",
    categoryId: null,
    quantity,
    color: ITEM_COLORS[0] ?? "#7D8F72",
    tags: [],
    tagIds: [],
    unit: "件",
    purchaseDate: "",
    warrantyUntil: "",
    expiresAt: "",
    note: "",
    barcode: "",
    sizeCm: null,
    sizeText: null,
    info: createItemInfoDraft(),
    specs: [],
    packaging: null,
    location: { kind: "inbox" },
    photoFileIds: [],
    catalogPhotoFileId: null,
    lots: [createLotDraft(quantity)],
    trackInventory: true,
    ...overrides,
  };
}

/** 从 URL 查询参数恢复位置：容器优先于格位，缺省待归位。 */
export function locationFromSearch(params: URLSearchParams): AddItemLocation {
  const containerId = params.get("container")?.trim();
  if (containerId) return { kind: "container", containerId };
  const cellKey = params.get("cell")?.trim();
  if (cellKey) return { kind: "cell", cellKey };
  return { kind: "inbox" };
}

/**
 * 把 AI 草稿合并进表单：只覆盖有建议值的字段，保留用户已填内容。
 *
 * @param current 当前草稿。
 * @param draft AI 识别草稿。
 * @param options.skipFields 用户已经编辑过的字段；重新识别时保持这些字段的当前值。
 * @returns 合并后的新草稿（不修改入参）。
 */
export function applyRecognizedDraft(
  current: AddItemDraft,
  draft: RecognizedDraft,
  options: { skipFields?: ReadonlySet<AddItemMergeField> } = {},
): AddItemDraft {
  const skip = options.skipFields;
  return {
    ...current,
    name: skip?.has("name") ? current.name : draft.name?.trim() || current.name,
    category: skip?.has("category") ? current.category : draft.category?.trim() || current.category,
    color: skip?.has("color") ? current.color : normalizeDraftColor(draft.color) ?? current.color,
    tags:
      skip?.has("tags")
        ? current.tags
        : draft.tags.length > 0
          ? uniqueLabels([...current.tags, ...draft.tags])
          : current.tags,
    specs: skip?.has("specs") ? current.specs : draft.specs.length > 0 ? draft.specs.slice(0, 20) : current.specs,
    packaging: skip?.has("packaging") ? current.packaging : draft.packaging ?? current.packaging,
    sizeCm: skip?.has("sizeCm") ? current.sizeCm : toSizeTuple(draft.sizeCm) ?? current.sizeCm,
  };
}

/** AI 返回的三边尺寸归一为元组；长度不合法时忽略。 */
function toSizeTuple(size: number[] | null): [number, number, number] | null {
  if (!size || size.length !== 3) return null;
  return [size[0], size[1], size[2]];
}

/**
 * AI 草稿颜色归一：已知色名/合法 hex 转规范 hex，未知非空文本保留 trim 原值。
 *
 * @param value AI 返回的颜色文本。
 * @returns 可写入草稿的颜色；空值返回 null（调用方保留当前值）。
 */
function normalizeDraftColor(value: string | null | undefined): string | null {
  const text = value?.trim() ?? "";
  if (text.length === 0) return null;
  return normalizeItemColor(text) ?? text;
}

/**
 * 草稿的完整照片序列：用户照片在前，商品图固定最后。
 *
 * @param draft 只读取照片字段的草稿。
 * @returns 去重后的文件 id 列表；商品图与用户照片重复时只保留用户照片位置。
 */
export function draftPhotoFileIds(
  draft: Pick<AddItemDraft, "photoFileIds" | "catalogPhotoFileId">,
): string[] {
  const fileIds = draft.photoFileIds.filter((fileId, index, all) => all.indexOf(fileId) === index);
  if (draft.catalogPhotoFileId && !fileIds.includes(draft.catalogPhotoFileId)) {
    fileIds.push(draft.catalogPhotoFileId);
  }
  return fileIds;
}

/**
 * 把条码交接下载的商品图加入草稿末位。
 *
 * @param draft 当前草稿。
 * @param fileId 已归档的商品图文件 id。
 * @returns `added=false` 表示用户照片已满 10 张，商品图不加入；草稿保持不变。
 */
export function withCatalogPhoto(
  draft: AddItemDraft,
  fileId: string,
): { draft: AddItemDraft; added: boolean } {
  if (draft.catalogPhotoFileId === fileId) return { draft, added: true };
  if (draft.photoFileIds.length >= ITEM_PHOTO_LIMIT) {
    return { draft, added: false };
  }
  return { draft: { ...draft, catalogPhotoFileId: fileId }, added: true };
}

/**
 * 模型建议 → 添加页预选模型。
 *
 * @param suggestion 服务端模型建议；null 表示没有可预选模型。
 * @returns 预选值（含服务端给出的模型作用域）；无建议返回 null。
 */
export function modelPreselectFromSuggestion(
  suggestion: ModelSuggestion | null,
): AddItemPreselectedModel | null {
  if (!suggestion) return null;
  return {
    modelId: suggestion.modelId,
    revisionDigest: suggestion.revisionDigest,
    modelName: suggestion.modelName,
    // 作用域只用于表单徽标；载荷缺失时按系统模型展示，不伪造家庭作用域。
    scope: suggestion.scope === "family" ? "family" : "system",
  };
}

/**
 * 单一位置选择：`CreateItemRequest.placement` 是三选一联合。
 *
 * @returns 只含一个位置键的对象；同时提交格位与收纳盒会被服务端拒绝。
 */
export function placementFor(location: AddItemLocation): CreateItemRequest["placement"] {
  switch (location.kind) {
    case "cell":
      return { cellKey: location.cellKey };
    case "container":
      return { containerId: location.containerId };
    default:
      return { inbox: true };
  }
}

/**
 * 校验必填项、数量范围、手动信息、尺寸、规格与批次汇总。
 *
 * @returns 字段 → 可读原因；空对象表示可以提交。
 */
export function validateAddItemDraft(draft: AddItemDraft): AddItemFieldErrors {
  const errors: AddItemFieldErrors = {};
  const name = draft.name.trim();
  if (!name) errors.name = "请填写物品名称";
  else if (name.length > 80) errors.name = "名称最多 80 个字";
  if (!Number.isInteger(draft.quantity) || draft.quantity < 1 || draft.quantity > 9999) {
    errors.quantity = "数量需在 1–9999 之间";
  }
  if (draft.note.length > 2000) errors.description = "备注最多 2000 个字";
  if (draft.location.kind === "cell" && !draft.location.cellKey) {
    errors.placement = "请选择格位或改为待归位";
  }
  if (draft.location.kind === "container" && !draft.location.containerId) {
    errors.placement = "请选择收纳盒或改为待归位";
  }
  Object.assign(errors, validateItemInfo(draft.info, draft.barcode));
  const size = resolveSizeDraft(draft.sizeText, draft.sizeCm);
  if (size.error) errors.dimensionsCm = size.error;
  const category = draft.category.trim();
  const tags = uniqueLabels(draft.tags);
  const useEntityCatalog = Boolean(draft.categoryId) || draft.tagIds.length > 0;
  const baseSpecCount = useEntityCatalog
    ? 0
    : (category ? 1 : 0) + (tags.length > 0 ? 1 : 0);
  Object.assign(errors, validateSpecs(draft.specs, baseSpecCount));
  const unit = draft.unit.trim();
  if (unit.length === 0) errors.unit = "请填写单位";
  else if ([...unit].length > 10) errors.unit = "单位最多 10 个字符";
  if (draft.tagIds.length > 20) errors.tagIds = "标签最多 20 个";
  for (const key of ["purchaseDate", "warrantyUntil", "expiresAt"] as const) {
    if (draft[key] && !/^\d{4}-\d{2}-\d{2}$/u.test(draft[key])) {
      errors[key] = "日期格式应为 YYYY-MM-DD";
    }
  }
  // 数量本身非法时优先提示数量，避免批次汇总给出「与物品数量 0 不一致」的二次噪音。
  if (Number.isInteger(draft.quantity) && draft.quantity >= 1 && draft.quantity <= 9999) {
    Object.assign(errors, validateLotsDraft(draft.lots, draft.quantity));
  }
  return errors;
}

/**
 * 组装创建请求。
 *
 * 分类与标签没有可用的目录端点时以文字写入 `attributes`，并同时写一条规格行，
 * 让物品详情的规格区能展示。
 *
 * 批次：登记批次时按 `trackInventory` 决定是否一并提交初始库存。
 * 开启时 `inventory.total` = 批次合计 = 物品数量，创建后的物品即库存型，
 * 详情页库存卡与批次区都能看到；关闭时只提交批次（非库存型，ADR-140）。
 * 未登记批次时保持 `lots: []` 且不提交 `inventory`，物品仍是非库存型。
 * 数量合计由表单校验保证一致。
 */
export function toCreateItemRequest(draft: AddItemDraft): CreateItemRequest {
  const category = draft.category.trim();
  const tags = uniqueLabels(draft.tags);
  const useEntityCategory = Boolean(draft.categoryId);
  const useEntityTags = draft.tagIds.length > 0;
  const specs: ItemSpec[] = [];
  // 只有走旧文字回退时才写分类/标签规格行，避免实体目录与文字重复。
  if (!useEntityCategory && category) specs.push({ label: "分类", value: category });
  if (!useEntityTags && tags.length > 0) specs.push({ label: "标签", value: tags.join("、") });
  specs.push(...normalizeSpecs(draft.specs));
  const lots = toCreateLotInputs(draft.lots);
  const lotTotal = lots.reduce((sum, lot) => sum + lot.quantity, 0);
  const trackInventory = lots.length > 0 && draft.trackInventory;
  const size = resolveSizeDraft(draft.sizeText, draft.sizeCm);
  const unit = draft.unit.trim() || "件";
  // `attributes` 只承载旧文字回退（分类/标签）；创建请求不再写入已删除的扩展键。
  const attributes: Record<string, unknown> = {};
  if (!useEntityCategory && category) attributes.categoryLabel = category;
  if (!useEntityTags && tags.length > 0) attributes.tagLabels = tags;
  return {
    name: draft.name.trim(),
    description: draft.note.trim() || null,
    categoryId: draft.categoryId,
    tagIds: draft.tagIds,
    quantity: draft.quantity,
    unit,
    ...toCreateItemInfoFields(draft.info),
    barcode: draft.barcode.trim() || null,
    color: draft.color.trim() || null,
    dimensionsCm: size.size ? { w: size.size[0], h: size.size[1], d: size.size[2] } : undefined,
    specs: specs.slice(0, 20),
    packaging: draft.packaging ?? undefined,
    attributes,
    purchaseDate: draft.purchaseDate || null,
    warrantyUntil: draft.warrantyUntil || null,
    expiresAt: draft.expiresAt || null,
    ...(trackInventory ? { inventory: { total: lotTotal, unit } } : {}),
    placement: placementFor(draft.location),
    photoFileIds: draftPhotoFileIds(draft).slice(0, ITEM_PHOTO_LIMIT),
    lots,
  };
}

/**
 * 判断添加/编辑草稿相对基准是否有未保存修改。
 *
 * 用途：页面级返回/关闭前拦截，避免长表单内容被一次误触丢弃。按字段名排序后
 * 做结构比较，不依赖对象键顺序；照片、条码、标签与数量都算内容，因此扫码/识别
 * 预填后直接离开也会被拦截（预填本身就是用户需要确认的内容）。
 *
 * @param draft 当前草稿。
 * @param base 基准草稿（新建为默认草稿，编辑为服务端回填草稿）。
 * @returns 是否有差异。
 */
export function isAddItemDraftDirty(draft: AddItemDraft, base: AddItemDraft): boolean {
  const signature = (value: AddItemDraft): string =>
    JSON.stringify(
      Object.keys(value)
        .sort()
        .map((key) => [key, value[key as keyof AddItemDraft]]),
    );
  return signature(draft) !== signature(base);
}

/**
 * 编辑模式的回填：把服务端物品还原成表单草稿。
 *
 * 边界：
 * - 分类/标签在创建时写进 `attributes.categoryLabel/tagLabels` 与同名规格行，
 *   回填时读取属性并从规格里去掉这两行，避免保存后重复追加；
 * - 位置来自格位/收纳盒键，未知位置按待归位处理（位置变更走移动接口，不在此提交）；
 * - 照片按 `sortOrder` 顺序还原为文件 id，编辑页的照片增删走照片接口；
 * - 批次不进入草稿：编辑页只读展示服务端批次，调整走详情页库存卡，PATCH 不提交批次。
 */
export function draftFromItem(item: ItemDTO): AddItemDraft {
  const attributes = item.attributes ?? {};
  const categoryLabel = typeof attributes["categoryLabel"] === "string" ? attributes["categoryLabel"] : "";
  const attributeTags = Array.isArray(attributes["tagLabels"])
    ? (attributes["tagLabels"] as unknown[]).filter((tag): tag is string => typeof tag === "string")
    : [];
  const specLabels = new Set(["分类", "标签"]);
  return createAddItemDraft({
    name: item.name,
    category: categoryLabel || item.categoryPath || "",
    categoryId: item.categoryId,
    tagIds: (item.tags ?? []).map((tag) => tag.id),
    unit: item.unit,
    purchaseDate: item.purchaseDate ?? "",
    warrantyUntil: item.warrantyUntil ?? "",
    expiresAt: item.expiresAt ?? "",
    quantity: item.quantity,
    color: normalizeItemColor(item.color) ?? (item.color?.trim() || ITEM_COLORS[0] || "#7D8F72"),
    tags: attributeTags.length > 0 ? uniqueLabels(attributeTags) : item.tags.map((tag) => tag.name ?? tag.id),
    note: item.description ?? "",
    barcode: item.barcode ?? "",
    sizeCm: item.dimensionsCm
      ? [item.dimensionsCm.w, item.dimensionsCm.h, item.dimensionsCm.d]
      : null,
    sizeText: null,
    info: itemInfoFromItem(item),
    specs: item.specs.filter((spec) => !specLabels.has(spec.label)),
    packaging: item.packaging,
    location: locationFromItem(item),
    photoFileIds: orderedPhotoFileIds(item.photos),
    catalogPhotoFileId: null,
    lots: [],
    trackInventory: false,
  });
}

/** 物品位置 → 表单位置（容器优先于格位，与创建时的三选一一致）。 */
export function locationFromItem(item: Pick<ItemDTO, "containerId" | "cellKey">): AddItemLocation {
  if (item.containerId) {
    return { kind: "container", containerId: item.containerId, cellKey: item.cellKey ?? undefined };
  }
  if (item.cellKey) return { kind: "cell", cellKey: item.cellKey };
  return { kind: "inbox" };
}

/** 照片列表 → 文件 id 顺序（主图在前，其次 sortOrder）。 */
export function orderedPhotoFileIds(photos: readonly ItemPhoto[]): string[] {
  return [...photos]
    .sort((a, b) => {
      if (a.isPrimary !== b.isPrimary) return a.isPrimary ? -1 : 1;
      return a.sortOrder - b.sortOrder;
    })
    .map((photo) => photo.fileId);
}

/**
 * 编辑模式的 PATCH 映射。
 *
 * `attributes` 是整体替换，因此以服务端当前属性为基底合并本表单维护的三个键，
 * 不丢弃其他客户端写入的扩展属性。
 *
 * 批次与库存不在 PATCH 内：`PatchItemRequest` 没有 `lots`/`inventory` 字段，
 * 编辑页只读展示批次，调整走详情页库存卡。
 *
 * @param draft 表单草稿。
 * @param baseAttributes 服务端当前属性。
 * @param options.includeQuantity 库存型物品的数量不可通过 PATCH 修改，调用方传 false。
 * @param options.includeUnit 库存型物品的单位由库存维护，调用方传 false；非库存型物品
 *   的单位是 PATCH 可写字段，默认提交，避免「改单位但保存后没变」。
 * @param options.includeExpiresAt 库存型物品的到期日按批次维护，调用方传 false；
 *   非库存型物品的有效期是 PATCH 可写字段，默认提交。
 */
export function toPatchItemRequest(
  draft: AddItemDraft,
  baseAttributes: Record<string, unknown>,
  options: { includeQuantity?: boolean; includeUnit?: boolean; includeExpiresAt?: boolean } = {},
): PatchItemRequest {
  const size = resolveSizeDraft(draft.sizeText, draft.sizeCm);
  return buildItemPatchFromValues({
    name: draft.name,
    description: draft.note,
    category: draft.category,
    tags: draft.tags,
    categoryId: draft.categoryId,
    tagIds: draft.tagIds,
    purchaseDate: draft.purchaseDate || null,
    warrantyUntil: draft.warrantyUntil || null,
    specs: draft.specs,
    brand: draft.info.brand,
    manufacturer: draft.info.manufacturer,
    modelName: draft.info.modelName,
    priceYuan: draft.info.priceYuan,
    barcode: draft.barcode,
    color: draft.color,
    dimensions: size.size,
    attributes: baseAttributes,
    packaging: draft.packaging ?? null,
    ...(options.includeUnit === false ? {} : { unit: draft.unit.trim() }),
    ...(options.includeExpiresAt === false ? {} : { expiresAt: draft.expiresAt || null }),
    ...(options.includeQuantity === false ? {} : { quantity: draft.quantity }),
  });
}

/** 在位置树中解析当前位置；找不到时返回 null，由页面展示兜底文案。 */
export function resolveLocation(
  location: AddItemLocation,
  tree: LocationTreeLike | undefined,
): ResolvedLocation | null {
  if (!tree || location.kind === "inbox") return null;
  if (location.kind === "container") {
    const match = findLocationContainer(tree, location.containerId);
    if (match === null) return null;
    return {
      roomId: match.roomId,
      roomName: match.roomName,
      cabinetId: match.cabinetId,
      cabinetName: match.cabinetName,
      cellKey: match.cellKey,
      cellLabel: match.cellLabel,
      containerId: match.containerId,
      containerName:
        match.parentName === null ? match.containerName : `${match.parentName} / ${match.containerName}`,
    };
  }
  for (const room of tree.rooms) {
    for (const cabinet of room.cabinets) {
      for (const cell of cabinet.cells) {
        if (cell.key === location.cellKey) {
          return {
            roomId: room.id,
            roomName: room.name,
            cabinetId: cabinet.id,
            cabinetName: cabinet.name,
            cellKey: cell.key,
            cellLabel: cell.label,
            containerId: null,
            containerName: null,
          };
        }
      }
    }
  }
  return null;
}

/** 位置文案：待归位 / 房间 / 柜体 / 格位（/ 收纳盒 / 子盒）。 */
export function locationLabel(
  location: AddItemLocation,
  tree: LocationTreeLike | undefined,
): string {
  if (location.kind === "inbox") return "待归位";
  const resolved = resolveLocation(location, tree);
  if (!resolved) return location.kind === "container" ? "已选收纳盒（位置载入中）" : "已选格位（位置载入中）";
  const base = `${resolved.roomName} / ${resolved.cabinetName} / ${resolved.cellLabel}`;
  return resolved.containerName ? `${base} / ${resolved.containerName}` : base;
}

/** 位置所属柜体 id；用于创建后失效对应柜体场景。 */
export function cabinetIdForLocation(
  location: AddItemLocation,
  tree: LocationTreeLike | undefined,
): string | null {
  return resolveLocation(location, tree)?.cabinetId ?? null;
}

/** 创建成功后的动作路径；待归位物品没有可打开的柜体。 */
export function createdItemPaths(item: { id: string; cabinetId: string | null }): {
  item: string;
  cabinet: string | null;
} {
  return {
    item: `/items/${item.id}`,
    cabinet: item.cabinetId ? `/cabinets/${item.cabinetId}` : null,
  };
}

/**
 * 3D 预览用的物品视图：字段只服务 `ItemPreview`，不作为提交数据。
 *
 * 未绑定模型的占位外观由库内置 IR（默认盒子）决定；绑定内容由精确 revision manifest 提供。
 */
export function previewItemFromDraft(
  draft: AddItemDraft,
  tree: LocationTreeLike | undefined,
  id = "item-draft",
): Item {
  const resolved = resolveLocation(draft.location, tree);
  return {
    id,
    name: draft.name.trim() || "新物品",
    category: draft.category,
    color: draft.color,
    size: resolveSizeDraft(draft.sizeText, draft.sizeCm).size ?? [...DEFAULT_PREVIEW_SIZE_CM],
    cabinetId: resolved?.cabinetId ?? "",
    roomId: resolved?.roomId ?? "",
    cellKey: resolved?.cellKey ?? "",
    containerId: resolved?.containerId ?? undefined,
    quantity: draft.quantity,
    tags: uniqueLabels(draft.tags),
    note: draft.note,
    addedAt: "刚刚",
    lastUsed: "刚刚",
    status: "stored",
    modelScale: 1,
    rotationY: 0,
    barcode: draft.barcode.trim() || undefined,
    specs: normalizeSpecs(draft.specs),
    packaging: draft.packaging
      ? {
          outer: draft.packaging.outer,
          inner: draft.packaging.inner,
          perOuter: draft.packaging.perOuter,
          unit: draft.packaging.base,
        }
      : undefined,
  };
}

/**
 * 创建失败的界面文案。
 *
 * 只消费 `AppError` 的稳定字段；`detail` 是开发排查信息，不透传给用户。
 * 422 的字段错误按 `path` 映射到表单字段。
 */
export function describeCreateItemError(error: unknown): CreateItemErrorView {
  if (!isAppError(error)) {
    return { message: "添加没有完成，填写内容已保留，请重试。", fieldErrors: {} };
  }
  const fieldErrors: AddItemFieldErrors = {};
  for (const issue of error.fieldErrors ?? []) {
    if (!issue.path) continue;
    fieldErrors[issue.path] = issue.message;
  }
  if (error.status === 422 || error.status === 400) {
    return {
      message: error.fieldErrors?.length
        ? "填写内容没有通过校验，请按提示修改。"
        : "填写内容没有通过校验，请检查名称、数量与位置。",
      fieldErrors,
    };
  }
  if (error.status === 403) {
    return { message: "当前成员没有添加物品的权限，请联系家庭管理员。", fieldErrors };
  }
  if (error.status === 409) {
    return { message: "保存请求与已有内容冲突，请稍后重试。", fieldErrors };
  }
  if (error.status === 429) {
    return { message: "操作太频繁，请稍等片刻再保存。", fieldErrors };
  }
  if (error.isNetworkError) {
    return { message: "网络连接失败，填写内容已保留，可再次保存。", fieldErrors };
  }
  return { message: "添加没有完成，请重试。", fieldErrors };
}
