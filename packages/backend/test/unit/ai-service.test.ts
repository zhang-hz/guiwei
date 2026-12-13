/**
 * AI 运行时纯函数单元测试：识别输出归一与缓存载荷解析（无数据库、无网络）。
 *
 * 覆盖真实 Provider 暴露的两类问题：
 * 1. 模型可能省略可空字段或包一层 `items`，归一后仍应通过共享 `RecognizedDraft` 校验；
 * 2. 旧缓存只存草稿正文，新缓存附带 Provider 归因，读取时必须向后兼容。
 */
import { describe, expect, it } from 'vitest';

import { RecognizedDraft } from '@guiwei/shared';

import {
  normalizeRecognizedDraft,
  readCachedParse,
  readCachedRecognize,
} from '../../src/modules/ai/ai-service';

/** 最小可用识别草稿（只含模型通常会返回的字段）。 */
const sparseDraft = {
  name: '手电筒',
  category: '照明工具',
  color: '黑色',
  confidence: 0.92,
};

describe('normalizeRecognizedDraft', () => {
  it('为省略的可空字段补 null、为集合字段补空数组，并通过共享 schema', () => {
    const normalized = normalizeRecognizedDraft(sparseDraft);
    expect(RecognizedDraft.safeParse(normalized).success).toBe(true);
    expect(normalized).toMatchObject({
      name: '手电筒',
      sizeCm: null,
      packaging: null,
      locationSuggestion: null,
      specs: [],
      tags: [],
      warnings: [],
    });
  });

  it('把自然语言形式的建议位置归一为 null，保留真实识别字段', () => {
    const normalized = normalizeRecognizedDraft({
      ...sparseDraft,
      locationSuggestion: '玄关抽屉或应急工具收纳箱',
      modelSuggestion: '长方体收纳盒',
      sizeCm: [24, 5.5, 5.5],
    });
    const parsed = RecognizedDraft.safeParse(normalized);
    expect(parsed.success).toBe(true);
    expect(normalized).toMatchObject({ locationSuggestion: null, name: '手电筒' });
    // 旧输出里的 modelSuggestion 已从共享草稿契约删除，解析时被剥离而不是作为建议保留。
    expect(parsed.success ? parsed.data : null).not.toHaveProperty('modelSuggestion');
  });

  it('解包单元素 items 包裹，不丢弃字段', () => {
    const normalized = normalizeRecognizedDraft({ items: [sparseDraft] });
    expect(normalized).toMatchObject({ name: '手电筒', category: '照明工具' });
    expect(RecognizedDraft.safeParse(normalized).success).toBe(true);
  });

  it('多元素 items 或非对象原样返回，由 schema 拒绝（不猜测选哪一个）', () => {
    expect(RecognizedDraft.safeParse(normalizeRecognizedDraft({ items: [sparseDraft, sparseDraft] })).success).toBe(false);
    expect(RecognizedDraft.safeParse(normalizeRecognizedDraft('not-json-object')).success).toBe(false);
  });
});

describe('缓存载荷读取', () => {
  it('旧缓存只有草稿正文时按未归因命中处理', () => {
    const cached = readCachedRecognize(RecognizedDraft.parse(normalizeRecognizedDraft(sparseDraft)));
    expect(cached?.draft.name).toBe('手电筒');
    expect(cached?.provider).toBe('none');
    expect(cached?.callVersion).toBe('none');
  });

  it('新缓存保留原始 Provider/模型/调用版本，供命中计量归因', () => {
    const cached = readCachedRecognize({
      draft: RecognizedDraft.parse(normalizeRecognizedDraft(sparseDraft)),
      provider: 'deepseek',
      model: 'deepseek-flash',
      callVersion: 'cv1:deepseek/deepseek-flash#p=recognize.v1#s=schema.v1#g=m=800,t=0.2',
    });
    expect(cached).toMatchObject({ provider: 'deepseek', model: 'deepseek-flash' });
    expect(cached?.callVersion).toContain('cv1:deepseek/deepseek-flash');
  });

  it('找物解析缓存缺失必需字段时按未命中处理', () => {
    expect(readCachedParse({ intent: '找物' })).toBeNull();
    expect(readCachedParse(null)).toBeNull();
    expect(
      readCachedParse({
        intent: 'find_item',
        keywords: ['手电筒', 3],
        filters: {},
        confidence: 0.9,
        provider: 'deepseek',
        model: 'deepseek-chat',
        callVersion: 'cv1:deepseek/deepseek-chat',
      }),
    ).toMatchObject({ keywords: ['手电筒'], provider: 'deepseek' });
  });
});
