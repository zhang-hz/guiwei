/**
 * 通知域类型与 SQL 行结构：通知/提醒的数据库行、查看者作用域与扫描端口。
 *
 * 职责：集中 notify 模块跨文件共享的类型；行结构保持数据库 snake_case，DTO 映射在
 * `notification-service.ts` 完成。扫描端口把「待归位计数 / 低库存计数」等跨模块读取抽象成注入接口，
 * 避免 notify 模块直接查询 items/inventory 表（BIM-4：跨模块只经 service/端口）。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §7.13（通知/提醒端点）、§4.7（jobs/DDL）、
 * §5.1（家庭设置：通知规则/库存阈值）；ADR-110（站内提醒）、ADR-147（不推送业务数据失效）。
 *
 * 约束：通知是派生状态，数量与有效性以库存/批次为准；写入只经通知服务，扫描幂等。
 *
 * 维护归属：通知与提醒。
 */
import type { NotificationKind, NotificationState, ReminderType } from '@guiwei/shared';

/** 通知查看者作用域：家庭 + 成员 + 用户（成员级偏好按用户读取）。 */
export interface NotifyViewer {
  /** 家庭 id。 */
  readonly familyId: string;
  /** 家庭成员行 id（`family_members.id`）；家庭广播通知对成员可见。 */
  readonly memberId: string;
  /** 用户 id（成员级通知偏好键）。 */
  readonly userId: string;
}

/** `notifications` 行（只追加语义：状态迁移只改 state/read_at）。 */
export interface NotificationRow {
  readonly id: string;
  readonly family_id: string;
  readonly member_id: string | null;
  readonly kind: NotificationKind;
  readonly target_type: string | null;
  readonly target_id: string | null;
  readonly title: string;
  readonly body: string | null;
  readonly state: NotificationState;
  readonly dedupe_key: string;
  readonly created_at: Date;
  readonly read_at: Date | null;
}

/** `reminders` 行（家庭级提醒规则；阈值与窗口不落本表）。 */
export interface ReminderRow {
  readonly id: string;
  readonly family_id: string;
  readonly type: ReminderType;
  readonly target_type: string | null;
  readonly target_id: string | null;
  readonly rule: Readonly<Record<string, unknown>>;
  readonly enabled: boolean;
  readonly next_run_at: Date | null;
  readonly last_run_at: Date | null;
  readonly created_at: Date;
  readonly updated_at: Date;
}

/** 创建通知入参（内部服务调用；无 HTTP 入口）。 */
export interface CreateNotificationInput {
  /** 家庭 id。 */
  readonly familyId: string;
  /** 目标成员；`null` 表示家庭广播。 */
  readonly memberId: string | null;
  /** 通知类型。 */
  readonly kind: NotificationKind;
  /** 标题（短句）。 */
  readonly title: string;
  /** 正文（可空）。 */
  readonly body?: string | null;
  /** 关联对象类型（如 `item`/`items`/`model`）。 */
  readonly targetType?: string | null;
  /** 关联对象 id。 */
  readonly targetId?: string | null;
  /**
   * 去重键（`kind:targetId:windowIndex`）：
   * 同一家庭/成员/窗口内重复创建被唯一索引吞掉（幂等），不重复打扰。
   */
  readonly dedupeKey: string;
  /** 创建时刻（扫描任务按注入时钟写入，保证免打扰窗口按任务时间而非数据库时间计算）。 */
  readonly createdAt?: Date;
}

/** 通知列表筛选与游标。 */
export interface ListNotificationsInput {
  /** 状态筛选。 */
  readonly state?: NotificationState;
  /** 类型筛选。 */
  readonly kind?: NotificationKind;
  /** 上一页最后一条的 `(created_at, id)`；首页不传。 */
  readonly cursor?: { readonly createdAt: string; readonly id: string } | null;
  /** 每页条数（1–100）。 */
  readonly limit: number;
}

/** 清空通知的审计上下文（操作者与请求链路；由路由从会话/请求注入）。 */
export interface ClearNotificationsAudit {
  /** 操作者用户 id（`users.id`）。 */
  readonly actorUserId: string;
  /** 会话 id（`sessions.id`），用于审计定位本次操作。 */
  readonly sessionId: string;
  /** 请求链路 id；缺省时审计落 null。 */
  readonly requestId: string | null;
}

/** 扫描端口：待归位物品计数（items 模块实现）。 */
export interface NotifyInboxPort {
  /**
   * 统计家庭待归位物品数。
   *
   * @param familyId 家庭 id。
   * @returns 待归位物品数量（0 表示无提醒）。
   */
  countInbox(familyId: string): Promise<number>;
}

/**
 * 扫描端口：库存风险计数（inventory 模块的 `InventoryRiskReader` 适配；未就绪时省略）。
 *
 * @remarks 阈值/窗口只来自 `families.settings.inventory` 与 `item_inventory.low_threshold`，
 * 并经共享 `stockState`/`deriveItemExpiry` 派生；notify 模块不复制口径。
 * 端口未注入时扫描只产生 `inbox` 提醒（显式计数 skipped，不伪造库存数据）。
 * `expiring` 口径与 inventory 读模型一致：临期含已过期。
 */
export interface NotifyInventoryPort {
  /**
   * 读取家庭库存风险计数。
   *
   * @param familyId 家庭 id。
   * @returns 低库存/临期（含过期）/过期物品数。
   */
  counts(familyId: string): Promise<{
    readonly lowStock: number;
    readonly expiring: number;
    readonly expired: number;
  }>;
}

/** 单家庭扫描结果。 */
export interface ScanFamilyResult {
  /** 家庭 id。 */
  readonly familyId: string;
  /** 新创建通知数。 */
  readonly created: number;
  /** 因去重/免打扰跳过的提醒类型数。 */
  readonly skipped: number;
}
