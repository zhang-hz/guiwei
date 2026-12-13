/**
 * 数据库约束错误的 Problem 映射（防御层）。
 *
 * 职责：验证删除守卫漏判/并发写入时，数据库外键 RESTRICT（PostgreSQL 23503）在 API 层被映射为
 * 409 `MODEL_IN_USE` 而不是落到 500；其它约束/普通错误不误映射。
 *
 * 边界：只测试纯映射函数，不连接数据库、不启动 HTTP 服务。
 */
import { describe, expect, it } from 'vitest';

import { ERROR_CATALOG } from '@guiwei/shared';

import { mapDatabaseConstraintError } from '../../src/plugins/errors';

describe('数据库约束错误映射', () => {
  it('外键 RESTRICT（23503）→ MODEL_IN_USE 409', () => {
    const mapped = mapDatabaseConstraintError({ code: '23503' });
    expect(mapped).not.toBeNull();
    expect(mapped?.code).toBe('MODEL_IN_USE');
    expect(ERROR_CATALOG[mapped!.code].httpStatus).toBe(409);
    expect(mapped?.detail).toContain('外部引用');
  });

  it('其它 PostgreSQL 约束/普通错误不映射（保持既有 500/领域映射路径）', () => {
    expect(mapDatabaseConstraintError({ code: '23505' })).toBeNull();
    expect(mapDatabaseConstraintError({ code: '23502' })).toBeNull();
    expect(mapDatabaseConstraintError(new Error('boom'))).toBeNull();
    expect(mapDatabaseConstraintError(null)).toBeNull();
    expect(mapDatabaseConstraintError('23503')).toBeNull();
  });
});
