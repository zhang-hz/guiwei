/**
 * 认证挑战（challenge）的预取与复用判定。
 *
 * 职责：把服务端 `begin` 返回的一次性挑战转换成可缓存的客户端形状，
 * 并提供「是否仍值得复用」的纯判断；注册、邀请接受与 Passkey 登录共用同一口径。
 *
 * 边界：不发起网络请求、不调用 WebAuthn、不持有 React 状态；
 * 挑战是否真正有效仍由服务端在 finish/accept 时校验，这里只避免把明显过期的挑战
 * 带进点击手势（Safari 在 `await begin` 后才调用认证器会丢失瞬态用户激活）。
 *
 * 依赖方向：只依赖共享 DTO 类型；被 feature 层（registration/useAuthChallenge）与页面消费。
 *
 * 关键不变量：
 * - 服务端挑战 TTL 为 5 分钟；客户端表单停留超过 4 分钟即丢弃预取，给提交留出余量；
 * - 复用要求距服务端过期仍有余量，避免点击后到 finish 之间过期；
 * - `fetchedAt` 是本地预取时刻，不参与服务端校验。
 */
import type { WebAuthnOptions } from "@guiwei/shared";

/** 服务端认证挑战有效期（与后端 `CHALLENGE_TTL_MS` 一致，仅用于提示与兜底判断）。 */
export const CHALLENGE_TTL_MS = 5 * 60_000;
/** 表单停留超过该时长后不再复用预取挑战（早于服务端过期，留出提交时间）。 */
export const CHALLENGE_REUSE_WINDOW_MS = 4 * 60_000;
/** 复用挑战要求的最小剩余有效期：过短的窗口会在 finish 前过期。 */
export const CHALLENGE_MIN_REMAINING_MS = 30_000;

/** `begin` 响应中与挑战缓存相关的公共字段（注册、受邀注册、Passkey 登录同形）。 */
export interface AuthChallengeBegin {
  challengeId: string;
  options: WebAuthnOptions;
  /** ISO 时间：服务端声明的挑战过期时刻。 */
  expiresAt: string;
}

/** 已预取的认证挑战：挑战 id、认证器选项与本地预取时间。 */
export interface AuthChallenge extends AuthChallengeBegin {
  /** 本地预取时刻（毫秒）；用于执行 4 分钟停留上限，不参与服务端校验。 */
  fetchedAt: number;
}

/**
 * 挑战是否仍值得复用。
 *
 * @param challenge 预取挑战；`null`/`undefined` 表示没有可用挑战。
 * @param now 当前毫秒时间戳（测试可注入）。
 * @returns 未超过停留上限且距服务端过期仍有足够余量时返回 `true`。
 */
export function isAuthChallengeReusable(
  challenge: AuthChallenge | null | undefined,
  now: number = Date.now(),
): challenge is AuthChallenge {
  if (!challenge) return false;
  if (
    !Number.isFinite(challenge.fetchedAt) ||
    now - challenge.fetchedAt >= CHALLENGE_REUSE_WINDOW_MS
  ) {
    return false;
  }
  const expiresAt = Date.parse(challenge.expiresAt);
  if (!Number.isFinite(expiresAt)) return false;
  return expiresAt - now > CHALLENGE_MIN_REMAINING_MS;
}

/**
 * 把 `begin` 响应转换为可缓存的挑战。
 *
 * @param begin 服务端返回的挑战 id、认证器选项与过期时刻。
 * @param fetchedAt 本地预取时刻（毫秒，默认当前时间）。
 * @returns 带本地预取时间的挑战。
 */
export function toAuthChallenge(
  begin: AuthChallengeBegin,
  fetchedAt: number = Date.now(),
): AuthChallenge {
  return {
    challengeId: begin.challengeId,
    options: begin.options,
    expiresAt: begin.expiresAt,
    fetchedAt,
  };
}
