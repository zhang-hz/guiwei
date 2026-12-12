/**
 * 商品目录视图的 URL 状态、筛选与展示文案（纯函数）。
 *
 * 边界：
 * - 作用域与关键词走服务端查询（`GET /catalog/products?scope&q`）；
 * - 分类筛选只作用于已加载条目（服务端查询契约没有 category 参数），界面会明确标注；
 * - 可编辑判定只表达「家庭作用域 + 可用状态」，写入仍由服务端校验；
 * - 草稿与校验复用 `features/catalog/catalog-form.ts`，本文件不复制第二套规则。
 */
import type { CatalogProduct, CatalogProductScope } from "@guiwei/shared";

import { familyCatalogDraft, type FamilyCatalogDraft } from "../../../features/catalog/catalog-form";
import { CATALOG_SCOPE_LABELS, CATALOG_STATUS_LABELS } from "../../../features/admin/model";

/** 商品目录页签（每个页签固定一个作用域）。 */
export type CatalogTab = CatalogProductScope;

/** 页签顺序与文案。 */
export const CATALOG_TABS: readonly { value: CatalogTab; label: string }[] = [
  { value: "family", label: "家庭目录" },
  { value: "system", label: "系统目录" },
  { value: "third_party_cache", label: "第三方目录" },
];

const TAB_VALUES = new Set<string>(CATALOG_TABS.map((tab) => tab.value));

/** 商品目录视图状态（同时是 URL 参数模型）。 */
export interface CatalogViewState {
  tab: CatalogTab;
  /** 服务端关键词。 */
  q: string;
  /** 分类筛选（仅作用于已加载条目）。 */
  category: string;
  /** 详情 Inspector 选中商品。 */
  detailId: string | null;
}

/** 默认视图状态：默认落在可编辑的家庭目录。 */
export const DEFAULT_CATALOG_VIEW_STATE: CatalogViewState = {
  tab: "family",
  q: "",
  category: "",
  detailId: null,
};

/** 解析页签；未知值回落默认。 */
export function parseCatalogTab(raw: string | null): CatalogTab {
  return raw && TAB_VALUES.has(raw) ? (raw as CatalogTab) : DEFAULT_CATALOG_VIEW_STATE.tab;
}

/** 从 URL 查询参数还原视图状态。 */
export function parseCatalogViewState(params: URLSearchParams): CatalogViewState {
  return {
    tab: parseCatalogTab(params.get("tab") ?? params.get("scope")),
    q: params.get("q")?.trim() ?? "",
    category: params.get("category")?.trim() ?? "",
    detailId: params.get("detail")?.trim() || null,
  };
}

/** 把视图状态写回查询参数（只写非默认值）。 */
export function writeCatalogViewState(
  current: URLSearchParams,
  state: CatalogViewState,
): URLSearchParams {
  const next = new URLSearchParams(current);
  const setOrDelete = (key: string, value: string) => {
    if (value) next.set(key, value);
    else next.delete(key);
  };
  setOrDelete("tab", state.tab === DEFAULT_CATALOG_VIEW_STATE.tab ? "" : state.tab);
  setOrDelete("q", state.q);
  setOrDelete("category", state.category);
  setOrDelete("detail", state.detailId ?? "");
  // 兼容旧参数：作用域标签由 tab 接管后不再重复写入。
  next.delete("scope");
  return next;
}

/** 页签文案。 */
export function catalogTabLabel(tab: CatalogTab): string {
  return CATALOG_TABS.find((entry) => entry.value === tab)?.label ?? CATALOG_SCOPE_LABELS[tab];
}

/** 商品是否可编辑：只有家庭作用域且状态可用的条目提供编辑/停用入口。 */
export function isCatalogEditable(product: CatalogProduct | null): boolean {
  return product !== null && product.scope === "family" && product.status === "active";
}

/** 状态文案与色调（色调由视图映射为共享 badge 类）。 */
export function catalogStatusText(product: CatalogProduct): string {
  return CATALOG_STATUS_LABELS[product.status] ?? product.status;
}

/** 规格摘要（列表列，最多两条）。 */
export function specsSummary(product: CatalogProduct, limit = 2): string {
  if (product.specs.length === 0) return "—";
  return product.specs
    .slice(0, limit)
    .map((spec) => `${spec.label} ${spec.value}`)
    .join(" · ");
}

/** 建议值摘要（仅提示，不写库存/位置）。 */
export function catalogSuggestionText(product: CatalogProduct): string {
  const stock =
    product.suggestedStock === null ? null : `建议库存 ${product.suggestedStock} 件`;
  const place = product.suggestedPlace ? `建议位置 ${product.suggestedPlace}` : null;
  return [stock, place].filter(Boolean).join(" · ") || "—";
}

/** 条码展示（一个商品可多码，列表最多展示两个）。 */
export function barcodeText(product: CatalogProduct): string {
  return product.barcodes.length === 0 ? "无条码" : product.barcodes.slice(0, 2).join(" / ");
}

/** 从已加载条目收集分类选项（分类筛选仅作用于已加载条目）。 */
export function catalogCategoryOptions(
  products: readonly CatalogProduct[],
): readonly { value: string; label: string }[] {
  const categories = new Set<string>();
  for (const product of products) {
    if (product.category) categories.add(product.category);
  }
  return [...categories]
    .sort((left, right) => left.localeCompare(right, "zh-CN"))
    .map((category) => ({ value: category, label: category }));
}

/** 分类筛选（视图内过滤已加载条目）。 */
export function filterCatalogRows(
  products: readonly CatalogProduct[],
  category: string,
): CatalogProduct[] {
  if (!category) return [...products];
  return products.filter((product) => product.category === category);
}

/** 商品 DTO → 编辑草稿（复用 catalog-form）。 */
export function draftFromProduct(product: CatalogProduct): FamilyCatalogDraft {
  return familyCatalogDraft(product, "");
}

/** 新建家庭商品的空草稿（复用 catalog-form；barcode 由表单自己填写）。 */
export function emptyProductDraft(barcode = ""): FamilyCatalogDraft {
  return familyCatalogDraft(null, barcode);
}

/** 计数文案。 */
export function catalogCountLabel(visible: number, loaded: number, hasMore: boolean): string {
  const base = hasMore
    ? `已加载 ${loaded} 条 · 筛选后 ${visible} 条（分类筛选仅作用于已加载条目）`
    : `共 ${loaded} 条${visible === loaded ? "" : ` · 筛选后 ${visible} 条`}`;
  return base;
}
