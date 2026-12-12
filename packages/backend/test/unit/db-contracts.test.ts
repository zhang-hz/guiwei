import { describe, expect, it } from 'vitest';

import {
  isRetryableTransactionError,
  isStatementTimeoutError,
  isUniqueViolationError,
  toPgErrorInfo,
  TransactionTimeoutError,
} from '../../src/db/errors';
import { createFamilyScope, describeFamilyScope, type FamilyRole } from '../../src/db/scope';
import { TIMEOUT_PROFILES } from '../../src/db/uow';

/**
 * 数据库基础设施契约单元测试。
 *
 * 覆盖：FamilyScope 构造/校验、日志摘要不含个人信息、PG 错误分类（死锁/序列化/语句超时/唯一冲突）、
 * 事务超时错误字段，以及各操作档位的超时预算（backend.md §6.3）。
 */

describe('FamilyScope', () => {
  it('构造不可变作用域', () => {
    const scope = createFamilyScope({
      familyId: 'family-1',
      userId: 'user-1',
      memberId: 'member-1',
      role: 'editor',
    });

    expect(Object.isFrozen(scope)).toBe(true);
    expect(scope.familyId).toBe('family-1');
    expect(scope.role).toBe('editor');
  });

  it('拒绝空 id 与未知角色', () => {
    expect(() =>
      createFamilyScope({ familyId: '', userId: 'user-1', memberId: 'member-1', role: 'viewer' }),
    ).toThrow(TypeError);
    expect(() =>
      createFamilyScope({
        familyId: 'family-1',
        userId: 'user-1',
        memberId: 'member-1',
        role: 'root' as unknown as FamilyRole,
      }),
    ).toThrow(TypeError);
  });

  it('日志摘要只包含内部 id 与角色', () => {
    const summary = describeFamilyScope({
      familyId: 'family-1',
      userId: 'user-1',
      memberId: 'member-1',
      role: 'owner',
    });

    expect(summary).toContain('family=family-1');
    expect(summary).toContain('role=owner');
    expect(summary).not.toContain('@');
  });
});

describe('PostgreSQL 错误分类', () => {
  it('读取 SQLSTATE', () => {
    expect(toPgErrorInfo({ code: '40P01', message: 'deadlock' })).toEqual({
      code: '40P01',
      message: 'deadlock',
    });
    expect(toPgErrorInfo('plain failure')).toEqual({ code: undefined, message: 'plain failure' });
  });

  it('死锁与序列化失败可重试', () => {
    expect(isRetryableTransactionError({ code: '40P01' })).toBe(true);
    expect(isRetryableTransactionError({ code: '40001' })).toBe(true);
    expect(isRetryableTransactionError({ code: '23505' })).toBe(false);
    expect(isRetryableTransactionError(new Error('other'))).toBe(false);
  });

  it('区分语句超时与显式取消', () => {
    expect(
      isStatementTimeoutError({ code: '57014', message: 'canceling statement due to statement timeout' }),
    ).toBe(true);
    expect(isStatementTimeoutError({ code: '57014', message: 'canceling statement due to user request' })).toBe(
      false,
    );
  });

  it('识别唯一约束冲突', () => {
    expect(isUniqueViolationError({ code: '23505' })).toBe(true);
    expect(isUniqueViolationError({ code: '23503' })).toBe(false);
  });
});

describe('事务超时错误', () => {
  it('携带超时预算与 requestId，便于日志关联', () => {
    const error = new TransactionTimeoutError(5_000, 'req-1');

    expect(error.code).toBe('TRANSACTION_TIMEOUT');
    expect(error.timeoutMs).toBe(5_000);
    expect(error.requestId).toBe('req-1');
    expect(error.message).toContain('req-1');
  });
});

describe('超时档位', () => {
  it('普通写与结构 apply 的预算符合实现契约', () => {
    expect(TIMEOUT_PROFILES.default).toEqual({ statementTimeoutMs: 3_000, timeoutMs: 5_000 });
    expect(TIMEOUT_PROFILES.structureApply).toEqual({ statementTimeoutMs: 10_000, timeoutMs: 15_000 });
    expect(TIMEOUT_PROFILES.modelPublish).toEqual({ statementTimeoutMs: 5_000, timeoutMs: 10_000 });
  });
});
