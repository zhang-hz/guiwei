/**
 * 真实 API E2E 账号清理：删除测试账号所属家庭的业务数据与码域数据，再删除家庭与用户。
 *
 * 用法（DATABASE_URL 经 run-with-env 注入）：
 *   GUIWEI_SEED_LOGIN_ID=... node tests/e2e/fixtures/cleanup-real-api-account.mjs
 *
 * 删除顺序（必须固定，码域 `code_id` 复合外键为 RESTRICT、五表 family CASCADE 顺序不保证）：
 *   label_prints → code_bindings → codes → label_templates → code_namespaces →
 *   items → cabinets → rooms → families → users
 * 每一步 `WHERE family_id=$1` 且整段单事务；失败 rollback 并以非零退出码结束。
 * 只删除该账号家庭；找不到账号时输出 found=false，沿用「独立账号」策略（不误删其他数据）。
 */

import { createRequire } from 'node:module';

const requireFromBackend = createRequire(new URL('../../../packages/backend/package.json', import.meta.url));
const pg = requireFromBackend('pg');

const loginId = process.env.GUIWEI_SEED_LOGIN_ID;
const connectionString = process.env.DATABASE_URL;
if (typeof loginId !== 'string' || loginId.length === 0) {
  process.stderr.write('缺少 GUIWEI_SEED_LOGIN_ID\n');
  process.exit(2);
}
if (typeof connectionString !== 'string' || connectionString.length === 0) {
  process.stderr.write('缺少 DATABASE_URL（应经 run-with-env 注入）\n');
  process.exit(2);
}

const client = new pg.Client({ connectionString });
await client.connect();
try {
  const account = await client.query(
    `SELECT u.id AS user_id, m.family_id
       FROM users u
       LEFT JOIN family_members m ON m.user_id = u.id AND m.role = 'owner'
      WHERE u.login_id = $1
      LIMIT 1`,
    [loginId],
  );
  const row = account.rows[0];
  if (!row) {
    process.stdout.write(`${JSON.stringify({ found: false, loginId })}\n`);
  } else {
    await client.query('BEGIN');
    if (row.family_id) {
      // 码域先删（历史记录只追加，产品路径不删；此处是唯一允许的家庭硬删清理脚本）。
      await client.query('DELETE FROM label_prints WHERE family_id = $1', [row.family_id]);
      await client.query('DELETE FROM code_bindings WHERE family_id = $1', [row.family_id]);
      await client.query('DELETE FROM codes WHERE family_id = $1', [row.family_id]);
      await client.query('DELETE FROM label_templates WHERE family_id = $1', [row.family_id]);
      await client.query('DELETE FROM code_namespaces WHERE family_id = $1', [row.family_id]);
      await client.query('DELETE FROM items WHERE family_id = $1', [row.family_id]);
      await client.query('DELETE FROM cabinets WHERE family_id = $1', [row.family_id]);
      await client.query('DELETE FROM rooms WHERE family_id = $1', [row.family_id]);
      await client.query('DELETE FROM families WHERE id = $1', [row.family_id]);
    }
    await client.query('DELETE FROM users WHERE id = $1', [row.user_id]);
    await client.query('COMMIT');
    process.stdout.write(`${JSON.stringify({ found: true, userId: row.user_id, familyId: row.family_id ?? null })}\n`);
  }
} catch (error) {
  await client.query('ROLLBACK').catch(() => {});
  process.stderr.write(`清理失败：${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
} finally {
  await client.end();
}
