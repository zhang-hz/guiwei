import {
  FefoSuggestionResponse,
  InventoryLogsResponse,
  InventoryResponse,
  LotListResponse,
  Problem,
  StockMutationResponse,
} from '@guiwei/shared';
import { afterEach, describe, expect, it } from 'vitest';

import { createFamilyFixture } from '../../../../packages/backend/test/support/database-fixture';
import { injectJson } from '../../../../tests/helpers/fastify-inject';
import { asInjectable } from '../support/inject-adapter';
import { createApiTestContext, type ApiTestContext } from '../support/api-test-fixture';

/**
 * 库存与批次端点 L3 契约/授权测试（data-and-api §7.7）。
 *
 * 覆盖：未登录 401、viewer 写 403、无库存能力 422、If-Match 缺失 428/过期 409、
 * 幂等键、补货/取用/流水/阈值、批次创建/列表/FEFO/PATCH/DELETE、超取 409 扩展字段、
 * 跨家庭 404 不泄露存在性。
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

/** 创建库存物品并返回 id/version（数量 10 件）。 */
async function createItem(context: ApiTestContext, name: string): Promise<{ id: string; version: number }> {
  const response = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
    method: 'POST',
    url: '/api/v1/items',
    payload: { name, quantity: 10, unit: '件', placement: { inbox: true } },
    headers: { 'idempotency-key': `inv-item-${name.slice(0, 8)}-0001` },
  });
  expect(response.statusCode).toBe(201);
  const item = (response.body['item'] as { id: string; version: number });
  return { id: item.id, version: item.version };
}

/** 发送请求并断言 Problem。 */
async function expectProblem(
  context: ApiTestContext,
  request: Parameters<typeof injectJson>[1],
  status: number,
  code: string,
): Promise<Record<string, unknown>> {
  const response = await injectJson<Record<string, unknown>>(asInjectable(context.app), request);
  expect(response.statusCode).toBe(status);
  const problem = Problem.parse(response.body);
  expect(problem.code).toBe(code);
  return response.body;
}

describe('库存与批次端点 L3', () => {
  it('未登录 401；viewer 写 403；无库存能力 422；跨家庭 404', async () => {
    const anonymous = await createApiTestContext({ session: null });
    contexts.push(anonymous);
    await expectProblem(
      anonymous,
      { method: 'GET', url: `/api/v1/items/${crypto.randomUUID()}/inventory` },
      401,
      'AUTH_REQUIRED',
    );

    const viewer = await createContext('viewer');
    await expectProblem(
      viewer,
      {
        method: 'POST',
        url: `/api/v1/items/${crypto.randomUUID()}/inventory/restock`,
        payload: { amount: 1 },
        headers: { 'idempotency-key': 'inv-viewer-restock-0001' },
      },
      403,
      'FORBIDDEN',
    );

    const owner = await createContext();
    const item = await createItem(owner, '无库存物品');
    await expectProblem(owner, { method: 'GET', url: `/api/v1/items/${item.id}/inventory` }, 422, 'INVENTORY_NOT_ENABLED');

    const other = await createFamilyFixture(owner.pool);
    const otherItemId = crypto.randomUUID();
    await owner.pool.query('INSERT INTO items (id, family_id, name) VALUES ($1, $2, $3)', [
      otherItemId,
      other.familyId,
      '他人物品',
    ]);
    await expectProblem(
      owner,
      { method: 'GET', url: `/api/v1/items/${otherItemId}/inventory` },
      404,
      'NOT_FOUND',
    );
  });

  it('补货/取用/流水/阈值：If-Match 428/409、超取 409 扩展字段、幂等重放', async () => {
    const context = await createContext();
    const item = await createItem(context, '库存路由物品');

    // 缺 If-Match → 428。
    await expectProblem(
      context,
      {
        method: 'POST',
        url: `/api/v1/items/${item.id}/inventory/restock`,
        payload: { amount: 5 },
        headers: { 'idempotency-key': 'inv-restock-no-ifmatch-0001' },
      },
      428,
      'PRECONDITION_REQUIRED',
    );

    const restockHeaders = { 'if-match': '1', 'idempotency-key': 'inv-restock-key-0001' };
    const restocked = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'POST',
      url: `/api/v1/items/${item.id}/inventory/restock`,
      payload: { amount: 5 },
      headers: restockHeaders,
    });
    expect(restocked.statusCode).toBe(200);
    const mutation = StockMutationResponse.parse(restocked.body);
    expect(mutation.inventory).toMatchObject({ remaining: 15, total: 15, version: 2 });
    expect(mutation.item.inventory).toMatchObject({ remaining: 15 });
    expect(mutation.log).toMatchObject({ action: 'in', amount: 5 });

    // 幂等重放：同 key/body 返回首次结果（不重复补货）。
    const replay = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'POST',
      url: `/api/v1/items/${item.id}/inventory/restock`,
      payload: { amount: 5 },
      headers: restockHeaders,
    });
    expect(replay.statusCode).toBe(200);
    expect(StockMutationResponse.parse(replay.body).inventory.remaining).toBe(15);

    // 读取 + 流水 schema。
    const read = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'GET',
      url: `/api/v1/items/${item.id}/inventory`,
    });
    expect(read.statusCode).toBe(200);
    InventoryResponse.parse(read.body);
    const logs = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'GET',
      url: `/api/v1/items/${item.id}/inventory/logs?limit=10`,
    });
    expect(logs.statusCode).toBe(200);
    InventoryLogsResponse.parse(logs.body);

    // 超取：409 STOCK_INSUFFICIENT + remaining/requested。
    const insufficient = await expectProblem(
      context,
      {
        method: 'POST',
        url: `/api/v1/items/${item.id}/inventory/take`,
        payload: { amount: 999 },
        headers: { 'if-match': '2', 'idempotency-key': 'inv-take-insufficient-0001' },
      },
      409,
      'STOCK_INSUFFICIENT',
    );
    expect(insufficient['remaining']).toBe(15);
    expect(insufficient['requested']).toBe(999);

    // 版本过期 → 409 STOCK_CONFLICT + currentVersion。
    const conflict = await expectProblem(
      context,
      {
        method: 'POST',
        url: `/api/v1/items/${item.id}/inventory/take`,
        payload: { amount: 1 },
        headers: { 'if-match': '1', 'idempotency-key': 'inv-take-stale-0001' },
      },
      409,
      'STOCK_CONFLICT',
    );
    expect((conflict['currentVersion'] as number) >= 2).toBe(true);

    const taken = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'POST',
      url: `/api/v1/items/${item.id}/inventory/take`,
      payload: { amount: 4 },
      headers: { 'if-match': '2', 'idempotency-key': 'inv-take-key-0001' },
    });
    expect(taken.statusCode).toBe(200);
    expect(StockMutationResponse.parse(taken.body).inventory.remaining).toBe(11);

    // 阈值：缺 If-Match 428；正确版本 200。
    await expectProblem(
      context,
      { method: 'PATCH', url: `/api/v1/items/${item.id}/inventory`, payload: { lowThreshold: 5 } },
      428,
      'PRECONDITION_REQUIRED',
    );
    const patched = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'PATCH',
      url: `/api/v1/items/${item.id}/inventory`,
      payload: { lowThreshold: 5 },
      headers: { 'if-match': '3' },
    });
    expect(patched.statusCode).toBe(200);
    expect(InventoryResponse.parse(patched.body).inventory).toMatchObject({
      lowThreshold: 5,
      effectiveThreshold: 5,
      low: false,
    });
  });

  it('批次：创建/列表/FEFO/PATCH 缺头 428、过期 409、删除', async () => {
    const context = await createContext();
    const item = await createItem(context, '批次路由物品');
    await injectJson(asInjectable(context.app), {
      method: 'POST',
      url: `/api/v1/items/${item.id}/inventory/restock`,
      payload: { amount: 1 },
      headers: { 'if-match': '1', 'idempotency-key': 'inv-lot-restock-0001' },
    });

    const created = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'POST',
      url: `/api/v1/items/${item.id}/lots`,
      payload: { batchNo: 'B1', expiresAt: '2026-12-01', quantity: 2 },
      headers: { 'idempotency-key': 'inv-lot-create-0001' },
    });
    expect(created.statusCode).toBe(200);
    const lotList = LotListResponse.parse(created.body);
    expect(lotList.lots.length).toBe(2);

    const list = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'GET',
      url: `/api/v1/items/${item.id}/lots`,
    });
    expect(list.statusCode).toBe(200);
    LotListResponse.parse(list.body);

    const fefo = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'GET',
      url: `/api/v1/items/${item.id}/lots/fefo-suggestion?amount=2`,
    });
    expect(fefo.statusCode).toBe(200);
    FefoSuggestionResponse.parse(fefo.body);

    const firstLot = lotList.lots[0]!;
    await expectProblem(
      context,
      {
        method: 'PATCH',
        url: `/api/v1/items/${item.id}/lots/${firstLot.id}`,
        payload: { quantity: 1 },
      },
      428,
      'PRECONDITION_REQUIRED',
    );
    await expectProblem(
      context,
      {
        method: 'PATCH',
        url: `/api/v1/items/${item.id}/lots/${firstLot.id}`,
        payload: { quantity: 1 },
        headers: { 'if-match': '999' },
      },
      409,
      'STOCK_CONFLICT',
    );
    const patchedLot = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'PATCH',
      url: `/api/v1/items/${item.id}/lots/${firstLot.id}`,
      payload: { quantity: 1 },
      headers: { 'if-match': String(firstLot.version) },
    });
    expect(patchedLot.statusCode).toBe(200);
    LotListResponse.parse(patchedLot.body);

    const beforeDelete = LotListResponse.parse(patchedLot.body).lots;
    const target = beforeDelete.find((lot) => lot.id === firstLot.id)!;
    const deleted = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'DELETE',
      url: `/api/v1/items/${item.id}/lots/${target.id}`,
      headers: { 'if-match': String(target.version) },
    });
    expect(deleted.statusCode).toBe(200);
    expect(LotListResponse.parse(deleted.body).lots.length).toBe(beforeDelete.length - 1);
  });
});

describe('库存取最后一件（task-162 L3）', () => {
  it('取到 0 返回 200（items.quantity=0/remaining=0/流水正确）；再取 409；详情可读', async () => {
    const context = await createContext();
    const created = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'POST',
      url: '/api/v1/items',
      payload: { name: '最后一件路由物品', quantity: 2, unit: '件', placement: { inbox: true } },
      headers: { 'idempotency-key': `inv-last-create-${crypto.randomUUID()}` },
    });
    expect(created.statusCode).toBe(201);
    const item = (created.body as { item: { id: string; version: number } }).item;

    const taken = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'POST',
      url: `/api/v1/items/${item.id}/inventory/take`,
      payload: { amount: 2 },
      headers: { 'if-match': '1', 'idempotency-key': `inv-last-take-${crypto.randomUUID()}` },
    });
    expect(taken.statusCode).toBe(200);
    const mutation = StockMutationResponse.parse(taken.body);
    expect(mutation.inventory).toMatchObject({ remaining: 0, version: 2 });
    expect(mutation.item.quantity).toBe(0);
    expect(mutation.item.inventory).toMatchObject({ remaining: 0 });
    expect(mutation.log).toMatchObject({ action: 'out', amount: -2 });

    const read = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'GET',
      url: `/api/v1/items/${item.id}/inventory`,
    });
    expect(read.statusCode).toBe(200);
    expect(InventoryResponse.parse(read.body).inventory).toMatchObject({ remaining: 0 });

    await expectProblem(
      context,
      {
        method: 'POST',
        url: `/api/v1/items/${item.id}/inventory/take`,
        payload: { amount: 1 },
        headers: { 'if-match': '2', 'idempotency-key': `inv-last-take-again-${crypto.randomUUID()}` },
      },
      409,
      'STOCK_INSUFFICIENT',
    );

    const detail = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'GET',
      url: `/api/v1/items/${item.id}`,
    });
    expect(detail.statusCode).toBe(200);
    const detailItem = (detail.body as { item: { quantity: number; inventory: { remaining: number } } }).item;
    expect(detailItem.quantity).toBe(0);
    expect(detailItem.inventory.remaining).toBe(0);
  });
});