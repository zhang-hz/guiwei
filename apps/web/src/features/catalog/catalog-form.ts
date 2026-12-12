/**
 * 家庭商品目录编辑草稿（扫码结果 → 加入/编辑商品）。
 *
 * 职责：把扫码命中的 `CatalogProduct`（或未收录条码）归一成可编辑草稿，校验后生成
 * `POST /catalog/family-products` / `PATCH /catalog/family-products/:id` 的请求体。
 *
 * 边界：
 * - 目录只保存商品建议字段（名称/品牌/分类/规格/包装/建议库存/建议位置），不写库存、不落位；
 * - 从系统目录/第三方缓存「加入我的商品目录」时保留来源的颜色/形状/尺寸/标签，但表单只编辑
 *   契约要求的基础字段；编辑家庭商品时不回写这些未展示字段，避免覆盖服务端已有值；
 * - 条码在编辑态不提交（家庭商品条码由创建时确定），避免无意触发条码冲突；
 * - 文案按稳定错误码映射，不解析服务端 detail。
 *
 * 与管理台 `features/admin/adapters.ts` 的同类草稿分开：管理台是懒加载 chunk，
 * 扫码页在主包里，跨 feature 引用会把管理台代码带进首屏。收敛计划见进度记录。
 */
import type {
  CatalogProduct,
  FamilyProductPatchRequest,
  FamilyProductRequest,
  UnitChain,
} from "@guiwei/shared";

import { isAppError } from "../../data/http/app-error";

/** 扫码入口动作：未收录/非家庭条目 → 加入；家庭条目 → 编辑。 */
export type CatalogEntryMode = "add" | "edit";

/** 家庭商品编辑草稿（数值字段保留字符串，允许留空）。 */
export interface FamilyCatalogDraft {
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

/** 草稿校验结果：`ok` 时才可提交。 */
export type FamilyCatalogValidation =
  | { ok: true; request: FamilyProductRequest }
  | { ok: false; errors: string[] };

/** 扫码入口动作判定：家庭目录条目走编辑，其余（含未收录）走加入。 */
export function catalogEntryMode(product: CatalogProduct | null): CatalogEntryMode {
  return product?.scope === "family" ? "edit" : "add";
}

/** 入口按钮文案。 */
export function catalogEntryLabel(mode: CatalogEntryMode): string {
  return mode === "edit" ? "编辑商品" : "加入我的商品目录";
}

/** 目录作用域文案（结果卡说明「这条命中来自哪里」）。 */
export function catalogScopeLabel(product: CatalogProduct | null): string {
  if (!product) return "家庭目录";
  if (product.scope === "family") return "家庭目录";
  if (product.scope === "system") return "系统目录";
  return "第三方目录";
}

/** 商品 DTO → 编辑草稿；未收录时用扫描到的条码构造空草稿。 */
export function familyCatalogDraft(
  product: CatalogProduct | null,
  barcode: string,
): FamilyCatalogDraft {
  const packaging = product?.packaging ?? null;
  return {
    name: product?.name ?? "",
    brand: product?.brand ?? "",
    category: product?.category ?? "",
    barcode: product?.barcodes[0] ?? barcode,
    specs: (product?.specs ?? []).map((spec) => ({ label: spec.label, value: spec.value })),
    packagingEnabled: packaging !== null,
    packagingOuter: packaging?.outer ?? "",
    packagingInner: packaging?.inner ?? "",
    packagingBase: packaging?.base ?? "件",
    packagingPerOuter: packaging ? String(packaging.perOuter) : "",
    packagingPerInner: packaging ? String(packaging.perInner) : "",
    packagingLevel: packaging?.level ?? "base",
    suggestedStock: product?.suggestedStock === null || product?.suggestedStock === undefined
      ? ""
      : String(product.suggestedStock),
    suggestedPlace: product?.suggestedPlace ?? "",
  };
}

/** 字符串按字符数（而非 UTF-16 码元）截断，保持中文可读。 */
function charLength(value: string): number {
  return [...value].length;
}

/** 校验并把草稿转换成家庭商品写请求；`source` 只用于保留未展示的来源字段。 */
export function familyCatalogRequest(
  draft: FamilyCatalogDraft,
  source: CatalogProduct | null = null,
): FamilyCatalogValidation {
  const errors: string[] = [];
  const name = draft.name.trim();
  if (name.length === 0) errors.push("请填写商品名称");
  else if (charLength(name) > 80) errors.push("商品名称最多 80 个字符");

  const brand = draft.brand.trim();
  if (charLength(brand) > 80) errors.push("品牌最多 80 个字符");
  const category = draft.category.trim();
  if (charLength(category) > 80) errors.push("分类最多 80 个字符");
  const suggestedPlace = draft.suggestedPlace.trim();
  if (charLength(suggestedPlace) > 80) errors.push("建议位置最多 80 个字符");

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
    if ([outer, inner, base].some((value) => charLength(value) > 10)) {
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
      brand: brand || null,
      category: category || null,
      barcode: barcode.length > 0 ? barcode : null,
      specs,
      packaging,
      color: source?.color ?? null,
      sizeCm: source?.sizeCm ?? null,
      suggestedStock,
      suggestedPlace: suggestedPlace || null,
      tags: (source?.tags ?? []).slice(0, 20),
    },
  };
}

/** 编辑家庭商品：只提交页面可编辑字段（不回写条码/颜色/尺寸/标签）。 */
export function familyCatalogPatch(draft: FamilyCatalogDraft): FamilyProductPatchRequest | null {
  const validated = familyCatalogRequest(draft);
  if (!validated.ok) return null;
  const { name, brand, category, specs, packaging, suggestedStock, suggestedPlace } =
    validated.request;
  return { name, brand, category, specs, packaging, suggestedStock, suggestedPlace };
}

/** 商品目录写入失败的可读原因（按状态码/稳定错误码映射）。 */
export function describeFamilyCatalogError(error: unknown): string {
  if (isAppError(error)) {
    if (error.isNetworkError) return "网络连接失败，请检查后重试。";
    if (error.status === 403) return "当前角色不能修改家庭商品目录，需要编辑成员权限。";
    if (error.status === 404) return "商品不存在或已被删除，请重新扫码。";
    if (error.status === 422) {
      return error.fieldErrors?.[0]?.message ?? "商品信息不完整，请检查名称、条码与建议库存。";
    }
    if (error.status === 429) return "操作太频繁，请稍后再试。";
    if (error.status === 409) {
      // 服务端条码冲突与版本冲突共用 CONFLICT；带 currentVersion 的才是版本冲突。
      if (error.currentVersion !== undefined) {
        return "家人刚更新过这个商品，请关闭后重新打开再保存。";
      }
      return error.title || "条码已被本家庭其他商品占用，请修改条码或先编辑已有商品。";
    }
    if (error.status >= 500) return "商品目录暂时不可用，请稍后重试。";
    return error.title || "商品目录没有保存，请重试。";
  }
  return "商品目录没有保存，请重试。";
}
