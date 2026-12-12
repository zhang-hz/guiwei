/**
 * `scripts/clay/render-golden.mjs` dry-run 验收测试。
 *
 * 覆盖：① `--dry-run` 不联网、不写盘，输出 27 个模型计划；② `--only` 过滤到指定模型；
 * ③ 默认 golden 目录未被 dry-run 创建/篡改。
 *
 * 隔离：只读仓库内容；不启动 renderer；不写 golden/。
 */

import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { PACKAGE_ROOT } from './recipes.js';

/** 仓库根（clay-library 包的上两级）。 */
const REPO_ROOT = resolve(PACKAGE_ROOT, '..', '..');
/** render-golden 脚本路径。 */
const SCRIPT = resolve(REPO_ROOT, 'scripts', 'clay', 'render-golden.mjs');

/** 运行脚本（dry-run）。 */
function runDryRun(args: readonly string[]): { readonly status: number | null; readonly stdout: string; readonly stderr: string } {
  const result = spawnSync(process.execPath, [SCRIPT, '--dry-run', ...args], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    timeout: 120_000,
    maxBuffer: 16 * 1024 * 1024,
  });
  return { status: result.status, stdout: result.stdout ?? '', stderr: result.stderr ?? '' };
}

describe('clay render-golden dry-run', () => {
  it('输出全部 27 个模型计划且不写盘', () => {
    const goldenDir = resolve(PACKAGE_ROOT, 'golden');
    const before = existsSync(goldenDir) ? 'exists' : 'absent';
    const result = runDryRun([]);
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain('dry-run');
    expect(result.stdout).toMatch(/models=27\/27/u);
    expect(result.stdout).toContain('shape.box');
    expect(result.stdout).toContain('system.placeholder');
    expect(result.stdout).toContain('packaging.box.shipping');
    expect(result.stdout).toContain('未写盘');
    const after = existsSync(goldenDir) ? 'exists' : 'absent';
    expect(after).toBe(before);
  });

  it('--only 过滤到指定模型', () => {
    const result = runDryRun(['--only=shape.box,system.water-bottle']);
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toMatch(/models=2\/27/u);
    expect(result.stdout).toContain('shape.box');
    expect(result.stdout).toContain('system.water-bottle');
    expect(result.stdout).not.toContain('shape.basket');
  });

  it('--only 指向不存在的 model 时 fail-closed', () => {
    const result = runDryRun(['--only=shape.nonexistent']);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('不存在');
  });
});
