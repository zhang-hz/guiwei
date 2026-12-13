/**
 * schema 级契约测试：全部 161 个操作与 319 个组件的「示例 JSON 必须通过共享 Zod schema」。
 *
 * 测试方式：从 OpenAPI 文档（由同一份 Zod schema 生成）生成确定性示例 JSON，
 * 再用注册表中的 Zod schema 解析示例；任何 JSON Schema ↔ Zod 漂移、端点引用错误、
 * 生成类型与 schema 不一致都会失败。
 *
 * 权威文档：ADR-150/154；`docs/architecture/implementation/data-and-api.md`（§7 全量端点）。
 *
 * 约束：不做网络/数据库调用；新增端点或 schema 后本测试自动纳入覆盖，无需逐条手写样例。
 */
import { describe, expect, it } from 'vitest';

import { buildGuiweiOpenApiDocument, collectGuiweiRegistrations } from '../../src/openapi/document.js';
import { CURATED_EXAMPLES } from './curated-examples.js';
import { generateExample, type JsonSchema } from './example-generator.js';

const registrations = collectGuiweiRegistrations();
const document = buildGuiweiOpenApiDocument();
const components = document.components.schemas as Readonly<Record<string, JsonSchema>>;
const schemaByName = new Map(registrations.schemas.map((entry) => [entry.name, entry.schema]));
const context = { components, curated: CURATED_EXAMPLES, stack: [] } as const;

/** 无 schema 引用的操作（健康检查为纯文本、媒体内容为流式响应、无响应体 204 的登出/取消注销）。 */
const OPERATIONS_WITHOUT_SCHEMA = new Set([
  'getHealthz',
  'getReadyz',
  'getMediaContent',
  'getModelIr',
  'getModelSource',
  'logout',
  'cancelFamilyDeletion',
]);

/** 深拷贝覆盖样例（示例均为 JSON 兼容值）。 */
function cloneCurated(name: string): unknown {
  return JSON.parse(JSON.stringify(CURATED_EXAMPLES[name])) as unknown;
}

/** 生成组件示例：语义 refine 的组件优先使用固定覆盖样例。 */
function exampleFor(name: string): unknown {
  if (name in CURATED_EXAMPLES) {
    return cloneCurated(name);
  }
  return generateExample(components[name] as JsonSchema, context);
}

/** 生成示例并用指定 schema 解析；失败时返回错误说明而不是抛断所有用例。 */
function validateExample(schemaName: string, example: unknown): string | null {
  const schema = schemaByName.get(schemaName);
  if (!schema) {
    return `schema「${schemaName}」未在注册表登记`;
  }
  const parsed = schema.safeParse(example);
  if (parsed.success) {
    return null;
  }
  const firstIssue = parsed.error.issues[0];
  return `${schemaName} 示例校验失败：${firstIssue?.path.join('.') ?? ''} ${firstIssue?.message ?? ''}`;
}

describe('组件契约（319 个 schema 示例）', () => {
  it('全部组件示例通过共享 Zod schema', () => {
    const failures: string[] = [];
    for (const entry of registrations.schemas) {
      const failure = validateExample(entry.name, exampleFor(entry.name));
      if (failure !== null) {
        failures.push(failure);
      }
    }
    expect(failures).toEqual([]);
  });

  it('组件示例生成保持确定性', () => {
    for (const name of ['ItemDTO', 'SceneResponse', 'ClayModelDetailResponse', 'Job', 'Problem']) {
      expect(exampleFor(name)).toEqual(exampleFor(name));
    }
  });
});

describe('端点契约（161 个操作）', () => {
  it('全部端点请求/响应示例通过共享 Zod schema', () => {
    const failures: string[] = [];
    const coveredOperations = new Set<string>();
    for (const endpoint of registrations.endpoints) {
      const referenced = [
        endpoint.params,
        endpoint.query,
        endpoint.body,
        ...endpoint.responses.map((response) => response.schema),
      ].filter((name): name is string => name !== undefined);

      if (referenced.length === 0) {
        continue;
      }
      coveredOperations.add(endpoint.operationId);
      for (const schemaName of referenced) {
        const failure = validateExample(schemaName, exampleFor(schemaName));
        if (failure !== null) {
          failures.push(`${endpoint.operationId} → ${failure}`);
        }
      }
    }
    expect(failures).toEqual([]);
    const noSchemaOperations = registrations.endpoints
      .filter((endpoint) => !coveredOperations.has(endpoint.operationId))
      .map((endpoint) => endpoint.operationId)
      .filter((operationId) => !OPERATIONS_WITHOUT_SCHEMA.has(operationId));
    expect(noSchemaOperations).toEqual([]);
  });

  it('契约覆盖：161 操作全部登记，155 个操作有请求/响应 schema 示例', () => {
    const operationEntries = Object.entries(document.paths).flatMap(([path, item]) =>
      Object.keys(item).map((method) => `${method.toUpperCase()} ${path}`),
    );
    expect(operationEntries).toHaveLength(161);

    const withSchema = new Set<string>();
    for (const endpoint of registrations.endpoints) {
      if (
        endpoint.params !== undefined ||
        endpoint.query !== undefined ||
        endpoint.body !== undefined ||
        endpoint.responses.some((response) => response.schema !== undefined)
      ) {
        withSchema.add(endpoint.operationId);
      }
    }
    const withoutAnySchema = registrations.endpoints.filter(
      (endpoint) =>
        endpoint.params === undefined &&
        endpoint.query === undefined &&
        endpoint.body === undefined &&
        endpoint.responses.every((response) => response.schema === undefined),
    );
    expect(withoutAnySchema.map((endpoint) => endpoint.operationId).sort()).toEqual([
      'cancelFamilyDeletion',
      'getHealthz',
      'getReadyz',
      'logout',
    ]);
    expect(withSchema.size).toBe(161 - withoutAnySchema.length);
  });

  it('端点引用的 schema 全部登记且响应状态合法', () => {
    const problems: string[] = [];
    for (const endpoint of registrations.endpoints) {
      for (const reference of [
        endpoint.params,
        endpoint.query,
        endpoint.body,
        ...endpoint.responses.map((response) => response.schema),
      ]) {
        if (reference !== undefined && !schemaByName.has(reference)) {
          problems.push(`${endpoint.operationId} 引用了未登记 schema「${reference}」`);
        }
      }
      for (const response of endpoint.responses) {
        if (response.status < 100 || response.status > 599) {
          problems.push(`${endpoint.operationId} 响应状态非法：${response.status}`);
        }
      }
    }
    expect(problems).toEqual([]);
  });

  it('带语义 refine 的 schema 使用固定覆盖样例（不允许放宽 schema）', () => {
    for (const name of Object.keys(CURATED_EXAMPLES)) {
      expect(schemaByName.has(name), `覆盖样例对应的组件不存在：${name}`).toBe(true);
    }
  });
});
