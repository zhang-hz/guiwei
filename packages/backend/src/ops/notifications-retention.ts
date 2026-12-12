/**
 * 通知保留期清理（notifications）。
 *
 * 职责：为 `ops.cleanup` 的 `notifications-retention` 目标提供分批、条件删除：
 * - 已读/忽略/已处理（`state IN ('read','dismissed','handled')`）：`COALESCE(read_at, created_at)`
 *   早于「当前时刻 - 已读保留期」的行删除；
 * - 未读（`state = 'unread'`）：`created_at` 早于「当前时刻 - 未读保留期」的行删除；未读提醒保留更久，
 *   避免用户尚未看到的提醒先消失；
 * - 单次只删一批（LIMIT），由调用方循环并上报进度；条件删除天然幂等（删过的行不再满足条件）。
 *
 * 边界：不删除未到保留期的行（含未读）；不写审计（由 handler 按批写 `ops.notifications.cleanup`，
 * 与其它 ops 清理目标同口径）；不处理 reminder 配置行（活配置，无保留期）、不实现用户手动清空
 * （notify 域已有 `POST /notify/clear`）。
 *
 * 依赖方向：只依赖 `SqlExecutor` 与 jobs 保留期的通用截止时刻工具；不依赖 notify 域 service/路由，
 * 避免业务模块引入清理调度（保留期执行面统一在 ops 层）。
 *
 * 权威文档：`docs/architecture/backend/persistence.md` §8；`backend.md` §7.5。
 *
 * 维护归属：平台域后端（backend-platform）。
 */
import type { SqlExecutor } from '../db/query.js';
import { retentionCutoff } from '../jobs/retention.js';

/** 已读/忽略/已处理通知默认保留期（天）。 */
export const DEFAULT_NOTIFICATIONS_READ_RETENTION_DAYS = 90;
/** 未读通知默认保留期（天）；长于已读，保证未读提醒不会先于已读历史消失。 */
export const DEFAULT_NOTIFICATIONS_UNREAD_RETENTION_DAYS = 180;
/** 单批默认删除上限（避免长事务）。 */
export const NOTIFICATIONS_RETENTION_BATCH_LIMIT = 500;

/** 通知清理截止时刻（按状态分组）。 */
export interface NotificationRetentionCutoffs {
  /** 已读/忽略/已处理状态的保留截止时刻：`COALESCE(read_at, created_at)` 早于该时刻才删除。 */
  readonly readBefore: Date;
  /** 未读状态的保留截止时刻：`created_at` 早于该时刻才删除。 */
  readonly unreadBefore: Date;
}

/**
 * 计算通知清理截止时刻。
 *
 * @param now 判定基准时刻（活库清理传当前时间）。
 * @param options 保留期覆盖（天）；缺省取文档默认值 90/180。
 * @returns 已读与未读两组截止时刻。
 */
export function notificationRetentionCutoffs(
  now: Date,
  options: { readonly readDays?: number; readonly unreadDays?: number } = {},
): NotificationRetentionCutoffs {
  return {
    readBefore: retentionCutoff(now, options.readDays ?? DEFAULT_NOTIFICATIONS_READ_RETENTION_DAYS),
    unreadBefore: retentionCutoff(now, options.unreadDays ?? DEFAULT_NOTIFICATIONS_UNREAD_RETENTION_DAYS),
  };
}

/** 单批上限收敛到 1..5000；非法/非正值回落默认批次。 */
function normalizeBatchLimit(limit: number): number {
  const requested = Number.isFinite(limit) ? Math.trunc(limit) : 0;
  return requested >= 1 ? Math.min(5000, requested) : NOTIFICATIONS_RETENTION_BATCH_LIMIT;
}

/**
 * 删除一批超过保留期的通知。
 *
 * @param executor SQL 执行器（调用方事务内）。
 * @param cutoffs 已读/未读截止时刻（见 {@link notificationRetentionCutoffs}）。
 * @param limit 单批上限（正整数；越界收敛到 1..5000）。
 * @returns 实际删除行数（0 表示已无超期通知）。
 */
export async function deleteExpiredNotificationsBatch(
  executor: SqlExecutor,
  cutoffs: NotificationRetentionCutoffs,
  limit: number = NOTIFICATIONS_RETENTION_BATCH_LIMIT,
): Promise<number> {
  const batchSize = normalizeBatchLimit(limit);
  const result = await executor.query(
    `DELETE FROM notifications
      WHERE ctid IN (
        SELECT ctid FROM notifications
         WHERE (state IN ('read', 'dismissed', 'handled')
                AND COALESCE(read_at, created_at) < $1)
            OR (state = 'unread' AND created_at < $2)
         ORDER BY created_at ASC
         LIMIT $3
      )`,
    [cutoffs.readBefore, cutoffs.unreadBefore, batchSize],
  );
  return result.rowCount ?? 0;
}
