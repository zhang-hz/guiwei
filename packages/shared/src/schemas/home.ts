/**
 * 首页聚合 DTO（data-and-api §7.15）。
 *
 * 职责：首页一次性聚合最近物品、计数、提醒卡、未读徽标与 AI 用量；
 * 聚合口径与详情一致（`inbox` 由位置派生、`lowStock/expiring` 由共享 `stockState` 派生）。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §7.15；
 * `docs/architecture/backend/inventory-and-catalog.md` §6（低库存/临期口径唯一实现）。
 *
 * 约束：`recentItems` 最多 8 条、`reminders` 最多 5 条；不返回导航/布局/设备字段。
 */
import { z } from 'zod';

import '../zod-config.js';

import { Timestamp } from './common.js';
import { Notification } from './notify.js';

/** 首页计数（与场景/列表/管理台同口径）。 */
export const HomeCounts = z.object({
  /** 房间数。 */
  rooms: z.number().int(),
  /** 柜体数。 */
  cabinets: z.number().int(),
  /** 物品数。 */
  items: z.number().int(),
  /** 待归位物品数（由位置派生）。 */
  inboxItems: z.number().int(),
  /** 待归位容器数（由位置派生）。 */
  inboxContainers: z.number().int(),
  /** 低库存物品数（共享 stockState 派生）。 */
  lowStock: z.number().int(),
  /** 临期物品数（共享 stockState 派生）。 */
  expiring: z.number().int(),
});
/** {@link HomeCounts} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type HomeCounts = z.infer<typeof HomeCounts>;

/** 首页聚合响应。 */
export const HomeSummaryResponse = z.object({
  /** 最近物品（按 lastUsedAt/updatedAt 取最近 8 条）。 */
  recentItems: z
    .array(
      z.object({
        /** 物品 id。 */
        id: z.string(),
        /** 物品名称。 */
        name: z.string(),
        /** 缩略图 URL（可空）。 */
        thumbUrl: z.string().nullable(),
        /** 位置路径文案（服务端共享函数生成）。 */
        locationText: z.string(),
        /** 入库/更新时间（UTC）。 */
        addedAt: Timestamp,
      }),
    )
    .max(8),
  /** 首页计数。 */
  counts: HomeCounts,
  /** 提醒卡（最多 5 条，复用通知形状）。 */
  reminders: z.array(Notification).max(5),
  /** 未读徽标。 */
  notifications: z.object({ unreadCount: z.number().int() }),
  /** AI 用量摘要。 */
  ai: z.object({
    /** 部署+家庭级 AI 是否开启。 */
    enabled: z.boolean(),
    /** 当前成员是否获得 AI 可用性。 */
    memberAvailable: z.boolean(),
    /** 本月已用次数。 */
    usedThisMonth: z.number().int(),
    /** 本月配额。 */
    quota: z.number().int(),
  }),
});
/** {@link HomeSummaryResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type HomeSummaryResponse = z.infer<typeof HomeSummaryResponse>;
