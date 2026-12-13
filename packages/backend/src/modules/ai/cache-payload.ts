/**
 * AI 缓存载荷的构造与读取（识别草稿、找物解析）。
 *
 * 职责：把 `ai_cache.response` 的 JSONB 载荷与运行时 DTO 之间的转换收敛到一处；缓存命中仍需
 * 保留原始 Provider/模型/调用版本，便于审计归因，但不产生供应商成本。
 *
 * 权威文档：`docs/architecture/backend/ai-usage.md`；`docs/architecture/implementation/data-and-api.md` §7.10。
 *
 * 约束：
 * - 缓存值来自历史版本或外部写入，读取必须防御式校验；非法载荷按未命中处理，不猜测。
 * - 旧缓存（只存草稿正文）必须继续可读；新缓存增加归因字段是向后兼容的扩展。
 */
import { RecognizedDraft, type RecognizedDraft as RecognizedDraftType } from '@guiwei/shared';

/** Provider 端口缺失/历史缓存未归因时的稳定占位标识（不伪造 Provider）。 */
export const NO_PROVIDER = { provider: 'none', model: 'none', callVersion: 'none' } as const;

/** 缓存中的 Provider 归因（缓存命中仍可追溯到原始调用版本，成本记 0）。 */
export interface CachedProviderMeta {
  readonly provider: string;
  readonly model: string;
  readonly callVersion: string;
}

/** 识别缓存载荷：草稿 + 原始调用归因。 */
export interface CachedRecognize extends CachedProviderMeta {
  readonly draft: RecognizedDraftType;
}

/** 找物解析缓存载荷：结构化查询 + 原始调用归因。 */
export interface CachedParse extends CachedProviderMeta {
  readonly intent: string;
  readonly keywords: string[];
  readonly filters: Record<string, unknown>;
  readonly confidence: number;
}

/** 稳定 JSON 序列化（键排序）；用于过滤条件参与缓存键，避免对象键顺序导致缓存穿透。 */
export function stableJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map((entry) => stableJson(entry)).join(',')}]`;
  }
  if (typeof value === 'object' && value !== null) {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableJson(record[key])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

/** 读取 Provider 归因字段（缺失时使用稳定占位，不伪造真实 Provider）。 */
function readCachedMeta(record: Record<string, unknown>): CachedProviderMeta {
  return {
    provider: typeof record['provider'] === 'string' ? record['provider'] : NO_PROVIDER.provider,
    model: typeof record['model'] === 'string' ? record['model'] : NO_PROVIDER.model,
    callVersion:
      typeof record['callVersion'] === 'string' ? record['callVersion'] : NO_PROVIDER.callVersion,
  };
}

/**
 * 读取识别缓存：兼容早期只存草稿正文的缓存行。
 *
 * @param value `ai_cache.response` 反序列化值。
 * @returns 草稿与归因；非法时返回 null（按未命中处理）。
 */
export function readCachedRecognize(value: unknown): CachedRecognize | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  const record = value as Record<string, unknown>;
  const candidate = 'draft' in record ? record['draft'] : record;
  const parsed = RecognizedDraft.safeParse(candidate);
  if (!parsed.success) {
    return null;
  }
  return { draft: parsed.data, ...readCachedMeta(record) };
}

/** 读取找物解析缓存。 */
export function readCachedParse(value: unknown): CachedParse | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  const record = value as Record<string, unknown>;
  const intent = record['intent'];
  const keywords = record['keywords'];
  const confidence = record['confidence'];
  if (typeof intent !== 'string' || !Array.isArray(keywords) || typeof confidence !== 'number') {
    return null;
  }
  return {
    intent,
    keywords: keywords.filter((keyword): keyword is string => typeof keyword === 'string'),
    filters:
      typeof record['filters'] === 'object' && record['filters'] !== null
        ? (record['filters'] as Record<string, unknown>)
        : {},
    confidence,
    ...readCachedMeta(record),
  };
}
