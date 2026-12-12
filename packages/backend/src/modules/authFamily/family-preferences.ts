import type { PatchPreferencesRequest } from '@guiwei/shared';

import { EVENTS } from './events.js';
import { findPreferences, insertAuditLog, upsertPreferences } from './repository.js';
import type { AuthenticatedSession, RequestMeta } from './types.js';
import { FamilyServiceCore } from './family-core.js';

/**
 * 成员偏好（按用户隔离；最近搜索跨设备同步）。
 *
 * 职责：读取/部分更新成员偏好；最近搜索去重并限制 20 条；更新走系统作用域事务并写审计。
 *
 * 边界：通知规则（家庭级）在 `families.settings.notifications`，由家庭设置 PATCH 管理。
 */
export class FamilyPreferenceMethods extends FamilyServiceCore {
  /** 读取成员偏好（按用户隔离）。 */
  async getPreferences(session: AuthenticatedSession): Promise<Record<string, unknown>> {
    const row = await findPreferences(this.executor(), session.userId);
    return {
      preferences: {
        recentSearches: Array.isArray(row.recent_searches) ? row.recent_searches.slice(0, 20) : [],
        notificationPrefs: {
          mutedKinds: Array.isArray(row.notification_prefs.mutedKinds)
            ? row.notification_prefs.mutedKinds
            : [],
        },
      },
    };
  }

  /** 更新成员偏好（部分更新；最近搜索去重上限 20）。 */
  async patchPreferences(
    session: AuthenticatedSession,
    input: PatchPreferencesRequest,
    meta: RequestMeta,
  ): Promise<Record<string, unknown>> {
    const now = this.clock();
    await this.uow.runSystem({ requestId: meta.requestId ?? 'me:preferences:patch' }, async (tx) => {
      const recentSearches =
        input.recentSearches === undefined
          ? undefined
          : [...new Set(input.recentSearches)].slice(0, 20);
      await upsertPreferences(
        tx,
        session.userId,
        {
          ...(recentSearches === undefined ? {} : { recentSearches }),
          ...(input.notificationPrefs === undefined
            ? {}
            : { notificationPrefs: input.notificationPrefs }),
        },
        now,
      );
      await insertAuditLog(
        tx,
        {
          familyId: session.familyId,
          actorUserId: session.userId,
          sessionId: session.sessionId,
          action: EVENTS.PREFERENCES_UPDATE,
          entityType: 'user_preferences',
          entityId: session.userId,
          requestId: meta.requestId,
          ip: meta.ip,
          userAgent: meta.userAgent,
        },
        now,
      );
    });
    return this.getPreferences(session);
  }
}
