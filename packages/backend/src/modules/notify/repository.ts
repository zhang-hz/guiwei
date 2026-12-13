/**
 * 通知/提醒仓储：`notifications`、`reminders` 与家庭设置的 SQL 入口。
 *
 * 职责：通知的幂等创建、按成员可见性列表/未读计数/状态迁移/清空；家庭提醒规则的初始化、读取与开关注入；
 * 扫描所需的到期家庭与家庭设置读取。所有 SQL 只作用于 notify 拥有的表、`audit_logs` 追加写，
 * 以及只读的家庭设置列。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §4.7（notifications/reminders DDL）、
 * §7.13（去重键与免打扰窗口）；`docs/architecture/backend/jobs-and-events.md` §通知。
 *
 * 约束：
 * - `notifications.state` 由本模块迁移（unread→read/dismissed）；状态迁移只改 state/read_at；
 * - 成员「全部清空」是本模块唯一删除通知的入口：只删当前家庭中本人可见的行，重复调用幂等；
 * - 清空审计只追加 `audit_logs`，只记录数量/结果，不记录通知内容或目标；
 * - 去重键 `(family_id, member_id, dedupe_key)` 命中即视为已存在（重复扫描不重复打扰）；
 * - 家庭提醒规则无唯一索引，初始化在事务内「先查后插」，扫描任务单并发下无竞态；
 * - 成员级展示偏好只读 `user_preferences.notification_prefs.mutedKinds`，不回写。
 *
 * 维护归属：通知与提醒。
 */
import { randomUUID } from 'node:crypto';

import { FamilySettings, NotificationKind } from '@guiwei/shared';
import type { FamilySettings as FamilySettingsType, NotificationKind as NotificationKindType } from '@guiwei/shared';

import type { SqlExecutor } from '../../db/query.js';
import type {
  CreateNotificationInput,
  ListNotificationsInput,
  NotificationRow,
  NotifyViewer,
  ReminderRow,
} from './types.js';

/** 通知原始行。 */
interface RawNotificationRow {
  id: string;
  family_id: string;
  member_id: string | null;
  kind: NotificationKindType;
  target_type: string | null;
  target_id: string | null;
  title: string;
  body: string | null;
  state: NotificationRow['state'];
  dedupe_key: string;
  created_at: Date;
  read_at: Date | null;
}

/** 通知列表原始行：在通知列之外附带数据库原始微秒时间（仅用于稳定 keyset 游标）。 */
interface RawNotificationListRow extends RawNotificationRow {
  cursor_at: string;
}

/** 通知列表行：`NotificationRow` 附加游标时间；`cursor_at` 只服务端消费，不进入 DTO。 */
interface NotificationListRow extends NotificationRow {
  readonly cursor_at: string;
}

/** 提醒原始行。 */
interface RawReminderRow {
  id: string;
  family_id: string;
  type: ReminderRow['type'];
  target_type: string | null;
  target_id: string | null;
  rule: unknown;
  enabled: boolean;
  next_run_at: Date | null;
  last_run_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

/** 行映射：通知。 */
function mapNotification(row: RawNotificationRow): NotificationRow {
  return {
    id: row.id,
    family_id: row.family_id,
    member_id: row.member_id,
    kind: row.kind,
    target_type: row.target_type,
    target_id: row.target_id,
    title: row.title,
    body: row.body,
    state: row.state,
    dedupe_key: row.dedupe_key,
    created_at: row.created_at,
    read_at: row.read_at,
  };
}

/** 任务类通知的目标投影行（只读 jobs/runs/models）。 */
export interface JobTargetProjectionRow {
  /** 任务 id（`notifications.target_id`）。 */
  readonly job_id: string;
  /** 真实任务类型（`jobs.type`，如 `clay.generate`）。 */
  readonly job_type: string;
  /** 任务当前状态（`jobs.status`；事件状态投影）。 */
  readonly job_status: string;
  /** 该任务的生产 Run id（无 Run 或已随保留策略清理时为 null）。 */
  readonly run_id: string | null;
  /** 任务产出的对象 id（模型类任务为模型 id；从 Run 冻结请求或 job payload 读取）。 */
  readonly model_id: string | null;
  /** 对象展示名（模型名；对象不存在时为 null）。 */
  readonly object_name: string | null;
}

/**
 * 批量投影任务类通知的目标信息（深链与按对象聚合）。
 *
 * @remarks 这是通知模块唯一的跨域**只读**投影：`jobs`/`runs` 提供任务类型与 Run 身份，
 * `models` 提供对象展示名；不写这些表，也不把投影结果持久化到 `notifications`。
 * 关联行被保留策略清理后投影缺失，DTO 回落为 null（客户端保留列表兜底）。
 *
 * @param executor 事务/池执行器。
 * @param jobIds 任务 id 列表；空列表直接返回空数组。
 * @returns 每个任务一行的投影结果。
 */
export async function selectJobTargetProjections(
  executor: SqlExecutor,
  jobIds: readonly string[],
): Promise<JobTargetProjectionRow[]> {
  if (jobIds.length === 0) {
    return [];
  }
  const result = await executor.query<JobTargetProjectionRow>(
    `SELECT j.id AS job_id,
            j.type AS job_type,
            j.status AS job_status,
            r.id AS run_id,
            COALESCE(r.input->>'modelId', j.payload->>'modelId') AS model_id,
            m.name AS object_name
       FROM jobs j
       LEFT JOIN LATERAL (
         SELECT run.id, run.input
           FROM runs run
          WHERE run.job_id = j.id AND run.kind = 'production'
          ORDER BY run.created_at DESC
          LIMIT 1
       ) r ON TRUE
       LEFT JOIN models m
         ON m.id::text = COALESCE(r.input->>'modelId', j.payload->>'modelId')
      WHERE j.id = ANY($1::uuid[])`,
    [[...jobIds]],
  );
  return result.rows;
}

/** 行映射：提醒。 */
function mapReminder(row: RawReminderRow): ReminderRow {
  return {
    id: row.id,
    family_id: row.family_id,
    type: row.type,
    target_type: row.target_type,
    target_id: row.target_id,
    rule:
      typeof row.rule === 'object' && row.rule !== null
        ? (row.rule as Record<string, unknown>)
        : {},
    enabled: row.enabled,
    next_run_at: row.next_run_at,
    last_run_at: row.last_run_at,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

/** 合法通知类型集合（成员偏好过滤时 fail closed：未知值忽略）。 */
const NOTIFICATION_KINDS: ReadonlySet<string> = new Set(NotificationKind.options);

/**
 * 幂等创建通知。
 *
 * @param executor 事务执行器。
 * @param input 家庭/成员/类型/去重键。
 * @returns 新行；去重键已存在（同窗口已通知）时返回 null。
 */
export async function insertNotification(
  executor: SqlExecutor,
  input: CreateNotificationInput,
): Promise<NotificationRow | null> {
  const result = await executor.query<RawNotificationRow>(
    `INSERT INTO notifications
       (id, family_id, member_id, kind, target_type, target_id, title, body, state, dedupe_key, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'unread', $9, COALESCE($10::timestamptz, now()))
     ON CONFLICT (family_id, member_id, dedupe_key) DO NOTHING
     RETURNING *`,
    [
      randomUUID(),
      input.familyId,
      input.memberId,
      input.kind,
      input.targetType ?? null,
      input.targetId ?? null,
      input.title,
      input.body ?? null,
      input.dedupeKey,
      input.createdAt ?? null,
    ],
  );
  const row = result.rows[0];
  return row === undefined ? null : mapNotification(row);
}

/** 成员可见性 SQL 片段：家庭广播（member_id IS NULL）或本人。 */
function visibilityCondition(params: unknown[], viewer: NotifyViewer): string {
  params.push(viewer.memberId);
  return `(member_id IS NULL OR member_id = $${params.length}::uuid)`;
}

/** 成员静默类型 SQL 片段。 */
function mutedCondition(params: unknown[], mutedKinds: readonly string[]): string {
  if (mutedKinds.length === 0) {
    return 'TRUE';
  }
  params.push([...mutedKinds]);
  return `kind <> ALL($${params.length}::text[])`;
}

/**
 * 列出通知（游标分页，新到旧）。
 *
 * @param executor 事务/池执行器。
 * @param viewer 家庭/成员作用域。
 * @param input 状态/类型筛选与游标。
 * @param mutedKinds 成员静默类型（展示层过滤）。
 * @returns 本页行与是否还有下一页。
 */
export async function listNotifications(
  executor: SqlExecutor,
  viewer: NotifyViewer,
  input: ListNotificationsInput,
  mutedKinds: readonly string[],
): Promise<{ readonly rows: NotificationListRow[]; readonly hasMore: boolean }> {
  const params: unknown[] = [viewer.familyId];
  const conditions: string[] = [
    'family_id = $1',
    visibilityCondition(params, viewer),
    mutedCondition(params, mutedKinds),
  ];
  if (input.state !== undefined) {
    params.push(input.state);
    conditions.push(`state = $${params.length}`);
  }
  if (input.kind !== undefined) {
    params.push(input.kind);
    conditions.push(`kind = $${params.length}`);
  }
  if (input.cursor !== null && input.cursor !== undefined) {
    params.push(input.cursor.createdAt, input.cursor.id);
    conditions.push(
      `(created_at, id) < ($${params.length - 1}::timestamptz, $${params.length}::uuid)`,
    );
  }
  params.push(input.limit + 1);
  const result = await executor.query<RawNotificationListRow>(
    `SELECT *, to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_at
       FROM notifications
      WHERE ${conditions.join(' AND ')}
      ORDER BY created_at DESC, id DESC
      LIMIT $${params.length}`,
    params,
  );
  const rows = result.rows.map((row) => ({ ...mapNotification(row), cursor_at: row.cursor_at }));
  const hasMore = rows.length > input.limit;
  return { rows: hasMore ? rows.slice(0, input.limit) : rows, hasMore };
}

/**
 * 按对象（模型 id）统计成员可见的未读任务通知数。
 *
 * @remarks 供通知行展示「×N」聚合次数；口径与未读计数一致（家庭可见 + 成员广播/本人 + 未读 +
 * 系统通知）。对象行被任务保留策略清理后无法归属对象，计数自然回落。
 *
 * @param executor 事务/池执行器。
 * @param viewer 查看者作用域。
 * @param modelIds 本页任务通知涉及的模型 id 集合。
 * @returns 模型 id → 未读任务通知数。
 */
export async function selectObjectUnreadCounts(
  executor: SqlExecutor,
  viewer: NotifyViewer,
  modelIds: readonly string[],
): Promise<Map<string, number>> {
  if (modelIds.length === 0) {
    return new Map();
  }
  const result = await executor.query<{ model_id: string; occurrences: number }>(
    `WITH job_models AS (
       SELECT j.id AS job_id,
              COALESCE(r.input->>'modelId', j.payload->>'modelId') AS model_id
         FROM jobs j
         LEFT JOIN LATERAL (
           SELECT run.id, run.input
             FROM runs run
            WHERE run.job_id = j.id AND run.kind = 'production'
            ORDER BY run.created_at DESC
            LIMIT 1
         ) r ON TRUE
     )
     SELECT jm.model_id, count(*)::int AS occurrences
       FROM notifications n
       JOIN job_models jm ON jm.job_id = n.target_id
      WHERE n.family_id = $1
        AND n.state = 'unread'
        AND n.kind = 'system'
        AND n.target_type = 'job'
        AND (n.member_id IS NULL OR n.member_id = $2)
        AND jm.model_id = ANY($3::text[])
      GROUP BY jm.model_id`,
    [viewer.familyId, viewer.memberId, [...modelIds]],
  );
  return new Map(result.rows.map((row) => [row.model_id, row.occurrences]));
}

/**
 * 未读总数（不受分页影响、不含成员静默类型）。
 *
 * @param executor 事务/池执行器。
 * @param viewer 家庭/成员作用域。
 * @param mutedKinds 成员静默类型。
 * @returns 未读通知数。
 */
export async function countUnreadNotifications(
  executor: SqlExecutor,
  viewer: NotifyViewer,
  mutedKinds: readonly string[],
): Promise<number> {
  const params: unknown[] = [viewer.familyId];
  const conditions = ['family_id = $1', visibilityCondition(params, viewer), mutedCondition(params, mutedKinds)];
  const result = await executor.query<{ count: number }>(
    `SELECT count(*)::int AS count FROM notifications WHERE ${conditions.join(' AND ')} AND state = 'unread'`,
    params,
  );
  return result.rows[0]?.count ?? 0;
}

/**
 * 首页提醒卡：最近未读通知（≤limit）。
 *
 * @param executor 事务/池执行器。
 * @param viewer 家庭/成员作用域。
 * @param mutedKinds 成员静默类型。
 * @param limit 上限（首页固定 ≤5）。
 * @returns 未读通知行（新到旧）。
 */
export async function listUnreadForHome(
  executor: SqlExecutor,
  viewer: NotifyViewer,
  mutedKinds: readonly string[],
  limit: number,
): Promise<NotificationRow[]> {
  const params: unknown[] = [viewer.familyId];
  const conditions = ['family_id = $1', visibilityCondition(params, viewer), mutedCondition(params, mutedKinds)];
  params.push(limit);
  const result = await executor.query<RawNotificationRow>(
    `SELECT * FROM notifications
      WHERE ${conditions.join(' AND ')} AND state = 'unread'
      ORDER BY created_at DESC, id DESC
      LIMIT $${params.length}`,
    params,
  );
  return result.rows.map(mapNotification);
}

/**
 * 读取成员可见的通知（含家庭广播）。
 *
 * @param executor 事务执行器。
 * @param viewer 家庭/成员作用域。
 * @param notificationId 通知 id。
 * @returns 行或 null（不存在/跨家庭/不可见）。
 */
export async function selectVisibleNotification(
  executor: SqlExecutor,
  viewer: NotifyViewer,
  notificationId: string,
): Promise<NotificationRow | null> {
  const params: unknown[] = [viewer.familyId];
  const conditions = ['family_id = $1', visibilityCondition(params, viewer)];
  params.push(notificationId);
  const result = await executor.query<RawNotificationRow>(
    `SELECT * FROM notifications WHERE ${conditions.join(' AND ')} AND id = $${params.length} LIMIT 1`,
    params,
  );
  const row = result.rows[0];
  return row === undefined ? null : mapNotification(row);
}

/**
 * 迁移通知状态（只改 state/read_at）。
 *
 * @param executor 事务执行器。
 * @param notificationId 通知 id。
 * @param state 目标状态。
 * @param readAt 已读/处理时间（dismissed 保持 null）。
 * @returns 更新后的行或 null。
 */
export async function updateNotificationState(
  executor: SqlExecutor,
  notificationId: string,
  state: NotificationRow['state'],
  readAt: Date | null,
): Promise<NotificationRow | null> {
  const result = await executor.query<RawNotificationRow>(
    `UPDATE notifications SET state = $2, read_at = $3 WHERE id = $1 RETURNING *`,
    [notificationId, state, readAt],
  );
  const row = result.rows[0];
  return row === undefined ? null : mapNotification(row);
}

/**
 * 全部标为已读（当前家庭中成员可见的未读通知）。
 *
 * @param executor 事务执行器。
 * @param viewer 家庭/成员作用域。
 * @param mutedKinds 成员静默类型（静默类型不参与「全部已读」，保持未读）。
 * @param readAt 已读时间。
 * @returns 更新行数。
 */
export async function markAllNotificationsRead(
  executor: SqlExecutor,
  viewer: NotifyViewer,
  mutedKinds: readonly string[],
  readAt: Date,
): Promise<number> {
  const params: unknown[] = [viewer.familyId, readAt];
  const conditions = ['family_id = $1', visibilityCondition(params, viewer)];
  const muted = mutedKinds.length === 0 ? 'TRUE' : mutedCondition(params, mutedKinds);
  const result = await executor.query(
    `UPDATE notifications SET state = 'read', read_at = $2
      WHERE ${conditions.join(' AND ')} AND ${muted} AND state = 'unread'`,
    params,
  );
  return result.rowCount ?? 0;
}

/**
 * 清空当前成员可见的通知（家庭广播 + 直接发给本人）。
 *
 * @remarks 与「全部已读」不同：清空是删除而不是状态迁移，已读/未读/已忽略一视同仁；
 * 成员静默类型只影响展示，不改变「用户看到并确认过」的删除边界。只按当前家庭与
 * 可见性过滤，绝不跨家庭删除；重复调用返回 0 行，天然幂等。
 *
 * @param executor 事务执行器。
 * @param viewer 家庭/成员作用域。
 * @returns 实际删除的通知行数。
 */
export async function deleteVisibleNotifications(
  executor: SqlExecutor,
  viewer: NotifyViewer,
): Promise<number> {
  const params: unknown[] = [viewer.familyId];
  const conditions = ['family_id = $1', visibilityCondition(params, viewer)];
  const result = await executor.query(
    `DELETE FROM notifications WHERE ${conditions.join(' AND ')}`,
    params,
  );
  return result.rowCount ?? 0;
}

/**
 * 通知域审计写入（`audit_logs` 只追加）。
 *
 * @remarks 清空是可追溯的成员动作，但审计只记录数量与结果，不记录通知标题/正文/目标内容；
 * 与删除在同一事务内写入，审计失败即整体回滚，避免「删了但查不到」。
 *
 * @param executor 事务执行器。
 * @param input 家庭、操作者、请求链路与删除计数。
 */
export async function insertNotifyAudit(
  executor: SqlExecutor,
  input: {
    readonly familyId: string;
    readonly actorUserId: string;
    readonly sessionId: string;
    readonly requestId: string | null;
    readonly action: string;
    readonly deleted: number;
  },
): Promise<void> {
  await executor.query(
    `INSERT INTO audit_logs
       (id, family_id, actor_user_id, session_id, action, entity_type, entity_id, result, summary, request_id)
     VALUES ($1, $2, $3, $4, $5, 'notification', NULL, 'success', $6::jsonb, $7)`,
    [
      randomUUID(),
      input.familyId,
      input.actorUserId,
      input.sessionId,
      input.action,
      JSON.stringify({ deleted: input.deleted }),
      input.requestId,
    ],
  );
}

/**
 * 判断某类通知是否处于 dismiss 免打扰窗口（最近 dismissed 记录在窗口内）。
 *
 * @param executor 事务/池执行器。
 * @param input 家庭、成员（家庭广播为 null）、类型与窗口起点。
 * @returns 窗口内已 dismiss 返回 true（扫描跳过）。
 */
export async function hasRecentDismissed(
  executor: SqlExecutor,
  input: {
    readonly familyId: string;
    readonly kind: NotificationKindType;
    readonly since: Date;
  },
): Promise<boolean> {
  const result = await executor.query<{ exists: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM notifications
        WHERE family_id = $1 AND kind = $2 AND state = 'dismissed' AND created_at >= $3
     ) AS exists`,
    [input.familyId, input.kind, input.since],
  );
  return result.rows[0]?.exists ?? false;
}

/**
 * 读取通知类型对应的家庭提醒规则（`reminders` 行）。
 *
 * @param executor 事务/池执行器。
 * @param familyId 家庭 id。
 * @returns 提醒行列表。
 */
export async function listReminderRows(
  executor: SqlExecutor,
  familyId: string,
): Promise<ReminderRow[]> {
  const result = await executor.query<RawReminderRow>(
    `SELECT * FROM reminders WHERE family_id = $1 ORDER BY type`,
    [familyId],
  );
  return result.rows.map(mapReminder);
}

/** 初始化提醒规则入参。 */
export interface EnsureReminderInput {
  readonly type: ReminderRow['type'];
  readonly enabled: boolean;
  readonly nextRunAt: Date;
}

/**
 * 初始化家庭提醒规则（仅插入缺失类型；已存在的类型不覆盖管理员开关）。
 *
 * @param executor 事务执行器。
 * @param familyId 家庭 id。
 * @param entries 期望存在的提醒类型与初始状态。
 * @returns 新插入行数。
 */
export async function ensureReminderRows(
  executor: SqlExecutor,
  familyId: string,
  entries: readonly EnsureReminderInput[],
): Promise<number> {
  const existing = await listReminderRows(executor, familyId);
  const existingTypes = new Set(existing.map((row) => row.type));
  let inserted = 0;
  for (const entry of entries) {
    if (existingTypes.has(entry.type)) continue;
    await executor.query(
      `INSERT INTO reminders (id, family_id, type, enabled, next_run_at)
       VALUES ($1, $2, $3, $4, $5)`,
      [randomUUID(), familyId, entry.type, entry.enabled, entry.nextRunAt],
    );
    inserted += 1;
  }
  return inserted;
}

/**
 * 更新提醒规则（只允许切开关；阈值/窗口不落本表）。
 *
 * @param executor 事务执行器。
 * @param familyId 家庭 id。
 * @param reminderId 提醒 id。
 * @param patch 开关。
 * @returns 更新后的行或 null（不存在/跨家庭）。
 */
export async function updateReminderRow(
  executor: SqlExecutor,
  familyId: string,
  reminderId: string,
  patch: { readonly enabled?: boolean },
): Promise<ReminderRow | null> {
  const result = await executor.query<RawReminderRow>(
    `UPDATE reminders
        SET enabled = COALESCE($3, enabled), updated_at = now()
      WHERE id = $1 AND family_id = $2
      RETURNING *`,
    [reminderId, familyId, patch.enabled ?? null],
  );
  const row = result.rows[0];
  return row === undefined ? null : mapReminder(row);
}

/**
 * 列出到期需要扫描的家庭（存在启用的提醒规则且下一次扫描时间已到）。
 *
 * @param executor 事务/池执行器。
 * @param now 当前时刻。
 * @param limit 单次扫描家庭上限。
 * @returns 家庭 id 列表。
 */
export async function listDueReminderFamilyIds(
  executor: SqlExecutor,
  now: Date,
  limit: number,
): Promise<string[]> {
  const result = await executor.query<{ family_id: string }>(
    `SELECT DISTINCT family_id FROM reminders
      WHERE enabled = true AND (next_run_at IS NULL OR next_run_at <= $1)
      ORDER BY family_id
      LIMIT $2`,
    [now, limit],
  );
  return result.rows.map((row) => row.family_id);
}

/**
 * 更新家庭全部提醒规则的扫描时间。
 *
 * @param executor 事务执行器。
 * @param familyId 家庭 id。
 * @param now 本次扫描时刻。
 * @param nextRunAt 下次扫描时间。
 */
export async function markRemindersScanned(
  executor: SqlExecutor,
  familyId: string,
  now: Date,
  nextRunAt: Date,
): Promise<void> {
  await executor.query(
    `UPDATE reminders
        SET last_run_at = $2, next_run_at = $3, updated_at = now()
      WHERE family_id = $1 AND enabled = true`,
    [familyId, now, nextRunAt],
  );
}

/** 家庭设置读取结果。 */
export interface FamilyNotifySettings {
  /** 解析后的完整家庭设置（缺省键取默认值）。 */
  readonly settings: FamilySettingsType;
  /** 家庭时区（扫描窗口按家庭本地日计算）。 */
  readonly timezone: string;
}

/**
 * 读取家庭设置（通知规则/时区/库存阈值来源；只读）。
 *
 * @param executor 事务/池执行器。
 * @param familyId 家庭 id。
 * @returns 解析后的设置；家庭不存在时返回 null。
 */
export async function selectFamilySettings(
  executor: SqlExecutor,
  familyId: string,
): Promise<FamilyNotifySettings | null> {
  const result = await executor.query<{ settings: unknown }>(
    `SELECT settings FROM families WHERE id = $1 AND deleted_at IS NULL`,
    [familyId],
  );
  const raw = result.rows[0]?.settings;
  if (raw === undefined) {
    return null;
  }
  const parsed = FamilySettings.safeParse(raw);
  const settings = parsed.success ? parsed.data : FamilySettings.parse({});
  return { settings, timezone: settings.timezone };
}

/**
 * 读取成员通知偏好中的静默类型（`user_preferences.notification_prefs.mutedKinds`）。
 *
 * @param executor 事务/池执行器。
 * @param userId 用户 id。
 * @returns 合法通知类型列表；未配置/非法值忽略。
 */
export async function selectMutedKinds(
  executor: SqlExecutor,
  userId: string,
): Promise<string[]> {
  const result = await executor.query<{ notification_prefs: unknown }>(
    `SELECT notification_prefs FROM user_preferences WHERE user_id = $1`,
    [userId],
  );
  const prefs = result.rows[0]?.notification_prefs;
  if (typeof prefs !== 'object' || prefs === null) {
    return [];
  }
  const muted = (prefs as Record<string, unknown>)['mutedKinds'];
  if (!Array.isArray(muted)) {
    return [];
  }
  return muted.filter(
    (kind): kind is string => typeof kind === 'string' && NOTIFICATION_KINDS.has(kind),
  );
}
