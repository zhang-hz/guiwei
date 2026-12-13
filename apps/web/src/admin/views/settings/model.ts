/**
 * 工作区设置视图的纯逻辑：构建/版本信息、账号与家庭摘要。
 *
 * 边界：
 * - 密度是本机偏好（`localStorage["guiwei-admin"]`，由 `app/density.ts` 与
 *   `app/admin-preferences.ts` 维护），视图不另写一份存储；
 * - 外观是家庭共享设置（BR-104），读写都走 `features/family`，视图只做展示与即时预览；
 * - 版本信息只使用 `import.meta.env` 的非敏感项，不输出令牌、Cookie 或内部地址。
 */
import type { ApiRole } from "@guiwei/shared";

import { formatDateTime } from "../../../features/admin/model";
import { ROLE_LABELS } from "../../../features/family/model";
import type { SessionSnapshot } from "../../../features/session/model";

/** 构建信息（设置页只读展示）。 */
export interface BuildInfo {
  /** 构建模式文案：生产构建 / 开发构建 / 模式名。 */
  mode: string;
  /** 应用版本；未注入时为“未标注”。 */
  version: string;
  /** 服务地址；同源部署展示为“同源服务”。 */
  apiBase: string;
  /** 构建时间（可空；未注入不展示）。 */
  builtAt: string | null;
}

/** 从 Vite 环境变量提取构建信息（参数可注入，便于测试）。 */
export function buildInfo(
  env: Record<string, string | boolean | undefined> = import.meta.env,
): BuildInfo {
  const rawMode = typeof env.MODE === "string" ? env.MODE : "unknown";
  const mode =
    rawMode === "production" ? "生产构建" : rawMode === "development" ? "开发构建" : rawMode;
  const rawVersion = typeof env.VITE_APP_VERSION === "string" ? env.VITE_APP_VERSION.trim() : "";
  const rawBase = typeof env.VITE_API_BASE_URL === "string" ? env.VITE_API_BASE_URL.trim() : "";
  const rawBuiltAt = typeof env.VITE_BUILD_TIME === "string" ? env.VITE_BUILD_TIME.trim() : "";
  return {
    mode,
    version: rawVersion || "未标注",
    apiBase: rawBase || "同源服务",
    builtAt: rawBuiltAt || null,
  };
}

/** 版本行文案：`版本 · 构建模式`。 */
export function buildVersionText(info: BuildInfo): string {
  return `${info.version} · ${info.mode}`;
}

/** 账号/家庭信息行（只读；不展示令牌与内部标识）。 */
export interface AccountInfoLine {
  id: "account" | "role" | "family" | "timezone" | "session" | "expires";
  label: string;
  value: string;
}

/** 会话角色展示名；无家庭时返回“未加入家庭”。 */
export function sessionRoleLabel(role: ApiRole | null): string {
  return role ? ROLE_LABELS[role] : "未加入家庭";
}

/** 账号/角色/家庭信息行；无会话时返回空数组（由权限门兜底）。 */
export function accountInfoLines(session: SessionSnapshot | null): AccountInfoLine[] {
  if (!session) return [];
  const role = session.family?.role ?? null;
  return [
    { id: "account", label: "账号", value: session.user.displayName },
    { id: "role", label: "家庭角色", value: sessionRoleLabel(role) },
    { id: "family", label: "家庭", value: session.family?.name ?? "—" },
    { id: "timezone", label: "个人时区", value: session.user.timezone },
    { id: "session", label: "会话开始", value: formatDateTime(session.session.createdAt) },
    { id: "expires", label: "会话到期", value: formatDateTime(session.session.expiresAt) },
  ];
}

/** 外观设置说明（与客户端家庭页一致：家庭共享，非本机私有）。 */
export const APPEARANCE_SHARED_NOTE =
  "外观（视觉方向 / 玻璃强度 / 减少动态）是家庭共享设置：保存后会同步给所有成员，与客户端家庭页共用同一套设置。";

/** 密度设置说明（仅本机）。 */
export const DENSITY_LOCAL_NOTE =
  "表格密度只影响本机管理台的表格行高，只保存在这台设备的浏览器里，不会同步给其他成员。";

/** 退出登录说明（整页动作；清空本地会话后回到登录引导）。 */
export const LOGOUT_NOTE =
  "退出登录会结束当前会话并清空本机已同步的数据，然后回到登录引导；其他设备上的会话不受影响。";
