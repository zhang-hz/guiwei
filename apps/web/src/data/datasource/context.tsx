/**
 * DataSource 注入上下文。
 *
 * 页面与 feature 只通过 `useDataSource()` 取数据访问接口：
 * - 生产装配注入 `createHttpDataSource()` 实现（P4c 接线）；
 * - 测试与早期联调注入 `createMemoryDataSource()`；
 * - 未提供时显式抛错，避免页面在没有数据来源时静默渲染空壳。
 */
import { createContext, useContext, type ReactNode } from "react";

import type { DataSource } from "./types";

const DataSourceContext = createContext<DataSource | null>(null);

export function DataSourceProvider({
  dataSource,
  children,
}: {
  dataSource: DataSource;
  children: ReactNode;
}) {
  return <DataSourceContext.Provider value={dataSource}>{children}</DataSourceContext.Provider>;
}

/** 读取注入的数据源；必须在 `DataSourceProvider` 内使用。 */
export function useDataSource(): DataSource {
  const dataSource = useContext(DataSourceContext);
  if (!dataSource) {
    throw new Error("useDataSource 必须在 DataSourceProvider 内使用");
  }
  return dataSource;
}
