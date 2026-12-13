/**
 * 家庭注销冷静期到期执行集成测试（L2，真实数据库）。
 *
 * 覆盖 G-13b：`pending_deletion` 且 `deletion_scheduled_at <= now` 的家庭在清理目标中物理删除；
 * 业务行/文件行随外键级联删除，媒体对象键在事务内收集、事务外删除；无家庭归属的用户一并删除；
 * 未到期/已撤销家庭保留；重复执行幂等；审计写入且不含 PII。
 *
 * 由 `ops test --profile db` 收集（集成波全量执行）；本文件不连接开发/公网数据库。
 */
import { randomUUID } from 'node:crypto';

import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { SystemTx } from '../../src/db/uow.js';
import { createUnitOfWork } from '../../src/db/uow.js';
import { deleteDueFamilyBatchInTransaction } from '../../src/modules/authFamily/family-deletion.js';
import { closeTestPool, prepareMigratedDatabase } from '../support/database-fixture.js';

let pool: Pool;

/** 相对现在的小时偏移时刻。 */
function hoursFromNow(hours: number): Date {
  return new Date(Date.now() + hours * 60 * 60 * 1_000);
}

/** 在系统事务内执行回调。 */
async function runSystem<T>(work: (tx: SystemTx) => Promise<T>): Promise<T> {
  return createUnitOfWork({ pool }).runSystem({ requestId: 'family-deletion-test' }, work);
}

/** 最小家庭夹具（可指定状态/到期时间）。 */
async function createFamilyFixture(options: {
  readonly status?: 'active' | 'pending_deletion';
  readonly deletionScheduledAt?: Date | null;
} = {}): Promise<{ familyId: string; userId: string; memberId: string }> {
  const familyId = randomUUID();
  const userId = randomUUID();
  const memberId = randomUUID();
  await pool.query('INSERT INTO users (id, login_id, display_name) VALUES ($1, $2, $3)', [
    userId,
    `deletion-fixture-${userId.slice(0, 8)}`,
    '注销测试用户',
  ]);
  await pool.query(
    `INSERT INTO families (id, name, owner_user_id, status, deletion_scheduled_at)
     VALUES ($1, $2, $3, $4, $5)`,
    [familyId, '待注销家庭', userId, options.status ?? 'pending_deletion', options.deletionScheduledAt ?? hoursFromNow(-1)],
  );
  await pool.query(
    `INSERT INTO family_members (id, family_id, user_id, role) VALUES ($1, $2, $3, 'owner')`,
    [memberId, familyId, userId],
  );
  return { familyId, userId, memberId };
}

/** 向家庭加一个成员（已有用户）。 */
async function addMember(familyId: string, userId: string): Promise<string> {
  const memberId = randomUUID();
  await pool.query(
    `INSERT INTO family_members (id, family_id, user_id, role) VALUES ($1, $2, $3, 'editor')`,
    [memberId, familyId, userId],
  );
  return memberId;
}

/** 创建用户。 */
async function createUser(): Promise<string> {
  const userId = randomUUID();
  await pool.query('INSERT INTO users (id, login_id, display_name) VALUES ($1, $2, $3)', [
    userId,
    `deletion-user-${userId.slice(0, 8)}`,
    '家庭成员',
  ]);
  return userId;
}

/** 向家庭写入一个物品与一个媒体文件（验证级联 + 媒体键收集）。 */
async function seedFamilyContent(familyId: string): Promise<{ itemId: string; storageKey: string }> {
  const itemId = randomUUID();
  await pool.query(`INSERT INTO items (id, family_id, name) VALUES ($1, $2, '待删除物品')`, [
    itemId,
    familyId,
  ]);
  const fileId = randomUUID();
  const storageKey = `objects/aa/bb/${randomUUID().replaceAll('-', '')}.bin`;
  await pool.query(
    `INSERT INTO files
       (id, family_id, storage_key, sha256, mime, original_name, size_bytes, kind, state, source, committed_at)
     VALUES ($1, $2, $3, $4, 'text/csv', '导出.csv', 64, 'export_archive', 'committed', 'worker', now())`,
    [fileId, familyId, storageKey, Buffer.from(randomUUID().replaceAll('-', ''), 'hex')],
  );
  await pool.query(
    `INSERT INTO file_refs (file_id, owner_type, owner_id, owner_revision)
     VALUES ($1, 'export_job', $2, NULL)`,
    [fileId, randomUUID()],
  );
  return { itemId, storageKey };
}

/** 家庭是否存在。 */
async function familyExists(familyId: string): Promise<boolean> {
  const result = await pool.query('SELECT 1 FROM families WHERE id = $1', [familyId]);
  return result.rows.length > 0;
}

/** 用户是否存在。 */
async function userExists(userId: string): Promise<boolean> {
  const result = await pool.query('SELECT 1 FROM users WHERE id = $1', [userId]);
  return result.rows.length > 0;
}

/** 删除执行审计行数。 */
async function deletionAuditCount(familyId: string): Promise<number> {
  const result = await pool.query<{ count: string }>(
    `SELECT count(*)::text AS count FROM audit_logs
      WHERE action = 'family.deletion_executed' AND entity_id = $1`,
    [familyId],
  );
  return Number(result.rows[0]?.count ?? '0');
}

beforeAll(async () => {
  pool = await prepareMigratedDatabase();
});

afterAll(async () => {
  await closeTestPool(pool);
});

describe('家庭注销冷静期到期执行（family-deletion）', () => {
  it('删除到期家庭：业务行/文件级联、媒体键返回、用户删除、审计写入，重复执行幂等', async () => {
    const fixture = await createFamilyFixture();
    const member = await createUser();
    await addMember(fixture.familyId, member);
    const content = await seedFamilyContent(fixture.familyId);

    const first = await runSystem((tx) => deleteDueFamilyBatchInTransaction(tx, new Date(), 5));
    expect(first).toMatchObject({ deletedFamilies: 1, deletedUsers: 2, hasMore: false });
    expect(first.mediaStorageKeys).toEqual([content.storageKey]);
    expect(first.summaries[0]).toMatchObject({ familyId: fixture.familyId, files: 1, members: 2, deletedUsers: 2 });

    expect(await familyExists(fixture.familyId)).toBe(false);
    expect(await userExists(fixture.userId)).toBe(false);
    expect(await userExists(member)).toBe(false);
    const items = await pool.query('SELECT 1 FROM items WHERE family_id = $1', [fixture.familyId]);
    expect(items.rows).toHaveLength(0);
    const files = await pool.query('SELECT 1 FROM files WHERE family_id = $1', [fixture.familyId]);
    expect(files.rows).toHaveLength(0);

    // 审计在删除后写入：family_id 置空、entity_id 保留被删家庭，不含家庭名/PII。
    expect(await deletionAuditCount(fixture.familyId)).toBe(1);
    const audit = await pool.query<{ family_id: string | null; summary: unknown }>(
      `SELECT family_id, summary FROM audit_logs
        WHERE action = 'family.deletion_executed' AND entity_id = $1`,
      [fixture.familyId],
    );
    expect(audit.rows[0]?.family_id).toBeNull();
    expect(JSON.stringify(audit.rows[0]?.summary)).not.toContain('待注销家庭');

    const second = await runSystem((tx) => deleteDueFamilyBatchInTransaction(tx, new Date(), 5));
    expect(second).toMatchObject({ deletedFamilies: 0, deletedUsers: 0, hasMore: false });
    expect(await deletionAuditCount(fixture.familyId)).toBe(1);
  });

  it('未到期冷静期与 active 家庭不受影响', async () => {
    const pending = await createFamilyFixture({ deletionScheduledAt: hoursFromNow(24) });
    const active = await createFamilyFixture({ status: 'active', deletionScheduledAt: null });

    const result = await runSystem((tx) => deleteDueFamilyBatchInTransaction(tx, new Date(), 5));
    expect(result.deletedFamilies).toBe(0);
    expect(await familyExists(pending.familyId)).toBe(true);
    expect(await familyExists(active.familyId)).toBe(true);
    expect(await userExists(pending.userId)).toBe(true);
  });

  it('仍属于其它家庭的成员用户保留；仅属于被删家庭的成员删除', async () => {
    const deleted = await createFamilyFixture();
    const sharedUser = await createUser();
    await addMember(deleted.familyId, sharedUser);
    // sharedUser 同时是另一个家庭的成员（不应因本家庭注销被删除）。
    const other = await createFamilyFixture({ status: 'active', deletionScheduledAt: null });
    await addMember(other.familyId, sharedUser);
    const onlyInDeleted = await createUser();
    await addMember(deleted.familyId, onlyInDeleted);

    const result = await runSystem((tx) => deleteDueFamilyBatchInTransaction(tx, new Date(), 5));
    expect(result.deletedFamilies).toBe(1);
    expect(await familyExists(deleted.familyId)).toBe(false);
    expect(await userExists(deleted.userId)).toBe(false);
    expect(await userExists(sharedUser)).toBe(true);
    expect(await userExists(onlyInDeleted)).toBe(false);
    // 其它家庭与其成员关系保持完整。
    expect(await familyExists(other.familyId)).toBe(true);
    const membership = await pool.query('SELECT 1 FROM family_members WHERE family_id = $1 AND user_id = $2', [
      other.familyId,
      sharedUser,
    ]);
    expect(membership.rows).toHaveLength(1);
  });

  it('邀请创建者（RESTRICT 外键）不被硬删，避免删除事务失败', async () => {
    const fixture = await createFamilyFixture();
    const inviteCreator = await createUser();
    await addMember(fixture.familyId, inviteCreator);
    // 该用户在其它家庭创建过邀请：invitations.created_by 为 RESTRICT，必须排除硬删。
    const other = await createFamilyFixture({ status: 'active', deletionScheduledAt: null });
    await pool.query(
      `INSERT INTO invitations
         (id, family_id, token_hash, token_prefix, role, created_by, expires_at)
       VALUES ($1, $2, $3, 'abc123', 'viewer', $4, $5)`,
      [
        randomUUID(),
        other.familyId,
        Buffer.from(randomUUID().replaceAll('-', ''), 'hex'),
        inviteCreator,
        hoursFromNow(24),
      ],
    );

    const result = await runSystem((tx) => deleteDueFamilyBatchInTransaction(tx, new Date(), 5));
    expect(result.deletedFamilies).toBe(1);
    expect(await familyExists(fixture.familyId)).toBe(false);
    expect(await userExists(inviteCreator)).toBe(true);
    expect(await userExists(fixture.userId)).toBe(false);
  });

  it('分批：单批家庭数上限命中时 hasMore=true，循环后可清空', async () => {
    await createFamilyFixture();
    await createFamilyFixture();
    const first = await runSystem((tx) => deleteDueFamilyBatchInTransaction(tx, new Date(), 1));
    expect(first).toMatchObject({ deletedFamilies: 1, hasMore: true });
    const second = await runSystem((tx) => deleteDueFamilyBatchInTransaction(tx, new Date(), 1));
    expect(second).toMatchObject({ deletedFamilies: 1, hasMore: false });
    const third = await runSystem((tx) => deleteDueFamilyBatchInTransaction(tx, new Date(), 1));
    expect(third).toMatchObject({ deletedFamilies: 0, hasMore: false });
  });
});
