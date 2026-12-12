/**
 * 账号安全纯逻辑：修改密码/恢复码轮换表单校验、Passkey 展示映射与错误文案。
 *
 * 权威依据：`05-system-flows.md` §3.4（密码兜底）、§3.7（会话与设备）、§4.2（退出家庭）、
 * `data-and-api.md` §7.1/§7.2 与 `ui-contract-matrix.md` §2。
 *
 * 约束：
 * - 校验阈值只在这里实现（密码 12–128、恢复码 ≥8），页面与组件不复制数字；
 * - 错误按稳定错误码/状态映射为可读中文，不解析服务端 `detail`；
 * - 不依赖 React/网络，便于单元测试。
 */
import type { ChangePasswordRequest, RotateRecoveryCodesRequest } from "@guiwei/shared";

import { isAppError } from "../../data/http/app-error";
import {
  normalizeRecoveryCode,
  PASSWORD_MAX,
  PASSWORD_MIN_SET,
  rateLimitMessage,
  type FieldError,
  type ValidationResult,
} from "../auth/model";
import { formatDateTime } from "./model";

/** 修改密码的两种身份验证方式（与契约二选一）；确认密码只用于本地校验。 */
export type IdentityMethod = "current" | "recovery";

export interface ChangePasswordDraft {
  method: IdentityMethod;
  currentPassword: string;
  recoveryCode: string;
  newPassword: string;
  confirmPassword: string;
}

function error(path: string, message: string): FieldError {
  return { path, message };
}

/** 新密码约束（设置/修改均为 12–128 位，不要求复杂度）。 */
function validateNewPassword(password: string): FieldError | null {
  if (password.length < PASSWORD_MIN_SET) {
    return error("newPassword", `新密码至少 ${PASSWORD_MIN_SET} 位`);
  }
  if (password.length > PASSWORD_MAX) {
    return error("newPassword", "新密码太长");
  }
  return null;
}

/** 恢复码输入约束（后端 trim + 归一化，这里同样去空格并转大写）。 */
function validateRecoveryCodeInput(value: string): FieldError | null {
  const normalized = normalizeRecoveryCode(value);
  if (normalized.length < 8) return error("recoveryCode", "恢复码至少 8 位");
  return null;
}

/**
 * 修改密码表单校验。
 *
 * 确认密码是纯前端字段：服务端契约没有 `confirmPassword`，提交时只发送二选一验证字段。
 */
export function validateChangePasswordDraft(draft: ChangePasswordDraft): ValidationResult {
  const errors: FieldError[] = [];
  if (draft.method === "current") {
    if (draft.currentPassword.length === 0) {
      errors.push(error("currentPassword", "请输入当前密码"));
    }
  } else {
    const codeError = validateRecoveryCodeInput(draft.recoveryCode);
    if (codeError) errors.push(codeError);
  }
  const passwordError = validateNewPassword(draft.newPassword);
  if (passwordError) errors.push(passwordError);
  if (draft.confirmPassword !== draft.newPassword) {
    errors.push(error("confirmPassword", "两次输入的新密码不一致"));
  }
  return errors.length > 0 ? { ok: false, errors } : { ok: true };
}

/** 修改密码草稿 → 契约请求体（恢复码归一化后提交）。 */
export function toChangePasswordRequest(draft: ChangePasswordDraft): ChangePasswordRequest {
  const newPassword = draft.newPassword;
  return draft.method === "current"
    ? { currentPassword: draft.currentPassword, newPassword }
    : { recoveryCode: normalizeRecoveryCode(draft.recoveryCode), newPassword };
}

export interface RotateRecoveryCodesDraft {
  method: IdentityMethod;
  password: string;
  recoveryCode: string;
}

/** 恢复码轮换的身份验证校验（二选一，不再要求新密码）。 */
export function validateRotateRecoveryCodesDraft(
  draft: RotateRecoveryCodesDraft,
): ValidationResult {
  const errors: FieldError[] = [];
  if (draft.method === "current") {
    if (draft.password.length === 0) errors.push(error("password", "请输入当前密码"));
  } else {
    const codeError = validateRecoveryCodeInput(draft.recoveryCode);
    if (codeError) errors.push(codeError);
  }
  return errors.length > 0 ? { ok: false, errors } : { ok: true };
}

/** 恢复码轮换草稿 → 契约请求体。 */
export function toRotateRecoveryCodesRequest(
  draft: RotateRecoveryCodesDraft,
): RotateRecoveryCodesRequest {
  return draft.method === "current"
    ? { password: draft.password }
    : { recoveryCode: normalizeRecoveryCode(draft.recoveryCode) };
}

/** Passkey 传输方式 → 中文平台描述。 */
export function passkeyTransportLabel(transports: readonly string[]): string {
  if (transports.includes("internal")) return "本机面容 / 指纹";
  if (transports.includes("hybrid")) return "手机 / 跨设备";
  if (transports.includes("usb")) return "USB 安全密钥";
  if (transports.includes("nfc")) return "NFC 安全密钥";
  if (transports.includes("ble")) return "蓝牙安全密钥";
  return "Passkey";
}

/**
 * 未命名 Passkey 的标题回退：认证器类型描述（不用「未命名设备」做标题）。
 *
 * 与后端 `passkeyDisplayName` 的回退顺序一致：用户标签 → 认证器默认名 → 类型描述；
 * 账号页与其它安全界面共用同一文案，避免同一凭据在不同页面叫法不同。
 *
 * @param transports WebAuthn transports。
 * @returns 不含失败文案的标题。
 */
export function passkeyTitleFallback(transports: readonly string[]): string {
  if (transports.includes("usb")) return "USB 安全密钥";
  if (transports.includes("nfc")) return "NFC 安全密钥";
  if (transports.includes("ble")) return "蓝牙安全密钥";
  if (transports.includes("internal")) return "本机 Passkey（面容或指纹）";
  if (transports.includes("hybrid")) return "手机跨设备 Passkey";
  return "这台设备的 Passkey";
}

/**
 * Passkey 展示名回退链：用户标签 → 服务端设备名（排除历史「未命名设备」）→ 类型描述。
 *
 * @param passkey 含 label/deviceName/transports 的凭据摘要。
 * @returns 可直接展示的名称，永不为空。
 */
export function passkeyDisplayName(passkey: {
  label?: string | null;
  deviceName?: string | null;
  transports: readonly string[];
}): string {
  const label = passkey.label?.trim();
  if (label) return label;
  const name = passkey.deviceName?.trim();
  if (name && name !== "未命名设备") return name;
  return passkeyTitleFallback(passkey.transports);
}

/**
 * 同步语义说明（WebAuthn `backupEligible`）：面向用户的跨设备判断。
 *
 * @param backupEligible 是否支持/已启用云备份。
 * @returns 「可跨设备使用」或「仅本设备」。
 */
export function passkeyBackupLabel(backupEligible: boolean): string {
  return backupEligible ? "可跨设备使用" : "仅本设备";
}

/** Passkey 最近使用时间文案。 */
export function passkeyLastUsedLabel(lastUsedAt: string | null): string {
  return lastUsedAt ? `最近使用 ${formatDateTime(lastUsedAt)}` : "尚未使用";
}

/** 服务端 422「最后一个认证因子需恢复码」判定；不解析 detail，按状态 + 错误码。 */
export function isMissingAuthFactorError(error: unknown): boolean {
  return isAppError(error) && error.status === 422 && error.code === "VALIDATION_FAILED";
}

/** 通用安全错误兜底：429/网络/5xx 与未知错误。 */
function fallbackSecurityMessage(error: unknown, fallback: string): string {
  if (!isAppError(error)) return fallback;
  if (error.status === 429) return rateLimitMessage(error.retryAfter);
  if (error.isNetworkError) return "网络连接失败，请检查后重试";
  if (error.status >= 500) return "服务暂时不可用，请稍后重试";
  if (error.status === 403) return "没有权限完成这个操作";
  return error.title || fallback;
}

/** 修改密码失败文案：401 明确是「当前密码/恢复码错误」，422 优先字段消息。 */
export function passwordChangeError(error: unknown): string {
  if (isAppError(error)) {
    if (error.status === 401) return "当前密码或恢复码不正确";
    if (error.status === 422) {
      return error.fieldErrors?.[0]?.message ?? "新密码不符合要求";
    }
  }
  return fallbackSecurityMessage(error, "密码没有更新，请重试");
}

/** 恢复码轮换失败文案。 */
export function recoveryRotateError(error: unknown): string {
  if (isAppError(error) && error.status === 401) return "当前密码或恢复码不正确";
  if (isAppError(error) && error.status === 422) {
    return error.fieldErrors?.[0]?.message ?? "提交的内容需要修改";
  }
  return fallbackSecurityMessage(error, "恢复码没有更新，请重试");
}

/** 撤销 Passkey 失败文案：404/401/422 可读。 */
export function passkeyRevokeError(error: unknown): string {
  if (isAppError(error)) {
    if (error.status === 401) return "恢复码不正确或已使用";
    if (error.status === 404) return "该 Passkey 不存在或已被撤销";
    if (error.status === 422) return "撤销后将没有可用的登录方式，请输入恢复码确认";
  }
  return fallbackSecurityMessage(error, "Passkey 没有撤销，请重试");
}

/** 登出全部设备失败文案。 */
export function revokeAllError(error: unknown): string {
  return fallbackSecurityMessage(error, "登出全部设备失败，请重试");
}

/** 退出家庭失败文案：owner 409、已不在家庭 404、权限 403。 */
export function leaveFamilyError(error: unknown): string {
  if (isAppError(error)) {
    if (error.code === "LAST_OWNER_REQUIRED") {
      return "你是家庭所有者，需要先转移所有权才能退出家庭";
    }
    if (error.status === 404) return "你已不在这个家庭中";
    if (error.status === 409) return "家庭状态已变化，请刷新后重试";
  }
  return fallbackSecurityMessage(error, "退出家庭失败，请重试");
}

/** 所有权转移失败文案：自我 422、未知成员 404、非 owner 403。 */
export function transferOwnershipError(error: unknown): string {
  if (isAppError(error)) {
    if (error.status === 403) return "只有家庭所有者可以转移所有权";
    if (error.status === 404) return "选择的成员已不在这个家庭中";
    if (error.status === 422) return "不能把所有权转移给这个成员";
    if (error.code === "IDEMPOTENCY_KEY_REUSED") return "请求与上次不一致，请重新打开确认";
  }
  return fallbackSecurityMessage(error, "所有权没有转移，请重试");
}
