/**
 * 真实 API E2E 通知夹具：向已播种测试账号的家庭写入按设备区分的系统通知。
 *
 * 为什么直接写库：通知由 worker 的 `notify.reminder.scan` 定时器产生，E2E 不启动常驻调度器；
 * 这里只做测试数据播种（真实 PostgreSQL 行），通知列表/已读/筛选仍全部经真实 API 与页面。
 *
 * 用法（DATABASE_URL 经 run-with-env 注入）：
 *   GUIWEI_SEED_LOGIN_ID=... GUIWEI_SEED_NOTIFICATION_TITLE=... \
 *   GUIWEI_SEED_NOTIFICATION_DEVICES=iphone,pc,iphone-large,ipad-portrait,ipad-landscape \
 *     node tests/e2e/fixtures/seed-real-api-notification.mjs
 *
 * 每个设备一条 `${title}-${device}`，created_at 设为当前时间 +1 小时，
 * 保证在多设备串行运行中最新可见；幂等：先删除同家庭 `e2e-` 前缀旧通知再插入。
 */

import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';

const requireFromBackend = createRequire(new URL('../../../packages/backend/package.json', import.meta.url));
const pg = requireFromBackend('pg');

const loginId = process.env.GUIWEI_SEED_LOGIN_ID;
const connectionString = process.env.DATABASE_URL;
const baseTitle = process.env.GUIWEI_SEED_NOTIFICATION_TITLE ?? 'E2E 真实链路通知';
const devices = (process.env.GUIWEI_SEED_NOTIFICATION_DEVICES ?? 'default')
  .split(',')
  .map((entry) => entry.trim())
  .filter(Boolean);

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
  const family = await client.query(
    `SELECT f.id AS family_id, m.id AS member_id
       FROM users u
       JOIN family_members m ON m.user_id = u.id
       JOIN families f ON f.id = m.family_id
      WHERE u.login_id = $1 AND m.role = 'owner'
      ORDER BY f.created_at ASC
      LIMIT 1`,
    [loginId],
  );
  const row = family.rows[0];
  if (!row) {
    throw new Error(`找不到账号对应的家庭：${loginId}`);
  }
  const inserted = [];
  await client.query('BEGIN');
  await client.query(`DELETE FROM notifications WHERE family_id = $1 AND dedupe_key LIKE 'e2e-%'`, [row.family_id]);
  for (const [index, device] of devices.entries()) {
    const title = `${baseTitle} [${device}]`;
    const notificationId = randomUUID();
    await client.query(
      `INSERT INTO notifications
         (id, family_id, member_id, kind, target_type, target_id, title, body, state, dedupe_key, created_at)
       VALUES ($1, $2, NULL, 'system', NULL, NULL, $3, $4, 'unread', $5, now() + interval '1 hour' + ($6 || ' seconds')::interval)`,
      [
        notificationId,
        row.family_id,
        title,
        `E2E 通知已读旅程 · ${new Date().toISOString()} · ${device}`,
        `e2e-notification-${Date.now()}-${index}`,
        String(index),
      ],
    );
    inserted.push({ device, notificationId, title });
  }
  await client.query('COMMIT');
  process.stdout.write(`${JSON.stringify({ familyId: row.family_id, notifications: inserted })}\n`);
} catch (error) {
  await client.query('ROLLBACK').catch(() => {});
  process.stderr.write(`通知夹具失败：${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
} finally {
  await client.end();
}
