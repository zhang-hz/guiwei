/**
 * 商品目录视图模型（条码解析结果 → 页面可读状态）。
 *
 * 职责：把 `ResolveResponse.status`（hit/miss/unavailable）归一成结果卡文案与手动兜底标记；
 * 把命中的商品字段映射成创建物品所需的预填值（不写库存、不自动落位）。
 *
 * 边界：目录数据只做可编辑预填；容量/库存/位置仍由用户确认。
 */
import type { CatalogProduct, ResolveResponse } from "@guiwei/shared";

import { isAppError } from "../../data/http/app-error";

/** 条码解析的页面状态。 */
export type CatalogResolveView =
  | { status: "hit"; product: CatalogProduct; message: string | null }
  | { status: "miss"; product: null; message: string }
  | { status: "unavailable"; product: null; message: string };

/** 创建物品表单的预填值（字段命名与 `AddItemDraft` 对齐）。 */
export interface CatalogPrefill {
  name: string;
  category: string | null;
  brand: string | null;
  color: string | null;
  sizeCm: [number, number, number] | null;
  specs: { label: string; value: string }[];
  packaging: CatalogProduct["packaging"];
  tags: string[];
}

/** 解析结果 → 结果卡状态；服务端已按 hit/miss/unavailable 给出降级出口。 */
export function catalogResolveView(response: ResolveResponse): CatalogResolveView {
  if (response.status === "hit" && response.product) {
    return { status: "hit", product: response.product, message: response.message };
  }
  if (response.status === "unavailable") {
    return {
      status: "unavailable",
      product: null,
      message: response.message ?? "商品目录暂不可用，先手动填写名称与分类。",
    };
  }
  return {
    status: "miss",
    product: null,
    message: response.message ?? "这个条码还没有收录，先手动填写，保存后会记录条码。",
  };
}

/** 命中商品 → 创建物品预填；尺寸只接受三边数字。 */
export function catalogPrefill(product: CatalogProduct): CatalogPrefill {
  const size = product.sizeCm;
  return {
    name: product.name,
    category: product.category,
    brand: product.brand,
    color: product.color,
    sizeCm:
      size && size.length === 3 && size.every((value) => Number.isFinite(value))
        ? [size[0]!, size[1]!, size[2]!]
        : null,
    specs: product.specs,
    packaging: product.packaging,
    tags: product.tags,
  };
}

/** 条码解析失败的可读原因（目录端点自身故障，不退化为“未收录”）。 */
export function describeCatalogError(error: unknown): string {
  if (isAppError(error)) {
    if (error.status === 404) return "条码格式或查询内容不正确。";
    if (error.status === 429) return "查询太频繁，请稍后再试。";
    if (error.status >= 500) return "商品目录暂时不可用，可以先手动填写。";
    return error.title || "条码解析失败，请重试。";
  }
  if (error instanceof Error && error.message) return error.message;
  return "条码解析失败，请重试。";
}
