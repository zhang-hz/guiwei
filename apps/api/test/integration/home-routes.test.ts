import { HomeSummaryResponse, Problem } from '@guiwei/shared';
import { afterEach, describe, expect, it } from 'vitest';

import { injectJson } from '../../../../tests/helpers/fastify-inject';
import { asInjectable } from '../support/inject-adapter';
import { createApiTestContext, type ApiTestContext } from '../support/api-test-fixture';

/**
 * 首页聚合端点 L3 契约测试（data-and-api §7.15）。
 *
 * 覆盖：未登录 401、owner/viewer 200 + `HomeSummaryResponse` schema、空家庭全零、
 * 建房/柜/物品后 counts 与 recentItems 变化、`ROOM_NOT_EMPTY` 409 错误码映射。
 */

const contexts: ApiTestContext[] = [];

afterEach(async () => {
  while (contexts.length > 0) {
    await contexts.pop()?.close();
  }
});

/** 创建上下文。 */
async function createContext(role?: 'viewer'): Promise<ApiTestContext> {
  const context = await createApiTestContext(role === undefined ? {} : { sessionRole: role });
  contexts.push(context);
  return context;
}

/** 读取首页并校验 schema。 */
async function readSummary(context: ApiTestContext): Promise<HomeSummaryResponse> {
  const response = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
    method: 'GET',
    url: '/api/v1/home/summary',
  });
  expect(response.statusCode).toBe(200);
  return HomeSummaryResponse.parse(response.body);
}

describe('首页聚合端点', () => {
  it('未登录 401；owner/viewer 200 且 schema 合法；空家庭全零', async () => {
    const anonymous = await createApiTestContext({ session: null });
    contexts.push(anonymous);
    const unauthorized = await injectJson(asInjectable(anonymous.app), {
      method: 'GET',
      url: '/api/v1/home/summary',
    });
    expect(unauthorized.statusCode).toBe(401);
    expect(Problem.parse(unauthorized.body).code).toBe('AUTH_REQUIRED');

    const owner = await createContext();
    const empty = await readSummary(owner);
    expect(empty.counts).toEqual({
      rooms: 0,
      cabinets: 0,
      items: 0,
      inboxItems: 0,
      inboxContainers: 0,
      lowStock: 0,
      expiring: 0,
    });
    expect(empty.recentItems).toEqual([]);
    expect(empty.reminders).toEqual([]);
    expect(empty.notifications.unreadCount).toBe(0);
    expect(empty.ai.enabled).toBe(false);
    expect(empty.ai.memberAvailable).toBe(false);

    const viewer = await createContext('viewer');
    const viewerSummary = await readSummary(viewer);
    expect(viewerSummary.counts.items).toBe(0);
  });

  it('建房/柜/物品后 counts 与 recentItems 变化；ROOM_NOT_EMPTY 409', async () => {
    const context = await createContext();

    const room = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'POST',
      url: '/api/v1/rooms',
      payload: { name: '首页房间' },
    });
    expect(room.statusCode).toBe(201);
    const roomId = (room.body['room'] as { id: string }).id;
    const cabinet = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'POST',
      url: '/api/v1/cabinets',
      payload: { roomId, name: '首页柜', template: 'custom' },
    });
    expect(cabinet.statusCode).toBe(201);
    const cabinetId = (cabinet.body['cabinet'] as { id: string }).id;
    const scene = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'GET',
      url: `/api/v1/cabinets/${cabinetId}/scene?detail=summary`,
    });
    const cellKey = (scene.body['cells'] as Array<{ key: string }>)[0]!.key;

    const item = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'POST',
      url: '/api/v1/items',
      payload: { name: '首页物品', placement: { inbox: true } },
      headers: { 'idempotency-key': 'home-item-create-0001' },
    });
    expect(item.statusCode).toBe(201);
    await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'POST',
      url: '/api/v1/items',
      payload: { name: '格位物品', placement: { cellKey } },
      headers: { 'idempotency-key': 'home-item-create-0002' },
    });

    const summary = await readSummary(context);
    expect(summary.counts).toMatchObject({
      rooms: 1,
      cabinets: 1,
      items: 2,
      inboxItems: 1,
      inboxContainers: 0,
      lowStock: 0,
      expiring: 0,
    });
    expect(summary.recentItems).toHaveLength(2);
    expect(summary.recentItems.some((recent) => recent.name === '首页物品')).toBe(true);
    expect(summary.recentItems.some((recent) => recent.locationText === '待归位')).toBe(true);

    // 非空房间删除 → 409 ROOM_NOT_EMPTY（替换通用 CONFLICT）。
    const notEmpty = await injectJson(asInjectable(context.app), {
      method: 'DELETE',
      url: `/api/v1/rooms/${roomId}`,
    });
    expect(notEmpty.statusCode).toBe(409);
    expect(Problem.parse(notEmpty.body).code).toBe('ROOM_NOT_EMPTY');
  });
});
