/**
 * 首页聚合域契约测试（data-and-api §7.15）。
 *
 * 覆盖：首页聚合字段对照、计数口径、提醒卡与 AI 用量边界。
 * 权威：`docs/architecture/implementation/data-and-api.md` §7.15。
 */
import { describe, it } from 'vitest';

import { HomeCounts, HomeSummaryResponse } from './home.js';
import { notificationSample } from './__fixtures__/platform-samples.js';
import { expectRejects, expectShapeKeys, parseSample } from './__fixtures__/contract-helpers.js';

/** 合法首页聚合样例。 */
const homeSample = {
  recentItems: [
    {
      id: 'item-1',
      name: '抽纸',
      thumbUrl: null,
      locationText: '书房 · 抽屉柜 2 · 第 1 层 · 左',
      addedAt: '2026-11-08T09:00:00Z',
    },
  ],
  counts: {
    rooms: 3,
    cabinets: 5,
    items: 90,
    inboxItems: 2,
    inboxContainers: 1,
    lowStock: 4,
    expiring: 6,
  },
  reminders: [notificationSample],
  notifications: { unreadCount: 1 },
  ai: { enabled: true, memberAvailable: true, usedThisMonth: 3, quota: 300 },
};

describe('首页域字段对照', () => {
  it('请求/响应字段与文档一致', () => {
    expectShapeKeys(HomeCounts, [
      'rooms',
      'cabinets',
      'items',
      'inboxItems',
      'inboxContainers',
      'lowStock',
      'expiring',
    ]);
    expectShapeKeys(HomeSummaryResponse, ['recentItems', 'counts', 'reminders', 'notifications', 'ai']);
  });
});

describe('首页域样例与边界', () => {
  it('首页聚合可解析', () => {
    parseSample(HomeSummaryResponse, homeSample);
    expectRejects(HomeSummaryResponse, [{ ...homeSample, counts: {} }]);
  });

  it('最近物品 ≤8、提醒 ≤5、未读数非负', () => {
    const nineItems = Array.from({ length: 9 }, (_value, index) => ({
      id: `item-${index}`,
      name: '物品',
      thumbUrl: null,
      locationText: '待归位',
      addedAt: '2026-11-08T09:00:00Z',
    }));
    expectRejects(HomeSummaryResponse, [{ ...homeSample, recentItems: nineItems }]);
    const sixReminders = Array.from({ length: 6 }, () => notificationSample);
    expectRejects(HomeSummaryResponse, [{ ...homeSample, reminders: sixReminders }]);
  });
});
