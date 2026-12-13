import { describe, expect, it } from 'vitest';

import { loadConfig } from './config.js';

/**
 * 配置加载单元测试（环境变量解析与测试覆盖口径）。
 *
 * 覆盖：默认媒体配额 20GiB、`MEDIA_QUOTA_BYTES` 可覆盖（供集成测试安全触发 429 QUOTA_EXCEEDED）、
 * 非法值拒绝；不读取真实部署环境。
 */

/** 最小 API 环境（敏感键使用占位值，不访问真实服务）。 */
function baseEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  return {
    NODE_ENV: 'test',
    DATABASE_URL: 'postgresql://placeholder@127.0.0.1:5432/guiwei_test',
    PUBLIC_ORIGIN: 'https://guiwei.test',
    AI_ENABLED: 'false',
    MEDIA_ROOT: 'C:/tmp/guiwei-media',
    ...extra,
  } as NodeJS.ProcessEnv;
}

describe('配置：媒体配额', () => {
  it('默认媒体配额为 20 GiB（21474836480 字节）', () => {
    const config = loadConfig(baseEnv(), 'api');
    expect(config.media.quotaBytes).toBe(21_474_836_480);
  });

  it('MEDIA_QUOTA_BYTES 可覆盖，供测试安全触发 429 QUOTA_EXCEEDED', () => {
    const config = loadConfig(baseEnv({ MEDIA_QUOTA_BYTES: '1048576' }), 'api');
    expect(config.media.quotaBytes).toBe(1_048_576);
  });

  it('非法 MEDIA_QUOTA_BYTES（非正整数）启动即失败', () => {
    expect(() => loadConfig(baseEnv({ MEDIA_QUOTA_BYTES: '0' }), 'api')).toThrow();
    expect(() => loadConfig(baseEnv({ MEDIA_QUOTA_BYTES: 'not-a-number' }), 'api')).toThrow();
  });
});

describe('配置：认证限流与会话 Cookie', () => {
  it('默认安全档：账号失败 10 次/双来源、账号+IP 10 次、IP 30 次、退避 30–900s', () => {
    const config = loadConfig(baseEnv(), 'api');
    expect(config.session.cookieSecure).toBe(true);
    expect(config.authSecurity).toEqual({
      throttleWindowSeconds: 900,
      accountFailureLimit: 10,
      accountDistinctIpMin: 2,
      pairFailureLimit: 10,
      ipFailureLimit: 30,
      lockBaseSeconds: 30,
      lockMaxSeconds: 900,
    });
  });

  it('阈值可覆盖；最大退避小于基础值启动即失败', () => {
    const config = loadConfig(
      baseEnv({
        AUTH_THROTTLE_WINDOW_SECONDS: '120',
        AUTH_ACCOUNT_FAILURE_LIMIT: '6',
        AUTH_PAIR_FAILURE_LIMIT: '4',
        AUTH_IP_FAILURE_LIMIT: '12',
        AUTH_LOCK_BASE_SECONDS: '10',
        AUTH_LOCK_MAX_SECONDS: '120',
      }),
      'api',
    );
    expect(config.authSecurity.accountFailureLimit).toBe(6);
    expect(config.authSecurity.throttleWindowSeconds).toBe(120);
    expect(() =>
      loadConfig(baseEnv({ AUTH_LOCK_BASE_SECONDS: '120', AUTH_LOCK_MAX_SECONDS: '60' }), 'api'),
    ).toThrow(/AUTH_LOCK_MAX_SECONDS/);
  });
});

describe('配置：保留策略', () => {
  it('默认任务 30 天 / Run 90 天 / 幂等键 7 天', () => {
    const config = loadConfig(baseEnv(), 'api');
    expect(config.retention).toEqual({
      jobsDays: 30,
      runsDays: 90,
      idempotencyDays: 7,
      familyDeletionEnabled: false,
    });
  });

  it('RETENTION_* 环境变量可覆盖', () => {
    const config = loadConfig(
      baseEnv({ RETENTION_JOBS_DAYS: '7', RETENTION_RUNS_DAYS: '30', RETENTION_IDEMPOTENCY_DAYS: '3' }),
      'api',
    );
    expect(config.retention).toMatchObject({ jobsDays: 7, runsDays: 30, idempotencyDays: 3 });
  });

  it('家庭注销执行需要开关与备份门同时为真（默认关闭）', () => {
    const off = loadConfig(baseEnv(), 'api');
    expect(off.retention.familyDeletionEnabled).toBe(false);
    const switchOnly = loadConfig(baseEnv({ FAMILY_DELETION_ENABLED: 'true' }), 'api');
    expect(switchOnly.retention.familyDeletionEnabled).toBe(false);
    const backupOnly = loadConfig(baseEnv({ FAMILY_DELETION_BACKUP_CONFIRMED: 'true' }), 'api');
    expect(backupOnly.retention.familyDeletionEnabled).toBe(false);
    const both = loadConfig(
      baseEnv({ FAMILY_DELETION_ENABLED: 'true', FAMILY_DELETION_BACKUP_CONFIRMED: 'true' }),
      'api',
    );
    expect(both.retention.familyDeletionEnabled).toBe(true);
  });

  it('非法/越界保留期启动即失败', () => {
    expect(() => loadConfig(baseEnv({ RETENTION_JOBS_DAYS: '0' }), 'api')).toThrow();
    expect(() => loadConfig(baseEnv({ RETENTION_RUNS_DAYS: 'not-a-number' }), 'api')).toThrow();
  });
});

describe('配置：任务兜底超时', () => {
  it('默认 32.5min，长于 Clay 作者 Run 墙钟 1800s', () => {
    const config = loadConfig(baseEnv(), 'api');
    expect(config.jobs.timeoutMs).toBe(1_950_000);
    expect(config.jobs.timeoutMs).toBeGreaterThan(1_800_000);
  });

  it('JOB_TIMEOUT_MS 可显式覆盖（含部署 env）', () => {
    const config = loadConfig(baseEnv({ JOB_TIMEOUT_MS: '1800000' }), 'api');
    expect(config.jobs.timeoutMs).toBe(1_800_000);
  });

  it('非法 JOB_TIMEOUT_MS 启动即失败', () => {
    expect(() => loadConfig(baseEnv({ JOB_TIMEOUT_MS: '0' }), 'api')).toThrow();
    expect(() => loadConfig(baseEnv({ JOB_TIMEOUT_MS: 'not-a-number' }), 'api')).toThrow();
  });
});

describe('配置：公开 CDN 基址', () => {
  it('默认未配置；空值视为未配置；origin 尾斜杠归一化', () => {
    expect(loadConfig(baseEnv(), 'api').cdnBaseUrl).toBeUndefined();
    expect(loadConfig(baseEnv({ CDN_BASE_URL: '' }), 'api').cdnBaseUrl).toBeUndefined();
    expect(
      loadConfig(baseEnv({ CDN_BASE_URL: 'https://cdn.example.test/' }), 'api').cdnBaseUrl,
    ).toBe('https://cdn.example.test');
  });

  it('拒绝非 http(s)、带 path/query/fragment/凭据的基址', () => {
    for (const invalid of [
      'ftp://cdn.example.test',
      'cdn.example.test',
      'https://cdn.example.test/prefix',
      'https://cdn.example.test?version=1',
      'https://cdn.example.test#fragment',
      'https://user:pass@cdn.example.test',
    ]) {
      expect(() => loadConfig(baseEnv({ CDN_BASE_URL: invalid }), 'api')).toThrow(/CDN_BASE_URL/);
    }
  });
});
