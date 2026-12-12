/**
 * AI 能力域契约测试（data-and-api §7.10）。
 *
 * 覆盖：识别/补全/收纳建议/找物/用量/语音字段对照与降级形状。
 * 权威：`docs/architecture/implementation/data-and-api.md` §7.10、§8（降级 mode 词典）。
 */
import { describe, expect, it } from 'vitest';

import {
  AiSearchRequest,
  AiSearchResponse,
  AiUsageResponse,
  CompleteItemRequest,
  CompleteItemResponse,
  RecognizeRequest,
  RecognizeResponse,
  StorageAdviceRequest,
  StorageAdviceResponse,
  VoiceRequest,
  VoiceResponse,
} from './ai.js';
import { expectRejects, expectShapeKeys, parseSample } from './__fixtures__/contract-helpers.js';

/** 合法识别草稿样例。 */
const draftSample = {
  name: '抽纸',
  category: 'paper',
  color: null,
  sizeCm: [30, 12, 24],
  specs: [{ label: '层数', value: '3 层' }],
  packaging: null,
  tags: ['消耗品'],
  confidence: 0.92,
  modelSuggestion: null,
  locationSuggestion: null,
  warnings: [],
};

describe('AI 域字段对照', () => {
  it('请求/响应字段与文档一致', () => {
    expectShapeKeys(RecognizeRequest, ['fileId', 'hint']);
    expectShapeKeys(RecognizeResponse, ['mode', 'fallback', 'draft', 'usedAI']);
    expectShapeKeys(CompleteItemRequest, ['itemId', 'fields']);
    expectShapeKeys(CompleteItemResponse, ['mode', 'suggestions']);
    expectShapeKeys(StorageAdviceRequest, ['scope']);
  });
});

describe('AI 域样例与边界', () => {
  it('识别响应覆盖 draft / disabled / degraded', () => {
    parseSample(RecognizeResponse, { mode: 'draft', fallback: null, draft: draftSample, usedAI: true });
    parseSample(RecognizeResponse, { mode: 'disabled', fallback: 'manual', draft: null, usedAI: false });
    parseSample(RecognizeResponse, { mode: 'degraded', fallback: 'manual', draft: null, usedAI: false });
    expectRejects(RecognizeResponse, [{ mode: 'draft' }]);
  });

  it('补全、收纳建议与语音边界', () => {
    parseSample(CompleteItemRequest, { itemId: 'item-1', fields: ['category', 'tags'] });
    expectRejects(CompleteItemRequest, [{ itemId: 'item-1', fields: [] }]);
    parseSample(CompleteItemResponse, {
      mode: 'draft',
      suggestions: [{ field: 'category', value: 'paper', source: 'catalog', confidence: 0.8 }],
    });
    expect(StorageAdviceRequest.parse({})).toEqual({ scope: { roomId: null } });
    parseSample(StorageAdviceResponse, { mode: 'queued', jobId: 'job-1' });
    parseSample(StorageAdviceResponse, {
      mode: 'basic_stats',
      stats: { items: 12 },
      notice: 'AI 不可用，已给出基础统计',
    });
    parseSample(VoiceRequest, { fileId: 'file-1', durationMs: 5000 });
    expectRejects(VoiceRequest, [{ fileId: 'file-1', durationMs: 60001 }]);
    parseSample(VoiceResponse, { text: '找一下抽纸', confidence: 0.9, durationMs: 5000 });
  });

  it('AI 找物与用量样例', () => {
    parseSample(AiSearchRequest, { q: '找一下抽纸' });
    expect(AiSearchRequest.parse({ q: '抽纸' }).limit).toBe(20);
    expectRejects(AiSearchRequest, [{ q: '' }, { q: '抽纸', limit: 51 }]);
    parseSample(AiSearchResponse, {
      query: { intent: '找物品', keywords: ['抽纸'], filters: {}, confidence: 0.9, usedAI: true },
      results: [],
      answer: null,
      mode: 'keyword',
      fallback: 'keyword',
      suggestions: [],
    });
    parseSample(AiUsageResponse, {
      periodStart: '2026-11-01',
      periodEnd: '2026-11-30',
      resetAt: '2026-12-01T00:00:00Z',
      byCapability: [{ capability: 'find.parse', used: 3, quota: 300, remaining: 297 }],
      enabled: true,
      memberAvailable: true,
    });
  });
});
