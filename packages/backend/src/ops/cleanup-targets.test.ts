/**
 * `ops.cleanup` 目标清单单元测试（P0 G-01 回归）。
 *
 * 覆盖：目标全集 = 已实现清理目标（含管理台 owner 引用、家庭注销执行、保留期清理与模型库工作台清理）；payload
 * 缺省目标回落全集；子集重放保序；未知目标 fail-closed。
 * 纯函数测试：不连接数据库、不启动 Worker。
 */
import { describe, expect, it } from 'vitest';

import {
  isOpsCleanupTarget,
  OPS_CLEANUP_TARGETS,
  OPS_CLEANUP_TARGET_SET,
  resolveOpsCleanupTargets,
} from './cleanup-targets.js';

describe('OPS_CLEANUP_TARGETS', () => {
  it('覆盖已实现的全部清理目标（含历史未被编排项、owner/注销执行与保留期清理）', () => {
    expect(OPS_CLEANUP_TARGETS).toHaveLength(18);
    for (const target of [
      'lifecycle-expired',
      'auth-pair',
      'auth-throttle',
      'items-trash',
      'spaces-trash',
      'admin-import',
      'export-retention',
      'family-deletion',
      'notifications-retention',
      'audit-retention',
      'history-retention',
      'render-retention',
      'model-library',
    ]) {
      expect(OPS_CLEANUP_TARGET_SET.has(target)).toBe(true);
      expect(isOpsCleanupTarget(target)).toBe(true);
    }
    expect(new Set(OPS_CLEANUP_TARGETS).size).toBe(OPS_CLEANUP_TARGETS.length);
  });

  it('resolveOpsCleanupTargets：无 targets 声明时返回全集（手工重放安全默认）', () => {
    expect(resolveOpsCleanupTargets({})).toEqual([...OPS_CLEANUP_TARGETS]);
    expect(resolveOpsCleanupTargets(undefined)).toEqual([...OPS_CLEANUP_TARGETS]);
    expect(resolveOpsCleanupTargets({ targets: [] })).toEqual([...OPS_CLEANUP_TARGETS]);
  });

  it('resolveOpsCleanupTargets：子集按常量顺序返回（去重、忽略非法元素）', () => {
    expect(
      resolveOpsCleanupTargets({ targets: ['items-trash', 'media-expired', 'items-trash', 42] }),
    ).toEqual(['media-expired', 'items-trash']);
  });

  it('resolveOpsCleanupTargets：未知目标 fail-closed（不静默跳过）', () => {
    expect(() => resolveOpsCleanupTargets({ targets: ['media-expired', 'media-expried'] })).toThrow(
      /未实现的清理目标/u,
    );
  });
});
