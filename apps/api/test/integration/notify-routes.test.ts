/**
 * 通知与提醒路由 L3 契约测试（data-and-api §7.13、§7.15 首页回填）。
 *
 * 覆盖：未登录 401、通知列表 schema/筛选/游标分页/非法游标、已读/忽略/全部已读、
 * 跨家庭 404、提醒规则惰性初始化与（viewer 403 / admin 200）开关、首页 `reminders`/
 * `notifications.unreadCount` 真实回填（≤5 条提醒卡）。
 *
 * 说明：首版不新增通知 SSE 端点（ADR-147 / §6.9：SSE 只承载任务进度），通知中心用轮询 + ETag 口径。
 */
import { randomUUID } from 'node:crypto';

import {
  ClearNotificationsResponse,
  HomeSummaryResponse,
  NotificationListResponse,
  NotificationResponse,
  Problem,
  ReadAllResponse,
  ReminderListResponse,
  ReminderResponse,
} from '@guiwei/shared';
import { afterEach, describe, expect, it } from 'vitest';

import { injectJson } from '../../../../tests/helpers/fastify-inject';
import { createFamilyFixture } from '../../../../packages/backend/test/support/database-fixture';
import { asInjectable } from '../support/inject-adapter';
import { createApiTestContext, type ApiTestContext } from '../support/api-test-fixture';

/** 已创建上下文（测试结束统一关闭）。 */
const contexts: ApiTestContext[] = [];

afterEach(async () => {
  while (contexts.length > 0) {
    await contexts.pop()?.close();
  }
});

/** 创建上下文并入栈。 */
async function createContext(options: { readonly role?: 'admin' | 'editor' | 'viewer' } = {}): Promise<ApiTestContext> {
  const context = await createApiTestContext(options.role === undefined ? {} : { sessionRole: options.role });
  contexts.push(context);
  return context;
}

/** 直接写入一条通知（构造测试数据；业务写入经服务，此处只造读路径数据）。 */
async function seedNotification(
  context: ApiTestContext,
  input: {
    readonly kind?: 'inbox' | 'low_stock' | 'expiring' | 'system';
    readonly title?: string;
    readonly state?: 'unread' | 'read' | 'dismissed';
    readonly memberId?: string | null;
  } = {},
): Promise<string> {
  const id = randomUUID();
  await context.pool.query(
    `INSERT INTO notifications (id, family_id, member_id, kind, title, body, state, dedupe_key)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      id,
      context.family.familyId,
      input.memberId ?? null,
      input.kind ?? 'inbox',
      input.title ?? '测试通知',
      '正文',
      input.state ?? 'unread',
      `test:${id}`,
    ],
  );
  return id;
}

/**
 * 在当前家庭内创建另一名成员，返回 `family_members.id`。
 *
 * 用途：构造“同事的私人通知”，验证家庭内成员定向通知的可见性隔离。
 * 约束：必须写入真实 `family_members` 行，`notifications.member_id` 有指向
 * `family_members(id)` 的外键，不能用随机 UUID 冒充成员。
 *
 * @param context 已创建家庭的测试上下文。
 * @returns 新成员 ID（角色 editor，与当前 owner 同家庭）。
 */
async function createOtherMember(context: ApiTestContext): Promise<string> {
  const userId = randomUUID();
  const memberId = randomUUID();
  await context.pool.query(`INSERT INTO users (id, login_id, display_name) VALUES ($1, $2, $3)`, [
    userId,
    `other-member-${userId.slice(0, 8)}`,
    '其他成员',
  ]);
  await context.pool.query(
    `INSERT INTO family_members (id, family_id, user_id, role) VALUES ($1, $2, $3, 'editor')`,
    [memberId, context.family.familyId, userId],
  );
  return memberId;
}

describe('通知端点', () => {
  it('未登录 401；列表 schema、筛选与未读总数一致', async () => {
    const anonymous = await createApiTestContext({ session: null });
    contexts.push(anonymous);
    const unauthorized = await injectJson(asInjectable(anonymous.app), {
      method: 'GET',
      url: '/api/v1/notify/notifications',
    });
    expect(unauthorized.statusCode).toBe(401);
    expect(Problem.parse(unauthorized.body).code).toBe('AUTH_REQUIRED');

    const context = await createContext();
    const empty = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'GET',
      url: '/api/v1/notify/notifications',
    });
    expect(empty.statusCode).toBe(200);
    const emptyList = NotificationListResponse.parse(empty.body);
    expect(emptyList.items).toEqual([]);
    expect(emptyList.unreadCount).toBe(0);

    await seedNotification(context, { kind: 'inbox', title: '待归位' });
    await seedNotification(context, { kind: 'low_stock', title: '低库存' });
    await seedNotification(context, { kind: 'low_stock', title: '已读低库存', state: 'read' });

    const list = NotificationListResponse.parse(
      (
        await injectJson<Record<string, unknown>>(asInjectable(context.app), {
          method: 'GET',
          url: '/api/v1/notify/notifications',
        })
      ).body,
    );
    expect(list.items).toHaveLength(3);
    expect(list.unreadCount).toBe(2);
    expect(list.nextCursor).toBeNull();

    const lowStockOnly = NotificationListResponse.parse(
      (
        await injectJson<Record<string, unknown>>(asInjectable(context.app), {
          method: 'GET',
          url: '/api/v1/notify/notifications?kind=low_stock&state=unread',
        })
      ).body,
    );
    expect(lowStockOnly.items).toHaveLength(1);
    expect(lowStockOnly.items[0]?.title).toBe('低库存');
    expect(lowStockOnly.unreadCount).toBe(2);
  }, 90_000);

  it('游标分页稳定；非法游标 400 INVALID_CURSOR', async () => {
    const context = await createContext();
    for (const index of [1, 2, 3]) {
      await seedNotification(context, { title: `分页通知 ${index}` });
    }
    const first = NotificationListResponse.parse(
      (
        await injectJson<Record<string, unknown>>(asInjectable(context.app), {
          method: 'GET',
          url: '/api/v1/notify/notifications?limit=2',
        })
      ).body,
    );
    expect(first.items).toHaveLength(2);
    expect(first.hasMore).toBe(true);
    const second = NotificationListResponse.parse(
      (
        await injectJson<Record<string, unknown>>(asInjectable(context.app), {
          method: 'GET',
          url: `/api/v1/notify/notifications?limit=2&cursor=${encodeURIComponent(first.nextCursor ?? '')}`,
        })
      ).body,
    );
    expect(second.items).toHaveLength(1);
    expect(second.hasMore).toBe(false);
    expect(second.items[0]?.id).not.toBe(first.items[0]?.id);

    const invalid = await injectJson(asInjectable(context.app), {
      method: 'GET',
      url: '/api/v1/notify/notifications?cursor=broken-cursor',
    });
    expect(invalid.statusCode).toBe(400);
    expect(Problem.parse(invalid.body).code).toBe('INVALID_CURSOR');
  }, 90_000);

  it('已读/忽略/全部已读幂等；跨家庭 404', async () => {
    const context = await createContext();
    const readId = await seedNotification(context, { title: '待读' });
    const dismissId = await seedNotification(context, { title: '待忽略' });

    const read = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'POST',
      url: `/api/v1/notify/notifications/${readId}/read`,
    });
    expect(read.statusCode).toBe(200);
    const readResponse = NotificationResponse.parse(read.body);
    expect(readResponse.notification.state).toBe('read');
    expect(readResponse.notification.readAt).not.toBeNull();
    const readAgain = NotificationResponse.parse(
      (
        await injectJson<Record<string, unknown>>(asInjectable(context.app), {
          method: 'POST',
          url: `/api/v1/notify/notifications/${readId}/read`,
        })
      ).body,
    );
    expect(readAgain.notification.readAt).toBe(readResponse.notification.readAt);

    const dismissed = NotificationResponse.parse(
      (
        await injectJson<Record<string, unknown>>(asInjectable(context.app), {
          method: 'POST',
          url: `/api/v1/notify/notifications/${dismissId}/dismiss`,
        })
      ).body,
    );
    expect(dismissed.notification.state).toBe('dismissed');

    await seedNotification(context, { title: '另一条未读' });
    const readAll = ReadAllResponse.parse(
      (
        await injectJson<Record<string, unknown>>(asInjectable(context.app), {
          method: 'POST',
          url: '/api/v1/notify/read-all',
          payload: {},
        })
      ).body,
    );
    expect(readAll.updated).toBe(1);

    // 跨家庭/不存在统一 404
    const otherFamily = await createFamilyFixture(context.pool);
    const foreignId = randomUUID();
    await context.pool.query(
      `INSERT INTO notifications (id, family_id, kind, title, state, dedupe_key)
       VALUES ($1, $2, 'inbox', '别的家庭', 'unread', $3)`,
      [foreignId, otherFamily.familyId, `foreign:${foreignId}`],
    );
    const crossFamily = await injectJson(asInjectable(context.app), {
      method: 'POST',
      url: `/api/v1/notify/notifications/${foreignId}/read`,
    });
    expect(crossFamily.statusCode).toBe(404);
    expect(Problem.parse(crossFamily.body).code).toBe('NOT_FOUND');
    const missing = await injectJson(asInjectable(context.app), {
      method: 'POST',
      url: `/api/v1/notify/notifications/${randomUUID()}/read`,
    });
    expect(missing.statusCode).toBe(404);
  }, 90_000);

  it('全部清空幂等：只删当前家庭中本人可见的通知、写审计计数、重复清空 deleted=0', async () => {
    const context = await createContext();
    const currentMemberId = context.session?.scope?.memberId as string;
    await seedNotification(context, { title: '家庭广播' });
    await seedNotification(context, { title: '直接通知', memberId: currentMemberId });
    await seedNotification(context, {
      title: '已读直接通知',
      state: 'read',
      memberId: currentMemberId,
    });
    // 同事的私人通知与另一家庭的通知都不可见，不得被清空。
    const otherMemberId = await createOtherMember(context);
    const invisible = await seedNotification(context, {
      title: '其他成员通知',
      memberId: otherMemberId,
    });
    const otherFamily = await createFamilyFixture(context.pool);
    const foreignId = randomUUID();
    await context.pool.query(
      `INSERT INTO notifications (id, family_id, kind, title, state, dedupe_key)
       VALUES ($1, $2, 'inbox', '别的家庭', 'unread', $3)`,
      [foreignId, otherFamily.familyId, `foreign-clear:${foreignId}`],
    );

    const cleared = ClearNotificationsResponse.parse(
      (
        await injectJson<Record<string, unknown>>(asInjectable(context.app), {
          method: 'POST',
          url: '/api/v1/notify/clear',
          payload: {},
        })
      ).body,
    );
    // 家庭广播 + 本人直接通知（含已读）共 3 条；其他成员与跨家庭的行保留。
    expect(cleared.deleted).toBe(3);

    const remaining = await context.pool.query<{ id: string }>(
      'SELECT id FROM notifications WHERE family_id = $1 ORDER BY id',
      [context.family.familyId],
    );
    expect(remaining.rows.map((row) => row.id).sort()).toEqual(
      [invisible].sort(),
    );
    const foreign = await context.pool.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM notifications WHERE family_id = $1',
      [otherFamily.familyId],
    );
    expect(foreign.rows[0]?.count).toBe(1);

    const list = NotificationListResponse.parse(
      (
        await injectJson<Record<string, unknown>>(asInjectable(context.app), {
          method: 'GET',
          url: '/api/v1/notify/notifications',
        })
      ).body,
    );
    expect(list.items).toEqual([]);
    expect(list.unreadCount).toBe(0);

    const repeated = ClearNotificationsResponse.parse(
      (
        await injectJson<Record<string, unknown>>(asInjectable(context.app), {
          method: 'POST',
          url: '/api/v1/notify/clear',
          payload: {},
        })
      ).body,
    );
    expect(repeated.deleted).toBe(0);

    const audit = await context.pool.query<{ action: string; summary: { deleted: number }; entity_type: string }>(
      `SELECT action, summary, entity_type
         FROM audit_logs
        WHERE family_id = $1 AND action = 'notify.notifications.clear'
        ORDER BY created_at`,
      [context.family.familyId],
    );
    expect(audit.rows).toHaveLength(2);
    expect(audit.rows[0]?.entity_type).toBe('notification');
    expect(audit.rows[0]?.summary.deleted).toBe(3);
    expect(audit.rows[1]?.summary.deleted).toBe(0);
  }, 90_000);
});

describe('提醒规则端点', () => {
  it('成员可读、家管可切开关、viewer 403；未登录 401', async () => {
    const anonymous = await createApiTestContext({ session: null });
    contexts.push(anonymous);
    expect(
      (await injectJson(asInjectable(anonymous.app), { method: 'GET', url: '/api/v1/notify/reminders' })).statusCode,
    ).toBe(401);

    // 每次 createApiTestContext 会重建 schema，因此同一用例内按「创建即用」顺序验证。

    // viewer：可读（200），切开关 403。
    const viewer = await createContext({ role: 'viewer' });
    const viewerRead = ReminderListResponse.parse(
      (
        await injectJson<Record<string, unknown>>(asInjectable(viewer.app), {
          method: 'GET',
          url: '/api/v1/notify/reminders',
        })
      ).body,
    );
    expect(viewerRead.items).toHaveLength(4);
    const viewerInbox = viewerRead.items.find((item) => item.type === 'inbox');
    const viewerPatch = await injectJson(asInjectable(viewer.app), {
      method: 'PATCH',
      url: `/api/v1/notify/reminders/${viewerInbox?.id as string}`,
      payload: { enabled: false },
    });
    expect(viewerPatch.statusCode).toBe(403);

    // admin：可读并切换开关，读取反映持久化结果。
    const admin = await createContext({ role: 'admin' });
    const adminRead = ReminderListResponse.parse(
      (
        await injectJson<Record<string, unknown>>(asInjectable(admin.app), {
          method: 'GET',
          url: '/api/v1/notify/reminders',
        })
      ).body,
    );
    const inboxReminder = adminRead.items.find((item) => item.type === 'inbox');
    expect(inboxReminder?.enabled).toBe(true);
    const patched = ReminderResponse.parse(
      (
        await injectJson<Record<string, unknown>>(asInjectable(admin.app), {
          method: 'PATCH',
          url: `/api/v1/notify/reminders/${inboxReminder?.id as string}`,
          payload: { enabled: false },
        })
      ).body,
    );
    expect(patched.reminder.enabled).toBe(false);
    const afterPatch = ReminderListResponse.parse(
      (
        await injectJson<Record<string, unknown>>(asInjectable(admin.app), {
          method: 'GET',
          url: '/api/v1/notify/reminders',
        })
      ).body,
    );
    expect(afterPatch.items.find((item) => item.type === 'inbox')?.enabled).toBe(false);
  }, 120_000);
});

describe('首页通知回填', () => {
  it('unreadCount 与 reminders 取真实未读通知（≤5），已读/忽略不计入', async () => {
    const context = await createContext();
    for (const index of [1, 2, 3, 4, 5, 6]) {
      await seedNotification(context, { title: `未读 ${index}` });
    }
    await seedNotification(context, { title: '已读', state: 'read' });
    await seedNotification(context, { title: '已忽略', state: 'dismissed' });

    const summary = HomeSummaryResponse.parse(
      (
        await injectJson<Record<string, unknown>>(asInjectable(context.app), {
          method: 'GET',
          url: '/api/v1/home/summary',
        })
      ).body,
    );
    expect(summary.notifications.unreadCount).toBe(6);
    expect(summary.reminders).toHaveLength(5);
    expect(summary.reminders.every((reminder) => reminder.state === 'unread')).toBe(true);
  }, 90_000);
});
