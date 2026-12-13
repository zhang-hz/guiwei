/**
 * 恢复码校验与生成（Argon2id 新码 + 历史 SHA-256 兼容）。
 *
 * 职责：把“用户输入恢复码 → 找到并锁定一行”的算法收敛到一处；生成新码时一次产出明文与
 * Argon2id 哈希。调用方只负责事务边界、消费与审计。
 *
 * 边界：不执行事务控制、不写审计；只访问 `recovery_codes` 表。旧 SHA-256 行只做确定性摘要
 * 查找并快速命中，Argon2id 行按用户维度逐条校验（每用户最多 10 条，且有入口限流）。
 *
 * 关键不变量：
 * - 新码 ≥128 bit 熵，使用 Argon2id 文本哈希；旧 8 位 SHA-256 码仅兼容校验且受迁移过期时间约束；
 * - 非确定性 Argon2id 不能按摘要查找，必须按 user_id 限定候选集，避免全表扫描；
 * - 锁定使用 `SELECT ... FOR UPDATE`，并发消费时只有一个事务成功。
 */

import { createHash } from 'node:crypto';

import { hash as argon2Hash, verify as argon2Verify } from '@node-rs/argon2';

import type { Queryable } from './repository-common.js';
import {
  findLegacyRecoveryCode,
  listUnusedArgon2RecoveryCodes,
  lockUnusedRecoveryCodeById,
} from './repository-auth.js';
import { PASSWORD_HASH_OPTIONS } from './support.js';
import { normalizeRecoveryCode } from './types.js';

/** 恢复码匹配结果（尚未锁定）。 */
export interface MatchedRecoveryCode {
  /** 恢复码行 id。 */
  readonly id: string;
  /** 命中方式（审计/兼容统计用）。 */
  readonly kind: 'sha256' | 'argon2id';
}

/**
 * 在给定用户范围内查找匹配的未使用恢复码（不消费、不加锁）。
 *
 * @param db 执行器（通常为系统事务）。
 * @param userId 用户 id。
 * @param rawCode 用户输入的恢复码（允许空格/连字符、大小写不敏感）。
 * @param now 当前时间（过期判定）。
 * @returns 命中行；无匹配或已过期返回 null。
 */
export async function findMatchingRecoveryCode(
  db: Queryable,
  userId: string,
  rawCode: string,
  now: Date,
): Promise<MatchedRecoveryCode | null> {
  const normalized = normalizeRecoveryCode(rawCode);
  if (normalized.length < 8) return null;

  const legacy = await findLegacyRecoveryCode(db, userId, sha256(normalized), now);
  if (legacy !== null) {
    return { id: legacy.id, kind: 'sha256' };
  }

  const candidates = await listUnusedArgon2RecoveryCodes(db, userId, now);
  for (const candidate of candidates) {
    const matched = await argon2Verify(candidate.code_hash_text, normalized).catch(() => false);
    if (matched) {
      return { id: candidate.id, kind: 'argon2id' };
    }
  }
  return null;
}

/**
 * 查找并锁定匹配的恢复码，供一次性消费。
 *
 * @returns 锁定行；无匹配、已过期或已被并发消费返回 null。
 */
export async function lockMatchingRecoveryCode(
  db: Queryable,
  userId: string,
  rawCode: string,
  now: Date,
): Promise<MatchedRecoveryCode | null> {
  const matched = await findMatchingRecoveryCode(db, userId, rawCode, now);
  if (matched === null) return null;
  const locked = await lockUnusedRecoveryCodeById(db, userId, matched.id, now);
  return locked === null ? null : matched;
}

/**
 * 生成一组新恢复码的明文与 Argon2id 哈希。
 *
 * 哈希计算在事务外完成（调用方先 await，再进入短事务），避免 Argon2 成本占用事务预算。
 *
 * @param plaintextCodes 已生成的 10 个明文码。
 * @returns 与输入同序的 `{ plaintext, hashText }`。
 */
export async function hashRecoveryCodes(
  plaintextCodes: readonly string[],
): Promise<{ plaintext: string; hashText: string }[]> {
  const output: { plaintext: string; hashText: string }[] = [];
  for (const plaintext of plaintextCodes) {
    const hashText = await argon2Hash(normalizeRecoveryCode(plaintext), PASSWORD_HASH_OPTIONS);
    output.push({ plaintext, hashText });
  }
  return output;
}

/** SHA-256（仅历史恢复码兼容路径；新码不得使用）。 */
function sha256(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest();
}
