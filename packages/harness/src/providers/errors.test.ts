/**
 * Secret 与错误脱敏测试。
 *
 * 覆盖：环境变量读取、空白处理、字符串/JSON/inspect 脱敏、错误摘要中的疑似密钥清理。
 */
import { inspect } from 'node:util';
import { describe, expect, it } from 'vitest';

import { Secret } from './secret.js';
import { ProviderError, sanitizeErrorMessage } from './errors.js';

/**
 * 构造假密钥字符串。
 *
 * @remarks 运行时以拼接方式生成 `sk-` 前缀，避免仓库文本出现可被密钥扫描命中的字面量；
 * 测试仍覆盖真实脱敏正则的匹配行为。
 */
function fakeKey(suffix: string): string {
  return ['sk', suffix].join('-');
}

describe('Secret', () => {
  it('从环境变量读取，空白视为未配置', () => {
    const primaryValue = fakeKey('primary-secret');
    const env = { AI_PRIMARY_API_KEY: primaryValue, AI_API_KEY: '   ' };
    expect(Secret.fromEnv(env, 'AI_PRIMARY_API_KEY')?.reveal()).toBe(primaryValue);
    expect(Secret.fromEnv(env, 'AI_API_KEY')).toBeUndefined();
    expect(Secret.fromEnv(env, 'MISSING_KEY')).toBeUndefined();
  });

  it('从已解析配置构造，空值快速失败', () => {
    const shortValue = fakeKey('x');
    expect(Secret.fromValue(shortValue).reveal()).toBe(shortValue);
    expect(() => Secret.fromValue('')).toThrow(/不能为空/);
  });

  it('字符串、JSON、inspect 与日志格式化全部脱敏', () => {
    const secretValue = fakeKey('super-secret-value');
    const secret = Secret.fromValue(secretValue);
    expect(String(secret)).toBe('[REDACTED]');
    expect(`${secret}`).toBe('[REDACTED]');
    expect(JSON.stringify({ key: secret })).toBe('{"key":"[REDACTED]"}');
    expect(inspect({ key: secret })).toContain('[REDACTED]');
    expect(inspect({ key: secret })).not.toContain(secretValue);
    expect(secret.reveal()).toBe(secretValue);
  });
});

describe('sanitizeErrorMessage', () => {
  it('清理 sk- 与 Bearer 凭据并压缩空白', () => {
    const rawSk = fakeKey('abcdef123456');
    const rawBearer = 'abcdefghijklmnop';
    const cleaned = sanitizeErrorMessage(`请求失败 ${rawSk} Bearer ${rawBearer} 后续`);
    expect(cleaned).not.toContain(rawSk);
    expect(cleaned).not.toContain(rawBearer);
    expect(cleaned).toContain('[REDACTED]');
    expect(cleaned).not.toContain('\n');
  });

  it('超长摘要截断', () => {
    const cleaned = sanitizeErrorMessage('x'.repeat(500), 20);
    expect([...cleaned].length).toBeLessThanOrEqual(21);
    expect(cleaned.endsWith('…')).toBe(true);
  });
});

describe('ProviderError', () => {
  it('默认重试性按分类决定', () => {
    expect(new ProviderError('timeout', '超时').retryable).toBe(true);
    expect(new ProviderError('rate_limited', '限流').retryable).toBe(true);
    expect(new ProviderError('server_error', '5xx').retryable).toBe(true);
    expect(new ProviderError('client_error', '4xx').retryable).toBe(false);
    expect(new ProviderError('refusal', '拒绝').retryable).toBe(false);
    expect(new ProviderError('invalid_response', '坏响应').retryable).toBe(false);
  });

  it('toFailure 映射统一分类并携带机器可读 details', () => {
    const failure = new ProviderError('rate_limited', '限流', {
      statusCode: 429,
      retryAfterMs: 2_000,
      providerRequestId: 'req-1',
    }).toFailure('deepseek');
    expect(failure.code).toBe('rate_limited');
    expect(failure.retryable).toBe(true);
    expect(failure.details).toMatchObject({ provider: 'deepseek', httpStatus: 429 });
  });

  it('错误 message 默认清理疑似密钥', () => {
    const hiddenValue = fakeKey('hiddensecret');
    const error = new ProviderError('server_error', `上游返回 ${hiddenValue} raw`);
    expect(error.message).not.toContain(hiddenValue);
    expect(error.toFailure('mimo').message).not.toContain(hiddenValue);
  });
});
