/**
 * 会话领域纯逻辑。
 *
 * 职责：会话快照到视图模型的映射、登录后回跳路径的安全校验、401 判定。
 * 约束：不依赖 React、网络或路由；会话 DTO 的唯一来源是共享契约 `SessionResponse`。
 */
import type { ApiRole, SessionResponse } from "@guiwei/shared";
import { roleSatisfiesPermission } from "@guiwei/shared/permissions";

import type { PermissionTag } from "@guiwei/shared/permissions";

import { isAppError } from "../../data/http/app-error";

/** 会话三态；与交互规格的「会话状态」同义。 */
export type SessionStatus = "checking" | "unauthenticated" | "ready";

/** 会话快照：直接复用共享契约，不保留第二套 DTO。 */
export type SessionSnapshot = SessionResponse;

/**
 * 校验登录后的回跳路径。
 *
 * 只接受站内绝对路径：必须以单个 `/` 开头，拒绝协议、协议相对 URL（`//host`）与控制字符，
 * 避免开放重定向（`?next=` 来自 URL，属于不可信输入）。
 */
export function sanitizeNextPath(raw: string | null | undefined, fallback = "/"): string {
  if (!raw) return fallback;
  if (!raw.startsWith("/") || raw.startsWith("//")) return fallback;
  if (raw.includes("\\") || raw.includes("\n") || raw.includes("\r")) return fallback;
  return raw;
}

/** 从当前 URL 构造登录后的回跳路径（含查询串）。 */
export function nextPathFromLocation(pathname: string, search: string): string {
  return sanitizeNextPath(`${pathname}${search}`);
}

/** 当前成员角色；无家庭或未认证时返回 null。 */
export function sessionRole(session: SessionSnapshot | null): ApiRole | null {
  return session?.family?.role ?? null;
}

/** 会话是否已就绪且带有家庭作用域（可进入业务页面）。 */
export function hasFamilyContext(session: SessionSnapshot | null): boolean {
  return Boolean(session?.family);
}

/**
 * 权限判定：与共享矩阵一致。
 *
 * 边界：
 * - `public`/`member` 对所有已登录成员放行；
 * - 会话未知（null）时不拒绝，由会话门负责未认证跳转；
 * - 会话已就绪但角色未知（半注册、无家庭）时拒绝非 `member` 权限，
 *   壳层不再把「未接线/无家庭」当成放行理由（服务端仍是权威）。
 */
export function can(
  session: SessionSnapshot | null,
  permission: PermissionTag | undefined,
): boolean {
  if (!permission || permission === "public" || permission === "member") return true;
  const role = sessionRole(session);
  if (role === null) return session === null;
  return roleSatisfiesPermission(role, permission);
}

/** 是否 401 类错误（会话失效）：由 HTTP 层统一转成 AppError 后判断。 */
export function isUnauthorizedError(error: unknown): boolean {
  return isAppError(error) && error.status === 401;
}

/** 家庭时区展示；缺失时回退到浏览器时区，仅用于展示。 */
export function familyTimezone(session: SessionSnapshot | null): string {
  return session?.user.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/** 成员显示名：家庭内优先使用家庭称呼，其次展示名。 */
export function memberDisplayName(member: { displayName: string; nickname: string | null }): string {
  return member.nickname?.trim() || member.displayName;
}
