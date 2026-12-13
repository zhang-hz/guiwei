import { describe, expect, it } from 'vitest';

import { challengeInvalid } from './errors.js';
import { uniqueViolationConstraint } from './support.js';

/**
 * 认证错误契约与唯一冲突分类（ci profile）。
 *
 * 覆盖 `AUTH_CHALLENGE_INVALID` 的对外分类扩展（challengeState）与内部诊断（diagnostic），
 * 以及 Postgres 唯一冲突约束名读取，避免把凭证重复误报成登录标识重复。
 */

describe('挑战无效错误契约', () => {
  it('对外保留稳定错误码与 HTTP 401，并按原因附 challengeState', () => {
    const expired = challengeInvalid('挑战无效或已过期', 'expired', 'challenge_expired');
    expect(expired.code).toBe('AUTH_CHALLENGE_INVALID');
    expect(expired.statusCode).toBe(401);
    expect(expired.extension).toEqual({ challengeState: 'expired' });
    expect(expired.diagnostic).toBe('challenge_expired');

    const verifyFailed = challengeInvalid('注册凭据校验失败', 'verify_failed', 'origin_mismatch');
    expect(verifyFailed.extension).toEqual({ challengeState: 'verify_failed' });
    expect(verifyFailed.diagnostic).toBe('origin_mismatch');
  });

  it('未提供分类时保持既有形状（无 challengeState/diagnostic）', () => {
    const legacy = challengeInvalid();
    expect(legacy.extension).toEqual({});
    expect(legacy.diagnostic).toBeUndefined();
  });
});

describe('唯一冲突约束名', () => {
  it('区分凭证重复与其他唯一冲突', () => {
    expect(
      uniqueViolationConstraint({ code: '23505', constraint: 'passkeys_credential_id_key' }),
    ).toBe('passkeys_credential_id_key');
    expect(uniqueViolationConstraint({ code: '23505', constraint: 'users_login_id_key' })).toBe(
      'users_login_id_key',
    );
    expect(uniqueViolationConstraint({ code: '23505' })).toBeNull();
    expect(uniqueViolationConstraint({ code: '23503', constraint: 'x' })).toBeNull();
    expect(uniqueViolationConstraint(new Error('x'))).toBeNull();
  });
});
