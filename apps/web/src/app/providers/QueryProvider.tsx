/**
 * 查询缓存 Provider。
 *
 * 服务端状态只进入查询缓存（TanStack Query）；查询键与失效矩阵由 `data/query` 提供。
 * 客户端实例由 `AppProviders` 创建（同一应用生命周期一个），401/登出时清空。
 *
 * 另外挂载「前台恢复刷新」兜底：应用回到前台（可见性变化/bfcache pageshow/focus）时
 * 标记核心可变资源根过期，由 TanStack 对已挂载查询重取；这是失效矩阵之外的防御层，
 * 不改变页面渲染与视觉。
 */
import { useEffect, type ReactNode } from "react";
import { QueryClientProvider, type QueryClient } from "@tanstack/react-query";

import { installForegroundRefresh } from "../../data/query/foreground-refresh";

export function QueryProvider({
  client,
  children,
}: {
  client: QueryClient;
  children: ReactNode;
}) {
  useEffect(() => installForegroundRefresh(client), [client]);
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
