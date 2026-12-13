/**
 * 会话级工具结果读取工具 `tool.result.read`。
 *
 * 职责：让模型在工具结果被 retention/陈旧剪枝后，按 artifact locator 分页读取完整格式化结果；
 * 读取只作用于当前 Run 已产生的 artifact，不跨 Run、不跨家庭、不触碰业务数据。
 *
 * 权威文档：`docs/architecture/implementation/model-and-ai.md` §3.4「工具契约与结果栈」
 * （「模型需要细节时通过会话级 tool.result.read 按 locator 分页读 tool_artifacts」）。
 *
 * 约束：只读；分页大小有上限；artifact 不存在时返回结构化错误（由执行器映射 `tool_error`）。
 *
 * 维护归属：AI Harness 与网关（backend-platform）。
 */
import type { ArtifactStore } from '../contracts/ports.js';
import type { ToolDefinition } from '../contracts/tool.js';
import type { JsonValue } from '../schema/json-schema.js';

/** 单页最大字符数；避免模型一次读回超大结果。 */
const MAX_PAGE_CHARS = 4_000;

/** 默认单页字符数。 */
const DEFAULT_PAGE_CHARS = 2_000;

/** 产物读取工具的输入 schema。 */
const INPUT_SCHEMA = {
  type: 'object',
  properties: {
    locator: { type: 'string', minLength: 1, maxLength: 128 },
    offset: { type: 'integer', minimum: 0 },
    limit: { type: 'integer', minimum: 1, maximum: MAX_PAGE_CHARS },
  },
  required: ['locator'],
  additionalProperties: false,
} as const;

/** 产物读取工具的输出 schema（canonical value）。 */
const OUTPUT_SCHEMA = {
  type: 'object',
  properties: {
    locator: { type: 'string' },
    offset: { type: 'integer', minimum: 0 },
    totalChars: { type: 'integer', minimum: 0 },
    content: { type: 'string' },
    nextOffset: { type: ['integer', 'null'], minimum: 0 },
  },
  required: ['locator', 'offset', 'totalChars', 'content', 'nextOffset'],
  additionalProperties: false,
} as const;

/** 把输入 JSON 值读成对象字段；schema 已校验，这里只做防御式取值。 */
function readInput(args: JsonValue): { locator: string; offset: number; limit: number } {
  const record = args as { readonly [key: string]: JsonValue };
  const locator = String(record['locator'] ?? '');
  const offsetValue = record['offset'];
  const limitValue = record['limit'];
  return {
    locator,
    offset: typeof offsetValue === 'number' ? offsetValue : 0,
    limit: typeof limitValue === 'number' ? limitValue : DEFAULT_PAGE_CHARS,
  };
}

/**
 * 构造 `tool.result.read` 工具。
 *
 * @param artifacts 产物存储端口；读取范围受当前 Run 的 artifact 约束（由 artifact 存储实现保证）。
 * @returns 可直接注册到 ToolRegistry 的工具定义。
 */
export function createToolResultReadTool(artifacts: ArtifactStore): ToolDefinition {
  return {
    name: 'tool.result.read',
    namespace: 'shared.read',
    description:
      '按 locator 分页读取先前工具结果被剪枝前的完整格式化内容。仅在工具结果明确提示 [locator=<UUID>] 且需要细节时调用；' +
      'locator 必须是该提示中的 UUID（不是单词 artifact/工具名/占位符）；不要用它读取业务数据。',
    inputSchema: INPUT_SCHEMA,
    outputSchema: OUTPUT_SCHEMA,
    sideEffect: 'read',
    timeoutMs: 5_000,
    retention: { mode: 'none' },
    async execute(args: JsonValue): Promise<JsonValue> {
      const { locator, offset, limit } = readInput(args);
      const stored = await artifacts.get(locator);
      if (stored === null) {
        throw new Error(`未找到工具结果 artifact：${locator}`);
      }
      const chars = [...stored.renderedContent];
      const totalChars = chars.length;
      const clampedOffset = Math.min(offset, totalChars);
      const page = chars.slice(clampedOffset, clampedOffset + limit).join('');
      const nextOffset = clampedOffset + page.length < totalChars ? clampedOffset + page.length : null;
      return {
        locator,
        offset: clampedOffset,
        totalChars,
        content: page,
        nextOffset,
      } satisfies JsonValue;
    },
    render(_args: JsonValue, value: JsonValue): string {
      const record = value as { readonly [key: string]: JsonValue };
      const content = typeof record['content'] === 'string' ? record['content'] : '';
      const nextOffset = record['nextOffset'];
      const totalChars = typeof record['totalChars'] === 'number' ? record['totalChars'] : 0;
      const header = `[artifact 分页 totalChars=${totalChars} nextOffset=${nextOffset === null ? 'null' : String(nextOffset)}]\n`;
      return `${header}${content}`;
    },
    presentationMeta(_args: JsonValue, value: JsonValue): JsonValue {
      const record = value as { readonly [key: string]: JsonValue };
      return {
        locator: record['locator'] ?? '',
        offset: record['offset'] ?? 0,
        totalChars: record['totalChars'] ?? 0,
        nextOffset: record['nextOffset'] ?? null,
      };
    },
  };
}
