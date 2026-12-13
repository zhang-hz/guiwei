/**
 * 运行时 AI 的结构化输出契约：JSON Schema、输出预算、识别提示补充与模型建议提示。
 *
 * 职责：把「模型该输出什么结构、最多可输出多少 token、提示里应包含哪些契约」从调用流程中独立
 * 出来，供能力服务装配 `AiProviderRequest`；识别草稿结构以共享 `RecognizedDraft` 为唯一来源，
 * 模型建议的短码索引与工具声明复用共享 `item.model.find` 契约，不在后端复制第二套字段定义。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §7.10；`docs/architecture/backend/ai-usage.md`；
 * `docs/architecture/backend/ai-integration.md` §7.1。外部事实：DeepSeek 思考模式默认开启，思维链
 * 计入 completion token（见 `docs/progress/fix-recognize-output.md` 的记录）。
 *
 * 约束：
 * - `responseSchema` 必须是共享 schema 的真实 JSON Schema；禁止再用 `{type:'object'}` 这类无字段约束
 *   的自由 JSON（模型会自造中文键，服务端校验必然失败）。
 * - DeepSeek 的 `response_format=json_object` 只保证「合法 JSON」，不保证字段；字段约束必须同时写进提示。
 * - 输出预算是上限而非计费：按能力分别配置，给推理模型的思维链留出余量，不降低输出质量。
 */
import { z } from 'zod';

import {
  ITEM_MODEL_FIND_TOOL_DESCRIPTION,
  ITEM_MODEL_FIND_TOOL_NAME,
  ITEM_MODEL_FIND_INPUT_JSON_SCHEMA,
  RecognizedDraft,
} from '@guiwei/shared';
import type { LlmToolDeclaration } from '@guiwei/harness';

import type { RuntimeAiCapability } from './types.js';

/**
 * 各能力的输出 token 上限。
 *
 * @remarks `add_item` 走视觉模型且模型可能处于思考模式：思维链与最终 JSON 共用 completion 预算。
 * 生产实测（27KB 真实物品照片）在 800 上限时 `output_tokens` 恰好打满、content 为空/截断，
 * 服务端只能降级；提高到 4000 后为「推理 + 草稿 JSON」留出约 5 倍余量。上限不产生费用，
 * 只限制单次生成长度，因此按最坏情况配置，而不是压低预算换成本。
 */
export const AI_OUTPUT_TOKEN_BUDGETS: Readonly<Record<RuntimeAiCapability, number>> = Object.freeze({
  add_item: 4_000,
  'find.parse': 1_500,
  'find.answer': 800,
});

/** 各能力的采样温度；思考模式下该参数不生效（API 兼容但不报错），保留以支持非思考模型。 */
const AI_TEMPERATURE = 0.2;

/**
 * 读取能力的生成参数（写入 `AiProviderRequest.generationParams`，并参与 callVersion）。
 *
 * @param capability 运行时 AI 能力。
 * @returns 温度与输出 token 上限。
 */
export function aiGenerationParams(
  capability: RuntimeAiCapability,
): { readonly temperature: number; readonly maxOutputTokens: number } {
  return { temperature: AI_TEMPERATURE, maxOutputTokens: AI_OUTPUT_TOKEN_BUDGETS[capability] };
}

/** 识别草稿 JSON Schema 的惰性缓存（类型转换只在首次请求时执行一次）。 */
let recognizeSchemaCache: Record<string, unknown> | null = null;

/**
 * 构造识别草稿的真实 JSON Schema（来自共享 `RecognizedDraft`）。
 *
 * @returns draft 2020-12 JSON Schema（去掉 `$schema`，便于直接作为调用契约传递）。
 * @throws {@link Error} zod 转换失败时抛出（说明共享 schema 与 zod 版本不兼容，属于部署错误）。
 */
export function recognizeResponseSchema(): Record<string, unknown> {
  if (recognizeSchemaCache !== null) {
    return recognizeSchemaCache;
  }
  const converted = z.toJSONSchema(RecognizedDraft, {
    io: 'input',
    target: 'draft-2020-12',
  }) as Record<string, unknown>;
  delete converted.$schema;
  recognizeSchemaCache = converted;
  return converted;
}

/**
 * 找物解析输出 Schema（`find.parse` 的内部结构，不对外暴露 DTO）。
 *
 * @remarks 与 `AiSearchResponse.query` 的 `intent/keywords/filters/confidence` 字段一致；
 * 这里显式声明是为了让模型输出可校验，而不是自由 JSON。
 */
export const FIND_PARSE_OUTPUT_SCHEMA: Record<string, unknown> = Object.freeze({
  type: 'object',
  properties: {
    intent: { type: 'string', description: '一句话意图（中文）' },
    keywords: {
      type: 'array',
      items: { type: 'string' },
      minItems: 1,
      maxItems: 8,
      description: '用于检索的物品/类别名词，按重要性排序',
    },
    filters: { type: 'object', description: '房间/柜子/分类等结构化过滤条件；没有时用 {}' },
    confidence: { type: 'number', minimum: 0, maximum: 1, description: '解析置信度' },
  },
  required: ['intent', 'keywords', 'filters', 'confidence'],
});

/**
 * 读取能力的输出 Schema。
 *
 * @param capability 运行时 AI 能力。
 * @returns 结构化能力的 JSON Schema；`find.answer` 为纯文本返回 null。
 */
export function responseSchemaFor(capability: RuntimeAiCapability): Record<string, unknown> | null {
  switch (capability) {
    case 'add_item':
      return recognizeResponseSchema();
    case 'find.parse':
      return FIND_PARSE_OUTPUT_SCHEMA;
    case 'find.answer':
      return null;
  }
}

/**
 * 识别输出的提示补充：字段约束 + 示例。
 *
 * @remarks `response_format=json_object` 只约束「是 JSON」；DeepSeek 在生产实测中仍把字段名
 * 翻译成中文（“主体内容/是否收纳物品”）。示例 + 显式规则同时给出，才足以让模型对齐
 * `RecognizedDraft`。字段清单由 {@link recognizeResponseSchema} 派生需求驱动，两处需保持一致。
 */
export const RECOGNIZE_OUTPUT_CONTRACT = [
  '输出结构必须与下面示例完全同构（示例值仅示意，字段名/类型不得改）：',
  '{"name":"手电筒","category":"照明工具","color":"黑色","sizeCm":[3,3,20],',
  '"specs":[{"label":"材质","value":"铝合金"}],"packaging":null,"tags":["照明","应急"],',
  '"confidence":0.86,"locationSuggestion":null,"warnings":[]}',
  '规则：',
  '1. 只输出这一个 JSON 对象，不要 Markdown 代码块、解释、前后缀或多余键；',
  '2. 无法判断的字符串字段用 null；sizeCm 必须是 3 个数字（厘米，[长,宽,高]）或 null；',
  '3. specs 每项必须同时有 label 与 value（字符串）；tags/warnings 是字符串数组，无内容时用 []；',
  '4. confidence 是 0–1 的数字；packaging、locationSuggestion 一律 null（本服务不推断）；',
  '5. 照片中没有可识别的收纳物品时，name 用 null、confidence 用低值，并在 warnings 写一句原因。',
].join('\n');

/**
 * 把识别输出契约追加到系统提示。
 *
 * @param system 能力服务已有的系统提示。
 * @returns 追加 JSON 示例与规则后的系统提示（幂等：已包含契约时不重复追加）。
 */
export function appendRecognizeOutputContract(system: string): string {
  return system.includes(RECOGNIZE_OUTPUT_CONTRACT) ? system : `${system}\n\n${RECOGNIZE_OUTPUT_CONTRACT}`;
}

/** 模型建议单次输出的 token 上限（索引已在输入中，输出只有短码/置信度/理由）。 */
export const AI_MODEL_SUGGESTION_OUTPUT_TOKENS = 800;

/**
 * 模型建议的内部输出（不对外暴露 DTO）。
 *
 * @remarks `code` 允许空串：模型判断没有合适模型时显式表达“不选”，由服务端映射为稳定空建议原因；
 * 其余字段必须存在，避免把“模型没输出理由”误判为成功建议。
 */
export const MODEL_SUGGESTION_OUTPUT = z.object({
  /** 本次索引中的模型短码；空串表示不选择。 */
  code: z.string(),
  /** 选择置信度（0–1）。 */
  confidence: z.number().min(0).max(1),
  /** 一句简短中文理由（≤200 字符，与共享建议 DTO 一致）。 */
  reason: z.string().max(200),
});
/** {@link MODEL_SUGGESTION_OUTPUT} 的 TypeScript 类型。 */
export type ModelSuggestionOutput = z.infer<typeof MODEL_SUGGESTION_OUTPUT>;

/** 模型建议输出 JSON Schema 的惰性缓存。 */
let modelSuggestionSchemaCache: Record<string, unknown> | null = null;

/**
 * 构造模型建议的真实 JSON Schema（来自内部 Zod 输出契约）。
 *
 * @returns draft 2020-12 JSON Schema（去掉 `$schema`）。
 * @throws {@link Error} zod 转换失败时抛出（部署级契约错误）。
 */
export function modelSuggestionResponseSchema(): Record<string, unknown> {
  if (modelSuggestionSchemaCache !== null) {
    return modelSuggestionSchemaCache;
  }
  const converted = z.toJSONSchema(MODEL_SUGGESTION_OUTPUT, {
    io: 'input',
    target: 'draft-2020-12',
  }) as Record<string, unknown>;
  delete converted.$schema;
  modelSuggestionSchemaCache = converted;
  return converted;
}

/** `item.model.find` 的 Provider 工具声明（输入 schema 与共享 Zod 同源）。 */
export const ITEM_MODEL_FIND_TOOL_DECLARATION: LlmToolDeclaration = Object.freeze({
  name: ITEM_MODEL_FIND_TOOL_NAME,
  description: ITEM_MODEL_FIND_TOOL_DESCRIPTION,
  inputSchema: ITEM_MODEL_FIND_INPUT_JSON_SCHEMA as unknown as LlmToolDeclaration['inputSchema'],
});

/**
 * 构造模型建议的系统提示：请求内全量索引 + 工具说明 + 最终输出契约。
 *
 * @param indexText 索引行（`M001 名称`，每行一个模型）。
 * @returns 系统提示；包含全量索引与 `item.model.find` 使用约束。
 */
export function buildModelSuggestionSystemPrompt(indexText: string): string {
  return [
    '你是家庭收纳助手的模型匹配器。根据物品草稿，从下面本次请求可见的模型索引中选择最匹配的模型。',
    '索引每行格式为「短码 名称」，短码只在本次请求内有效；索引不含简介、标签、分类、作用域或尺寸。',
    '可见模型索引：',
    indexText,
    '',
    '选择前必须调用工具 item.model.find 读取候选简介与标签：',
    '- 为同一物品一次提交 1–3 个互补查询（名称、别名、材质或形态等），不要对同一物品逐条反复查询；',
    '- limit 可选 1–10（默认 5）；候选不足时再换检索词，不重复相同 query。',
    '',
    '最终只输出一个 JSON 对象，不要输出 Markdown、解释或多余文本：',
    '{"code":string,"confidence":number,"reason":string}',
    '规则：',
    '1. code 必须来自本次索引的短码；不得输出 modelId、模型名称、revision digest、分类或作用域；',
    '2. confidence 是 0–1 的数字，低于 0.6 不会被采纳；',
    '3. reason 用一句简短中文说明选择理由；',
    '4. 没有合适模型时 code 用空字符串、confidence 用低值，不要编造索引外的短码。',
  ].join('\n');
}

/**
 * 构造模型建议的用户提示：合并后的草稿名称、分类与标签。
 *
 * @param input 草稿字段；`category` 为空时不写入分类。
 * @returns 用户提示。
 */
export function buildModelSuggestionUserPrompt(input: {
  readonly name: string;
  readonly category?: string | null;
  readonly tags: readonly string[];
}): string {
  const draft: Record<string, unknown> = {
    name: input.name,
    tags: [...input.tags],
  };
  const category = input.category?.trim() ?? '';
  if (category.length > 0) {
    draft['category'] = category;
  }
  return `物品草稿：${JSON.stringify(draft)}\n请先调用 item.model.find 检索候选简介/标签，再输出最终 JSON。`;
}
