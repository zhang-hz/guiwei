/**
 * 模型库权限谓词单元测试：管理员/普通成员/viewer、系统/家庭作用域与跨家庭隔离。
 *
 * 覆盖：设计 §9.2 谓词与 §9.3 授权矩阵的纯函数部分；跨家庭读取/管理一律不可见（404 语义由查询层保证）。
 */
import { describe, expect, it } from 'vitest';

import {
  assertCanCreateModel,
  assertCanManage,
  assertCanManageEnvironment,
  canManage,
  canManageFamily,
  canManageSystem,
  canManageEnvironment,
  canViewModel,
  canViewWorkbench,
  canWriteFamily,
  isAdmin,
} from './permissions.js';
import type { ModelLibraryActor } from './types.js';

const FAMILY_A = '11111111-1111-7111-8111-111111111111';
const FAMILY_B = '22222222-2222-7222-8222-222222222222';

/** 构造执行者。 */
function actor(
  role: ModelLibraryActor['role'],
  familyId: string | null = FAMILY_A,
): ModelLibraryActor {
  return {
    userId: '33333333-3333-7333-8333-333333333333',
    memberId: '44444444-4444-7444-8444-444444444444',
    familyId,
    role,
  };
}

const systemModel = { scope: 'system' as const, family_id: null };
const familyModelA = { scope: 'family' as const, family_id: FAMILY_A };

describe('isAdmin / canWriteFamily', () => {
  it('仅 owner/admin 是管理员', () => {
    expect(isAdmin(actor('owner'))).toBe(true);
    expect(isAdmin(actor('admin'))).toBe(true);
    expect(isAdmin(actor('editor'))).toBe(false);
    expect(isAdmin(actor('viewer'))).toBe(false);
    expect(isAdmin(actor('child'))).toBe(false);
  });

  it('家庭写权限为 owner/admin/editor，viewer/child 只读', () => {
    expect(canWriteFamily(actor('owner'))).toBe(true);
    expect(canWriteFamily(actor('editor'))).toBe(true);
    expect(canWriteFamily(actor('viewer'))).toBe(false);
    expect(canWriteFamily(actor('child'))).toBe(false);
    expect(canWriteFamily(actor('owner', null))).toBe(false);
  });
});

describe('canManage', () => {
  it('系统模型只有管理员可管理', () => {
    expect(canManageSystem(actor('owner'))).toBe(true);
    expect(canManageSystem(actor('editor'))).toBe(false);
    expect(canManage(actor('owner'), systemModel)).toBe(true);
    expect(canManage(actor('editor'), systemModel)).toBe(false);
  });

  it('家庭模型要求同家庭且角色可写', () => {
    expect(canManageFamily(actor('editor'), familyModelA)).toBe(true);
    expect(canManageFamily(actor('viewer'), familyModelA)).toBe(false);
    expect(canManageFamily(actor('owner', FAMILY_B), familyModelA)).toBe(false);
    expect(canManage(actor('owner', FAMILY_B), familyModelA)).toBe(false);
    // 管理员对其他家庭的家庭模型也没有管理权（无跨家庭管理）。
    expect(canManage(actor('admin', FAMILY_B), familyModelA)).toBe(false);
  });
});

describe('可见性', () => {
  it('系统模型对所有成员可见；家庭模型只有同家庭可见', () => {
    expect(canViewModel(actor('viewer'), systemModel)).toBe(true);
    expect(canViewModel(actor('viewer'), familyModelA)).toBe(true);
    expect(canViewModel(actor('viewer', FAMILY_B), familyModelA)).toBe(false);
  });

  it('工作台视图等价于可管理（viewer 不可进入）', () => {
    expect(canViewWorkbench(actor('viewer'), familyModelA)).toBe(false);
    expect(canViewWorkbench(actor('editor'), familyModelA)).toBe(true);
    expect(canViewWorkbench(actor('owner'), systemModel)).toBe(true);
  });
});

describe('断言', () => {
  it('无权限时抛 FORBIDDEN', () => {
    expect(() => assertCanManage(actor('viewer'), familyModelA)).toThrowError(/FORBIDDEN/);
    expect(() => assertCanManage(actor('editor'), systemModel)).toThrowError(/FORBIDDEN/);
  });

  it('创建作用域与角色匹配', () => {
    expect(() => assertCanCreateModel(actor('admin'), 'system')).not.toThrow();
    expect(() => assertCanCreateModel(actor('editor'), 'system')).toThrowError(/FORBIDDEN/);
    expect(() => assertCanCreateModel(actor('editor'), 'family')).not.toThrow();
    expect(() => assertCanCreateModel(actor('viewer'), 'family')).toThrowError(/FORBIDDEN/);
  });

  it('环境级管理仅管理员', () => {
    expect(canManageEnvironment(actor('owner'))).toBe(true);
    expect(() => assertCanManageEnvironment(actor('editor'))).toThrowError(/FORBIDDEN/);
  });
});
