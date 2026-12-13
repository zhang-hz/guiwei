/**
 * AI 部署配置解析测试。
 *
 * 覆盖：显式布尔解析、回退基地址回落 AI_BASE_URL、模型单价 micros 键、错误只报键名不回显值。
 * 权威：backend.md §9、data-and-api §5.2、model-and-ai §9.1。
 */
import { describe, expect, it } from 'vitest';

import {
  AI_ENV_KEYS,
  AI_MODEL_PRICE_DEFAULTS,
  AiEnvSchema,
  parseAiEnv,
} from './env.js';

describe('AI 环境键与默认值', () => {
  it('键名与 backend.md §9 注册表一致（新增外键抽查）', () => {
    expect(AI_ENV_KEYS.fallbackBaseUrl).toBe('AI_FALLBACK_BASE_URL');
    expect(AI_ENV_KEYS.primaryApiKey).toBe('AI_PRIMARY_API_KEY');
    expect(AI_ENV_KEYS.fallbackApiKey).toBe('AI_FALLBACK_API_KEY');
    expect(AI_ENV_KEYS.modelEmbed).toBe('AI_MODEL_EMBED');
    expect(AI_ENV_KEYS.modelAuthor).toBe('AI_MODEL_AUTHOR');
    expect(AI_ENV_KEYS.authorPlanReasoningEffort).toBe('AI_AUTHOR_PLAN_REASONING_EFFORT');
    expect(AI_ENV_KEYS.authorToolReasoningEffort).toBe('AI_AUTHOR_TOOL_REASONING_EFFORT');
    expect(AI_ENV_KEYS.authorReasoningEffort).toBe('AI_AUTHOR_REASONING_EFFORT');
    expect(AI_ENV_KEYS.authorMaxOutputTokens).toBe('AI_AUTHOR_MAX_OUTPUT_TOKENS');
    expect(AI_ENV_KEYS.evaluationMaxOutputTokens).toBe('AI_EVALUATION_MAX_OUTPUT_TOKENS');
    expect(AI_ENV_KEYS.priceInput).toBe('AI_MODEL_PRICE_INPUT_MICROS_PER_MILLION_TOKENS');
    expect(AI_ENV_KEYS.priceOutput).toBe('AI_MODEL_PRICE_OUTPUT_MICROS_PER_MILLION_TOKENS');
    expect(AI_ENV_KEYS.priceImage).toBe('AI_MODEL_PRICE_IMAGE_MICROS');
    expect(AI_MODEL_PRICE_DEFAULTS).toEqual({
      inputMicrosPerMillionTokens: 0,
      outputMicrosPerMillionTokens: 0,
      imageMicrosPerImage: 0,
    });
  });

  it('空环境：默认开启、deepseek 主 Provider、单价 0', () => {
    expect(parseAiEnv({})).toEqual({
      enabled: true,
      primaryProvider: 'deepseek',
      fallbackProvider: null,
      baseUrl: null,
      fallbackBaseUrl: null,
      effectiveFallbackBaseUrl: null,
      primaryApiKey: null,
      fallbackApiKey: null,
      modelChat: null,
      modelAuthor: null,
      modelVision: null,
      modelEmbed: null,
      authorPlanReasoningEffort: null,
      authorToolReasoningEffort: null,
      authorMaxOutputTokens: null,
      evaluationMaxOutputTokens: null,
      prices: { ...AI_MODEL_PRICE_DEFAULTS },
    });
  });

  it('读取嵌入模型名 AI_MODEL_EMBED', () => {
    expect(parseAiEnv({ AI_MODEL_EMBED: 'text-embedding-3-small' }).modelEmbed).toBe(
      'text-embedding-3-small',
    );
  });

  it('作者思考强度默认未配置（Profile 取 plan/tool 均 max），可分别覆盖', () => {
    expect(parseAiEnv({})).toMatchObject({
      authorPlanReasoningEffort: null,
      authorToolReasoningEffort: null,
    });
    expect(parseAiEnv({ AI_AUTHOR_PLAN_REASONING_EFFORT: 'high' }).authorPlanReasoningEffort).toBe(
      'high',
    );
    expect(parseAiEnv({ AI_AUTHOR_TOOL_REASONING_EFFORT: 'low' }).authorToolReasoningEffort).toBe(
      'low',
    );
    expect(() => parseAiEnv({ AI_AUTHOR_PLAN_REASONING_EFFORT: 'ultra' })).toThrow(
      /AI_AUTHOR_PLAN_REASONING_EFFORT/,
    );
    expect(() => parseAiEnv({ AI_AUTHOR_TOOL_REASONING_EFFORT: 'ultra' })).toThrow(
      /AI_AUTHOR_TOOL_REASONING_EFFORT/,
    );
  });

  it('兼容键 AI_AUTHOR_REASONING_EFFORT 在阶段键未配置时回退，阶段键优先', () => {
    const legacy = parseAiEnv({ AI_AUTHOR_REASONING_EFFORT: 'max' });
    expect(legacy.authorPlanReasoningEffort).toBe('max');
    expect(legacy.authorToolReasoningEffort).toBe('max');
    const overridden = parseAiEnv({
      AI_AUTHOR_REASONING_EFFORT: 'max',
      AI_AUTHOR_PLAN_REASONING_EFFORT: 'low',
      AI_AUTHOR_TOOL_REASONING_EFFORT: 'high',
    });
    expect(overridden.authorPlanReasoningEffort).toBe('low');
    expect(overridden.authorToolReasoningEffort).toBe('high');
  });

  it('作者模型可选，未配置时复用文本模型；输出上限默认由 Profile 决定', () => {
    expect(parseAiEnv({}).modelAuthor).toBeNull();
    expect(parseAiEnv({ AI_MODEL_AUTHOR: 'author-model' }).modelAuthor).toBe('author-model');
    expect(parseAiEnv({}).authorMaxOutputTokens).toBeNull();
    expect(parseAiEnv({ AI_AUTHOR_MAX_OUTPUT_TOKENS: '32768' }).authorMaxOutputTokens).toBe(32_768);
    expect(parseAiEnv({ AI_AUTHOR_MAX_OUTPUT_TOKENS: '384000' }).authorMaxOutputTokens).toBe(384_000);
    expect(() => parseAiEnv({ AI_AUTHOR_MAX_OUTPUT_TOKENS: '0' })).toThrow(
      /AI_AUTHOR_MAX_OUTPUT_TOKENS/,
    );
    expect(() => parseAiEnv({ AI_AUTHOR_MAX_OUTPUT_TOKENS: '384001' })).toThrow(
      /AI_AUTHOR_MAX_OUTPUT_TOKENS/,
    );
    expect(() => parseAiEnv({ AI_AUTHOR_MAX_OUTPUT_TOKENS: '8192.5' })).toThrow(
      /AI_AUTHOR_MAX_OUTPUT_TOKENS/,
    );
  });

  it('评价输出上限默认由 Profile 决定，可覆盖且限制在 1–384000', () => {
    expect(parseAiEnv({}).evaluationMaxOutputTokens).toBeNull();
    expect(parseAiEnv({ AI_EVALUATION_MAX_OUTPUT_TOKENS: '8192' }).evaluationMaxOutputTokens).toBe(
      8_192,
    );
    expect(
      parseAiEnv({ AI_EVALUATION_MAX_OUTPUT_TOKENS: '384000' }).evaluationMaxOutputTokens,
    ).toBe(384_000);
    for (const invalid of ['0', '384001', '8192.5']) {
      expect(() => parseAiEnv({ AI_EVALUATION_MAX_OUTPUT_TOKENS: invalid })).toThrow(
        /AI_EVALUATION_MAX_OUTPUT_TOKENS/,
      );
    }
  });
});

describe('回退基地址与密钥优先级', () => {
  it('AI_FALLBACK_BASE_URL 缺省回落 AI_BASE_URL', () => {
    const config = parseAiEnv({
      AI_BASE_URL: 'https://primary.ab.invalid/v1',
      AI_PROVIDER_FALLBACK: 'mimo',
    });
    expect(config.baseUrl).toBe('https://primary.ab.invalid/v1');
    expect(config.fallbackBaseUrl).toBeNull();
    expect(config.effectiveFallbackBaseUrl).toBe('https://primary.ab.invalid/v1');
  });

  it('显式回退基地址优先且可独立配置', () => {
    const config = parseAiEnv({
      AI_BASE_URL: 'https://primary.ab.invalid/v1',
      AI_FALLBACK_BASE_URL: 'https://mimo.ab.invalid/v1',
    });
    expect(config.effectiveFallbackBaseUrl).toBe('https://mimo.ab.invalid/v1');
  });

  it('AI_PRIMARY_API_KEY 优先于兼容别名 AI_API_KEY', () => {
    expect(parseAiEnv({ AI_API_KEY: 'alias-key' }).primaryApiKey).toBe('alias-key');
    expect(
      parseAiEnv({ AI_API_KEY: 'alias-key', AI_PRIMARY_API_KEY: 'primary-key' }).primaryApiKey,
    ).toBe('primary-key');
    expect(parseAiEnv({ AI_FALLBACK_API_KEY: 'fallback-key' }).fallbackApiKey).toBe('fallback-key');
  });
});

describe('布尔与单价解析、错误不泄露值', () => {
  it('AI_ENABLED 显式解析 0/1/true/false/on/off/yes/no', () => {
    expect(parseAiEnv({ AI_ENABLED: '0' }).enabled).toBe(false);
    expect(parseAiEnv({ AI_ENABLED: 'false' }).enabled).toBe(false);
    expect(parseAiEnv({ AI_ENABLED: 'off' }).enabled).toBe(false);
    expect(parseAiEnv({ AI_ENABLED: '1' }).enabled).toBe(true);
    expect(parseAiEnv({ AI_ENABLED: 'yes' }).enabled).toBe(true);
    expect(() => parseAiEnv({ AI_ENABLED: 'maybe' })).toThrow(/AI_ENABLED/);
  });

  it('模型单价 micros 键解析', () => {
    const config = parseAiEnv({
      AI_MODEL_PRICE_INPUT_MICROS_PER_MILLION_TOKENS: '140000',
      AI_MODEL_PRICE_OUTPUT_MICROS_PER_MILLION_TOKENS: '420000',
      AI_MODEL_PRICE_IMAGE_MICROS: '250000',
    });
    expect(config.prices).toEqual({
      inputMicrosPerMillionTokens: 140000,
      outputMicrosPerMillionTokens: 420000,
      imageMicrosPerImage: 250000,
    });
  });

  it('非法值报错只含键名，不回显值', () => {
    const secret = 'sk-should-not-leak';
    try {
      parseAiEnv({ AI_BASE_URL: 'not-a-url', AI_PRIMARY_API_KEY: secret });
      expect.unreachable('应当抛出错误');
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      expect(message).toContain('AI_BASE_URL');
      expect(message).not.toContain(secret);
    }
  });

  it('AiEnvSchema 拒绝负单价与空密钥', () => {
    expect(AiEnvSchema.safeParse({ AI_MODEL_PRICE_IMAGE_MICROS: '-1' }).success).toBe(false);
    expect(AiEnvSchema.safeParse({ AI_PRIMARY_API_KEY: '' }).success).toBe(false);
  });
});
