import {
  InventoryLogsResponse,
  InventoryResponse,
  ItemResponse,
  LotListResponse,
  Problem,
} from '@guiwei/shared';
import { afterEach, describe, expect, it } from 'vitest';

import { injectJson } from '../../../../tests/helpers/fastify-inject';
import { asInjectable } from '../support/inject-adapter';
import { createApiTestContext, type ApiTestContext } from '../support/api-test-fixture';

/**
 * 创建物品的初始库存与批次端点测试（L3，data-and-api §7.6/§7.7；task-148 / REQ-0352）。
 *
 * 覆盖：inventory/lots 随 `POST /items` 同事务落库、创建响应与详情/库存/流水/批次回读、
 * 幂等重放、非库存型仅批次（ADR-140）、422 校验与 409 唯一冲突且不落半成品物品。
 */

const contexts: ApiTestContext[] = [];

afterEach(async () => {
  while (contexts.length > 0) {
    await contexts.pop()?.close();
  }
});

/** 创建上下文并登记清理。 */
async function createContext(): Promise<ApiTestContext> {
  const context = await createApiTestContext();
  contexts.push(context);
  return context;
}

/** 发送请求并断言 Problem+JSON。 */
async function expectProblem(
  context: ApiTestContext,
  request: Parameters<typeof injectJson>[1],
  status: number,
  code: string,
): Promise<void> {
  const response = await injectJson<Record<string, unknown>>(asInjectable(context.app), request);
  expect(response.statusCode).toBe(status);
  const problem = Problem.parse(response.body);
  expect(problem.code).toBe(code);
}

describe('POST /items 初始库存与批次（task-148 / REQ-0352 L3）', () => {
  /** 创建物品；返回 201 响应体。 */
  async function createWithStock(
    context: ApiTestContext,
    payload: Record<string, unknown>,
  ): Promise<ReturnType<typeof ItemResponse.parse>['item']> {
    const response = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'POST',
      url: '/api/v1/items',
      payload,
      headers: { 'idempotency-key': `initial-stock-${crypto.randomUUID()}` },
    });
    expect(response.statusCode).toBe(201);
    return ItemResponse.parse(response.body).item;
  }

  /** 按名称统计物品行（422/409 回滚断言）。 */
  async function countByName(context: ApiTestContext, name: string): Promise<number> {
    const result = await context.pool.query<{ count: string }>(
      'SELECT count(*)::text AS count FROM items WHERE family_id = $1 AND name = $2',
      [context.family.familyId, name],
    );
    return Number(result.rows[0]?.count ?? '0');
  }

  it('inventory + 多条批次 → 201；详情/库存/流水/批次均可读，幂等重放不重复落库', async () => {
    const context = await createContext();
    const payload = {
      name: '路由初始库存物品',
      quantity: 10,
      unit: '件',
      placement: { inbox: true },
      inventory: { total: 10, unit: '件' },
      lots: [
        { batchNo: 'B-早', expiresAt: '2027-06-30', quantity: 4, note: '先到' },
        { batchNo: 'B-晚', expiresAt: null, quantity: 6, note: null },
      ],
    };
    const headers = { 'idempotency-key': `initial-stock-replay-${crypto.randomUUID()}` };
    const createdResponse = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'POST',
      url: '/api/v1/items',
      payload,
      headers,
    });
    expect(createdResponse.statusCode).toBe(201);
    const created = ItemResponse.parse(createdResponse.body).item;

    expect(created.version).toBe(1);
    expect(created.quantity).toBe(10);
    expect(created.inventory).toMatchObject({ total: 10, remaining: 10, unit: '件', version: 1 });
    expect(created.lots).toHaveLength(2);
    expect(created.lots.reduce((sum, lot) => sum + lot.quantity, 0)).toBe(10);

    // GET 详情（契约 DTO：expiresAt 为自然日字符串）。
    const detail = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'GET',
      url: `/api/v1/items/${created.id}`,
    });
    expect(detail.statusCode).toBe(200);
    const detailItem = ItemResponse.parse(detail.body).item;
    expect(detailItem.inventory).toMatchObject({ total: 10, remaining: 10 });
    expect(detailItem.lots.map((lot) => [lot.batchNo, lot.expiresAt, lot.quantity])).toEqual([
      ['B-早', '2027-06-30', 4],
      ['B-晚', null, 6],
    ]);

    const stock = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'GET',
      url: `/api/v1/items/${created.id}/inventory`,
    });
    expect(stock.statusCode).toBe(200);
    expect(InventoryResponse.parse(stock.body).inventory).toMatchObject({ total: 10, remaining: 10 });

    const logs = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'GET',
      url: `/api/v1/items/${created.id}/inventory/logs?limit=10`,
    });
    expect(logs.statusCode).toBe(200);
    const logPage = InventoryLogsResponse.parse(logs.body);
    expect(logPage.items).toHaveLength(1);
    expect(logPage.items[0]).toMatchObject({ action: 'in', amount: 10, note: 'initial' });

    const lotList = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'GET',
      url: `/api/v1/items/${created.id}/lots`,
    });
    expect(lotList.statusCode).toBe(200);
    expect(LotListResponse.parse(lotList.body).lots).toHaveLength(2);

    // 幂等重放：同键同体返回首次结果，不重复创建物品/库存/批次。
    const replay = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'POST',
      url: '/api/v1/items',
      payload,
      headers,
    });
    expect(replay.statusCode).toBe(201);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    const replayItem = ItemResponse.parse(replay.body).item;
    expect(replayItem.id).toBe(created.id);
    expect(replayItem.lots).toHaveLength(2);
    const count = await context.pool.query<{ count: string }>(
      'SELECT count(*)::text AS count FROM items WHERE family_id = $1 AND name = $2',
      [context.family.familyId, payload.name],
    );
    expect(Number(count.rows[0]?.count ?? '0')).toBe(1);
  });

  it('仅批次（无 inventory）→ 201；非库存型详情回填 lots、库存接口 422（ADR-140）', async () => {
    const context = await createContext();
    const created = await createWithStock(context, {
      name: '路由仅批次物品',
      quantity: 5,
      unit: '件',
      placement: { inbox: true },
      lots: [
        { batchNo: '春茶', expiresAt: '2027-04-01', quantity: 2, note: null },
        { batchNo: null, expiresAt: null, quantity: 3, note: null },
      ],
    });

    expect(created.inventory).toBeNull();
    expect(created.lots).toHaveLength(2);
    expect(created.quantity).toBe(5);

    const detail = await injectJson<Record<string, unknown>>(asInjectable(context.app), {
      method: 'GET',
      url: `/api/v1/items/${created.id}`,
    });
    expect(ItemResponse.parse(detail.body).item.lots).toHaveLength(2);

    await expectProblem(
      context,
      { method: 'GET', url: `/api/v1/items/${created.id}/inventory` },
      422,
      'INVENTORY_NOT_ENABLED',
    );
  });

  it('校验失败 422 与唯一冲突 409：不落半成品物品', async () => {
    const context = await createContext();
    const cases: Array<{
      name: string;
      payload: Record<string, unknown>;
      status: number;
      code: string;
    }> = [
      {
        name: '路由非法库存总量',
        payload: {
          quantity: 10,
          inventory: { total: 8, unit: '件' },
          lots: [{ batchNo: null, expiresAt: null, quantity: 8, note: null }],
        },
        status: 422,
        code: 'QUANTITY_MANAGED_BY_INVENTORY',
      },
      {
        name: '路由非法批次合计',
        payload: {
          quantity: 10,
          inventory: { total: 10, unit: '件' },
          lots: [{ batchNo: 'A', expiresAt: null, quantity: 8, note: null }],
        },
        status: 422,
        code: 'VALIDATION_FAILED',
      },
      {
        name: '路由非法到期日',
        payload: {
          quantity: 2,
          inventory: { total: 2, unit: '件' },
          lots: [{ batchNo: 'A', expiresAt: '2027-02-30', quantity: 2, note: null }],
        },
        status: 422,
        code: 'LOT_STATE_INVALID',
      },
      {
        name: '路由重复批次',
        payload: {
          quantity: 2,
          lots: [
            { batchNo: 'DUP', expiresAt: '2027-01-01', quantity: 1, note: null },
            { batchNo: 'DUP', expiresAt: '2027-01-01', quantity: 1, note: null },
          ],
        },
        status: 409,
        code: 'CONFLICT',
      },
    ];

    for (const entry of cases) {
      await expectProblem(
        context,
        {
          method: 'POST',
          url: '/api/v1/items',
          payload: { name: entry.name, unit: '件', placement: { inbox: true }, ...entry.payload },
          headers: { 'idempotency-key': `initial-stock-bad-${crypto.randomUUID()}` },
        },
        entry.status,
        entry.code,
      );
      expect(await countByName(context, entry.name)).toBe(0);
    }
  });
});
