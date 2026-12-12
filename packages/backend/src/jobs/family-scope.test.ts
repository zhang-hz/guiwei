/**
 * 任务家庭作用域入口权限测试（P0 G-08 回归）。
 *
 * 背景：`notify.reminder.scan` 是系统任务（`jobs.family_id = NULL`），此前对每个家庭调用
 * `withFamilyTransaction` 被 Worker 上下文拒绝（JOB_FAMILY_SCOPE_UNAVAILABLE），100% 死信。
 * 本测试锁定两个入口的权限边界：
 * - 家庭任务只能 `withFamilyTransaction` 自己家庭；
 * - 系统任务只能 `withSystemFamilyTransaction`（按家庭 fan-out），家庭任务借用该入口被拒绝。
 *
 * 纯函数测试：不连接数据库。
 */
import { describe, expect, it } from 'vitest';

import { JobExecutionError } from './errors.js';
import {
  assertFamilyTransactionScope,
  assertSystemFamilyTransactionScope,
} from './family-scope.js';

/** 捕获错误码。 */
function codeOf(fn: () => void): string {
  try {
    fn();
  } catch (error) {
    if (error instanceof JobExecutionError) {
      return error.code;
    }
    throw error;
  }
  throw new Error('期望抛出 JobExecutionError，但未抛出');
}

describe('assertFamilyTransactionScope', () => {
  it('家庭任务访问自己家庭放行', () => {
    expect(() => assertFamilyTransactionScope('family-a', 'family-a')).not.toThrow();
  });

  it('家庭任务跨家庭拒绝（JOB_FAMILY_CROSS_ACCESS）', () => {
    expect(codeOf(() => assertFamilyTransactionScope('family-a', 'family-b'))).toBe(
      'JOB_FAMILY_CROSS_ACCESS',
    );
  });

  it('系统任务使用家庭入口拒绝（JOB_FAMILY_SCOPE_UNAVAILABLE，历史死信原因）', () => {
    expect(codeOf(() => assertFamilyTransactionScope(null, 'family-a'))).toBe(
      'JOB_FAMILY_SCOPE_UNAVAILABLE',
    );
  });
});

describe('assertSystemFamilyTransactionScope', () => {
  it('系统任务按家庭 fan-out 放行（notify.reminder.scan 修复路径）', () => {
    expect(() => assertSystemFamilyTransactionScope(null)).not.toThrow();
  });

  it('家庭任务借用系统入口拒绝（JOB_FAMILY_SCOPE_INVALID）', () => {
    expect(codeOf(() => assertSystemFamilyTransactionScope('family-a'))).toBe(
      'JOB_FAMILY_SCOPE_INVALID',
    );
  });
});
