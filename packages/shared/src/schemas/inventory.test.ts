/**
 * 库存与批次域契约测试（data-and-api §7.7）。
 *
 * 覆盖：库存读取/变更/流水/批次/FEFO/拆包字段对照与边界。
 * 权威：`docs/architecture/implementation/data-and-api.md` §7.7；inventory-and-catalog §4–§5。
 */
import { describe, expect, it } from 'vitest';

import {
  CreateLotRequest,
  FefoQuery,
  FefoSuggestionResponse,
  InventoryLogsResponse,
  InventoryResponse,
  LotListResponse,
  LotParams,
  PatchInventoryRequest,
  PatchLotRequest,
  RepackRequest,
  StockAdjustRequest,
  StockLog,
  StockMutationResponse,
  StockRestockRequest,
  StockTakeRequest,
} from './inventory.js';
import { inventorySample, itemSample, lotSample } from './__fixtures__/dto-samples.js';
import { expectRejects, expectShapeKeys, parseSample } from './__fixtures__/contract-helpers.js';

/** 合法流水样例。 */
const stockLogSample = {
  id: 'log-1',
  action: 'out',
  amount: -2,
  note: null,
  requestId: 'req-1',
  byMember: { id: 'member-1', displayName: '顾明' },
  at: '2026-11-08T09:00:00Z',
};

describe('库存域字段对照', () => {
  it('请求/响应字段与文档一致', () => {
    expectShapeKeys(StockLog, ['id', 'action', 'amount', 'note', 'requestId', 'byMember', 'at']);
    expectShapeKeys(InventoryResponse, ['inventory']);
    expectShapeKeys(StockMutationResponse, ['item', 'inventory', 'log', 'lowStock', 'version']);
    expectShapeKeys(InventoryLogsResponse, ['items', 'nextCursor', 'hasMore']);
    expectShapeKeys(StockTakeRequest, ['amount', 'note']);
    expectShapeKeys(StockRestockRequest, ['amount', 'batchNo', 'expiresAt', 'note']);
    expectShapeKeys(StockAdjustRequest, ['remaining', 'note', 'lotCounts']);
    expectShapeKeys(PatchInventoryRequest, ['lowThreshold']);
    expectShapeKeys(CreateLotRequest, ['batchNo', 'expiresAt', 'quantity', 'note']);
    expectShapeKeys(PatchLotRequest, ['batchNo', 'expiresAt', 'quantity', 'note']);
    expectShapeKeys(LotListResponse, ['lots']);
    expectShapeKeys(FefoSuggestionResponse, ['suggestions']);
    expectShapeKeys(RepackRequest, ['from', 'to', 'count']);
    expectShapeKeys(LotParams, ['id', 'lotId']);
    expectShapeKeys(FefoQuery, ['amount']);
  });
});

describe('库存域样例与边界', () => {
  it('库存读取/变更/流水响应可解析', () => {
    parseSample(InventoryResponse, { inventory: inventorySample });
    parseSample(StockMutationResponse, {
      item: itemSample,
      inventory: inventorySample,
      log: stockLogSample,
      lowStock: false,
      version: 2,
    });
    parseSample(InventoryLogsResponse, { items: [stockLogSample], nextCursor: null, hasMore: false });
    expectRejects(StockLog, [{ ...stockLogSample, action: 'move' }]);
  });

  it('取用/补货/盘点边界', () => {
    parseSample(StockTakeRequest, { amount: 1 });
    expectRejects(StockTakeRequest, [{ amount: 0 }, { amount: 1.5 }]);
    parseSample(StockRestockRequest, { amount: 24, batchNo: 'B-1', expiresAt: '2027-06-30' });
    parseSample(StockAdjustRequest, { remaining: 17, note: '盘点差异' });
    expectRejects(StockAdjustRequest, [{ remaining: 17 }, { remaining: -1, note: 'x' }]);
    parseSample(PatchInventoryRequest, { lowThreshold: null });
    expectRejects(PatchInventoryRequest, [{}]);
  });

  it('批次创建/修改与批次列表', () => {
    parseSample(CreateLotRequest, { quantity: 10 });
    expectRejects(CreateLotRequest, [{ quantity: 0 }]);
    parseSample(PatchLotRequest, { quantity: 0 });
    expectRejects(PatchLotRequest, [{ quantity: -1 }]);
    parseSample(LotListResponse, { lots: [lotSample] });
  });

  it('FEFO 查询与建议响应', () => {
    expect(FefoQuery.parse({ amount: '3' })).toEqual({ amount: 3 });
    expectRejects(FefoQuery, [{ amount: 0 }, { amount: 1.5 }]);
    parseSample(FefoSuggestionResponse, {
      suggestions: [
        { lotId: 'lot-1', batchNo: 'B-1', expiresAt: '2027-06-30', quantity: 10, amount: 3 },
      ],
    });
  });

  it('拆包请求（P1 边界）', () => {
    parseSample(RepackRequest, { from: 'outer', to: 'inner', count: 1 });
    expectRejects(RepackRequest, [{ from: 'box', to: 'inner', count: 1 }]);
  });
});
