import type { FastifyInstance } from 'fastify';
import {
  AddPasskeyBeginRequest,
  AddPasskeyFinishRequest,
  ChangePasswordRequest,
  CreateFamilyRequest,
  CreateInvitationRequest,
  DeletePasskeyQuery,
  EmptyRequest,
  OwnershipTransferRequest,
  PasskeyIdParams,
  InvitationIdParams,
  InvitationListQuery,
  MemberIdParams,
  PatchFamilyRequest,
  PatchMemberRequest,
  PatchPreferencesRequest,
  OpsRecoveryConsumeRequest,
  RenamePasskeyRequest,
  StepUpFinishRequest,
  TransferOwnerRequest,
  RegisterBeginRequest,
  RegisterFinishRequest,
  InviteAcceptRequest,
  PasskeyBeginRequest,
  PasskeyFinishRequest,
  PasswordLoginRequest,
  ProfilePatchRequest,
  RecoveryChangeRequest,
  RecoveryPasskeyBeginRequest,
  RevokeAllSessionsRequest,
  RotateRecoveryCodesRequest,
  InviteTokenParams,
  SessionIdParams,
} from '@guiwei/shared';

import { resolveClientIp } from '../plugins/client-ip.js';
import { parseIfMatchVersion } from '../plugins/etag.js';
import { HttpError } from '../plugins/errors.js';
import { defineRoute, type RouteContext } from '../plugins/validation.js';
import {
  AuthFamilyError as AuthFamilyErrorClass,
  buildClearSessionCookie,
  buildSessionCookie,
  type AuthenticatedSession,
} from '@guiwei/backend';

/**
 * 认证与家庭域路由（data-and-api §7.1–7.2）。
 *
 * 职责：把 HTTP 请求/响应映射到 {@link AuthService}/{@link FamilyService}；请求体由共享 Zod schema
 * 校验（严格对象），Cookie 在响应头设置（`__Host-` 前缀、Secure/HttpOnly/SameSite=Lax），
 * 领域错误经统一错误处理器映射为 Problem+JSON。
 *
 * 边界：路由只做参数/权限标签/响应组装，不写 SQL；`GET /auth/session` 与 `POST /family` 使用
 * `authenticated` 标签（允许尚未创建家庭的注册会话），其余家庭端点要求成员作用域。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §7.1–7.2、§6.3（幂等）；
 * `docs/architecture/backend/auth-and-security.md` §6（会话与 Cookie）。
 */

/** 当前会话（路由已按 auth 标签保证非空）。 */
export function currentSession(context: RouteContext): AuthenticatedSession {
  const session = context.session;
  if (session === undefined) {
    throw new AuthFamilyErrorClass('AUTH_REQUIRED', '需要先登录');
  }
  return {
    sessionId: session.sessionId,
    userId: session.userId,
    familyId: session.scope?.familyId ?? null,
    memberId: session.scope?.memberId ?? null,
    role: session.scope?.role ?? null,
    authMethod: session.authMethod ?? null,
    stepUpAt: session.stepUpAt ?? null,
    stepUpMethod: session.stepUpMethod ?? null,
  };
}

/** 请求元信息。 */
export function requestMeta(context: RouteContext): { ip?: string; userAgent?: string; requestId: string } {
  return {
    ip: resolveClientIp(context.request),
    userAgent: context.request.headers['user-agent'],
    requestId: context.request.id,
  };
}

/** 设置会话 Cookie 并返回会话响应（token 不进响应体）。 */
export async function respondWithSession(
  context: RouteContext,
  created: { sessionId: string; userId: string; token: string; expiresAt: Date },
  recoveryCodes?: string[],
  clear = false,
): Promise<Record<string, unknown>> {
  const cookieOptions = { secure: context.deps.config.session.cookieSecure };
  context.reply.header(
    'set-cookie',
    clear ? buildClearSessionCookie(cookieOptions) : buildSessionCookie(created.token, created.expiresAt, cookieOptions),
  );
  const body = await context.deps.auth.describeSessionById(created.sessionId, created.userId);
  if (recoveryCodes !== undefined) {
    return { ...body, recoveryCodes };
  }
  return body;
}

/**
 * 注册认证与家庭域路由。
 *
 * @param app Fastify 实例与注入的 API 依赖。
 */
export function registerAuthFamilyRoutes(app: FastifyInstance): void {
  // ---------- 认证：注册 / Passkey / 密码 / 恢复码 ----------
  defineRoute(app, {
    method: 'POST',
    path: '/auth/register/begin',
    operation: 'auth.register.begin',
    auth: 'public',
    body: RegisterBeginRequest,
    rateLimit: { limit: 10, windowMs: 60_000 },
    handler: async ({ input, deps }) =>
      deps.auth.beginRegistration(input.body as never),
  });

  defineRoute(app, {
    method: 'POST',
    path: '/auth/register/finish',
    operation: 'auth.register.finish',
    auth: 'public',
    body: RegisterFinishRequest,
    rateLimit: { limit: 10, windowMs: 60_000 },
    handler: async (context) => {
      const result = await context.deps.auth.finishRegistration(
        context.input.body as never,
        requestMeta(context),
      );
      return respondWithSession(context, result.session, result.recoveryCodes);
    },
  });

  defineRoute(app, {
    method: 'POST',
    path: '/auth/invite/:token/accept',
    operation: 'auth.invite.accept',
    // 公开端点：新用户走 Passkey 注册；已登录无家庭用户可直接用会话身份加入（不再要求密码）。
    auth: 'optional',
    params: InviteTokenParams,
    body: InviteAcceptRequest,
    // 恢复码明文只在首次响应返回一次，不得进入幂等响应缓存（idempotency_keys，24h）。
    // 重放返回脱敏后的首次响应：不含 recoveryCodes；客户端按“已发放”处理，可用账号安全页轮换。
    idempotency: { redactResponseFields: ['recoveryCodes'] },
    // 已有用户以“登录标识+密码”加入家庭是公开在线口令入口：HTTP 层 5 次/分/IP（DB 层由
    // AuthThrottle 做账号/账号+IP/IP 三维失败计数与递增锁定），与密码登录同级。
    rateLimit: { limit: 5, windowMs: 60_000 },
    handler: async (context) => {
      const result = await context.deps.auth.acceptInvitation(
        (context.input.params as { token: string }).token,
        context.input.body as never,
        requestMeta(context),
        context.session === undefined ? undefined : { userId: context.session.userId },
      );
      return respondWithSession(context, result.session, result.recoveryCodes);
    },
  });

  defineRoute(app, {
    method: 'GET',
    path: '/auth/invite/:token',
    operation: 'auth.invite.preview',
    auth: 'public',
    params: InviteTokenParams,
    // 公开预览按 IP 限流，避免用任意 token 探测邀请状态。
    rateLimit: { limit: 30, windowMs: 60_000 },
    handler: async ({ input, deps }) =>
      deps.family.previewInvitation((input.params as { token: string }).token),
  });

  defineRoute(app, {
    method: 'POST',
    path: '/auth/passkey/begin',
    operation: 'auth.passkey.begin',
    auth: 'public',
    body: PasskeyBeginRequest,
    rateLimit: { limit: 10, windowMs: 60_000 },
    handler: async (context) =>
      context.deps.auth.beginPasskeyLogin(context.input.body as never, requestMeta(context)),
  });

  defineRoute(app, {
    method: 'POST',
    path: '/auth/passkey/finish',
    operation: 'auth.passkey.finish',
    auth: 'public',
    body: PasskeyFinishRequest,
    rateLimit: { limit: 10, windowMs: 60_000 },
    handler: async (context) => {
      const result = await context.deps.auth.finishPasskeyLogin(
        context.input.body as never,
        requestMeta(context),
      );
      return respondWithSession(context, result.session);
    },
  });

  defineRoute(app, {
    method: 'POST',
    path: '/auth/login/password',
    operation: 'auth.login.password',
    auth: 'public',
    body: PasswordLoginRequest,
    rateLimit: { limit: 10, windowMs: 60_000 },
    handler: async (context) => {
      const result = await context.deps.auth.passwordLogin(
        context.input.body as never,
        requestMeta(context),
      );
      return respondWithSession(context, result.session);
    },
  });

  defineRoute(app, {
    method: 'POST',
    path: '/auth/recovery/change',
    operation: 'auth.recovery.change',
    auth: 'public',
    body: RecoveryChangeRequest,
    idempotency: true,
    rateLimit: { limit: 5, windowMs: 3_600_000 },
    handler: async (context) => {
      const result = await context.deps.auth.changeByRecovery(
        context.input.body as never,
        requestMeta(context),
      );
      return respondWithSession(context, result.session);
    },
  });

  defineRoute(app, {
    method: 'POST',
    path: '/auth/recovery/passkey/begin',
    operation: 'auth.recovery.passkey.begin',
    auth: 'public',
    body: RecoveryPasskeyBeginRequest,
    rateLimit: { limit: 5, windowMs: 3_600_000 },
    handler: async (context) =>
      context.deps.auth.beginRecoveryPasskey(
        context.input.body as { loginId: string; recoveryCode: string },
        requestMeta(context),
      ),
  });
  defineRoute(app, {
    method: 'POST',
    path: '/auth/password/change',
    operation: 'auth.password.change',
    auth: 'authenticated',
    body: ChangePasswordRequest,
    rateLimit: { limit: 5, windowMs: 60_000 },
    handler: async (context) => {
      const rotated = await context.deps.auth.changePassword(
        context.input.body as never,
        currentSession(context),
        requestMeta(context),
      );
      context.reply
        .header(
          'set-cookie',
          buildSessionCookie(rotated.token, rotated.expiresAt, {
            secure: context.deps.config.session.cookieSecure,
          }),
        )
        .code(204)
        .send();
    },
  });

  defineRoute(app, {
    method: 'PATCH',
    path: '/auth/profile',
    operation: 'auth.profile.update',
    auth: 'authenticated',
    body: ProfilePatchRequest,
    rateLimit: { limit: 20, windowMs: 60_000 },
    handler: async (context) =>
      context.deps.auth.updateProfile(
        currentSession(context),
        context.input.body as ProfilePatchRequest,
        requestMeta(context),
      ),
  });

  defineRoute(app, {
    method: 'GET',
    path: '/auth/account',
    operation: 'auth.account.get',
    auth: 'authenticated',
    handler: async (context) => context.deps.auth.describeAccount(currentSession(context)),
  });

  defineRoute(app, {
    method: 'POST',
    path: '/auth/step-up/begin',
    operation: 'auth.stepUp.begin',
    auth: 'authenticated',
    rateLimit: { limit: 10, windowMs: 60_000 },
    handler: async (context) => context.deps.auth.beginStepUp(currentSession(context)),
  });

  defineRoute(app, {
    method: 'POST',
    path: '/auth/step-up/finish',
    operation: 'auth.stepUp.finish',
    auth: 'authenticated',
    body: StepUpFinishRequest,
    rateLimit: { limit: 10, windowMs: 60_000 },
    handler: async (context) =>
      context.deps.auth.finishStepUp(
        context.input.body as never,
        currentSession(context),
        requestMeta(context),
      ),
  });

  defineRoute(app, {
    method: 'POST',
    path: '/auth/passkeys/begin',
    operation: 'auth.passkeys.addBegin',
    auth: 'authenticated',
    body: AddPasskeyBeginRequest,
    rateLimit: { limit: 10, windowMs: 60_000 },
    handler: async (context) =>
      context.deps.auth.beginAddPasskey(
        context.input.body as never,
        currentSession(context),
        requestMeta(context),
      ),
  });

  defineRoute(app, {
    method: 'POST',
    path: '/auth/passkeys/finish',
    operation: 'auth.passkeys.addFinish',
    auth: 'authenticated',
    body: AddPasskeyFinishRequest,
    rateLimit: { limit: 10, windowMs: 60_000 },
    handler: async (context) =>
      context.deps.auth.finishAddPasskey(
        context.input.body as never,
        currentSession(context),
        requestMeta(context),
      ),
  });

  defineRoute(app, {
    method: 'PATCH',
    path: '/auth/passkeys/:id',
    operation: 'auth.passkeys.rename',
    auth: 'authenticated',
    params: PasskeyIdParams,
    body: RenamePasskeyRequest,
    rateLimit: { limit: 20, windowMs: 60_000 },
    handler: async (context) =>
      context.deps.auth.renamePasskey(
        (context.input.params as { id: string }).id,
        (context.input.body as { label: string }).label,
        currentSession(context),
        requestMeta(context),
      ),
  });

  defineRoute(app, {
    method: 'POST',
    path: '/auth/recovery/ops/consume',
    operation: 'auth.recovery.ops.consume',
    auth: 'public',
    body: OpsRecoveryConsumeRequest,
    idempotency: true,
    rateLimit: { limit: 5, windowMs: 3_600_000 },
    handler: async (context) => {
      const result = await context.deps.auth.consumeOpsRecovery(
        context.input.body as never,
        requestMeta(context),
      );
      return respondWithSession(context, result.session);
    },
  });

  defineRoute(app, {
    method: 'GET',
    path: '/auth/passkeys',
    operation: 'auth.passkeys.list',
    auth: 'authenticated',
    handler: async (context) => context.deps.auth.listPasskeys(currentSession(context)),
  });

  defineRoute(app, {
    method: 'DELETE',
    path: '/auth/passkeys/:id',
    operation: 'auth.passkeys.revoke',
    auth: 'authenticated',
    params: PasskeyIdParams,
    query: DeletePasskeyQuery,
    rateLimit: { limit: 10, windowMs: 60_000 },
    handler: async (context) => {
      await context.deps.auth.revokePasskey(
        (context.input.params as { id: string }).id,
        context.input.query as never,
        currentSession(context),
        requestMeta(context),
      );
      context.reply.code(204).send();
    },
  });

  defineRoute(app, {
    method: 'POST',
    path: '/auth/sessions/revoke-all',
    operation: 'auth.sessions.revokeAll',
    auth: 'authenticated',
    body: RevokeAllSessionsRequest,
    rateLimit: { limit: 5, windowMs: 60_000 },
    handler: async (context) =>
      context.deps.auth.revokeAllSessions(
        context.input.body as never,
        currentSession(context),
        requestMeta(context),
      ),
  });

  defineRoute(app, {
    method: 'POST',
    path: '/auth/recovery-codes/rotate',
    operation: 'auth.recoveryCodes.rotateVerified',
    auth: 'authenticated',
    body: RotateRecoveryCodesRequest,
    rateLimit: { limit: 5, windowMs: 60_000 },
    handler: async (context) =>
      context.deps.auth.rotateRecoveryCodesVerified(
        context.input.body as never,
        currentSession(context),
        requestMeta(context),
      ),
  });

  defineRoute(app, {
    method: 'GET',
    path: '/auth/session',
    operation: 'auth.session.get',
    auth: 'authenticated',
    handler: async (context) => context.deps.auth.describeSession(currentSession(context)),
  });

  defineRoute(app, {
    method: 'GET',
    path: '/auth/sessions',
    operation: 'auth.sessions.list',
    auth: 'authenticated',
    handler: async (context) => {
      const session = currentSession(context);
      return context.deps.auth.listSessions(session.sessionId, session.userId);
    },
  });

  defineRoute(app, {
    method: 'DELETE',
    path: '/auth/sessions/:id',
    operation: 'auth.sessions.revoke',
    auth: 'authenticated',
    params: SessionIdParams,
    handler: async (context) => {
      const session = currentSession(context);
      await context.deps.auth.revokeSession(
        (context.input.params as { id: string }).id,
        session.userId,
      );
      context.reply.code(204).send();
    },
  });

  defineRoute(app, {
    method: 'POST',
    path: '/auth/logout',
    operation: 'auth.logout',
    auth: 'authenticated',
    handler: async (context) => {
      await context.deps.auth.logout(currentSession(context));
      context.reply
        .header('set-cookie', buildClearSessionCookie({ secure: context.deps.config.session.cookieSecure }))
        .code(204)
        .send();
    },
  });

  // ---------- 家庭、成员、邀请与偏好 ----------
  defineRoute(app, {
    method: 'POST',
    path: '/family',
    operation: 'family.create',
    auth: 'authenticated',
    body: CreateFamilyRequest,
    successStatus: 201,
    idempotency: true,
    handler: async (context) =>
      context.deps.family.createFamily(
        currentSession(context),
        context.input.body as never,
        requestMeta(context),
      ),
  });

  defineRoute(app, {
    method: 'GET',
    path: '/family',
    operation: 'family.get',
    auth: 'member',
    handler: async (context) => context.deps.family.getFamily(currentSession(context)),
  });

  defineRoute(app, {
    method: 'PATCH',
    path: '/family',
    operation: 'family.patch',
    auth: 'admin',
    body: PatchFamilyRequest,
    handler: async (context) => {
      const expectedVersion = requireIfMatchVersion(context.request.headers['if-match']);
      return context.deps.family.patchFamily(
        currentSession(context),
        context.input.body as never,
        expectedVersion,
        requestMeta(context),
      );
    },
  });

  defineRoute(app, {
    method: 'GET',
    path: '/family/members',
    operation: 'family.members.list',
    auth: 'member',
    handler: async (context) => context.deps.family.listMembers(currentSession(context)),
  });

  defineRoute(app, {
    method: 'PATCH',
    path: '/family/members/:id',
    operation: 'family.members.patch',
    auth: 'admin',
    params: MemberIdParams,
    body: PatchMemberRequest,
    handler: async (context) =>
      context.deps.family.patchMember(
        currentSession(context),
        (context.input.params as { id: string }).id,
        context.input.body as never,
        requestMeta(context),
      ),
  });

  defineRoute(app, {
    method: 'DELETE',
    path: '/family/members/:id',
    operation: 'family.members.remove',
    auth: 'admin',
    params: MemberIdParams,
    handler: async (context) => {
      await context.deps.family.removeMember(
        currentSession(context),
        (context.input.params as { id: string }).id,
        requestMeta(context),
      );
      context.reply.code(204).send();
    },
  });

  defineRoute(app, {
    method: 'POST',
    path: '/family/invitations',
    operation: 'family.invitations.create',
    auth: 'admin',
    body: CreateInvitationRequest,
    successStatus: 201,
    // 邀请创建同时限制来源 IP 与会话，避免管理员账号被盗后批量生成邀请。
    rateLimit: { limit: 10, windowMs: 60_000, dimensions: 'ip+session' },
    handler: async (context) =>
      context.deps.family.createInvitation(
        currentSession(context),
        context.input.body as never,
        requestMeta(context),
      ),
  });

  defineRoute(app, {
    method: 'GET',
    path: '/family/invitations',
    operation: 'family.invitations.list',
    auth: 'admin',
    // 默认只返回待处理邀请；「全部记录」显式传 status=all，避免历史记录永久出现在页面上。
    query: InvitationListQuery,
    handler: async (context) =>
      context.deps.family.listInvitations(
        currentSession(context),
        context.input.query as InvitationListQuery,
      ),
  });

  defineRoute(app, {
    method: 'DELETE',
    path: '/family/invitations/:id',
    operation: 'family.invitations.revoke',
    auth: 'admin',
    params: InvitationIdParams,
    handler: async (context) => {
      await context.deps.family.revokeInvitation(
        currentSession(context),
        (context.input.params as { id: string }).id,
        requestMeta(context),
      );
      context.reply.code(204).send();
    },
  });

  defineRoute(app, {
    method: 'POST',
    path: '/family/leave',
    operation: 'family.leave',
    auth: 'member',
    body: EmptyRequest,
    rateLimit: { limit: 5, windowMs: 60_000 },
    handler: async (context) => {
      await context.deps.family.leaveFamily(currentSession(context), requestMeta(context));
      context.reply
        .header('set-cookie', buildClearSessionCookie({ secure: context.deps.config.session.cookieSecure }))
        .code(204)
        .send();
    },
  });

  defineRoute(app, {
    method: 'POST',
    path: '/family/ownership-transfer',
    operation: 'family.ownership.transfer',
    auth: 'owner',
    body: OwnershipTransferRequest,
    idempotency: true,
    handler: async (context) => {
      await context.deps.family.transferOwnership(
        currentSession(context),
        (context.input.body as { targetMemberId: string }).targetMemberId,
        requestMeta(context),
      );
      context.reply.code(204).send();
    },
  });

  defineRoute(app, {
    method: 'POST',
    path: '/family/transfer-owner',
    operation: 'family.owner.transfer',
    auth: 'owner',
    body: TransferOwnerRequest,
    handler: async (context) => {
      await context.deps.family.transferOwnership(
        currentSession(context),
        (context.input.body as { memberId: string }).memberId,
        requestMeta(context),
      );
      context.reply.code(204).send();
    },
  });

  defineRoute(app, {
    method: 'POST',
    path: '/family/deletion-request',
    operation: 'family.deletion.request',
    auth: 'owner',
    handler: async (context) =>
      context.deps.family.requestDeletion(currentSession(context), requestMeta(context)),
  });

  defineRoute(app, {
    method: 'DELETE',
    path: '/family/deletion-request',
    operation: 'family.deletion.cancel',
    auth: 'owner',
    handler: async (context) => {
      await context.deps.family.cancelDeletion(currentSession(context), requestMeta(context));
      context.reply.code(204).send();
    },
  });

  defineRoute(app, {
    method: 'GET',
    path: '/me/preferences',
    operation: 'me.preferences.get',
    auth: 'authenticated',
    handler: async (context) => context.deps.family.getPreferences(currentSession(context)),
  });

  defineRoute(app, {
    method: 'PATCH',
    path: '/me/preferences',
    operation: 'me.preferences.patch',
    auth: 'authenticated',
    body: PatchPreferencesRequest,
    handler: async (context) =>
      context.deps.family.patchPreferences(
        currentSession(context),
        context.input.body as never,
        requestMeta(context),
      ),
  });
}

/**
 * 解析版本化写操作的 If-Match（§6.4）：缺失或格式非法 → 428 PRECONDITION_REQUIRED。
 *
 * @param raw If-Match 头。
 * @returns 家庭当前应匹配的版本号。
 */
export function requireIfMatchVersion(raw: string | string[] | undefined): number {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (value === undefined) {
    throw new HttpError('PRECONDITION_REQUIRED', '写操作必须携带 If-Match 版本头');
  }
  const version = parseIfMatchVersion(value);
  if (version !== null) {
    return version;
  }
  // 兼容客户端直接发送整数版本（历史契约写法），仍要求为正整数。
  const plain = value.trim();
  if (/^\d+$/u.test(plain)) {
    const parsed = Number.parseInt(plain, 10);
    if (parsed > 0) return parsed;
  }
  throw new HttpError('PRECONDITION_REQUIRED', 'If-Match 头格式非法（应为整数版本号）');
}

/** 解析 If-Match（必须是整数家庭版本；缺失/非法 422，供其他域复用）。 */
export function parseIfMatch(raw: string | string[] | undefined): number {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (value === undefined) {
    throw new AuthFamilyErrorClass('VALIDATION_FAILED', '缺少 If-Match 头（家庭版本）');
  }
  const parsed = Number.parseInt(value.replace(/^W\//u, '').replace(/"/gu, ''), 10);
  if (!Number.isInteger(parsed) || parsed < 1) {
    throw new AuthFamilyErrorClass('VALIDATION_FAILED', 'If-Match 头格式非法（应为家庭版本整数）');
  }
  return parsed;
}


