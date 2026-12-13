/**
 * 提醒与通知 DTO（data-and-api §7.13）。
 *
 * 职责：站内通知列表/已读/忽略/全部已读、提醒规则开关；
 * 通知是派生状态的物化投影，数量与有效期永远以库存/批次为准。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §7.13（通知端点）、§6.6（成员权限）；
 * ADR-110（站内提醒，不依赖 Web Push）、ADR-147（SSE 不推送业务数据）。
 *
 * 约束：提醒规则（是否生成）由家庭管理员维护；成员级 `mutedKinds` 只影响个人展示；
 * `dismissed` 进入免打扰窗口而非新状态；首页提醒卡是唯一汇入口，最多 5 条。
 */
import { z } from 'zod';

import '../zod-config.js';

import { NotificationKind, NotificationState, ReminderType } from '../enums.js';
import { CursorQuery, Timestamp } from './common.js';

/** 站内通知（`borrow_due/seasonal` 为 P1 预留，首版不产生）。 */
export const Notification = z.object({
  /** 通知 id。 */
  id: z.string(),
  /** 通知类型。 */
  kind: NotificationKind,
  /** 标题。 */
  title: z.string(),
  /** 正文（可空）。 */
  body: z.string().nullable(),
  /** 通知状态。 */
  state: NotificationState,
  /**
   * 关联对象（类型与 id 均可空）。
   *
   * @remarks 任务类通知（`type='job'`）额外携带深链与聚合投影：`runId` 用于直达具体 Run
   * （`jobId ≠ runId`）；`jobType` 是真实任务类型（如 `clay.generate`），供客户端渲染任务文案
   * 而不从标题猜测；`modelId`/`objectName` 提供“按对象聚合”所需的稳定对象身份与展示名。
   * 非任务目标或关联行已被保留策略清理时，这些字段为 null 或省略。
   */
  target: z.object({
    type: z.string().nullable(),
    id: z.string().nullable(),
    /** 生产 Run id（仅任务通知；无 Run 或已清理时 null/省略）。 */
    runId: z.string().nullable().optional(),
    /** 真实任务类型（仅任务通知；如 `clay.generate`）。 */
    jobType: z.string().nullable().optional(),
    /** 任务产出的对象 id（仅任务通知；模型类任务为模型 id）。 */
    modelId: z.string().nullable().optional(),
    /** 聚合对象类型（仅任务通知；模型类任务为 `model`，无对象时 null）。 */
    objectType: z.string().nullable().optional(),
    /** 对象展示名（仅任务通知；模型名；对象不存在时 null）。 */
    objectName: z.string().nullable().optional(),
    /** 事件状态（任务通知：`done`/`dead`/`canceled`），供客户端显示最新状态而不解析标题。 */
    eventStatus: z.string().nullable().optional(),
    /** 同一对象的未读任务通知数（按对象聚合的「×N」；无聚合时省略或 null）。 */
    occurrences: z.number().int().nonnegative().optional(),
  }),
  /** 创建时间（UTC）。 */
  createdAt: Timestamp,
  /** 已读时间（UTC，可空）。 */
  readAt: Timestamp.nullable(),
});
/** {@link Notification} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type Notification = z.infer<typeof Notification>;

/** 通知列表查询参数（游标分页 + 状态/类型筛选）。 */
export const NotificationsQuery = z.strictObject({
  ...CursorQuery.shape,
  /** 按状态筛选。 */
  state: NotificationState.optional(),
  /** 按类型筛选。 */
  kind: NotificationKind.optional(),
});
/** {@link NotificationsQuery} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type NotificationsQuery = z.infer<typeof NotificationsQuery>;

/** 通知列表响应；`unreadCount` 为未读总数（不受分页影响，驱动徽标）。 */
export const NotificationListResponse = z.object({
  /** 通知条目。 */
  items: z.array(Notification),
  /** 下一页游标；null 表示没有更多。 */
  nextCursor: z.string().nullable(),
  /** 是否还有更多。 */
  hasMore: z.boolean(),
  /** 未读总数。 */
  unreadCount: z.number().int().nonnegative(),
});
/** {@link NotificationListResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type NotificationListResponse = z.infer<typeof NotificationListResponse>;

/** 单条通知响应（已读/忽略后返回最新状态）。 */
export const NotificationResponse = z.object({
  /** 通知。 */
  notification: Notification,
});
/** {@link NotificationResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type NotificationResponse = z.infer<typeof NotificationResponse>;

/** 全部已读响应。 */
export const ReadAllResponse = z.object({
  /** 本次更新为已读的通知数量。 */
  updated: z.number().int(),
});
/** {@link ReadAllResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type ReadAllResponse = z.infer<typeof ReadAllResponse>;

/**
 * 全部清空响应。
 *
 * @remarks 清空是成员本人对「当前家庭中自己可见通知」的删除：家庭广播与直接发给本人的
 * 通知都会移除；已读、未读、已忽略状态不做区分。重复清空幂等，`deleted` 为 0。
 */
export const ClearNotificationsResponse = z.object({
  /** 本次删除的通知数量（重复清空为 0）。 */
  deleted: z.number().int().nonnegative(),
});
/** {@link ClearNotificationsResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type ClearNotificationsResponse = z.infer<typeof ClearNotificationsResponse>;

/** 通知 id 路径参数。 */
export const NotificationIdParams = z.strictObject({
  /** 通知 id。 */
  id: z.string(),
});
/** {@link NotificationIdParams} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type NotificationIdParams = z.infer<typeof NotificationIdParams>;

/** 提醒规则（`reminders` 行）；阈值/窗口不在此重复（见家庭设置）。 */
export const Reminder = z.object({
  /** 提醒 id。 */
  id: z.string(),
  /** 提醒类型。 */
  type: ReminderType,
  /** 唯一开关（家庭级是否生成该类提醒）。 */
  enabled: z.boolean(),
  /** 上次扫描时间（UTC，可空）。 */
  lastRunAt: Timestamp.nullable(),
  /** 下次扫描时间（UTC，可空）。 */
  nextRunAt: Timestamp.nullable(),
  /** 更新时间（UTC）。 */
  updatedAt: Timestamp,
});
/** {@link Reminder} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type Reminder = z.infer<typeof Reminder>;

/** 提醒列表响应。 */
export const ReminderListResponse = z.object({
  /** 提醒规则条目。 */
  items: z.array(Reminder),
});
/** {@link ReminderListResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type ReminderListResponse = z.infer<typeof ReminderListResponse>;

/** 单条提醒响应。 */
export const ReminderResponse = z.object({
  /** 提醒规则。 */
  reminder: Reminder,
});
/** {@link ReminderResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type ReminderResponse = z.infer<typeof ReminderResponse>;

/** 修改提醒规则请求（管理权限；只切开关，不改阈值/窗口）。 */
export const ReminderPatchRequest = z.strictObject({
  /** 是否启用该类提醒。 */
  enabled: z.boolean().optional(),
});
/** {@link ReminderPatchRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type ReminderPatchRequest = z.infer<typeof ReminderPatchRequest>;

/** 提醒 id 路径参数。 */
export const ReminderIdParams = z.strictObject({
  /** 提醒 id。 */
  id: z.string(),
});
/** {@link ReminderIdParams} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type ReminderIdParams = z.infer<typeof ReminderIdParams>;
