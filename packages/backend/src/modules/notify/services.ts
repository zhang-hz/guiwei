/**
 * 通知域组合根：装配通知/提醒/扫描服务，并提供首页通知端口适配器。
 *
 * 职责：API 与 Worker 组合根只调用本文件装配 notify 服务图；跨模块读取（待归位/库存计数）
 * 通过注入端口表达（BIM-4），notify 模块不直接查询 items/inventory 表。
 *
 * 权威文档：`docs/architecture/implementation/backend.md` §3.3（组合根）；
 * `docs/architecture/implementation/data-and-api.md` §7.13、§7.15。
 *
 * 约束：不读取 `process.env`、不创建连接池；服务图在宿主生命周期内复用。
 *
 * 维护归属：通知与提醒。
 */
import type { Notification } from '@guiwei/shared';

import type { UnitOfWork } from '../../db/uow.js';
import type { HomeNotifySummaryPort } from '../home/home-service.js';
import type { ItemService } from '../items/service.js';
import { createNotificationService, type NotificationService } from './notification-service.js';
import { createReminderService, type ReminderService } from './reminder-service.js';
import { createReminderScanService, type ReminderScanService } from './scan-service.js';
import type { InventoryRiskReader } from '../inventory/risk-reader.js';
import type { NotifyInboxPort, NotifyInventoryPort } from './types.js';

/** 组合根选项。 */
export interface CreateNotifyServicesOptions {
  /** 事务边界（只读查询与首页汇总）。 */
  readonly uow: UnitOfWork;
  /** 待归位物品计数端口（items 模块实现）。 */
  readonly inbox: NotifyInboxPort;
  /** 库存派生计数端口（inventory 模块实现；未就绪时省略）。 */
  readonly inventory?: NotifyInventoryPort;
  /** 时钟注入（测试确定性）。 */
  readonly clock?: () => Date;
}

/** 通知域服务集合。 */
export interface NotifyServices {
  /** 通知服务。 */
  readonly notifications: NotificationService;
  /** 提醒规则服务。 */
  readonly reminders: ReminderService;
  /** 提醒扫描服务。 */
  readonly scan: ReminderScanService;
}

/**
 * 装配通知域服务集合。
 *
 * @param options 事务、计数端口与时钟。
 * @returns 通知/提醒/扫描服务。
 */
export function createNotifyServices(options: CreateNotifyServicesOptions): NotifyServices {
  const notifications = createNotificationService();
  const reminders = createReminderService();
  const scan = createReminderScanService({
    notifications,
    reminders,
    inbox: options.inbox,
    ...(options.inventory === undefined ? {} : { inventory: options.inventory }),
    ...(options.clock === undefined ? {} : { clock: options.clock }),
  });
  return { notifications, reminders, scan };
}

/**
 * 把 items 服务适配为待归位计数端口（组合根使用）。
 *
 * @param items 物品服务（只调用只读计数方法）。
 * @returns 待归位计数端口。
 * @remarks 计数只按 `familyId` 过滤；`ItemScope` 的其他字段不参与计数，用固定占位值保持端口形状。
 */
export function createInboxCountPort(items: ItemService): NotifyInboxPort {
  return {
    async countInbox(familyId: string): Promise<number> {
      return items.countItems(
        { familyId, userId: 'notify-scan', memberId: 'notify-scan', role: 'owner' },
        { inbox: true },
      );
    },
  };
}

/**
 * 把库存风险读模型适配为提醒扫描库存端口（与 home/admin 共用同一读模型口径）。
 *
 * @param risk inventory 模块提供的只读读模型。
 * @returns 提醒扫描库存端口。
 */
export function createNotifyInventoryPort(risk: InventoryRiskReader): NotifyInventoryPort {
  return {
    counts: (familyId) => risk.getFamilyRiskCounts(familyId),
  };
}

/**
 * 把通知服务适配为首页通知汇总端口（`HomeSummaryResponse.reminders/unreadCount`）。
 *
 * @param notifications 通知服务。
 * @param uow 事务边界（首页使用连接池只读查询）。
 * @returns 首页通知汇总端口。
 */
export function createHomeNotifySummaryPort(
  notifications: NotificationService,
  uow: UnitOfWork,
): HomeNotifySummaryPort {
  const executor = { query: uow.pool.query.bind(uow.pool) };
  return {
    async summary(scope: { readonly familyId: string; readonly memberId: string; readonly userId: string }): Promise<{
      readonly reminders: readonly Notification[];
      readonly unreadCount: number;
    }> {
      return notifications.homeSummary(executor, scope);
    },
  };
}
