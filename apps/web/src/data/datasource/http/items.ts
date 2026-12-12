/**
 * 物品、库存与批次的 HTTP 实现。
 *
 * 端点与 DTO 来自共享契约（data-and-api §7.6/§7.7）。约束：
 * - 数量型修改必须走库存命令（take/restock/adjust），`PATCH /items/:id` 不直接改 quantity；
 * - 库存与批次写按 §7.17 组合幂等键与 If-Match，前端不自动重试；
 * - 物品移动、拆分、照片挂接的响应携带最新版本，写后由查询层失效对应场景与列表。
 */
import type {
  AddPhotosRequest,
  BorrowRequest,
  BorrowResponse,
  CreateItemRequest,
  CreateLotRequest,
  FavoriteRequest,
  FavoriteResponse,
  FefoSuggestionResponse,
  FefoQuery,
  HistoryQuery,
  HistoryResponse,
  InventoryLogsQuery,
  InventoryLogsResponse,
  InventoryResponse,
  ItemDeleteResponse,
  ItemListResponse,
  ItemMoveResponse,
  ItemResponse,
  ItemsQuery,
  LotListResponse,
  MoveItemRequest,
  PatchInventoryRequest,
  PatchItemModelRequest,
  PatchItemRequest,
  PatchLotRequest,
  PhotosResponse,
  ReturnRequest,
  SplitItemRequest,
  SplitItemResponse,
  StockAdjustRequest,
  StockMutationResponse,
  StockRestockRequest,
  StockTakeRequest,
  UpdatePhotoRequest,
} from "@guiwei/shared";

import type { ReadOptions, WriteOptions } from "../../http/types";
import type { InventoryApi, ItemsApi, LotsApi } from "../types";
import { HttpGroup, segment, toQuery } from "./base";

export class ItemsApiHttp extends HttpGroup implements ItemsApi {
  list(query?: ItemsQuery, options?: ReadOptions) {
    return this.read<ItemListResponse>("/items", query, options);
  }

  create(input: CreateItemRequest, options?: WriteOptions) {
    return this.writeIdempotent<ItemResponse>("POST", "/items", input, options);
  }

  get(itemId: string, options?: ReadOptions) {
    return this.read<ItemResponse>(`/items/${segment(itemId)}`, undefined, options);
  }

  patch(itemId: string, input: PatchItemRequest, options?: WriteOptions) {
    return this.write<ItemResponse>("PATCH", `/items/${segment(itemId)}`, input, options);
  }

  remove(itemId: string, options?: WriteOptions) {
    return this.write<ItemDeleteResponse>("DELETE", `/items/${segment(itemId)}`, undefined, options);
  }

  favorite(itemId: string, input: FavoriteRequest, options?: WriteOptions) {
    return this.write<FavoriteResponse>(
      "PATCH",
      `/items/${segment(itemId)}/favorite`,
      input,
      options,
    );
  }

  history(itemId: string, query?: HistoryQuery, options?: ReadOptions) {
    return this.read<HistoryResponse>(`/items/${segment(itemId)}/history`, query, options);
  }

  move(itemId: string, input: MoveItemRequest, options?: WriteOptions) {
    return this.writeIdempotent<ItemMoveResponse>(
      "POST",
      `/items/${segment(itemId)}/move`,
      input,
      options,
    );
  }

  addPhotos(itemId: string, input: AddPhotosRequest, options?: WriteOptions) {
    return this.writeIdempotent<PhotosResponse>(
      "POST",
      `/items/${segment(itemId)}/photos`,
      input,
      options,
    );
  }

  updatePhoto(itemId: string, photoId: string, input: UpdatePhotoRequest, options?: WriteOptions) {
    return this.write<PhotosResponse>(
      "PATCH",
      `/items/${segment(itemId)}/photos/${segment(photoId)}`,
      input,
      options,
    );
  }

  deletePhoto(itemId: string, photoId: string, options?: WriteOptions) {
    return this.write<PhotosResponse>(
      "DELETE",
      `/items/${segment(itemId)}/photos/${segment(photoId)}`,
      undefined,
      options,
    );
  }

  split(itemId: string, input: SplitItemRequest, options?: WriteOptions) {
    return this.writeIdempotent<SplitItemResponse>(
      "POST",
      `/items/${segment(itemId)}/split`,
      input,
      options,
    );
  }

  restore(itemId: string, options?: WriteOptions) {
    return this.writeIdempotent<ItemResponse>(
      "POST",
      `/items/${segment(itemId)}/restore`,
      undefined,
      options,
    );
  }

  purge(itemId: string, options?: WriteOptions) {
    return this.write<void>(
      "DELETE",
      `/items/${segment(itemId)}/purge`,
      undefined,
      options,
    );
  }

  patchModel(itemId: string, input: PatchItemModelRequest, options?: WriteOptions) {
    return this.write<ItemResponse>(
      "PATCH",
      `/items/${segment(itemId)}/model`,
      input,
      options,
    );
  }

  borrow(itemId: string, input: BorrowRequest, options?: WriteOptions) {
    return this.write<BorrowResponse>("POST", `/items/${segment(itemId)}/borrow`, input, options);
  }

  return(itemId: string, input: ReturnRequest, options?: WriteOptions) {
    return this.write<BorrowResponse>("POST", `/items/${segment(itemId)}/return`, input, options);
  }
}

export class InventoryApiHttp extends HttpGroup implements InventoryApi {
  get(itemId: string, options?: ReadOptions) {
    return this.read<InventoryResponse>(
      `/items/${segment(itemId)}/inventory`,
      undefined,
      options,
    );
  }

  patch(itemId: string, input: PatchInventoryRequest, options?: WriteOptions) {
    return this.write<InventoryResponse>(
      "PATCH",
      `/items/${segment(itemId)}/inventory`,
      input,
      options,
    );
  }

  take(itemId: string, input: StockTakeRequest, options?: WriteOptions) {
    return this.writeIdempotent<StockMutationResponse>(
      "POST",
      `/items/${segment(itemId)}/inventory/take`,
      input,
      options,
    );
  }

  restock(itemId: string, input: StockRestockRequest, options?: WriteOptions) {
    return this.writeIdempotent<StockMutationResponse>(
      "POST",
      `/items/${segment(itemId)}/inventory/restock`,
      input,
      options,
    );
  }

  adjust(itemId: string, input: StockAdjustRequest, options?: WriteOptions) {
    return this.writeIdempotent<StockMutationResponse>(
      "POST",
      `/items/${segment(itemId)}/inventory/adjust`,
      input,
      options,
    );
  }

  listLogs(itemId: string, query?: InventoryLogsQuery, options?: ReadOptions) {
    return this.read<InventoryLogsResponse>(
      `/items/${segment(itemId)}/inventory/logs`,
      query,
      options,
    );
  }
}

export class LotsApiHttp extends HttpGroup implements LotsApi {
  list(itemId: string, options?: ReadOptions) {
    return this.read<LotListResponse>(`/items/${segment(itemId)}/lots`, undefined, options);
  }

  create(itemId: string, input: CreateLotRequest, options?: WriteOptions) {
    return this.writeIdempotent<LotListResponse>(
      "POST",
      `/items/${segment(itemId)}/lots`,
      input,
      options,
    );
  }

  patch(itemId: string, lotId: string, input: PatchLotRequest, options?: WriteOptions) {
    return this.writeIdempotent<LotListResponse>(
      "PATCH",
      `/items/${segment(itemId)}/lots/${segment(lotId)}`,
      input,
      options,
    );
  }

  remove(itemId: string, lotId: string, options?: WriteOptions) {
    return this.writeIdempotent<LotListResponse>(
      "DELETE",
      `/items/${segment(itemId)}/lots/${segment(lotId)}`,
      undefined,
      options,
    );
  }

  fefoSuggestion(itemId: string, query?: FefoQuery, options?: ReadOptions) {
    return this.read<FefoSuggestionResponse>(
      `/items/${segment(itemId)}/lots/fefo-suggestion`,
      toQuery(query),
      options,
    );
  }
}
