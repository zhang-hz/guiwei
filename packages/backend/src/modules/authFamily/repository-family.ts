import type { FamilyMemberRow, FamilyRow } from './types.js';

import type { MemberListRow, PreferencesRow, Queryable } from './repository-common.js';

/** 家庭数量（bootstrap 判定：部署尚无家庭时允许首个注册）。 */
export async function countFamilies(db: Queryable): Promise<number> {
  const result = await db.query<{ count: string }>(
    `SELECT count(*)::text AS count FROM families WHERE deleted_at IS NULL`,
  );
  return Number(result.rows[0]?.count ?? '0');
}


/** 插入家庭。 */
export async function insertFamily(
  db: Queryable,
  input: { id: string; name: string; ownerUserId: string; settings: Record<string, unknown> },
): Promise<FamilyRow> {
  const result = await db.query<FamilyRow>(
    `INSERT INTO families (id, name, owner_user_id, settings) VALUES ($1, $2, $3, $4)
     RETURNING id, name, owner_user_id, status, deletion_scheduled_at, settings, version, created_at`,
    [input.id, input.name, input.ownerUserId, JSON.stringify(input.settings)],
  );
  return result.rows[0]!;
}

/** 按 id 查家庭（不存在/已删除时 null）。 */
export async function findFamilyById(db: Queryable, familyId: string): Promise<FamilyRow | null> {
  const result = await db.query<FamilyRow>(
    `SELECT id, name, owner_user_id, status, deletion_scheduled_at, settings, version, created_at
       FROM families WHERE id = $1 AND deleted_at IS NULL`,
    [familyId],
  );
  return result.rows[0] ?? null;
}

/** 锁定家庭行（PATCH/所有权转移）。 */
export async function lockFamily(db: Queryable, familyId: string): Promise<FamilyRow | null> {
  const result = await db.query<FamilyRow>(
    `SELECT id, name, owner_user_id, status, deletion_scheduled_at, settings, version, created_at
       FROM families WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`,
    [familyId],
  );
  return result.rows[0] ?? null;
}

/** 更新家庭基本信息与设置（版本 +1）。 */
export async function updateFamily(
  db: Queryable,
  input: {
    familyId: string;
    name?: string | undefined;
    settings?: Record<string, unknown> | undefined;
    ownerUserId?: string | undefined;
    status?: 'active' | 'pending_deletion' | undefined;
    deletionScheduledAt?: Date | null | undefined;
    now: Date;
  },
): Promise<FamilyRow> {
  const result = await db.query<FamilyRow>(
    `UPDATE families SET
       name = COALESCE($2, name),
       settings = COALESCE($3::jsonb, settings),
       owner_user_id = COALESCE($4, owner_user_id),
       status = COALESCE($5, status),
       deletion_scheduled_at = CASE WHEN $6::boolean THEN $7 ELSE deletion_scheduled_at END,
       version = version + 1,
       updated_at = $8
     WHERE id = $1 AND deleted_at IS NULL
     RETURNING id, name, owner_user_id, status, deletion_scheduled_at, settings, version, created_at`,
    [
      input.familyId,
      input.name ?? null,
      input.settings === undefined ? null : JSON.stringify(input.settings),
      input.ownerUserId ?? null,
      input.status ?? null,
      input.deletionScheduledAt !== undefined,
      input.deletionScheduledAt ?? null,
      input.now,
    ],
  );
  return result.rows[0]!;
}

/** 插入家庭成员。 */
export async function insertMember(
  db: Queryable,
  input: {
    id: string;
    familyId: string;
    userId: string;
    role: 'owner' | 'admin' | 'editor' | 'viewer' | 'child';
    aiEnabled: boolean;
    now: Date;
  },
): Promise<FamilyMemberRow> {
  const result = await db.query<FamilyMemberRow>(
    `INSERT INTO family_members (id, family_id, user_id, role, ai_enabled, joined_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $6)
     RETURNING id, family_id, user_id, role, ai_enabled, nickname, joined_at`,
    [input.id, input.familyId, input.userId, input.role, input.aiEnabled, input.now],
  );
  return result.rows[0]!;
}

/** 查成员（按家庭+用户）。 */
export async function findMemberByUser(
  db: Queryable,
  familyId: string,
  userId: string,
): Promise<FamilyMemberRow | null> {
  const result = await db.query<FamilyMemberRow>(
    `SELECT id, family_id, user_id, role, ai_enabled, nickname, joined_at
       FROM family_members WHERE family_id = $1 AND user_id = $2`,
    [familyId, userId],
  );
  return result.rows[0] ?? null;
}

/** 查成员（按 id + 家庭，跨家庭不暴露存在性）。 */
export async function findMemberById(
  db: Queryable,
  familyId: string,
  memberId: string,
): Promise<FamilyMemberRow | null> {
  const result = await db.query<FamilyMemberRow>(
    `SELECT id, family_id, user_id, role, ai_enabled, nickname, joined_at
       FROM family_members WHERE id = $1 AND family_id = $2`,
    [memberId, familyId],
  );
  return result.rows[0] ?? null;
}

/** 锁定成员行（角色变更/移除/所有权转移）。 */
export async function lockMember(
  db: Queryable,
  familyId: string,
  memberId: string,
): Promise<FamilyMemberRow | null> {
  const result = await db.query<FamilyMemberRow>(
    `SELECT id, family_id, user_id, role, ai_enabled, nickname, joined_at
       FROM family_members WHERE id = $1 AND family_id = $2 FOR UPDATE`,
    [memberId, familyId],
  );
  return result.rows[0] ?? null;
}

/** 家庭成员列表（join users 展示名）。 */
export async function listFamilyMembers(
  db: Queryable,
  familyId: string,
): Promise<MemberListRow[]> {
  const result = await db.query<MemberListRow>(
    `SELECT m.id, m.family_id, m.user_id, m.role, m.ai_enabled, m.nickname, m.joined_at,
            u.display_name, u.login_id
       FROM family_members m JOIN users u ON u.id = m.user_id
      WHERE m.family_id = $1
      ORDER BY m.joined_at ASC, m.id ASC`,
    [familyId],
  );
  return result.rows;
}

/** 更新成员角色/称呼/AI 可用性。 */
export async function updateMember(
  db: Queryable,
  input: {
    memberId: string;
    role?: 'owner' | 'admin' | 'editor' | 'viewer' | 'child' | undefined;
    aiEnabled?: boolean | undefined;
    nickname?: string | null | undefined;
    now: Date;
  },
): Promise<FamilyMemberRow> {
  const result = await db.query<FamilyMemberRow>(
    `UPDATE family_members SET
       role = COALESCE($2, role),
       ai_enabled = COALESCE($3, ai_enabled),
       nickname = CASE WHEN $4::boolean THEN $5 ELSE nickname END,
       updated_at = $6
     WHERE id = $1
     RETURNING id, family_id, user_id, role, ai_enabled, nickname, joined_at`,
    [
      input.memberId,
      input.role ?? null,
      input.aiEnabled ?? null,
      input.nickname !== undefined,
      input.nickname ?? null,
      input.now,
    ],
  );
  return result.rows[0]!;
}

/** 删除成员行。 */
export async function deleteMember(db: Queryable, memberId: string): Promise<void> {
  await db.query('DELETE FROM family_members WHERE id = $1', [memberId]);
}

/** 统计家庭 owner 数量。 */
export async function countOwners(db: Queryable, familyId: string): Promise<number> {
  const result = await db.query<{ count: string }>(
    `SELECT count(*)::text AS count FROM family_members WHERE family_id = $1 AND role = 'owner'`,
    [familyId],
  );
  return Number(result.rows[0]?.count ?? '0');
}

/** 查询用户所属家庭成员关系（会话解析/首家庭选择）。 */
export async function findFirstMembership(
  db: Queryable,
  userId: string,
): Promise<FamilyMemberRow | null> {
  const result = await db.query<FamilyMemberRow>(
    `SELECT id, family_id, user_id, role, ai_enabled, nickname, joined_at
       FROM family_members WHERE user_id = $1 ORDER BY joined_at ASC, id ASC LIMIT 1`,
    [userId],
  );
  return result.rows[0] ?? null;
}


/** 读取用户偏好（无行时返回默认值）。 */
export async function findPreferences(db: Queryable, userId: string): Promise<PreferencesRow> {
  const result = await db.query<PreferencesRow>(
    'SELECT recent_searches, notification_prefs FROM user_preferences WHERE user_id = $1',
    [userId],
  );
  return result.rows[0] ?? { recent_searches: [], notification_prefs: {} };
}

/** 写入/合并用户偏好。 */
export async function upsertPreferences(
  db: Queryable,
  userId: string,
  input: { recentSearches?: string[]; notificationPrefs?: { mutedKinds?: string[] } },
  now: Date,
): Promise<void> {
  await db.query(
    `INSERT INTO user_preferences (user_id, recent_searches, notification_prefs, updated_at)
     VALUES ($1, COALESCE($2::jsonb, '[]'::jsonb), COALESCE($3::jsonb, '{}'::jsonb), $4)
     ON CONFLICT (user_id) DO UPDATE SET
       recent_searches = COALESCE($2::jsonb, user_preferences.recent_searches),
       notification_prefs = COALESCE($3::jsonb, user_preferences.notification_prefs),
       updated_at = EXCLUDED.updated_at`,
    [
      userId,
      input.recentSearches === undefined ? null : JSON.stringify(input.recentSearches),
      input.notificationPrefs === undefined ? null : JSON.stringify(input.notificationPrefs),
      now,
    ],
  );
}

