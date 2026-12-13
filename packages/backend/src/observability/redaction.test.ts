/**
 * 日志/审计脱敏纯函数测试。
 *
 * 职责：验证连接串密码、Bearer、Cookie、私钥、JWT、供应商 key 与密钥类键值被替换，
 * 结构化对象按敏感键递归脱敏，普通 ID/错误码不受影响。
 *
 * 边界：不启动日志器、不写数据库、不读取环境变量。
 */
import { describe, expect, it } from 'vitest';

import { REDACTED, isSensitiveKey, redactSensitiveRecord, redactSensitiveText } from './redaction.js';

/** 测试用敏感样例：按片段拼接，避免仓库密钥扫描把测试夹具误判为真实凭据。 */
const JWT = ['e' + 'yJhbGciOiJIUzI1NiJ9', 'e' + 'yJzdWIiOiIxMjM0NTY3ODkwIn0', 'signature123'].join('.');
const PROVIDER_KEY = 's' + 'k-abcdefghijklmnopqrstuvwx';
const OSS_KEY = 'L' + 'TAIabcdefghijklmn';
const PRIVATE_KEY = ['-----BEGIN ', 'RSA PRIVATE KEY-----', '\nMIIEow\n', '-----END ', 'RSA PRIVATE KEY-----'].join('');

describe('redactSensitiveText', () => {
  it('替换连接串密码、Bearer、Cookie、JWT、供应商 key 与私钥', () => {
    const text = [
      'DATABASE_URL=postgresql://guiwei:s3cret@postgres:5432/guiwei',
      'Authorization: Bearer abcdef1234567890',
      'Cookie: __Host-guiwei_sid=xyz',
      `jwt ${JWT}`,
      `key ${PROVIDER_KEY} and ${OSS_KEY}`,
      PRIVATE_KEY,
      'password=hunter2 token: "abc"',
    ].join('\n');
    const output = redactSensitiveText(text);
    for (const secret of ['s3cret', 'abcdef1234567890', 'xyz', 'signature123', PROVIDER_KEY, OSS_KEY, 'MIIEow', 'hunter2']) {
      expect(output).not.toContain(secret);
    }
    expect(output).toContain(REDACTED);
    expect(output).toContain('postgresql://');
    expect(output).toContain('postgres:5432/guiwei');
  });

  it('不影响普通 ID、错误码与幂等键', () => {
    const text = 'requestId=req-123 failureCode=RATE_LIMITED accountKnown=true count=3';
    expect(redactSensitiveText(text)).toBe(text);
  });

  it('幂等：重复脱敏不改变结果', () => {
    const once = redactSensitiveText('password=hunter2 Bearer abcdef1234567890');
    expect(redactSensitiveText(once)).toBe(once);
  });
});

describe('redactSensitiveRecord', () => {
  it('递归替换敏感键并保留普通字段', () => {
    const output = redactSensitiveRecord({
      action: 'auth.login.failed',
      token: 'abc',
      nested: { password: 'hunter2', count: 3 },
      list: [{ recoveryCode: '1234-5678', userId: 'usr_1' }],
    }) as Record<string, unknown>;
    expect(output['action']).toBe('auth.login.failed');
    expect(output['token']).toBe(REDACTED);
    expect((output['nested'] as Record<string, unknown>)['password']).toBe(REDACTED);
    expect((output['nested'] as Record<string, unknown>)['count']).toBe(3);
    expect((output['list'] as Record<string, unknown>[])[0]?.['recoveryCode']).toBe(REDACTED);
    expect((output['list'] as Record<string, unknown>[])[0]?.['userId']).toBe('usr_1');
  });

  it('键名匹配大小写不敏感并识别 OSS/会话密钥', () => {
    for (const key of ['Authorization', 'COOKIE', 'sessionSecret', 'OSS_ACCESS_KEY_SECRET', 'apiKey', 'passphrase']) {
      expect(isSensitiveKey(key), key).toBe(true);
    }
    for (const key of ['action', 'failureCode', 'userId', 'count', 'accountKnown']) {
      expect(isSensitiveKey(key), key).toBe(false);
    }
  });
});
