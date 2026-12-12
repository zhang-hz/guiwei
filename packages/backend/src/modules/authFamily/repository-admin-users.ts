/**
 * 管理端用户目录仓储（账号 + 当前家庭成员关系）。
 *
 * 职责：按家庭读取账号目录行（用户名/展示名/角色/状态/最近登录/加入时间），供 owner-only
 * 管理端点做列表、目标校验与写后回读；只读与写后回读共用同一投影，保证 DTO 字段一致。
 *
 * 边界：不负责密码哈希、会话吊销与审计（由 `auth-admin-users` 服务在事务内编排）；
 * 不返回密码哈希、Passkey 凭据、会话或任何密钥；软删账号与已删除家庭关系不进入目录。
 *
 * 依赖方向：只依赖 `Queryable` 与共享 `ApiRole` 映射；被 `auth-admin-users` 服务消费，
 * 不反向依赖服务层。
 *
 * 关键不变量：
 * - `user_id` 是账号级操作（改用户名/改密码）目标，`member_id` 是家庭治理（角色/移除）目标；
 * - `login_id` 在实例内大小写不敏感唯一，查询使用 citext 列语义；
 * - 列表顺序固定为「加入时间升序 + 用户名升序」，调用方不二次排序。
 */
import type { ApiRole } from '@guiwei/shared';

import type { Queryable } from './repository-common.js';

/** 管理端用户目录行（数据库 snake_case；DTO 映射在服务层完成）。 */
export interface AdminUserRow {
  /** 用户 id。 */
  readonly user_id: string;
  /** 家庭成员关系 id。 */
  readonly member_id: string;
  /** 登录用户名。 */
  readonly login_id: string;
  /** 家庭内展示名。 */
  readonly display_name: string;
  /** 家庭成员角色（含历史兼容值 child，服务层映射为 viewer）。 */
  readonly role: 'owner' | 'admin' | 'editor' | 'viewer' | 'child';
  /** 账号状态（只读取 active/suspended；deleted 不在目录内）。 */
  readonly status: 'active' | 'suspended';
  /** 最近登录时间；从未登录为 null。 */
  readonly last_login_at: Date | null;
  /** 账号创建时间。 */
  readonly created_at: Date;
  /** 加入家庭时间。 */
  readonly joined_at: Date;
}

/** 目录查询条件。 */
export interface AdminUserListFilter {
  /** 展示名/用户名模糊词；空或省略表示不过滤。 */
  readonly q?: string | undefined;
}

/** 账号目录投影（列表与目标回读共用；字段顺序固定）。 */
const ADMIN_USER_PROJECTION = `
  u.id AS user_id,
  m.id AS member_id,
  u.login_id,
  u.display_name,
  m.role,
  u.status,
  u.last_login_at,
  u.created_at,
  m.joined_at`;

/**
 * 把用户输入转成安全的 ILIKE 模式：转义 `%`/`_`/`\`，两侧加通配符。
 *
 * @param q 原始搜索词。
 * @returns 可直接绑定到 `ILIKE $n ESCAPE '\'` 的模式。
 */
function toLikePattern(q: string): string {
  return `%${q.replace(/[\\%_]/gu, '\\$&')}%`;
}

/**
 * 列出家庭内有效账号目录。
 *
 * @param db 执行器（只读可用连接池）。
 * @param familyId 家庭 id。
 * @param filter 可选模糊词（匹配展示名或用户名）。
 * @returns 按加入时间升序的目录行；无成员时为空数组。
 */
export async function listFamilyAccounts(
  db: Queryable,
  familyId: string,
  filter: AdminUserListFilter = {},
): Promise<AdminUserRow[]> {
  const q = filter.q?.trim() ?? '';
  const pattern = q.length === 0 ? null : toLikePattern(q);
  const result = await db.query<AdminUserRow>(
    `SELECT ${ADMIN_USER_PROJECTION}
       FROM family_members m
       JOIN users u ON u.id = m.user_id
      WHERE m.family_id = $1
        AND u.deleted_at IS NULL
        AND u.status IN ('active', 'suspended')
        AND (
          $2::text IS NULL
          OR u.login_id ILIKE $2 ESCAPE '\\'
          OR u.display_name ILIKE $2 ESCAPE '\\'
        )
      ORDER BY m.joined_at ASC, u.login_id ASC`,
    [familyId, pattern],
  );
  return result.rows;
}

/**
 * 读取家庭内单个账号目录行（跨家庭按不存在处理）。
 *
 * @param db 执行器（写事务内使用可获得与写入一致的回读）。
 * @param familyId 家庭 id。
 * @param userId 用户 id。
 * @returns 目录行；不是该家庭有效成员时 null。
 */
export async function findFamilyAccount(
  db: Queryable,
  familyId: string,
  userId: string,
): Promise<AdminUserRow | null> {
  const result = await db.query<AdminUserRow>(
    `SELECT ${ADMIN_USER_PROJECTION}
       FROM family_members m
       JOIN users u ON u.id = m.user_id
      WHERE m.family_id = $1
        AND u.id = $2
        AND u.deleted_at IS NULL
        AND u.status IN ('active', 'suspended')`,
    [familyId, userId],
  );
  return result.rows[0] ?? null;
}

/**
 * 把数据库角色映射为 API 角色（历史兼容值 child 按只读 viewer 对外）。
 *
 * @param role 家庭成员角色。
 * @returns API 角色。
 */
export function toAdminUserRole(role: AdminUserRow['role']): ApiRole {
  return role === 'child' ? 'viewer' : role;
}
