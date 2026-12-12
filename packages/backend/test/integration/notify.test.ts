/**
 * 通知/提醒模块集成测试（真实 PostgreSQL，无网络）。
 *
 * 覆盖：
 * - 通知生命周期：创建（幂等去重）、列表（游标/筛选/未读总数）、已读/忽略/全部已读、跨家庭隔离；
 * - 成员静默类型：展示与未读口径过滤，全部已读不改写静默类型；
 * - 家庭提醒规则：惰性初始化、只切开关、跨家庭 404；
 * - 提醒扫描：inbox 条件生成、同日去重、dismiss 免打扰窗口、窗口过后重新生成、
 *   库存端口未就绪时只产生 inbox 并计入跳过（不伪造低库存数据）。
 */
import type { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';

import { closePool } from '../../src/db/pool';
import { createUnitOfWork, type UnitOfWork } from '../../src/db/uow';
import { applyMigrations } from '../../src/migrations/runner';
import { createFamilyFixture, type FamilyFixture } from '../support/database-fixture';
import { createTestPool, resetPublicSchema } from '../support/test-database';
import { createNotifyServices, type NotifyServices } from '../../src/modules/notify/services';

/** 测试上下文。 */
interface NotifyTestContext {
  readonly pool: Pool;
  readonly uow: UnitOfWork;
  readonly family: FamilyFixture;
  readonly otherFamily: FamilyFixture;
  readonly notify: NotifyServices;
  close(): Promise<void>;
}

let context: NotifyTestContext;

/** 固定时钟（测试确定性）。 */
const NOW = new Date('2026-03-01T02:00:00.000Z');

/** 当前测试家庭通知查看者。 */
function viewerOf(family: FamilyFixture): { familyId: string; memberId: string; userId: string } {
  return {
    familyId: family.familyId,
    memberId: family.memberId,
    userId: family.userId,
  };
}

/** 连接池执行器。 */
function executor(): { query: Pool['query'] } {
  return { query: context.pool.query.bind(context.pool) };
}

/** 家庭作用域执行器（事务）。 */
async function inFamily<T>(family: FamilyFixture, work: (tx: { query: Pool['query'] }) => Promise<T>): Promise<T> {
  return context.uow.run(family.scope, { requestId: 'notify-it' }, work as never);
}

/** 读取未读数。 */
async function unreadCount(family: FamilyFixture): Promise<number> {
  return context.notify.notifications.unreadCount(executor(), viewerOf(family));
}

beforeAll(async () => {
  const connectionString = process.env['GUIWEI_TEST_DATABASE_URL'] ?? process.env['DATABASE_URL_TEST'];
  const pool = createTestPool(connectionString);
  await resetPublicSchema(pool);
  await applyMigrations(pool, { embeddingEnabled: false });
  const uow = createUnitOfWork({ pool });
  const family = await createFamilyFixture(pool);
  const otherFamily = await createFamilyFixture(pool);
  const notify = createNotifyServices({
    uow,
    inbox: {
      async countInbox(familyId: string): Promise<number> {
        return familyId === family.familyId ? 3 : 0;
      },
    },
    clock: () => NOW,
  });
  context = {
    pool,
    uow,
    family,
    otherFamily,
    notify,
    async close() {
      await closePool(pool);
    },
  };
});

beforeEach(async () => {
  for (const statement of [
    'DELETE FROM notifications',
    'DELETE FROM reminders',
    'DELETE FROM user_preferences',
  ]) {
    await context.pool.query(statement);
  }
});

afterAll(async () => {
  await context.close();
});

describe('通知生命周期', () => {
  it('创建幂等、列表/未读、已读与忽略、全部已读', async () => {
    const executorRef = executor();
    const first = await context.notify.notifications.create(executorRef, {
      familyId: context.family.familyId,
      memberId: null,
      kind: 'inbox',
      title: '有待归位的物品',
      body: '共有 3 件物品待归位。',
      dedupeKey: 'inbox:family:2026-03-01',
    });
    const duplicate = await context.notify.notifications.create(executorRef, {
      familyId: context.family.familyId,
      memberId: null,
      kind: 'inbox',
      title: '有待归位的物品',
      body: '共有 3 件物品待归位。',
      dedupeKey: 'inbox:family:2026-03-01',
    });
    expect(first).not.toBeNull();
    expect(duplicate).toBeNull();
    await context.notify.notifications.create(executorRef, {
      familyId: context.family.familyId,
      memberId: context.family.memberId,
      kind: 'system',
      title: '系统通知',
      dedupeKey: 'system:member:2026-03-01',
    });

    const list = await context.notify.notifications.list(executorRef, viewerOf(context.family), { limit: 20 });
    expect(list.items).toHaveLength(2);
    expect(list.unreadCount).toBe(2);
    expect(list.nextCursor).toBeNull();
    expect(list.items[0]?.kind).toBe('system');

    // 已读幂等
    const read = await inFamily(context.family, (tx) =>
      context.notify.notifications.markRead(tx as never, viewerOf(context.family), first?.id as string, NOW),
    );
    expect(read.notification.state).toBe('read');
    const readAgain = await inFamily(context.family, (tx) =>
      context.notify.notifications.markRead(tx as never, viewerOf(context.family), first?.id as string, NOW),
    );
    expect(readAgain.notification.readAt).toBe(read.notification.readAt);

    // 忽略另一条
    const listBefore = await context.notify.notifications.list(executorRef, viewerOf(context.family), {
      state: 'unread',
      limit: 20,
    });
    const unreadId = listBefore.items[0]?.id as string;
    const dismissed = await inFamily(context.family, (tx) =>
      context.notify.notifications.dismiss(tx as never, viewerOf(context.family), unreadId),
    );
    expect(dismissed.notification.state).toBe('dismissed');
    expect(await unreadCount(context.family)).toBe(0);

    // 全部已读：再建一条未读后执行
    await context.notify.notifications.create(executorRef, {
      familyId: context.family.familyId,
      memberId: null,
      kind: 'expiring',
      title: '临期提醒',
      dedupeKey: 'expiring:family:2026-03-01',
    });
    const updated = await inFamily(context.family, (tx) =>
      context.notify.notifications.readAll(tx as never, viewerOf(context.family), NOW),
    );
    expect(updated).toBe(1);
    expect(await unreadCount(context.family)).toBe(0);
  }, 60_000);

  it('游标分页稳定、非法游标 400、跨家庭 404', async () => {
    const executorRef = executor();
    for (const index of [1, 2, 3]) {
      await context.notify.notifications.create(executorRef, {
        familyId: context.family.familyId,
        memberId: null,
        kind: 'inbox',
        title: `通知 ${index}`,
        dedupeKey: `inbox:family:page-${index}`,
      });
    }
    const page1 = await context.notify.notifications.list(executorRef, viewerOf(context.family), { limit: 2 });
    expect(page1.items).toHaveLength(2);
    expect(page1.hasMore).toBe(true);
    const page2 = await context.notify.notifications.list(executorRef, viewerOf(context.family), {
      limit: 2,
      ...(page1.nextCursor === null ? {} : { cursor: page1.nextCursor }),
    });
    expect(page2.items).toHaveLength(1);
    expect(page2.items[0]?.id).not.toBe(page1.items[0]?.id);
    expect(page2.hasMore).toBe(false);

    await expect(
      context.notify.notifications.list(executorRef, viewerOf(context.family), {
        limit: 2,
        cursor: 'not-a-cursor',
      }),
    ).rejects.toMatchObject({ code: 'INVALID_CURSOR', statusCode: 400 });

    // 跨家庭不可见：另一家庭的通知对当前家庭 404
    const foreign = await context.notify.notifications.create(executorRef, {
      familyId: context.otherFamily.familyId,
      memberId: null,
      kind: 'inbox',
      title: '别的家庭',
      dedupeKey: 'inbox:family:foreign',
    });
    await expect(
      inFamily(context.family, (tx) =>
        context.notify.notifications.markRead(tx as never, viewerOf(context.family), foreign?.id as string, NOW),
      ),
    ).rejects.toMatchObject({ code: 'NOT_FOUND', statusCode: 404 });
  }, 60_000);

  it('keyset 游标保留数据库微秒精度：同毫秒多行分页不重不漏', async () => {
    const ids = [randomUUID(), randomUUID(), randomUUID()];
    const timestamps = [
      '2026-03-02T03:04:05.123001Z',
      '2026-03-02T03:04:05.123002Z',
      '2026-03-02T03:04:05.123003Z',
    ];
    for (const [index, id] of ids.entries()) {
      await context.pool.query(
        `INSERT INTO notifications (id, family_id, member_id, kind, title, dedupe_key, created_at)
         VALUES ($1, $2, NULL, 'inbox', $3, $4, $5::timestamptz)`,
        [id, context.family.familyId, `同毫秒通知 ${index}`, `inbox:family:same-ms-${index}`, timestamps[index]],
      );
    }

    const seen: string[] = [];
    let cursor: string | undefined;
    for (let pageIndex = 0; pageIndex < 4; pageIndex += 1) {
      const page = await context.notify.notifications.list(executor(), viewerOf(context.family), {
        limit: 2,
        ...(cursor === undefined ? {} : { cursor }),
      });
      seen.push(...page.items.map((item) => item.id));
      if (!page.hasMore) break;
      expect(page.nextCursor).not.toBeNull();
      cursor = page.nextCursor ?? undefined;
    }

    expect(seen).toHaveLength(3);
    expect(new Set(seen).size).toBe(3);
    expect(seen).toEqual([ids[2], ids[1], ids[0]]);
  }, 60_000);

  it('成员静默类型：列表/未读过滤，全部已读不静默改写', async () => {
    const executorRef = executor();
    await context.pool.query(
      `INSERT INTO user_preferences (user_id, notification_prefs) VALUES ($1, $2::jsonb)`,
      [context.family.userId, JSON.stringify({ mutedKinds: ['inbox'] })],
    );
    await context.notify.notifications.create(executorRef, {
      familyId: context.family.familyId,
      memberId: null,
      kind: 'inbox',
      title: '待归位',
      dedupeKey: 'inbox:family:muted',
    });
    await context.notify.notifications.create(executorRef, {
      familyId: context.family.familyId,
      memberId: null,
      kind: 'low_stock',
      title: '低库存',
      dedupeKey: 'low_stock:family:muted',
    });
    const list = await context.notify.notifications.list(executorRef, viewerOf(context.family), { limit: 20 });
    expect(list.items.map((item) => item.kind)).toEqual(['low_stock']);
    expect(list.unreadCount).toBe(1);
    const updated = await inFamily(context.family, (tx) =>
      context.notify.notifications.readAll(tx as never, viewerOf(context.family), NOW),
    );
    expect(updated).toBe(1);
    const inboxRows = await context.pool.query(
      "SELECT state FROM notifications WHERE kind = 'inbox' AND family_id = $1",
      [context.family.familyId],
    );
    expect(inboxRows.rows[0]?.state).toBe('unread');
  }, 60_000);
});

describe('提醒规则与扫描', () => {
  it('规则惰性初始化、只切开关、跨家庭 404', async () => {
    const reminders = await inFamily(context.family, (tx) =>
      context.notify.reminders.list(tx as never, viewerOf(context.family), NOW),
    );
    expect(reminders.items.map((item) => item.type).sort()).toEqual(
      ['expired', 'expiring', 'inbox', 'low_stock'].sort(),
    );
    const inboxRow = reminders.items.find((item) => item.type === 'inbox');
    expect(inboxRow?.enabled).toBe(true);

    const patched = await inFamily(context.family, (tx) =>
      context.notify.reminders.update(tx as never, viewerOf(context.family), inboxRow?.id as string, {
        enabled: false,
      }),
    );
    expect(patched.reminder.enabled).toBe(false);
    const listedAgain = await inFamily(context.family, (tx) =>
      context.notify.reminders.list(tx as never, viewerOf(context.family), NOW),
    );
    expect(listedAgain.items.find((item) => item.type === 'inbox')?.enabled).toBe(false);

    await expect(
      inFamily(context.family, (tx) =>
        context.notify.reminders.update(tx as never, viewerOf(context.family), inboxRow?.id as string, {
          enabled: true,
        }),
      ),
    ).resolves.toMatchObject({ reminder: { enabled: true } });

    // 另一家庭不能改当前家庭提醒（家庭作用域内按 family_id 过滤）
    await expect(
      inFamily(context.otherFamily, (tx) =>
        context.notify.reminders.update(tx as never, viewerOf(context.otherFamily), inboxRow?.id as string, {
          enabled: false,
        }),
      ),
    ).rejects.toMatchObject({ code: 'NOT_FOUND', statusCode: 404 });
  }, 60_000);

  it('扫描生成 inbox 提醒：同日去重、dismiss 免打扰、窗口过期后重新生成', async () => {
    const first = await inFamily(context.family, (tx) =>
      context.notify.scan.scanFamily(tx as never, context.family.familyId, NOW),
    );
    expect(first.created).toBe(1);
    expect(first.skipped).toBeGreaterThanOrEqual(3); // inventory 端口未就绪，低库存/临期/过期跳过

    const notifications = await context.pool.query(
      'SELECT id, kind, title FROM notifications WHERE family_id = $1',
      [context.family.familyId],
    );
    expect(notifications.rows).toHaveLength(1);
    expect(notifications.rows[0]?.kind).toBe('inbox');

    // 同日再次扫描：去重，不重复打扰
    const second = await inFamily(context.family, (tx) =>
      context.notify.scan.scanFamily(tx as never, context.family.familyId, NOW),
    );
    expect(second.created).toBe(0);
    const afterSecond = await context.pool.query('SELECT count(*)::int AS count FROM notifications');
    expect(afterSecond.rows[0]?.count).toBe(1);

    // dismiss 后 7 天内不再生成
    await inFamily(context.family, (tx) =>
      context.notify.notifications.dismiss(tx as never, viewerOf(context.family), notifications.rows[0]?.id as string),
    );
    const third = await inFamily(context.family, (tx) =>
      context.notify.scan.scanFamily(tx as never, context.family.familyId, new Date(NOW.getTime() + 24 * 60 * 60 * 1_000)),
    );
    expect(third.created).toBe(0);

    // 窗口过期（8 天后）重新生成
    const later = new Date(NOW.getTime() + 8 * 24 * 60 * 60 * 1_000);
    const fourth = await inFamily(context.family, (tx) =>
      context.notify.scan.scanFamily(tx as never, context.family.familyId, later),
    );
    expect(fourth.created).toBe(1);
    const afterFourth = await context.pool.query(
      "SELECT count(*)::int AS count FROM notifications WHERE state IN ('unread','read')",
    );
    expect(afterFourth.rows[0]?.count).toBe(1);
  }, 60_000);

  it('待归位为 0 的家庭不产生通知；到期家庭列表按提醒规则返回', async () => {
    const before = await inFamily(context.family, (tx) =>
      context.notify.reminders.list(tx as never, viewerOf(context.family), NOW),
    );
    expect(before.items).toHaveLength(4);
    const due = await context.notify.scan.listDueFamilies(executor(), NOW);
    expect(due).toContain(context.family.familyId);
    expect(due).not.toContain(context.otherFamily.familyId);

    const other = await inFamily(context.otherFamily, (tx) =>
      context.notify.scan.scanFamily(tx as never, context.otherFamily.familyId, NOW),
    );
    expect(other.created).toBe(0);
  }, 60_000);
});
