/**
 * 提醒与通知域契约测试（data-and-api §7.13）。
 *
 * 覆盖：通知/提醒字段对照、状态与免打扰语义、通知列表未读计数。
 * 权威：`docs/architecture/implementation/data-and-api.md` §7.13；ADR-110/147。
 */
import { describe, expect, it } from 'vitest';

import {
  ClearNotificationsResponse,
  Notification,
  NotificationIdParams,
  NotificationListResponse,
  NotificationsQuery,
  NotificationResponse,
  ReadAllResponse,
  Reminder,
  ReminderIdParams,
  ReminderListResponse,
  ReminderPatchRequest,
  ReminderResponse,
} from './notify.js';
import { notificationSample } from './__fixtures__/platform-samples.js';
import { expectRejects, expectShapeKeys, parseSample } from './__fixtures__/contract-helpers.js';

/** 合法提醒规则样例。 */
const reminderSample = {
  id: 'rem-1',
  type: 'low_stock' as const,
  enabled: true,
  lastRunAt: null,
  nextRunAt: '2026-11-09T08:00:00Z',
  updatedAt: '2026-11-08T09:00:00Z',
};

describe('通知与提醒字段对照', () => {
  it('请求/响应字段与文档一致', () => {
    expectShapeKeys(Notification, ['id', 'kind', 'title', 'body', 'state', 'target', 'createdAt', 'readAt']);
    expectShapeKeys(NotificationsQuery, ['cursor', 'limit', 'state', 'kind']);
    expectShapeKeys(NotificationListResponse, ['items', 'nextCursor', 'hasMore', 'unreadCount']);
    expectShapeKeys(NotificationResponse, ['notification']);
    expectShapeKeys(ReadAllResponse, ['updated']);
    expectShapeKeys(ClearNotificationsResponse, ['deleted']);
    expectShapeKeys(Reminder, ['id', 'type', 'enabled', 'lastRunAt', 'nextRunAt', 'updatedAt']);
    expectShapeKeys(ReminderListResponse, ['items']);
    expectShapeKeys(ReminderResponse, ['reminder']);
    expectShapeKeys(ReminderPatchRequest, ['enabled']);
    expectShapeKeys(NotificationIdParams, ['id']);
    expectShapeKeys(ReminderIdParams, ['id']);
  });
});

describe('通知与提醒样例与边界', () => {
  it('通知与列表响应可解析；未读计数非负', () => {
    parseSample(Notification, notificationSample);
    parseSample(NotificationResponse, { notification: notificationSample });
    parseSample(NotificationListResponse, {
      items: [notificationSample],
      nextCursor: null,
      hasMore: false,
      unreadCount: 1,
    });
    expectRejects(NotificationListResponse, [
      { items: [], nextCursor: null, hasMore: false, unreadCount: -1 },
    ]);
    expectRejects(Notification, [{ ...notificationSample, kind: 'promo' }]);
    expectRejects(Notification, [{ ...notificationSample, state: 'pending' }]);
  });

  it('全部清空响应的删除数非负；重复清空允许 deleted=0', () => {
    parseSample(ClearNotificationsResponse, { deleted: 0 });
    parseSample(ClearNotificationsResponse, { deleted: 3 });
    expectRejects(ClearNotificationsResponse, [{ deleted: -1 }]);
    expectRejects(ClearNotificationsResponse, [{ deleted: 1.5 }]);
  });

  it('提醒规则、开关与管理权限请求', () => {
    parseSample(Reminder, reminderSample);
    parseSample(ReminderListResponse, { items: [reminderSample] });
    parseSample(ReminderResponse, { reminder: reminderSample });
    parseSample(ReminderPatchRequest, { enabled: false });
    expectReminderBoundaries();
  });
});

/** 提醒类型边界断言。 */
function expectReminderBoundaries(): void {
  expectRejects(Reminder, [{ ...reminderSample, type: 'unknown' }]);
  parseSample(Reminder, { ...reminderSample, type: 'borrow_due' });
  expect(ReminderPatchRequest.parse({})).toEqual({});
}
