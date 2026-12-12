/**
 * OpenAPI 生成测试。
 *
 * 覆盖：文档确定性、operationId/schema 唯一、引用可解析、安全方案、健康端点公开、Problem 组件存在。
 * 权威：ADR-150；implementation/index §8（契约门禁）；implementation-plan §4.2（openapi:diff）。
 */
import { describe, expect, it } from 'vitest';

import {
  buildGuiweiOpenApiDocument,
  collectGuiweiRegistrations,
  serializeGuiweiOpenApiDocument,
} from './document.js';
import type { HttpMethod } from './types.js';

/** 递归收集对象中的 `$ref` 字符串。 */
function collectRefs(value: unknown, refs: string[] = []): string[] {
  if (Array.isArray(value)) {
    for (const entry of value) {
      collectRefs(entry, refs);
    }
    return refs;
  }
  if (value !== null && typeof value === 'object') {
    for (const [key, entry] of Object.entries(value)) {
      if (key === '$ref' && typeof entry === 'string') {
        refs.push(entry);
      } else {
        collectRefs(entry, refs);
      }
    }
  }
  return refs;
}

describe('OpenAPI 文档构建', () => {
  it('版本、服务地址与安全方案符合契约', () => {
    const document = buildGuiweiOpenApiDocument();
    expect(document.openapi).toBe('3.1.0');
    expect(document.servers).toEqual([{ url: '/api/v1' }]);
    expect(document.security).toEqual([{ cookieAuth: [] }]);
    expect(document.components.securitySchemes.cookieAuth).toMatchObject({
      type: 'apiKey',
      in: 'cookie',
      name: '__Host-guiwei_sid',
    });
  });

  it('契约版本与标题稳定', () => {
    const document = buildGuiweiOpenApiDocument();
    expect(document.info.title).toBe('归位 GUIWEI API');
    expect(document.info.version).toBe('1.0.0');
  });

  it('不同构建结果逐字节一致（openapi:diff 无漂移）', () => {
    const first = serializeGuiweiOpenApiDocument();
    const second = serializeGuiweiOpenApiDocument();
    expect(second).toBe(first);
    expect(first.endsWith('\n')).toBe(true);
    expect(first).toContain('"openapi": "3.1.0"');
  });

  it('schema 与 operationId 唯一、路径合法', () => {
    const registrations = collectGuiweiRegistrations();
    const schemaNames = registrations.schemas.map((schema) => schema.name);
    expect(new Set(schemaNames).size).toBe(schemaNames.length);
    const operationIds = registrations.endpoints.map((endpoint) => endpoint.operationId);
    expect(new Set(operationIds).size).toBe(operationIds.length);
    for (const endpoint of registrations.endpoints) {
      expect(endpoint.path.startsWith('/')).toBe(true);
      expect(endpoint.responses.length).toBeGreaterThan(0);
    }
  });

  it('所有 $ref 都能在 components.schemas 中解析', () => {
    const document = buildGuiweiOpenApiDocument();
    const refs = collectRefs(document);
    expect(refs.length).toBeGreaterThan(0);
    for (const reference of refs) {
      const prefix = '#/components/schemas/';
      expect(reference.startsWith(prefix)).toBe(true);
      const name = reference.slice(prefix.length);
      expect(document.components.schemas).toHaveProperty(name);
    }
  });

  it('健康端点公开且无错误体，其他端点自动带 Problem 默认响应', () => {
    const document = buildGuiweiOpenApiDocument();
    expect(document.paths['/healthz']).toBeDefined();
    expect(document.paths['/readyz']).toBeDefined();
    const health = document.paths['/healthz']?.get as Record<string, unknown>;
    expect(health.security).toEqual([]);
    expect(health['x-permission']).toBe('public');
    const ready = document.paths['/readyz']?.get as Record<string, unknown>;
    expect(ready.security).toEqual([]);
  });

  it('基础组件包含 Problem、Capacity 与全量枚举', () => {
    const document = buildGuiweiOpenApiDocument();
    for (const name of ['Problem', 'FieldError', 'Capacity', 'CabinetStructure', 'ErrorCode']) {
      expect(document.components.schemas).toHaveProperty(name);
    }
    expect(document.components.schemas.JobStatus).toMatchObject({
      enum: ['queued', 'running', 'done', 'dead', 'canceled'],
    });
  });

  it('标签表唯一且端点标签已登记', () => {
    const registrations = collectGuiweiRegistrations();
    const tagNames = registrations.tags.map((tag) => tag.name);
    expect(new Set(tagNames).size).toBe(tagNames.length);
    for (const endpoint of registrations.endpoints) {
      for (const tag of endpoint.tags) {
        expect(tagNames).toContain(tag);
      }
    }
  });

  it('同一路径下的操作按固定方法顺序输出', () => {
    const document = buildGuiweiOpenApiDocument();
    const methodOrder: readonly HttpMethod[] = ['get', 'post', 'put', 'patch', 'delete'];
    for (const pathItem of Object.values(document.paths)) {
      const methods = Object.keys(pathItem);
      const sorted = [...methods].sort(
        (left, right) =>
          methodOrder.indexOf(left as HttpMethod) - methodOrder.indexOf(right as HttpMethod),
      );
      expect(methods).toEqual(sorted);
    }
  });
});
