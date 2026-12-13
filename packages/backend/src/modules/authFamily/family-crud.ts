import type { CreateFamilyRequest, PatchFamilyRequest } from '@guiwei/shared';
import { FamilySettings } from '@guiwei/shared';

import {
  domainConflict,
  familyExists,
  familyNotFound,
  versionConflict,
} from './errors.js';
import { EVENTS } from './events.js';
import {
  findFamilyById,
  findFirstMembership,
  insertAuditLog,
  insertFamily,
  insertMember,
  listFamilyMembers,
  lockFamily,
  updateFamily,
} from './repository.js';
import { normalizeSettings } from './support.js';
import { newId, type AuthenticatedSession, type RequestMeta } from './types.js';
import { FamilyServiceCore } from './family-core.js';
import { deepMerge, toFamilyDto } from './family-dto.js';

/**
 * 家庭 CRUD 与设置（创建/读取/PATCH 深合并）。
 *
 * 职责：注册后首个家庭成员创建家庭并成为 owner（已有家庭 `FAMILY_EXISTS`）；
 * PATCH 使用 If-Match 版本校验与 settings 深合并（未提供键不变），审计同事务写入。
 *
 * 边界：成员/邀请/所有权/偏好见同目录职责文件；房间/柜体属于 spaces 域。
 */
export class FamilyCrudMethods extends FamilyServiceCore {
  /**
   * 创建家庭（注册后首个家庭成员成为 owner；已有家庭返回 FAMILY_EXISTS）。
   *
   * @param session 当前会话（可无家庭）。
   * @param input 创建请求。
   * @param meta 请求元信息。
   * @returns 家庭 DTO。
   */
  async createFamily(
    session: AuthenticatedSession,
    input: CreateFamilyRequest,
    meta: RequestMeta,
  ): Promise<Record<string, unknown>> {
    if (session.familyId !== null) {
      throw familyExists();
    }
    const now = this.clock();
    return this.uow.runSystem({ requestId: meta.requestId ?? 'family:create' }, async (tx) => {
      const existing = await findFirstMembership(tx, session.userId);
      if (existing !== null) {
        throw familyExists();
      }
      const settings = FamilySettings.parse(
        input.timezone === undefined ? {} : { timezone: input.timezone },
      ) as Record<string, unknown>;
      const family = await insertFamily(tx, {
        id: newId(),
        name: input.name,
        ownerUserId: session.userId,
        settings,
      });
      // 新家庭同事务确保标签命名空间（4 位前缀；发码路径只消费不建库）。
      if (this.labels !== undefined) {
        await this.labels.ensureNamespace(tx, family.id);
      }
      const member = await insertMember(tx, {
        id: newId(),
        familyId: family.id,
        userId: session.userId,
        role: 'owner',
        aiEnabled: true,
        now,
      });
      await insertAuditLog(
        tx,
        {
          familyId: family.id,
          actorUserId: session.userId,
          sessionId: session.sessionId,
          action: EVENTS.FAMILY_CREATE,
          entityType: 'family',
          entityId: family.id,
          summary: { memberId: member.id },
          requestId: meta.requestId,
          ip: meta.ip,
          userAgent: meta.userAgent,
        },
        now,
      );
      return {
        family: {
          id: family.id,
          name: family.name,
          timezone: normalizeSettings(family.settings).timezone,
          version: family.version,
          status: family.status,
          deletionScheduledAt: family.deletion_scheduled_at?.toISOString() ?? null,
          settings,
          memberCount: 1,
          createdAt: family.created_at.toISOString(),
        },
      };
    });
  }

  /** 读取当前家庭。 */
  async getFamily(session: AuthenticatedSession): Promise<Record<string, unknown>> {
    const scope = this.scope(session);
    const family = await findFamilyById(this.executor(), scope.familyId);
    if (family === null) {
      throw familyNotFound();
    }
    const members = await listFamilyMembers(this.executor(), scope.familyId);
    return { family: toFamilyDto(family, members.length) };
  }

  /**
   * PATCH 家庭（If-Match 版本校验；settings 深合并，未提供键不变）。
   *
   * @param session 当前会话。
   * @param input 更新请求。
   * @param expectedVersion If-Match 解析出的版本。
   * @param meta 请求元信息。
   * @returns 更新后家庭 DTO。
   */
  async patchFamily(
    session: AuthenticatedSession,
    input: PatchFamilyRequest,
    expectedVersion: number,
    meta: RequestMeta,
  ): Promise<Record<string, unknown>> {
    const scope = this.scope(session);
    const now = this.clock();
    return this.uow.run(this.uowScope(session), { requestId: meta.requestId ?? 'family:patch' }, async (tx) => {
      const family = await lockFamily(tx, scope.familyId);
      if (family === null) {
        throw familyNotFound();
      }
      if (family.version !== expectedVersion) {
        throw versionConflict(family.version, { id: family.id, version: family.version });
      }
      const currentSettings = family.settings as Record<string, unknown>;
      const effectiveTimezone =
        input.timezone ?? (input.settings as { timezone?: string } | undefined)?.timezone;
      if (
        input.timezone !== undefined &&
        input.settings?.timezone !== undefined &&
        input.timezone !== input.settings.timezone
      ) {
        throw domainConflict('timezone 只能通过顶层快捷方式或 settings.timezone 之一写入');
      }
      const merged = deepMerge(currentSettings, input.settings ?? {});
      if (effectiveTimezone !== undefined) {
        merged['timezone'] = effectiveTimezone;
      }
      const updated = await updateFamily(tx, {
        familyId: scope.familyId,
        name: input.name,
        settings: merged,
        now,
      });
      await insertAuditLog(
        tx,
        {
          familyId: scope.familyId,
          actorUserId: session.userId,
          sessionId: session.sessionId,
          action: EVENTS.FAMILY_UPDATE,
          entityType: 'family',
          entityId: scope.familyId,
          summary: { version: updated.version },
          requestId: meta.requestId,
          ip: meta.ip,
          userAgent: meta.userAgent,
        },
        now,
      );
      const members = await listFamilyMembers(tx, scope.familyId);
      return { family: toFamilyDto(updated, members.length) };
    });
  }
}
