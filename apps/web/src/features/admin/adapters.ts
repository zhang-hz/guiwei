/**
 * 管理台 DTO ↔ 编辑草稿适配：收纳盒隔板、商品目录、物品编辑。
 *
 * 约束：
 * - 只做形状转换与字段校验，不复制业务规则；隔板归一化复用 `features/container/layout` 的纯函数；
 * - 容量只展示，不在客户端裁决；商品/物品写请求仍由服务端校验并返回权威错误；
 * - 不读时钟/随机/网络，便于单元测试。
 */
import type {
  CatalogProduct,
  ContainerDTO,
  FamilyProductPatchRequest,
  FamilyProductRequest,
  ItemDTO,
  PatchItemRequest,
  UnitChain,
} from "@guiwei/shared";

import type { ContainerCompartmentColumn } from "../../data/model";
import { readableCellLabel } from "../catalog/location-label";
import {
  defaultContainerColumns,
  normalizeContainerColumns,
} from "../container/layout";
import {
  itemEditorDraftFromItem,
  itemEditorPatchFromDraft,
  type ItemEditorDraft,
} from "../item/editor-fields";
import type { WritableItemStatus } from "../item/status";

/* ----------------------------- 收纳盒隔板 ----------------------------- */

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseColumns(value: unknown): ContainerCompartmentColumn[] | null {
  if (!Array.isArray(value) || value.length === 0) return null;
  const columns: ContainerCompartmentColumn[] = [];
  for (const entry of value) {
    if (!isRecord(entry) || typeof entry.id !== "string") return null;
    const widthRatio = entry.widthRatio;
    if (typeof widthRatio !== "number" || !Number.isFinite(widthRatio)) return null;
    const rows = entry.rows;
    if (!Array.isArray(rows) || rows.length === 0) return null;
    const parsedRows: ContainerCompartmentColumn["rows"] = [];
    for (const row of rows) {
      if (!isRecord(row) || typeof row.id !== "string") return null;
      const heightRatio = row.heightRatio;
      if (typeof heightRatio !== "number" || !Number.isFinite(heightRatio)) return null;
      parsedRows.push({ id: row.id, heightRatio });
    }
    columns.push({ id: entry.id, widthRatio, rows: parsedRows });
  }
  return columns;
}

/**
 * 收纳盒 DTO 的内部隔板 → 共享布局编辑器的列模型。
 *
 * 服务端把 `compartments` 存为 JSON 记录；形状不合法时回退到出厂单格布局，
 * 不把脏数据带进编辑器（保存仍会整体替换）。
 */
export function containerColumns(dto: Pick<ContainerDTO, "compartments">): ContainerCompartmentColumn[] {
  const raw = dto.compartments["columns"];
  const columns = parseColumns(raw);
  return columns ? normalizeContainerColumns(columns) : defaultContainerColumns();
}

/** 列模型 → PATCH `compartments` 的整体替换载荷。 */
export function compartmentsPayload(
  columns: readonly ContainerCompartmentColumn[],
): Record<string, unknown> {
  const normalized = normalizeContainerColumns([...columns]);
  return {
    columns: normalized.map((column) => ({
      id: column.id,
      widthRatio: column.widthRatio,
      rows: column.rows.map((row) => ({ id: row.id, heightRatio: row.heightRatio })),
    })),
  };
}

/** 收纳盒类型中文名。 */
export const CONTAINER_KIND_LABELS: Readonly<Record<ContainerDTO["kind"], string>> = {
  box: "收纳盒",
  basket: "收纳篮",
  divider: "分隔盒",
  stack: "堆叠箱",
};

/** 叠放坐标文案。 */
export function containerPlacementLabel(dto: Pick<ContainerDTO, "placement">): string {
  return `第 ${dto.placement.layer + 1} 层 · 第 ${dto.placement.column + 1} 位 · 占 ${dto.placement.units} 单位`;
}

/**
 * 收纳盒位置文案：优先服务端聚合的柜体名与格位标签。
 *
 * 服务端历史投影可能把格位 key 直接写进 `cellLabel`；统一经共享格位标签归一，
 * 不允许 `cab-…-s0:r0:c0` 这样的 key 出现在管理台。
 */
export function containerLocationLabel(
  dto: Pick<ContainerDTO, "cabinetId" | "cabinetName" | "cellKey" | "cellLabel">,
): string {
  const cabinet = dto.cabinetName ?? dto.cabinetId;
  if (!dto.cellKey) return `${cabinet} · 待归位`;
  const prefix = `${cabinet} · `;
  const label = dto.cellLabel?.startsWith(prefix)
    ? dto.cellLabel.slice(prefix.length)
    : dto.cellLabel;
  return `${cabinet} · ${readableCellLabel(label, dto.cellKey)}`;
}

/* ----------------------------- 商品目录 ----------------------------- */

/** 商品目录编辑草稿（数值字段保留字符串，允许留空）。 */
export interface CatalogDraft {
  name: string;
  brand: string;
  category: string;
  barcode: string;
  specs: { label: string; value: string }[];
  packagingEnabled: boolean;
  packagingOuter: string;
  packagingInner: string;
  packagingBase: string;
  packagingPerOuter: string;
  packagingPerInner: string;
  packagingLevel: UnitChain["level"];
  suggestedStock: string;
  suggestedPlace: string;
}

/** 商品 DTO → 编辑草稿。 */
export function catalogDraftFromProduct(product: CatalogProduct): CatalogDraft {
  const packaging = product.packaging;
  return {
    name: product.name,
    brand: product.brand ?? "",
    category: product.category ?? "",
    barcode: product.barcodes[0] ?? "",
    specs: product.specs.map((spec) => ({ label: spec.label, value: spec.value })),
    packagingEnabled: packaging !== null,
    packagingOuter: packaging?.outer ?? "",
    packagingInner: packaging?.inner ?? "",
    packagingBase: packaging?.base ?? "",
    packagingPerOuter: packaging ? String(packaging.perOuter) : "",
    packagingPerInner: packaging ? String(packaging.perInner) : "",
    packagingLevel: packaging?.level ?? "base",
    suggestedStock: product.suggestedStock === null ? "" : String(product.suggestedStock),
    suggestedPlace: product.suggestedPlace ?? "",
  };
}

/** 空草稿（家庭商品新建）。 */
export function emptyCatalogDraft(): CatalogDraft {
  return {
    name: "",
    brand: "",
    category: "",
    barcode: "",
    specs: [],
    packagingEnabled: false,
    packagingOuter: "",
    packagingInner: "",
    packagingBase: "件",
    packagingPerOuter: "",
    packagingPerInner: "",
    packagingLevel: "base",
    suggestedStock: "",
    suggestedPlace: "",
  };
}

/** 草稿校验结果：`ok` 时才可提交。 */
export type CatalogValidation =
  | { ok: true; request: FamilyProductRequest }
  | { ok: false; errors: string[] };

/** 校验并把草稿转换成家庭商品写请求。 */
export function catalogRequestFromDraft(draft: CatalogDraft): CatalogValidation {
  const errors: string[] = [];
  const name = draft.name.trim();
  if (name.length === 0) errors.push("请填写商品名称");
  if ([...name].length > 80) errors.push("商品名称最多 80 个字符");
  if ([...draft.brand.trim()].length > 80) errors.push("品牌最多 80 个字符");
  if ([...draft.category.trim()].length > 80) errors.push("分类最多 80 个字符");
  if ([...draft.suggestedPlace.trim()].length > 80) errors.push("建议位置最多 80 个字符");

  const barcode = draft.barcode.trim();
  if (barcode.length > 0 && !/^\d{8,14}$/u.test(barcode)) {
    errors.push("条码需为 8–14 位数字");
  }

  const specs = draft.specs
    .map((spec) => ({ label: spec.label.trim(), value: spec.value.trim() }))
    .filter((spec) => spec.label.length > 0 || spec.value.length > 0);
  if (specs.some((spec) => spec.label.length === 0 || spec.value.length === 0)) {
    errors.push("规格的标签与值需同时填写");
  }
  if (specs.length > 20) errors.push("规格最多 20 条");

  let suggestedStock: number | null = null;
  if (draft.suggestedStock.trim().length > 0) {
    const value = Number(draft.suggestedStock);
    if (!Number.isInteger(value) || value < 0) errors.push("建议库存需为不小于 0 的整数");
    else suggestedStock = value;
  }

  let packaging: UnitChain | null = null;
  if (draft.packagingEnabled) {
    const outer = draft.packagingOuter.trim();
    const inner = draft.packagingInner.trim();
    const base = draft.packagingBase.trim();
    const perOuter = Number(draft.packagingPerOuter);
    const perInner = Number(draft.packagingPerInner);
    if (!outer || !inner || !base) errors.push("包装的三层名称都要填写");
    if ([outer, inner, base].some((value) => [...value].length > 10)) {
      errors.push("包装名称最多 10 个字符");
    }
    if (!Number.isInteger(perOuter) || perOuter < 1 || perOuter > 10_000) {
      errors.push("外包装换算需为 1–10000 的整数");
    }
    if (!Number.isInteger(perInner) || perInner < 1 || perInner > 10_000) {
      errors.push("内包装换算需为 1–10000 的整数");
    }
    packaging = {
      outer,
      inner,
      base,
      perOuter: Number.isInteger(perOuter) ? perOuter : 1,
      perInner: Number.isInteger(perInner) ? perInner : 1,
      level: draft.packagingLevel,
    };
  }

  if (errors.length > 0) return { ok: false, errors };

  return {
    ok: true,
    request: {
      name,
      brand: draft.brand.trim() || null,
      category: draft.category.trim() || null,
      barcode: barcode.length > 0 ? barcode : null,
      specs,
      packaging,
      suggestedStock,
      suggestedPlace: draft.suggestedPlace.trim() || null,
      tags: [],
    },
  };
}

/** 草稿 → 局部更新请求（只提交页面可编辑字段）。 */
export function catalogPatchFromDraft(draft: CatalogDraft): FamilyProductPatchRequest | null {
  const validated = catalogRequestFromDraft(draft);
  if (!validated.ok) return null;
  const { name, brand, category, specs, packaging, suggestedStock, suggestedPlace } = validated.request;
  return { name, brand, category, specs, packaging, suggestedStock, suggestedPlace };
}

/* ----------------------------- 物品编辑 ----------------------------- */

/** 管理台物品编辑草稿（与客户端物品编辑共用 `features/item/editor-fields`）。 */
export type AdminItemDraft = ItemEditorDraft;

/** 管理台可写状态（`lent` 只能由借出接口写入）。 */
export type AdminItemStatus = WritableItemStatus;

/** 物品草稿校验结果（兼容旧调用方；新代码直接用 `itemEditorPatchFromDraft`）。 */
export type ItemPatchValidation =
  | { ok: true; patch: PatchItemRequest }
  | { ok: false; errors: string[] };

/** 物品 DTO → 编辑草稿（共享字段清单）。 */
export function itemDraftFromDetail(item: ItemDTO): AdminItemDraft {
  return itemEditorDraftFromItem(item);
}

/** 校验并生成 PATCH 物品请求；未修改时返回空 patch。 */
export function itemPatchFromDraft(draft: AdminItemDraft, original: ItemDTO): ItemPatchValidation {
  const result = itemEditorPatchFromDraft(draft, original);
  return result.ok ? { ok: true, patch: result.patch } : { ok: false, errors: result.errors };
}

/** PATCH 是否有字段变化。 */
export function hasItemPatch(patch: PatchItemRequest): boolean {
  return Object.keys(patch).length > 0;
}
