/**
 * 通知服务：站内通知的创建、列表、未读计数、已读/忽略、全部已读与清空。
 *
 * 职责：
 * - `create`：内部服务/任务写通知（低库存/临期/待归位/系统/模型发布/告警等），按
 *   `(family_id, member_id, dedupe_key)` 幂等去重；
 * - `list`/`unreadCount`/`homeSummary`：按成员可见性（家庭广播或本人）与成员静默类型过滤，
 *   游标分页、未读总数不受分页影响；
 * - `markRead`/`dismiss`/`readAll`：状态迁移 unread→read/dismissed，重复提交幂等（不新增状态）；
 * - `clearAll`：删除成员可见通知并写审计（只记数量），重复清空幂等。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §7.13（通知端点与去重口径）、§7.15（首页口径）；
 * ADR-110（站内提醒，不依赖 Web Push）、ADR-147（业务数据失效用 ETag + 聚焦重取，不推送 SSE）。
 *
 * 约束：跨家庭与不存在统一 404；通知是派生状态，数量与有效性以库存/批次为准；
 * 成员静默类型只影响该成员的展示/未读口径，不删除也不改变家庭广播本身；
 * 清空是成员对本人可见视图的删除动作，不跨家庭、不删除其他成员可见的广播副本。
 *
 * 维护归属：通知与提醒。
 */
import type { NotificationListResponse, NotificationResponse, Notification, ClearNotificationsResponse } from '@guiwei/shared';

import type { SqlExecutor } from '../../db/query.js';
import {
  countUnreadNotifications,
  deleteVisibleNotifications,
  insertNotifyAudit,
  insertNotification,
  listNotifications,
  listUnreadForHome,
  markAllNotificationsRead,
  selectJobTargetProjections,
  selectMutedKinds,
  selectObjectUnreadCounts,
  selectVisibleNotification,
  updateNotificationState,
  type JobTargetProjectionRow,
} from './repository.js';
import { invalidNotifyCursor, notifyNotFound } from './errors.js';
import type {
  ClearNotificationsAudit,
  CreateNotificationInput,
  NotificationRow,
  NotifyViewer,
} from './types.js';

/** 首页提醒卡上限（契约 ≤5）。 */
export const HOME_REMINDER_LIMIT = 5;

/** 清空通知的审计动作名（`audit_logs.action`；只记录删除数量，不记录通知内容）。 */
export const NOTIFY_CLEAR_AUDIT_ACTION = 'notify.notifications.clear';

/** 列表查询入参。 */
export interface ListNotificationsQuery {
  /** 状态筛选。 */
  readonly state?: NotificationRow['state'];
  /** 类型筛选。 */
  readonly kind?: NotificationRow['kind'];
  /** 游标。 */
  readonly cursor?: string;
  /** 每页条数。 */
  readonly limit: number;
}

/** 通知游标内容（keyset：`created_at` + `id`）。 */
interface NotifyCursor {
  readonly createdAt: string;
  readonly id: string;
}

/** 编码通知游标。 */
function encodeNotifyCursor(cursor: NotifyCursor): string {
  return Buffer.from(JSON.stringify({ k: cursor.createdAt, id: cursor.id }), 'utf8').toString('base64url');
}

/**
 * 解析通知游标。
 *
 * @param cursor 客户端回传值。
 * @returns 解析结果；非法返回 null（service 映射 400）。
 */
export function decodeNotifyCursor(cursor: string | undefined): NotifyCursor | null {
  if (cursor === undefined) return null;
  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as {
      k?: unknown;
      id?: unknown;
    };
    return typeof parsed.k === 'string' && typeof parsed.id === 'string'
      ? { createdAt: parsed.k, id: parsed.id }
      : null;
  } catch {
    return null;
  }
}

/**
 * 行 → 共享 `Notification` DTO。
 *
 * @param row 通知行。
 * @param jobTarget 任务类通知的目标投影（缺省时任务字段回落 null）。
 * @param occurrences 同一对象的未读任务通知数（缺省时任务字段省略）。
 * @returns 契约 `Notification`；任务通知携带 `runId`/`jobType`/`modelId`/`objectType`/`objectName`/
 * `eventStatus`/`occurrences`。
 */
export function mapNotificationDto(
  row: NotificationRow,
  jobTarget?: JobTargetProjectionRow,
  occurrences?: number,
): Notification {
  const baseTarget = { type: row.target_type, id: row.target_id };
  return {
    id: row.id,
    kind: row.kind,
    title: row.title,
    body: row.body,
    state: row.state,
    target:
      row.target_type === 'job'
        ? {
            ...baseTarget,
            runId: jobTarget?.run_id ?? null,
            jobType: jobTarget?.job_type ?? null,
            modelId: jobTarget?.model_id ?? null,
            objectType: jobTarget?.model_id == null ? null : 'model',
            objectName: jobTarget?.object_name ?? null,
            eventStatus: jobTarget?.job_status ?? null,
            ...(occurrences === undefined ? {} : { occurrences }),
          }
        : baseTarget,
    createdAt: row.created_at.toISOString(),
    readAt: row.read_at?.toISOString() ?? null,
  };
}

/** 任务类通知投影结果：按 job id 的深链/聚合字段 + 按模型 id 的未读次数。 */
interface JobTargetProjectionBundle {
  readonly projections: Map<string, JobTargetProjectionRow>;
  readonly counts: Map<string, number>;
}

/**
 * 批量投影任务类通知的深链/聚合字段。
 *
 * @param executor 事务/池执行器。
 * @param rows 本页通知行。
 * @param viewer 查看者作用域（未读次数口径与未读计数一致）。
 * @returns 投影与按对象未读次数；数据库不可用时由调用方决定是否容忍（当前直接抛出）。
 */
async function projectJobTargets(
  executor: SqlExecutor,
  rows: readonly NotificationRow[],
  viewer: NotifyViewer,
): Promise<JobTargetProjectionBundle> {
  const jobIds = rows
    .filter((row) => row.target_type === 'job' && row.target_id !== null)
    .map((row) => row.target_id as string);
  if (jobIds.length === 0) {
    return { projections: new Map(), counts: new Map() };
  }
  const projections = await selectJobTargetProjections(executor, [...new Set(jobIds)]);
  const modelIds = [
    ...new Set(
      projections
        .map((projection) => projection.model_id)
        .filter((modelId): modelId is string => modelId !== null),
    ),
  ];
  const counts = await selectObjectUnreadCounts(executor, viewer, modelIds);
  return {
    projections: new Map(projections.map((projection) => [projection.job_id, projection])),
    counts,
  };
}

/** 按投影映射单行 DTO。 */
function mapRowWithProjection(
  row: NotificationRow,
  bundle: JobTargetProjectionBundle,
): Notification {
  const projection = row.target_id === null ? undefined : bundle.projections.get(row.target_id);
  return mapNotificationDto(
    row,
    projection,
    projection?.model_id == null ? undefined : bundle.counts.get(projection.model_id),
  );
}

/** 通知服务。 */
export class NotificationService {
  /**
   * 创建通知（幂等；同 `(family_id, member_id, dedupe_key)` 已存在时跳过）。
   *
   * @param executor 事务执行器（与触发它的业务写/任务同事务）。
   * @param input 通知内容与去重键。
   * @returns 新行或 null（已存在）。
   */
  public async create(
    executor: SqlExecutor,
    input: CreateNotificationInput,
  ): Promise<NotificationRow | null> {
    return insertNotification(executor, input);
  }

  /**
   * 通知列表（游标分页，新到旧）。
   *
   * @param executor 事务/池执行器。
   * @param viewer 查看者作用域。
   * @param query 状态/类型筛选与游标。
   * @returns 契约 `NotificationListResponse`。
   * @throws {@link NotifyDomainError} 游标非法（400 INVALID_CURSOR）。
   */
  public async list(
    executor: SqlExecutor,
    viewer: NotifyViewer,
    query: ListNotificationsQuery,
  ): Promise<NotificationListResponse> {
    const cursor = decodeNotifyCursor(query.cursor);
    if (query.cursor !== undefined && cursor === null) {
      throw invalidNotifyCursor();
    }
    const mutedKinds = await selectMutedKinds(executor, viewer.userId);
    const page = await listNotifications(
      executor,
      viewer,
      {
        ...(query.state === undefined ? {} : { state: query.state }),
        ...(query.kind === undefined ? {} : { kind: query.kind }),
        ...(cursor === null ? {} : { cursor }),
        limit: query.limit,
      },
      mutedKinds,
    );
    const unreadCount = await countUnreadNotifications(executor, viewer, mutedKinds);
    const bundle = await projectJobTargets(executor, page.rows, viewer);
    const last = page.rows[page.rows.length - 1];
    return {
      items: page.rows.map((row) => mapRowWithProjection(row, bundle)),
      nextCursor:
        page.hasMore && last !== undefined
          ? encodeNotifyCursor({ createdAt: last.cursor_at, id: last.id })
          : null,
      hasMore: page.hasMore,
      unreadCount,
    };
  }

  /**
   * 未读总数（与列表 `unreadCount` 同口径）。
   *
   * @param executor 事务/池执行器。
   * @param viewer 查看者作用域。
   * @returns 未读通知数。
   */
  public async unreadCount(executor: SqlExecutor, viewer: NotifyViewer): Promise<number> {
    const mutedKinds = await selectMutedKinds(executor, viewer.userId);
    return countUnreadNotifications(executor, viewer, mutedKinds);
  }

  /**
   * 首页提醒卡与未读数（与 `/notify/notifications` 同口径）。
   *
   * @param executor 事务/池执行器。
   * @param viewer 查看者作用域。
   * @returns 最近未读提醒卡（≤5）与未读总数。
   */
  public async homeSummary(
    executor: SqlExecutor,
    viewer: NotifyViewer,
  ): Promise<{ readonly reminders: readonly Notification[]; readonly unreadCount: number }> {
    const mutedKinds = await selectMutedKinds(executor, viewer.userId);
    const [rows, unreadCount] = await Promise.all([
      listUnreadForHome(executor, viewer, mutedKinds, HOME_REMINDER_LIMIT),
      countUnreadNotifications(executor, viewer, mutedKinds),
    ]);
    const bundle = await projectJobTargets(executor, rows, viewer);
    return {
      reminders: rows.map((row) => mapRowWithProjection(row, bundle)),
      unreadCount,
    };
  }

  /**
   * 标记单条已读（重复提交幂等）。
   *
   * @param executor 事务执行器。
   * @param viewer 查看者作用域。
   * @param notificationId 通知 id。
   * @param now 当前时刻（测试注入）。
   * @returns 契约 `NotificationResponse`。
   * @throws {@link NotifyDomainError} 不存在/跨家庭（404）。
   */
  public async markRead(
    executor: SqlExecutor,
    viewer: NotifyViewer,
    notificationId: string,
    now: Date,
  ): Promise<NotificationResponse> {
    const row = await this.requireVisible(executor, viewer, notificationId);
    if (row.state === 'read' || row.state === 'handled') {
      return { notification: await this.toDto(executor, viewer, row) };
    }
    const updated = await updateNotificationState(executor, notificationId, 'read', now);
    if (updated === null) {
      throw notifyNotFound('通知');
    }
    return { notification: await this.toDto(executor, viewer, updated) };
  }

  /**
   * 忽略单条通知（进入 dismiss 免打扰窗口；重复提交幂等）。
   *
   * @param executor 事务执行器。
   * @param viewer 查看者作用域。
   * @param notificationId 通知 id。
   * @returns 契约 `NotificationResponse`。
   * @throws {@link NotifyDomainError} 不存在/跨家庭（404）。
   */
  public async dismiss(
    executor: SqlExecutor,
    viewer: NotifyViewer,
    notificationId: string,
  ): Promise<NotificationResponse> {
    const row = await this.requireVisible(executor, viewer, notificationId);
    if (row.state === 'dismissed') {
      return { notification: await this.toDto(executor, viewer, row) };
    }
    const updated = await updateNotificationState(executor, notificationId, 'dismissed', null);
    if (updated === null) {
      throw notifyNotFound('通知');
    }
    return { notification: await this.toDto(executor, viewer, updated) };
  }

  /**
   * 全部标记已读（成员静默类型保持未读，不被批量改写）。
   *
   * @param executor 事务执行器。
   * @param viewer 查看者作用域。
   * @param now 已读时间。
   * @returns 更新行数。
   */
  public async readAll(executor: SqlExecutor, viewer: NotifyViewer, now: Date): Promise<number> {
    const mutedKinds = await selectMutedKinds(executor, viewer.userId);
    return markAllNotificationsRead(executor, viewer, mutedKinds, now);
  }

  /**
   * 清空当前成员可见的通知（家庭广播 + 直接发给本人；幂等）。
   *
   * @remarks 删除而非状态迁移：已读/未读/已忽略一并清除；成员静默类型只影响展示，
   * 不改变清空边界。审计与删除同事务写入，只记录删除数量与结果，不记录通知内容。
   *
   * @param executor 事务执行器。
   * @param viewer 查看者作用域。
   * @param audit 操作者与请求链路（写入 `audit_logs`）。
   * @returns 契约 `ClearNotificationsResponse`；重复清空 `deleted=0`。
   */
  public async clearAll(
    executor: SqlExecutor,
    viewer: NotifyViewer,
    audit: ClearNotificationsAudit,
  ): Promise<ClearNotificationsResponse> {
    const deleted = await deleteVisibleNotifications(executor, viewer);
    await insertNotifyAudit(executor, {
      familyId: viewer.familyId,
      actorUserId: audit.actorUserId,
      sessionId: audit.sessionId,
      requestId: audit.requestId,
      action: NOTIFY_CLEAR_AUDIT_ACTION,
      deleted,
    });
    return { deleted };
  }

  /** 单行 → DTO（任务通知附目标投影）。 */
  private async toDto(
    executor: SqlExecutor,
    viewer: NotifyViewer,
    row: NotificationRow,
  ): Promise<Notification> {
    if (row.target_type !== 'job' || row.target_id === null) {
      return mapNotificationDto(row);
    }
    const bundle = await projectJobTargets(executor, [row], viewer);
    return mapRowWithProjection(row, bundle);
  }

  /** 读取成员可见通知；不可见按 404。 */
  private async requireVisible(
    executor: SqlExecutor,
    viewer: NotifyViewer,
    notificationId: string,
  ): Promise<NotificationRow> {
    const row = await selectVisibleNotification(executor, viewer, notificationId);
    if (row === null) {
      throw notifyNotFound('通知');
    }
    return row;
  }
}

/** 创建通知服务。 */
export function createNotificationService(): NotificationService {
  return new NotificationService();
}
