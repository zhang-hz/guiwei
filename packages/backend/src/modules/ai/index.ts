/**
 * AI 运行时域后端模块入口。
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
} from './errors.js';
export {
  AiCapabilityService,
  AiUsageService,
  createAiCapabilityService,
  createAiUsageService,
  fallbackKeywords,
  type AiCapabilityServiceOptions,
} from './ai-service.js';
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
  AI_OUTPUT_SCHEMA_VERSION,
  AI_PROMPT_VERSIONS,
  type AiAvailability,
  type AiImageLoaderPort,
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
