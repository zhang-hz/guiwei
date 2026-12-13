/**
 * 工具契约使用的 JSON Schema 子集校验器（无第三方依赖）。
 *
 * 职责：校验工具输入参数与 canonical value（输出）是否符合共享 JSON Schema；
 * 在工具注册时先校验 schema 结构本身，运行期再校验数据，做到「契约先失败、业务不猜」。
 *
 * 权威文档：`docs/architecture/implementation/model-and-ai.md` §3.4「工具契约与结果栈」；
 * 概念边界见 `docs/architecture/backend/ai-harness.md` §10.1「DSH 三重契约」。
 *
 * 设计取舍：
 * - 只支持 DSH 工具契约实际需要的 JSON Schema 子集；**未知关键字一律拒绝**（fail closed），
 *   避免 schema 写了约束却被静默忽略。
 * - 不解析 `$ref`/`$defs`/`definitions`：工具 schema 必须自包含，引用在共享契约层展开后再注册。
 * - 校验只读取数据、不修改；错误带字段路径（如 `$.items[0].name`），供模型修正与人工排查。
 *
 * 维护归属：AI Harness 与网关（backend-platform）。
 */

/** JSON 标量值。 */
export type JsonPrimitive = string | number | boolean | null;

/** JSON 值：工具输入/输出（canonical value）、meta 与检查点数据只允许该类型。 */
export type JsonValue = JsonPrimitive | JsonValue[] | { readonly [key: string]: JsonValue };

/** JSON Schema 支持的数据类型名。 */
export type JsonSchemaType = 'object' | 'array' | 'string' | 'number' | 'integer' | 'boolean' | 'null';

/**
 * 工具契约支持的 JSON Schema 子集。
 *
 * @remarks 仅允许下列关键字；`description`/`title` 是注解，不参与校验。
 * 校验器对未登记关键字报错，因此新增能力必须先扩展本类型与 `assertSupportedJsonSchema`。
 */
export interface JsonSchema {
  /** 允许的数据类型；数组表示多选一。省略时按其他关键字对相应类型生效。 */
  readonly type?: JsonSchemaType | readonly JsonSchemaType[];
  /** 对象属性 schema；只对对象值生效。 */
  readonly properties?: Readonly<Record<string, JsonSchema>>;
  /** 必填属性名；只对对象值生效。 */
  readonly required?: readonly string[];
  /** 额外属性策略：`false` 禁止未声明键，`true` 允许任意键，schema 表示额外键需符合该 schema。 */
  readonly additionalProperties?: boolean | JsonSchema;
  /** 数组元素 schema；所有元素都需通过。 */
  readonly items?: JsonSchema;
  /** 数组最少元素数。 */
  readonly minItems?: number;
  /** 数组最多元素数。 */
  readonly maxItems?: number;
  /** 取值必须等于其中一项（深比较）。 */
  readonly enum?: readonly JsonValue[];
  /** 取值必须等于该常量（深比较）。 */
  readonly const?: JsonValue;
  /** 数值下界（含）。 */
  readonly minimum?: number;
  /** 数值上界（含）。 */
  readonly maximum?: number;
  /** 数值下界（不含）。 */
  readonly exclusiveMinimum?: number;
  /** 数值上界（不含）。 */
  readonly exclusiveMaximum?: number;
  /** 数值必须是该正数的整数倍。 */
  readonly multipleOf?: number;
  /** 字符串最少字符数（按 Unicode 码点计数）。 */
  readonly minLength?: number;
  /** 字符串最多字符数（按 Unicode 码点计数）。 */
  readonly maxLength?: number;
  /** 字符串必须匹配的正则（ECMAScript 语法）。 */
  readonly pattern?: string;
  /** 至少满足一个子 schema。 */
  readonly anyOf?: readonly JsonSchema[];
  /** 恰好满足一个子 schema。 */
  readonly oneOf?: readonly JsonSchema[];
  /** 同时满足全部子 schema。 */
  readonly allOf?: readonly JsonSchema[];
  /** 必须不满足该子 schema。 */
  readonly not?: JsonSchema;
  /** 人类可读说明；不参与校验。 */
  readonly description?: string;
  /** 人类可读标题；不参与校验。 */
  readonly title?: string;
}

/** 校验问题：字段路径 + 中文原因。 */
export interface JsonSchemaIssue {
  /** 相对根数据的 JSON 路径，如 `$.items[0].name`；根为 `$`。 */
  readonly path: string;
  /** 中文原因；可直接提供给模型修正或写入错误摘要。 */
  readonly message: string;
}

/** JSON Schema 数据校验结果。 */
export type JsonSchemaValidation =
  | { readonly ok: true; readonly value: JsonValue }
  | { readonly ok: false; readonly issues: readonly JsonSchemaIssue[] };

/** 单次校验最多收集的问题数：避免超大错误对象进入上下文或日志。 */
const MAX_ISSUES = 50;

/** 允许出现在 schema 中的关键字集合；其余关键字在注册阶段直接失败。 */
const SUPPORTED_KEYWORDS: ReadonlySet<string> = new Set([
  'type',
  'properties',
  'required',
  'additionalProperties',
  'items',
  'minItems',
  'maxItems',
  'enum',
  'const',
  'minimum',
  'maximum',
  'exclusiveMinimum',
  'exclusiveMaximum',
  'multipleOf',
  'minLength',
  'maxLength',
  'pattern',
  'anyOf',
  'oneOf',
  'allOf',
  'not',
  'description',
  'title',
]);

/** 全部合法类型名。 */
const VALID_TYPES: ReadonlySet<string> = new Set([
  'object',
  'array',
  'string',
  'number',
  'integer',
  'boolean',
  'null',
]);

/** schema 结构错误：注册阶段抛出，错误信息只含 schema 路径与原因。 */
export class JsonSchemaError extends Error {
  /** 出错 schema 的 JSON 路径（如 `$.properties.name.type`）。 */
  public readonly schemaPath: string;

  /**
   * @param schemaPath 出错 schema 的 JSON 路径。
   * @param message 中文原因。
   */
  public constructor(schemaPath: string, message: string) {
    super(`${schemaPath}: ${message}`);
    this.name = 'JsonSchemaError';
    this.schemaPath = schemaPath;
  }
}

/** 判断值是否为 JSON 对象（排除数组与 null）。 */
function isJsonObject(value: unknown): value is { readonly [key: string]: JsonValue } {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * 判断值是否为合法 JSON 值（工具输入/输出只允许 JSON 值）。
 *
 * @param value 待判断值。
 * @returns 为字符串/有限数字/布尔/null/JSON 数组/JSON 对象时返回 `true`。
 */
export function isJsonValue(value: unknown): value is JsonValue {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') {
    return true;
  }
  if (typeof value === 'number') {
    return Number.isFinite(value);
  }
  if (Array.isArray(value)) {
    return value.every((item) => isJsonValue(item));
  }
  if (isJsonObject(value)) {
    return Object.values(value).every((item) => isJsonValue(item));
  }
  return false;
}

/** JSON 值深比较；用于 enum/const（对象键顺序不影响相等性）。 */
function deepEqual(left: JsonValue, right: JsonValue): boolean {
  if (left === right) {
    return true;
  }
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) {
      return false;
    }
    return left.every((item, index) => deepEqual(item, right[index] as JsonValue));
  }
  if (isJsonObject(left) && isJsonObject(right)) {
    const leftKeys = Object.keys(left);
    if (leftKeys.length !== Object.keys(right).length) {
      return false;
    }
    return leftKeys.every((key) => {
      const rightValue = right[key];
      return rightValue !== undefined && deepEqual(left[key] as JsonValue, rightValue);
    });
  }
  return false;
}

/** 判断未知值是否匹配单一 JSON 类型名。 */
function matchesType(value: unknown, type: JsonSchemaType): boolean {
  switch (type) {
    case 'object':
      return isJsonObject(value);
    case 'array':
      return Array.isArray(value);
    case 'string':
      return typeof value === 'string';
    case 'number':
      return typeof value === 'number' && Number.isFinite(value);
    case 'integer':
      return typeof value === 'number' && Number.isInteger(value);
    case 'boolean':
      return typeof value === 'boolean';
    case 'null':
      return value === null;
  }
}

/** 断言值是非负整数；schema 关键字计数类参数使用。 */
function assertNonNegativeInteger(schemaPath: string, keyword: string, value: unknown): void {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    throw new JsonSchemaError(schemaPath, `${keyword} 必须是非负整数`);
  }
}

/** 断言值是有限数字；schema 数值边界使用。 */
function assertFiniteNumber(schemaPath: string, keyword: string, value: unknown): void {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new JsonSchemaError(schemaPath, `${keyword} 必须是有限数字`);
  }
}

/** 递归校验 schema 结构；失败抛 {@link JsonSchemaError}。 */
function assertSchemaNode(schema: unknown, schemaPath: string): void {
  if (!isJsonObject(schema)) {
    throw new JsonSchemaError(schemaPath, 'schema 必须是 JSON 对象');
  }
  for (const keyword of Object.keys(schema)) {
    if (!SUPPORTED_KEYWORDS.has(keyword)) {
      throw new JsonSchemaError(
        `${schemaPath}.${keyword}`,
        '不支持的 JSON Schema 关键字（工具契约 schema 必须自包含且使用受支持子集）',
      );
    }
  }
  if (schema['type'] !== undefined) {
    const rawType = schema['type'];
    const types = Array.isArray(rawType) ? rawType : [rawType];
    if (types.length === 0) {
      throw new JsonSchemaError(`${schemaPath}.type`, '类型列表不能为空');
    }
    for (const [index, type] of types.entries()) {
      if (typeof type !== 'string' || !VALID_TYPES.has(type)) {
        throw new JsonSchemaError(`${schemaPath}.type[${index}]`, '未知 JSON 类型名');
      }
    }
  }
  if (schema['properties'] !== undefined) {
    if (!isJsonObject(schema['properties'])) {
      throw new JsonSchemaError(`${schemaPath}.properties`, '必须是对象');
    }
    for (const [key, propertySchema] of Object.entries(schema['properties'])) {
      assertSchemaNode(propertySchema, `${schemaPath}.properties.${key}`);
    }
  }
  if (schema['required'] !== undefined) {
    if (!Array.isArray(schema['required'])) {
      throw new JsonSchemaError(`${schemaPath}.required`, '必须是字符串数组');
    }
    for (const [index, key] of schema['required'].entries()) {
      if (typeof key !== 'string' || key.length === 0) {
        throw new JsonSchemaError(`${schemaPath}.required[${index}]`, '必须是非空字符串');
      }
    }
  }
  if (schema['additionalProperties'] !== undefined) {
    const additional = schema['additionalProperties'];
    if (typeof additional !== 'boolean') {
      assertSchemaNode(additional, `${schemaPath}.additionalProperties`);
    }
  }
  if (schema['items'] !== undefined) {
    assertSchemaNode(schema['items'], `${schemaPath}.items`);
  }
  if (schema['minItems'] !== undefined) {
    assertNonNegativeInteger(schemaPath, 'minItems', schema['minItems']);
  }
  if (schema['maxItems'] !== undefined) {
    assertNonNegativeInteger(schemaPath, 'maxItems', schema['maxItems']);
  }
  for (const keyword of ['minLength', 'maxLength'] as const) {
    if (schema[keyword] !== undefined) {
      assertNonNegativeInteger(schemaPath, keyword, schema[keyword]);
    }
  }
  for (const keyword of ['minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum'] as const) {
    if (schema[keyword] !== undefined) {
      assertFiniteNumber(schemaPath, keyword, schema[keyword]);
    }
  }
  if (schema['multipleOf'] !== undefined) {
    assertFiniteNumber(schemaPath, 'multipleOf', schema['multipleOf']);
    if ((schema['multipleOf'] as number) <= 0) {
      throw new JsonSchemaError(`${schemaPath}.multipleOf`, '必须是正数');
    }
  }
  if (schema['pattern'] !== undefined) {
    if (typeof schema['pattern'] !== 'string') {
      throw new JsonSchemaError(`${schemaPath}.pattern`, '必须是字符串');
    }
    try {
      new RegExp(schema['pattern']);
    } catch {
      throw new JsonSchemaError(`${schemaPath}.pattern`, '不是合法的 ECMAScript 正则');
    }
  }
  if (schema['enum'] !== undefined) {
    if (!Array.isArray(schema['enum']) || schema['enum'].length === 0) {
      throw new JsonSchemaError(`${schemaPath}.enum`, '必须是非空数组');
    }
    for (const [index, item] of schema['enum'].entries()) {
      if (!isJsonValue(item)) {
        throw new JsonSchemaError(`${schemaPath}.enum[${index}]`, '枚举项必须是 JSON 值');
      }
    }
  }
  if (schema['const'] !== undefined && !isJsonValue(schema['const'])) {
    throw new JsonSchemaError(`${schemaPath}.const`, '常量必须是 JSON 值');
  }
  for (const keyword of ['anyOf', 'oneOf', 'allOf'] as const) {
    if (schema[keyword] !== undefined) {
      const branches = schema[keyword];
      if (!Array.isArray(branches) || branches.length === 0) {
        throw new JsonSchemaError(`${schemaPath}.${keyword}`, '必须是非空数组');
      }
      for (const [index, branch] of branches.entries()) {
        assertSchemaNode(branch, `${schemaPath}.${keyword}[${index}]`);
      }
    }
  }
  if (schema['not'] !== undefined) {
    assertSchemaNode(schema['not'], `${schemaPath}.not`);
  }
}

/**
 * 校验 JSON Schema 结构是否受支持。
 *
 * @param schema 工具输入/输出 schema。
 * @throws {@link JsonSchemaError} schema 不是对象、含未支持关键字或关键字取值非法。
 */
export function assertSupportedJsonSchema(schema: unknown): asserts schema is JsonSchema {
  assertSchemaNode(schema, '$');
}

/** 收集器：限制问题数量，避免超大错误进入上下文。 */
class IssueCollector {
  private readonly issues: JsonSchemaIssue[] = [];

  public constructor(private readonly maxIssues: number = MAX_ISSUES) {}

  public get full(): boolean {
    return this.issues.length >= this.maxIssues;
  }

  public add(path: string, message: string): void {
    if (!this.full) {
      this.issues.push({ path, message });
    }
  }

  public finish(): readonly JsonSchemaIssue[] {
    return this.issues;
  }
}

/** 按路径片段拼接 JSON 路径。 */
function appendPath(path: string, segment: string | number): string {
  return typeof segment === 'number' ? `${path}[${segment}]` : `${path}.${segment}`;
}

/** 校验单个节点；命中失败则写入问题收集器。 */
function validateNode(schema: JsonSchema, value: unknown, path: string, collector: IssueCollector): void {
  if (collector.full) {
    return;
  }
  if (schema.type !== undefined) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    const matched = types.some((type) => matchesType(value, type));
    if (!matched) {
      collector.add(path, `类型不匹配（期望 ${types.join(' 或 ')}）`);
      return;
    }
  }
  if (schema.enum !== undefined) {
    const matched = schema.enum.some((candidate) => deepEqual(candidate, value as JsonValue));
    if (!matched) {
      collector.add(path, '取值不在枚举范围内');
    }
  }
  if (schema.const !== undefined && !deepEqual(schema.const, value as JsonValue)) {
    collector.add(path, '取值不等于约定常量');
  }
  if (typeof value === 'string') {
    const length = [...value].length;
    if (schema.minLength !== undefined && length < schema.minLength) {
      collector.add(path, `长度不能小于 ${schema.minLength}`);
    }
    if (schema.maxLength !== undefined && length > schema.maxLength) {
      collector.add(path, `长度不能大于 ${schema.maxLength}`);
    }
    if (schema.pattern !== undefined && !new RegExp(schema.pattern).test(value)) {
      collector.add(path, '不符合约定格式');
    }
  }
  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum) {
      collector.add(path, `不能小于 ${schema.minimum}`);
    }
    if (schema.maximum !== undefined && value > schema.maximum) {
      collector.add(path, `不能大于 ${schema.maximum}`);
    }
    if (schema.exclusiveMinimum !== undefined && value <= schema.exclusiveMinimum) {
      collector.add(path, `必须大于 ${schema.exclusiveMinimum}`);
    }
    if (schema.exclusiveMaximum !== undefined && value >= schema.exclusiveMaximum) {
      collector.add(path, `必须小于 ${schema.exclusiveMaximum}`);
    }
    if (schema.multipleOf !== undefined && !Number.isInteger(value / schema.multipleOf)) {
      collector.add(path, `必须是 ${schema.multipleOf} 的整数倍`);
    }
  }
  if (isJsonObject(value)) {
    const declared = schema.properties ?? {};
    for (const key of schema.required ?? []) {
      if (value[key] === undefined) {
        collector.add(appendPath(path, key), '缺少必填属性');
      }
    }
    for (const [key, propertyValue] of Object.entries(value)) {
      const propertySchema = declared[key];
      if (propertySchema !== undefined) {
        validateNode(propertySchema, propertyValue, appendPath(path, key), collector);
        continue;
      }
      if (schema.additionalProperties === false) {
        collector.add(appendPath(path, key), '不允许未声明属性');
      } else if (schema.additionalProperties !== undefined && schema.additionalProperties !== true) {
        validateNode(schema.additionalProperties, propertyValue, appendPath(path, key), collector);
      }
    }
  }
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) {
      collector.add(path, `元素数量不能少于 ${schema.minItems}`);
    }
    if (schema.maxItems !== undefined && value.length > schema.maxItems) {
      collector.add(path, `元素数量不能多于 ${schema.maxItems}`);
    }
    if (schema.items !== undefined) {
      for (const [index, item] of value.entries()) {
        validateNode(schema.items, item, appendPath(path, index), collector);
      }
    }
  }
  if (schema.allOf !== undefined) {
    for (const branch of schema.allOf) {
      validateNode(branch, value, path, collector);
    }
  }
  if (schema.anyOf !== undefined && !schema.anyOf.some((branch) => isValid(branch, value))) {
    collector.add(path, '不满足任一 anyOf 分支');
  }
  if (schema.oneOf !== undefined) {
    const matches = schema.oneOf.filter((branch) => isValid(branch, value)).length;
    if (matches !== 1) {
      collector.add(path, `oneOf 需要恰好一个分支匹配（实际 ${matches} 个）`);
    }
  }
  if (schema.not !== undefined && isValid(schema.not, value)) {
    collector.add(path, '命中 not 禁止条件');
  }
}

/** 内部判定：用于组合关键字，不收集问题。 */
function isValid(schema: JsonSchema, value: unknown): boolean {
  const collector = new IssueCollector(1);
  validateNode(schema, value, '$', collector);
  return collector.finish().length === 0;
}

/**
 * 按 JSON Schema 子集校验 JSON 数据。
 *
 * @param schema 已通过 {@link assertSupportedJsonSchema} 的 schema。
 * @param value 待校验数据（通常来自模型 JSON 解析或工具 canonical value）。
 * @returns 通过时返回原值的 JSON 类型视图；失败时返回带路径的问题列表（最多 50 条）。
 */
export function validateJsonSchema(schema: JsonSchema, value: unknown): JsonSchemaValidation {
  const collector = new IssueCollector();
  validateNode(schema, value, '$', collector);
  if (!isJsonValue(value)) {
    collector.add('$', '值不是合法 JSON 值');
  }
  const issues = collector.finish();
  if (issues.length > 0) {
    return { ok: false, issues };
  }
  return { ok: true, value: value as JsonValue };
}

/**
 * 把校验问题格式化为模型可读的短摘要。
 *
 * @param issues 校验问题列表。
 * @param limit 最多输出的条数；默认 5 条，避免错误摘要挤占上下文。
 * @returns 每条形如 `$.name: 缺少必填属性` 的中文摘要，多余条目以「另有 N 处」结尾。
 */
export function formatSchemaIssues(issues: readonly JsonSchemaIssue[], limit = 5): string {
  const head = issues
    .slice(0, limit)
    .map((issue) => `${issue.path}: ${issue.message}`)
    .join('；');
  const rest = issues.length - Math.min(issues.length, limit);
  return rest > 0 ? `${head}；另有 ${rest} 处问题` : head;
}
