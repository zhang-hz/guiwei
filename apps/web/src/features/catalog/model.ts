/**
 * 商品目录视图模型（条码解析结果与失败文案）。
 *
 * 职责：把 `ResolveResponse.status`（hit/miss/unavailable）归一成对话框可读状态。
 *
 * 边界：目录数据只做可编辑预填，字段合并由 `features/item/barcode-draft` 的静默合并
 * 规则承担；本模块不决定名称/分类/尺寸等字段取舍。
 */
import type { CatalogProduct, ResolveResponse } from "@guiwei/shared";

import { isAppError } from "../../data/http/app-error";

/** 条码解析的页面状态。 */
export type CatalogResolveView =
  | { status: "hit"; product: CatalogProduct; message: string | null }
  | { status: "miss"; product: null; message: string }
  | { status: "unavailable"; product: null; message: string };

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
