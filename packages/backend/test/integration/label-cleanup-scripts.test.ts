import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

/**
 * 两个 e2e 清理脚本的码域删除顺序断言（AC7）。
 *
 * 职责：静态读取两个唯一硬删家庭路径的脚本，断言删除顺序固定为
 * `label_prints → code_bindings → codes → label_templates → code_namespaces → items → cabinets → rooms → families → users`，
 * 且清理块事务化（失败回滚），防止未来新增表或调序导致 `code_id` RESTRICT 外键失败/孤儿数据。
 *
 * 边界：只做源码顺序断言，不连接数据库、不执行清理脚本。
 *
 * 依据：设计 §5.5、§14.3（`label-cleanup-scripts.test.ts`）。
 */

/** 仓库根目录。 */
const REPO_ROOT = fileURLToPath(new URL('../../../../', import.meta.url));

/** 期望的删除顺序（表名）。 */
const EXPECTED_ORDER = [
  'label_prints',
  'code_bindings',
  'codes',
  'label_templates',
  'code_namespaces',
  'items',
  'cabinets',
  'rooms',
  'families',
  'users',
] as const;

/**
 * 抽取脚本中 `DELETE FROM <table>` 的首次出现顺序。
 *
 * @param source 脚本源码。
 * @returns 表名顺序（去重、保留首次出现）。
 */
function deleteOrder(source: string): string[] {
  const matches = [...source.matchAll(/DELETE FROM\s+([a-z_]+)/gu)].map((match) => match[1]!);
  return [...new Set(matches)];
}

describe('e2e 清理脚本码域顺序', () => {
  it.each([
    ['scripts/e2e/ai-real-e2e.mjs'],
    ['tests/e2e/fixtures/cleanup-real-api-account.mjs'],
  ])('%s 按固定顺序删除码域数据', async (relativePath) => {
    const source = await readFile(`${REPO_ROOT}${relativePath}`, 'utf8');
    const order = deleteOrder(source);
    // 只保留期望清单内的表（脚本可能还有其它清理语句），并断言相对顺序一致。
    const filtered = order.filter((table) => (EXPECTED_ORDER as readonly string[]).includes(table));
    expect(filtered).toEqual([...EXPECTED_ORDER]);
  });

  it('ai-real-e2e 清理块事务化（BEGIN/COMMIT/ROLLBACK）', async () => {
    const source = await readFile(`${REPO_ROOT}scripts/e2e/ai-real-e2e.mjs`, 'utf8');
    expect(source).toContain("await db.query('BEGIN')");
    expect(source).toContain("await db.query('COMMIT')");
    expect(source).toContain("await db.query('ROLLBACK')");
    // 码域删除必须在 items 之前，避免 code_bindings/code_id RESTRICT 失败。
    expect(source.indexOf('DELETE FROM label_prints')).toBeLessThan(source.indexOf('DELETE FROM items'));
  });

  it('cleanup-real-api-account 单事务清理（BEGIN/COMMIT）', async () => {
    const source = await readFile(`${REPO_ROOT}tests/e2e/fixtures/cleanup-real-api-account.mjs`, 'utf8');
    expect(source).toContain("await client.query('BEGIN')");
    expect(source).toContain("await client.query('COMMIT')");
    expect(source).toContain("await client.query('ROLLBACK')");
    expect(source.indexOf('DELETE FROM code_namespaces')).toBeLessThan(source.indexOf('DELETE FROM families'));
  });
});
