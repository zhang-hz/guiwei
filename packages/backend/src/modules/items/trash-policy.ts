/**
 * 回收站保留策略（纯常量/纯函数，无 IO）。
 *
 * 职责：定义物品软删后的回收站保留期（30 天）与到期判定，供 items 仓储过滤、
 * 恢复限制与 `ops.cleanup` 任务化清理共用，避免多处硬编码不一致。
 *
 * 边界：只表达时间窗口；不读写数据库、不决定清理调度（调度由 worker `ops.cleanup` 负责）。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §7.6（回收站 30 天）；
 * `docs/architecture/backend/domain-model.md`（物品生命周期）。
 */

/** 回收站保留期（天）：软删后 30 天内可恢复，到期后不可恢复并由清理任务彻底删除。 */
export const TRASH_RETENTION_DAYS = 30;

/** 一天毫秒数（供纯函数换算）。 */
const DAY_MS = 24 * 60 * 60 * 1_000;

/**
 * 计算回收站到期截止时刻：`now - retentionDays` 之前软删的物品视为已到期。
 *
 * @param now 当前时刻。
 * @param retentionDays 保留期（天，默认 {@link TRASH_RETENTION_DAYS}）。
 * @returns 截止时刻（早于该时刻的软删物品已到期）。
 */
export function trashCutoff(now: Date, retentionDays: number = TRASH_RETENTION_DAYS): Date {
  return new Date(now.getTime() - retentionDays * DAY_MS);
}

/**
 * 计算物品的回收站到期时刻（用于 DTO 展示剩余天数）。
 *
 * @param deletedAt 软删时刻。
 * @param retentionDays 保留期（天，默认 {@link TRASH_RETENTION_DAYS}）。
 * @returns 到期时刻。
 */
export function trashPurgeAt(deletedAt: Date, retentionDays: number = TRASH_RETENTION_DAYS): Date {
  return new Date(deletedAt.getTime() + retentionDays * DAY_MS);
}
