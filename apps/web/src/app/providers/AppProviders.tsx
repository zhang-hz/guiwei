/**
 * 应用级 Provider 组合。
 *
 * 顺序即依赖方向：外观偏好 → 动效配置 → 平台档 → 查询缓存 → 数据源 → 会话 → 提示服务；
 * 下层不得反向依赖上层。路由与壳层只消费这些上下文，不直接读存储或发请求。
 *
 * 装配语义：
 * - 查询客户端与 HTTP DataSource 在应用生命周期内各创建一个实例；
 * - HTTP 401 统一清空查询缓存并广播会话失效，由会话 Provider 触发登录跳转；
 * - 会话来源由 `session-source` 适配 `GET /auth/session`（开发环境含离线预览分支）。
 */
import { lazy, Suspense, useState, type ReactNode } from "react";
import { MotionConfig } from "motion/react";

import { createHttpDataSource } from "../../data/datasource/http/http-datasource";
import { DataSourceProvider } from "../../data/datasource/context";
import { createAppQueryClient } from "../../data/query/query-client";
import { publishSessionEvent } from "../../features/session/session-events";
import { PlatformProvider } from "../../platform/PlatformContext";
import type { DeviceKind } from "../../platform/device";
import { useAppearancePreferences, useAppliedAppearance } from "./appearance-bridge";
import { QueryProvider } from "./QueryProvider";
import { SessionProvider } from "./SessionProvider";
import { createSessionSource } from "./session-source";
import { ToastProvider } from "./ToastProvider";

/**
 * 开发预览数据源：后端未联调时用内存夹具替换 DataSource，保持页面数据流与生产一致。
 * 仅 `import.meta.env.DEV` 动态引入；生产构建不生成该 chunk。
 */
const DevPreviewDataSource = import.meta.env.DEV
  ? lazy(() =>
      import("../../data/datasource/dev-preview").then((module) => ({
        default: module.DevPreviewDataSourceProvider,
      })),
    )
  : null;

/** 401 统一处理：清空查询缓存并广播会话失效。 */
function handleUnauthorized(): void {
  publishSessionEvent({ type: "unauthorized", source: "http" });
}

export function AppProviders({
  device,
  children,
}: {
  device: DeviceKind;
  children: ReactNode;
}) {
  const appearance = useAppearancePreferences();
  useAppliedAppearance(appearance);

  const [queryClient] = useState(() =>
    createAppQueryClient({ onUnauthorized: handleUnauthorized }),
  );
  const [dataSource] = useState(() =>
    createHttpDataSource({
      // 联调开关：默认同源 `/api/v1`；设置 VITE_API_BASE_URL 时指向独立 API 来源（例如本地开发 API）。
      baseUrl: import.meta.env.VITE_API_BASE_URL || undefined,
      onUnauthorized: () => {
        queryClient.clear();
        handleUnauthorized();
      },
    }),
  );
  const [sessionSource] = useState(() => createSessionSource(dataSource));
  const previewDataSource = import.meta.env.DEV && import.meta.env.VITE_USE_REMOTE_API !== "1";

  const content = (
    <SessionProvider source={sessionSource}>
      <ToastProvider>{children}</ToastProvider>
    </SessionProvider>
  );

  return (
    <MotionConfig reducedMotion={appearance.reduceMotion ? "always" : "user"}>
      <PlatformProvider kind={device}>
        <QueryProvider client={queryClient}>
          {previewDataSource && DevPreviewDataSource ? (
            <Suspense fallback={null}>
              <DevPreviewDataSource>{content}</DevPreviewDataSource>
            </Suspense>
          ) : (
            <DataSourceProvider dataSource={dataSource}>{content}</DataSourceProvider>
          )}
        </QueryProvider>
      </PlatformProvider>
    </MotionConfig>
  );
}
