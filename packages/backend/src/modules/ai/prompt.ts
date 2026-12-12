/**
 * 运行时 AI 的结构化输出契约：JSON Schema、输出预算与识别提示补充。
 *
 * 职责：把「模型该输出什么结构、最多可输出多少 token」从调用流程中独立出来，供能力服务装配
 * `AiProviderRequest`；识别草稿的结构以共享 `RecognizedDraft` 为唯一来源，不在后端复制第二套字段定义。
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

import { RecognizedDraft } from '@guiwei/shared';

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
  '"confidence":0.86,"modelSuggestion":null,"locationSuggestion":null,"warnings":[]}',
  '规则：',
  '1. 只输出这一个 JSON 对象，不要 Markdown 代码块、解释、前后缀或多余键；',
  '2. 无法判断的字符串字段用 null；sizeCm 必须是 3 个数字（厘米，[长,宽,高]）或 null；',
  '3. specs 每项必须同时有 label 与 value（字符串）；tags/warnings 是字符串数组，无内容时用 []；',
  '4. confidence 是 0–1 的数字；packaging、modelSuggestion、locationSuggestion 一律 null（本服务不推断）；',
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
