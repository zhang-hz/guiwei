/**
 * 账号安全写命令：密码、恢复码、Passkey 凭证与会话撤销。
 *
 * 职责：只编排 DataSource 的账号安全端点与缓存失效，不包含任何 WebAuthn 认证器调用。
 * 边界：登录/注册/邀请的 Passkey 断言在 `auth/mutations`（`webauthn` 依赖只属于认证路由）；
 * 本模块不导入 `webauthn`，因此家庭页等已登录页面可以安全复用而不把
 * `@simplewebauthn/browser` 拖进首屏 chunk。
 * 依赖方向：本模块依赖 data 层与会话事件，不反向被 data 层依赖；
 * `auth/mutations` 可以再导出本模块，页面优先直接引用本模块。
 */
import { useMutation, useQueryClient, type UseMutationResult } from "@tanstack/react-query";
import type {
  AddPasskeyBeginRequest,
  AddPasskeyFinishRequest,
  ChangePasswordRequest,
  DeletePasskeyQuery,
  PasskeySummary,
  RecoveryCodesResponse,
  RevokeAllSessionsRequest,
  RotateRecoveryCodesRequest,
  SessionListResponse,
  SessionRevokeAllResponse,
  StepUpFinishRequest,
} from "@guiwei/shared";

import { useDataSource } from "../../data/datasource/context";
import { QK, STALE_TIMES, invalidateSecurityWrite, useReadQuery } from "../../data/index";
import type { AppError } from "../../data/http/app-error";
import { publishSessionEvent } from "../session/session-events";

/** 账号摘要（用户名、密码状态、Passkey/会话、恢复与 step-up 状态）。 */
export function useAccountQuery(enabled = true) {
  return useReadQuery(QK.account, (dataSource, options) => dataSource.auth.getAccount(options), {
    staleTime: STALE_TIMES.family,
    enabled,
  });
}

/** Passkey 凭证列表（不返回公钥）；仅自己可见。 */
export function usePasskeysQuery(enabled = true) {
  return useReadQuery(QK.passkeys, (dataSource, options) => dataSource.auth.listPasskeys(options), {
    staleTime: STALE_TIMES.family,
    enabled,
  });
}

/**
 * 修改密码：当前密码或恢复码二选一 + 新密码。
 *
 * 成功后服务端轮换当前会话 Cookie（自动生效）并吊销其它会话；这里只失效会话缓存，
 * 不主动重取会话，避免与 Cookie 轮换竞态。
 */
export function useChangePasswordMutation(): UseMutationResult<
  void,
  AppError,
  ChangePasswordRequest
> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input) => {
      await dataSource.auth.changePassword(input);
    },
    onSuccess: () => {
      void invalidateSecurityWrite(queryClient);
    },
  });
}

/** 撤销 Passkey；最后一个认证因子需携带恢复码（缺失 422、错误 401）。 */
export function useDeletePasskeyMutation(): UseMutationResult<
  void,
  AppError,
  { passkeyId: string; recoveryCode?: string }
> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ passkeyId, recoveryCode }) => {
      const query: DeletePasskeyQuery = recoveryCode ? { recoveryCode } : {};
      await dataSource.auth.deletePasskey(passkeyId, query);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: QK.passkeys });
      void queryClient.invalidateQueries({ queryKey: QK.account });
    },
  });
}

/**
 * 登出全部设备；默认保留当前会话。
 *
 * - `keepCurrent=true`：清理会话列表缓存为仅当前设备并重取，保留当前登录；
 * - `keepCurrent=false`：当前会话也被吊销，整库清空并广播会话失效，由会话门回登录页。
 */
export function useRevokeAllSessionsMutation(): UseMutationResult<
  SessionRevokeAllResponse,
  AppError,
  RevokeAllSessionsRequest
> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input) => {
      const result = await dataSource.auth.revokeAllSessions(input);
      return result.data;
    },
    onSuccess: (_result, input) => {
      if (!input.keepCurrent) {
        queryClient.clear();
        publishSessionEvent({ type: "unauthorized", source: "revoke-all" });
        return;
      }
      // 已吊销的设备立即从本地缓存消失；再重取服务端权威列表。
      queryClient.setQueryData<SessionListResponse>(QK.sessions, (current) =>
        current ? { items: current.items.filter((item) => item.current) } : current,
      );
      void queryClient.invalidateQueries({ queryKey: QK.sessions });
      void queryClient.invalidateQueries({ queryKey: QK.session });
      void queryClient.invalidateQueries({ queryKey: QK.account });
    },
  });
}

/** 恢复码轮换：验证当前密码或有效恢复码，成功后旧码全部失效并返回新 10 组明文。 */
export function useRotateRecoveryCodesMutation(): UseMutationResult<
  RecoveryCodesResponse["codes"],
  AppError,
  RotateRecoveryCodesRequest
> {
  const dataSource = useDataSource();
  return useMutation({
    mutationFn: async (input) => {
      const result = await dataSource.auth.rotateRecoveryCodes(input);
      return result.data.codes;
    },
  });
}


/** 开始 Passkey step-up（用于添加 Passkey/设置密码等敏感操作）。 */
export function useBeginStepUpMutation() {
  const dataSource = useDataSource();
  return useMutation({
    mutationFn: async () => (await dataSource.auth.beginStepUp()).data,
  });
}

/** 完成 Passkey step-up，成功后账号缓存失效（stepUp.active 更新）。 */
export function useFinishStepUpMutation(): UseMutationResult<
  { stepUpAt: string },
  AppError,
  StepUpFinishRequest
> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input) => (await dataSource.auth.finishStepUp(input)).data,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: QK.account });
    },
  });
}

/** 登录后添加 Passkey（begin 需要 step-up 或当前密码）。 */
export function useBeginAddPasskeyMutation(): UseMutationResult<
  { challengeId: string; options: Record<string, unknown>; expiresAt: string },
  AppError,
  AddPasskeyBeginRequest
> {
  const dataSource = useDataSource();
  return useMutation({
    mutationFn: async (input) => (await dataSource.auth.beginAddPasskey(input)).data,
  });
}

/** 完成添加 Passkey，成功后失效账号/凭据缓存。 */
export function useFinishAddPasskeyMutation(): UseMutationResult<
  PasskeySummary,
  AppError,
  AddPasskeyFinishRequest
> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input) => (await dataSource.auth.finishAddPasskey(input)).data.passkey,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: QK.passkeys });
      void queryClient.invalidateQueries({ queryKey: QK.account });
    },
  });
}

/** 重命名 Passkey 标签。 */
export function useRenamePasskeyMutation(): UseMutationResult<
  PasskeySummary,
  AppError,
  { passkeyId: string; label: string }
> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ passkeyId, label }) =>
      (await dataSource.auth.renamePasskey(passkeyId, { label })).data.passkey,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: QK.passkeys });
      void queryClient.invalidateQueries({ queryKey: QK.account });
    },
  });
}
