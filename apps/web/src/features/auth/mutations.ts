/**
 * 认证流程命令封装（登录、注册、邀请接受）。
 *
 * 职责：编排 DataSource 认证端点与 WebAuthn 副作用（注册/断言），返回解析后的会话 DTO。
 * 边界：账号安全命令（密码/恢复码/Passkey 凭证管理/会话撤销）在 `security-mutations.ts`，
 * 该模块不依赖 WebAuthn；页面按需引用，避免把认证器库带进已登录首屏。
 * 约束：
 * - 页面不直接 fetch，也不会话写缓存：登录成功后的会话注入由页面统一调用 `applySession`；
 * - 幂等键由数据层写方法生成；家庭创建例外：命令层为一次逻辑创建保留 key，跨点击重试复用
 *   （家庭名变化或成功后丢弃），半注册恢复只重试建房，不重放注册；
 * - Passkey 失败包装为 {@link PasskeyVerificationError}，保留「重试/改密码/恢复码」恢复动作；
 * - 本模块只被认证路由（懒加载 chunk）引用，不进入首屏包。
 */
import { useMutation, type UseMutationResult } from "@tanstack/react-query";
import { useCallback, useRef } from "react";
import type { SessionResponse } from "@guiwei/shared";

import { useDataSource } from "../../data/datasource/context";
import { QK, STALE_TIMES, useReadQuery } from "../../data/index";
import { createIdempotencyKey } from "../../data/http/request-id";
import type { AppError } from "../../data/http/app-error";
import type { InvitePreviewResponse } from "@guiwei/shared";
import {
  credentialToRecord,
  PasskeyVerificationError,
  startPasskeyRegistration,
} from "./webauthn";
import { isAuthChallengeReusable, type AuthChallenge } from "./challenge";
import { useChallengePrefetch, type ChallengePrefetch } from "./useAuthChallenge";
import type { InviteDraft, PasswordLoginDraft, RecoveryDraft } from "./model";
import { normalizeRecoveryCode, normalizeText } from "./model";
import {
  createFirstFamily,
  runBootstrapRegistration,
  type BootstrapRegistrationInput,
  type BootstrapRegistrationResult,
  type PrefetchedBootstrapRegistration,
} from "./registration";

export {
  PasskeyVerificationError,
  isPasskeyVerificationError,
} from "./webauthn";
export type {
  BootstrapRegistrationInput,
  PrefetchedBootstrapRegistration,
} from "./registration";
/**
 * 账号安全命令从 `security-mutations` 再导出，保持既有页面导入路径稳定。
 * 该模块不依赖 `webauthn`，家庭页应直接引用它，避免认证器库进入首屏。
 */
export {
  useChangePasswordMutation,
  useDeletePasskeyMutation,
  usePasskeysQuery,
  useRevokeAllSessionsMutation,
  useRotateRecoveryCodesMutation,
} from "./security-mutations";

/** 邀请预校验（公开端点）。 */
export function useInvitePreviewQuery(token: string | undefined, enabled = true) {
  return useReadQuery<InvitePreviewResponse>(
    token ? QK.invite(token) : QK.invite("__missing__"),
    (dataSource) => dataSource.auth.previewInvitation(token ?? ""),
    { staleTime: STALE_TIMES.family, enabled: enabled && Boolean(token) },
  );
}

/** 页面在点击手势内启动的登录断言；挑战由页面预先取好。 */
export interface PrefetchedPasskeyAuthentication {
  challenge: AuthChallenge;
  credential: Promise<Record<string, unknown>>;
}

/**
 * Passkey 登录：认证器断言 → finish，返回会话。
 *
 * 不在命令层发起 `begin`：页面必须在用户点击的同步路径里用预取挑战调用
 * `startPasskeyAuthentication`，否则 Safari 会因先 await 网络而丢失瞬态用户激活。
 * 挑战不可用时抛出带重试动作的 {@link PasskeyVerificationError}，由页面提示重新发起。
 */
export function usePasskeyLoginMutation(): UseMutationResult<
  SessionResponse,
  Error,
  PrefetchedPasskeyAuthentication
> {
  const dataSource = useDataSource();
  return useMutation({
    mutationFn: async ({ challenge, credential }) => {
      if (!isAuthChallengeReusable(challenge)) {
        throw new PasskeyVerificationError({
          message: "验证已失效，请点击「重新发起验证」后再试",
          recovery: "retry",
        });
      }
      const finish = await dataSource.auth.finishPasskeyLogin({
        challengeId: challenge.challengeId,
        credential: credentialToRecord(await credential),
      });
      return finish.data;
    },
  });
}

/** 密码兜底登录。 */
export function usePasswordLoginMutation(): UseMutationResult<
  SessionResponse,
  AppError,
  PasswordLoginDraft
> {
  const dataSource = useDataSource();
  return useMutation({
    mutationFn: async (draft) => {
      const result = await dataSource.auth.loginWithPassword({
        loginId: normalizeText(draft.loginId),
        password: draft.password,
      });
      return result.data;
    },
  });
}

/** 恢复码重置：恢复码 + 新密码，返回新会话。 */
export function useRecoveryMutation(): UseMutationResult<
  SessionResponse,
  AppError,
  RecoveryDraft
> {
  const dataSource = useDataSource();
  return useMutation({
    mutationFn: async (draft) => {
      const loginId = normalizeText(draft.loginId);
      const recoveryCode = normalizeRecoveryCode(draft.recoveryCode);
      let newPasskey: { challengeId: string; credential: Record<string, unknown> } | undefined;
      if (draft.addPasskey === true) {
        // 先验证恢复码并取注册选项（begin 只校验、不消费），再在本机注册新凭据。
        const begin = await dataSource.auth.beginRecoveryPasskey({ loginId, recoveryCode });
        const credential = await startPasskeyRegistration(begin.data.options);
        newPasskey = { challengeId: begin.data.challengeId, credential };
      }
      const result = await dataSource.auth.changeWithRecoveryCode({
        loginId,
        recoveryCode,
        newPassword: draft.newPassword,
        ...(newPasskey === undefined ? {} : { newPasskey }),
      });
      return result.data;
    },
  });
}

/** 首次部署注册结果：会话 +（仅首次）恢复码明文。 */
export interface RegisterOutcome {
  session: SessionResponse;
  recoveryCodes?: string[];
}

/**
 * 首次部署创建家庭：
 * register/begin（无邀请，返回 bootstrap）→ 认证器注册 → register/finish →
 * `POST /family` 创建家庭 → 重取会话以拿到 family/role。
 *
 * 页面可传入预取挑战与已在点击手势内启动的凭据；挑战失效时编排层自动重新发起一次。
 */
export function useBootstrapRegistrationMutation(): UseMutationResult<
  RegisterOutcome,
  Error,
  BootstrapRegistrationInput
> {
  const dataSource = useDataSource();
  // 同一次「创建首个家庭」重试复用同一键；家庭名改变或成功后丢弃，避免同键异体 409。
  const familyKey = useRef<{ key: string; familyName: string } | null>(null);
  return useMutation({
    mutationFn: async (input): Promise<BootstrapRegistrationResult> => {
      const familyName = normalizeText(input.draft.familyName);
      const previous = familyKey.current;
      const idempotencyKey =
        previous !== null && previous.familyName === familyName
          ? previous.key
          : createIdempotencyKey();
      familyKey.current = { key: idempotencyKey, familyName };
      const result = await runBootstrapRegistration(
        {
          beginRegistration: async (displayName, loginId) =>
            (await dataSource.auth.beginRegistration({ displayName, loginId })).data,
          finishRegistration: async (body) =>
            (await dataSource.auth.finishRegistration(body)).data,
          createCredential: (options) => startPasskeyRegistration(options),
          createFamily: async (name, key) => {
            await dataSource.family.create(
              { name },
              key === undefined ? undefined : { idempotencyKey: key },
            );
          },
          refreshSession: async () => {
            const refreshed = await dataSource.auth.getSession();
            return refreshed.notModified ? null : refreshed.data;
          },
        },
        { ...input, familyIdempotencyKey: idempotencyKey },
      );
      familyKey.current = null;
      return result;
    },
  });
}

/**
 * 已登录无家庭：只重试创建首个家庭（不重新注册、不重新 begin）。
 *
 * 传入首次失败时的 `idempotencyKey` 可让服务端在同键重试时返回首次结果；
 * 若首次请求已提交但响应丢失，`createFirstFamily` 把 `FAMILY_EXISTS` 视为成功并刷新会话。
 */
export function useCreateFirstFamilyMutation(): UseMutationResult<
  SessionResponse,
  Error,
  { familyName: string; idempotencyKey?: string }
> {
  const dataSource = useDataSource();
  return useMutation({
    mutationFn: async (input) =>
      createFirstFamily(
        {
          createFamily: async (name, key) => {
            await dataSource.family.create(
              { name },
              key === undefined ? undefined : { idempotencyKey: key },
            );
          },
          refreshSession: async () => {
            const refreshed = await dataSource.auth.getSession();
            return refreshed.notModified ? null : refreshed.data;
          },
        },
        input,
      ),
  });
}

/** 受邀加入的提交输入；新用户路径必须携带点击手势内启动的注册凭据。 */
export interface InviteAcceptInput {
  token: string;
  draft: InviteDraft;
  existingSession: boolean;
  /** 新用户注册挑战与已在点击手势内启动的凭据；已登录路径不需要。 */
  prefetched?: PrefetchedBootstrapRegistration | null;
}

/** 受邀加入：新用户需注册 Passkey；已有会话成员直接接受（幂等）。 */
export function useInviteAcceptMutation(): UseMutationResult<
  RegisterOutcome,
  Error,
  InviteAcceptInput
> {
  const dataSource = useDataSource();
  // 已登录无家庭接受邀请：同一 token 的重复提交/网络重试复用同一键（成功后丢弃）。
  // 首次已在服务端加入但响应丢失时，重试的会话已带新家庭；服务端按同键重放首次响应，不会再走邀请消费。
  const pendingAcceptKey = useRef<{ token: string; key: string } | null>(null);
  return useMutation({
    mutationFn: async ({ token, draft, existingSession, prefetched }): Promise<RegisterOutcome> => {
      const displayName = normalizeText(draft.displayName);
      const loginId = normalizeText(draft.loginId);
      const pending = pendingAcceptKey.current;
      const idempotencyKey =
        pending !== null && pending.token === token ? pending.key : createIdempotencyKey();
      pendingAcceptKey.current = { token, key: idempotencyKey };
      if (existingSession) {
        const accepted = await dataSource.auth.acceptInvitation(
          token,
          {},
          { idempotencyKey },
        );
        pendingAcceptKey.current = null;
        return { session: accepted.data };
      }
      if (!prefetched || !isAuthChallengeReusable(prefetched.challenge)) {
        throw new PasskeyVerificationError({
          message: "验证已失效，请点击「重新发起验证」后再试",
          recovery: "retry",
        });
      }
      const credential = await prefetched.credential;
      const accepted = await dataSource.auth.acceptInvitation(
        token,
        {
          displayName,
          loginId,
          password: draft.password.length > 0 ? draft.password : undefined,
          challengeId: prefetched.challenge.challengeId,
          credential,
        },
        { idempotencyKey },
      );
      pendingAcceptKey.current = null;
      return { session: accepted.data, recoveryCodes: accepted.data.recoveryCodes };
    },
  });
}

/**
 * 预取 Passkey 登录挑战：页面就绪时调用，点击时可直接进入认证器。
 *
 * @param enabled 是否保持一张可用挑战（通常为常规登录页已就绪且未登录）。
 */
export function usePasskeyLoginChallenge(enabled: boolean): ChallengePrefetch {
  const dataSource = useDataSource();
  const begin = useCallback(
    async () => (await dataSource.auth.beginPasskeyLogin({})).data,
    [dataSource],
  );
  return useChallengePrefetch(enabled, begin);
}

/**
 * 预取受邀注册挑战：邀请预览有效且需要新注册时调用。
 *
 * 挑战不绑定展示名（服务端仅用它生成认证器展示名），最终展示名以接受请求为准；
 * 这样页面就绪即可预取，用户填写表单后仍在点击手势内直接调起认证器。
 *
 * @param token 邀请 token。
 * @param enabled 是否保持一张可用挑战。
 */
export function useInviteRegistrationChallenge(
  token: string | undefined,
  enabled: boolean,
): ChallengePrefetch {
  const dataSource = useDataSource();
  const begin = useCallback(
    async () => (await dataSource.auth.beginRegistration({ inviteToken: token ?? "" })).data,
    [dataSource, token],
  );
  return useChallengePrefetch(enabled && Boolean(token), begin);
}
