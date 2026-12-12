/**
 * 家庭领域查询。
 *
 * 职责：家庭设置/成员/邀请/AI 用量与导出任务状态的读取与缓存键。
 * 约束：只读；写命令集中在 `mutations.ts`，缓存失效矩阵由 `data/query/invalidation` 提供。
 */
import type {
  AiUsageResponse,
  ExportJobResponse,
  FamilyResponse,
  InvitationListResponse,
  InvitationListStatus,
  MemberListResponse,
} from "@guiwei/shared";

import { QK, STALE_TIMES, useReadQuery } from "../../data/index";

/** 邀请列表单次读取上限（与契约一致；摘要 total/pendingCount 不受 limit 影响）。 */
const INVITATION_PAGE_LIMIT = 100;

/** 家庭设置（含 version，供 PATCH 的 If-Match 使用）。 */
export function useFamilyQuery() {
  return useReadQuery(QK.family.settings, (dataSource, options) => dataSource.family.get(options), {
    staleTime: STALE_TIMES.family,
  });
}

/**
 * 成员列表（含角色与 AI 可用性）。
 *
 * @param enabled 是否启用；管理台人员表在 owner 视图改读账号目录时关闭本查询，
 * 避免同一页面重复拉取两份成员数据。
 */
export function useFamilyMembersQuery(enabled = true) {
  return useReadQuery(QK.family.members, (dataSource, options) => dataSource.family.listMembers(options), {
    staleTime: STALE_TIMES.family,
    enabled,
  });
}

/**
 * 邀请列表（管理可见）。
 *
 * @param enabled 是否启用；非管理员不请求。
 * @param status 筛选：默认 `pending` 只读待处理；「全部记录」传 `all` 才含终态历史。
 * @remarks 服务端按 `expires_at` 保留终态 30 天，历史不会永久存在；两种筛选分别缓存，
 * 写后由 `QK.family.invitations` 前缀统一失效。
 */
export function useFamilyInvitationsQuery(
  enabled: boolean,
  status: InvitationListStatus = "pending",
) {
  return useReadQuery(
    QK.family.invitationList(status),
    (dataSource, options) =>
      dataSource.family.listInvitations({ status, limit: INVITATION_PAGE_LIMIT }, options),
    { staleTime: STALE_TIMES.family, enabled },
  );
}

/** AI 用量（管理视角含按成员用量）。 */
export function useAiUsageQuery(enabled: boolean) {
  return useReadQuery(QK.ai.usage, (dataSource, options) => dataSource.ai.usage(options), {
    staleTime: STALE_TIMES.family,
    enabled,
  });
}

/** 家庭导出任务状态；未创建任务时禁用查询，处理中按 2 秒轮询。 */
export function useExportJobQuery(exportJobId: string | null) {
  return useReadQuery(
    exportJobId ? QK.jobs.exportJob(exportJobId) : QK.jobs.exportJob("__none__"),
    (dataSource, options) => dataSource.exportJobs.getFamilyExport(exportJobId ?? "", options),
    {
      staleTime: 0,
      enabled: Boolean(exportJobId),
      refetchInterval: exportJobId ? 2000 : false,
    },
  );
}

export type { FamilyResponse, MemberListResponse, InvitationListResponse, AiUsageResponse, ExportJobResponse };
