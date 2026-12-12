/**
 * 添加物品页的路由入口解析（纯函数）。
 *
 * 职责：把 `?edit` / `?stage` / `?photo` / `?barcode` 与扫码页交接的路由 state 解析成
 * 首屏阶段与首屏草稿，供 `screens/AddItem` 初始化使用。
 *
 * 边界：不渲染、不请求；照片 fileId 只做占位，识别失败也不丢照片。
 */
import type { ItemDTO, RecognizedDraft } from "@guiwei/shared";

import {
  applyRecognizedDraft,
  createAddItemDraft,
  draftFromItem,
  locationFromSearch,
  type AddItemDraft,
} from "./add-model";

/** 添加/编辑页的阶段。 */
export type AddItemStage =
  | "entry"
  | "camera"
  | "recognizing"
  | "recognize-error"
  | "form"
  | "success";

/** 扫码页拍照后通过路由 state 传入的预填、说明与来源标记。 */
export interface AddItemRouteState {
  /** 扫码页已完成识别（成功或用户已选择手动继续）；添加页不再重复调用 AI。 */
  handoff?: boolean;
  prefill?: RecognizedDraft | null;
  notice?: string | null;
}

/**
 * 从路由参数决定首屏阶段：编辑/相机/表单可深链进入，其余从入口开始。
 *
 * @param params 当前查询参数。
 * @param hasRouteHandoff 是否带扫码页交接 state。
 * @returns 首屏阶段。
 */
export function initialAddItemStage(
  params: URLSearchParams,
  hasRouteHandoff: boolean,
): AddItemStage {
  if (params.get("edit")) return "form";
  const requested = params.get("stage");
  if (requested === "camera") return "camera";
  // 扫码页只上传照片并把 fileId 带过来：识别在添加页完成，避免二次上传。
  if (params.get("photo") && !hasRouteHandoff) return "recognizing";
  if (requested === "form" || params.get("barcode")) return "form";
  return "entry";
}

/**
 * 首屏草稿：编辑回填 > 扫码预填 > 普通新建；照片 fileId 先占位，识别失败也不丢照片。
 *
 * @param params 当前查询参数。
 * @param editItem 编辑目标（缓存命中时）。
 * @param routeState 扫码页交接的 state。
 * @returns 首屏草稿。
 */
export function initialAddItemDraft(
  params: URLSearchParams,
  editItem: ItemDTO | null,
  routeState: AddItemRouteState | null,
): AddItemDraft {
  if (editItem) return draftFromItem(editItem);
  const photoFileId = (params.get("photo") ?? "").trim();
  let next = createAddItemDraft({
    barcode: params.get("barcode") ?? "",
    location: locationFromSearch(params),
    ...(photoFileId ? { photoFileIds: [photoFileId] } : {}),
  });
  if (routeState?.prefill) next = applyRecognizedDraft(next, routeState.prefill);
  return next;
}
