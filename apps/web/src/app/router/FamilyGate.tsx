/**
 * 家庭作用域守卫（半注册用户的统一入口）。
 *
 * 职责：已登录但会话没有家庭（注册 finish 成功、建房失败、受邀前或家庭关系被清空）时，
 * 业务路由统一替换到 `/onboarding?next=<当前路径>` 的「创建或加入家庭」分支，
 * 不把用户送进必然返回 403 的业务页或管理台。
 *
 * 边界：不处理未认证（`SessionGate` 负责）与角色矩阵（`RoleGuard` 负责）；
 * 不拦截认证页（`/onboarding`、`/join/:token`）与未知路径（404 由路由表接管），
 * 避免登录/接受邀请入口被自身重定向成环。
 *
 * 依赖方向：`useSession`（会话状态）→ 本组件 → 路由出口；不依赖页面 chunk 或 DataSource。
 *
 * 关键不变量：
 * - 只在 `status === "ready"` 且会话非空、`family === null` 时重定向；
 * - 通过 `next` 保留原目标，建家庭/加入成功后可以回到用户原本要访问的页面；
 * - `/account` 是账号页，按 C-lite 在离开家庭后仍可访问，不要求家庭作用域；
 * - `/admin` 深链不在路由表模式内，单独按前缀视为需要家庭作用域。
 */
import type { ReactNode } from "react";
import { Navigate, useLocation } from "react-router-dom";

import { nextPathFromLocation, sanitizeNextPath } from "../../features/session/model";
import { useSession } from "../providers/SessionProvider";
import { matchPageRoute } from "./route-table";

/** 管理台及其深链：在 `AppRoutes` 中独立挂载，但同样要求家庭作用域。 */
function isAdminPath(pathname: string): boolean {
  return pathname === "/admin" || pathname.startsWith("/admin/");
}

/**
 * 该路径是否要求家庭作用域。
 *
 * 认证页（登录/邀请）不要求；未知路径保留 404；其余已定义页面均要求。
 *
 * @param pathname 当前 URL 路径。
 * @returns 需要重定向到家庭入口时返回 `true`。
 */
export function requiresFamilyContext(pathname: string): boolean {
  if (pathname === "/account") return false;
  if (isAdminPath(pathname)) return true;
  const route = matchPageRoute(pathname);
  if (!route) return false;
  return route.kind !== "auth";
}

export function FamilyGate({ children }: { children: ReactNode }) {
  const { status, session } = useSession();
  const location = useLocation();
  if (
    status === "ready" &&
    session !== null &&
    session.family === null &&
    requiresFamilyContext(location.pathname)
  ) {
    const next = sanitizeNextPath(nextPathFromLocation(location.pathname, location.search));
    return <Navigate to={`/onboarding?next=${encodeURIComponent(next)}`} replace />;
  }
  return <>{children}</>;
}
