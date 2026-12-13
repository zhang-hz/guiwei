/**
 * 管理能力补充端点与 schema 注册项（模型生命周期 / 账号治理 / 扫码用户码 / 导入上传 / 运维只读）。
 *
 * 职责：把上述领域的 DTO 与端点登记进 OpenAPI 文档，供前端生成类型与契约核对。
 * 只新增注册项，不修改既有端点；端点实现位于 `apps/api/src/routes/*`。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §7（端点表）与
 * `docs/architecture/backend/model-management.md`（模型生命周期语义）。
 */
import { created, endpoint, ok, problem } from './helpers.js';
import type { OpenApiEndpointRegistration, OpenApiSchemaRegistration } from './types.js';

import * as admin from '../schemas/admin.js';
import * as auth from '../schemas/auth.js';

/** 管理能力补充 schema 组件。 */
export const MANAGEMENT_SCHEMAS: readonly OpenApiSchemaRegistration[] = [
  // 账号资料与扫码用户码
  { name: 'ProfilePatchRequest', schema: auth.ProfilePatchRequest, description: '自助修改账号资料请求' },
  { name: 'ProfilePatchResponse', schema: auth.ProfilePatchResponse, description: '自助修改账号资料响应' },
  { name: 'PairClaimRequest', schema: auth.PairClaimRequest, description: '扫码用户码兜底领取请求' },
  { name: 'PairClaimResponse', schema: auth.PairClaimResponse, description: '扫码用户码兜底领取响应（PC 上下文 + step-up 挑战）' },

  // 账号/成员治理
  { name: 'AdminDisplayNamePatch', schema: admin.AdminDisplayNamePatch, description: '管理端改显示名请求' },
  { name: 'AdminUserStatusRequest', schema: admin.AdminUserStatusRequest, description: '管理端停用/启用账号请求' },
  { name: 'AdminUserStatusResponse', schema: admin.AdminUserStatusResponse, description: '管理端账号状态变更响应' },
  { name: 'AdminMemberPasskeySummary', schema: admin.AdminMemberPasskeySummary, description: '成员 Passkey 摘要' },
  { name: 'AdminMemberSessionSummary', schema: admin.AdminMemberSessionSummary, description: '成员会话摘要' },
  { name: 'AdminMemberSecurityResponse', schema: admin.AdminMemberSecurityResponse, description: '成员安全总览（会话/Passkey/恢复码治理事实）' },
  { name: 'AdminUserSessionParams', schema: admin.AdminUserSessionParams, description: '成员会话路径参数' },
  { name: 'AdminUserPasskeyParams', schema: admin.AdminUserPasskeyParams, description: '成员 Passkey 路径参数' },
  { name: 'AdminRevokeResponse', schema: admin.AdminRevokeResponse, description: '定向吊销响应（幂等）' },
  { name: 'AdminJobParams', schema: admin.AdminJobParams, description: '管理台任务路径参数' },

  // 管理台 CSV 导入上传
  { name: 'AdminImportUploadRequest', schema: admin.AdminImportUploadRequest, description: '创建导入上传会话请求' },
  { name: 'AdminImportUploadResponse', schema: admin.AdminImportUploadResponse, description: '创建导入上传会话响应' },
  { name: 'AdminImportUploadStatusResponse', schema: admin.AdminImportUploadStatusResponse, description: '导入上传状态' },
  { name: 'AdminImportUploadCompleteResponse', schema: admin.AdminImportUploadCompleteResponse, description: '导入上传完成响应（fileId/contentHash）' },
  { name: 'AdminImportUploadParams', schema: admin.AdminImportUploadParams, description: '导入上传路径参数' },
];

/** 管理能力补充端点。 */
export const MANAGEMENT_ENDPOINTS: readonly OpenApiEndpointRegistration[] = [
  // ---------- 账号资料与扫码用户码 ----------
  endpoint({
    method: 'patch',
    path: '/auth/profile',
    operationId: 'updateProfile',
    summary: '修改本人显示名（登录名不在此修改）',
    tag: 'auth',
    permission: 'self',
    body: 'ProfilePatchRequest',
    responses: [ok('更新后的资料', 'ProfilePatchResponse')],
  }),
  endpoint({
    method: 'post',
    path: '/auth/pair/claim',
    operationId: 'claimPairLogin',
    summary: '相机被拒时输入用户码领取 PC 上下文与 step-up 挑战（仍需 Passkey UV 批准）',
    tag: 'auth',
    permission: 'member',
    body: 'PairClaimRequest',
    responses: [
      ok('PC 上下文与 step-up 选项', 'PairClaimResponse'),
      problem(404, 'PAIR_INVALID：用户码不存在或票据不可用'),
      problem(410, 'PAIR_EXPIRED：票据已过期'),
      problem(422, 'PAIR_STEPUP_REQUIRED：账号没有可用 Passkey'),
    ],
  }),

  // ---------- 账号/成员治理（owner） ----------
  endpoint({
    method: 'patch',
    path: '/admin/users/{id}/display-name',
    operationId: 'setAdminDisplayName',
    summary: '修改成员显示名（账号级；通知本人）',
    tag: 'admin',
    permission: 'owner',
    params: 'AdminUserIdParams',
    body: 'AdminDisplayNamePatch',
    responses: [ok('更新后的用户', 'AdminUserResponse')],
  }),
  endpoint({
    method: 'post',
    path: '/admin/users/{id}/suspend',
    operationId: 'suspendAdminUser',
    summary: '停用成员账号（吊销全部会话、拒绝后续登录、通知本人）',
    tag: 'admin',
    permission: 'owner',
    params: 'AdminUserIdParams',
    body: 'AdminUserStatusRequest',
    responses: [ok('停用后的用户', 'AdminUserStatusResponse')],
  }),
  endpoint({
    method: 'post',
    path: '/admin/users/{id}/resume',
    operationId: 'resumeAdminUser',
    summary: '恢复成员账号（不恢复旧会话，需重新登录）',
    tag: 'admin',
    permission: 'owner',
    params: 'AdminUserIdParams',
    body: 'AdminUserStatusRequest',
    responses: [ok('恢复后的用户', 'AdminUserStatusResponse')],
  }),
  endpoint({
    method: 'get',
    path: '/admin/users/{id}/security',
    operationId: 'getMemberSecurity',
    summary: '成员安全总览（会话/Passkey/恢复码治理事实，owner 只读）',
    tag: 'admin',
    permission: 'owner',
    params: 'AdminUserIdParams',
    responses: [ok('成员安全总览', 'AdminMemberSecurityResponse')],
  }),
  endpoint({
    method: 'delete',
    path: '/admin/users/{id}/sessions/{sessionId}',
    operationId: 'revokeMemberSession',
    summary: '定向吊销成员一个会话（幂等）',
    tag: 'admin',
    permission: 'owner',
    params: 'AdminUserSessionParams',
    responses: [ok('吊销结果', 'AdminRevokeResponse')],
  }),
  endpoint({
    method: 'delete',
    path: '/admin/users/{id}/sessions',
    operationId: 'revokeMemberSessions',
    summary: '吊销成员全部会话（设备丢失/疑似泄露应急）',
    tag: 'admin',
    permission: 'owner',
    params: 'AdminUserIdParams',
    responses: [ok('吊销结果', 'AdminRevokeResponse')],
  }),
  endpoint({
    method: 'delete',
    path: '/admin/users/{id}/passkeys/{passkeyId}',
    operationId: 'revokeMemberPasskey',
    summary: '吊销成员一个 Passkey（软删保留审计行）',
    tag: 'admin',
    permission: 'owner',
    params: 'AdminUserPasskeyParams',
    responses: [ok('吊销结果', 'AdminRevokeResponse')],
  }),
  endpoint({
    method: 'delete',
    path: '/admin/users/{id}/recovery-codes',
    operationId: 'revokeMemberRecoveryCodes',
    summary: '吊销成员未使用的全部恢复码（幂等）',
    tag: 'admin',
    permission: 'owner',
    params: 'AdminUserIdParams',
    responses: [ok('吊销结果', 'AdminRevokeResponse')],
  }),

  // ---------- 管理台 CSV 导入上传 ----------
  endpoint({
    method: 'post',
    path: '/admin/items/import/uploads',
    operationId: 'createAdminImportUpload',
    summary: '创建 CSV 导入上传会话（text/csv，≤100 MiB；内容以 PUT …/content 写入）',
    tag: 'admin',
    permission: 'admin',
    body: 'AdminImportUploadRequest',
    idem: true,
    responses: [
      created('上传会话（含 contentUrl/上限/过期时间）', 'AdminImportUploadResponse'),
      problem(422, 'VALIDATION_FAILED：文件名/大小非法或超过上限'),
      problem(409, 'CONFLICT：同时进行的导入上传过多'),
    ],
  }),
  endpoint({
    method: 'get',
    path: '/admin/items/import/uploads/{uploadId}',
    operationId: 'getAdminImportUpload',
    summary: '导入上传状态（已接收字节/哈希/文件 id；失败恢复）',
    tag: 'admin',
    permission: 'admin',
    params: 'AdminImportUploadParams',
    responses: [
      ok('上传状态', 'AdminImportUploadStatusResponse'),
      problem(404, 'NOT_FOUND：上传会话不存在'),
    ],
  }),
  endpoint({
    method: 'post',
    path: '/admin/items/import/uploads/{uploadId}/abort',
    operationId: 'abortAdminImportUpload',
    summary: '取消导入上传（幂等；清理临时文件）',
    tag: 'admin',
    permission: 'admin',
    params: 'AdminImportUploadParams',
    responses: [
      ok('已取消', 'AdminImportUploadStatusResponse'),
      problem(409, 'CONFLICT：上传已完成/已消费'),
    ],
  }),

  // ---------- 低风险任务操作 ----------
  endpoint({
    method: 'post',
    path: '/admin/jobs/{id}/retry',
    operationId: 'retryAdminJob',
    summary: '重试死信任务（dead → queued；审计 ops.jobs_retry）',
    tag: 'admin',
    permission: 'admin',
    params: 'AdminJobParams',
    idem: true,
    responses: [
      ok('重试后的任务', 'Job'),
      problem(409, 'CONFLICT：仅 dead 任务可重试'),
    ],
  }),
  endpoint({
    method: 'post',
    path: '/admin/jobs/{id}/cancel',
    operationId: 'cancelAdminJob',
    summary: '取消任务（queued 立即/running 登记请求/waiting_human 检查点取消）',
    tag: 'admin',
    permission: 'admin',
    params: 'AdminJobParams',
    idem: true,
    responses: [ok('取消后的任务', 'Job')],
  }),
];

/** 管理能力补充注册项（schema + 端点；由 `domains.ts` 汇总）。 */
export const MANAGEMENT_REGISTRATIONS = {
  schemas: MANAGEMENT_SCHEMAS,
  endpoints: MANAGEMENT_ENDPOINTS,
} as const;
