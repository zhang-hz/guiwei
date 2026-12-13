/**
 * OpenAPI 3.1 文档构建器。
 *
 * 职责：把域 schema 注册项转换为 `components.schemas`，把端点注册项转换为 `paths`；
 * 生成过程校验重名、悬空引用与方法唯一性，任何不完整注册都会让构建失败而不是输出半成品文档。
 *
 * 权威文档：ADR-150、`docs/architecture/implementation/index.md` §8、`docs/progress/implementation-plan.md` §4.2。
 *
 * 约束：
 * - 输出必须确定性：schema 按名称排序、路径按字典序排序、同一路径内按固定方法顺序输出；
 * - schema 统一使用 JSON Schema draft 2020-12（OpenAPI 3.1）；
 * - 端点只能引用已登记组件，禁止内联基 DTO——内联会让 schema 源脱离唯一契约源。
 */
import { z } from 'zod';

import {
  API_BASE_PATH,
  API_HEADERS,
  PROBLEM_CONTENT_TYPE,
  SESSION_COOKIE_NAME,
} from '../schemas/common.js';
import type {
  HttpMethod,
  OpenApiDocument,
  OpenApiEndpointRegistration,
  OpenApiRegistrations,
  OpenApiSchemaRegistration,
  SchemaDirection,
} from './types.js';

/** 同一路径下操作的固定输出顺序。 */
const HTTP_METHOD_ORDER: readonly HttpMethod[] = ['get', 'post', 'put', 'patch', 'delete'];

/** JSON 请求/响应内容类型。 */
const JSON_CONTENT_TYPE = 'application/json';

/** 把 Zod schema 转为 JSON Schema，并去掉顶层 `$schema`（OpenAPI 组件内不需要）。 */
function toJsonSchema(
  schema: z.ZodType,
  direction: SchemaDirection,
  name: string,
): Record<string, unknown> {
  try {
    const converted = z.toJSONSchema(schema, {
      io: direction,
      target: 'draft-2020-12',
    }) as Record<string, unknown>;
    delete converted.$schema;
    return converted;
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`schema「${name}」无法转换为 JSON Schema：${reason}`);
  }
}

/** 递归重写 JSON Schema 中的 `$ref`。 */
function rewriteRefs(value: unknown, renames: ReadonlyMap<string, string>): unknown {
  if (Array.isArray(value)) {
    return value.map((entry) => rewriteRefs(entry, renames));
  }
  if (value !== null && typeof value === 'object') {
    const result: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      if (key === '$ref' && typeof entry === 'string' && entry.startsWith('#/$defs/')) {
        const defName = entry.slice('#/$defs/'.length);
        result[key] = `#/components/schemas/${renames.get(defName) ?? defName}`;
      } else {
        result[key] = rewriteRefs(entry, renames);
      }
    }
    return result;
  }
  return value;
}

/**
 * 生成类型用的递归自引用放宽：把指向自身组件（或其提升 def）的 `$ref` 替换为 `{}`。
 *
 * 背景：OpenAPI 文档保留完整递归自引用（JSON Schema 合法）；但 openapi-typescript 会把它生成为
 * `type X = ... | components["schemas"]["X"][] ...` 的自引用类型别名，在 TypeScript 7 下触发
 * TS2502（类型别名直接/间接引用自身）。生成类型只用于网络层，递归处放宽为 `unknown`；
 * 严格结构与校验以 `packages/shared` 的 Zod schema 为准。
 */
function widenSelfReferences(value: unknown, componentName: string): unknown {
  if (Array.isArray(value)) {
    return value.map((entry) => widenSelfReferences(entry, componentName));
  }
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const reference = record.$ref;
    if (typeof reference === 'string' && reference.startsWith('#/components/schemas/')) {
      const referenced = reference.slice('#/components/schemas/'.length);
      if (referenced === componentName || referenced.startsWith(`${componentName}__`)) {
        return {};
      }
    }
    const result: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(record)) {
      result[key] = widenSelfReferences(entry, componentName);
    }
    return result;
  }
  return value;
}

/**
 * 转换单个组件：把递归 schema 的内部 `$defs` 处理为可直接消费的组件。
 *
 * 单 `$def` 且主 schema 只引用它时，把 `def` 内容内联为主组件并把自引用改写为组件自身
 * （openapi-typescript 能生成合法的递归类型别名）；其余情况把 `def` 提升为独立组件
 * （命名 `<主组件名>__<def名>`，避免跨组件冲突）。
 *
 * @returns 主组件与附加组件。
 */
function convertComponent(
  registration: OpenApiSchemaRegistration,
  direction: SchemaDirection,
): { main: Record<string, unknown>; extras: Record<string, Record<string, unknown>> } {
  const converted = toJsonSchema(registration.schema, direction, registration.name);
  const definitions = converted.$defs;
  if (definitions === null || typeof definitions !== 'object') {
    return { main: converted, extras: {} };
  }

  const defNames = Object.keys(definitions as Record<string, unknown>);
  const singleDefName = defNames.length === 1 ? defNames[0] : undefined;
  const mainRef = converted.$ref;
  if (
    singleDefName !== undefined &&
    typeof mainRef === 'string' &&
    mainRef === `#/$defs/${singleDefName}`
  ) {
    // 单递归 def：内联为主组件，自引用指向组件自身（避免 `<名>__schema0` 自引用类型别名触发 TS2502）。
    const defSchema = (definitions as Record<string, Record<string, unknown>>)[singleDefName] as
      | Record<string, unknown>
      | undefined;
    if (defSchema === undefined) {
      return { main: converted, extras: {} };
    }
    const selfRenames = new Map<string, string>([[singleDefName, registration.name]]);
    const main = rewriteRefs(defSchema, selfRenames) as Record<string, unknown>;
    return { main, extras: {} };
  }

  delete converted.$defs;
  const extras: Record<string, Record<string, unknown>> = {};
  const renames = new Map(
    defNames.map((defName) => [defName, `${registration.name}__${defName}`]),
  );
  for (const [defName, defSchema] of Object.entries(
    definitions as Record<string, Record<string, unknown>>,
  )) {
    extras[renames.get(defName) as string] = rewriteRefs(defSchema, renames) as Record<
      string,
      unknown
    >;
  }
  return { main: rewriteRefs(converted, renames) as Record<string, unknown>, extras };
}

/** 生成组件引用。 */
function componentRef(name: string): { $ref: string } {
  return { $ref: `#/components/schemas/${name}` };
}

/** 把对象 schema 的属性展开为 OpenAPI 参数列表。 */
function objectParameters(
  name: string,
  component: Readonly<Record<string, unknown>>,
  location: 'path' | 'query',
): Record<string, unknown>[] {
  const properties = component.properties;
  if (properties === null || typeof properties !== 'object') {
    throw new Error(`参数 schema「${name}」必须是对象 schema`);
  }
  const required = new Set(
    Array.isArray(component.required) ? (component.required as string[]) : [],
  );
  return Object.entries(properties as Record<string, Record<string, unknown>>).map(
    ([parameterName, propertySchema]) => ({
      name: parameterName,
      in: location,
      required: location === 'path' ? true : required.has(parameterName),
      schema: propertySchema,
    }),
  );
}

/** 构建单个端点操作对象。 */
function buildOperation(
  endpoint: OpenApiEndpointRegistration,
  schemas: Readonly<Record<string, Readonly<Record<string, unknown>>>>,
): Record<string, unknown> {
  const parameters: Record<string, unknown>[] = [];
  if (endpoint.params) {
    parameters.push(
      ...objectParameters(endpoint.params, schemas[endpoint.params] as Record<string, unknown>, 'path'),
    );
  }
  if (endpoint.query) {
    parameters.push(
      ...objectParameters(endpoint.query, schemas[endpoint.query] as Record<string, unknown>, 'query'),
    );
  }
  if (endpoint.idempotencyKeyRequired) {
    parameters.push({
      name: API_HEADERS.idempotencyKey,
      in: 'header',
      required: true,
      description: '幂等键：16–128 字符；同键同请求体重放首次结果（保留 24 小时）。',
      schema: { type: 'string', minLength: 16, maxLength: 128 },
    });
  }
  if (endpoint.ifMatchRequired) {
    parameters.push({
      name: API_HEADERS.ifMatch,
      in: 'header',
      required: true,
      description: '条件写：`W/"<version>"`；缺失 428，不匹配 409。',
      schema: { type: 'string', pattern: '^W/"\\d+"$' },
    });
  }

  const responses: Record<string, unknown> = {};
  for (const response of endpoint.responses) {
    const status = String(response.status);
    const contentType = response.contentType ?? JSON_CONTENT_TYPE;
    const existing = responses[status] as
      | { description: string; content?: Record<string, unknown> }
      | undefined;
    if (existing === undefined) {
      responses[status] = { description: response.description };
    }
    if (response.schema !== undefined || response.contentType !== undefined) {
      const target = responses[status] as { description: string; content?: Record<string, unknown> };
      const content = target.content ?? {};
      content[contentType] =
        response.schema === undefined ? {} : { schema: componentRef(response.schema) };
      target.content = content;
    }
  }
  if (schemas.Problem && responses.default === undefined) {
    responses.default = {
      description: 'Problem+JSON 错误响应（code 来自错误码注册表）。',
      content: { [PROBLEM_CONTENT_TYPE]: { schema: componentRef('Problem') } },
    };
  }

  const operation: Record<string, unknown> = {
    operationId: endpoint.operationId,
    summary: endpoint.summary,
    tags: [...endpoint.tags],
    'x-permission': endpoint.permission,
    responses,
  };
  if (parameters.length > 0) {
    operation.parameters = parameters;
  }
  if (endpoint.idempotencyKeyRequired) {
    operation['x-idempotency-key-required'] = true;
  }
  if (endpoint.ifMatchRequired) {
    operation['x-if-match-required'] = true;
  }
  if (endpoint.body) {
    operation.requestBody = {
      required: true,
      content: { [JSON_CONTENT_TYPE]: { schema: componentRef(endpoint.body) } },
    };
  }
  if (endpoint.permission === 'public') {
    operation.security = [];
  }
  return operation;
}

/**
 * 构建 OpenAPI 文档。
 *
 * @param registrations 全部 schema、端点与标签注册项。
 * @returns 可确定性序列化的 OpenAPI 3.1 文档对象。
 * @throws Error（中文说明）当注册出现重名、悬空引用、非法路径或空响应列表时；生成失败不允许写入生成物。
 */
export function buildOpenApiDocument(registrations: OpenApiRegistrations): OpenApiDocument {
  const schemaRegistry = new Map<string, OpenApiSchemaRegistration>();
  for (const registration of registrations.schemas) {
    if (schemaRegistry.has(registration.name)) {
      throw new Error(`schema 组件重名：「${registration.name}」`);
    }
    schemaRegistry.set(registration.name, registration);
  }

  const tagNames = new Set<string>();
  for (const tag of registrations.tags) {
    if (tagNames.has(tag.name)) {
      throw new Error(`标签重名：「${tag.name}」`);
    }
    tagNames.add(tag.name);
  }

  const componentsSchemas: Record<string, Record<string, unknown>> = {};
  for (const name of [...schemaRegistry.keys()].sort()) {
    const registration = schemaRegistry.get(name) as OpenApiSchemaRegistration;
    const direction = registration.direction ?? 'input';
    const { main, extras } = convertComponent(registration, direction);
    componentsSchemas[name] = {
      description: registration.description,
      ...(widenSelfReferences(main, registration.name) as Record<string, unknown>),
    };
    for (const extraName of Object.keys(extras).sort()) {
      componentsSchemas[extraName] = {
        description: `\`${registration.name}\` 的递归 JSON Schema 定义`,
        ...(widenSelfReferences(extras[extraName], registration.name) as Record<string, unknown>),
      };
    }
  }

  const operationIds = new Set<string>();
  const paths = new Map<string, Map<HttpMethod, OpenApiEndpointRegistration>>();
  for (const endpoint of registrations.endpoints) {
    if (!endpoint.path.startsWith('/')) {
      throw new Error(`端点路径必须以 / 开头：「${endpoint.path}」`);
    }
    if (endpoint.responses.length === 0) {
      throw new Error(`端点「${endpoint.operationId}」缺少响应定义`);
    }
    if (operationIds.has(endpoint.operationId)) {
      throw new Error(`operationId 重名：「${endpoint.operationId}」`);
    }
    operationIds.add(endpoint.operationId);

    for (const tag of endpoint.tags) {
      if (!tagNames.has(tag)) {
        throw new Error(`端点「${endpoint.operationId}」引用了未登记标签「${tag}」`);
      }
    }
    for (const referenced of [
      endpoint.params,
      endpoint.query,
      endpoint.body,
      ...endpoint.responses.map((response) => response.schema),
    ]) {
      if (referenced !== undefined && !schemaRegistry.has(referenced)) {
        throw new Error(`端点「${endpoint.operationId}」引用了未登记 schema「${referenced}」`);
      }
    }

    const methodMap =
      paths.get(endpoint.path) ?? new Map<HttpMethod, OpenApiEndpointRegistration>();
    if (methodMap.has(endpoint.method)) {
      throw new Error(`端点重复注册：${endpoint.method.toUpperCase()} ${endpoint.path}`);
    }
    methodMap.set(endpoint.method, endpoint);
    paths.set(endpoint.path, methodMap);
  }

  const pathsObject: Record<string, Record<string, Record<string, unknown>>> = {};
  for (const path of [...paths.keys()].sort()) {
    const methodMap = paths.get(path) as Map<HttpMethod, OpenApiEndpointRegistration>;
    const operations: Record<string, Record<string, unknown>> = {};
    for (const method of HTTP_METHOD_ORDER) {
      const endpoint = methodMap.get(method);
      if (endpoint) {
        operations[method] = buildOperation(endpoint, componentsSchemas);
      }
    }
    pathsObject[path] = operations;
  }

  // 操作计数由注册表推导，避免新增端点后文档描述与实际生成物漂移。
  const operationCount = registrations.endpoints.length;
  const businessOperationCount = operationCount - 2;

  return {
    openapi: '3.1.0',
    info: {
      title: '归位 GUIWEI API',
      version: '1.0.0',
      description:
        '归位 GUIWEI 服务端 HTTP 契约。由 `packages/shared` 的 Zod schema 生成（ADR-150）；' +
        '权威文档：docs/architecture/implementation/data-and-api.md。REST/JSON + SSE，同源 Cookie 会话。' +
        `操作计数：${String(operationCount)} = ${String(businessOperationCount)} 个业务端点 + 2 个运维健康端点（/healthz、/readyz，不属于业务 API）。`,
    },
    servers: [{ url: API_BASE_PATH }],
    tags: [...registrations.tags],
    security: [{ cookieAuth: [] }],
    paths: pathsObject as unknown as OpenApiDocument['paths'],
    components: {
      schemas: componentsSchemas,
      securitySchemes: {
        cookieAuth: {
          type: 'apiKey',
          in: 'cookie',
          name: SESSION_COOKIE_NAME,
          description: '数据库会话表中的不透明会话 Cookie（HttpOnly、Secure、SameSite=Lax）。',
        },
      },
    },
  };
}

/**
 * 把 OpenAPI 文档序列化为生成物文本。
 *
 * @param document 构建完成的文档。
 * @returns 2 空格缩进、LF 换行、以换行结尾的 JSON 文本；同输入逐字节稳定。
 */
export function serializeOpenApiDocument(document: OpenApiDocument): string {
  return `${JSON.stringify(document, null, 2)}\n`;
}
