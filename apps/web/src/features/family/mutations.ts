/**
 * 家庭成员与设置命令（feature 层唯一写入口）。
 *
 * 约定（frontend §10.1）：
 * - 版本化写带 `If-Match`（家庭设置/成员资料），失败 409 保留本地状态并由页面提示重载；
 * - 成功后用响应 DTO 更新对应单条缓存，再按失效矩阵整组失效；
 * - 权限判定只做按钮禁用与解释，服务端仍返回权威 403/409。
 */
import { useMutation, useQueryClient, type UseMutationResult } from "@tanstack/react-query";
import type {
  CreateInvitationRequest,
  ExportFamilyRequest,
  ExportJobResponse,
  FamilyResponse,
  InvitationCreatedResponse,
  InviteRole,
  MemberResponse,
  PatchFamilyRequest,
  PatchMemberRequest,
  SessionResponse,
} from "@guiwei/shared";

import { useDataSource } from "../../data/datasource/context";
import { QK } from "../../data/query/query-keys";
import { invalidateFamilyWrite } from "../../data/query/invalidation";
import type { AppError } from "../../data/http/app-error";

/** PATCH 家庭设置；`version` 来自 `FamilyResponse.family.version`。 */
export function usePatchFamilyMutation(): UseMutationResult<
  FamilyResponse,
  AppError,
  { patch: PatchFamilyRequest; version: number }
> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ patch, version }) => {
      const result = await dataSource.family.patch(patch, { ifMatch: version });
      return result.data;
    },
    onSuccess: (data) => {
      queryClient.setQueryData(QK.family.settings, data);
      void invalidateFamilyWrite(queryClient);
    },
  });
}

/** 修改成员角色/称呼/AI 可用性。 */
export function usePatchMemberMutation(): UseMutationResult<
  MemberResponse,
  AppError,
  { memberId: string; patch: PatchMemberRequest }
> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ memberId, patch }) => {
      const result = await dataSource.family.patchMember(memberId, patch);
      return result.data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: QK.family.members });
      // 角色变更即时生效；自己的角色变化需要刷新会话上下文。
      void queryClient.invalidateQueries({ queryKey: QK.session });
      void queryClient.invalidateQueries({ queryKey: QK.family.settings });
    },
  });
}

/** 移除成员（二次确认后调用）。 */
export function useRemoveMemberMutation(): UseMutationResult<void, AppError, string> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (memberId: string) => {
      await dataSource.family.removeMember(memberId);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: QK.family.members });
      void queryClient.invalidateQueries({ queryKey: QK.family.settings });
    },
  });
}

/** 创建邀请；返回含明文的邀请链接 token（仅本次）。 */
export function useCreateInvitationMutation(): UseMutationResult<
  InvitationCreatedResponse,
  AppError,
  CreateInvitationRequest
> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input) => {
      const result = await dataSource.family.createInvitation(input);
      return result.data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: QK.family.invitations });
    },
  });
}

/** 撤销邀请（撤销后立即失效）。 */
export function useRevokeInvitationMutation(): UseMutationResult<void, AppError, string> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (invitationId: string) => {
      await dataSource.family.revokeInvitation(invitationId);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: QK.family.invitations });
    },
  });
}

/** 创建家庭数据导出任务；返回 jobId 供页面轮询状态。 */
export function useCreateFamilyExportMutation(): UseMutationResult<
  ExportJobResponse,
  AppError,
  ExportFamilyRequest
> {
  const dataSource = useDataSource();
  return useMutation({
    mutationFn: async (input) => {
      const result = await dataSource.exportJobs.createFamilyExport(input);
      return result.data;
    },
  });
}

/** 邀请创建输入的便捷构造（默认值来自契约：7 天、1 次）。 */
export function invitationInput(
  role: InviteRole,
  ttlDays: number,
  maxUses: number,
): CreateInvitationRequest {
  return { role, ttlDays, maxUses };
}

/** 所有权转移输入：幂等键由调用方在「确认」时生成并在重试间复用。 */
export interface TransferOwnershipInput {
  targetMemberId: string;
  idempotencyKey?: string;
}

/** 所有权转移成功后的会话快照（角色已变 admin）与是否幂等重放。 */
export interface TransferOwnershipResult {
  session: SessionResponse | null;
  replayed: boolean;
}

/**
 * 转移家庭所有权（仅 owner；幂等键必填）。
 *
 * 幂等重放视为成功：成功响应后重新读取 `/auth/session`，让当前会话角色即时变为 admin，
 * 再刷新家庭成员、会话与家庭通知。
 */
export function useTransferOwnershipMutation(): UseMutationResult<
  TransferOwnershipResult,
  AppError,
  TransferOwnershipInput
> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ targetMemberId, idempotencyKey }) => {
      const result = await dataSource.family.transferOwnership(
        { targetMemberId },
        { idempotencyKey },
      );
      const refreshed = await dataSource.auth.getSession();
      return {
        session: refreshed.notModified ? null : refreshed.data,
        replayed: result.replayed,
      };
    },
    onSuccess: () => {
      void invalidateFamilyWrite(queryClient);
      // 转移会写入家庭通知，提醒中心需要同步刷新。
      void queryClient.invalidateQueries({ queryKey: QK.notify.all });
    },
  });
}

/**
 * 退出家庭（非 owner）。
 *
 * 服务端成功 204 时清空 activeFamily 并清除当前会话 Cookie；这里重新读取 `/auth/session`
 * 确认会话状态。读取失败不能被当成「退出失败」：家庭关系已经解除，按未登录态回入口页。
 */
export function useLeaveFamilyMutation(): UseMutationResult<
  SessionResponse | null,
  AppError,
  void
> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      await dataSource.family.leaveFamily();
      try {
        const refreshed = await dataSource.auth.getSession();
        return refreshed.notModified ? null : refreshed.data;
      } catch {
        // 退出已成功：会话刷新失败（含清除 Cookie 后的 401）按未登录态处理，不回滚结果。
        return null;
      }
    },
    onSuccess: () => {
      queryClient.clear();
    },
  });
}
