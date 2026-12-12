/**
 * 会话快照的本地缓存（仅 sessionStorage）。
 *
 * 目的：冷启动时若浏览器已离线，`GET /auth/session` 无法完成，页面仍应能以
 * 「离线 · 只读」展示上次成功会话对应的缓存内容，而不是把用户推回登录页。
 *
 * 约束：
 * - 只存 `SessionResponse`（用户/家庭/角色/功能开关），不存任何凭据、令牌或密码；
 * - 使用 sessionStorage：与浏览器标签页同生命周期，关闭即失效，不做跨会话持久化；
 * - 读取必须经过共享 schema 校验，缓存被篡改/版本不兼容时按无缓存处理；
 * - 存储被禁用（隐私模式）时静默降级，只影响离线冷启动，不影响在线流程。
 */
import { SessionResponse } from "@guiwei/shared";

/** 会话快照缓存键；带版本后缀，结构变更时自然失效。 */
const SESSION_STORE_KEY = "guiwei.session-snapshot.v1";

/** 写入最近一次成功会话；序列化失败按无缓存处理。 */
export function storeSessionSnapshot(snapshot: SessionResponse): void {
  try {
    window.sessionStorage.setItem(SESSION_STORE_KEY, JSON.stringify(snapshot));
  } catch {
    // 存储不可用或配额不足：离线冷启动退化为「无缓存」提示，不影响在线使用。
  }
}

/** 读取缓存会话；缺失、非法或结构不兼容时返回 null。 */
export function readSessionSnapshot(): SessionResponse | null {
  try {
    const raw = window.sessionStorage.getItem(SESSION_STORE_KEY);
    if (!raw) return null;
    const parsed = SessionResponse.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** 登出/401 后清除缓存，避免下一位用户看到上一位用户的家庭信息。 */
export function clearSessionSnapshot(): void {
  try {
    window.sessionStorage.removeItem(SESSION_STORE_KEY);
  } catch {
    // 存储不可用时无需清理。
  }
}
