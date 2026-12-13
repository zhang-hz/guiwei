import { hash as argon2Hash, verify as argon2Verify } from '@node-rs/argon2';
import { describe, expect, it } from 'vitest';

import { PASSWORD_HASH_OPTIONS } from './support.js';
import {
  RECOVERY_CODE_LENGTH,
  generateRecoveryCode,
  normalizeRecoveryCode,
} from './types.js';

/**
 * 恢复码生成与 Argon2id 哈希测试（ci profile）。
 *
 * 覆盖：新码 ≥128 bit 熵（26 位 Base32）、分组展示可规范化、哈希为非确定性 Argon2id 文本；
 * 历史 SHA-256 兼容路径由数据库集成测试覆盖。
 */
describe('恢复码生成', () => {
  it('26 位 Base32（130 bit）并允许分组输入', () => {
    for (let index = 0; index < 20; index += 1) {
      const code = generateRecoveryCode();
      const normalized = normalizeRecoveryCode(code);
      expect(normalized).toHaveLength(RECOVERY_CODE_LENGTH);
      expect(normalized).toMatch(/^[A-HJ-NP-Z2-9]+$/u);
      expect(code).toContain('-');
      expect(normalizeRecoveryCode(code.replaceAll('-', ' '))).toBe(normalized);
    }
  });

  it('同一输入两次 Argon2id 哈希不同，但都能校验通过', async () => {
    const code = normalizeRecoveryCode(generateRecoveryCode());
    const first = await argon2Hash(code, PASSWORD_HASH_OPTIONS);
    const second = await argon2Hash(code, PASSWORD_HASH_OPTIONS);
    expect(first).not.toBe(second);
    expect(first.startsWith('$argon2id$')).toBe(true);
    await expect(argon2Verify(first, code)).resolves.toBe(true);
    await expect(argon2Verify(second, code)).resolves.toBe(true);
  });
});
