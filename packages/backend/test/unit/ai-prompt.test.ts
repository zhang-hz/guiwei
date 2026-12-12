/**
 * AI 结构化输出契约单元测试（无数据库、无网络）。
 *
 * 覆盖 task-157 的两条硬约束：
 * 1. `responseSchema` 必须是共享 `RecognizedDraft` 的真实 JSON Schema（不是 `{type:'object'}`），
 *    且与 zod 转换结果保持一致，防止后端复制第二套字段定义后静默漂移；
 * 2. 输出预算按能力配置：视觉识别为推理 + 草稿 JSON 留出余量，解析/回答保持较小上限。
 */
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { RecognizedDraft } from '@guiwei/shared';

import {
  AI_OUTPUT_TOKEN_BUDGETS,
  FIND_PARSE_OUTPUT_SCHEMA,
  RECOGNIZE_OUTPUT_CONTRACT,
  aiGenerationParams,
  appendRecognizeOutputContract,
  recognizeResponseSchema,
  responseSchemaFor,
} from '../../src/modules/ai/prompt';
import { extractJsonValue } from '../../src/modules/ai/structured-output';

/** `RecognizedDraft` 的全部字段（字段名来自共享 schema，测试只为断言覆盖度）。 */
const DRAFT_FIELDS = [
  'name',
  'category',
  'color',
  'sizeCm',
  'specs',
  'packaging',
  'tags',
  'confidence',
  'modelSuggestion',
  'locationSuggestion',
  'warnings',
] as const;

/** 共享 schema 转换出的参考 JSON Schema（去掉 `$schema`，与实现口径一致）。 */
function referenceDraftSchema(): Record<string, unknown> {
  const converted = z.toJSONSchema(RecognizedDraft, {
    io: 'input',
    target: 'draft-2020-12',
  }) as Record<string, unknown>;
  delete converted.$schema;
  return converted;
}

describe('识别输出 JSON Schema', () => {
  it('来自共享 RecognizedDraft，字段与必填项完整', () => {
    const schema = recognizeResponseSchema();
    expect(schema).toEqual(referenceDraftSchema());
    expect(schema['$schema']).toBeUndefined();
    const properties = schema['properties'] as Record<string, unknown>;
    expect(Object.keys(properties).sort()).toEqual([...DRAFT_FIELDS].sort());
    expect(schema['required']).toEqual(
      expect.arrayContaining(['name', 'category', 'color', 'sizeCm', 'confidence']),
    );
  });

  it('可 JSON 序列化（作为调用契约传输，不含函数/undefined）', () => {
    const schema = recognizeResponseSchema();
    expect(JSON.parse(JSON.stringify(schema))).toEqual(schema);
  });

  it('按能力映射：识别/解析有 schema，回答为纯文本', () => {
    expect(responseSchemaFor('add_item')).toBe(recognizeResponseSchema());
    expect(responseSchemaFor('find.parse')).toBe(FIND_PARSE_OUTPUT_SCHEMA);
    expect(responseSchemaFor('find.answer')).toBeNull();
    expect(FIND_PARSE_OUTPUT_SCHEMA['required']).toEqual(['intent', 'keywords', 'filters', 'confidence']);
  });
});

describe('输出预算', () => {
  it('识别预算覆盖「推理 token + 草稿 JSON」（生产实测 800 被打满）', () => {
    expect(AI_OUTPUT_TOKEN_BUDGETS.add_item).toBeGreaterThanOrEqual(3_000);
    expect(AI_OUTPUT_TOKEN_BUDGETS.add_item).toBeLessThanOrEqual(8_000);
    expect(AI_OUTPUT_TOKEN_BUDGETS['find.parse']).toBeGreaterThan(0);
    expect(AI_OUTPUT_TOKEN_BUDGETS['find.answer']).toBeGreaterThan(0);
  });

  it('生成参数按能力返回上限（参与 callVersion）', () => {
    expect(aiGenerationParams('add_item')).toEqual({ temperature: 0.2, maxOutputTokens: 4_000 });
    expect(aiGenerationParams('find.parse')).toEqual({ temperature: 0.2, maxOutputTokens: 1_500 });
    expect(aiGenerationParams('find.answer')).toEqual({ temperature: 0.2, maxOutputTokens: 800 });
  });
});

describe('识别提示的输出契约', () => {
  it('列出全部字段名并给出 JSON 示例', () => {
    for (const field of DRAFT_FIELDS) {
      expect(RECOGNIZE_OUTPUT_CONTRACT).toContain(`"${field}"`);
    }
    expect(RECOGNIZE_OUTPUT_CONTRACT).toContain('规则');
    expect(RECOGNIZE_OUTPUT_CONTRACT).not.toContain('```');
  });

  it('幂等追加：不重复拼接、保留原提示', () => {
    const once = appendRecognizeOutputContract('你是家庭收纳助手。');
    expect(once).toContain('你是家庭收纳助手。');
    expect(once).toContain(RECOGNIZE_OUTPUT_CONTRACT);
    expect(appendRecognizeOutputContract(once)).toBe(once);
  });
});

describe('extractJsonValue', () => {
  it('解析纯 JSON 与 Markdown 代码块包裹的 JSON', () => {
    expect(extractJsonValue('{"name":"手电筒"}')).toEqual({ name: '手电筒' });
    expect(extractJsonValue('```json\n{"name":"手电筒"}\n```')).toEqual({ name: '手电筒' });
  });

  it('容忍 JSON 前后的说明文字（取首个到末个花括号）', () => {
    expect(extractJsonValue('识别结果如下：{"name":"手电筒"} 请确认。')).toEqual({ name: '手电筒' });
  });

  it('空文本与截断 JSON 返回 null（由调用方降级并记录诊断）', () => {
    expect(extractJsonValue('   ')).toBeNull();
    expect(extractJsonValue('{"name":"手电')).toBeNull();
    expect(extractJsonValue('not json')).toBeNull();
  });
});
