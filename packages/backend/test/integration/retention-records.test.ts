/**
 * 历史记录保留期清理集成测试（真实 PostgreSQL；L2）。
 *
 * 覆盖 `ops.cleanup` 四个保留期目标的清理函数在真实 schema 上的语义：
 * - 通知：已读/忽略/已处理按 `COALESCE(read_at, created_at)` 90 天、未读按 `created_at` 180 天，
 *   未到保留期的行（含未读）不删；
 * - 审计：只看 `created_at` 365 天；
 * - 历史：物品移动/库存流水/已归还借还记录/AI 用量 365 天，purged 文件元数据行 90 天；
 *   未归还借还记录（当前借出活状态）任何年龄都保留；
 * - 渲染：终态任务 30 天、offline 客户端 7 天；在途任务/在线客户端不删；
 * 每个目标都验证：到期删除、未到期保留、重复执行幂等（0 删除）。
 *
 * 权威：`docs/architecture/backend/persistence.md` §8（保留期契约）；
 * `docs/architecture/backend/database-invariants.md` I4（reconcile 04 同口径）。
 */
import type { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type { SqlExecutor } from '../../src/db/query';
import {
  deleteExpiredAuditLogsBatch,
  auditLogsRetentionCutoff,
} from '../../src/ops/audit-retention';
import {
  deleteExpiredHistoryBatch,
  historyRetentionCutoff,
} from '../../src/ops/history-retention';
import {
  deleteExpiredNotificationsBatch,
  notificationRetentionCutoffs,
} from '../../src/ops/notifications-retention';
import {
  deleteOfflineRenderClientsBatch,
  deleteTerminalRenderTasksBatch,
  renderRetentionCutoffs,
} from '../../src/ops/render-retention';
import {
  cleanJobTables,
  closeTestPool,
  createFamilyFixture,
  prepareMigratedDatabase,
  type FamilyFixture,
} from '../support/database-fixture';

const DAY_MS = 24 * 60 * 60 * 1_000;

let pool: Pool;
let executor: SqlExecutor;
let family: FamilyFixture;

/** 相对当前时刻的日期。 */
function daysAgo(days: number): Date {
  return new Date(Date.now() - days * DAY_MS);
}

/** 插入一条通知（state 与两个时间列显式指定）。 */
async function insertNotification(state: string, createdAt: Date, readAt: Date | null): Promise<string> {
  const result = await pool.query<{ id: string }>(
    `INSERT INTO notifications
       (id, family_id, member_id, kind, title, state, dedupe_key, created_at, read_at)
     VALUES (gen_random_uuid(), $1, NULL, 'system', '保留期测试通知', $2,
             'retention-' || gen_random_uuid()::text, $3, $4)
     RETURNING id`,
    [family.familyId, state, createdAt, readAt],
  );
  return result.rows[0]!.id;
}

/** 插入一条审计。 */
async function insertAudit(createdAt: Date): Promise<string> {
  const result = await pool.query<{ id: string }>(
    `INSERT INTO audit_logs (id, action, result, summary, created_at)
     VALUES (gen_random_uuid(), 'test.retention', 'success', '{}'::jsonb, $1)
     RETURNING id`,
    [createdAt],
  );
  return result.rows[0]!.id;
}

/** 插入物品并返回 id（保留清理只依赖 family/item 归属）。 */
async function insertItem(name = '保留期测试物品'): Promise<string> {
  const result = await pool.query<{ id: string }>(
    `INSERT INTO items (id, family_id, name) VALUES (gen_random_uuid(), $1, $2) RETURNING id`,
    [family.familyId, name],
  );
  return result.rows[0]!.id;
}

/** 插入库存聚合行并返回 id。 */
async function insertInventory(itemId: string): Promise<string> {
  const result = await pool.query<{ id: string }>(
    `INSERT INTO item_inventory (id, family_id, item_id, total, remaining, unit)
     VALUES (gen_random_uuid(), $1, $2, 10, 10, '件') RETURNING id`,
    [family.familyId, itemId],
  );
  return result.rows[0]!.id;
}

/** 插入物品移动历史。 */
async function insertItemMove(itemId: string, createdAt: Date): Promise<void> {
  await pool.query(
    `INSERT INTO item_moves
       (id, family_id, item_id, from_state, to_state, reason, created_at)
     VALUES (gen_random_uuid(), $1, $2, '{}'::jsonb, '{}'::jsonb, 'move', $3)`,
    [family.familyId, itemId, createdAt],
  );
}

/** 插入库存流水。 */
async function insertStockLog(itemId: string, inventoryId: string, createdAt: Date): Promise<void> {
  await pool.query(
    `INSERT INTO stock_logs
       (id, family_id, item_id, inventory_id, action, amount, request_id, created_at)
     VALUES (gen_random_uuid(), $1, $2, $3, 'in', 1, 'retention-' || gen_random_uuid()::text, $4)`,
    [family.familyId, itemId, inventoryId, createdAt],
  );
}

/** 插入借还记录（outAt/returnedAt 显式指定；returnedAt=null 表示当前借出）。 */
async function insertBorrowRecord(itemId: string, outAt: Date, returnedAt: Date | null): Promise<void> {
  await pool.query(
    `INSERT INTO borrow_records
       (id, family_id, item_id, borrower_name, quantity, out_at, returned_at)
     VALUES (gen_random_uuid(), $1, $2, '借出人', 1, $3, $4)`,
    [family.familyId, itemId, outAt, returnedAt],
  );
}

/** 插入 AI 用量。 */
async function insertAiUsage(createdAt: Date): Promise<void> {
  await pool.query(
    `INSERT INTO ai_usage
       (id, family_id, kind, provider, model, call_version, status, created_at)
     VALUES (gen_random_uuid(), $1, 'add_item', 'test-provider', 'test-model', 'v1', 'ok', $2)`,
    [family.familyId, createdAt],
  );
}

/** 插入文件元数据行（purged/deleted 由参数控制）。 */
async function insertFileRow(input: {
  readonly state: 'deleted' | 'committed';
  readonly purged: boolean;
  readonly deletedAt: Date | null;
}): Promise<string> {
  const result = await pool.query<{ id: string }>(
    `INSERT INTO files
       (id, family_id, storage_key, sha256, mime, size_bytes, kind, state, meta, deleted_at)
     VALUES (gen_random_uuid(), $1, 'retention/' || gen_random_uuid()::text,
             decode(repeat('ab', 32), 'hex'), 'image/png', 10, 'item_photo', $2,
             $3::jsonb, $4)
     RETURNING id`,
    [
      family.familyId,
      input.state,
      JSON.stringify(input.purged ? { purged: true } : {}),
      input.deletedAt,
    ],
  );
  return result.rows[0]!.id;
}

/** 插入 Clay 模型（渲染任务外键只要求父模型存在）。 */
async function insertClayModel(): Promise<string> {
  const result = await pool.query<{ id: string }>(
    `INSERT INTO clay_models (id, scope, family_id, name, category, default_dims_cm)
     VALUES (gen_random_uuid(), 'family', $1, '保留期测试模型', '收纳', '[20,20,20]'::jsonb)
     RETURNING id`,
    [family.familyId],
  );
  return result.rows[0]!.id;
}

/** 插入终态/在途渲染任务。 */
async function insertRenderTask(
  modelId: string,
  state: 'validated' | 'failed' | 'queued',
  completedAt: Date | null,
  createdAt: Date,
): Promise<void> {
  await pool.query(
    `INSERT INTO clay_render_tasks
       (id, family_id, model_id, revision, purpose, kind, ir_hash, view_set_version, views,
        state, completed_at, created_at, updated_at)
     VALUES (gen_random_uuid(), $1, $2, NULL, 'model_render', 'final-five',
             repeat('a', 64), 'views-v1', '[]'::jsonb, $3, $4, $5, $5)`,
    [family.familyId, modelId, state, completedAt, createdAt],
  );
}

/** 插入渲染客户端。 */
async function insertRenderClient(state: 'online' | 'offline', updatedAt: Date): Promise<void> {
  await pool.query(
    `INSERT INTO clay_render_clients
       (id, family_id, user_id, client_key, renderer_version, platform, max_concurrent,
        state, capabilities, last_heartbeat_at, expires_at, lease_expires_at, created_at, updated_at)
     VALUES (gen_random_uuid(), $1, $2, 'client-' || gen_random_uuid()::text, 'renderer/1', 'web',
             1, $3, '{}'::jsonb, $4, $4::timestamptz + interval '1 hour',
             $4::timestamptz + interval '1 hour', $4, $4)`,
    [family.familyId, family.userId, state, updatedAt],
  );
}

/** 读取表内剩余 id 集合。 */
async function remainingIds(table: string): Promise<Set<string>> {
  const result = await pool.query<{ id: string }>(`SELECT id FROM ${table}`);
  return new Set(result.rows.map((row) => row.id));
}

beforeAll(async () => {
  pool = await prepareMigratedDatabase();
  executor = { query: pool.query.bind(pool) };
});

beforeEach(async () => {
  // 每个用例独立数据：清空本文件涉及的业务表，并在清理后重建最小身份链夹具
  // （与其他集成测试一致：身份行放在 beforeEach 创建，避免被清场语句波及）。
  await pool.query(
    `TRUNCATE notifications, audit_logs, clay_render_tasks, clay_render_clients, clay_models,
              files, item_moves, stock_logs, borrow_records, ai_usage, item_inventory, items CASCADE`,
  );
  await cleanJobTables(pool);
  family = await createFamilyFixture(pool);
});

afterAll(async () => {
  await closeTestPool(pool);
});

describe('通知保留期清理', () => {
  it('已读 90 天/未读 180 天到期删除；未到期的已读/未读均保留；重复执行幂等', async () => {
    const expiredRead = await insertNotification('read', daysAgo(100), daysAgo(100));
    // 忽略态没有 read_at 时按 created_at 判定。
    const expiredDismissed = await insertNotification('dismissed', daysAgo(120), null);
    const expiredUnread = await insertNotification('unread', daysAgo(200), null);
    const recentRead = await insertNotification('read', daysAgo(80), daysAgo(80));
    const recentUnread = await insertNotification('unread', daysAgo(170), null);
    const handled = await insertNotification('handled', daysAgo(100), daysAgo(99));

    const cutoffs = notificationRetentionCutoffs(new Date());
    expect(await deleteExpiredNotificationsBatch(executor, cutoffs, 100)).toBe(4);
    // 幂等复跑：已删除行不再满足条件。
    expect(await deleteExpiredNotificationsBatch(executor, cutoffs, 100)).toBe(0);

    expect(await remainingIds('notifications')).toEqual(
      new Set([recentRead, recentUnread]),
    );
    void expiredRead;
    void expiredDismissed;
    void expiredUnread;
    void handled;
  });
});

describe('审计保留期清理', () => {
  it('只看 created_at 365 天：超期删除、未到期保留、重复执行幂等', async () => {
    const expired = await insertAudit(daysAgo(400));
    const recent = await insertAudit(daysAgo(300));
    const cutoff = auditLogsRetentionCutoff(new Date());
    expect(await deleteExpiredAuditLogsBatch(executor, cutoff, 100)).toBe(1);
    expect(await deleteExpiredAuditLogsBatch(executor, cutoff, 100)).toBe(0);
    expect(await remainingIds('audit_logs')).toEqual(new Set([recent]));
    void expired;
  });
});

describe('历史记录保留期清理', () => {
  it('移动/流水/AI 用量 365 天：超期删除、未到期保留、幂等', async () => {
    const itemId = await insertItem();
    const inventoryId = await insertInventory(itemId);
    await insertItemMove(itemId, daysAgo(400));
    await insertItemMove(itemId, daysAgo(300));
    await insertStockLog(itemId, inventoryId, daysAgo(400));
    await insertStockLog(itemId, inventoryId, daysAgo(300));
    await insertAiUsage(daysAgo(400));
    await insertAiUsage(daysAgo(300));

    const now = new Date();
    expect(await deleteExpiredHistoryBatch(executor, 'item_moves', historyRetentionCutoff(now, 'item_moves'), 100)).toBe(1);
    expect(await deleteExpiredHistoryBatch(executor, 'stock_logs', historyRetentionCutoff(now, 'stock_logs'), 100)).toBe(1);
    expect(await deleteExpiredHistoryBatch(executor, 'ai_usage', historyRetentionCutoff(now, 'ai_usage'), 100)).toBe(1);
    // 幂等复跑。
    expect(await deleteExpiredHistoryBatch(executor, 'item_moves', historyRetentionCutoff(now, 'item_moves'), 100)).toBe(0);
    expect(await deleteExpiredHistoryBatch(executor, 'stock_logs', historyRetentionCutoff(now, 'stock_logs'), 100)).toBe(0);
    expect(await deleteExpiredHistoryBatch(executor, 'ai_usage', historyRetentionCutoff(now, 'ai_usage'), 100)).toBe(0);

    expect((await pool.query('SELECT 1 FROM item_moves')).rowCount).toBe(1);
    expect((await pool.query('SELECT 1 FROM stock_logs')).rowCount).toBe(1);
    expect((await pool.query('SELECT 1 FROM ai_usage')).rowCount).toBe(1);
  });

  it('借还记录只删已归还且超 365 天：当前借出活记录任何年龄都保留', async () => {
    const itemId = await insertItem();
    await insertBorrowRecord(itemId, daysAgo(400), daysAgo(390));
    await insertBorrowRecord(itemId, daysAgo(400), daysAgo(300));
    // 未归还：即使借出 500 天也必须保留（物品详情的“当前借出”状态）。
    await insertBorrowRecord(itemId, daysAgo(500), null);

    const cutoff = historyRetentionCutoff(new Date(), 'borrow_records');
    expect(await deleteExpiredHistoryBatch(executor, 'borrow_records', cutoff, 100)).toBe(1);
    expect(await deleteExpiredHistoryBatch(executor, 'borrow_records', cutoff, 100)).toBe(0);
    const rows = await pool.query<{ returned_at: Date | null }>('SELECT returned_at FROM borrow_records');
    expect(rows.rows).toHaveLength(2);
    expect(rows.rows.some((row) => row.returned_at === null)).toBe(true);
  });

  it('purged 文件元数据行 90 天且无引用才删：未 purged/未到期/有引用均保留', async () => {
    const expiredPurged = await insertFileRow({ state: 'deleted', purged: true, deletedAt: daysAgo(100) });
    const recentPurged = await insertFileRow({ state: 'deleted', purged: true, deletedAt: daysAgo(60) });
    const notPurged = await insertFileRow({ state: 'deleted', purged: false, deletedAt: daysAgo(200) });
    const committed = await insertFileRow({ state: 'committed', purged: false, deletedAt: null });
    // 防御性引用：即使 meta.purged=true，只要仍有 file_refs 引用就不删除。
    const referenced = await insertFileRow({ state: 'deleted', purged: true, deletedAt: daysAgo(100) });
    await pool.query(
      `INSERT INTO file_refs (file_id, owner_type, owner_id)
       VALUES ($1, 'item', '00000000-0000-4000-8000-00000000ffff')`,
      [referenced],
    );

    const cutoff = historyRetentionCutoff(new Date(), 'files');
    expect(await deleteExpiredHistoryBatch(executor, 'files', cutoff, 100)).toBe(1);
    expect(await deleteExpiredHistoryBatch(executor, 'files', cutoff, 100)).toBe(0);
    expect(await remainingIds('files')).toEqual(
      new Set([recentPurged, notPurged, committed, referenced]),
    );
    void expiredPurged;
  });
});

describe('客户端渲染保留期清理', () => {
  it('终态任务 30 天/离线客户端 7 天：到期删除、在途与在线保留、幂等', async () => {
    const modelId = await insertClayModel();
    await insertRenderTask(modelId, 'validated', daysAgo(40), daysAgo(41));
    await insertRenderTask(modelId, 'failed', daysAgo(10), daysAgo(11));
    // 在途任务即使创建很久也不在保留清理范围（由租约扫描器处理）。
    await insertRenderTask(modelId, 'queued', null, daysAgo(60));

    await insertRenderClient('offline', daysAgo(10));
    await insertRenderClient('offline', daysAgo(3));
    await insertRenderClient('online', daysAgo(30));

    const cutoffs = renderRetentionCutoffs(new Date());
    expect(await deleteTerminalRenderTasksBatch(executor, cutoffs.tasksBefore, 100)).toBe(1);
    expect(await deleteOfflineRenderClientsBatch(executor, cutoffs.clientsBefore, 100)).toBe(1);
    // 幂等复跑。
    expect(await deleteTerminalRenderTasksBatch(executor, cutoffs.tasksBefore, 100)).toBe(0);
    expect(await deleteOfflineRenderClientsBatch(executor, cutoffs.clientsBefore, 100)).toBe(0);

    const tasks = await pool.query<{ state: string }>('SELECT state FROM clay_render_tasks ORDER BY state');
    expect(tasks.rows.map((row) => row.state)).toEqual(['failed', 'queued']);
    const clients = await pool.query<{ state: string }>('SELECT state FROM clay_render_clients ORDER BY state');
    expect(clients.rows.map((row) => row.state)).toEqual(['offline', 'online']);
  });
});
