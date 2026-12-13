/**
 * 添加物品页的路由入口解析（纯函数）。
 *
 * 职责：把 `?edit` / `?stage` / `?photo` / `?barcode` 与扫码页交接的路由 state 解析成
 * 首屏阶段与首屏草稿，供 `screens/AddItem` 初始化使用。
 *
 * 边界：不渲染、不请求；条码商品图与视觉 AI 由页面在进入后异步完成，这里只应用目录字段；
 * 照片 fileId 只做占位，识别失败也不丢照片。
 *
 * 依赖方向：features/item → `@guiwei/shared` DTO；不依赖页面、数据源或组件。
 */
import type { CatalogProduct, ItemDTO } from "@guiwei/shared";

import {
  createAddItemDraft,
  draftFromItem,
  locationFromSearch,
  type AddItemDraft,
} from "./add-model";
import { applyBarcodeDraft } from "./barcode-draft";

/** 添加/编辑页的阶段。 */
export type AddItemStage =
  | "entry"
  | "camera"
  | "recognizing"
  | "recognize-error"
  | "form"
  | "success";

/** 扫码页交接的条码商品查询结果。 */
export type BarcodeLookup = "hit" | "miss" | "unavailable";

/** 扫码页通过路由 state 传入的条码商品结果。 */
export interface AddItemRouteState {
  /** 扫码页交接的规范化条码（UPC-A / UPC-E 已补 0）。 */
  barcode?: string;
  /** 命中的商品；未收录、目录不可用或查询失败时为 `null`。 */
  product?: CatalogProduct | null;
  /** 本次条码查询结果；未发生条码交接时省略。 */
  lookup?: BarcodeLookup;
}

/**
 * 从路由参数决定首屏阶段：编辑/相机/表单可深链进入，其余从入口开始。
 *
 * @param params 当前查询参数。
 * @returns 首屏阶段。
 */
export function initialAddItemStage(params: URLSearchParams): AddItemStage {
  if (params.get("edit")) return "form";
  const requested = params.get("stage");
  if (requested === "camera") return "camera";
  // 扫码页只上传照片并把 fileId 带过来：识别在添加页完成，避免二次上传。
  if (params.get("photo")) return "recognizing";
  if (requested === "form" || params.get("barcode")) return "form";
  return "entry";
}

/**
 * 首屏草稿：编辑回填 > 条码目录预填 > 普通新建；照片 fileId 先占位，识别失败也不丢照片。
 *
 * @param params 当前查询参数。
 * @param editItem 编辑目标（缓存命中时）。
 * @param routeState 扫码页交接的 state。
 * @returns 首屏草稿；商品图与 AI 草稿由页面在进入后追加。
 */
export function initialAddItemDraft(
  params: URLSearchParams,
  editItem: ItemDTO | null,
  routeState: AddItemRouteState | null,
): AddItemDraft {
  if (editItem) return draftFromItem(editItem);
  const photoFileId = (params.get("photo") ?? "").trim();
  const barcode = (routeState?.barcode ?? params.get("barcode") ?? "").trim();
  const next = createAddItemDraft({
    barcode,
    location: locationFromSearch(params),
    ...(photoFileId ? { photoFileIds: [photoFileId] } : {}),
  });
  if (routeState?.product) {
    return applyBarcodeDraft(next, { product: routeState.product, ai: null, barcode });
  }
  return next;
}
