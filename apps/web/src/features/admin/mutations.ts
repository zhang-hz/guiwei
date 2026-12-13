/**
 * 管理台写操作：管理台专属编排 + 对共享 mutation 的 re-export。
 *
 * 约束：
 * - 共享写路径（柜子/收纳盒/商品/家庭导出）的唯一实现在 `features/cabinet|catalog|family`
 *   的 mutations 中；本文件只做 re-export，不复制幂等键、If-Match 或失效矩阵；
 * - 仅保留管理台专属能力：物品批量/单件编辑、管理台物品导出、CSV 导入预览/应用、任务取消；
 * - 柜子结构预检（validate）已移到 `features/cabinet/mutations` 作为共享预检，本文件 re-export；
 * - 写成功后按既有失效矩阵刷新，页面不手动拼缓存。
 */

/* ----------------------------- 共享写路径 re-export ----------------------------- */

export {
  useApplyCabinetStructureMutation,
  useCopyCabinetMutation,
  useCreateCabinetMutation,
  useDeleteCabinetMutation,
  usePatchCabinetMutation,
  usePlaceContainerMutation,
  usePatchContainerMutation,
  useDeleteContainerMutation,
  useMoveContainerMutation,
  useValidateCabinetStructureMutation,
} from "../cabinet/mutations";
export {
  useCreateFamilyProductMutation,
  useDeleteThirdPartyProductMutation,
  useDeprecateFamilyProductMutation,
  usePatchFamilyProductMutation,
} from "../catalog/mutations";
export { useCreateFamilyExportMutation as useFamilyExportMutation } from "../family/mutations";

/* ----------------------------- 管理台专属写操作 ----------------------------- */

import { useMutation, useQueryClient, type UseMutationResult } from "@tanstack/react-query";
import { useRef } from "react";
import type {
  AdminDisplayNamePatch,
  AdminExportQuery,
  AdminOpsAction,
  AdminOpsActionRequest,
  AdminPasswordPatch,
  AdminRevokeResponse,
  AdminUserResponse,
  AdminUserStatusRequest,
  AdminUserStatusResponse,
  AdminUsernamePatch,
  BulkItemsRequest,
  BulkItemsResponse,
  CreateAdminUserRequest,
  ExportFamilyRequest,
  ExportJobResponse,
  AdminImportUploadRequest,
  AdminImportUploadResponse,
  ImportApplyRequest,
  ImportApplyResponse,
  ImportPreviewRequest,
  ImportPreviewResponse,
  ImportRollbackResponse,
  ItemResponse,
  Job,
  JobResponse,
  PatchItemRequest,
} from "@guiwei/shared";

import { useDataSource } from "../../data/datasource/context";
import { createIdempotencyKey, isAppError } from "../../data/index";
import type { AppError } from "../../data/http/app-error";
import {
  invalidateFamilyWrite,
  invalidateItemWrite,
  invalidateJobWrite,
} from "../../data/query/invalidation";
import { QK } from "../../data/query/query-keys";

/** 管理台物品导出。 */
export function useAdminExportMutation(): UseMutationResult<
  ExportJobResponse,
  AppError,
  AdminExportQuery
> {
  const dataSource = useDataSource();
  return useMutation({
    mutationFn: async (input) => (await dataSource.admin.exportItems(input)).data,
  });
}

/** 取消任务（仅 queued/running 可取消，终态返回 409）。 */
export function useCancelJobMutation(): UseMutationResult<JobResponse, AppError, string> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (jobId) => (await dataSource.jobs.cancel(jobId)).data,
    onSuccess: () => {
      void invalidateJobWrite(queryClient, {});
      void queryClient.invalidateQueries({ queryKey: QK.admin.all });
    },
  });
}

/**
 * 提交一次受限运维操作（立即备份 / 校验 / 清理 / 证书续期并部署）。
 *
 * 写请求不自动重试：重复提交会变成两次主机操作。成功只代表「已入队」（202），
 * 终态由页面轮询 `GET /admin/ops/actions/{requestId}` 获得；入队后刷新聚合状态以
 * 更新 pending 数，终态再由页面显式刷新一次。
 */
export function useAdminOpsActionMutation(): UseMutationResult<
  AdminOpsAction,
  AppError,
  AdminOpsActionRequest
> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input) => (await dataSource.admin.opsAction(input)).data,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: QK.admin.opsStatus });
    },
  });
}

/** 批量物品操作（移动/待归位/状态/软删除）；逐行结果由页面展示。 */
export function useBulkItemsMutation(): UseMutationResult<
  BulkItemsResponse,
  AppError,
  BulkItemsRequest
> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input) => {
      const result = await dataSource.admin.bulk(input, {
        idempotencyKey: createIdempotencyKey(),
      });
      return result.data;
    },
    onSuccess: (result, variables) => {
      if (result.succeeded === 0) return;
      void invalidateItemWrite(queryClient);
      void queryClient.invalidateQueries({ queryKey: QK.admin.all });
      if (variables.action === "delete") {
        void queryClient.invalidateQueries({ queryKey: QK.trash.items });
      }
      if (variables.action === "restore") {
        void queryClient.invalidateQueries({ queryKey: QK.trash.items });
      }
    },
  });
}

/** 单件物品编辑（If-Match 版本；成功后刷新详情与管理台表格）。 */
export function useAdminItemPatchMutation(): UseMutationResult<
  ItemResponse,
  AppError,
  { itemId: string; version: number; patch: PatchItemRequest }
> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ itemId, version, patch }) =>
      (await dataSource.items.patch(itemId, patch, { ifMatch: version })).data,
    onSuccess: (_response, variables) => {
      void invalidateItemWrite(queryClient, { itemId: variables.itemId });
      void queryClient.invalidateQueries({ queryKey: QK.admin.all });
    },
  });
}

/** CSV 导入预览（dry-run，不落库）。 */export function usePreviewImportMutation(): UseMutationResult<
  ImportPreviewResponse,
  AppError,
  ImportPreviewRequest
> {
  const dataSource = useDataSource();
  return useMutation({
    mutationFn: async (input) => (await dataSource.admin.previewImport(input)).data,
  });
}

/** CSV 导入应用结果：逐行结果 + 批次 id + 是否幂等重放。 */
export interface ApplyImportResult {
  data: ImportApplyResponse;
  replayed: boolean;
}

/** CSV 导入应用；同一内容的重试复用幂等键。 */
export function useApplyImportMutation(): UseMutationResult<
  ApplyImportResult,
  AppError,
  ImportApplyRequest
> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  const pendingKey = useRef<{ key: string; fingerprint: string } | null>(null);
  return useMutation({
    mutationFn: async (input) => {
      const fingerprint = `${input.fileId}:${input.contentHash}`;
      if (!pendingKey.current || pendingKey.current.fingerprint !== fingerprint) {
        pendingKey.current = { key: createIdempotencyKey(), fingerprint };
      }
      const result = await dataSource.admin.applyImport(input, {
        idempotencyKey: pendingKey.current.key,
      });
      return { data: result.data, replayed: result.replayed };
    },
    onSuccess: (result) => {
      pendingKey.current = null;
      if (result.data.succeeded > 0) {
        // 导入会新建物品：统一矩阵覆盖物品族/位置树/场景/检索与管理台（admin 根含统计与物品表）。
        void invalidateItemWrite(queryClient);
        void queryClient.invalidateQueries({ queryKey: QK.roots.admin });
      }
    },
    onError: (error) => {
      if (isAppError(error) && !error.isNetworkError && error.status < 500) {
        pendingKey.current = null;
      }
    },
  });
}

/** 按导入批次回滚（只软删导入后未修改的物品；重复调用幂等返回当前状态）。 */
export function useRollbackImportMutation(): UseMutationResult<
  ImportRollbackResponse,
  AppError,
  { batchId: string }
> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ batchId }) => (await dataSource.admin.rollbackImport(batchId)).data,
    onSuccess: (result) => {
      if (result.rolledBack > 0) {
        void invalidateItemWrite(queryClient);
        void queryClient.invalidateQueries({ queryKey: QK.roots.admin });
      }
    },
  });
}

/** 创建导入上传会话（二段式上传第一步；幂等键由写层补齐）。 */
export function useCreateImportUploadMutation(): UseMutationResult<
  AdminImportUploadResponse,
  AppError,
  AdminImportUploadRequest
> {
  const dataSource = useDataSource();
  return useMutation({
    mutationFn: async (input) => (await dataSource.admin.createImportUpload(input)).data,
  });
}

/** 取消导入上传会话（失败/取消/离开页面时调用；不删除已登记文件）。 */
export function useAbortImportUploadMutation(): UseMutationResult<void, AppError, { uploadId: string }> {
  const dataSource = useDataSource();
  return useMutation({
    mutationFn: async ({ uploadId }) => {
      await dataSource.admin.abortImportUpload(uploadId);
    },
  });
}

/* ----------------------------- 管理端用户管理（owner-only） ----------------------------- */

/** 添加用户：创建账号并加入家庭（直接设置密码；成功后刷新人员表与家庭计数）。 */
export function useCreateAdminUserMutation(): UseMutationResult<
  AdminUserResponse,
  AppError,
  CreateAdminUserRequest
> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input) => (await dataSource.admin.createUser(input)).data,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: QK.admin.users });
      // 家庭成员计数/家庭页成员卡来自家庭读模型；新增成员需同步失效。
      void invalidateFamilyWrite(queryClient);
    },
  });
}

/** 改用户名：保存即生效，不影响现有会话（自己的用户名变化需刷新会话/账号缓存）。 */
export function useRenameAdminUserMutation(): UseMutationResult<
  AdminUserResponse,
  AppError,
  { userId: string; patch: AdminUsernamePatch }
> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ userId, patch }) =>
      (await dataSource.admin.patchUsername(userId, patch)).data,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: QK.admin.users });
      void queryClient.invalidateQueries({ queryKey: QK.session });
      void queryClient.invalidateQueries({ queryKey: QK.account });
    },
  });
}

/** 管理员直接改密码：服务端同事务吊销该用户其它会话（不改列表字段，仍刷新账号相关缓存）。 */
export function useResetAdminUserPasswordMutation(): UseMutationResult<
  void,
  AppError,
  { userId: string; patch: AdminPasswordPatch }
> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ userId, patch }) => {
      await dataSource.admin.patchPassword(userId, patch);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: QK.session });
      void queryClient.invalidateQueries({ queryKey: QK.sessions });
      void queryClient.invalidateQueries({ queryKey: QK.account });
    },
  });
}

// `ExportFamilyRequest` 保留为 re-export 的类型别名，方便 import 旧名称的调用方迁移。
export type { ExportFamilyRequest };

/* ----------------------------- 成员治理（显示名/停用恢复/定向吊销） ----------------------------- */

/** 改成员显示名（owner-only；通知本人；成功后刷新人员表与家庭读模型）。 */
export function useSetAdminDisplayNameMutation(): UseMutationResult<
  AdminUserResponse,
  AppError,
  { userId: string; patch: AdminDisplayNamePatch }
> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ userId, patch }) =>
      (await dataSource.admin.patchDisplayName(userId, patch)).data,
    onSuccess: (_response, variables) => {
      void queryClient.invalidateQueries({ queryKey: QK.admin.users });
      void queryClient.invalidateQueries({ queryKey: QK.admin.userSecurity(variables.userId) });
      void invalidateFamilyWrite(queryClient);
    },
  });
}

/** 停用成员账号：状态迁移 + 全部会话吊销（服务端同事务）＋本人通知。 */
export function useSuspendAdminUserMutation(): UseMutationResult<
  AdminUserStatusResponse,
  AppError,
  { userId: string; input: AdminUserStatusRequest }
> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ userId, input }) => (await dataSource.admin.suspendUser(userId, input)).data,
    onSuccess: (_response, variables) => {
      void queryClient.invalidateQueries({ queryKey: QK.admin.users });
      void queryClient.invalidateQueries({ queryKey: QK.admin.userSecurity(variables.userId) });
    },
  });
}

/** 恢复成员账号：状态置回 active，不恢复旧会话（需重新登录）。 */
export function useResumeAdminUserMutation(): UseMutationResult<
  AdminUserStatusResponse,
  AppError,
  { userId: string; input: AdminUserStatusRequest }
> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ userId, input }) => (await dataSource.admin.resumeUser(userId, input)).data,
    onSuccess: (_response, variables) => {
      void queryClient.invalidateQueries({ queryKey: QK.admin.users });
      void queryClient.invalidateQueries({ queryKey: QK.admin.userSecurity(variables.userId) });
    },
  });
}

/** 定向吊销成员登录设备/凭证；成功后刷新安全总览（幂等并入审计由服务端保证）。 */
type MemberRevokeInput =
  | { kind: "session"; userId: string; sessionId: string }
  | { kind: "sessions"; userId: string }
  | { kind: "passkey"; userId: string; passkeyId: string }
  | { kind: "recovery-codes"; userId: string };

export function useRevokeMemberCredentialMutation(): UseMutationResult<
  AdminRevokeResponse,
  AppError,
  MemberRevokeInput
> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input) => {
      if (input.kind === "session") {
        return (await dataSource.admin.revokeMemberSession(input.userId, input.sessionId)).data;
      }
      if (input.kind === "sessions") {
        return (await dataSource.admin.revokeMemberSessions(input.userId)).data;
      }
      if (input.kind === "passkey") {
        return (await dataSource.admin.revokeMemberPasskey(input.userId, input.passkeyId)).data;
      }
      return (await dataSource.admin.revokeMemberRecoveryCodes(input.userId)).data;
    },
    onSuccess: (_response, input) => {
      void queryClient.invalidateQueries({ queryKey: QK.admin.userSecurity(input.userId) });
      void queryClient.invalidateQueries({ queryKey: QK.admin.users });
    },
  });
}

/* ----------------------------- 任务重试与取消（低风险运维动作） ----------------------------- */

/** 重试死信任务：仅 dead → queued；成功后刷新任务列表与详情。 */
export function useRetryAdminJobMutation(): UseMutationResult<Job, AppError, string> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (jobId) =>
      (await dataSource.admin.retryJob(jobId, { idempotencyKey: createIdempotencyKey() })).data,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: QK.admin.all });
      void invalidateJobWrite(queryClient, {});
    },
  });
}

/** 取消任务（管理台口径）：queued 立即取消 / running 等待检查点；终态 409。 */
export function useAdminCancelJobMutation(): UseMutationResult<Job, AppError, string> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (jobId) =>
      (await dataSource.admin.cancelJob(jobId, { idempotencyKey: createIdempotencyKey() })).data,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: QK.admin.all });
      void invalidateJobWrite(queryClient, {});
    },
  });
}
