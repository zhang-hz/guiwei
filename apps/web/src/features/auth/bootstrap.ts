/**
 * 首次部署（bootstrap）注册挑战与失败文案的纯逻辑。
 *
 * 约束：
 * - 挑战预取与复用判定在 `challenge.ts`（注册/登录/邀请共用）；这里只负责
 *   `bootstrap` 探测语义与失败文案；
 * - 文案按稳定错误码与 WebAuthn 异常名映射，不解析服务端 detail。
 */
import type { ChallengeState } from "@guiwei/shared";

import { isAppError } from "../../data/http/app-error";
import { describeAuthError } from "./model";
import { PasskeyVerificationError, type PasskeyFailure } from "./webauthn";

/** 页面展示所需的失败信息：可读文案 + 可复制的问题编号/请求编号。 */
export interface AuthFailure {
  message: string;
  code?: string;
  requestId?: string;
}

/** 可安全换新挑战重试的失败分类：挑战不存在/过期/已消费/用途不符。 */
const RETRYABLE_CHALLENGE_STATES: ReadonlySet<ChallengeState> = new Set([
  "not_found",
  "expired",
  "consumed",
  "purpose_mismatch",
]);

/** 是否为挑战类错误码（不判断是否值得重试）。 */
export function isChallengeInvalidError(error: unknown): boolean {
  return isAppError(error) && error.code === "AUTH_CHALLENGE_INVALID";
}

/**
 * 挑战失败是否值得换一张新挑战重试。
 *
 * 只有挑战生命周期类失败可重试；`verify_failed`（挑战/参数/origin/rpID/UV/签名不匹配）
 * 与 `credential_duplicate` 换新挑战结果不变。旧服务端未返回 `challengeState` 时按可重试处理，
 * 由调用方的失败次数上限兜底。
 */
export function isRetryableChallengeError(error: unknown): boolean {
  if (!isChallengeInvalidError(error)) return false;
  const state = (error as { challengeState?: ChallengeState }).challengeState;
  return state === undefined || RETRYABLE_CHALLENGE_STATES.has(state);
}

/**
 * 首次部署注册失败文案。
 *
 * 与普通登录错误的差别：
 * - 认证器取消/不支持有独立文案，提示可改用密码；
 * - 挑战类失败按 `challengeState` 区分「可重试但本次仍失败」与「参数不匹配、重试无用」，
 *   只有确实在提交内部自动重新发起过时才断言「已重新发起」；
 * - 其余 4xx/5xx 保留问题编号与请求编号，便于用户反馈时复制。
 *
 * @param error 注册流程抛出的任意失败。
 * @param options 本次提交是否已自动重试、连续失败次数（用于文案与出口提示）。
 */
export function describeRegistrationFailure(
  error: unknown,
  options: { autoRetried?: boolean; failures?: number } = {},
): AuthFailure {
  if (error instanceof PasskeyVerificationError) {
    return describeRegistrationPasskeyFailure(error.failure);
  }
  if (isAppError(error)) {
    if (error.code === "AUTH_CHALLENGE_INVALID") {
      if (error.challengeState === "credential_duplicate") {
        return {
          message: "此设备已注册过 Face ID，请用已有设备登录，或使用恢复码",
          code: error.code,
          requestId: error.requestId,
        };
      }
      if (!isRetryableChallengeError(error)) {
        return {
          message: "验证没有通过，请复制问题编号联系管理员",
          code: error.code,
          requestId: error.requestId,
        };
      }
      const failures = options.failures ?? 0;
      const stillFailing = options.autoRetried === true || failures > 1;
      if (stillFailing) {
        return {
          message:
            failures >= 2
              ? "验证仍失败：已多次重新发起，请复制问题编号联系管理员，或稍后重试"
              : "验证已失效，已自动重新发起一次但仍然失败；请手动重试或返回登录",
          code: error.code,
          requestId: error.requestId,
        };
      }
      return {
        message: "验证已失效，请手动重试",
        code: error.code,
        requestId: error.requestId,
      };
    }
    if (error.code === "BOOTSTRAP_CLOSED") {
      return {
        message: "这个家庭空间已经创建，请联系家庭管理员邀请你",
        code: error.code,
        requestId: error.requestId,
      };
    }
    return {
      message: describeAuthError(error),
      code: error.code,
      requestId: error.requestId,
    };
  }
  return { message: describeAuthError(error) };
}

/** 注册阶段的 WebAuthn 异常按 DOMException 名称归类，避免把取消误报成服务端过期。 */
function describeRegistrationPasskeyFailure(failure: PasskeyFailure): AuthFailure {
  switch (errorNameOf(failure.cause)) {
    case "NotAllowedError":
    case "NotSupportedError":
    case "AbortError":
      return { message: "已取消或此设备不支持 Face ID，请重试或改用密码" };
    case "TimeoutError":
      return { message: "验证超时，请再试一次" };
    case "InvalidStateError":
      return { message: "此设备已注册过 Face ID，请用已有设备登录，或使用恢复码" };
    case "SecurityError":
      return { message: "当前访问地址不允许使用 Face ID，请确认使用正式域名后重试" };
    default:
      return { message: failure.message };
  }
}

/** 读取异常的稳定名称（DOMException 与普通 Error 都覆盖；无名称返回 null）。 */
function errorNameOf(cause: unknown): string | null {
  if (typeof cause !== "object" || cause === null) return null;
  const name = (cause as { name?: unknown }).name;
  return typeof name === "string" && name.length > 0 ? name : null;
}
