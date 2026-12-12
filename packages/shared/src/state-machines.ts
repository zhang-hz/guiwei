/**
 * 状态机迁移表：任务、Run、上传会话、导出、发布状态、内容状态、通知、邀请、会话与物品。
 *
 * 职责：以机器可读的 `from → to` 边集合表达 data-and-api §3.2 的状态机；
 * 服务层据此校验迁移，前端与测试据此断言非法迁移被拒绝。
 * 数据库 CHECK 只约束取值，不约束迁移路径；终态不可逆。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §3.2（状态机）、§7.14（任务）、§7.12（模型）。
 *
 * 约束：未登记的迁移一律视为非法；若业务需要新增迁移边，必须先改 data-and-api 与本表，
 * 再改 service 实现，禁止在 service 内私加例外。
 */
import type {
  CatalogEntryStatus,
  ExportStatus,
  ItemStatus,
  JobStatus,
  NotificationState,
  RunStatus,
  UploadStatus,
} from './enums.js';

/** 状态迁移表：键为起始状态，值为允许到达的状态集合；未出现的状态视为终态。 */
export type TransitionMap<S extends string> = Readonly<Record<S, readonly S[]>>;

/** 任务迁移：`queued → running → done | queued（重试）| dead | canceled`；`dead` 可经管理端重放回 `queued`。 */
export const JOB_TRANSITIONS: TransitionMap<JobStatus> = {
  queued: ['running', 'canceled'],
  running: ['done', 'queued', 'dead', 'canceled'],
  done: [],
  dead: ['queued'],
  canceled: [],
};

/**
 * Run 迁移：`queued → canceled` 仅用于生产 Run（排队期任务被取消，直接终态且不写 `run_steps`，ADR-152）；
 * 人工闸门只在 `waiting_human` 与 `running` 之间往返；
 * `runtime` Run 不进入 `queued`/`waiting_human`（只允许 `running → done | failed | canceled`，由 service 校验）。
 */
export const RUN_TRANSITIONS: TransitionMap<RunStatus> = {
  queued: ['running', 'canceled'],
  running: ['done', 'failed', 'canceled', 'waiting_human'],
  waiting_human: ['running', 'done', 'failed', 'canceled'],
  done: [],
  failed: [],
  canceled: [],
};

/** 上传会话迁移：`open` 只能进入三个互斥终态；`complete` 在事务内校验哈希后置 `completed`。 */
export const UPLOAD_SESSION_TRANSITIONS: TransitionMap<UploadStatus> = {
  open: ['completed', 'aborted', 'expired'],
  completed: [],
  aborted: [],
  expired: [],
};

/** 导出任务迁移：`queued → processing → ready → expired`；失败只在执行阶段发生。 */
export const EXPORT_JOB_TRANSITIONS: TransitionMap<ExportStatus> = {
  queued: ['processing'],
  processing: ['ready', 'failed'],
  ready: ['expired'],
  failed: [],
  expired: [],
};

/**
 * 模型/商品条目发布状态迁移（`catalog_entries.status` 是发布状态唯一来源）。
 * `changes_requested` 与 `rejected` 都不新增发布状态，而是把条目退回 `draft` 修订。
 */
export const CATALOG_ENTRY_TRANSITIONS: TransitionMap<CatalogEntryStatus> = {
  draft: ['validated'],
  validated: ['in_review'],
  in_review: ['approved', 'draft', 'rejected'],
  approved: ['published'],
  published: ['deprecated', 'archived'],
  deprecated: ['archived'],
  archived: [],
  rejected: ['draft'],
};

/** 通知迁移；重新生成提醒时 `dismissed` 可因新窗口恢复为 `unread`（不新增状态）。 */
export const NOTIFICATION_TRANSITIONS: TransitionMap<NotificationState> = {
  unread: ['read', 'dismissed', 'handled'],
  read: ['handled'],
  dismissed: ['handled', 'unread'],
  handled: [],
};

/** 邀请状态；由 `revoked_at`/`expires_at`/`used_count` 派生，不落独立状态列。 */
export type InvitationState = 'active' | 'accepted' | 'expired' | 'revoked' | 'exhausted';

/** 邀请迁移：任一终态不可复用；重复接受是幂等操作，不产生新迁移。 */
export const INVITATION_TRANSITIONS: TransitionMap<InvitationState> = {
  active: ['accepted', 'expired', 'revoked', 'exhausted'],
  accepted: [],
  expired: [],
  revoked: [],
  exhausted: [],
};

/** 会话状态；由 `revoked_at`/`expires_at` 派生。轮换后旧会话置 `revoked`。 */
export type SessionState = 'active' | 'revoked' | 'expired';

/** 会话迁移：吊销与过期都是终态。 */
export const SESSION_TRANSITIONS: TransitionMap<SessionState> = {
  active: ['revoked', 'expired'],
  revoked: [],
  expired: [],
};

/**
 * 物品状态迁移；位置与状态正交——借出/丢失不改变位置，`discarded/donated` 保留历史并软删。
 * `lent` 只能由借出接口写入，归还置回 `stored`。
 */
export const ITEM_TRANSITIONS: TransitionMap<ItemStatus> = {
  stored: ['lent', 'lost', 'discarded', 'donated'],
  lent: ['stored'],
  lost: ['stored'],
  discarded: [],
  donated: [],
  wishlist: ['stored'],
};

/**
 * 判断一次状态迁移是否被迁移表允许。
 *
 * @param map 状态迁移表（如 {@link JOB_TRANSITIONS}）。
 * @param from 起始状态。
 * @param to 目标状态。
 * @returns 边存在于表中时返回 `true`；同状态自迁移按非法处理。
 */
export function canTransition<S extends string>(
  map: TransitionMap<S>,
  from: S,
  to: S,
): boolean {
  return map[from].includes(to);
}

/**
 * 列出某状态的合法后继状态。
 *
 * @param map 状态迁移表。
 * @param from 起始状态。
 * @returns 该状态允许到达的状态列表（终态返回空数组）。
 */
export function nextStates<S extends string>(map: TransitionMap<S>, from: S): readonly S[] {
  return map[from];
}

/**
 * 判断状态是否为终态（迁移表中后继为空）。
 *
 * @param map 状态迁移表。
 * @param state 待判断状态。
 * @returns 无合法后继时返回 `true`。
 */
export function isTerminalState<S extends string>(map: TransitionMap<S>, state: S): boolean {
  return map[state].length === 0;
}

/** 标签码状态；`active` 恰有一个开放绑定，`retired` 终态。 */
export type CodeStateValue = 'active' | 'retired';

/**
 * 码状态迁移；`retired` 无出边（标签丢失/损坏/人工退役/转移替换/实体硬删都只入不出）。
 *
 * @remarks 目标码被转移替换、实体硬删都不产生 API 主动迁移入口，而是 service/触发器在同一事务内写入。
 */
export const CODE_TRANSITIONS: TransitionMap<CodeStateValue> = {
  active: ['retired'],
  retired: [],
};
