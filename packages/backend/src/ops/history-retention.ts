/**
 * 历史记录保留期清理（物品移动/库存流水/借还记录/AI 用量/purged 文件行）。
 *
 * 职责：为 `ops.cleanup` 的 `history-retention` 目标提供分批、按表条件删除：
 * - `item_moves`（物品移动历史）：默认保留 365 天；
 * - `stock_logs`（库存流水）：默认保留 365 天；
 * - `borrow_records`（借还记录）：默认保留 365 天，**只删除已归还记录**（`returned_at IS NOT NULL`），
 *   未归还记录是物品详情“当前借出”的活状态，任何年龄都保留；
 * - `ai_usage`（AI 调用计量）：默认保留 365 天；
 * - `files` 中已物理回收的元数据行（`state='deleted'`、`meta.purged=true`）：默认保留 90 天，
 *   且要求无任何 `file_refs` 引用（防御性条件，避免级联删除仍在使用的引用）。
 *
 * 约束：表名只能来自 {@link HISTORY_RETENTION_TABLES} 白名单；单次调用只删一批（LIMIT），由调用方
 * 循环并上报进度；条件删除天然幂等；`files` 只删元数据行（对象字节已由媒体 GC 回收）。
 *
 * 边界：不删除 `item_events`（模型回退依赖 `model_changed` 历史）与 `label_prints`/`codes`
 * （设计长期保留）；不删除未到期行；不写审计（由 handler 按表按批写 `ops.history.cleanup`）。
 *
 * 依赖方向：只依赖 `SqlExecutor` 与 jobs 保留期的通用截止时刻工具；不反向依赖 items/inventory/ai/media
 * 域模块（保留期执行面统一在 ops 层，避免业务模块引入清理调度）。
 *
 * 权威文档：`docs/architecture/backend/persistence.md` §8；`backend.md` §7.5。
 *
 * 维护归属：平台域后端（backend-platform）。
 */
import type { SqlExecutor } from '../db/query.js';
import { retentionCutoff } from '../jobs/retention.js';

/**
 * 支持历史保留清理的表白名单。
 *
 * @remarks 名称同时用于审计 `entity_type` 与 invariant 04 的 check 前缀，改动需同步
 * `scripts/db/reconcile/04_lifecycle.sql`、`scripts/db/repair/repair_expired_rows.sql` 与
 * `ops.cleanup` 的 `history-retention` 目标。
 */
export const HISTORY_RETENTION_TABLES = Object.freeze([
  'item_moves',
  'stock_logs',
  'borrow_records',
  'ai_usage',
  'files',
] as const);

/** 历史保留表名。 */
export type HistoryRetentionTable = (typeof HISTORY_RETENTION_TABLES)[number];

/** 各表默认保留期（天）；口径见 `persistence.md` §8。 */
export const HISTORY_RETENTION_DAYS: Readonly<Record<HistoryRetentionTable, number>> = Object.freeze({
  item_moves: 365,
  stock_logs: 365,
  borrow_records: 365,
  ai_usage: 365,
  // 物理对象已回收，仅保留元数据行 90 天供存储用量/追溯消失期参考；到期删除行本身。
  files: 90,
});

/** 单批默认删除上限（避免长事务）。 */
export const HISTORY_RETENTION_BATCH_LIMIT = 500;

/**
 * 计算某历史表的清理截止时刻。
 *
 * @param now 判定基准时刻（活库清理传当前时间）。
 * @param table 历史保留表名（必须来自白名单）。
 * @param days 保留期覆盖（天）；缺省取 {@link HISTORY_RETENTION_DAYS}。
 * @returns 早于该时刻的行才删除。
 * @throws {Error} `table` 不在白名单时抛出（调用方缺陷，不静默跳过）。
 */
export function historyRetentionCutoff(
  now: Date,
  table: HistoryRetentionTable,
  days?: number,
): Date {
  const configured = HISTORY_RETENTION_DAYS[table];
  if (configured === undefined) {
    throw new Error(`不是历史保留白名单表：${String(table)}`);
  }
  return retentionCutoff(now, days ?? configured);
}

/** 单批上限收敛到 1..5000；非法/非正值回落默认批次。 */
function normalizeBatchLimit(limit: number): number {
  const requested = Number.isFinite(limit) ? Math.trunc(limit) : 0;
  return requested >= 1 ? Math.min(5000, requested) : HISTORY_RETENTION_BATCH_LIMIT;
}

/** 普通按 `created_at` 判定的历史表：删除一批早于截止时刻的行。 */
async function deleteByCreatedAt(
  executor: SqlExecutor,
  table: 'item_moves' | 'stock_logs' | 'ai_usage',
  cutoff: Date,
  batchSize: number,
): Promise<number> {
  const result = await executor.query(
    `DELETE FROM ${table}
      WHERE ctid IN (
        SELECT ctid FROM ${table}
         WHERE created_at < $1
         ORDER BY created_at ASC
         LIMIT $2
      )`,
    [cutoff, batchSize],
  );
  return result.rowCount ?? 0;
}

/**
 * 删除一批超过保留期的历史记录行。
 *
 * @param executor SQL 执行器（调用方事务内）。
 * @param table 历史保留表名（必须来自 {@link HISTORY_RETENTION_TABLES}）。
 * @param cutoff 保留截止时刻（见 {@link historyRetentionCutoff}）。
 * @param limit 单批上限（正整数；越界收敛到 1..5000）。
 * @returns 实际删除行数（0 表示该表已无超期行）。
 * @throws {Error} `table` 不在白名单时抛出（不执行任意 SQL）。
 */
export async function deleteExpiredHistoryBatch(
  executor: SqlExecutor,
  table: HistoryRetentionTable,
  cutoff: Date,
  limit: number = HISTORY_RETENTION_BATCH_LIMIT,
): Promise<number> {
  if (HISTORY_RETENTION_DAYS[table] === undefined) {
    throw new Error(`不是历史保留白名单表：${String(table)}`);
  }
  const batchSize = normalizeBatchLimit(limit);
  switch (table) {
    case 'item_moves':
    case 'stock_logs':
    case 'ai_usage':
      return deleteByCreatedAt(executor, table, cutoff, batchSize);
    case 'borrow_records': {
      // 未归还记录是“当前借出”的活状态：任何年龄都保留；只清已归还的历史。
      const result = await executor.query(
        `DELETE FROM borrow_records
          WHERE ctid IN (
            SELECT ctid FROM borrow_records
             WHERE returned_at IS NOT NULL AND returned_at < $1
             ORDER BY returned_at ASC
             LIMIT $2
          )`,
        [cutoff, batchSize],
      );
      return result.rowCount ?? 0;
    }
    case 'files': {
      // 物理对象已由媒体 GC 回收；只删 purged 元数据行，且必须无 file_refs 引用（防御级联）。
      const result = await executor.query(
        `DELETE FROM files
          WHERE ctid IN (
            SELECT f.ctid FROM files f
             WHERE f.state = 'deleted'
               AND f.deleted_at IS NOT NULL
               AND f.deleted_at < $1
               AND COALESCE((f.meta ->> 'purged')::boolean, false)
               AND NOT EXISTS (SELECT 1 FROM file_refs r WHERE r.file_id = f.id)
             ORDER BY f.deleted_at ASC
             LIMIT $2
          )`,
        [cutoff, batchSize],
      );
      return result.rowCount ?? 0;
    }
    default:
      // 类型收窄兜底：白名单新增表但未实现删除分支时显式失败，避免静默跳过。
      throw new Error('历史保留表缺少删除实现');
  }
}
