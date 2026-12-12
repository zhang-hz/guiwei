/**
 * 契约测试基座：从 OpenAPI JSON Schema 生成示例 JSON，并用共享 Zod schema 反向校验。
 *
 * 目的：为全部 147 个操作与 310 个组件提供「示例 JSON 必须通过 schema」的自动化骨架；
 * 生成器只读取 OpenAPI 文档（由同一份 Zod schema 生成），再用 Zod schema 解析生成示例，
 * 因此任何 JSON Schema 与 Zod 契约漂移都会被测试捕获。
 *
 * 权威文档：ADR-150（唯一机器可读契约源）、ADR-154（类型生成与契约测试基座）、
 * `docs/architecture/implementation/data-and-api.md`。
 *
 * 约束：生成器必须是确定性的（不随机、不读时钟）；带语义 refine 的 schema 用
 * `CURATED_EXAMPLES` 覆盖（见文件末尾注释），不允许为了让测试通过而放宽 schema。
 */

/** OpenAPI 文档中的 JSON Schema 对象（本文件只使用其中的常用关键字）。 */
export type JsonSchema = Record<string, unknown>;

/** 生成上下文：文档组件表 + 当前递归栈 + 覆盖样例表。 */
interface GenerateContext {
  readonly components: Readonly<Record<string, JsonSchema>>;
  readonly curated: Readonly<Record<string, unknown>>;
  readonly stack: readonly string[];
}

/** 已知的固定示例（确定性 UUID/日期等）。 */
const UUID_SAMPLE = '0193a1f2-3c4d-7e8f-9a0b-1c2d3e4f5a6b';
const DATE_TIME_SAMPLE = '2026-11-09T00:00:00Z';
const DATE_SAMPLE = '2027-06-30';

/** 判断对象是否为 JSON Schema 对象。 */
function isSchema(value: unknown): value is JsonSchema {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** 递归扫描 schema 中是否引用了栈内的递归组件。 */
function referencesStackSchema(schema: JsonSchema, stack: readonly string[]): boolean {
  if (typeof schema.$ref === 'string' && schema.$ref.startsWith('#/components/schemas/')) {
    const name = schema.$ref.slice('#/components/schemas/'.length);
    if (stack.includes(name)) {
      return true;
    }
  }
  for (const value of Object.values(schema)) {
    if (Array.isArray(value)) {
      for (const entry of value) {
        if (isSchema(entry) && referencesStackSchema(entry, stack)) {
          return true;
        }
      }
    } else if (isSchema(value) && referencesStackSchema(value, stack)) {
      return true;
    }
  }
  return false;
}

/** 解析 `$ref`（限 `#/components/schemas/*`）；未知引用直接报错，避免静默产出坏样例。 */
function resolveRef(ref: string, components: Readonly<Record<string, JsonSchema>>): JsonSchema {
  const prefix = '#/components/schemas/';
  if (!ref.startsWith(prefix)) {
    throw new Error(`不支持的 $ref：${ref}`);
  }
  const name = ref.slice(prefix.length);
  const schema = components[name];
  if (!schema) {
    throw new Error(`$ref 指向未登记组件：${name}`);
  }
  return schema;
}

/**
 * 依据正则模式生成一个能匹配的示例字符串。
 *
 * 支持本仓库 schema 使用的模式子集：字面量、`\d`/`\w`、字符类（含范围）、
 * `{n}` / `{n,m}` / `+` / `*` / `?` 量词；不支持嵌套分组与反向引用（遇到即抛错，由覆盖样例兜底）。
 */
export function sampleForPattern(pattern: string): string {
  const body = pattern.startsWith('^') ? pattern.slice(1) : pattern;
  const withoutEnd = body.endsWith('$') ? body.slice(0, -1) : body;
  let index = 0;
  let result = '';

  const readClass = (): string => {
    // 当前字符为 '['，读到匹配的 ']'，取可生成的首字符。
    index += 1;
    const start = index;
    while (index < withoutEnd.length && withoutEnd[index] !== ']') {
      index += 1;
    }
    const content = withoutEnd.slice(start, index);
    index += 1;
    if (content.includes('\\d') || content.includes('0-9')) {
      return '0';
    }
    const rangeMatch = /([a-zA-Z0-9])-([a-zA-Z0-9])/.exec(content);
    if (rangeMatch) {
      return rangeMatch[1] as string;
    }
    const first = content.replaceAll('\\', '').charAt(0);
    return first === '' ? 'a' : first;
  };

  while (index < withoutEnd.length) {
    const character = withoutEnd.charAt(index);
    let token: string;
    if (character === '[') {
      token = readClass();
    } else if (character === '\\') {
      const escaped = withoutEnd.charAt(index + 1);
      index += 2;
      token = escaped === 'd' ? '0' : escaped === 'w' ? 'a' : escaped;
    } else if (character === '(' || character === '|' || character === ')') {
      throw new Error(`模式含不支持的分组/分支：${pattern}`);
    } else if (character === '.') {
      index += 1;
      token = 'a';
    } else {
      index += 1;
      token = character;
    }

    // 读取量词。
    let min = 1;
    let max = 1;
    if (withoutEnd.charAt(index) === '{') {
      const end = withoutEnd.indexOf('}', index);
      const spec = withoutEnd.slice(index + 1, end);
      const [minimumText, maximumText] = spec.split(',');
      min = Number.parseInt(minimumText as string, 10);
      max = maximumText === undefined ? min : Number.parseInt(maximumText, 10);
      index = end + 1;
    } else if (withoutEnd.charAt(index) === '+') {
      min = 1;
      max = Number.POSITIVE_INFINITY;
      index += 1;
    } else if (withoutEnd.charAt(index) === '*') {
      min = 0;
      max = Number.POSITIVE_INFINITY;
      index += 1;
    } else if (withoutEnd.charAt(index) === '?') {
      min = 0;
      max = 1;
      index += 1;
    }
    const count = Math.min(min, 64);
    if (count === 0 && max > 0 && result === '') {
      result += token;
    } else {
      result += token.repeat(count);
    }
  }
  return result;
}

/** 生成字符串示例：优先 format，其次 pattern，再按长度约束补足。 */
function sampleForString(schema: JsonSchema): string {
  const format = typeof schema.format === 'string' ? schema.format : undefined;
  if (format === 'uuid') {
    return UUID_SAMPLE;
  }
  if (format === 'date-time') {
    return DATE_TIME_SAMPLE;
  }
  if (format === 'date') {
    return DATE_SAMPLE;
  }
  if (format === 'uri' || format === 'url') {
    return 'https://ab.invalid/api/v1';
  }
  if (format === 'email') {
    return 'member@ab.invalid';
  }

  let value = typeof schema.pattern === 'string' ? sampleForPattern(schema.pattern) : '';
  const minLength = typeof schema.minLength === 'number' ? schema.minLength : 0;
  const maxLength = typeof schema.maxLength === 'number' ? schema.maxLength : undefined;
  if (value.length < minLength) {
    const pad = value.length > 0 ? value.charAt(0) : 'a';
    value += pad.repeat(minLength - value.length);
  }
  if (value.length === 0) {
    value = maxLength === 0 ? '' : 'string';
    if (maxLength !== undefined) {
      value = value.slice(0, maxLength);
    }
  }
  if (maxLength !== undefined && value.length > maxLength) {
    value = value.slice(0, maxLength);
  }
  return value;
}

/** 生成数字示例：优先 default，其次边界的合法值。 */
function sampleForNumber(schema: JsonSchema, integer: boolean): number {
  if (typeof schema.default === 'number') {
    return schema.default;
  }
  let candidate = 1;
  if (typeof schema.minimum === 'number') {
    candidate = schema.minimum;
  }
  if (typeof schema.exclusiveMinimum === 'number') {
    candidate = schema.exclusiveMinimum + (integer ? 1 : 1);
  }
  if (integer) {
    candidate = Math.ceil(candidate);
  }
  if (typeof schema.maximum === 'number' && candidate > schema.maximum) {
    candidate = schema.maximum;
  }
  if (typeof schema.multipleOf === 'number' && schema.multipleOf > 0) {
    candidate = Math.ceil(candidate / schema.multipleOf) * schema.multipleOf;
  }
  return candidate;
}

/** 从 oneOf/anyOf 中选一个分支：优先不递归的分支。 */
function chooseUnionBranch(branches: readonly JsonSchema[], stack: readonly string[]): JsonSchema {
  const nonRecursive = branches.find((branch) => !referencesStackSchema(branch, stack));
  return nonRecursive ?? (branches[0] as JsonSchema);
}

/** 按 JSON Schema 生成确定性示例值。 */
export function generateExample(schema: JsonSchema, context: GenerateContext): unknown {
  if (typeof schema.$ref === 'string') {
    const name = schema.$ref.slice('#/components/schemas/'.length);
    if (name in context.curated) {
      return deepClone(context.curated[name]);
    }
    const resolved = resolveRef(schema.$ref, context.components);
    if (context.stack.includes(name)) {
      // 递归引用：退化为空对象占位；上层 oneOf 选择逻辑会优先避开递归分支。
      return {};
    }
    return generateExample(resolved, { ...context, stack: [...context.stack, name] });
  }

  if (Array.isArray(schema.oneOf) || Array.isArray(schema.anyOf)) {
    const branches = (schema.oneOf ?? schema.anyOf) as JsonSchema[];
    return generateExample(chooseUnionBranch(branches, context.stack), context);
  }

  if (Array.isArray(schema.allOf)) {
    const merged: JsonSchema = { ...schema, allOf: undefined };
    const properties: JsonSchema = { ...(merged.properties as JsonSchema | undefined) };
    const required = new Set<string>((merged.required as string[] | undefined) ?? []);
    for (const part of schema.allOf as JsonSchema[]) {
      for (const [key, value] of Object.entries((part.properties as JsonSchema | undefined) ?? {})) {
        properties[key] = value;
      }
      for (const key of (part.required as string[] | undefined) ?? []) {
        required.add(key);
      }
    }
    merged.properties = properties;
    merged.required = [...required];
    delete merged.allOf;
    return generateExample(merged, context);
  }

  if (Array.isArray(schema.enum) && schema.enum.length > 0) {
    return schema.enum[0];
  }
  if ('const' in schema) {
    return schema.const;
  }

  const declaredType = schema.type;
  const types = Array.isArray(declaredType) ? (declaredType as string[]) : [declaredType];
  const type = types.find((entry) => entry !== 'null') ?? types[0];

  if (type === 'null') {
    return null;
  }
  if (type === 'string') {
    return sampleForString(schema);
  }
  if (type === 'integer') {
    return sampleForNumber(schema, true);
  }
  if (type === 'number') {
    return sampleForNumber(schema, false);
  }
  if (type === 'boolean') {
    return typeof schema.default === 'boolean' ? schema.default : true;
  }
  if (type === 'array') {
    const items = schema.items;
    const minItems = typeof schema.minItems === 'number' ? schema.minItems : 0;
    const count = Math.min(minItems, 32);
    const values: unknown[] = [];
    if (isSchema(items)) {
      for (let index = 0; index < count; index += 1) {
        values.push(generateExample(items, context));
      }
    }
    return values;
  }

  // object（或未声明 type 的对象结构）
  const properties = schema.properties;
  const required = (schema.required as string[] | undefined) ?? [];
  if (isSchema(properties)) {
    const result: Record<string, unknown> = {};
    for (const key of required) {
      const propertySchema = properties[key];
      if (isSchema(propertySchema)) {
        result[key] = generateExample(propertySchema, context);
      }
    }
    return result;
  }
  const additional = schema.additionalProperties;
  if (isSchema(additional)) {
    return {};
  }
  return {};
}

/** JSON 深拷贝（示例均为 JSON 兼容值）。 */
function deepClone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}
