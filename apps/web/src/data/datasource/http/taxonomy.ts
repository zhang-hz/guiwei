/**
 * 分类/标签目录与借还记录的 HTTP 实现。
 *
 * 职责：`/categories`、`/tags`（系统分类只读；家庭分类/标签 CRUD）与 `/borrows` 列表。
 *
 * 边界：不缓存、不做业务校验——分类/标签归属与物品关联校验在服务端；本层只做路径编码与
 * 幂等键补齐。删除端点返回 204 无响应体，调用方以 `WriteResult<void>` 消费。
 */
import type {
  BorrowRecordsQuery,
  BorrowRecordsResponse,
  CategoryListResponse,
  CategoryResponse,
  CreateCategoryRequest,
  CreateTagRequest,
  PatchCategoryRequest,
  PatchTagRequest,
  TagListResponse,
  TagResponse,
} from "@guiwei/shared";

import type { ReadOptions, WriteOptions } from "../../http/types";
import type { BorrowsApi, TaxonomyApi } from "../types";
import { HttpGroup, segment } from "./base";

/** 分类/标签目录 HTTP 分组。 */
export class TaxonomyApiHttp extends HttpGroup implements TaxonomyApi {
  listCategories(options?: ReadOptions) {
    return this.read<CategoryListResponse>("/categories", undefined, options);
  }

  createCategory(input: CreateCategoryRequest, options?: WriteOptions) {
    return this.writeIdempotent<CategoryResponse>("POST", "/categories", input, options);
  }

  patchCategory(categoryId: string, input: PatchCategoryRequest, options?: WriteOptions) {
    return this.write<CategoryResponse>("PATCH", `/categories/${segment(categoryId)}`, input, options);
  }

  removeCategory(categoryId: string, options?: WriteOptions) {
    return this.write<void>("DELETE", `/categories/${segment(categoryId)}`, undefined, options);
  }

  listTags(options?: ReadOptions) {
    return this.read<TagListResponse>("/tags", undefined, options);
  }

  createTag(input: CreateTagRequest, options?: WriteOptions) {
    return this.writeIdempotent<TagResponse>("POST", "/tags", input, options);
  }

  patchTag(tagId: string, input: PatchTagRequest, options?: WriteOptions) {
    return this.write<TagResponse>("PATCH", `/tags/${segment(tagId)}`, input, options);
  }

  removeTag(tagId: string, options?: WriteOptions) {
    return this.write<void>("DELETE", `/tags/${segment(tagId)}`, undefined, options);
  }
}

/** 借还记录 HTTP 分组（游标分页）。 */
export class BorrowsApiHttp extends HttpGroup implements BorrowsApi {
  list(query?: BorrowRecordsQuery, options?: ReadOptions) {
    return this.read<BorrowRecordsResponse>("/borrows", query, options);
  }
}
