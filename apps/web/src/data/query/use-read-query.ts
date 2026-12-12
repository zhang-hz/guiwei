/**
 * DataSource 读查询适配。
 *
 * 作用：把 DataSource 的条件读（`ReadResult<T>`）包装成 TanStack Query 的 `queryFn`，
 * 页面只需提供查询键与读方法，不重复处理 `signal`、304 与缓存层装配。
 *
 * 边界：本 hook 只做读路径；写命令与失效矩阵由 feature 的 mutations 显式编排。
 * 离线快照（P4f）接入时，在 queryFn 内部改用 `readWithSnapshot` 即可，调用方不变。
 */
import { useQuery, type UseQueryOptions, type UseQueryResult } from "@tanstack/react-query";

import { useDataSource } from "../datasource/context";
import type { DataSource } from "../datasource/types";
import type { ReadOptions, ReadResult } from "../http/types";
import type { QueryKey } from "./query-keys";

/** 读方法签名：接收数据源与读选项，返回 `ReadResult`。 */
export type DataSourceRead<T> = (
  dataSource: DataSource,
  options: ReadOptions,
) => Promise<ReadResult<T>>;

/** `useReadQuery` 的附加选项；查询键已由调用方按 QK 工厂构造。 */
export interface ReadQueryOptions {
  staleTime?: number;
  enabled?: boolean;
  /** 轮询间隔（毫秒）；任务/导出等实时性要求高的读使用。 */
  refetchInterval?: number | false;
}

/**
 * 执行一次数据源读查询。
 *
 * @param queryKey `QK` 工厂构造的查询键。
 * @param read 数据源读方法（通常为 `(ds, options) => ds.items.get(id, options)`）。
 * @param options 新鲜度与启用开关。
 */
export function useReadQuery<T>(
  queryKey: QueryKey,
  read: DataSourceRead<T>,
  options: ReadQueryOptions = {},
): UseQueryResult<T> {
  const dataSource = useDataSource();
  const queryOptions: UseQueryOptions<T> = {
    queryKey: queryKey as readonly unknown[],
    queryFn: async ({ signal }) => {
      const result = await read(dataSource, { signal });
      // 首读不带缓存 ETag，不应出现 304；若未来接入离线快照，304 在快照层合并为缓存数据。
      if (result.notModified) {
        throw new Error("条件读返回 304，但当前查询未接入离线快照");
      }
      return result.data;
    },
    staleTime: options.staleTime,
    enabled: options.enabled,
    refetchInterval: options.refetchInterval,
  };
  return useQuery(queryOptions);
}
