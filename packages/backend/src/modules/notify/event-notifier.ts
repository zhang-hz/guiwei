/**
 * 通知事件生产者：把服务端领域事件（任务终结/成员加入/角色变更/所有权转移）物化为站内通知。
 *
 * 职责：在**调用方事务**内用 `notifications` 唯一去重键幂等写入家庭广播通知（`member_id=NULL`，
 * 家庭内所有成员可见；成员级静默偏好仍由通知服务在展示层过滤）。事件生产者只经 notify 仓储写
 * `notifications`，不读写其它业务表；通知标题/正文为面向成员的中文短句，关联实体写入
 * `target_type/target_id` 供前端跳转。
 *
 * 幂等策略（去重键 `family_id + member_id + dedupe_key` 唯一索引吸收重复投递）：
 * - 任务终结：`job.<status>:<jobId>`（done/dead/canceled 各自至多一条）；
 * - 成员加入：`family.member_joined:<memberId>`；
 * - 角色变更：`family.member_role_changed:<memberId>:<toRole>`（同一目标角色不重复）；
 * - 所有权转移：`family.owner_transferred:<toMemberId>`。
 *
 * 边界：只处理家庭作用域事件；系统任务（`family_id=NULL`）不产生通知；事务回滚则通知一并回滚
 * （不会出现“通知成功、业务失败”的脏数据）。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §7.13；
 * `docs/architecture/backend/jobs-and-events.md`；ADR-110（站内通知）。
 *
 * 维护归属：通知与提醒。
 */
import type { JobType } from '@guiwei/shared';

import type { SqlExecutor } from '../../db/query.js';
import { insertNotification } from './repository.js';

/** 任务状态文案与通知标题。 */
const JOB_STATUS_NOTIFICATION: Readonly<
  Record<'done' | 'dead' | 'canceled', { readonly title: string; readonly bodyPrefix: string }>
> = {
  done: { title: '任务已完成', bodyPrefix: '任务已完成' },
  dead: { title: '任务失败', bodyPrefix: '任务多次重试后失败' },
  canceled: { title: '任务已取消', bodyPrefix: '任务已取消' },
};

/**
 * 任务类型中文标签（通知正文展示；未知类型回落“后台任务”）。
 *
 * @remarks 0.8.x 生产任务已硬切为 `clay.*`，旧 `model.*` 键保留用于历史死信/重放兼容；
 * 新增任务类型必须同时补标签，否则通知正文退化为“后台任务”（信息不足）。
 */
const JOB_TYPE_LABEL: Readonly<Record<string, string>> = {
  'media.thumbnail': '图片缩略图',
  'media.gc': '媒体清理',
  'model.generate': '模型生成',
  'model.render': '模型渲染',
  'model.review': '模型审查',
  'model.publish': '模型发布',
  'model.continue': '模型继续',
  'model.batch': '模型批量任务',
  'clay.generate': '模型生成',
  'clay.render': '模型渲染',
  'clay.review': '模型检查',
  'clay.publish': '模型发布',
  'clay.continue': '模型继续修订',
  'clay.recompile': '模型重新编译',
  'clay.batch': '模型批量任务',
  'search.index.item': '检索索引',
  'search.reindex.family': '检索索引重建',
  'ai.storage_advice': '收纳建议',
  'ai.memory.aggregate': '系统记忆整理',
  'export.family': '家庭导出',
  'notify.reminder.scan': '提醒扫描',
  'ops.cleanup': '运维清理',
};

/**
 * 读取任务类型中文标签。
 *
 * @param jobType 任务类型（`jobs.type`）。
 * @returns 中文短句；未知类型回落“后台任务”（保留信息不足的可观测口径）。
 */
export function jobTypeLabel(jobType: string): string {
  return JOB_TYPE_LABEL[jobType] ?? '后台任务';
}

/** 角色中文标签。 */
const ROLE_LABEL: Readonly<Record<string, string>> = {
  owner: '所有者',
  admin: '管理员',
  editor: '编辑成员',
  viewer: '查看成员',
  child: '儿童成员',
};

/** 任务终结通知输入。 */
export interface JobTerminalNotificationInput {
  /** 家庭 id（系统任务不产生通知）。 */
  readonly familyId: string;
  /** 任务 id。 */
  readonly jobId: string;
  /** 任务类型。 */
  readonly jobType: JobType;
  /** 终结状态。 */
  readonly status: 'done' | 'dead' | 'canceled';
}

/** 成员加入通知输入。 */
export interface MemberJoinedNotificationInput {
  /** 家庭 id。 */
  readonly familyId: string;
  /** 新成员行 id（`family_members.id`）。 */
  readonly memberId: string;
  /** 成员角色（写入正文）。 */
  readonly role: string;
}

/** 成员角色变更通知输入。 */
export interface MemberRoleChangedNotificationInput {
  /** 家庭 id。 */
  readonly familyId: string;
  /** 目标成员行 id。 */
  readonly memberId: string;
  /** 原角色。 */
  readonly fromRole: string;
  /** 新角色。 */
  readonly toRole: string;
}

/** 所有权转移通知输入。 */
export interface OwnershipTransferredNotificationInput {
  /** 家庭 id。 */
  readonly familyId: string;
  /** 新 owner 成员行 id。 */
  readonly toMemberId: string;
}

/**
 * 任务进入终结态（done/dead/canceled）时写通知。
 *
 * @param executor 调用方事务执行器（与任务状态迁移同事务）。
 * @param input 家庭/任务/状态。
 * @returns 是否新写入（重复投递返回 false）。
 */
export async function notifyJobTerminal(
  executor: SqlExecutor,
  input: JobTerminalNotificationInput,
): Promise<boolean> {
  const meta = JOB_STATUS_NOTIFICATION[input.status];
  const typeLabel = jobTypeLabel(input.jobType);
  const row = await insertNotification(executor, {
    familyId: input.familyId,
    memberId: null,
    kind: 'system',
    title: meta.title,
    body: `${meta.bodyPrefix}：${typeLabel}`,
    targetType: 'job',
    targetId: input.jobId,
    dedupeKey: `job.${input.status}:${input.jobId}`,
  });
  return row !== null;
}

/**
 * 新成员加入家庭时写通知。
 *
 * @param executor 调用方事务执行器（与成员创建同事务）。
 * @param input 家庭/成员/角色。
 * @returns 是否新写入。
 */
export async function notifyMemberJoined(
  executor: SqlExecutor,
  input: MemberJoinedNotificationInput,
): Promise<boolean> {
  const roleLabel = ROLE_LABEL[input.role] ?? input.role;
  const row = await insertNotification(executor, {
    familyId: input.familyId,
    memberId: null,
    kind: 'system',
    title: '新成员加入',
    body: `有新成员加入家庭（${roleLabel}）`,
    targetType: 'family_member',
    targetId: input.memberId,
    dedupeKey: `family.member_joined:${input.memberId}`,
  });
  return row !== null;
}

/**
 * 成员角色变更时写通知。
 *
 * @param executor 调用方事务执行器（与角色更新同事务）。
 * @param input 家庭/成员/角色迁移。
 * @returns 是否新写入。
 */
export async function notifyMemberRoleChanged(
  executor: SqlExecutor,
  input: MemberRoleChangedNotificationInput,
): Promise<boolean> {
  const toLabel = ROLE_LABEL[input.toRole] ?? input.toRole;
  const fromLabel = ROLE_LABEL[input.fromRole] ?? input.fromRole;
  const row = await insertNotification(executor, {
    familyId: input.familyId,
    memberId: null,
    kind: 'system',
    title: '成员角色变更',
    body: `成员角色已由「${fromLabel}」变更为「${toLabel}」`,
    targetType: 'family_member',
    targetId: input.memberId,
    dedupeKey: `family.member_role_changed:${input.memberId}:${input.toRole}`,
  });
  return row !== null;
}

/**
 * 家庭所有权转移成功时写通知。
 *
 * @param executor 调用方事务执行器（与所有权更新同事务）。
 * @param input 家庭/新 owner 成员。
 * @returns 是否新写入。
 *
 * @remarks 转移失败的事务整体回滚，不产生通知（失败由调用方错误响应展示）。
 */
export async function notifyOwnershipTransferred(
  executor: SqlExecutor,
  input: OwnershipTransferredNotificationInput,
): Promise<boolean> {
  const row = await insertNotification(executor, {
    familyId: input.familyId,
    memberId: null,
    kind: 'system',
    title: '家庭所有权已转移',
    body: '家庭所有权已转移给新所有者',
    targetType: 'family_member',
    targetId: input.toMemberId,
    dedupeKey: `family.owner_transferred:${input.toMemberId}`,
  });
  return row !== null;
}

/** 成员退出家庭通知输入。 */
export interface MemberLeftNotificationInput {
  /** 家庭 id。 */
  readonly familyId: string;
  /** 退出成员 id（成员历史保留）。 */
  readonly memberId: string;
}

/**
 * 成员退出家庭时写入家庭通知（给 owner/admin 的 system 通知，幂等去重）。
 *
 * @param executor 调用方事务执行器（与成员删除同事务）。
 * @param input 家庭与退出成员。
 * @returns 是否新写入。
 */
export async function notifyMemberLeft(
  executor: SqlExecutor,
  input: MemberLeftNotificationInput,
): Promise<boolean> {
  const row = await insertNotification(executor, {
    familyId: input.familyId,
    memberId: null,
    kind: 'system',
    title: '成员退出家庭',
    body: '有成员退出了家庭',
    targetType: 'family_member',
    targetId: input.memberId,
    dedupeKey: `family.member_left:${input.memberId}`,
  });
  return row !== null;
}
/** 账号治理通知输入（成员级定向；管理员操作后让本人知道发生了什么）。 */
export interface AccountGovernanceNotificationInput {
  /** 家庭 id。 */
  readonly familyId: string;
  /** 目标成员行 id（`family_members.id`；通知仅该成员可见）。 */
  readonly memberId: string;
  /** 去重键后缀（通常为请求 id，保证同一操作只通知一次；重复操作可再次通知）。 */
  readonly requestKey: string;
}

/**
 * 密码被管理员重置：通知本人（含「需要重新登录、旧会话已失效」的影响说明）。
 *
 * @param executor 调用方事务执行器。
 * @param input 家庭/成员/请求 key。
 * @returns 是否新写入。
 */
export async function notifyAccountPasswordReset(
  executor: SqlExecutor,
  input: AccountGovernanceNotificationInput,
): Promise<boolean> {
  const row = await insertNotification(executor, {
    familyId: input.familyId,
    memberId: input.memberId,
    kind: 'system',
    title: '登录密码已被管理员重置',
    body: '家庭管理员重置了你的登录密码，之前的登录会话已失效；请使用新密码重新登录。',
    targetType: 'account',
    dedupeKey: `account.password_reset:${input.requestKey}`,
  });
  return row !== null;
}

/**
 * 显示名被管理员修改：通知本人。
 *
 * @param executor 调用方事务执行器。
 * @param input 家庭/成员/请求 key 与旧/新显示名。
 * @returns 是否新写入。
 */
export async function notifyAccountDisplayNameChanged(
  executor: SqlExecutor,
  input: AccountGovernanceNotificationInput & { readonly fromName: string; readonly toName: string },
): Promise<boolean> {
  const row = await insertNotification(executor, {
    familyId: input.familyId,
    memberId: input.memberId,
    kind: 'system',
    title: '你的显示名已被修改',
    body: `家庭管理员把你的显示名从「${input.fromName}」改为「${input.toName}」。如有异议请联系家庭所有者。`,
    targetType: 'account',
    dedupeKey: `account.display_name_changed:${input.requestKey}`,
  });
  return row !== null;
}

/**
 * 账号被停用/恢复：通知本人（停用后本人可能在下次登录时才看到，文案需说明恢复路径）。
 *
 * @param executor 调用方事务执行器。
 * @param input 家庭/成员/请求 key 与目标状态。
 * @returns 是否新写入。
 */
export async function notifyAccountStatusChanged(
  executor: SqlExecutor,
  input: AccountGovernanceNotificationInput & { readonly suspended: boolean },
): Promise<boolean> {
  const row = await insertNotification(executor, {
    familyId: input.familyId,
    memberId: input.memberId,
    kind: 'system',
    title: input.suspended ? '你的账号已被停用' : '你的账号已恢复',
    body: input.suspended
      ? '家庭管理员停用了你的账号，所有登录会话已失效；如需恢复请联系家庭所有者。'
      : '家庭管理员恢复了你的账号，请重新登录后继续使用。',
    targetType: 'account',
    dedupeKey: `account.status_changed:${input.requestKey}:${String(input.suspended)}`,
  });
  return row !== null;
}
