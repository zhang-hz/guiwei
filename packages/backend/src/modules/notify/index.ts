/**
 * 通知与提醒域（notify）模块入口。
 *
 * 职责：对外暴露通知/提醒/扫描服务、组合根与首页通知端口适配器；API 路由与 Worker handler
 * 只经本入口装配，不直接写 `notifications`/`reminders` SQL。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §7.13、§7.15；
 * `docs/architecture/backend/jobs-and-events.md` §定时器；ADR-110/147。
 *
 * 维护归属：通知与提醒。
 */
export {
  NotifyDomainError,
  invalidNotifyCursor,
  isNotifyDomainError,
  notifyNotFound,
} from './errors.js';
export {
  NotificationService,
  createNotificationService,
  decodeNotifyCursor,
  HOME_REMINDER_LIMIT,
  NOTIFY_CLEAR_AUDIT_ACTION,
  mapNotificationDto,
  type ListNotificationsQuery,
} from './notification-service.js';
export {
  P0_REMINDER_TYPES,
  ReminderService,
  createReminderService,
  mapReminderDto,
} from './reminder-service.js';
export {
  notifyJobTerminal,
  notifyMemberJoined,
  notifyMemberLeft,
  notifyMemberRoleChanged,
  notifyOwnershipTransferred,
  type JobTerminalNotificationInput,
  type MemberJoinedNotificationInput,
  type MemberLeftNotificationInput,
  type MemberRoleChangedNotificationInput,
  type OwnershipTransferredNotificationInput,
} from './event-notifier.js';
export {
  MAX_FAMILIES_PER_SCAN,
  ReminderScanService,
  createReminderScanService,
  type ReminderScanServiceOptions,
} from './scan-service.js';
export {
  createHomeNotifySummaryPort,
  createInboxCountPort,
  createNotifyInventoryPort,
  createNotifyServices,
  type CreateNotifyServicesOptions,
  type NotifyServices,
} from './services.js';
export type {
  ClearNotificationsAudit,
  CreateNotificationInput,
  ListNotificationsInput,
  NotificationRow,
  NotifyInboxPort,
  NotifyInventoryPort,
  NotifyViewer,
  ReminderRow,
  ScanFamilyResult,
} from './types.js';
