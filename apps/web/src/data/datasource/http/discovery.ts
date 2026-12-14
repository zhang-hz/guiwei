/**
 * 发现域 HTTP 实现：商品目录、检索、AI 能力、媒体上传会话、模型。
 *
 * 构造约束：AI 与模型相关的写请求按 §7.17 使用幂等键；AI 降级由服务端在响应中
 * 表达（`mode`/`fallback`），本层不把降级当错误；模型生成只返回任务，进度由 SSE 消费。
 */
import type {
  AiSearchRequest,
  AiSearchResponse,
  AiUsageResponse,
  BarcodePrepareRequest,
  BarcodePrepareResponse,
  CatalogProductListResponse,
  CatalogProductResponse,
  CatalogProductsQuery,
  CompleteUploadRequest,
  CompleteUploadResponse,
  CreateUploadRequest,
  CreateUploadResponse,
  ExportJobResponse,
  FamilyProductPatchRequest,
  FamilyProductRequest,
  ModelSuggestionRequest,
  ModelSuggestionResponse,
  RecognizeRequest,
  RecognizeResponse,
  ResolveResponse,
  SearchQuery,
  SearchResponse,
  SuggestQuery,
  SuggestResponse,
  UploadStatusResponse,
} from "@guiwei/shared";

import type { ReadOptions, WriteOptions } from "../../http/types";
import type { AiApi, CatalogApi, MediaApi, SearchApi } from "../types";
import { HttpGroup, segment } from "./base";

export class CatalogApiHttp extends HttpGroup implements CatalogApi {
  resolve(barcode: string, options?: ReadOptions) {
    return this.read<ResolveResponse>("/catalog/resolve", { barcode }, options);
  }

  prepare(input: BarcodePrepareRequest, options?: WriteOptions) {
    // 只读 POST：不触发第三方外呼，也不需要 If-Match/幂等键。
    return this.write<BarcodePrepareResponse>("POST", "/catalog/barcode/prepare", input, options);
  }

  listProducts(query?: CatalogProductsQuery, options?: ReadOptions) {
    return this.read<CatalogProductListResponse>("/catalog/products", query, options);
  }

  createFamilyProduct(input: FamilyProductRequest, options?: WriteOptions) {
    return this.write<CatalogProductResponse>(
      "POST",
      "/catalog/family-products",
      input,
      options,
    );
  }

  patchFamilyProduct(productId: string, input: FamilyProductPatchRequest, options?: WriteOptions) {
    return this.write<CatalogProductResponse>(
      "PATCH",
      `/catalog/family-products/${segment(productId)}`,
      input,
      options,
    );
  }

  deprecateFamilyProduct(productId: string, options?: WriteOptions) {
    return this.write<void>(
      "DELETE",
      `/catalog/family-products/${segment(productId)}`,
      undefined,
      options,
    );
  }

  deleteThirdPartyProduct(
    productId: string,
    options: WriteOptions & { ifMatch: number | string },
  ) {
    return this.write<void>(
      "DELETE",
      `/catalog/third-party-products/${segment(productId)}`,
      undefined,
      options,
    );
  }

  exportProducts(options?: ReadOptions) {
    return this.read<ExportJobResponse>("/catalog/export", undefined, options);
  }
}

export class SearchApiHttp extends HttpGroup implements SearchApi {
  search(query: SearchQuery, options?: ReadOptions) {
    return this.read<SearchResponse>("/search", query, options);
  }

  suggest(query: SuggestQuery, options?: ReadOptions) {
    return this.read<SuggestResponse>("/search/suggest", query, options);
  }
}

export class AiApiHttp extends HttpGroup implements AiApi {
  search(input: AiSearchRequest, options?: WriteOptions) {
    return this.write<AiSearchResponse>("POST", "/ai/search", input, options);
  }

  recognize(input: RecognizeRequest, options?: WriteOptions) {
    return this.write<RecognizeResponse>("POST", "/ai/recognize", input, options);
  }

  suggestModel(input: ModelSuggestionRequest, options?: WriteOptions) {
    return this.write<ModelSuggestionResponse>("POST", "/ai/model-suggestion", input, options);
  }

  usage(options?: ReadOptions) {
    return this.read<AiUsageResponse>("/ai/usage", undefined, options);
  }
}

/**
 * 媒体上传完成请求的客户端总超时。
 *
 * 完成请求由服务端计算整体哈希、校验格式并落库；其事务预算为 10 秒，且大文件哈希与
 * 内容寻址归档需要额外时间。客户端留足余量，避免普通请求 10 秒超时先于服务端完成。
 */
const MEDIA_COMPLETE_TIMEOUT_MS = 10 * 60_000;

export class MediaApiHttp extends HttpGroup implements MediaApi {
  createUpload(input: CreateUploadRequest, options?: WriteOptions) {
    // data-and-api §7.17：上传会话创建为幂等必填端点，缺 Idempotency-Key 会被 422。
    return this.writeIdempotent<CreateUploadResponse>("POST", "/media/uploads", input, options);
  }

  getUploadStatus(uploadId: string, options?: ReadOptions) {
    return this.read<UploadStatusResponse>(
      `/media/uploads/${segment(uploadId)}`,
      undefined,
      options,
    );
  }

  completeUpload(uploadId: string, input: CompleteUploadRequest, options?: WriteOptions) {
    return this.writeIdempotent<CompleteUploadResponse>(
      "POST",
      `/media/uploads/${segment(uploadId)}/complete`,
      input,
      { ...options, timeoutMs: options?.timeoutMs ?? MEDIA_COMPLETE_TIMEOUT_MS },
    );
  }

  abortUpload(uploadId: string, options?: WriteOptions) {
    return this.write<void>(
      "POST",
      `/media/uploads/${segment(uploadId)}/abort`,
      undefined,
      options,
    );
  }
}
