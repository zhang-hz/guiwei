/**
 * Clay authoring AI 网关装配：把部署 `AiConfig` 映射为 Harness Provider 网关（主/备路由 + 重试 + 计量）。
 *
 * 职责：为 Worker 宿主提供 Clay 生成/审查共用的唯一 AI 出口；密钥只从配置对象读取、不落日志、不进任务载荷；
 * AI 关闭或配置不完整时返回 `null`，由组合根显式不装配/降级为不可用证据（不静默伪成功）。
 *
 * 边界：本文件只做配置到网关的适配；Provider 路由/能力约束由 Harness 负责。
 * 权威文档：`docs/architecture/implementation/model-and-ai.md` §9；`docs/architecture/backend/ai-usage.md` §8；
 * 配置键见 `backend.md` §9。
 */
import {
  createAiGatewayFromEnv,
  createFetchTransport,
  createSystemClock,
  type LlmGateway,
  type UsageSink,
} from '@guiwei/harness';

import type { AiConfig } from '../../config.js';

/** 网关运行环境（与 Harness 一致）。 */
export type ClayGatewayEnvironment = 'development' | 'test' | 'production';

/** 把 `AiConfig` 映射为 Harness 网关读取的环境变量形状（只读、不落盘、不打印值）。 */
function toGatewayEnv(config: AiConfig): Readonly<Record<string, string | undefined>> {
  return {
    AI_ENABLED: config.enabled ? '1' : '0',
    AI_PROVIDER_PRIMARY: config.providerPrimary,
    AI_PROVIDER_FALLBACK: config.providerFallback,
    AI_BASE_URL: config.baseUrl,
    AI_FALLBACK_BASE_URL: config.fallbackBaseUrl,
    AI_PRIMARY_API_KEY: config.primaryApiKey,
    AI_FALLBACK_API_KEY: config.fallbackApiKey,
    AI_MODEL_CHAT: config.models.chat,
    AI_MODEL_AUTHOR: config.models.author,
    AI_MODEL_VISION: config.models.vision,
  };
}

/** 网关装配选项。 */
export interface CreateClayGatewayOptions {
  /** 用量计量端口（Harness UsageSink；Worker 组合根注入落 `ai_usage`）。 */
  readonly usageSink?: UsageSink;
}

/**
 * 由部署配置装配 Clay AI 网关。
 *
 * @param config AI 配置分组（已通过启动校验）。
 * @param environment 运行环境；生产禁止 Mock。
 * @param options 用量计量等可选端口。
 * @returns 网关；AI 关闭或配置不完整时返回 `null`。
 */
export function createClayAuthorGateway(
  config: AiConfig,
  environment: ClayGatewayEnvironment,
  options: CreateClayGatewayOptions = {},
): LlmGateway | null {
  if (!config.enabled) {
    return null;
  }
  try {
    return createAiGatewayFromEnv({
      env: toGatewayEnv(config),
      primaryTransport: createFetchTransport(globalThis.fetch),
      clock: createSystemClock(),
      environment,
      chatPricing: config.prices,
      visionPricing: config.prices,
      ...(options.usageSink === undefined ? {} : { usageSink: options.usageSink }),
    });
  } catch {
    // 配置不完整/非法：返回 null，由组合根决定不注册生产 handler（不打印配置值）。
    return null;
  }
}
