import {
  domainConflict,
  resourceNotFound,
  roleForbidden,
  AuthFamilyError,
} from './errors.js';
import { EVENTS } from './events.js';
import {
  countOwners,
  insertAuditLog,
  lockFamily,
  lockMember,
  updateFamily,
  updateMember,
} from './repository.js';
import type { AuthenticatedSession, RequestMeta } from './types.js';
import { FamilyServiceCore } from './family-core.js';
import {
  notifyMemberRoleChanged,
  notifyOwnershipTransferred,
} from '../notify/event-notifier.js';

/**
 * 家庭所有权与注销（所有权转移、注销申请/取消）。
 *
 * 职责：转移在事务内锁目标成员并校验唯一 owner，更新成员角色与 `families.owner_user_id`；
 * 注销申请设置 30 天冷静期，取消恢复 active；均写审计。
 *
 * 边界：邀请/成员 CRUD 见同目录职责文件；冷静期到期执行由后续运维任务处理。
 */

/** 30 天注销冷静期（P1 边界端点；首版不渲染入口）。 */
const DELETION_COOL_OFF_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * 所有权与注销流程。
 */
export class FamilyOwnerMethods extends FamilyServiceCore {
  /** 所有权转移（仅 owner；事务内锁双方成员行并保证 owner 唯一）。 */
  async transferOwner(
    session: AuthenticatedSession,
    memberId: string,
    meta: RequestMeta,
  ): Promise<void> {
    const scope = this.scope(session);
    if (scope.role !== 'owner') {
      throw roleForbidden('只有 owner 可以转移所有权');
    }
    const now = this.clock();
    await this.uow.run(this.uowScope(session), { requestId: meta.requestId ?? 'family:owner:transfer' }, async (tx) => {
      const target = await lockMember(tx, scope.familyId, memberId);
      if (target === null) {
        throw resourceNotFound('成员不存在');
      }
      if (target.user_id === session.userId) {
        throw domainConflict('不能转移给自己');
      }
      const owners = await countOwners(tx, scope.familyId);
      if (owners !== 1) {
        throw domainConflict('家庭必须且只能有一个 owner');
      }
      await updateMember(tx, { memberId: target.id, role: 'owner', now });
      await updateMember(tx, { memberId: scope.memberId, role: 'admin', now });
      await updateFamily(tx, {
        familyId: scope.familyId,
        ownerUserId: target.user_id,
        now,
      });
      await insertAuditLog(
        tx,
        {
          familyId: scope.familyId,
          actorUserId: session.userId,
          sessionId: session.sessionId,
          action: EVENTS.OWNER_TRANSFERRED,
          entityType: 'family_member',
          entityId: target.id,
          summary: { newOwnerUserId: target.user_id },
          requestId: meta.requestId,
          ip: meta.ip,
          userAgent: meta.userAgent,
        },
        now,
      );
      await notifyOwnershipTransferred(tx, { familyId: scope.familyId, toMemberId: target.id });
      await notifyMemberRoleChanged(tx, {
        familyId: scope.familyId,
        memberId: target.id,
        fromRole: target.role,
        toRole: 'owner',
      });
      await notifyMemberRoleChanged(tx, {
        familyId: scope.familyId,
        memberId: scope.memberId,
        fromRole: 'owner',
        toRole: 'admin',
      });
    });
  }

  /**
   * 转移家庭所有权（新端点 `POST /family/ownership-transfer`；幂等、双审计、通知）。
   *
   * 语义：仅 owner；目标必须是本家庭其它有效成员；成功后目标升 owner、原 owner 降 admin。
   * 同一转移重放（家庭已是目标 owner 且调用者已降 admin）按成功返回，不重复写审计/通知。
   *
   * @param session 当前会话（owner）。
   * @param targetMemberId 目标成员 id。
   * @param meta 请求元信息（审计）。
   */
  async transferOwnership(
    session: AuthenticatedSession,
    targetMemberId: string,
    meta: RequestMeta,
  ): Promise<void> {
    const scope = this.scope(session);
    if (scope.role !== 'owner') {
      throw roleForbidden('只有 owner 可以转移所有权');
    }
    const now = this.clock();
    await this.uow.run(this.uowScope(session), { requestId: meta.requestId ?? 'family:owner:transfer' }, async (tx) => {
      const family = await lockFamily(tx, scope.familyId);
      if (family === null) {
        throw resourceNotFound('家庭不存在');
      }
      const caller = await lockMember(tx, scope.familyId, scope.memberId);
      if (caller === null) {
        throw resourceNotFound('当前成员不存在');
      }
      const target = await lockMember(tx, scope.familyId, targetMemberId);
      if (target === null) {
        throw resourceNotFound('目标成员不存在');
      }
      if (target.user_id === session.userId) {
        throw new AuthFamilyError('VALIDATION_FAILED', '不能将所有权转移给自己');
      }
      // 幂等重放：同一转移已生效（家庭 owner 已是目标、目标角色 owner、调用者当前角色 admin）时直接成功，
      // 不重复写审计/通知（以数据库当前角色判断，避免使用会话快照的过期角色）。
      if (
        family.owner_user_id === target.user_id &&
        target.role === 'owner' &&
        caller.role === 'admin'
      ) {
        return;
      }
      const owners = await countOwners(tx, scope.familyId);
      if (owners !== 1) {
        throw domainConflict('家庭必须且只能有一个 owner');
      }
      await updateMember(tx, { memberId: target.id, role: 'owner', now });
      await updateMember(tx, { memberId: caller.id, role: 'admin', now });
      await updateFamily(tx, { familyId: scope.familyId, ownerUserId: target.user_id, now });
      // 双审计：所有权转移（家庭维度）+ 原 owner 角色降级（成员维度）。
      await insertAuditLog(
        tx,
        {
          familyId: scope.familyId,
          actorUserId: session.userId,
          sessionId: session.sessionId,
          action: EVENTS.OWNER_TRANSFERRED,
          entityType: 'family',
          entityId: scope.familyId,
          summary: { previousOwnerUserId: session.userId, newOwnerUserId: target.user_id, newOwnerMemberId: target.id },
          requestId: meta.requestId,
          ip: meta.ip,
          userAgent: meta.userAgent,
        },
        now,
      );
      await insertAuditLog(
        tx,
        {
          familyId: scope.familyId,
          actorUserId: session.userId,
          sessionId: session.sessionId,
          action: EVENTS.MEMBER_ROLE_CHANGED,
          entityType: 'family_member',
          entityId: caller.id,
          summary: { fromRole: 'owner', toRole: 'admin' },
          requestId: meta.requestId,
          ip: meta.ip,
          userAgent: meta.userAgent,
        },
        now,
      );
      await notifyOwnershipTransferred(tx, { familyId: scope.familyId, toMemberId: target.id });
      await notifyMemberRoleChanged(tx, {
        familyId: scope.familyId,
        memberId: target.id,
        fromRole: target.role,
        toRole: 'owner',
      });
      await notifyMemberRoleChanged(tx, {
        familyId: scope.familyId,
        memberId: caller.id,
        fromRole: 'owner',
        toRole: 'admin',
      });
    });
  }

  /** 申请注销家庭（owner；30 天冷静期）。 */
  async requestDeletion(
    session: AuthenticatedSession,
    meta: RequestMeta,
  ): Promise<{ scheduledAt: string }> {
    const scope = this.scope(session);
    if (scope.role !== 'owner') {
      throw roleForbidden('只有 owner 可以申请注销家庭');
    }
    const now = this.clock();
    const scheduledAt = new Date(now.getTime() + DELETION_COOL_OFF_MS);
    await this.uow.run(this.uowScope(session), { requestId: meta.requestId ?? 'family:deletion:request' }, async (tx) => {
      await updateFamily(tx, {
        familyId: scope.familyId,
        status: 'pending_deletion',
        deletionScheduledAt: scheduledAt,
        now,
      });
      await insertAuditLog(
        tx,
        {
          familyId: scope.familyId,
          actorUserId: session.userId,
          sessionId: session.sessionId,
          action: EVENTS.DELETION_REQUESTED,
          entityType: 'family',
          entityId: scope.familyId,
          summary: { scheduledAt: scheduledAt.toISOString() },
          requestId: meta.requestId,
          ip: meta.ip,
          userAgent: meta.userAgent,
        },
        now,
      );
    });
    return { scheduledAt: scheduledAt.toISOString() };
  }

  /** 取消注销（owner）。 */
  async cancelDeletion(session: AuthenticatedSession, meta: RequestMeta): Promise<void> {
    const scope = this.scope(session);
    if (scope.role !== 'owner') {
      throw roleForbidden('只有 owner 可以取消注销');
    }
    const now = this.clock();
    await this.uow.run(this.uowScope(session), { requestId: meta.requestId ?? 'family:deletion:cancel' }, async (tx) => {
      await updateFamily(tx, {
        familyId: scope.familyId,
        status: 'active',
        deletionScheduledAt: null,
        now,
      });
      await insertAuditLog(
        tx,
        {
          familyId: scope.familyId,
          actorUserId: session.userId,
          sessionId: session.sessionId,
          action: EVENTS.DELETION_CANCELLED,
          entityType: 'family',
          entityId: scope.familyId,
          requestId: meta.requestId,
          ip: meta.ip,
          userAgent: meta.userAgent,
        },
        now,
      );
    });
  }
}
