import { FamilySettings } from '@guiwei/shared';

import { toApiRole } from './support.js';
import { deriveMemberColor, deriveMemberInitial, type FamilyMemberRow } from './types.js';

/**
 * 家庭域 DTO 构造纯函数（家庭/成员/邀请）与设置深合并。
 *
 * 职责：把行数据映射为共享 DTO 形状（`role` 走 `child → viewer` API 归一），
 * 并提供 `PATCH /family` 的 settings 深合并语义（未提供键不变）。
 *
 * 边界：纯函数，不做 IO；不改变拆分前响应字段。
 */

/** 深合并顶层对象的一次层级（settings 子键合并，未提供键不变）。 */
export function deepMerge(
  base: Record<string, unknown>,
  patch: Record<string, unknown>,
): Record<string, unknown> {
  const result: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) {
      continue;
    }
    const current = result[key];
    if (isPlainObject(value) && isPlainObject(current)) {
      result[key] = { ...current, ...value };
    } else {
      result[key] = value;
    }
  }
  return result;
}

/** 普通对象判定。 */
function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 家庭行 → 共享 DTO 形状。 */
export function toFamilyDto(
  row: {
    id: string;
    name: string;
    owner_user_id: string;
    status: string;
    deletion_scheduled_at: Date | null;
    settings: Record<string, unknown>;
    version: number;
    created_at: Date;
  },
  memberCount: number,
): Record<string, unknown> {
  const settings = FamilySettings.parse(row.settings);
  return {
    id: row.id,
    name: row.name,
    timezone: settings.timezone,
    version: row.version,
    status: row.status,
    deletionScheduledAt: row.deletion_scheduled_at?.toISOString() ?? null,
    settings,
    memberCount,
    createdAt: row.created_at.toISOString(),
  };
}

/** 成员行 → 共享 DTO 形状。 */
export function toMemberDto(
  row: FamilyMemberRow & { display_name?: string },
  selfUserId: string,
): Record<string, unknown> {
  const displayName = row.display_name ?? '';
  return {
    id: row.id,
    userId: row.user_id,
    displayName,
    nickname: row.nickname,
    role: toApiRole(row.role),
    aiEnabled: row.ai_enabled,
    isSelf: row.user_id === selfUserId,
    joinedAt: row.joined_at.toISOString(),
    initial: deriveMemberInitial(displayName),
    color: deriveMemberColor(displayName),
  };
}

/** 邀请行 → 共享 DTO 形状（不返回 token）。 */
export function toInvitationDto(row: {
  id: string;
  role: string;
  token_prefix: string;
  expires_at: Date;
  max_uses: number;
  used_count: number;
  revoked_at: Date | null;
  created_at: Date;
}): Record<string, unknown> {
  return {
    id: row.id,
    role: row.role,
    tokenPrefix: row.token_prefix,
    expiresAt: row.expires_at.toISOString(),
    maxUses: row.max_uses,
    usedCount: row.used_count,
    revokedAt: row.revoked_at?.toISOString() ?? null,
    createdAt: row.created_at.toISOString(),
  };
}
