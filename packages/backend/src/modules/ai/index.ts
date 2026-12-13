/**
 * AI 运行时域后端模块入口。
 *
 * 职责：导出能力服务、模型建议编排、请求内模型索引、Provider 适配、用量服务与稳定错误；
 * 路由/Worker 只经本入口装配，不直接依赖内部仓储。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §7.10；`docs/architecture/backend/ai-usage.md`。
 */
export {
  AiDomainError,
  aiForbidden,
  aiImageUnreadable,
  aiQuotaExceeded,
  aiRateLimited,
  aiUnavailable,
  outputInvalidError,
  providerFailureError,
} from './errors.js';
export {
  AiCapabilityService,
  createAiCapabilityService,
  fallbackKeywords,
  type AiCapabilityServiceOptions,
} from './ai-service.js';
export { runModelSuggestion, type ModelSuggestionDeps } from './model-suggestion.js';
export { AiUsageService, createAiUsageService } from './usage-service.js';
export {
  AI_MODEL_CANDIDATE_DESCRIPTION_LIMIT,
  AI_MODEL_FIND_DEFAULT_LIMIT,
  AI_MODEL_INDEX_LIMIT,
  AI_MODEL_SNAPSHOT_READ_LIMIT,
  buildModelIndex,
  normalizeModelName,
  searchModelCandidates,
  type BuildModelIndexResult,
  type ModelIndexEntry,
  type ModelIndexSnapshot,
} from './model-index.js';
export {
  AI_MODEL_SUGGESTION_OUTPUT_TOKENS,
  ITEM_MODEL_FIND_TOOL_DECLARATION,
  MODEL_SUGGESTION_OUTPUT,
  buildModelSuggestionSystemPrompt,
  buildModelSuggestionUserPrompt,
  modelSuggestionResponseSchema,
  type ModelSuggestionOutput,
} from './prompt.js';
export {
  createDefaultAiProvider,
  createHarnessAiProvider,
  createMockAiProvider,
  type AiRuntimeEnvironment,
  type MockAiProviderOptions,
} from './provider.js';
export {
  countUsageByCapability,
  consumeQuota,
  currentPeriod,
  insertUsage,
  listQuotas,
  periodRange,
  putCachedResponse,
  takeCachedResponse,
} from './repository.js';
export { createAiUsageSink, type AiUsageSinkOptions } from './usage-sink.js';
export {
  AI_CACHE_TTL_MS,
  AI_DEFAULT_MONTHLY_QUOTA,
  AI_MODEL_SUGGESTION_MAX_TOOL_ROUNDS,
  AI_MODEL_SUGGESTION_MIN_CONFIDENCE,
  AI_OUTPUT_SCHEMA_VERSION,
  AI_PROMPT_VERSIONS,
  type AiAvailability,
  type AiImageLoaderPort,
  type AiModelSnapshotModel,
  type AiModelSnapshotPort,
  type AiModelSnapshotRead,
  type AiProviderCallOptions,
  type AiProviderFailure,
  type AiProviderPort,
  type AiProviderRequest,
  type AiProviderResult,
  type AiProviderSuccess,
  type AiSearchPort,
  type AiUsageRecord,
  type QuotaConsumeResult,
  type RuntimeAiCapability,
} from './types.js';
