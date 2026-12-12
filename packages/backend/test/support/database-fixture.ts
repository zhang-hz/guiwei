import { randomUUID } from 'node:crypto';

import type { Pool } from 'pg';

import { closePool } from '../../src/db/pool';
import { createFamilyScope, type FamilyScope } from '../../src/db/scope';
import { applyMigrations } from '../../src/migrations/runner';
import { createTestPool, resetPublicSchema } from './test-database';

/**
 * 任务/Run 集成测试的数据库夹具。
 *
 * 职责：
 * - `prepareMigratedDatabase`：在 `guiwei_test` 上重建 public schema 并执行全量迁移，
 *   为 jobs/runs/事件表测试提供真实 schema；
 * - `cleanJobTables`：每个用例前清空任务相关表（外键 CASCADE 会级联清 job_events/runs/run_steps）；
 * - `createFamilyFixture`：写入最小身份链（users → families → family_members），
 *   供需要 `family_id` 外键与家庭可见性过滤的用例使用。
 *
 * 约束：连接数 ≤4、串行执行；只作用于经安全校验的测试库（见 ./test-database.ts）。
 */

/**
 * 准备已迁移的测试库连接池。
 *
 * @returns 连接池；调用方负责关闭。
 */
export async function prepareMigratedDatabase(): Promise<Pool> {
  const pool = createTestPool();
  await resetPublicSchema(pool);
  await applyMigrations(pool, { embeddingEnabled: false });
  return pool;
}

/**
 * 清空任务相关表（保留迁移版本表与身份夹具）。
 *
 * @param pool 连接池。
 */
export async function cleanJobTables(pool: Pool): Promise<void> {
  await pool.query('TRUNCATE jobs, idempotency_keys RESTART IDENTITY CASCADE');
  await pool.query('TRUNCATE runs CASCADE');
}

/** 最小家庭身份链夹具。 */
export interface FamilyFixture {
  readonly familyId: string;
  readonly userId: string;
  readonly memberId: string;
  /** 家庭作用域（owner 角色）。 */
  readonly scope: FamilyScope;
}

/**
 * 创建最小家庭身份链（users → families → family_members）。
 *
 * @param pool 连接池。
 * @returns 家庭/用户/成员 ID 与作用域。
 */
export async function createFamilyFixture(pool: Pool): Promise<FamilyFixture> {
  const familyId = randomUUID();
  const userId = randomUUID();
  const memberId = randomUUID();
  const loginId = `fixture-${userId.slice(0, 8)}`;

  await pool.query(
    `INSERT INTO users (id, login_id, display_name) VALUES ($1, $2, $3)`,
    [userId, loginId, '测试用户'],
  );
  await pool.query(
    `INSERT INTO families (id, name, owner_user_id) VALUES ($1, $2, $3)`,
    [familyId, '测试家庭', userId],
  );
  await pool.query(
    `INSERT INTO family_members (id, family_id, user_id, role) VALUES ($1, $2, $3, 'owner')`,
    [memberId, familyId, userId],
  );

  return {
    familyId,
    userId,
    memberId,
    scope: createFamilyScope({ familyId, userId, memberId, role: 'owner' }),
  };
}

/**
 * 关闭测试库连接池。
 *
 * @param pool 连接池。
 */
export async function closeTestPool(pool: Pool): Promise<void> {
  await closePool(pool);
}
