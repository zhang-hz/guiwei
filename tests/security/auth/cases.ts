/**
 * 认证/家庭真实链路行为用例清单（P3a 认证域落地前预置，当前以 describe.skip 注册）。
 *
 * 与 task-39 的通用骨架分工：
 * - `tests/security/behavior-cases.ts`：跨模块通用骨架（幂等/If-Match/IDOR/限流/P1/元数据口径）；
 * - 本文件：认证/家庭域的**具体链路用例**（登录、会话、邀请、恢复码、成员/所有权、偏好），
 *   直接消费 §7.1/§7.2 schema 与 ADR-155 裁决，P3a 完成后删除 skip 即可执行。
 *
 * 契约偏差记录（截至本文件编写时的现行契约）：
 * - 邀请预校验按 `InvitePreviewResponse` 返回 200 + `valid/reason`（expired/exhausted/revoked）；
 *   410 `INVITE_INVALID` 只出现在 accept（任务描述中的「预校验 410」按契约落地为 reason 字段）。
 * - 「已属家庭 B 的会话接受家庭 A 邀请」契约未显式规定 404 还是 409 `FAMILY_EXISTS`；
 *   按 §6.6 跨家庭不泄露存在性取 404，真实实现若不同需按权威层级复核并更新本清单。
 * - 会话过期需要可注入时钟或测试会话（禁止 sleep 等待），P3a 若未提供测试后门则用例保持 todo。
 * - 浏览器 WebAuthn 真链路（虚拟认证器/真机）不在 API 层伪造，交付 E2E/真机清单。
 */

/** 用例分组。 */
export type AuthCaseGroup = 'auth' | 'session' | 'passkey' | 'invite' | 'recovery' | 'family' | 'preferences';

/** 请求认证方式：公开端点匿名调用，成员端点需已登录 fixture。 */
export type AuthMode = 'anonymous' | 'member';

/** 期望权限标签（与 §6.6 一致）。 */
export type CasePermission = 'public' | 'member' | 'self' | 'manage' | 'owner';

/** 单条认证/家庭链路用例。 */
export interface AuthFamilyCase {
  readonly caseId: string;
  readonly group: AuthCaseGroup;
  readonly title: string;
  readonly request: {
    readonly method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
    readonly path: string;
    readonly permission: CasePermission;
    readonly auth: AuthMode;
    readonly body?: unknown;
    readonly requiredHeaders?: readonly ('idempotency-key' | 'if-match')[];
  };
  readonly expectations: {
    readonly status: number;
    /** Problem.code（错误场景）。 */
    readonly code?: string;
    /** 成功响应必须存在的字段（用于形状断言）。 */
    readonly responseFields?: readonly string[];
    readonly requiredHeaders?: readonly string[];
    readonly problemFields?: readonly string[];
    readonly cookieAttributes?: readonly string[];
    readonly notes?: string;
  };
}

/** 会话 Cookie 安全属性断言（复用 fixtures 常量）。 */
const SESSION_COOKIE_ATTRIBUTES = ['HttpOnly', 'Secure', 'SameSite=Lax', 'Path=/', '__Host- 前缀'] as const;

/** 契约偏差与执行约束说明（供 P3a 启用时逐条确认）。 */
export const CONTRACT_NOTES = {
  invitePreview: 'InvitePreviewResponse 为 200 + valid/reason（expired/exhausted/revoked）；410 INVITE_INVALID 仅 accept 产生',
  inviteCrossFamily:
    '「已属家庭 B 的会话接受家庭 A 邀请」契约未显式规定；按 §6.6 跨家庭不泄露存在性取 404，若实现返回 409 FAMILY_EXISTS 需按权威层级复核',
  sessionExpiry: '会话过期需可注入时钟或测试会话后门；禁止 sleep 等待，P3a 未提供时保持 todo',
  passkeyBrowser: 'API 层只断言 passkey/begin|finish 契约形状与不可用降级；浏览器 WebAuthn 真链路留 E2E/真机',
  limit429: '429 断言 Retry-After 头 + Problem code（RATE_LIMITED/QUOTA_EXCEEDED）+ requestId + retryAfter 与头一致',
} as const;

/** P3a 完成后启用步骤（切换清单）。 */
export const ENABLE_CHECKLIST = [
  '删除 tests/security/auth/auth-family.spec.ts 的 describe.skip，改为 describe；it.todo 改为真实用例体（用 fixtures 发请求并断言）。',
  '在 tests/vitest.api-baseline.config.ts 或新的 tests/security 配置中 include tests/security/auth/**/*.spec.ts（不改根配置；如需根门禁，走 Lead/task-12 协调）。',
  '确认后端认证/家庭路由已实现并可经本机 API 访问；若需要 dev server，用 tests/e2e/server.mjs 的 preview/dev 模式或统一 API 启动方式，串行、单实例。',
  '逐条对照 CONTRACT_NOTES 确认契约偏差（邀请预览 200+reason、跨家庭 accept 状态码、会话过期时钟、Passkey 边界、429 字段）。',
  '接入根 test:integration/test:security 流程后运行：typecheck/lint + 该套用例；失败项按缺陷/契约偏差登记，不静默放宽。',
] as const;

/** 认证/家庭链路用例清单（按 §7.1/§7.2 与 ADR-155 整理）。 */
export function buildAuthFamilyCases(): AuthFamilyCase[] {
  const cases: AuthFamilyCase[] = [
    // ---------- 认证与会话 ----------
    {
      caseId: 'auth-password-login-success',
      group: 'auth',
      title: '密码登录成功建立会话并返回 SessionResponse',
      request: { method: 'POST', path: '/auth/login/password', permission: 'public', auth: 'anonymous', body: { loginId: '<synthetic>', password: '<synthetic>' } },
      expectations: {
        status: 200,
        responseFields: ['session.id', 'session.expiresAt', 'user.id', 'user.loginId', 'family', 'features'],
        cookieAttributes: SESSION_COOKIE_ATTRIBUTES,
      },
    },
    {
      caseId: 'auth-password-login-wrong',
      group: 'auth',
      title: '密码错误返回统一 401 INVALID_CREDENTIALS（不区分账号是否存在）',
      request: { method: 'POST', path: '/auth/login/password', permission: 'public', auth: 'anonymous', body: { loginId: '<synthetic>', password: 'wrong-password' } },
      expectations: { status: 401, code: 'INVALID_CREDENTIALS', problemFields: ['requestId', 'detail'] },
    },
    {
      caseId: 'auth-password-login-rate-limit',
      group: 'auth',
      title: '密码登录第 11 次/15 分钟触发 429 RATE_LIMITED（账号+IP）',
      request: { method: 'POST', path: '/auth/login/password', permission: 'public', auth: 'anonymous' },
      expectations: {
        status: 429,
        code: 'RATE_LIMITED',
        requiredHeaders: ['retry-after'],
        problemFields: ['requestId', 'retryAfter'],
        notes: CONTRACT_NOTES.limit429,
      },
    },
    {
      caseId: 'auth-session-requires-auth',
      group: 'session',
      title: '未登录访问 GET /auth/session 返回 401 AUTH_REQUIRED',
      request: { method: 'GET', path: '/auth/session', permission: 'member', auth: 'anonymous' },
      expectations: { status: 401, code: 'AUTH_REQUIRED', problemFields: ['requestId'] },
    },
    {
      caseId: 'auth-session-list-current',
      group: 'session',
      title: 'GET /auth/sessions 返回当前用户会话列表并标记当前会话',
      request: { method: 'GET', path: '/auth/sessions', permission: 'member', auth: 'member' },
      expectations: { status: 200, responseFields: ['items'], notes: 'items 中当前会话应有当前标记（字段名以契约 DTO 为准）' },
    },
    {
      caseId: 'auth-session-revoke-own',
      group: 'session',
      title: '吊销自己的会话后旧 Cookie 立即失效（401 SESSION_REVOKED）',
      request: { method: 'DELETE', path: '/auth/sessions/:sessionId', permission: 'self', auth: 'member' },
      expectations: {
        status: 200,
        responseFields: ['ok'],
        notes: '吊销后用原 Cookie 访问 GET /auth/session 期望 401 SESSION_REVOKED（会话状态 active→revoked）',
      },
    },
    {
      caseId: 'auth-session-revoke-other-member',
      group: 'session',
      title: '吊销同家庭其他成员会话返回 404 NOT_FOUND（不泄露存在性）',
      request: { method: 'DELETE', path: '/auth/sessions/:victimSessionId', permission: 'self', auth: 'member' },
      expectations: { status: 404, code: 'NOT_FOUND', problemFields: ['requestId'] },
    },
    {
      caseId: 'auth-session-expiry',
      group: 'session',
      title: '过期会话返回 401 SESSION_REVOKED（需可注入时钟）',
      request: { method: 'GET', path: '/auth/session', permission: 'member', auth: 'member' },
      expectations: { status: 401, code: 'SESSION_REVOKED', notes: CONTRACT_NOTES.sessionExpiry },
    },
    {
      caseId: 'auth-password-login-uniform-enumeration',
      group: 'auth',
      title: '不存在账号与错误密码返回相同 401/文案（防枚举）',
      request: { method: 'POST', path: '/auth/login/password', permission: 'public', auth: 'anonymous' },
      expectations: {
        status: 401,
        code: 'INVALID_CREDENTIALS',
        notes: '两种输入的响应 status/code/detail 必须一致；不得出现「用户不存在」类提示',
      },
    },
    // ---------- Passkey API 边界 ----------
    {
      caseId: 'passkey-begin-shape',
      group: 'passkey',
      title: 'POST /auth/passkey/begin 返回 challengeId/options/expiresAt（WebAuthn JSON 透传）',
      request: { method: 'POST', path: '/auth/passkey/begin', permission: 'public', auth: 'anonymous', body: {} },
      expectations: {
        status: 200,
        responseFields: ['challengeId', 'options', 'expiresAt'],
        notes: CONTRACT_NOTES.passkeyBrowser,
      },
    },
    {
      caseId: 'passkey-finish-invalid-challenge',
      group: 'passkey',
      title: 'POST /auth/passkey/finish 使用无效 challenge 返回 401 AUTH_CHALLENGE_INVALID',
      request: {
        method: 'POST',
        path: '/auth/passkey/finish',
        permission: 'public',
        auth: 'anonymous',
        body: { challengeId: 'invalid-challenge', credential: {} },
      },
      expectations: { status: 401, code: 'AUTH_CHALLENGE_INVALID', notes: CONTRACT_NOTES.passkeyBrowser },
    },
    // ---------- 邀请 ----------
    {
      caseId: 'invite-preview-valid',
      group: 'invite',
      title: 'GET /auth/invite/:token 有效邀请返回 200（valid=true, role=editor|viewer）',
      request: { method: 'GET', path: '/auth/invite/:token', permission: 'public', auth: 'anonymous' },
      expectations: { status: 200, responseFields: ['familyName', 'role', 'valid', 'expiresAt', 'inviterName'], notes: CONTRACT_NOTES.invitePreview },
    },
    {
      caseId: 'invite-preview-expired',
      group: 'invite',
      title: '过期邀请预览返回 200 valid=false reason=expired（契约响应字段）',
      request: { method: 'GET', path: '/auth/invite/:token', permission: 'public', auth: 'anonymous' },
      expectations: { status: 200, responseFields: ['valid', 'reason'], notes: CONTRACT_NOTES.invitePreview },
    },
    {
      caseId: 'invite-preview-exhausted',
      group: 'invite',
      title: '用尽邀请预览返回 200 valid=false reason=exhausted',
      request: { method: 'GET', path: '/auth/invite/:token', permission: 'public', auth: 'anonymous' },
      expectations: { status: 200, responseFields: ['valid', 'reason'], notes: CONTRACT_NOTES.invitePreview },
    },
    {
      caseId: 'invite-preview-revoked',
      group: 'invite',
      title: '撤销邀请预览返回 200 valid=false reason=revoked',
      request: { method: 'GET', path: '/auth/invite/:token', permission: 'public', auth: 'anonymous' },
      expectations: { status: 200, responseFields: ['valid', 'reason'], notes: CONTRACT_NOTES.invitePreview },
    },
    {
      caseId: 'invite-accept-success-idempotent',
      group: 'invite',
      title: '接受邀请创建会话（Idempotency-Key 必填；同键重放返回首次结果）',
      request: {
        method: 'POST',
        path: '/auth/invite/:token/accept',
        permission: 'public',
        auth: 'anonymous',
        requiredHeaders: ['idempotency-key'],
      },
      expectations: {
        status: 201,
        responseFields: ['session.id', 'user.id', 'family.id'],
        notes: '同键同体重放：相同 status/body，附 Idempotent-Replayed: true；不得重复创建成员/会话',
      },
    },
    {
      caseId: 'invite-accept-invalid-token',
      group: 'invite',
      title: '接受过期/用尽/撤销邀请返回 410 INVITE_INVALID',
      request: { method: 'POST', path: '/auth/invite/:token/accept', permission: 'public', auth: 'anonymous' },
      expectations: { status: 410, code: 'INVITE_INVALID', problemFields: ['requestId', 'detail'] },
    },
    {
      caseId: 'invite-accept-cross-family',
      group: 'invite',
      title: '已属家庭 B 的成员接受家庭 A 邀请 → 404（不泄露跨家庭存在性）',
      request: { method: 'POST', path: '/auth/invite/:token/accept', permission: 'public', auth: 'member' },
      expectations: { status: 404, code: 'NOT_FOUND', notes: CONTRACT_NOTES.inviteCrossFamily },
    },
    {
      caseId: 'invite-role-ceiling',
      group: 'invite',
      title: '创建邀请只允许 editor/viewer（admin 仅 owner 可授；invite 不接受 admin/owner）',
      request: { method: 'POST', path: '/family/invitations', permission: 'manage', auth: 'member', body: { role: 'admin' } },
      expectations: {
        status: 422,
        code: 'VALIDATION_FAILED',
        notes: 'CreateInvitationRequest.role=editor|viewer；admin 角色只能通过 owner 的成员角色变更授予',
      },
    },
    // ---------- 恢复码 ----------
    {
      caseId: 'recovery-code-single-use',
      group: 'recovery',
      title: '恢复码一次性：成功后再次使用同码返回 401 RECOVERY_CODE_INVALID',
      request: { method: 'POST', path: '/auth/recovery/change', permission: 'public', auth: 'anonymous' },
      expectations: { status: 401, code: 'RECOVERY_CODE_INVALID' },
    },
    {
      caseId: 'recovery-code-rotation',
      group: 'recovery',
      title: '轮换恢复码（密码/当前恢复码验证）后旧码全部失效',
      request: { method: 'POST', path: '/auth/recovery-codes/rotate', permission: 'self', auth: 'member', body: { recoveryCode: '<recovery-code>' } },
      expectations: { status: 200, notes: '轮换后旧码使用 → 401 RECOVERY_CODE_INVALID；剩余数量提示正确' },
    },
    {
      caseId: 'recovery-wrong-attempt-limit',
      group: 'recovery',
      title: '恢复码错误尝试超限 429 RATE_LIMITED（5 次/小时/用户+IP）',
      request: { method: 'POST', path: '/auth/recovery/change', permission: 'public', auth: 'anonymous' },
      expectations: { status: 429, code: 'RATE_LIMITED', requiredHeaders: ['retry-after'], problemFields: ['requestId'], notes: CONTRACT_NOTES.limit429 },
    },
    {
      caseId: 'recovery-passkey-begin-shape',
      group: 'recovery',
      title: '恢复码换新 Passkey：begin 签发 purpose=recovery 挑战（只校验不消费恢复码）',
      request: { method: 'POST', path: '/auth/recovery/passkey/begin', permission: 'public', auth: 'anonymous', body: { loginId: '<synthetic>', recoveryCode: '<recovery-code>' } },
      expectations: {
        status: 200,
        responseFields: ['challengeId', 'options', 'expiresAt'],
        notes: 'begin 不要求 Idempotency-Key；恢复码只在 /auth/recovery/change 事务内消费与轮换（§7.1 恢复链）',
      },
    },
    {
      caseId: 'recovery-passkey-begin-invalid-code',
      group: 'recovery',
      title: '恢复码换新 Passkey：begin 使用无效/已用恢复码返回 401 RECOVERY_CODE_INVALID',
      request: { method: 'POST', path: '/auth/recovery/passkey/begin', permission: 'public', auth: 'anonymous', body: { loginId: '<synthetic>', recoveryCode: 'used-or-invalid' } },
      expectations: { status: 401, code: 'RECOVERY_CODE_INVALID', notes: '超限 429 RATE_LIMITED（5 次/小时/用户+IP）' },
    },
    {
      caseId: 'recovery-passkey-begin-repeatable',
      group: 'recovery',
      title: '恢复码换新 Passkey：begin 只校验不消费恢复码，可连续 begin',
      request: { method: 'POST', path: '/auth/recovery/passkey/begin', permission: 'public', auth: 'anonymous', body: { loginId: '<synthetic>', recoveryCode: '<valid-recovery-code>' } },
      expectations: {
        status: 200,
        responseFields: ['challengeId', 'options', 'expiresAt'],
        notes: '连续两次 begin 均 200；恢复码在 begin 阶段不消费、仅校验有效性与未使用；与 change 共用 5 次/小时/用户+IP 限流',
      },
    },
    {
      caseId: 'recovery-passkey-begin-invalid-params',
      group: 'recovery',
      title: '恢复码换新 Passkey：begin 参数非法返回 422 VALIDATION_FAILED',
      request: { method: 'POST', path: '/auth/recovery/passkey/begin', permission: 'public', auth: 'anonymous', body: { loginId: '<synthetic>' } },
      expectations: { status: 422, code: 'VALIDATION_FAILED', notes: '缺少 recoveryCode 等 schema 失败；返回 errors[{path,message}]' },
    },
    {
      caseId: 'recovery-passkey-begin-rate-limit',
      group: 'recovery',
      title: '恢复码换新 Passkey：begin 超限返回 429 RATE_LIMITED（5 次/小时/用户+IP，与 change 共用）',
      request: { method: 'POST', path: '/auth/recovery/passkey/begin', permission: 'public', auth: 'anonymous' },
      expectations: {
        status: 429,
        code: 'RATE_LIMITED',
        requiredHeaders: ['retry-after'],
        problemFields: ['requestId', 'retryAfter'],
        notes: CONTRACT_NOTES.limit429,
      },
    },
    {
      caseId: 'recovery-passkey-change-with-challenge',
      group: 'recovery',
      title: '恢复链：用 begin 的 challengeId 在 change 提交 newPasskey 成功（消费并轮换恢复码）',
      request: {
        method: 'POST',
        path: '/auth/recovery/change',
        permission: 'public',
        auth: 'anonymous',
        body: { loginId: '<synthetic>', recoveryCode: '<valid-recovery-code>', newPassword: '<new-password>', newPasskey: { challengeId: '<from-begin>', credential: {} } },
        requiredHeaders: ['idempotency-key'],
      },
      expectations: {
        status: 200,
        responseFields: ['session.id', 'user.id'],
        notes: '恢复码仅在本次 change 事务内消费与轮换；其他会话被吊销（安全策略）；成功后恢复码剩余数量提示正确',
      },
    },
    {
      caseId: 'recovery-passkey-change-code-reuse',
      group: 'recovery',
      title: '恢复链：同一恢复码在 change 成功后再用返回 401 RECOVERY_CODE_INVALID',
      request: { method: 'POST', path: '/auth/recovery/change', permission: 'public', auth: 'anonymous' },
      expectations: { status: 401, code: 'RECOVERY_CODE_INVALID', notes: '一次性：change 事务内消费后同码不可再用' },
    },
    {
      caseId: 'recovery-change-idempotent-replay',
      group: 'recovery',
      title: '恢复链：change 同 Idempotency-Key 同体重放返回首次响应且不重复轮换',
      request: { method: 'POST', path: '/auth/recovery/change', permission: 'public', auth: 'anonymous', requiredHeaders: ['idempotency-key'] },
      expectations: {
        status: 200,
        responseFields: ['session.id'],
        notes: '重放：相同 status/body + Idempotent-Replayed: true；不得二次消费恢复码或重复轮换凭证',
      },
    },
    // ---------- 家庭与成员 ----------
    {
      caseId: 'family-settings-ifmatch-missing',
      group: 'family',
      title: 'PATCH /family 缺少 If-Match 返回 428 PRECONDITION_REQUIRED',
      request: { method: 'PATCH', path: '/family', permission: 'manage', auth: 'member' },
      expectations: { status: 428, code: 'PRECONDITION_REQUIRED' },
    },
    {
      caseId: 'family-settings-ifmatch-stale',
      group: 'family',
      title: 'PATCH /family If-Match 过期返回 409 CONFLICT + current/currentVersion',
      request: { method: 'PATCH', path: '/family', permission: 'manage', auth: 'member', requiredHeaders: ['if-match'] },
      expectations: { status: 409, code: 'CONFLICT', problemFields: ['requestId', 'current', 'currentVersion'] },
    },
    {
      caseId: 'family-settings-ifmatch-match',
      group: 'family',
      title: 'PATCH /family If-Match 匹配成功且 version 递增',
      request: { method: 'PATCH', path: '/family', permission: 'manage', auth: 'member', requiredHeaders: ['if-match'] },
      expectations: { status: 200, responseFields: ['family.version'], notes: '响应 version = 旧 version + 1' },
    },
    {
      caseId: 'family-member-role-admin-owner-only',
      group: 'family',
      title: '授予 admin 仅 owner 可执行；admin 自行授予 admin 返回 403',
      request: { method: 'PATCH', path: '/family/members/:memberId', permission: 'manage', auth: 'member', body: { role: 'admin' } },
      expectations: {
        status: 403,
        code: 'FORBIDDEN',
        notes: 'PatchMemberRequest.role=admin|editor|viewer（owner 不可授予）；admin 不能授予 admin，owner 可',
      },
    },
    {
      caseId: 'family-last-owner-demote',
      group: 'family',
      title: '最后一个 owner 降级返回 409 LAST_OWNER_REQUIRED',
      request: { method: 'PATCH', path: '/family/members/:ownerMemberId', permission: 'owner', auth: 'member', body: { role: 'admin' } },
      expectations: { status: 409, code: 'LAST_OWNER_REQUIRED' },
    },
    {
      caseId: 'family-owner-transfer-owner-only',
      group: 'family',
      title: '所有权转移仅 owner；目标须 admin/editor（viewer 目标 422）',
      request: { method: 'POST', path: '/family/transfer-owner', permission: 'owner', auth: 'member', body: { memberId: '<target>' } },
      expectations: {
        status: 200,
        notes: '非 owner 调用 403；目标 viewer → 422 VALIDATION_FAILED；成功后原 owner 降为 admin、新 owner 唯一',
      },
    },
    {
      caseId: 'family-member-removal-revokes-session',
      group: 'family',
      title: '移除成员后其旧会话立即失效（401 SESSION_REVOKED）',
      request: { method: 'DELETE', path: '/family/members/:memberId', permission: 'manage', auth: 'member' },
      expectations: { status: 200, notes: '成员被移除后旧 Cookie 访问会返回 401 SESSION_REVOKED；角色变更不吊销会话' },
    },
    // ---------- 个人偏好（self） ----------
    {
      caseId: 'preferences-self-recent-searches',
      group: 'preferences',
      title: 'PATCH /me/preferences 更新 recentSearches（self，按成员同步）',
      request: { method: 'PATCH', path: '/me/preferences', permission: 'self', auth: 'member', body: { recentSearches: ['找剪刀', '找充电器'] } },
      expectations: {
        status: 200,
        responseFields: ['preferences.recentSearches'],
        notes: 'recentSearches ≤20；其他成员读取到的是自己的偏好（互不污染）',
      },
    },
    {
      caseId: 'preferences-unauthenticated',
      group: 'preferences',
      title: '未登录访问个人偏好返回 401 AUTH_REQUIRED',
      request: { method: 'GET', path: '/me/preferences', permission: 'self', auth: 'anonymous' },
      expectations: { status: 401, code: 'AUTH_REQUIRED' },
    },
  ];
  return cases;
}

/** 用例统计摘要。 */
export interface AuthFamilyCaseSummary {
  readonly total: number;
  readonly byGroup: Readonly<Record<AuthCaseGroup, number>>;
  readonly requiresClock: number;
  readonly requiresIdempotencyKey: number;
  readonly requiresIfMatch: number;
}

/** 统计用例数量与特殊前置（时钟/幂等键/If-Match）。 */
export function summarizeAuthFamilyCases(
  cases: readonly AuthFamilyCase[] = buildAuthFamilyCases(),
): AuthFamilyCaseSummary {
  const byGroup = {
    auth: 0,
    session: 0,
    passkey: 0,
    invite: 0,
    recovery: 0,
    family: 0,
    preferences: 0,
  } satisfies Record<AuthCaseGroup, number>;
  let requiresClock = 0;
  let requiresIdempotencyKey = 0;
  let requiresIfMatch = 0;
  for (const testCase of cases) {
    byGroup[testCase.group] += 1;
    if (testCase.expectations.notes?.includes('时钟')) requiresClock += 1;
    if (testCase.request.requiredHeaders?.includes('idempotency-key')) requiresIdempotencyKey += 1;
    if (testCase.request.requiredHeaders?.includes('if-match')) requiresIfMatch += 1;
  }
  return { total: cases.length, byGroup, requiresClock, requiresIdempotencyKey, requiresIfMatch };
}
