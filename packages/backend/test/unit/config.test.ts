import { describe, expect, it } from 'vitest';

import { ConfigError, LOG_REDACT_PATHS, loadConfig } from '../../src/config';

/**
 * 部署配置注册表单元测试。
 *
 * 覆盖：默认值、必填项、类型转换失败、进程角色差异（api/worker vs cli）、按 Provider 独立 AI 密钥
 * 与兼容别名、条件迁移前置校验、Origin 归一化、脱敏清单，以及「错误信息不回显配置值」的安全断言。
 */

/** 构造一组可通过 api 校验的最小环境变量。 */
function apiEnv(overrides: Readonly<Record<string, string | undefined>> = {}): NodeJS.ProcessEnv {
  return {
    NODE_ENV: 'test',
    DATABASE_URL: 'postgresql://guiwei:placeholder@127.0.0.1:5432/guiwei_dev',
    PUBLIC_ORIGIN: 'https://ab.invalid',
    AI_ENABLED: 'false',
    ...overrides,
  } as NodeJS.ProcessEnv;
}

describe('loadConfig', () => {
  it('使用注册表默认值', () => {
    const config = loadConfig(apiEnv());

    expect(config.database.poolSize).toBe(10);
    expect(config.database.statementTimeoutMs).toBe(15_000);
    expect(config.database.lockTimeoutMs).toBe(2_000);
    expect(config.database.idleInTransactionTimeoutMs).toBe(30_000);
    expect(config.database.transactionTimeoutMs).toBe(20_000);
    expect(config.session.ttlDays).toBe(30);
    expect(config.session.absoluteDays).toBe(90);
    expect(config.session.cookieSecure).toBe(true);
    expect(config.authSecurity.throttleWindowSeconds).toBe(900);
    expect(config.authSecurity.accountFailureLimit).toBe(10);
    expect(config.authSecurity.accountDistinctIpMin).toBe(2);
    expect(config.authSecurity.pairFailureLimit).toBe(10);
    expect(config.authSecurity.ipFailureLimit).toBe(30);
    expect(config.authSecurity.lockBaseSeconds).toBe(30);
    expect(config.authSecurity.lockMaxSeconds).toBe(900);
    expect(config.observability.logLevel).toBe('info');
    expect(config.catalog.enabled).toBe(true);
    expect(config.catalog.baseUrl).toBe('https://route.showapi.com/66-22');
    expect(config.catalog.apiKey).toBeUndefined();
    expect(config.jobs.pollIntervalMs).toBe(500);
    expect(config.models.workerConcurrency).toBe(1);
    expect(config.search.embeddingEnabled).toBe(false);
    expect(config.ai.enabled).toBe(false);
  });

  it('缺少必填 DATABASE_URL 时失败并报告键路径', () => {
    const env = apiEnv({ DATABASE_URL: undefined });

    expect(() => loadConfig(env)).toThrow(ConfigError);
    try {
      loadConfig(env);
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigError);
      expect((error as ConfigError).issues.join('\n')).toContain('DATABASE_URL');
    }
  });

  it('整数/布尔/URL 非法时失败', () => {
    expect(() => loadConfig(apiEnv({ PG_POOL_SIZE: 'abc' }))).toThrow(/PG_POOL_SIZE/);
    expect(() => loadConfig(apiEnv({ PG_POOL_SIZE: '999' }))).toThrow(/PG_POOL_SIZE/);
    expect(() => loadConfig(apiEnv({ AI_ENABLED: 'maybe' }))).toThrow(/AI_ENABLED/);
    expect(() => loadConfig(apiEnv({ PUBLIC_ORIGIN: 'ftp://ab.invalid' }))).toThrow(/PUBLIC_ORIGIN/);
  });

  it('api 进程要求 PUBLIC_ORIGIN，cli 进程不要求', () => {
    expect(() => loadConfig(apiEnv({ PUBLIC_ORIGIN: undefined }), 'api')).toThrow(/PUBLIC_ORIGIN/);
    expect(() => loadConfig(apiEnv({ PUBLIC_ORIGIN: undefined }), 'cli')).not.toThrow();
  });

  it('api 进程在 AI 开启时必须提供主 Provider 密钥，cli 不要求', () => {
    const envWithoutKey = apiEnv({ AI_ENABLED: 'true' });
    expect(() => loadConfig(envWithoutKey, 'api')).toThrow(/AI_PRIMARY_API_KEY/);
    expect(() => loadConfig(envWithoutKey, 'cli')).not.toThrow();
  });

  it('按 Provider 独立密钥优先于兼容别名 AI_API_KEY', () => {
    const config = loadConfig(
      apiEnv({
        AI_ENABLED: 'true',
        AI_API_KEY: 'legacy-key',
        AI_PRIMARY_API_KEY: 'primary-key',
        AI_FALLBACK_API_KEY: 'fallback-key',
      }),
    );

    expect(config.ai.primaryApiKey).toBe('primary-key');
    expect(config.ai.fallbackApiKey).toBe('fallback-key');
  });

  it('只有兼容别名 AI_API_KEY 时作为主 Provider 密钥', () => {
    const config = loadConfig(apiEnv({ AI_ENABLED: 'true', AI_API_KEY: 'legacy-key' }));

    expect(config.ai.primaryApiKey).toBe('legacy-key');
    expect(config.ai.fallbackApiKey).toBeUndefined();
  });

  it('开启语义检索时必须显式指定向量模型', () => {
    expect(() => loadConfig(apiEnv({ EMBEDDING_ENABLED: 'true' }))).toThrow(/EMBEDDING_MODEL/);
    const config = loadConfig(apiEnv({ EMBEDDING_ENABLED: 'true', EMBEDDING_MODEL: 'bge-m3' }));
    expect(config.search.embeddingEnabled).toBe(true);
    expect(config.search.embeddingModel).toBe('bge-m3');
  });

  it('布尔值接受 1/0、on/off、yes/no', () => {
    expect(loadConfig(apiEnv({ AI_ENABLED: 'on', AI_PRIMARY_API_KEY: 'test-key' })).ai.enabled).toBe(true);
    expect(loadConfig(apiEnv({ AI_ENABLED: 'no' })).ai.enabled).toBe(false);
    expect(loadConfig(apiEnv({ OTEL_ENABLED: '1' })).observability.otelEnabled).toBe(true);
  });

  it('认证限流阈值与 Cookie 安全模式可由部署覆盖；最大退避不得小于基础值', () => {
    const config = loadConfig(
      apiEnv({
        SESSION_COOKIE_SECURE: '0',
        AUTH_THROTTLE_WINDOW_SECONDS: '120',
        AUTH_ACCOUNT_FAILURE_LIMIT: '6',
        AUTH_ACCOUNT_DISTINCT_IP_MIN: '3',
        AUTH_PAIR_FAILURE_LIMIT: '4',
        AUTH_IP_FAILURE_LIMIT: '12',
        AUTH_LOCK_BASE_SECONDS: '10',
        AUTH_LOCK_MAX_SECONDS: '120',
      }),
    );
    expect(config.session.cookieSecure).toBe(false);
    expect(config.authSecurity).toEqual({
      throttleWindowSeconds: 120,
      accountFailureLimit: 6,
      accountDistinctIpMin: 3,
      pairFailureLimit: 4,
      ipFailureLimit: 12,
      lockBaseSeconds: 10,
      lockMaxSeconds: 120,
    });
    expect(() =>
      loadConfig(apiEnv({ AUTH_LOCK_BASE_SECONDS: '120', AUTH_LOCK_MAX_SECONDS: '60' })),
    ).toThrow(/AUTH_LOCK_MAX_SECONDS/);
  });

  it('PUBLIC_ORIGIN 必须是无 path/query/fragment/尾斜杠的 origin（非法值启动即拒绝）', () => {
    const config = loadConfig(apiEnv({ PUBLIC_ORIGIN: 'https://ab.invalid' }));
    expect(config.publicOrigin).toBe('https://ab.invalid');
    for (const invalid of [
      'https://ab.invalid/',
      'https://ab.invalid/app',
      'https://ab.invalid?x=1',
      'https://ab.invalid#frag',
      'ftp://ab.invalid',
      'http://ab.invalid',
      'https://user:pass@ab.invalid',
    ]) {
      expect(() => loadConfig(apiEnv({ PUBLIC_ORIGIN: invalid })), invalid).toThrow(/PUBLIC_ORIGIN/);
    }
    // 本机回环调试允许 http。
    expect(loadConfig(apiEnv({ PUBLIC_ORIGIN: 'http://127.0.0.1:5177' })).publicOrigin).toBe(
      'http://127.0.0.1:5177',
    );
  });

  it('脱敏清单包含密钥与连接串相关字段', () => {
    const config = loadConfig(apiEnv());
    const redactPaths = [...config.observability.redactPaths];

    for (const expected of ['DATABASE_URL', 'AI_API_KEY', 'AI_PRIMARY_API_KEY', 'tokenHash', 'authorization']) {
      expect(LOG_REDACT_PATHS).toContain(expected);
      expect(redactPaths).toContain(expected);
    }
  });

  it('CDN_BASE_URL 默认未配置；空字符串视为未配置，尾部斜杠归一化', () => {
    expect(loadConfig(apiEnv()).cdnBaseUrl).toBeUndefined();
    expect(loadConfig(apiEnv({ CDN_BASE_URL: '' })).cdnBaseUrl).toBeUndefined();
    expect(loadConfig(apiEnv({ CDN_BASE_URL: '   ' })).cdnBaseUrl).toBeUndefined();
    expect(
      loadConfig(apiEnv({ CDN_BASE_URL: 'https://cdn.abcde.example.invalid/' })).cdnBaseUrl,
    ).toBe('https://cdn.abcde.example.invalid');
  });

  it('CDN_BASE_URL 只接受无 path/query/fragment/凭据的 http(s) 绝对 origin', () => {
    for (const invalid of [
      'ftp://cdn.example.test',
      'cdn.example.test',
      'https://cdn.example.test/prefix',
      'https://cdn.example.test?version=1',
      'https://cdn.example.test#fragment',
      'https://user:pass@cdn.example.test',
    ]) {
      expect(() => loadConfig(apiEnv({ CDN_BASE_URL: invalid })), invalid).toThrow(/CDN_BASE_URL/);
    }
  });

  it('错误信息不回显配置值', () => {
    // 故意使用不匹配任何密钥前缀的占位值，避免测试文件本身触发仓库密钥扫描规则。
    const secretValue = 'placeholder-that-must-not-leak';
    let message = '';
    try {
      loadConfig(apiEnv({ AI_PRIMARY_API_KEY: secretValue, PG_POOL_SIZE: 'not-a-number' }));
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }

    expect(message).toContain('PG_POOL_SIZE');
    expect(message).not.toContain(secretValue);
  });
});

describe('AI 配置（shared parseAiEnv）', () => {
  it('回退基地址缺省回落主基地址', () => {
    const config = loadConfig(apiEnv({ AI_BASE_URL: 'https://api.example.com' }));

    expect(config.ai.baseUrl).toBe('https://api.example.com');
    expect(config.ai.fallbackBaseUrl).toBe('https://api.example.com');
  });

  it('显式回退基地址优先于主基地址', () => {
    const config = loadConfig(
      apiEnv({
        AI_BASE_URL: 'https://api.example.com',
        AI_FALLBACK_BASE_URL: 'https://mimo.example.com',
      }),
    );

    expect(config.ai.baseUrl).toBe('https://api.example.com');
    expect(config.ai.fallbackBaseUrl).toBe('https://mimo.example.com');
  });

  it('非法回退 URL 启动失败且不回显具体值', () => {
    const invalidValue = 'not-a-valid-url';
    let message = '';
    try {
      loadConfig(apiEnv({ AI_FALLBACK_BASE_URL: invalidValue }));
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }

    expect(message).toContain('AI_FALLBACK_BASE_URL');
    expect(message).not.toContain(invalidValue);
  });

  it('模型单价缺省 0，配置后按 micros 生效', () => {
    const defaults = loadConfig(apiEnv());
    expect(defaults.ai.prices).toEqual({
      inputMicrosPerMillionTokens: 0,
      outputMicrosPerMillionTokens: 0,
      imageMicrosPerImage: 0,
    });

    const priced = loadConfig(
      apiEnv({
        AI_MODEL_PRICE_INPUT_MICROS_PER_MILLION_TOKENS: '1000000',
        AI_MODEL_PRICE_OUTPUT_MICROS_PER_MILLION_TOKENS: '4000000',
        AI_MODEL_PRICE_IMAGE_MICROS: '2500',
      }),
    );
    expect(priced.ai.prices.inputMicrosPerMillionTokens).toBe(1_000_000);
    expect(priced.ai.prices.outputMicrosPerMillionTokens).toBe(4_000_000);
    expect(priced.ai.prices.imageMicrosPerImage).toBe(2_500);
  });

  it('Provider 默认值与模型名由 shared 解析；密钥别名优先级不变', () => {
    const config = loadConfig(apiEnv());
    expect(config.ai.providerPrimary).toBe('deepseek');
    expect(config.ai.providerFallback).toBe('mimo');
    expect(config.ai.models.embed).toBeUndefined();

    const withModel = loadConfig(apiEnv({ AI_MODEL_EMBED: 'embed-v3' }));
    expect(withModel.ai.models.embed).toBe('embed-v3');

    const legacyOnly = loadConfig(apiEnv({ AI_API_KEY: 'placeholder-alias-key' }));
    expect(legacyOnly.ai.primaryApiKey).toBe('placeholder-alias-key');
    const providerOnly = loadConfig(apiEnv({ AI_PRIMARY_API_KEY: 'placeholder-primary-key' }));
    expect(providerOnly.ai.primaryApiKey).toBe('placeholder-primary-key');
  });

  it('作者模型可选、输出上限可覆盖，非法上限启动失败', () => {
    const base = loadConfig(apiEnv());
    expect(base.ai.models.author).toBeUndefined();
    expect(base.ai.authorMaxOutputTokens).toBeUndefined();
    expect(loadConfig(apiEnv({ AI_MODEL_AUTHOR: 'deepseek-flash' })).ai.models.author).toBe(
      'deepseek-flash',
    );
    expect(
      loadConfig(apiEnv({ AI_AUTHOR_MAX_OUTPUT_TOKENS: '32768' })).ai.authorMaxOutputTokens,
    ).toBe(32_768);
    expect(() => loadConfig(apiEnv({ AI_AUTHOR_MAX_OUTPUT_TOKENS: '0' }))).toThrow(
      /AI_AUTHOR_MAX_OUTPUT_TOKENS/,
    );
  });

  it('评价输出上限可覆盖且非法值启动失败', () => {
    expect(loadConfig(apiEnv()).ai.evaluationMaxOutputTokens).toBeUndefined();
    expect(
      loadConfig(apiEnv({ AI_EVALUATION_MAX_OUTPUT_TOKENS: '8192' })).ai
        .evaluationMaxOutputTokens,
    ).toBe(8_192);
    expect(
      loadConfig(apiEnv({ AI_EVALUATION_MAX_OUTPUT_TOKENS: '32768' })).ai
        .evaluationMaxOutputTokens,
    ).toBe(32_768);
    expect(() => loadConfig(apiEnv({ AI_EVALUATION_MAX_OUTPUT_TOKENS: '0' }))).toThrow(
      /AI_EVALUATION_MAX_OUTPUT_TOKENS/,
    );
    expect(() => loadConfig(apiEnv({ AI_EVALUATION_MAX_OUTPUT_TOKENS: '32769' }))).toThrow(
      /AI_EVALUATION_MAX_OUTPUT_TOKENS/,
    );
  });

  it('作者思考强度默认未配置（Profile 取 plan/tool 均 max），可分别覆盖', () => {
    const base = loadConfig(apiEnv());
    expect(base.ai.authorPlanReasoningEffort).toBeUndefined();
    expect(base.ai.authorToolReasoningEffort).toBeUndefined();
    const overridden = loadConfig(
      apiEnv({
        AI_AUTHOR_PLAN_REASONING_EFFORT: 'low',
        AI_AUTHOR_TOOL_REASONING_EFFORT: 'high',
      }),
    );
    expect(overridden.ai.authorPlanReasoningEffort).toBe('low');
    expect(overridden.ai.authorToolReasoningEffort).toBe('high');
    expect(() => loadConfig(apiEnv({ AI_AUTHOR_PLAN_REASONING_EFFORT: 'ultra' }))).toThrow(
      /AI_AUTHOR_PLAN_REASONING_EFFORT/,
    );
    expect(() => loadConfig(apiEnv({ AI_AUTHOR_TOOL_REASONING_EFFORT: 'ultra' }))).toThrow(
      /AI_AUTHOR_TOOL_REASONING_EFFORT/,
    );
  });

  it('兼容键 AI_AUTHOR_REASONING_EFFORT 同时作用于两个阶段，专用键优先', () => {
    const legacy = loadConfig(apiEnv({ AI_AUTHOR_REASONING_EFFORT: 'max' }));
    expect(legacy.ai.authorPlanReasoningEffort).toBe('max');
    expect(legacy.ai.authorToolReasoningEffort).toBe('max');
    const overridden = loadConfig(
      apiEnv({
        AI_AUTHOR_REASONING_EFFORT: 'max',
        AI_AUTHOR_PLAN_REASONING_EFFORT: 'high',
      }),
    );
    expect(overridden.ai.authorPlanReasoningEffort).toBe('high');
    expect(overridden.ai.authorToolReasoningEffort).toBe('max');
  });

  it('AI 关闭时密钥可选；启用时 api/worker 必填、cli 豁免', () => {
    expect(() => loadConfig(apiEnv({ AI_ENABLED: 'false' }), 'api')).not.toThrow();
    expect(() => loadConfig(apiEnv({ AI_ENABLED: 'true' }), 'api')).toThrow(ConfigError);
    expect(() => loadConfig(apiEnv({ AI_ENABLED: 'true' }), 'cli')).not.toThrow();
    expect(() =>
      loadConfig(apiEnv({ AI_ENABLED: 'true', AI_PRIMARY_API_KEY: 'placeholder-key' }), 'api'),
    ).not.toThrow();
  });
});
