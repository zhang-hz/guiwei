/**
 * 检索域契约测试（data-and-api §7.9）。
 *
 * 覆盖：检索查询/命中/响应/建议字段对照与边界；降级 mode 与位置路径。
 * 权威：`docs/architecture/implementation/data-and-api.md` §7.9。
 */
import { describe, expect, it } from 'vitest';

import { SearchHit, SearchQuery, SearchResponse, SuggestQuery, SuggestResponse } from './search.js';
import { expectRejects, expectShapeKeys, parseSample } from './__fixtures__/contract-helpers.js';

/** 合法命中样例。 */
const hitSample = {
  itemId: 'item-1',
  name: '抽纸',
  category: '厨房 / 清洁',
  thumbUrl: null,
  status: 'stored' as const,
  location: {
    roomId: 'room-1',
    roomName: '书房',
    cabinetId: 'cab-1',
    cabinetName: '抽屉柜 2',
    cellKey: 'cab-0193a1f2-s0:r0:c0',
    containerId: null,
    pathText: '书房 · 抽屉柜 2 · 第 1 层 · 左',
  },
  deepLink: '/cabinets/cab-1?focus=item-1',
  score: 0.92,
  matchReason: 'name' as const,
  matchedTerms: ['抽纸'],
};

describe('检索域字段对照', () => {
  it('请求/响应字段与文档一致', () => {
    expectShapeKeys(SearchQuery, [
      'q',
      'roomId',
      'cabinetId',
      'containerId',
      'category',
      'tag',
      'status',
      'favorite',
      'limit',
      'cursor',
    ]);
    expectShapeKeys(SearchHit, [
      'itemId',
      'name',
      'category',
      'thumbUrl',
      'status',
      'location',
      'deepLink',
      'score',
      'matchReason',
      'matchedTerms',
    ]);
    expectShapeKeys(SearchResponse, ['items', 'nextCursor', 'hasMore', 'mode', 'usedAI', 'suggestions']);
    expectShapeKeys(SuggestQuery, ['q', 'limit']);
    expectShapeKeys(SuggestResponse, ['suggestions']);
  });
});

describe('检索域样例与边界', () => {
  it('命中与响应可解析（含零结果降级）', () => {
    parseSample(SearchHit, hitSample);
    parseSample(SearchResponse, {
      items: [hitSample],
      nextCursor: null,
      hasMore: false,
      mode: 'hybrid',
      usedAI: true,
      suggestions: [],
    });
    parseSample(SearchResponse, {
      items: [],
      nextCursor: null,
      hasMore: false,
      mode: 'empty',
      usedAI: false,
      suggestions: ['抽纸', '纸巾'],
    });
    expectRejects(SearchResponse, [{ mode: 'semantic' }]);
  });

  it('查询边界：关键词必填、limit ≤50、favorite 显式布尔', () => {
    parseSample(SearchQuery, { q: '抽纸' });
    expectRejects(SearchQuery, [{ q: '' }, { q: '抽纸', limit: 51 }, { q: '抽纸', favorite: 'yes' }]);
    expect(SearchQuery.parse({ q: '抽纸', favorite: '1' }).favorite).toBe(true);
  });

  it('建议查询与响应', () => {
    expect(SuggestQuery.parse({})).toEqual({ limit: 5 });
    parseSample(SuggestResponse, {
      suggestions: [{ text: '抽纸', type: 'history' }],
    });
    expectRejects(SuggestResponse, [{ suggestions: [{ text: 'x', type: 'unknown' }] }]);
  });
});
