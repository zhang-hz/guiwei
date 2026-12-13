import type { PatchMemberRequest } from '@guiwei/shared';

import {
  lastOwnerRequired,
  resourceNotFound,
  roleForbidden,
} from './errors.js';
import { EVENTS } from './events.js';
import {
  clearActiveFamilyForUser,
  deleteMember,
  findMemberById,
  findMemberByUser,
  insertAuditLog,
  listFamilyMembers,
  lockMember,
  revokeMemberSessions,
  updateMember,
} from './repository.js';
import { toApiRole } from './support.js';
import {
  deriveMemberColor,
  deriveMemberInitial,
  type AuthenticatedSession,
  type FamilyMemberRow,
  type RequestMeta,
} from './types.js';
import { FamilyServiceCore } from './family-core.js';
import { toMemberDto } from './family-dto.js';
import { notifyMemberLeft, notifyMemberRoleChanged } from '../notify/event-notifier.js';

/**
 * 家庭成员与角色（列表、PATCH 角色/AI 可用性/称呼、移除成员、成员查询）。
 *
 * 职责：管理权限校验、owner 不可降级/唯一 owner 约束、行锁并发安全与审计；
 * 角色实际变更/移除成员时同事务吊销目标成员会话；跨家庭成员统一 404。
 *
 * 边界：邀请与所有权转移见同目录职责文件。
 */
export class FamilyMemberMethods extends FamilyServiceCore {
  /** 成员列表（含展示名派生 initial/color 与 isSelf）。 */
  async listMembers(session: AuthenticatedSession): Promise<Record<string, unknown>> {
    const scope = this.scope(session);
    const rows = await listFamilyMembers(this.executor(), scope.familyId);
    return {
      items: rows.map((row) => ({
        id: row.id,
        userId: row.user_id,
        displayName: row.display_name,
        nickname: row.nickname,
        role: toApiRole(row.role),
        aiEnabled: row.ai_enabled,
        isSelf: row.user_id === session.userId,
        joinedAt: row.joined_at.toISOString(),
        initial: deriveMemberInitial(row.display_name),
        color: deriveMemberColor(row.display_name),
      })),
    };
  }

  /**
   * PATCH 成员（管理权限；owner 不在此授予，最后一个 owner 不可降级）。
   *
   * @param session 当前会话。
   * @param memberId 目标成员 id。
   * @param input 更新请求。
   * @param meta 请求元信息。
   * @returns 更新后成员 DTO。
   */
  async patchMember(
    session: AuthenticatedSession,
    memberId: string,
    input: PatchMemberRequest,
    meta: RequestMeta,
  ): Promise<Record<string, unknown>> {
    const scope = this.scope(session);
    if (scope.role !== 'owner' && scope.role !== 'admin') {
      throw roleForbidden();
    }
    const now = this.clock();
    return this.uow.run(this.uowScope(session), { requestId: meta.requestId ?? 'family:member:patch' }, async (tx) => {
      const target = await lockMember(tx, scope.familyId, memberId);
      if (target === null) {
        throw resourceNotFound('成员不存在');
      }
      if (target.role === 'owner' && scope.role !== 'owner') {
        throw roleForbidden('只有 owner 可以修改 owner');
      }
      if (input.role === 'admin' && scope.role !== 'owner') {
        throw roleForbidden('只有 owner 可以授予管理员');
      }
      if (target.role === 'owner' && input.role !== undefined) {
        throw lastOwnerRequired('owner 角色只能通过所有权转移变更，不能直接降级');
      }
      const updated = await updateMember(tx, {
        memberId,
        role: input.role,
        aiEnabled: input.aiEnabled,
        nickname: input.nickname,
        now,
      });
      // 角色变化属于撤权：同事务吊销目标成员在该家庭下的全部会话，避免降权后继续使用旧权限。
      const revokedSessions =
        input.role !== undefined && input.role !== target.role
          ? await revokeMemberSessions(tx, target.user_id, scope.familyId, now)
          : 0;
      const actions: Array<{ action: string; summary: Record<string, unknown> }> = [];
      if (input.role !== undefined) {
        actions.push({
          action: EVENTS.MEMBER_ROLE_CHANGED,
          summary: { from: target.role, to: updated.role, sessionsRevoked: revokedSessions },
        });
      }
      if (input.aiEnabled !== undefined) {
        actions.push({ action: EVENTS.MEMBER_AI_ACCESS_CHANGED, summary: { aiEnabled: updated.ai_enabled } });
      }
      if (input.nickname !== undefined) {
        actions.push({ action: EVENTS.MEMBER_NICKNAME_CHANGED, summary: { hasNickname: updated.nickname !== null } });
      }
      for (const item of actions) {
        await insertAuditLog(
          tx,
          {
            familyId: scope.familyId,
            actorUserId: session.userId,
            sessionId: session.sessionId,
            action: item.action,
            entityType: 'family_member',
            entityId: memberId,
            summary: item.summary,
            requestId: meta.requestId,
            ip: meta.ip,
            userAgent: meta.userAgent,
          },
          now,
        );
      }
      if (input.role !== undefined && input.role !== target.role) {
        await notifyMemberRoleChanged(tx, {
          familyId: scope.familyId,
          memberId,
          fromRole: target.role,
          toRole: updated.role,
        });
      }
      return { member: toMemberDto(updated, session.userId) };
    });
  }

  /** 移除成员（管理权限；owner 不可移除；admin 不能移除 admin/owner）。 */
  async removeMember(
    session: AuthenticatedSession,
    memberId: string,
    meta: RequestMeta,
  ): Promise<void> {
    const scope = this.scope(session);
    if (scope.role !== 'owner' && scope.role !== 'admin') {
      throw roleForbidden();
    }
    const now = this.clock();
    await this.uow.run(this.uowScope(session), { requestId: meta.requestId ?? 'family:member:remove' }, async (tx) => {
      const target = await lockMember(tx, scope.familyId, memberId);
      if (target === null) {
        throw resourceNotFound('成员不存在');
      }
      if (target.role === 'owner') {
        throw lastOwnerRequired('owner 不可直接移除，请先转移所有权');
      }
      if (target.role === 'admin' && scope.role !== 'owner') {
        throw roleForbidden('只有 owner 可以移除管理员');
      }
      await deleteMember(tx, memberId);
      // 安全：移除成员后立即吊销其在当前家庭下的全部会话（同事务，避免窗口期访问）。
      await revokeMemberSessions(tx, target.user_id, scope.familyId, now);
      await insertAuditLog(
        tx,
        {
          familyId: scope.familyId,
          actorUserId: session.userId,
          sessionId: session.sessionId,
          action: EVENTS.MEMBER_REMOVED,
          entityType: 'family_member',
          entityId: memberId,
          summary: { removedUserId: target.user_id },
          requestId: meta.requestId,
          ip: meta.ip,
          userAgent: meta.userAgent,
        },
        now,
      );
    });
  }

  /**
   * 家庭成员关系校验（供其他模块预留）。
   *
   * @param familyId 家庭 id。
   * @param userId 用户 id。
   * @returns 成员行；不存在返回 null。
   */
  async findMembership(familyId: string, userId: string): Promise<FamilyMemberRow | null> {
    return findMemberByUser(this.executor(), familyId, userId);
  }

  /**
   * 按 id 查成员（家庭内）。
   *
   * @param familyId 家庭 id。
   * @param memberId 成员 id。
   * @returns 成员行；跨家庭不存在返回 null。
   */
  async findMember(familyId: string, memberId: string): Promise<FamilyMemberRow | null> {
    return findMemberById(this.executor(), familyId, memberId);
  }

  /**
   * 退出当前家庭（成员历史保留、清空 activeFamily；owner 需先转移或注销）。
   *
   * @param session 当前会话。
   * @param meta 请求元信息（审计）。
   */
  async leaveFamily(session: AuthenticatedSession, meta: RequestMeta): Promise<void> {
    const scope = this.scope(session);
    if (scope.role === 'owner') {
      throw lastOwnerRequired('家庭 owner 需先转移所有权或注销家庭');
    }
    const now = this.clock();
    await this.uow.run(this.uowScope(session), { requestId: meta.requestId ?? 'family:leave' }, async (tx) => {
      const member = await lockMember(tx, scope.familyId, scope.memberId);
      if (member === null) {
        throw resourceNotFound('当前用户未加入家庭');
      }
      await deleteMember(tx, scope.memberId);
      await clearActiveFamilyForUser(tx, session.userId, now);
      await insertAuditLog(
        tx,
        {
          familyId: scope.familyId,
          actorUserId: session.userId,
          sessionId: session.sessionId,
          action: EVENTS.MEMBER_LEFT,
          entityType: 'family_member',
          entityId: scope.memberId,
          summary: { role: scope.role },
          requestId: meta.requestId,
          ip: meta.ip,
          userAgent: meta.userAgent,
        },
        now,
      );
      await notifyMemberLeft(tx, { familyId: scope.familyId, memberId: scope.memberId });
    });
  }
}
