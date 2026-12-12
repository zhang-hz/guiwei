/**
 * 通知事件生产者集成测试（L2）：任务 done/dead/canceled、成员加入、角色变更、幂等去重与跨家庭隔离。
 *
 * 真实数据库 + 真实 JobsService/FamilyService 路径（通知在状态迁移/成员事务内写入）；
 * 系统任务（family_id=NULL）不产生通知；重复事件由去重键吸收。
 */
import { randomUUID } from 'node:crypto';

import type { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { createUnitOfWork, type UnitOfWork } from '../../src/db/uow';
import { JobsService } from '../../src/jobs/service';
import { FamilyService } from '../../src/modules/authFamily/family-service';
import {
  notifyJobTerminal,
  notifyMemberJoined,
  notifyMemberRoleChanged,
} from '../../src/modules/notify/event-notifier';
import { listNotifications } from '../../src/modules/notify/repository';
import {
  cleanJobTables,
  closeTestPool,
  createFamilyFixture,
  prepareMigratedDatabase,
  type FamilyFixture,
} from '../support/database-fixture';

let pool: Pool;
let uow: UnitOfWork;
let jobs: JobsService;
let familyService: FamilyService;
let familyA: FamilyFixture;
let familyB: FamilyFixture;

/** 插入任务（指定家庭/状态/尝试次数）。 */
async function insertJob(
  familyId: string,
  status: 'queued' | 'running',
  attempts = 0,
  maxAttempts = 3,
): Promise<string> {
  const id = randomUUID();
  await pool.query(
    `INSERT INTO jobs (id, family_id, type, payload, status, attempts, max_attempts, updated_at)
     VALUES ($1, $2, 'export.family', '{}'::jsonb, $3, $4, $5, now())`,
    [id, familyId, status, attempts, maxAttempts],
  );
  return id;
}

/** 查询家庭通知。 */
async function familyNotifications(familyId: string): Promise<Array<Record<string, unknown>>> {
  const result = await pool.query('SELECT * FROM notifications WHERE family_id = $1 ORDER BY created_at, id', [
    familyId,
  ]);
  return result.rows as Array<Record<string, unknown>>;
}

/** 家庭 owner 会话（写入真实 sessions 行以满足 audit_logs 外键）。 */
async function ownerSession(family: FamilyFixture): Promise<{
  readonly sessionId: string;
  readonly userId: string;
  readonly familyId: string;
  readonly memberId: string;
  readonly role: 'owner';
}> {
  const sessionId = randomUUID();
  await pool.query(
    `INSERT INTO sessions (id, user_id, token_hash, active_family_id, expires_at)
     VALUES ($1, $2, $3, $4, now() + interval '1 day')`,
    [sessionId, family.userId, Buffer.from(randomUUID()), family.familyId],
  );
  return {
    sessionId,
    userId: family.userId,
    familyId: family.familyId,
    memberId: family.memberId,
    role: 'owner',
  };
}

/** 在家庭中插入一个成员（返回 memberId）。 */
async function insertMember(familyId: string, role: 'viewer' | 'editor'): Promise<string> {
  const userId = randomUUID();
  const memberId = randomUUID();
  await pool.query('INSERT INTO users (id, login_id, display_name) VALUES ($1, $2, $3)', [
    userId,
    `member-${userId.slice(0, 8)}`,
    '家庭成员',
  ]);
  await pool.query('INSERT INTO family_members (id, family_id, user_id, role) VALUES ($1, $2, $3, $4)', [
    memberId,
    familyId,
    userId,
    role,
  ]);
  return memberId;
}

beforeAll(async () => {
  pool = await prepareMigratedDatabase();
  uow = createUnitOfWork({ pool });
  jobs = new JobsService({ pool, uow });
  familyService = new FamilyService({ uow });
  familyA = await createFamilyFixture(pool);
  familyB = await createFamilyFixture(pool);
});

beforeEach(async () => {
  await cleanJobTables(pool);
  await pool.query('DELETE FROM notifications');
});

afterAll(async () => {
  await closeTestPool(pool);
});

describe('任务终结通知', () => {
  it('done → 家庭广播通知（target=job），重复写入被去重键吸收', async () => {
    const jobId = await insertJob(familyA.familyId, 'running');
    expect(await jobs.complete(jobId, { result: { ok: true } })).not.toBeNull();

    const rows = await familyNotifications(familyA.familyId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      kind: 'system',
      member_id: null,
      target_type: 'job',
      target_id: jobId,
      title: '任务已完成',
      dedupe_key: `job.done:${jobId}`,
      state: 'unread',
    });

    const duplicated = await uow.runSystem({ requestId: 'notify-dup' }, (tx) =>
      notifyJobTerminal(tx, { familyId: familyA.familyId, jobId, jobType: 'export.family', status: 'done' }),
    );
    expect(duplicated).toBe(false);
    expect(await familyNotifications(familyA.familyId)).toHaveLength(1);
  });

  it('dead → 任务失败通知；可重试失败（queued 重试）不通知', async () => {
    const deadJob = await insertJob(familyA.familyId, 'running', 1, 1);
    const failed = await jobs.fail(deadJob, { code: 'EXPORT_FAILED', message: '导出失败', retryable: false, stage: null });
    expect(failed?.outcome).toBe('dead');
    expect(await familyNotifications(familyA.familyId)).toHaveLength(1);
    expect((await familyNotifications(familyA.familyId))[0]).toMatchObject({ title: '任务失败', target_id: deadJob });

    const retryJob = await insertJob(familyA.familyId, 'running', 1, 3);
    const retried = await jobs.fail(retryJob, { code: 'EXPORT_FAILED', message: '临时失败', retryable: true, stage: null });
    expect(retried?.outcome).toBe('retried');
    expect(await familyNotifications(familyA.familyId)).toHaveLength(1);
  });

  it('canceled → 任务取消通知（queued 直接取消路径）', async () => {
    const jobId = await insertJob(familyA.familyId, 'queued');
    const result = await jobs.cancel(jobId, familyA.familyId);
    expect(result.action).toBe('canceled');
    const rows = await familyNotifications(familyA.familyId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ title: '任务已取消', target_id: jobId });
  });

  it('系统任务（family_id=NULL）不产生通知', async () => {
    const jobId = randomUUID();
    await pool.query(
      `INSERT INTO jobs (id, type, payload, status, attempts, max_attempts, updated_at)
       VALUES ($1, 'ops.cleanup', '{}'::jsonb, 'running', 0, 1, now())`,
      [jobId],
    );
    expect(await jobs.complete(jobId, {})).not.toBeNull();
    const rows = await pool.query('SELECT count(*)::int AS count FROM notifications');
    expect(rows.rows[0]?.count).toBe(0);
  });
});

describe('家庭事件通知', () => {
  it('成员加入 → 通知（幂等）；角色变更经 FamilyService.patchMember 触发', async () => {
    const memberId = await insertMember(familyA.familyId, 'viewer');
    const first = await uow.runSystem({ requestId: 'notify-joined' }, (tx) =>
      notifyMemberJoined(tx, { familyId: familyA.familyId, memberId, role: 'viewer' }),
    );
    const second = await uow.runSystem({ requestId: 'notify-joined-dup' }, (tx) =>
      notifyMemberJoined(tx, { familyId: familyA.familyId, memberId, role: 'viewer' }),
    );
    expect(first).toBe(true);
    expect(second).toBe(false);

    await familyService.patchMember(
      (await ownerSession(familyA)) as never,
      memberId,
      { role: 'admin' },
      { requestId: 'notify-role-change' },
    );
    const rows = await familyNotifications(familyA.familyId);
    expect(rows).toHaveLength(2);
    expect(rows.some((row) => row['title'] === '新成员加入')).toBe(true);
    expect(
      rows.some((row) => row['title'] === '成员角色变更' && row['target_id'] === memberId),
    ).toBe(true);

    const duplicatedRole = await uow.runSystem({ requestId: 'notify-role-dup' }, (tx) =>
      notifyMemberRoleChanged(tx, {
        familyId: familyA.familyId,
        memberId,
        fromRole: 'admin',
        toRole: 'admin',
      }),
    );
    expect(duplicatedRole).toBe(false);
  });

  it('跨家庭隔离：A 家庭通知对 B 家庭查看者不可见', async () => {
    const jobId = await insertJob(familyA.familyId, 'running');
    await jobs.complete(jobId, {});
    const viewerA = { familyId: familyA.familyId, memberId: familyA.memberId, userId: familyA.userId };
    const viewerB = { familyId: familyB.familyId, memberId: familyB.memberId, userId: familyB.userId };
    const executor = { query: pool.query.bind(pool) };
    const listA = await listNotifications(executor, viewerA, { limit: 10 }, []);
    const listB = await listNotifications(executor, viewerB, { limit: 10 }, []);
    expect(listA.rows).toHaveLength(1);
    expect(listB.rows).toHaveLength(0);
  });
});
