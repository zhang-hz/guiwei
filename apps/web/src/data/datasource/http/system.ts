/**
 * 系统域 HTTP 实现：通知、任务、首页聚合、管理台。
 *
 * 约束：
 * - 通知已读/忽略是成员级动作，不触发家庭级失效；
 * - 任务进度经 SSE/轮询消费（`data/sse`），本组只提供状态读取与取消；
 * - 管理台读端点与家庭端共享同一 DTO，不另起查询语义；批量操作返回逐项结果。
 */
import type {
  AdminAuditQuery,
  AdminAuditResponse,
  AdminDisplayNamePatch,
  AdminExportQuery,
  AdminImportUploadRequest,
  AdminImportUploadResponse,
  AdminImportUploadStatusResponse,
  AdminItemsQuery,
  AdminItemsResponse,
  AdminJobsQuery,
  AdminJobsResponse,
  AdminMemberSecurityResponse,
  AdminOpsAction,
  AdminOpsActionRequest,
  AdminOpsStatus,
  AdminPasswordPatch,
  AdminRevokeResponse,
  AdminStatsResponse,
  AdminUserResponse,
  AdminUserStatusRequest,
  AdminUserStatusResponse,
  AdminUsernamePatch,
  AdminUsersQuery,
  AdminUsersResponse,
  BulkItemsRequest,
  BulkItemsResponse,
  ClearNotificationsResponse,
  CreateAdminUserRequest,
  ExportJobResponse,
  HomeSummaryResponse,
  ImportApplyRequest,
  ImportApplyResponse,
  ImportPreviewRequest,
  ImportPreviewResponse,
  ImportRollbackResponse,
  ImportTemplateResponse,
  Job,
  JobResponse,
  NotificationListResponse,
  NotificationResponse,
  NotificationsQuery,
  ReadAllResponse,
  ReminderListResponse,
  ReminderPatchRequest,
  ReminderResponse,
  StorageStatsResponse,
} from "@guiwei/shared";

import type { ReadOptions, WriteOptions } from "../../http/types";
import type {
  AdminApi,
  HomeApi,
  JobsApi,
  NotifyApi,
} from "../types";
import { createImportContentWriter } from "../../http/import-upload";
import { HttpGroup, segment } from "./base";

/**
 * CSV 导入预览的客户端总超时。
 *
 * 服务端读取完整 CSV、解析并生成差异摘要；文件上限 100 MiB，客户端等待留足余量，
 * 不能沿用普通请求 10 秒超时。
 */
const IMPORT_PREVIEW_TIMEOUT_MS = 10 * 60_000;

/**
 * CSV 导入应用/回滚的客户端总超时。
 *
 * 应用在单事务内写入最多 5000 行物品，回滚逐项处理并汇总；完成时间受服务端事务预算与行数
 * 影响，客户端等待远高于服务端预算，避免在服务端完成或返回错误前显示超时。
 */
const IMPORT_TRANSACTION_TIMEOUT_MS = 60 * 60_000;

export class NotifyApiHttp extends HttpGroup implements NotifyApi {
  list(query?: NotificationsQuery, options?: ReadOptions) {
    return this.read<NotificationListResponse>("/notify/notifications", query, options);
  }

  markRead(notificationId: string, options?: WriteOptions) {
    return this.write<NotificationResponse>(
      "POST",
      `/notify/notifications/${segment(notificationId)}/read`,
      undefined,
      options,
    );
  }

  dismiss(notificationId: string, options?: WriteOptions) {
    return this.write<NotificationResponse>(
      "POST",
      `/notify/notifications/${segment(notificationId)}/dismiss`,
      undefined,
      options,
    );
  }

  /** 全部已读：路由声明了严格空对象 body，必须发 `{}`（无 body 会被安全校验判 422）。 */
  markAllRead(options?: WriteOptions) {
    return this.write<ReadAllResponse>("POST", "/notify/read-all", {}, options);
  }

  /** 全部清空：删除当前家庭中本人可见的通知；空 body 与全部已读同一归一规则。 */
  clearAll(options?: WriteOptions) {
    return this.write<ClearNotificationsResponse>("POST", "/notify/clear", {}, options);
  }

  listReminders(options?: ReadOptions) {
    return this.read<ReminderListResponse>("/notify/reminders", undefined, options);
  }

  patchReminder(reminderId: string, input: ReminderPatchRequest, options?: WriteOptions) {
    return this.write<ReminderResponse>(
      "PATCH",
      `/notify/reminders/${segment(reminderId)}`,
      input,
      options,
    );
  }
}

export class JobsApiHttp extends HttpGroup implements JobsApi {
  get(jobId: string, options?: ReadOptions) {
    return this.read<JobResponse>(`/jobs/${segment(jobId)}`, undefined, options);
  }

  cancel(jobId: string, options?: WriteOptions) {
    return this.write<JobResponse>("POST", `/jobs/${segment(jobId)}/cancel`, undefined, options);
  }
}

export class HomeApiHttp extends HttpGroup implements HomeApi {
  summary(options?: ReadOptions) {
    return this.read<HomeSummaryResponse>("/home/summary", undefined, options);
  }
}

export class AdminApiHttp extends HttpGroup implements AdminApi {
  readonly importContentWriter = createImportContentWriter();

  listUsers(query?: AdminUsersQuery, options?: ReadOptions) {
    return this.read<AdminUsersResponse>("/admin/users", query, options);
  }

  createUser(input: CreateAdminUserRequest, options?: WriteOptions) {
    return this.writeIdempotent<AdminUserResponse>("POST", "/admin/users", input, options);
  }

  patchUsername(userId: string, input: AdminUsernamePatch, options?: WriteOptions) {
    return this.write<AdminUserResponse>(
      "PATCH",
      `/admin/users/${segment(userId)}/username`,
      input,
      options,
    );
  }

  patchPassword(userId: string, input: AdminPasswordPatch, options?: WriteOptions) {
    return this.write<void>("PATCH", `/admin/users/${segment(userId)}/password`, input, options);
  }

  patchDisplayName(userId: string, input: AdminDisplayNamePatch, options?: WriteOptions) {
    return this.write<AdminUserResponse>(
      "PATCH",
      `/admin/users/${segment(userId)}/display-name`,
      input,
      options,
    );
  }

  suspendUser(userId: string, input: AdminUserStatusRequest, options?: WriteOptions) {
    return this.write<AdminUserStatusResponse>(
      "POST",
      `/admin/users/${segment(userId)}/suspend`,
      input,
      options,
    );
  }

  resumeUser(userId: string, input: AdminUserStatusRequest, options?: WriteOptions) {
    return this.write<AdminUserStatusResponse>(
      "POST",
      `/admin/users/${segment(userId)}/resume`,
      input,
      options,
    );
  }

  memberSecurity(userId: string, options?: ReadOptions) {
    return this.read<AdminMemberSecurityResponse>(
      `/admin/users/${segment(userId)}/security`,
      undefined,
      options,
    );
  }

  revokeMemberSession(userId: string, sessionId: string, options?: WriteOptions) {
    return this.write<AdminRevokeResponse>(
      "DELETE",
      `/admin/users/${segment(userId)}/sessions/${segment(sessionId)}`,
      undefined,
      options,
    );
  }

  revokeMemberSessions(userId: string, options?: WriteOptions) {
    return this.write<AdminRevokeResponse>(
      "DELETE",
      `/admin/users/${segment(userId)}/sessions`,
      undefined,
      options,
    );
  }

  revokeMemberPasskey(userId: string, passkeyId: string, options?: WriteOptions) {
    return this.write<AdminRevokeResponse>(
      "DELETE",
      `/admin/users/${segment(userId)}/passkeys/${segment(passkeyId)}`,
      undefined,
      options,
    );
  }

  revokeMemberRecoveryCodes(userId: string, options?: WriteOptions) {
    return this.write<AdminRevokeResponse>(
      "DELETE",
      `/admin/users/${segment(userId)}/recovery-codes`,
      undefined,
      options,
    );
  }

  stats(options?: ReadOptions) {
    return this.read<AdminStatsResponse>("/admin/stats", undefined, options);
  }

  items(query?: AdminItemsQuery, options?: ReadOptions) {
    return this.read<AdminItemsResponse>("/admin/items", query, options);
  }

  bulk(input: BulkItemsRequest, options?: WriteOptions) {
    return this.writeIdempotent<BulkItemsResponse>("POST", "/admin/items/bulk", input, options);
  }

  jobs(query?: AdminJobsQuery, options?: ReadOptions) {
    return this.read<AdminJobsResponse>("/admin/jobs", query, options);
  }

  retryJob(jobId: string, options?: WriteOptions) {
    return this.writeIdempotent<Job>("POST", `/admin/jobs/${segment(jobId)}/retry`, undefined, options);
  }

  cancelJob(jobId: string, options?: WriteOptions) {
    return this.writeIdempotent<Job>("POST", `/admin/jobs/${segment(jobId)}/cancel`, undefined, options);
  }

  exportItems(input: AdminExportQuery, options?: WriteOptions) {
    return this.writeIdempotent<ExportJobResponse>("POST", "/admin/items/exports", input, options);
  }

  audit(query?: AdminAuditQuery, options?: ReadOptions) {
    return this.read<AdminAuditResponse>("/admin/audit", query, options);
  }

  storage(options?: ReadOptions) {
    return this.read<StorageStatsResponse>("/admin/ops/storage", undefined, options);
  }

  opsStatus(options?: ReadOptions) {
    return this.read<AdminOpsStatus>("/admin/ops/status", undefined, options);
  }

  opsAction(input: AdminOpsActionRequest, options?: WriteOptions) {
    // 202 Accepted 的响应体就是 AdminOpsAction；写层不重试，避免重复入队。
    return this.write<AdminOpsAction>("POST", "/admin/ops/actions", input, options);
  }

  opsActionRequest(requestId: string, options?: ReadOptions) {
    return this.read<AdminOpsAction>(
      `/admin/ops/actions/${segment(requestId)}`,
      undefined,
      options,
    );
  }

  importTemplate(options?: ReadOptions) {
    return this.read<ImportTemplateResponse>("/admin/items/import/template", undefined, options);
  }

  previewImport(input: ImportPreviewRequest, options?: WriteOptions) {
    return this.write<ImportPreviewResponse>("POST", "/admin/items/import/preview", input, {
      ...options,
      timeoutMs: options?.timeoutMs ?? IMPORT_PREVIEW_TIMEOUT_MS,
    });
  }

  applyImport(input: ImportApplyRequest, options?: WriteOptions) {
    return this.writeIdempotent<ImportApplyResponse>("POST", "/admin/items/import/apply", input, {
      ...options,
      timeoutMs: options?.timeoutMs ?? IMPORT_TRANSACTION_TIMEOUT_MS,
    });
  }

  rollbackImport(batchId: string, options?: WriteOptions) {
    return this.writeIdempotent<ImportRollbackResponse>(
      "POST",
      `/admin/items/import/${segment(batchId)}/rollback`,
      undefined,
      { ...options, timeoutMs: options?.timeoutMs ?? IMPORT_TRANSACTION_TIMEOUT_MS },
    );
  }

  createImportUpload(input: AdminImportUploadRequest, options?: WriteOptions) {
    return this.writeIdempotent<AdminImportUploadResponse>(
      "POST",
      "/admin/items/import/uploads",
      input,
      options,
    );
  }

  importUploadStatus(uploadId: string, options?: ReadOptions) {
    return this.read<AdminImportUploadStatusResponse>(
      `/admin/items/import/uploads/${segment(uploadId)}`,
      undefined,
      options,
    );
  }

  abortImportUpload(uploadId: string, options?: WriteOptions) {
    return this.write<void>(
      "POST",
      `/admin/items/import/uploads/${segment(uploadId)}/abort`,
      undefined,
      options,
    );
  }
}
