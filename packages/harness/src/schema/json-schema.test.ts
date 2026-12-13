/**
 * JSON Schema 子集校验器测试。
 *
 * 覆盖：类型/必填/额外属性/枚举/组合关键字、字段路径、未知关键字 fail closed、
 * 非法值（非 JSON）与错误摘要格式。
 */
import { describe, expect, it } from 'vitest';

import {
  assertSupportedJsonSchema,
  formatSchemaIssues,
  isJsonValue,
  JsonSchemaError,
  validateJsonSchema,
} from './json-schema.js';
import type { JsonSchema } from './json-schema.js';

/** 测试用输入 schema。 */
const SHAPE_LOOKUP_SCHEMA: JsonSchema = {
  type: 'object',
  properties: {
    category: { type: 'string', minLength: 1, maxLength: 40 },
    limit: { type: 'integer', minimum: 1, maximum: 20 },
    tags: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 3 },
    kind: { enum: ['box', 'basket'] },
  },
  required: ['category'],
  additionalProperties: false,
};

describe('assertSupportedJsonSchema', () => {
  it('接受受支持的嵌套 schema', () => {
    expect(() => assertSupportedJsonSchema(SHAPE_LOOKUP_SCHEMA)).not.toThrow();
  });

  it('拒绝未知关键字（fail closed）', () => {
    const withRef = { type: 'object', properties: { a: { $ref: '#/$defs/a' } } };
    expect(() => assertSupportedJsonSchema(withRef)).toThrow(JsonSchemaError);
    expect(() => assertSupportedJsonSchema(withRef)).toThrow(/不支持的 JSON Schema 关键字/);
  });

  it('拒绝非法类型名、非法 pattern 与非法边界', () => {
    expect(() => assertSupportedJsonSchema({ type: 'decimal' })).toThrow(/未知 JSON 类型名/);
    expect(() => assertSupportedJsonSchema({ type: 'string', pattern: '(' })).toThrow(/不是合法的/);
    expect(() => assertSupportedJsonSchema({ type: 'array', minItems: -1 })).toThrow(/非负整数/);
    expect(() => assertSupportedJsonSchema({ type: 'number', multipleOf: 0 })).toThrow(/正数/);
    expect(() => assertSupportedJsonSchema({ enum: [] })).toThrow(/非空数组/);
  });
});

describe('validateJsonSchema', () => {
  it('通过合法数据并返回 JSON 值视图', () => {
    const result = validateJsonSchema(SHAPE_LOOKUP_SCHEMA, {
      category: '收纳盒',
      limit: 5,
      tags: ['客厅'],
      kind: 'box',
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toEqual({ category: '收纳盒', limit: 5, tags: ['客厅'], kind: 'box' });
    }
  });

  it('缺少必填与未声明属性都会失败并带字段路径', () => {
    const result = validateJsonSchema(SHAPE_LOOKUP_SCHEMA, { extra: true });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      const paths = result.issues.map((issue) => issue.path);
      expect(paths).toContain('$.category');
      expect(paths).toContain('$.extra');
    }
  });

  it('类型/边界/枚举/数组约束失败', () => {
    const result = validateJsonSchema(SHAPE_LOOKUP_SCHEMA, {
      category: '',
      limit: 1.5,
      tags: [],
      kind: 'shelf',
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      const messages = result.issues.map((issue) => issue.message).join('；');
      expect(messages).toContain('不能小于 1');
      expect(messages).toContain('类型不匹配');
      expect(messages).toContain('元素数量不能少于 1');
      expect(messages).toContain('取值不在枚举范围内');
    }
  });

  it('检查数组元素路径', () => {
    const result = validateJsonSchema(
      { type: 'object', properties: { items: { type: 'array', items: { type: 'object', required: ['name'], additionalProperties: false, properties: { name: { type: 'string' } } } } } },
      { items: [{ name: 'ok' }, { wrong: 1 }] },
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      const paths = result.issues.map((issue) => issue.path);
      expect(paths).toContain('$.items[1].name');
      expect(paths).toContain('$.items[1].wrong');
    }
  });

  it('anyOf / oneOf / allOf / not 生效', () => {
    const anyOf = validateJsonSchema({ anyOf: [{ type: 'string' }, { type: 'number' }] }, true);
    expect(anyOf.ok).toBe(false);
    const oneOf = validateJsonSchema({ oneOf: [{ type: 'number' }, { type: 'integer' }] }, 3);
    expect(oneOf.ok).toBe(false);
    const allOf = validateJsonSchema({ allOf: [{ type: 'integer' }, { minimum: 5 }] }, 6);
    expect(allOf.ok).toBe(true);
    const not = validateJsonSchema({ not: { type: 'string' } }, 'x');
    expect(not.ok).toBe(false);
  });

  it('拒绝非 JSON 值（undefined）', () => {
    const result = validateJsonSchema({ type: 'object' }, { bad: undefined });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues.map((issue) => issue.path)).toContain('$');
    }
  });

  it('isJsonValue 拒绝 undefined/NaN/函数', () => {
    expect(isJsonValue({ a: 1, b: [true, null, 'x'] })).toBe(true);
    expect(isJsonValue(Number.NaN)).toBe(false);
    expect(isJsonValue(() => 1)).toBe(false);
    expect(isJsonValue({ a: undefined })).toBe(false);
  });

  it('formatSchemaIssues 限制条数并报告剩余数量', () => {
    const issues = Array.from({ length: 8 }, (_item, index) => ({
      path: `$.f${String(index)}`,
      message: '缺少必填属性',
    }));
    const text = formatSchemaIssues(issues, 3);
    expect(text).toContain('$.f0');
    expect(text).toContain('另有 5 处问题');
    expect(text).not.toContain('$.f3');
  });
});
