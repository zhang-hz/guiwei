/**
 * 路由元素装配。
 *
 * 职责：把路由表映射为 React Router 的 `<Route>`，统一套上错误边界与角色守卫。
 * 页面组件全部由 `route-pages` 静态导入：首屏一次性加载全部页面 JS/CSS 与 3D/渲染代码，
 * 后续路由切换不再请求任何代码资源。
 *
 * 边界：
 * - 登录/加入页不做角色守卫；
 * - 写页面与 owner/admin 页面在角色不足时渲染 permission-denied，不渲染半可用表单；
 * - 未迁移页面渲染占位骨架，不空白、不假数据；
 * - 管理台 `admin` 是壳外工作区，由 `AppRoutes` 单独装配，不进入设备壳路由表；
 * - 本文件只登记元素，不写页面加载态；页面不挂起，转场层无需为路由 chunk 等待。
 */
import type { ReactNode } from "react";
import { Route } from "react-router-dom";

import { NotFoundPage } from "./NotFoundPage";
import { RoleGuard } from "./RoleGuard";
import type { EagerPageRouteId } from "./route-page-ids";
import { PAGE_ELEMENTS } from "./route-pages";
import { PAGE_ROUTES, type PageRouteId, type PageRouteMeta } from "./route-table";
import { RouteErrorBoundary } from "../errors/RouteErrorBoundary";

/** 路由表按 id 索引，供元素映射与占位页取元数据（避免重复字面量）。 */
export const PAGE_ROUTES_BY_ID: Readonly<Record<PageRouteId, PageRouteMeta>> = Object.fromEntries(
  PAGE_ROUTES.map((route) => [route.id, route]),
) as Readonly<Record<PageRouteId, PageRouteMeta>>;

/**
 * 客户端页面路由（全部渲染在设备壳内）；管理台工作区由 AppRoutes 在设备壳之外挂载。
 *
 * 路由表过滤掉 `workspace` 后，剩余 id 都已在 `EAGER_PAGE_ROUTE_IDS` 中登记；
 * 元素表类型保证不会出现「有路由、无页面」的静默空白。
 */
export function deviceRoutes(): ReactNode {
  return [
    ...PAGE_ROUTES.filter((meta) => meta.kind !== "workspace").map((meta) => (
      <Route
        key={meta.id}
        path={meta.pattern}
        element={
          <RouteErrorBoundary routeTitle={meta.title}>
            <RoleGuard meta={meta}>{PAGE_ELEMENTS[meta.id as EagerPageRouteId]}</RoleGuard>
          </RouteErrorBoundary>
        }
      />
    )),
    <Route key="not-found" path="*" element={<NotFoundPage />} />,
  ];
}
