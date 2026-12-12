/**
 * 分类与标签目录查询。
 *
 * 约束：服务端返回已排序的扁平列表（分类深度优先、标签按 sortOrder），本模块直接透传，
 * 页面用 `features/taxonomy/model` 做树/选项投影；不把目录再切分成多份缓存。
 */
import type { CategoryListResponse, TagListResponse } from "@guiwei/shared";

import { QK, STALE_TIMES, useReadQuery } from "../../data/index";

/** 分类目录（系统 + 家庭；深度优先）。 */
export function useCategoriesQuery(enabled = true) {
  return useReadQuery<CategoryListResponse>(
    QK.taxonomy.categories,
    (dataSource, options) => dataSource.taxonomy.listCategories(options),
    { staleTime: STALE_TIMES.taxonomy, enabled },
  );
}

/** 标签目录（家庭标签 + 引用计数）。 */
export function useTagsQuery(enabled = true) {
  return useReadQuery<TagListResponse>(
    QK.taxonomy.tags,
    (dataSource, options) => dataSource.taxonomy.listTags(options),
    { staleTime: STALE_TIMES.taxonomy, enabled },
  );
}
