/**
 * 认证领域纯逻辑：表单校验、错误文案映射与流程状态。
 *
 * 权威依据：`05-system-flows.md` §3（认证/邀请/会话）与 `data-and-api.md` §7.1。
 * 约束：
 * - 校验规则只在这里实现，页面只呈现字段错误，不复制阈值；
 * - 错误文案按稳定错误码映射，不解析服务端 detail；
 * - 不依赖 React/网络/路由，便于单元测试。
 */
import type { ErrorCode } from "@guiwei/shared";

import { AppError, isAppError } from "../../data/http/app-error";

/** 认证页流程（页内状态机）；与会话三态分层。 */
export type AuthStep =
  | "welcome"
  | "passkey"
  | "pair"
  | "password"
  | "recovery"
  | "bootstrap"
  | "invite-token"
  | "recovery-codes";

/** 字段错误：路径与可读原因。 */
export interface FieldError {
  path: string;
  message: string;
}

/** 校验结果：合法或字段错误集合。 */
export type ValidationResult = { ok: true } | { ok: false; errors: FieldError[] };

/** 登录标识约束（data-and-api §7.1：3–40 字符、实例内唯一）。 */
export const LOGIN_ID_MIN = 3;
export const LOGIN_ID_MAX = 40;
/** 密码约束：登录 ≥1；设置/恢复 ≥12（不设复杂度规则）。 */
export const PASSWORD_MIN_SET = 12;
export const PASSWORD_MAX = 128;
/** 展示名与家庭名长度。 */
export const DISPLAY_NAME_MAX = 40;
export const FAMILY_NAME_MAX = 40;

/** 密码登录表单。 */
export interface PasswordLoginDraft {
  loginId: string;
  password: string;
}

/** 恢复码表单。 */
export interface RecoveryDraft {
  loginId: string;
  recoveryCode: string;
  newPassword: string;
  /** 恢复后同时在这台设备注册新 Passkey（可选）。 */
  addPasskey?: boolean;
}

/** 首次部署创建家庭表单。 */
export interface BootstrapDraft {
  familyName: string;
  displayName: string;
  loginId: string;
  /** 登录密码（12–128 字符，首次部署必须设置）。 */
  password: string;
}

/** 受邀加入表单（新成员：显示名 + 用户名 + 必设密码）。 */
export interface InviteDraft {
  displayName: string;
  loginId: string;
  password: string;
}

function error(path: string, message: string): FieldError {
  return { path, message };
}

/** 去除首尾空白并把全角空格归一为半角。 */
export function normalizeText(value: string): string {
  return value.replace(/\u3000/gu, " ").trim();
}

/** 恢复码归一化：去分组空格、转大写（输入不区分大小写）。 */
export function normalizeRecoveryCode(value: string): string {
  return value.replace(/[\s-]/gu, "").toUpperCase();
}

/** 校验登录标识。 */
export function validateLoginId(loginId: string): FieldError | null {
  const value = normalizeText(loginId);
  if (value.length < LOGIN_ID_MIN) {
    return error("loginId", `登录标识至少 ${LOGIN_ID_MIN} 个字符`);
  }
  if (value.length > LOGIN_ID_MAX) {
    return error("loginId", `登录标识最多 ${LOGIN_ID_MAX} 个字符`);
  }
  if (/\s/u.test(value)) {
    return error("loginId", "登录标识不能包含空格");
  }
  return null;
}

/** 密码登录校验：登录标识 + 非空密码。 */
export function validatePasswordLogin(draft: PasswordLoginDraft): ValidationResult {
  const errors: FieldError[] = [];
  const loginError = validateLoginId(draft.loginId);
  if (loginError) errors.push(loginError);
  if (draft.password.length === 0) errors.push(error("password", "请输入密码"));
  return errors.length > 0 ? { ok: false, errors } : { ok: true };
}

/** 恢复码流程校验：登录标识 + 恢复码 + 新密码（≥12）。 */
export function validateRecovery(draft: RecoveryDraft): ValidationResult {
  const errors: FieldError[] = [];
  const loginError = validateLoginId(draft.loginId);
  if (loginError) errors.push(loginError);
  const code = normalizeRecoveryCode(draft.recoveryCode);
  if (code.length < 8) errors.push(error("recoveryCode", "恢复码至少 8 位"));
  if (draft.newPassword.length < PASSWORD_MIN_SET) {
    errors.push(error("newPassword", `密码至少 ${PASSWORD_MIN_SET} 位`));
  }
  if (draft.newPassword.length > PASSWORD_MAX) {
    errors.push(error("newPassword", "密码太长"));
  }
  return errors.length > 0 ? { ok: false, errors } : { ok: true };
}

/** 首次部署创建家庭校验。 */
export function validateBootstrap(draft: BootstrapDraft): ValidationResult {
  const errors: FieldError[] = [];
  const familyName = normalizeText(draft.familyName);
  if (familyName.length === 0) errors.push(error("familyName", "请填写家庭名"));
  if (familyName.length > FAMILY_NAME_MAX) errors.push(error("familyName", "家庭名最多 40 个字符"));
  const displayName = normalizeText(draft.displayName);
  if (displayName.length === 0) errors.push(error("displayName", "请填写你的称呼"));
  if (displayName.length > DISPLAY_NAME_MAX) errors.push(error("displayName", "称呼最多 40 个字符"));
  const loginError = validateLoginId(draft.loginId);
  if (loginError) errors.push(loginError);
  const passwordError = validatePasswordSet(draft.password);
  if (passwordError) errors.push(passwordError);
  return errors.length > 0 ? { ok: false, errors } : { ok: true };
}

/** 受邀加入校验：显示名 + 用户名 + 必设密码（≥12）。 */
export function validateInvite(draft: InviteDraft): ValidationResult {
  const errors: FieldError[] = [];
  const displayName = normalizeText(draft.displayName);
  if (displayName.length === 0) errors.push(error("displayName", "请填写你的称呼"));
  if (displayName.length > DISPLAY_NAME_MAX) errors.push(error("displayName", "称呼最多 40 个字符"));
  const loginError = validateLoginId(draft.loginId);
  if (loginError) errors.push(loginError);
  const passwordError = validatePasswordSet(draft.password);
  if (passwordError) errors.push(passwordError);
  return errors.length > 0 ? { ok: false, errors } : { ok: true };
}

/**
 * 设置密码的统一客户端校验（长度）。
 *
 * 服务端还会拒绝常见弱密码/重复字符/连续序列；客户端只挡住明显过短的输入，
 * 避免把强度规则复制成两套漂移的实现。
 *
 * @param password 待校验密码。
 * @returns 字段错误；合法返回 null。
 */
export function validatePasswordSet(password: string): FieldError | null {
  if (password.length < PASSWORD_MIN_SET) {
    return error("password", `密码至少 ${PASSWORD_MIN_SET} 位`);
  }
  if (password.length > PASSWORD_MAX) {
    return error("password", "密码太长");
  }
  return null;
}

/** 从校验结果中取某字段的首个错误。 */
export function fieldErrorOf(result: ValidationResult, path: string): string | null {
  if (result.ok) return null;
  return result.errors.find((entry) => entry.path === path)?.message ?? null;
}

/** 认证错误到用户可读文案的映射（覆盖 §3 定义的失败路径）。 */
export function describeAuthError(error: unknown): string {
  if (isAppError(error)) {
    switch (error.code as ErrorCode | string) {
      case "INVALID_CREDENTIALS":
        return "登录标识或密码不正确";
      case "RECOVERY_CODE_INVALID":
        return "恢复码不正确或已使用";
      case "AUTH_CHALLENGE_INVALID":
        return error.challengeState === "verify_failed" || error.challengeState === "credential_duplicate"
          ? "验证未通过，请重试或联系管理员"
          : "验证已失效，请重试";
      case "SESSION_REVOKED":
      case "AUTH_REQUIRED":
        return "登录已过期，请重新登录";
      case "BOOTSTRAP_CLOSED":
        return "这个家庭空间已经创建，请联系家庭管理员邀请你";
      case "INVITE_INVALID":
        return "邀请链接无效或已失效";
      case "FAMILY_EXISTS":
        return "你已经加入了一个家庭";
      case "FORBIDDEN":
        return "需要重新验证身份后再试";
      case "VALIDATION_FAILED":
        return error.fieldErrors?.[0]?.message ?? "提交的内容需要修改";
      case "RATE_LIMITED":
        return rateLimitMessage(error.retryAfter);
      case "NETWORK":
      case "INTERNAL":
        break;
      default:
        break;
    }
    if (error.status === 429) return rateLimitMessage(error.retryAfter);
    if (error.status === 403) return "没有权限完成这个操作";
    if (error.isNetworkError) return "网络连接失败，请检查后重试";
    if (error.status >= 500) return "服务暂时不可用，请稍后重试";
    return error.title;
  }
  if (error instanceof Error) return error.message;
  return "操作没有完成，请重试";
}

/** 限流文案：优先展示可等待秒数，其次分钟。 */
export function rateLimitMessage(retryAfterSeconds?: number): string {
  if (!retryAfterSeconds || retryAfterSeconds <= 0) {
    return "尝试过于频繁，请稍后重试";
  }
  if (retryAfterSeconds < 60) {
    return `尝试过于频繁，请 ${retryAfterSeconds} 秒后重试`;
  }
  return `尝试过于频繁，请 ${Math.ceil(retryAfterSeconds / 60)} 分钟后重试`;
}

/** 从异常中提取可等待秒数（限流倒计时用）。 */
export function retryAfterOf(error: unknown): number | null {
  if (isAppError(error) && typeof error.retryAfter === "number") return error.retryAfter;
  return null;
}

/** 是否为会话成功（供页面判断登录结果）。 */
export function assertSessionResult(
  result: { data: unknown },
): asserts result is { data: unknown } {
  if (!result || typeof result !== "object" || result.data === undefined) {
    throw new AppError({
      code: "INTERNAL",
      status: 500,
      title: "登录响应缺少会话信息",
    });
  }
}
