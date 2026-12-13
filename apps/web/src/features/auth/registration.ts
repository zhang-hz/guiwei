/**
 * 首次部署注册编排：begin → 认证器注册 → finish → 创建家庭。
 *
 * 与 React/网络实现解耦，依赖以参数注入，便于单元测试；真实依赖在
 * `mutations.ts` 的 `useBootstrapRegistrationMutation` 中接线。
 *
 * 重试边界：
 * - 只有 finish 因「可重试的挑战失败」（不存在/过期/已消费/用途不符）才自动重新 begin +
 *   重新调用认证器，最多一次；`verify_failed`/`credential_duplicate` 等确定性失败不重试；
 * - 页面连续失败达到上限后传 `allowAutoRetry: false`，停止自动重发，交给用户手动重试；
 * - finish 成功即回调 `onSessionEstablished` 注入会话（家庭可能仍为空）：家庭创建失败时
 *   用户保持已登录，不能把失败回退成未登录或重新注册；
 * - 家庭创建是独立可重试步骤（{@link createFirstFamily}）：同一逻辑创建复用
 *   `familyIdempotencyKey`；同键重试命中 `FAMILY_EXISTS` 视为已提交并刷新会话；
 * - 家庭创建失败抛出 {@link BootstrapFamilyStepError}，携带会话/恢复码/家庭名与幂等键，
 *   页面只重试建房，绝不重新 begin/注册（凭据已注册，重放会命中 loginId 冲突）。
 */
import type {
  RegisterBeginResponse,
  RegisterFinishRequest,
  SessionResponse,
} from "@guiwei/shared";

import { AppError, isAppError } from "../../data/http/app-error";
import { isRetryableChallengeError } from "./bootstrap";
import {
  isAuthChallengeReusable,
  toAuthChallenge,
  type AuthChallenge,
} from "./challenge";
import { normalizeText, type BootstrapDraft } from "./model";

/** 注册编排需要的副作用；真实实现是 AuthApi/WebAuthn/家庭命令。 */
export interface BootstrapRegistrationDeps {
  beginRegistration(displayName: string, loginId?: string): Promise<RegisterBeginResponse>;
  finishRegistration(input: RegisterFinishRequest): Promise<SessionResponse>;
  createCredential(options: RegisterBeginResponse["options"]): Promise<Record<string, unknown>>;
  /**
   * 创建首个家庭。
   *
   * @param name 家庭名（已由调用方规范化）。
   * @param idempotencyKey 同一逻辑创建的重试复用该键；缺省由数据层生成。
   */
  createFamily(name: string, idempotencyKey?: string): Promise<void>;
  /** 创建家庭后重取会话；304 或缺少数据时返回 null。 */
  refreshSession(): Promise<SessionResponse | null>;
}

/** 提交时可选的预取结果：挑战与已在点击手势内启动的凭据。 */
export interface PrefetchedBootstrapRegistration {
  challenge: AuthChallenge;
  credential: Promise<Record<string, unknown>>;
}

export interface BootstrapRegistrationInput {
  draft: BootstrapDraft;
  prefetched?: PrefetchedBootstrapRegistration | null;
  /** 是否允许 finish 失败后自动重发一次；页面连续失败达到上限时传 false（默认 true）。 */
  allowAutoRetry?: boolean;
  /** 自动重新 begin 前回调；页面用于区分「已重新发起仍失败」的文案。 */
  onRetryChallenge?: () => void;
  /** 一次「创建首个家庭」重试复用的幂等键；成功后由命令层丢弃。 */
  familyIdempotencyKey?: string;
  /**
   * finish 成功后立即注入会话（`family` 可能为 null）。
   *
   * 约束：由页面传 `applySession`；必须在创建家庭之前调用，页面在家庭创建失败时据此
   * 进入「已登录无家庭」恢复态，而不是重新注册。
   */
  onSessionEstablished?(session: SessionResponse): void;
}

export interface BootstrapRegistrationResult {
  session: SessionResponse;
  recoveryCodes?: string[];
  /** 是否因挑战失效自动重新发起过一次。 */
  retriedChallenge: boolean;
}

/** 家庭创建步骤失败：finish 已成功、会话已建立，页面应只重试建房或改走邀请。 */
export class BootstrapFamilyStepError extends Error {
  /** finish 返回的会话（`family=null`，已由 `onSessionEstablished` 注入）。 */
  readonly session: SessionResponse;
  /** 仅首次注册返回的恢复码明文；家庭创建失败也必须让用户保存。 */
  readonly recoveryCodes?: string[];
  /** 用户填写的家庭名，重试时沿用。 */
  readonly familyName: string;
  /** 同一逻辑创建复用该幂等键，避免首次 201 后重试触发 `FAMILY_EXISTS`。 */
  readonly idempotencyKey?: string;

  constructor(
    input: {
      session: SessionResponse;
      recoveryCodes?: string[];
      familyName: string;
      idempotencyKey?: string;
    },
    cause?: unknown,
  ) {
    super("家庭创建失败，可重试");
    this.name = "BootstrapFamilyStepError";
    this.session = input.session;
    this.recoveryCodes = input.recoveryCodes;
    this.familyName = input.familyName;
    this.idempotencyKey = input.idempotencyKey;
    if (cause !== undefined) this.cause = cause;
  }
}

/**
 * 判断任意异常是否为 {@link BootstrapFamilyStepError}。
 *
 * @param error 任意异常。
 * @returns 家庭创建步骤失败返回 `true`。
 */
export function isBootstrapFamilyStepError(error: unknown): error is BootstrapFamilyStepError {
  return error instanceof BootstrapFamilyStepError;
}

/** 创建首个家庭需要的副作用（`runBootstrapRegistration` 与恢复入口共用）。 */
export interface FirstFamilyDeps {
  createFamily(name: string, idempotencyKey?: string): Promise<void>;
  refreshSession(): Promise<SessionResponse | null>;
}

export interface FirstFamilyInput {
  familyName: string;
  idempotencyKey?: string;
}

/**
 * 创建首个家庭并重取会话（独立可重试步骤）。
 *
 * 幂等语义：同一 `idempotencyKey` 的重试若命中 `FAMILY_EXISTS`，说明首次请求已提交
 * （网络丢响应/刷新前重试），此时不再建房，继续刷新会话；其它 409/错误原样抛出。
 *
 * @param deps 建房与重取会话副作用。
 * @param input 家庭名与幂等键。
 * @returns 已带家庭/角色的当前会话。
 * @throws {@link AppError} 非 `FAMILY_EXISTS` 的服务端错误；返回值缺失时抛普通错误。
 */
export async function createFirstFamily(
  deps: FirstFamilyDeps,
  input: FirstFamilyInput,
): Promise<SessionResponse> {
  const familyName = normalizeText(input.familyName);
  try {
    await deps.createFamily(familyName, input.idempotencyKey);
  } catch (error) {
    if (!isAppError(error) || error.code !== "FAMILY_EXISTS") throw error;
  }
  const refreshed = await deps.refreshSession();
  if (!refreshed) {
    throw new Error("创建家庭后未能读取会话，请刷新页面重试");
  }
  return refreshed;
}

/** 执行首次部署注册；失败原样抛出，由页面映射文案。 */
export async function runBootstrapRegistration(
  deps: BootstrapRegistrationDeps,
  input: BootstrapRegistrationInput,
): Promise<BootstrapRegistrationResult> {
  const displayName = normalizeText(input.draft.displayName);
  const loginId = normalizeText(input.draft.loginId);
  const password = input.draft.password;
  let challenge: AuthChallenge | null = input.prefetched?.challenge ?? null;
  let credential: Promise<Record<string, unknown>> | null = input.prefetched?.credential ?? null;
  let retriedChallenge = false;

  // 调用方只给了挑战：仍在这里同步启动认证器（函数在第一个 await 前执行）。
  if (challenge && !credential) {
    if (!isAuthChallengeReusable(challenge)) {
      challenge = null;
    } else {
      credential = deps.createCredential(challenge.options);
    }
  }

  let finish: SessionResponse | null = null;
  for (;;) {
    if (!challenge) {
      const begin = await deps.beginRegistration(displayName, loginId);
      if (!begin.bootstrap) {
        // 正常由服务端返回 403 BOOTSTRAP_CLOSED；这里防御异常响应形状。
        throw new AppError({
          code: "BOOTSTRAP_CLOSED",
          status: 403,
          title: "家庭空间已创建",
        });
      }
      challenge = toAuthChallenge(begin);
      credential = deps.createCredential(begin.options);
    }
    if (!credential) {
      throw new Error("注册凭据未启动，请重试");
    }
    const credentialRecord = await credential;
    try {
      finish = await deps.finishRegistration({
        challengeId: challenge.challengeId,
        credential: credentialRecord,
        displayName,
        loginId,
        password,
      });
      break;
    } catch (error) {
      if (
        input.allowAutoRetry !== false &&
        !retriedChallenge &&
        isRetryableChallengeError(error)
      ) {
        retriedChallenge = true;
        input.onRetryChallenge?.();
        challenge = null;
        credential = null;
        continue;
      }
      throw error;
    }
  }

  if (!finish) {
    throw new Error("注册没有完成，请重试");
  }

  // finish 已由服务端提交用户/Passkey/恢复码/会话：先建立前端会话，再处理家庭。
  // 不能把「家庭创建失败」表现成「注册失败」，否则用户重试会重新注册并命中 409。
  input.onSessionEstablished?.(finish);

  const recoveryCodes = finish.recoveryCodes;
  if (finish.family) {
    return { session: finish, recoveryCodes, retriedChallenge };
  }

  const familyName = normalizeText(input.draft.familyName);
  try {
    const session = await createFirstFamily(deps, {
      familyName,
      idempotencyKey: input.familyIdempotencyKey,
    });
    return { session, recoveryCodes, retriedChallenge };
  } catch (error) {
    throw new BootstrapFamilyStepError(
      {
        session: finish,
        recoveryCodes,
        familyName,
        idempotencyKey: input.familyIdempotencyKey,
      },
      error,
    );
  }
}
