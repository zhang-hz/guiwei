/**
 * 通知/提醒真实链路行为用例（P3i/P9 expand task-88）。
 *
 * 真实 PostgreSQL + 真实 HTTP + Cookie 会话；通知数据以测试夹具直接写入（真实链路无公开创建端点），
 * 覆盖列表/未读筛选/游标分页/单条已读/全部已读/忽略、跨家庭隔离、权限，以及提醒列表与开关（admin）。
 *
 * 运行：
 *   pnpm --filter @guiwei/backend build
 *   pnpm -w exec vitest run --config tests/security/notify/vitest.notify.config.ts
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  createClientForToken,
  createMemberSession,
  createRealApiContext,
  createSession,
  type RealApiContext,
} from '../../../apps/api/test/support/real-link-api-context.ts';
import type { ApiClient } from '../../helpers/api-client.ts';

let context: RealApiContext;
let ownerClient: ApiClient;
let adminClient: ApiClient;
let viewerClient: ApiClient;
let otherFamilyClient: ApiClient;
let reminderId: string;
let unreadId: string;
let readId: string;
let dismissedId: string;

/** Problem code。 */
function codeOf(response: { problem?: { code?: string } }): string | undefined {
  return response.problem?.code;
}

/** 插入通知夹具（真实表；通知由业务事件生成，测试无公开创建端点）。 */
async function insertNotification(input: {
  id: string;
  kind: string;
  title: string;
  state: 'unread' | 'read' | 'dismissed';
  dedupeKey: string;
  createdAt: string;
  memberId: string | null;
  targetId?: string | null;
}): Promise<void> {
  await context.pool.query(
    `INSERT INTO notifications
      (id, family_id, member_id, kind, target_type, target_id, title, body, state, dedupe_key, created_at, read_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
    [
      input.id,
      context.family.familyId,
      input.memberId,
      input.kind,
      input.targetId === undefined || input.targetId === null ? null : 'item',
      input.targetId ?? null,
      input.title,
      `${input.title} 正文`,
      input.state,
      input.dedupeKey,
      input.createdAt,
      input.state === 'read' ? new Date().toISOString() : null,
    ],
  );
}

beforeAll(async () => {
  context = await createRealApiContext();
  const owner = await createSession(context, {
    userId: context.family.userId,
    familyId: context.family.familyId,
    memberId: context.family.memberId,
    role: 'owner',
  });
  ownerClient = createClientForToken(context, owner.token);
  const admin = await createMemberSession(context, 'admin');
  adminClient = createClientForToken(context, admin.token);
  const viewer = await createMemberSession(context, 'viewer');
  viewerClient = createClientForToken(context, viewer.token);

  const otherUserId = crypto.randomUUID();
  const otherFamilyId = crypto.randomUUID();
  await context.pool.query('INSERT INTO users (id, login_id, display_name) VALUES ($1, $2, $3)', [
    otherUserId,
    `other-notify-${otherUserId.slice(0, 8)}`,
    '其他家庭',
  ]);
  await context.pool.query('INSERT INTO families (id, name, owner_user_id) VALUES ($1, $2, $3)', [
    otherFamilyId,
    '其他家庭',
    otherUserId,
  ]);
  const otherMemberId = crypto.randomUUID();
  await context.pool.query(
    'INSERT INTO family_members (id, family_id, user_id, role) VALUES ($1, $2, $3, $4)',
    [otherMemberId, otherFamilyId, otherUserId, 'owner'],
  );
  const otherSession = await createSession(context, {
    userId: otherUserId,
    familyId: otherFamilyId,
    memberId: otherMemberId,
    role: 'owner',
  });
  otherFamilyClient = createClientForToken(context, otherSession.token);

  unreadId = crypto.randomUUID();
  readId = crypto.randomUUID();
  dismissedId = crypto.randomUUID();
  const now = Date.now();
  await insertNotification({
    id: unreadId,
    kind: 'inbox',
    title: '待归位通知一',
    state: 'unread',
    dedupeKey: `qa-unread-${unreadId}`,
    createdAt: new Date(now - 3000).toISOString(),
    memberId: context.family.memberId,
  });
  await insertNotification({
    id: readId,
    kind: 'low_stock',
    title: '低库存通知二',
    state: 'read',
    dedupeKey: `qa-read-${readId}`,
    createdAt: new Date(now - 2000).toISOString(),
    memberId: context.family.memberId,
  });
  await insertNotification({
    id: dismissedId,
    kind: 'seasonal',
    title: '换季通知三',
    state: 'dismissed',
    dedupeKey: `qa-dismissed-${dismissedId}`,
    createdAt: new Date(now - 1000).toISOString(),
    memberId: context.family.memberId,
  });
  // 追加两条未读用于分页。
  for (let index = 0; index < 2; index += 1) {
    await insertNotification({
      id: crypto.randomUUID(),
      kind: 'system',
      title: `分页通知-${index}`,
      state: 'unread',
      dedupeKey: `qa-page-${index}-${now}`,
      createdAt: new Date(now - 500 - index * 100).toISOString(),
      memberId: context.family.memberId,
    });
  }

  reminderId = crypto.randomUUID();
  await context.pool.query(
    `INSERT INTO reminders (id, family_id, type, enabled, rule, next_run_at)
     VALUES ($1, $2, 'inbox', true, '{}'::jsonb, now())`,
    [reminderId, context.family.familyId],
  );
}, 180_000);

afterAll(async () => {
  await context?.close();
});

describe('真实链路：通知列表/分页/隔离', () => {
  it('列表含未读数、未读筛选、游标分页无重复', async () => {
    const list = await ownerClient.get<{
      items: Array<{ id: string; state: string }>;
      nextCursor: string | null;
      hasMore: boolean;
      unreadCount: number;
    }>('/notify/notifications');
    expect(list.status).toBe(200);
    expect(list.body.items.length).toBeGreaterThanOrEqual(2);
    expect(list.body.unreadCount).toBeGreaterThanOrEqual(3);

    const unread = await ownerClient.get<{ items: Array<{ state: string }> }>(
      '/notify/notifications?state=unread',
    );
    expect(unread.status).toBe(200);
    expect(unread.body.items.every((item) => item.state === 'unread')).toBe(true);

    const first = await ownerClient.get<{
      items: Array<{ id: string }>;
      hasMore: boolean;
      nextCursor: string | null;
    }>('/notify/notifications?limit=2');
    expect(first.status).toBe(200);
    expect(first.body.items.length).toBe(2);
    expect(first.body.hasMore).toBe(true);
    expect(first.body.nextCursor).toBeTruthy();
    const second = await ownerClient.get<{ items: Array<{ id: string }> }>(
      `/notify/notifications?limit=2&cursor=${encodeURIComponent(first.body.nextCursor!)}`,
    );
    expect(second.status).toBe(200);
    expect(second.body.items.map((item) => item.id)).not.toContain(first.body.items[0]!.id);
  });

  it('跨家庭隔离：其他家庭列表为空；访问本家庭通知 read 404', async () => {
    const other = await otherFamilyClient.get<{ items: unknown[]; unreadCount: number }>(
      '/notify/notifications',
    );
    expect(other.status).toBe(200);
    expect(other.body.items).toEqual([]);
    expect(other.body.unreadCount).toBe(0);

    const cross = await otherFamilyClient.post(`/notify/notifications/${unreadId}/read`, { body: {} });
    expect(cross.status).toBe(404);
    expect(codeOf(cross)).toBe('NOT_FOUND');
  });
});

describe('真实链路：已读/全部已读/忽略', () => {
  it('单条已读、全部已读、忽略与未登录 401', async () => {
    const anonymous = await fetch(`${context.apiBaseUrl}/notify/notifications`);
    expect(anonymous.status).toBe(401);

    const read = await ownerClient.post<{ notification: { state: string } }>(
      `/notify/notifications/${unreadId}/read`,
      { body: {} },
    );
    expect(read.status).toBe(200);
    expect(read.body.notification.state).toBe('read');
    const unreadAfter = await ownerClient.get<{ items: Array<{ id: string }> }>(
      '/notify/notifications?state=unread',
    );
    expect(unreadAfter.body.items.map((item) => item.id)).not.toContain(unreadId);

    const readAll = await ownerClient.post<{ updated: number }>('/notify/read-all', { body: {} });
    expect(readAll.status).toBe(200);
    expect(readAll.body.updated).toBeGreaterThanOrEqual(2);
    const remaining = await ownerClient.get<{ items: unknown[] }>('/notify/notifications?state=unread');
    expect(remaining.body.items).toEqual([]);

    const dismiss = await ownerClient.post(`/notify/notifications/${readId}/dismiss`, { body: {} });
    expect([200, 204]).toContain(dismiss.status);
    const dismissed = await ownerClient.get<{ items: Array<{ id: string; state: string }> }>(
      '/notify/notifications?state=dismissed',
    );
    expect(dismissed.status).toBe(200);
    expect(dismissed.body.items.map((item) => item.id)).toContain(readId);
  });
});

describe('真实链路：提醒与权限', () => {
  it('member 可读提醒；admin 可开关；viewer 403', async () => {
    const list = await viewerClient.get<{ items: Array<{ id: string; type: string; enabled: boolean }> }>(
      '/notify/reminders',
    );
    expect(list.status).toBe(200);
    expect(list.body.items.some((item) => item.id === reminderId)).toBe(true);

    const forbidden = await viewerClient.patch(`/notify/reminders/${reminderId}`, {
      body: { enabled: false },
    });
    expect(forbidden.status).toBe(403);

    const patched = await adminClient.patch<{ reminder: { id: string; enabled: boolean } }>(
      `/notify/reminders/${reminderId}`,
      { body: { enabled: false } },
    );
    expect(patched.status).toBe(200);
    expect(patched.body.reminder.enabled).toBe(false);

    const ownerPatched = await ownerClient.patch<{ reminder: { enabled: boolean } }>(
      `/notify/reminders/${reminderId}`,
      { body: { enabled: true } },
    );
    expect(ownerPatched.status).toBe(200);
    expect(ownerPatched.body.reminder.enabled).toBe(true);
  });

  it('通知未知 id 404；非法筛选 422', async () => {
    const missing = await ownerClient.post(`/notify/notifications/${crypto.randomUUID()}/read`, { body: {} });
    expect(missing.status).toBe(404);
    const invalid = await ownerClient.get('/notify/notifications?state=bogus');
    expect(invalid.status).toBe(422);
    const invalidReminder = await ownerClient.patch(`/notify/reminders/${crypto.randomUUID()}`, {
      body: { enabled: false },
    });
    expect(invalidReminder.status).toBe(404);
  });
});
