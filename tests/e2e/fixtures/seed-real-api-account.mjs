/**
 * 真实 API E2E 测试账号播种（仅测试环境；凭证经环境变量注入，不在仓库保存）。
 *
 * 用法（由 qa 编排脚本调用，DATABASE_URL 经 run-with-env 注入）：
 *   GUIWEI_SEED_LOGIN_ID=... GUIWEI_SEED_PASSWORD=... \
 *     node tests/e2e/fixtures/seed-real-api-account.mjs
 *
 * 创建最小家庭身份链 + 密码凭证；输出 userId/familyId 便于清理。密码不打印。
 */

import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';

// 从 backend 包解析依赖（根 node_modules 不直接暴露 pg / argon2）。
const requireFromBackend = createRequire(new URL('../../../packages/backend/package.json', import.meta.url));
const { hash } = requireFromBackend('@node-rs/argon2');
const pg = requireFromBackend('pg');

const loginId = process.env.GUIWEI_SEED_LOGIN_ID;
const password = process.env.GUIWEI_SEED_PASSWORD;
const displayName = process.env.GUIWEI_SEED_DISPLAY_NAME ?? 'QA 真实链路';
if (typeof loginId !== 'string' || loginId.length === 0 || typeof password !== 'string' || password.length === 0) {
  process.stderr.write('缺少 GUIWEI_SEED_LOGIN_ID / GUIWEI_SEED_PASSWORD\n');
  process.exit(2);
}
const connectionString = process.env.DATABASE_URL;
if (typeof connectionString !== 'string' || connectionString.length === 0) {
  process.stderr.write('缺少 DATABASE_URL（应经 run-with-env 注入）\n');
  process.exit(2);
}

const client = new pg.Client({ connectionString });
await client.connect();
try {
  const userId = randomUUID();
  const familyId = randomUUID();
  const memberId = randomUUID();
  const passwordHash = await hash(password, { memoryCost: 19_456, timeCost: 2, parallelism: 1 });
  await client.query('BEGIN');
  await client.query(
    `INSERT INTO users (id, login_id, display_name, locale, timezone)
     VALUES ($1, $2, $3, 'zh-CN', 'Asia/Shanghai')`,
    [userId, loginId, displayName],
  );
  await client.query(
    `INSERT INTO families (id, name, owner_user_id, settings)
     VALUES ($1, $2, $3, $4::jsonb)`,
    [familyId, 'QA 真实链路家庭', userId, JSON.stringify({ timezone: 'Asia/Shanghai', ai: { enabled: true } })],
  );
  await client.query(
    `INSERT INTO family_members (id, family_id, user_id, role, ai_enabled)
     VALUES ($1, $2, $3, 'owner', true)`,
    [memberId, familyId, userId],
  );
  await client.query(
    `INSERT INTO password_credentials (user_id, password_hash, params_version)
     VALUES ($1, $2, 1)`,
    [userId, passwordHash],
  );
  await client.query('COMMIT');
  process.stdout.write(JSON.stringify({ userId, familyId }) + '\n');
} catch (error) {
  await client.query('ROLLBACK').catch(() => {});
  process.stderr.write(`播种失败：${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
} finally {
  await client.end();
}
