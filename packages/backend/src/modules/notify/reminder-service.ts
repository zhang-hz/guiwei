/**
 * 提醒规则服务：家庭级提醒规则的惰性初始化、读取与开关注入。
 *
 * 职责：
 * - `ensureDefaults`：为家庭补齐首版提醒类型（`low_stock`/`expiring`/`expired`/`inbox`）的规则行；
 *   初始 `enabled` 取自 `families.settings.notifications`，已存在的行不覆盖（管理员开关优先）；
 * - `list`：返回家庭提醒规则 DTO（成员可读）；
 * - `update`：只切 `enabled`（阈值/窗口/免打扰在家庭设置与扫描逻辑，不在本表重复）。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §7.13（提醒端点、阈值单一来源）；
 * `docs/architecture/backend/notifications.md`（家庭规则 vs 成员偏好两层）。
 *
 * 约束：提醒规则是家庭级数据，成员只读；`borrow_due`/`seasonal` 为 P1 保留，首版不创建。
 * 首次读取时惰性初始化（无独立 seed 入口且幂等）；初始化与业务读同一事务，失败回滚。
 *
 * 维护归属：通知与提醒。
 */
import type { ReminderListResponse, ReminderResponse, Reminder } from '@guiwei/shared';

import type { SqlExecutor } from '../../db/query.js';
import type { FamilySettings } from '@guiwei/shared';
import {
  ensureReminderRows,
  listReminderRows,
  selectFamilySettings,
  updateReminderRow,
  type EnsureReminderInput,
} from './repository.js';
import { notifyNotFound } from './errors.js';
import type { NotifyViewer, ReminderRow } from './types.js';

/** 首版产生的提醒类型（顺序即列表展示顺序）。 */
export const P0_REMINDER_TYPES = ['low_stock', 'expiring', 'expired', 'inbox'] as const;

/** 提醒类型 → 家庭设置开关（`expired` 无独立开关，跟随 `expiring`，见契约阈值单一来源）。 */
function reminderEnabled(settings: FamilySettings, type: (typeof P0_REMINDER_TYPES)[number]): boolean {
  const notifications = settings.notifications;
  switch (type) {
    case 'low_stock':
      return notifications.lowStock;
    case 'expiring':
    case 'expired':
      return notifications.expiring;
    case 'inbox':
      return notifications.inbox;
    default:
      return false;
  }
}

/** 行 → 共享 `Reminder` DTO。 */
export function mapReminderDto(row: ReminderRow): Reminder {
  return {
    id: row.id,
    type: row.type,
    enabled: row.enabled,
    lastRunAt: row.last_run_at?.toISOString() ?? null,
    nextRunAt: row.next_run_at?.toISOString() ?? null,
    updatedAt: row.updated_at.toISOString(),
  };
}

/** 提醒规则服务。 */
export class ReminderService {
  /**
   * 补齐家庭提醒规则（幂等；只插入缺失类型）。
   *
   * @param executor 事务执行器。
   * @param familyId 家庭 id。
   * @param settings 家庭设置（缺省读取一次）。
   * @param now 当前时刻（首次扫描时间基准）。
   * @returns 新插入行数。
   */
  public async ensureDefaults(
    executor: SqlExecutor,
    familyId: string,
    now: Date,
    settings?: FamilySettings,
  ): Promise<number> {
    const resolved = settings ?? (await selectFamilySettings(executor, familyId))?.settings;
    if (resolved === undefined) {
      return 0;
    }
    const entries: EnsureReminderInput[] = P0_REMINDER_TYPES.map((type) => ({
      type,
      enabled: reminderEnabled(resolved, type),
      nextRunAt: now,
    }));
    return ensureReminderRows(executor, familyId, entries);
  }

  /**
   * 读取家庭提醒规则（首次读取惰性初始化）。
   *
   * @param executor 事务执行器。
   * @param viewer 查看者作用域。
   * @param now 当前时刻（初始化基准）。
   * @returns 契约 `ReminderListResponse`。
   * @throws {@link NotifyDomainError} 家庭不存在（404）。
   */
  public async list(
    executor: SqlExecutor,
    viewer: NotifyViewer,
    now: Date,
  ): Promise<ReminderListResponse> {
    const family = await selectFamilySettings(executor, viewer.familyId);
    if (family === null) {
      throw notifyNotFound('家庭');
    }
    await this.ensureDefaults(executor, viewer.familyId, now, family.settings);
    const rows = await listReminderRows(executor, viewer.familyId);
    return { items: rows.map(mapReminderDto) };
  }

  /**
   * 切换提醒规则开关（管理权限由路由校验；只改 `enabled`）。
   *
   * @param executor 事务执行器。
   * @param viewer 查看者作用域。
   * @param reminderId 提醒 id。
   * @param patch 开关。
   * @returns 契约 `ReminderResponse`。
   * @throws {@link NotifyDomainError} 不存在/跨家庭（404）。
   */
  public async update(
    executor: SqlExecutor,
    viewer: NotifyViewer,
    reminderId: string,
    patch: { readonly enabled?: boolean },
  ): Promise<ReminderResponse> {
    const row = await updateReminderRow(executor, viewer.familyId, reminderId, patch);
    if (row === null) {
      throw notifyNotFound('提醒规则');
    }
    return { reminder: mapReminderDto(row) };
  }
}

/** 创建提醒规则服务。 */
export function createReminderService(): ReminderService {
  return new ReminderService();
}
