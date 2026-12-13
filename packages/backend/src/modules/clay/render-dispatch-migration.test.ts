/**
 * 迁移 0023（客户端渲染 P0）静态契约测试：不连接数据库，验证迁移可被运行器加载、
 * 关键列/索引/约束存在且脚本保持幂等（IF NOT EXISTS / DO 守卫）。
 *
 * 边界：不执行 SQL；真实空库迁移由 `ops test --profile db` 覆盖。
 * 依赖方向：只读迁移文件与运行器，不导入业务服务。
 */
import { readFile } from 'node:fs/promises';

import { describe, expect, it } from 'vitest';

import { MIGRATIONS_DIRECTORY, loadMigrations } from '../../migrations/runner.js';

/** 0023 迁移文件名。 */
const FILE = '0023_client_render_dispatch.sql';

describe('0023 客户端渲染 P0 迁移', () => {
  it('可被迁移运行器加载且版本号唯一', async () => {
    const migrations = await loadMigrations(MIGRATIONS_DIRECTORY);
    const migration = migrations.find((entry) => entry.fileName === FILE);
    expect(migration).toBeDefined();
    expect(migration?.version).toBe('0023');
    expect(migration?.conditional).toBe(false);
    expect(migrations.filter((entry) => entry.version === '0023')).toHaveLength(1);
  });

  it('覆盖客户端会话/可见性/忙碌/租约与任务 IR/种类/期望版本列', async () => {
    const sql = await readFile(new URL(`../../../migrations/${FILE}`, import.meta.url), 'utf8');
    for (const column of [
      'session_id',
      'visible',
      'busy',
      'version_manifest',
      'lease_expires_at',
      'run_id',
      'kind',
      'ir',
      'expected',
      'rendered_by',
      'fallback_reason',
    ]) {
      expect(sql).toContain(column);
    }
    expect(sql).toContain('DROP CONSTRAINT IF EXISTS clay_render_tasks_model_id_revision_fkey');
    expect(sql).toContain('ALTER COLUMN revision DROP NOT NULL');
  });

  it('幂等：约束通过 pg_constraint 守卫添加，脚本不使用 CREATE TABLE', async () => {
    const sql = await readFile(new URL(`../../../migrations/${FILE}`, import.meta.url), 'utf8');
    expect(sql).not.toContain('CREATE TABLE');
    for (const constraint of [
      'clay_render_clients_session_id_length',
      'clay_render_tasks_kind_check',
      'clay_render_tasks_rendered_by_check',
    ]) {
      expect(sql).toContain(`pg_constraint WHERE conname = '${constraint}'`);
    }
    expect(sql).toMatch(/IF NOT EXISTS/gu);
  });
});
