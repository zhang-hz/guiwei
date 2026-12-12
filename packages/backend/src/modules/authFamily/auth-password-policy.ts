/**
 * 密码强度策略（账号体系 0.8.2）。
 *
 * 职责：在校验长度（12–128）之后，拒绝常见弱密码、全同字符与连续序列；返回可读中文原因。
 * 边界：不做“必须含大小写/数字/符号”的复杂度规则（密码管理器与长口令优先）；不执行 IO，
 * 不记录或回显密码明文。所有设置密码的入口（注册、邀请、恢复、改密、运维恢复）必须复用本函数。
 *
 * 依赖方向：只依赖共享错误类型；被认证服务与 API 层调用，不反向依赖服务/仓储。
 */

import { AuthFamilyError } from './errors.js';

/** 常见弱密码（小写比较；覆盖公开泄露榜高频短语与本产品相关猜测）。 */
const COMMON_PASSWORDS = new Set([
  '123456789012',
  '1234567890123',
  '12345678901234',
  '123456789012345',
  'password1234',
  'password12345',
  'password123456',
  'password12345678',
  'qwertyuiop12',
  'qwertyuiop123',
  'qwertyuiop1234',
  'admin1234567',
  'administrator',
  'guiwei123456',
  'guiwei12345678',
  'woaini1314520',
  'woaini1314521',
  'iloveyou1234',
  'letmein123456',
  'welcome123456',
  'abc123456789',
  'a123456789012',
  '111111111111',
  '000000000000',
  '888888888888',
  '666666666666',
  '123123123123',
  '1qaz2wsx3edc',
  'qazwsxedcrfv',
  'zxcvbnm123456',
  'asdfghjkl123',
  'passw0rdpassw0rd',
  'changeme1234',
  'default12345',
  'test12345678',
  'temp12345678',
]);

/** 连续键盘/数字序列（小写比较）；命中即视为弱密码。 */
const SEQUENCES = [
  '0123456789',
  '1234567890',
  '9876543210',
  'abcdefghijklmnopqrstuvwxyz',
  'qwertyuiop',
  'asdfghjkl',
  'zxcvbnm',
  '1qaz2wsx',
  'qazwsxedc',
];

/**
 * 断言密码满足强度策略。
 *
 * @param password 待设置的密码明文（只在内存中使用，不写日志/审计）。
 * @throws {@link AuthFamilyError} `VALIDATION_FAILED`：长度、常见弱密码、全同字符或连续序列。
 */
export function assertPasswordPolicy(password: string): void {
  if (password.length < 12) {
    throw new AuthFamilyError('VALIDATION_FAILED', '密码至少 12 位');
  }
  if (password.length > 128) {
    throw new AuthFamilyError('VALIDATION_FAILED', '密码最多 128 位');
  }
  const normalized = password.toLowerCase();
  if (COMMON_PASSWORDS.has(normalized)) {
    throw new AuthFamilyError('VALIDATION_FAILED', '这个密码太常见，请换一个更长、更难猜的密码');
  }
  if (new Set(password).size <= 2) {
    throw new AuthFamilyError('VALIDATION_FAILED', '密码不能只是重复字符');
  }
  for (const sequence of SEQUENCES) {
    if (normalized.includes(sequence) || normalized.includes([...sequence].reverse().join(''))) {
      throw new AuthFamilyError('VALIDATION_FAILED', '密码不能包含连续键盘或数字序列');
    }
  }
}
