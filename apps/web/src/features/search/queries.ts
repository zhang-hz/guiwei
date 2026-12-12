/**
 * 找物检索查询：命中列表（游标分页）与建议词。
 *
 * 约束：空查询不发起请求；查询词进 `QK.search.text`，翻页继续使用同一查询键；
 * 页面只经本模块读取，不直接调用 DataSource。
 */
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import type { SearchQuery, SearchResponse } from "@guiwei/shared";

import { QK, STALE_TIMES } from "../../data/index";
import { useDataSource } from "../../data/datasource/context";

/** 检索命中（游标分页）；`q` 为空时禁用查询。 */
export function useSearchQuery(q: string) {
  const dataSource = useDataSource();
  const keyword = q.trim();
  return useInfiniteQuery({
    queryKey: [...QK.search.text(keyword), "infinite"],
    enabled: keyword.length > 0,
    initialPageParam: null as string | null,
    staleTime: STALE_TIMES.search,
    queryFn: async ({ pageParam, signal }) => {
      const query: SearchQuery = {
        q: keyword,
        limit: 20,
        ...(pageParam ? { cursor: pageParam } : {}),
      };
      const result = await dataSource.search.search(query, { signal });
      return result.data as SearchResponse;
    },
    getNextPageParam: (lastPage) => (lastPage.hasMore ? lastPage.nextCursor : undefined),
  });
}

/** 建议词：空输入返回最近搜索/常用词，有输入按前缀建议。 */
export function useSuggestQuery(prefix: string) {
  const dataSource = useDataSource();
  const keyword = prefix.trim();
  return useQuery({
    queryKey: QK.search.suggest(keyword),
    staleTime: STALE_TIMES.search,
    queryFn: async ({ signal }) => {
      const result = await dataSource.search.suggest(
        { limit: 5, ...(keyword ? { q: keyword } : {}) },
        { signal },
      );
      return result.data;
    },
  });
}
