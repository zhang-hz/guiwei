import type { Pool } from '../db/pool.js';
import { createFamilyScope, FAMILY_ROLES, type FamilyRole, type FamilyScope } from '../db/scope.js';

import { jobFamilyCrossAccess, jobFamilyScopeInvalid, jobFamilyScopeUnavailable } from './errors.js';

/**
 * Worker 家庭作用域解析。
 *
 * 职责：把 `jobs.family_id` 解析为不可变 {@link FamilyScope}，供 handler 的
 * `withFamilyTransaction` 打开家庭作用域事务；worker 没有登录用户上下文，因此使用
 * 「家庭 owner 成员快照」作为系统操作者（family_id + owner 的 user/member/role），
 * 审计归属仍可追溯到 owner。
 *
 * 边界：
 * - 只读 `families`/`family_members` 两列用于作用域解析，不写、不 JOIN 业务表；
 *   这是任务宿主的基础设施级读取（BIM-4 例外，已在任务记录中登记）。
 * - 家庭不存在、已删除或无 owner 成员时显式失败（不可重试），由 Worker 进入死信，
 *   不静默使用空作用域写数据。
 */

/** owner 作用域查询行。 */
interface OwnerScopeRow {
  family_id: string;
  user_id: string;
  member_id: string;
  role: string;
}

/**
 * 解析任务家庭作用域（owner 快照）。
 *
 * @param pool 连接池（Worker 基础设施读取）。
 * @param familyId 任务所属家庭 id（`jobs.family_id`，非空）。
 * @returns 家庭作用域（已冻结）。
 * @throws {@link JobExecutionError} 家庭不存在/已删除/无 owner 成员时 `JOB_FAMILY_SCOPE_UNAVAILABLE`。
 */
export async function resolveJobFamilyScope(pool: Pool, familyId: string): Promise<FamilyScope> {
  const result = await pool.query<OwnerScopeRow>(
    `SELECT f.id AS family_id, m.user_id, m.id AS member_id, m.role
       FROM families f
       JOIN family_members m ON m.family_id = f.id AND m.user_id = f.owner_user_id
      WHERE f.id = $1 AND f.deleted_at IS NULL
      LIMIT 1`,
    [familyId],
  );
  const row = result.rows[0];
  if (row === undefined) {
    throw jobFamilyScopeUnavailable('任务家庭不存在、已删除或没有可用的 owner 成员身份');
  }
  if (!(FAMILY_ROLES as readonly string[]).includes(row.role)) {
    throw jobFamilyScopeUnavailable(`任务家庭 owner 角色非法：${row.role}`);
  }
  return createFamilyScope({
    familyId: row.family_id,
    userId: row.user_id,
    memberId: row.member_id,
    role: row.role as FamilyRole,
  });
}

/**
 * 家庭任务允许的 `withFamilyTransaction` 入口校验。
 *
 * @param jobFamilyId 任务所属家庭（系统任务为 null）。
 * @param familyId handler 请求的家庭。
 * @throws {@link JobExecutionError} 系统任务或缺省家庭作用域、跨家庭时抛出（不可重试）。
 */
export function assertFamilyTransactionScope(jobFamilyId: string | null, familyId: string): void {
  if (jobFamilyId === null) {
    throw jobFamilyScopeUnavailable('系统任务没有家庭作用域（family_id = NULL）');
  }
  if (jobFamilyId !== familyId) {
    throw jobFamilyCrossAccess();
  }
}

/**
 * 系统任务允许的 `withSystemFamilyTransaction` 入口校验。
 *
 * @param jobFamilyId 任务所属家庭（系统任务为 null）。
 * @throws {@link JobExecutionError} 家庭任务借用系统入口时抛出（不可重试）；系统任务放行，
 * 由 handler 自行限制家庭集合。
 */
export function assertSystemFamilyTransactionScope(jobFamilyId: string | null): void {
  if (jobFamilyId !== null) {
    throw jobFamilyScopeInvalid('家庭任务必须使用 withFamilyTransaction，不得借用系统家庭作用域');
  }
}
