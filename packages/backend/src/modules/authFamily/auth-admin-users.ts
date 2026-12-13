/**
 * 管理端用户管理（家庭 owner 直接维护两人/小家庭账号）。
 *
 * 职责（owner-only；路由标签与事务内双重校验）：
 * - `listAdminUsers`：家庭账号目录（用户名/展示名/角色/状态/最近登录/加入时间），供管理台人员表消费；
 * - `createAdminUser`：一次事务创建账号（Argon2id 密码）+ 家庭成员关系，并写审计；
 * - `changeAdminUsername`：账号级用户名修正（保存即生效、不影响现有会话、唯一性 409、写审计）；
 * - `resetAdminUserPassword`：管理员直接设置新密码（不需要旧密码），同事务吊销该用户其它会话并写审计。
 *
 * 边界：不提供删除用户（账号保留，移除家庭成员仍走家庭治理端点）；不回传密码明文/哈希/凭据；
 * 用户名与显示名只从入参规范化后写入；密码只在内存中参与哈希，不进入日志、审计与响应。
 *
 * 依赖方向：认证域仓储（包括 `repository-admin-users`）+ `AuthServiceCore`；
 * 不依赖 HTTP/Fastify，不反向依赖管理台模块。
 *
 * 关键不变量：
 * - 目标是「当前家庭的有效成员」才可操作，跨家庭统一 404（不泄露存在性）；
 * - 用户名唯一冲突由数据库唯一索引裁决，服务层把 23505 统一映射为 409；
 * - 改密码时若目标是操作者本人，保留当前会话，吊销其余会话；目标是他人时吊销其全部会话；
 * - 所有写操作在单一系统事务内完成「业务写 + 审计」，审计失败不提交。
 */
import { hash as argon2Hash } from '@node-rs/argon2';
import type {
  AdminPasswordPatch,
  AdminUser,
  AdminUsernamePatch,
  AdminUsersQuery,
  CreateAdminUserRequest,
} from '@guiwei/shared';

import { AuthFamilyError, domainConflict, loginIdTaken, resourceNotFound, roleForbidden } from './errors.js';
import { EVENTS } from './events.js';
import { notifyAccountPasswordReset } from '../notify/event-notifier.js';
import {
  findUserByLoginId,
  insertAuditLog,
  insertMember,
  insertUser,
  revokeUserSessions,
  updateUserLoginId,
  upsertPassword,
} from './repository.js';
import {
  findFamilyAccount,
  listFamilyAccounts,
  toAdminUserRole,
  type AdminUserRow,
} from './repository-admin-users.js';
import { assertPasswordPolicy } from './auth-password-policy.js';
import { PASSWORD_HASH_OPTIONS, isUniqueViolation } from './support.js';
import { generateUserHandle, newId, type AuthenticatedSession, type RequestMeta } from './types.js';
import { AuthServiceCore } from './auth-core.js';

/** 家庭角色 → 新成员可授予角色（owner 只能通过所有权转移变更，不在此列）。 */
type GrantableRole = 'admin' | 'editor' | 'viewer';

/** owner 会话上下文（家庭作用域校验后的最小字段集）。 */
interface OwnerContext {
  readonly familyId: string;
  readonly actorUserId: string;
  readonly sessionId: string;
}

/**
 * 构造带字段级信息的 422 错误（管理台据此把原因定位到具体输入框）。
 *
 * @param path 字段路径（displayName/loginId/password）。
 * @param message 面向用户的原因。
 * @returns 领域错误（Problem `errors` 扩展由 API 错误映射透传）。
 */
function validationError(path: string, message: string): AuthFamilyError {
  return new AuthFamilyError('VALIDATION_FAILED', message, undefined, {
    errors: [{ path, message }],
  });
}

/**
 * 规范化并校验用户名（3–40 字符且不含空白）。
 *
 * @param raw 入参原始用户名。
 * @returns 去首尾空白后的用户名。
 * @throws {@link AuthFamilyError} `VALIDATION_FAILED`（含 `loginId` 字段错误）。
 */
function normalizeLoginId(raw: string): string {
  const loginId = raw.trim();
  if (loginId.length < 3 || loginId.length > 40) {
    throw validationError('loginId', '用户名需 3–40 个字符');
  }
  if (/\s/u.test(loginId)) {
    throw validationError('loginId', '用户名不能包含空格');
  }
  return loginId;
}

/**
 * 规范化并校验展示名（1–40 字符，去首尾空白）。
 *
 * @param raw 入参原始展示名。
 * @returns 去首尾空白后的展示名。
 * @throws {@link AuthFamilyError} `VALIDATION_FAILED`（含 `displayName` 字段错误）。
 */
function normalizeDisplayName(raw: string): string {
  const displayName = raw.trim();
  if (displayName.length < 1 || displayName.length > 40) {
    throw validationError('displayName', '显示名需 1–40 个字符');
  }
  return displayName;
}

/**
 * 断言密码满足系统统一强度策略，并把原因归到 `password` 字段。
 *
 * @param password 新密码明文（只在内存中使用）。
 * @throws {@link AuthFamilyError} `VALIDATION_FAILED`（含 `password` 字段错误）。
 */
function assertAdminPassword(password: string): void {
  try {
    assertPasswordPolicy(password);
  } catch (error) {
    if (error instanceof AuthFamilyError && error.code === 'VALIDATION_FAILED') {
      throw validationError('password', error.detail);
    }
    throw error;
  }
}

/**
 * 目录行 → API DTO。
 *
 * @param row 目录行。
 * @param selfUserId 当前请求者用户 id（用于 `isSelf`）。
 * @returns 管理端用户 DTO（不含任何凭据）。
 */
export function toAdminUser(row: AdminUserRow, selfUserId: string): AdminUser {
  return {
    id: row.user_id,
    memberId: row.member_id,
    displayName: row.display_name,
    loginId: row.login_id,
    role: toAdminUserRole(row.role),
    status: row.status,
    lastLoginAt: row.last_login_at === null ? null : row.last_login_at.toISOString(),
    createdAt: row.created_at.toISOString(),
    joinedAt: row.joined_at.toISOString(),
    isSelf: row.user_id === selfUserId,
  };
}

/**
 * 管理端用户职责（mixin 组合进 `AuthService`）。
 */
export class AdminUserAuthMethods extends AuthServiceCore {
  /**
   * 家庭账号目录（owner 只读）。
   *
   * @param session 当前会话（必须为 owner 且带家庭作用域）。
   * @param query 可选模糊词（匹配展示名或用户名）。
   * @returns 按加入时间升序的用户 DTO 列表；不包含密码/凭据。
   * @throws {@link AuthFamilyError} `FORBIDDEN`：非 owner 或缺少家庭作用域。
   */
  async listAdminUsers(
    session: AuthenticatedSession,
    query: AdminUsersQuery,
  ): Promise<{ items: AdminUser[] }> {
    const context = this.ownerContext(session);
    const rows = await listFamilyAccounts(this.executor(), context.familyId, {
      q: query.q,
    });
    return { items: rows.map((row) => toAdminUser(row, session.userId)) };
  }

  /**
   * 添加用户：创建账号（直接设置密码）+ 加入当前家庭（单事务 + 审计）。
   *
   * @param session 当前会话（owner）。
   * @param input 展示名/用户名/密码/角色。
   * @param meta 请求元信息（审计/链路/来源）。
   * @returns 新用户 DTO。
   * @throws {@link AuthFamilyError} `FORBIDDEN` 非 owner；`CONFLICT` 用户名已占用；
   * `VALIDATION_FAILED` 用户名/显示名/密码不合法（含字段级错误）。
   */
  async createAdminUser(
    session: AuthenticatedSession,
    input: CreateAdminUserRequest,
    meta: RequestMeta,
  ): Promise<{ user: AdminUser }> {
    const context = this.ownerContext(session);
    const displayName = normalizeDisplayName(input.displayName);
    const loginId = normalizeLoginId(input.loginId);
    assertAdminPassword(input.password);
    // Argon2id 慢哈希在事务外完成，避免长事务占用连接。
    const passwordHash = await argon2Hash(input.password, PASSWORD_HASH_OPTIONS);
    const now = this.clock();
    const role: GrantableRole = input.role;
    try {
      return await this.uow.runSystem(
        { requestId: meta.requestId ?? 'admin:user:create' },
        async (tx) => {
          const userId = newId();
          await insertUser(tx, {
            id: userId,
            loginId,
            displayName,
            webauthnUserHandle: generateUserHandle(),
          });
          await upsertPassword(tx, userId, passwordHash, now);
          await insertMember(tx, {
            id: newId(),
            familyId: context.familyId,
            userId,
            role,
            aiEnabled: false,
            now,
          });
          await insertAuditLog(
            tx,
            {
              familyId: context.familyId,
              actorUserId: context.actorUserId,
              sessionId: context.sessionId,
              action: EVENTS.ADMIN_USER_CREATED,
              entityType: 'user',
              entityId: userId,
              summary: { loginId, displayName, role },
              requestId: meta.requestId,
              ip: meta.ip,
              userAgent: meta.userAgent,
            },
            now,
          );
          const row = await findFamilyAccount(tx, context.familyId, userId);
          if (row === null) {
            // 事务内刚写入的账号必然可回读；缺失视为实现缺陷，由错误处理器记录。
            throw new Error('创建用户后回读失败');
          }
          return { user: toAdminUser(row, session.userId) };
        },
      );
    } catch (error) {
      // 并发同名注册/添加：唯一索引是权威裁决，不泄露冲突账号信息。
      // 可恢复提示：同名账号可能只是尚未加入本家庭，客户端应引导改用「邀请已有账号」而不是反复重试。
      if (isUniqueViolation(error)) {
        throw loginIdTaken();
      }
      throw error;
    }
  }

  /**
   * 改用户名（账号级修正；保存即生效，不影响现有会话）。
   *
   * @param session 当前会话（owner）。
   * @param userId 目标用户 id（必须是当前家庭有效成员）。
   * @param input 新用户名。
   * @param meta 请求元信息（审计）。
   * @returns 更新后的用户 DTO；用户名与当前值相同时为幂等空操作（不写审计）。
   * @throws {@link AuthFamilyError} `FORBIDDEN` 非 owner；`NOT_FOUND` 目标不在家庭；
   * `CONFLICT` 用户名已被占用；`VALIDATION_FAILED` 用户名不合法（含字段级错误）。
   */
  async changeAdminUsername(
    session: AuthenticatedSession,
    userId: string,
    input: AdminUsernamePatch,
    meta: RequestMeta,
  ): Promise<{ user: AdminUser }> {
    const context = this.ownerContext(session);
    const loginId = normalizeLoginId(input.loginId);
    const target = await findFamilyAccount(this.executor(), context.familyId, userId);
    if (target === null) {
      throw resourceNotFound('这个人已不在家庭里');
    }
    if (target.login_id.toLowerCase() === loginId.toLowerCase()) {
      // 幂等：重复提交同一个新用户名不产生写入与重复审计。
      return { user: toAdminUser(target, session.userId) };
    }
    const existing = await findUserByLoginId(this.executor(), loginId);
    if (existing !== null && existing.id !== userId) {
      throw domainConflict('这个用户名已被使用');
    }
    const now = this.clock();
    try {
      return await this.uow.runSystem(
        { requestId: meta.requestId ?? 'admin:user:username' },
        async (tx) => {
          const updated = await updateUserLoginId(tx, userId, loginId, now);
          if (!updated) {
            throw resourceNotFound('这个人已不在家庭里');
          }
          await insertAuditLog(
            tx,
            {
              familyId: context.familyId,
              actorUserId: context.actorUserId,
              sessionId: context.sessionId,
              action: EVENTS.ADMIN_USER_USERNAME_CHANGED,
              entityType: 'user',
              entityId: userId,
              summary: { previousLoginId: target.login_id, loginId },
              requestId: meta.requestId,
              ip: meta.ip,
              userAgent: meta.userAgent,
            },
            now,
          );
          const row = await findFamilyAccount(tx, context.familyId, userId);
          if (row === null) {
            throw resourceNotFound('这个人已不在家庭里');
          }
          return { user: toAdminUser(row, session.userId) };
        },
      );
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw domainConflict('这个用户名已被使用');
      }
      throw error;
    }
  }

  /**
   * 改密码（管理员直接设置新密码；同事务吊销目标用户其它会话并写审计）。
   *
   * @param session 当前会话（owner）。
   * @param userId 目标用户 id（必须是当前家庭有效成员）。
   * @param input 新密码（不要求旧密码）。
   * @param meta 请求元信息（审计）。
   * @returns 被吊销的会话数量（操作者本人改自己的密码时保留当前会话）。
   * @throws {@link AuthFamilyError} `FORBIDDEN` 非 owner；`NOT_FOUND` 目标不在家庭；
   * `VALIDATION_FAILED` 密码不满足统一强度策略（含字段级错误）。
   */
  async resetAdminUserPassword(
    session: AuthenticatedSession,
    userId: string,
    input: AdminPasswordPatch,
    meta: RequestMeta,
  ): Promise<{ sessionsRevoked: number }> {
    const context = this.ownerContext(session);
    const target = await findFamilyAccount(this.executor(), context.familyId, userId);
    if (target === null) {
      throw resourceNotFound('这个人已不在家庭里');
    }
    assertAdminPassword(input.password);
    const passwordHash = await argon2Hash(input.password, PASSWORD_HASH_OPTIONS);
    const now = this.clock();
    return this.uow.runSystem(
      { requestId: meta.requestId ?? 'admin:user:password' },
      async (tx) => {
        // 事务内复核家庭成员关系：避免「检查后、写入前」被移除成员仍能改密（TOCTOU）。
        const current = await findFamilyAccount(tx, context.familyId, userId);
        if (current === null) {
          throw resourceNotFound('这个人已不在家庭里');
        }
        await upsertPassword(tx, userId, passwordHash, now);
        // 管理员本人改自己的密码时保留当前会话，避免把自己立刻登出；目标为他人时全部吊销。
        const keepSessionId = userId === session.userId ? session.sessionId : null;
        const sessionsRevoked = await revokeUserSessions(tx, userId, keepSessionId, now);
        await notifyAccountPasswordReset(tx, {
          familyId: context.familyId,
          memberId: current.member_id,
          requestKey: meta.requestId ?? 'admin:user:password',
        });
        await insertAuditLog(
          tx,
          {
            familyId: context.familyId,
            actorUserId: context.actorUserId,
            sessionId: context.sessionId,
            action: EVENTS.ADMIN_USER_PASSWORD_RESET,
            entityType: 'user',
            entityId: userId,
            summary: { sessionsRevoked, selfReset: userId === session.userId },
            requestId: meta.requestId,
            ip: meta.ip,
            userAgent: meta.userAgent,
          },
          now,
        );
        return { sessionsRevoked };
      },
    );
  }

  /**
   * 校验 owner 会话并取出家庭作用域。
   *
   * @param session 当前会话。
   * @returns owner 上下文。
   * @throws {@link AuthFamilyError} `FORBIDDEN`：缺少家庭作用域或不是 owner。
   */
  private ownerContext(session: AuthenticatedSession): OwnerContext {
    if (session.familyId === null || session.memberId === null) {
      throw roleForbidden('需要先加入家庭');
    }
    if (session.role !== 'owner') {
      throw roleForbidden('只有家庭所有者可以管理账号');
    }
    return {
      familyId: session.familyId,
      actorUserId: session.userId,
      sessionId: session.sessionId,
    };
  }
}
