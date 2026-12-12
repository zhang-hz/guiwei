/**
 * 分类/标签相关组件测试的 Provider 包装（测试专用）。
 *
 * 说明：`TaxonomyFields` 内的管理面板即使未打开也会调用会话/在线状态/数据源 hook，
 * 因此组件测试必须提供 `SessionProvider` + `DataSourceProvider` + 查询客户端；
 * 本模块只做装配，不伪造目录数据（目录数据由用例通过查询缓存或内存数据源注入）。
 */
import type { ReactNode } from "react";
import { QueryClientProvider } from "@tanstack/react-query";

import { SessionProvider } from "../../app/providers/SessionProvider";
import { DataSourceProvider } from "../../data/datasource/context";
import { createMemoryDataSource } from "../../data/datasource/memory-datasource";
import { createAppQueryClient } from "../../data/query/query-client";

/** 包装分类/标签组件测试所需的全部 Provider。 */
export function TaxonomyTestProviders({ children }: { children: ReactNode }) {
  const client = createAppQueryClient({ persistence: false });
  const dataSource = createMemoryDataSource({});
  return (
    <QueryClientProvider client={client}>
      <DataSourceProvider dataSource={dataSource}>
        <SessionProvider>{children}</SessionProvider>
      </DataSourceProvider>
    </QueryClientProvider>
  );
}
