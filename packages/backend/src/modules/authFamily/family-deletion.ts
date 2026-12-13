/**
 * 家庭注销冷静期到期执行（`ops.cleanup` 的 `family-deletion` 目标）。
 *
 * 职责：把 `families.status='pending_deletion'` 且 `deletion_scheduled_at <= now` 的家庭从
 * 「标记」推进到「物理删除」：收集该家庭媒体对象键 → 删除 `families` 行（业务行随
 * `ON DELETE CASCADE` 清理，`file_refs` 随 `files` 级联删除）→ 删除已无任何家庭归属的用户
 * （账号、凭证、会话随 `ON DELETE CASCADE` 清理）→ 写注销执行审计；返回媒体对象键由调用方
 * 在事务提交后物理删除。
 *
 * 边界：
 * - 只删除已到期且处于冷静期的家庭；`active`/已取消注销的家庭不受影响；
 * - **执行开关与备份门**：`FAMILY_DELETION_ENABLED` 与 `FAMILY_DELETION_BACKUP_CONFIRMED` 必须同时为真
 *   （组合根合并为 `enabled`）；未开启时本执行器返回 skipped、不连数据库，目标仍被每日编排且有显式
 *   job 进度（不是静默跳过）。开启前置由运维保证：先 `ops backup` + `ops verify` 完成已验证 OSS 备份；
 * - 不物理删除媒体对象（由调用方经 MediaStore 删除；失败时媒体 GC 的孤儿回收兜底）；
 * - 不删除审计历史（`audit_logs.family_id` 由 FK 置空，保留合规证据）；
 * - 不调度任务（复用每日 `ops.cleanup`），不提供撤销入口（冷静期内撤销走 `POST /family/deletion-cancel`）。
 *
 * 关键不变量：
 * - 一个家庭一批、单事务：`families` 行锁 + 删除级联原子生效；进程中断时未提交的事务整体回滚，
 *   下次执行按 `deletion_scheduled_at` 重新命中，幂等；
 * - 只有「删除后不再属于任何家庭、不是任何家庭 owner、没有邀请创建记录」的用户才物理删除，
 *   避免误删仍属于其它家庭的账号（邀请 `created_by` 为 RESTRICT 外键，必须显式排除）；
 * - 媒体键在删除前收集，删除后由调用方删除对象：即使对象删除失败，DB 已无引用，
 *   `media.gc` 的孤儿对象回收会兜底，不会留下永久保护；
 * - 审计在删除后写入（family_id=NULL），只含计数与到期时间，不含家庭名/成员 PII。
 *
 * 权威文档：`docs/architecture/backend/persistence.md` §8（家庭注销：到期物理删除数据库行 + 文件前缀）；
 * `docs/architecture/backend/observability-and-ops.md` §8；backend.md §6（注销事务边界）与 §7.5（`ops.cleanup`）。
 *
 * 维护归属：认证与家庭域（authFamily）。
 */
import type { SystemTx, UnitOfWork } from '../../db/uow.js';

import { EVENTS } from './events.js';
import { insertAuditLog } from './repository-common.js';

/** 单批默认家庭数：每家庭一个事务（家庭规模可达数万行），批用于限制单轮清理时长。 */
export const FAMILY_DELETION_BATCH_LIMIT = 1;

/** 家庭注销删除事务默认预算（毫秒）：级联删除可能远大于普通请求事务。 */
export const FAMILY_DELETION_TRANSACTION_TIMEOUT_MS = 120_000;

/** 清理任务标识（审计 request_id 追溯）。 */
const FAMILY_DELETION_REQUEST_ID = 'ops:family-deletion:cleanup';

/** 单个家庭的注销执行摘要（审计/观测；不含家庭名与成员 PII）。 */
export interface FamilyDeletionSummary {
  /** 被删除的家庭 id。 */
  readonly familyId: string;
  /** 注销冷静期到期时刻（ISO 字符串）。 */
  readonly scheduledAt: string;
  /** 该家庭媒体对象数（删除前收集）。 */
  readonly files: number;
  /** 成员数（删除前收集）。 */
  readonly members: number;
  /** 因不再属于任何家庭而一并删除的用户数。 */
  readonly deletedUsers: number;
}

/** 家庭注销单批结果。 */
export interface FamilyDeletionBatchResult {
  /** 执行开关未开启时为 true（本批未连库、未删除任何数据）。 */
  readonly skipped: boolean;
  /** 跳过原因（`disabled`：执行开关/备份门未满足）。 */
  readonly skipReason?: 'disabled';
  /** 本批删除的家庭数。 */
  readonly deletedFamilies: number;
  /** 本批一并删除的用户数。 */
  readonly deletedUsers: number;
  /** 需要调用方在事务提交后物理删除的媒体对象键（去重）。 */
  readonly mediaStorageKeys: readonly string[];
  /** 逐家庭摘要（审计已同事务写入）。 */
  readonly summaries: readonly FamilyDeletionSummary[];
  /** 是否还有到期家庭（调用方据此继续循环）。 */
  readonly hasMore: boolean;
}

/** 家庭注销执行器构造选项。 */
export interface FamilyDeletionCleanupOptions {
  /** 事务边界（每批一个系统事务）。 */
  readonly uow: Pick<UnitOfWork, 'runSystem'>;
  /** 时钟注入（测试确定性）；缺省系统时钟。 */
  readonly clock?: () => Date;
  /** 单批家庭数（默认 {@link FAMILY_DELETION_BATCH_LIMIT}）。 */
  readonly batchLimit?: number;
  /** 单批事务预算（默认 {@link FAMILY_DELETION_TRANSACTION_TIMEOUT_MS}）。 */
  readonly transactionTimeoutMs?: number;
  /**
   * 执行开关（默认关闭）。
   *
   * @remarks 由组合根合并 `FAMILY_DELETION_ENABLED` 与 `FAMILY_DELETION_BACKUP_CONFIRMED` 两项环境变量：
   * 只有同时为真才允许物理删除；关闭时 `deleteBatch` 返回 skipped，避免默认部署误删家庭数据。
   */
  readonly enabled?: boolean;
}

/** 到期家庭候选行。 */
interface DueFamilyRow {
  readonly id: string;
  readonly deletion_scheduled_at: Date;
}

/** 家庭注销冷静期到期执行器（`ops.cleanup` 的 `family-deletion` 目标）。 */
export class FamilyDeletionCleanup {
  private readonly uow: Pick<UnitOfWork, 'runSystem'>;

  private readonly clock: () => Date;

  private readonly batchLimit: number;

  private readonly transactionTimeoutMs: number;

  private readonly enabled: boolean;

  /**
   * @param options 事务边界/时钟/单批家庭数/事务预算/执行开关。
   */
  constructor(options: FamilyDeletionCleanupOptions) {
    this.uow = options.uow;
    this.clock = options.clock ?? (() => new Date());
    this.batchLimit = Math.max(1, options.batchLimit ?? FAMILY_DELETION_BATCH_LIMIT);
    this.transactionTimeoutMs = Math.max(
      1,
      options.transactionTimeoutMs ?? FAMILY_DELETION_TRANSACTION_TIMEOUT_MS,
    );
    this.enabled = options.enabled ?? false;
  }

  /** 执行开关是否已开启（开关 + 备份门同时满足）。 */
  isEnabled(): boolean {
    return this.enabled;
  }

  /**
   * 删除一批到期注销家庭（独立系统事务；幂等、可重试）。
   *
   * @param limit 单批家庭数（缺省构造时批量）。
   * @returns 删除计数、需物理删除的媒体键与是否还有后续批次。
   */
  async deleteBatch(limit: number = this.batchLimit): Promise<FamilyDeletionBatchResult> {
    const now = this.clock();
    const batchSize = Math.max(1, limit);
    if (!this.enabled) {
      // 开关/备份门未满足：不连库、不删除；返回显式 skipped 供 handler 写入进度与任务结果。
      return {
        skipped: true,
        skipReason: 'disabled',
        deletedFamilies: 0,
        deletedUsers: 0,
        mediaStorageKeys: [],
        summaries: [],
        hasMore: false,
      };
    }
    return this.uow.runSystem(
      {
        requestId: FAMILY_DELETION_REQUEST_ID,
        timeoutMs: this.transactionTimeoutMs,
        statementTimeoutMs: this.transactionTimeoutMs,
      },
      async (tx) => deleteDueFamilyBatchInTransaction(tx, now, batchSize),
    );
  }
}

/**
 * 事务内删除一批到期注销家庭（供清理器与集成测试复用）。
 *
 * @param tx 系统事务。
 * @param now 判定基准时刻（`deletion_scheduled_at <= now` 才删除）。
 * @param limit 单批家庭数。
 * @returns 本批结果；媒体对象键需由调用方在事务提交后删除。
 */
export async function deleteDueFamilyBatchInTransaction(
  tx: SystemTx,
  now: Date,
  limit: number,
): Promise<FamilyDeletionBatchResult> {
  const batchSize = Math.max(1, Math.trunc(limit));
  const candidates = await tx.query<DueFamilyRow>(
    `SELECT id, deletion_scheduled_at FROM families
      WHERE status = 'pending_deletion'
        AND deletion_scheduled_at IS NOT NULL
        AND deletion_scheduled_at <= $1
      ORDER BY deletion_scheduled_at ASC, id ASC
      LIMIT $2
      FOR UPDATE SKIP LOCKED`,
    [now, batchSize + 1],
  );
  const rows = candidates.rows.slice(0, batchSize);
  const hasMore = candidates.rows.length > batchSize;
  const mediaStorageKeys: string[] = [];
  const summaries: FamilyDeletionSummary[] = [];
  let deletedUsers = 0;

  for (const family of rows) {
    const familyFiles = await collectFamilyDeletionContext(tx, family.id, mediaStorageKeys);
    const memberResult = await tx.query<{ user_id: string }>(
      'SELECT user_id FROM family_members WHERE family_id = $1',
      [family.id],
    );
    const memberIds = memberResult.rows.map((row) => row.user_id);
    const deleted = await tx.query(
      `DELETE FROM families WHERE id = $1 AND status = 'pending_deletion'`,
      [family.id],
    );
    if ((deleted.rowCount ?? 0) === 0) {
      // 并发下已被其它执行者删除/取消：跳过且不写重复审计。
      continue;
    }
    const deletedUserRows = await deleteOrphanedUsers(tx, memberIds);
    deletedUsers += deletedUserRows;
    summaries.push({
      familyId: family.id,
      scheduledAt: family.deletion_scheduled_at.toISOString(),
      files: familyFiles,
      members: memberIds.length,
      deletedUsers: deletedUserRows,
    });
    await insertAuditLog(
      tx,
      {
        familyId: null,
        actorUserId: null,
        sessionId: null,
        action: EVENTS.DELETION_EXECUTED,
        entityType: 'family',
        entityId: family.id,
        summary: {
          scheduledAt: family.deletion_scheduled_at.toISOString(),
          deletedUsers: deletedUserRows,
          members: memberIds.length,
        },
        requestId: FAMILY_DELETION_REQUEST_ID,
      },
      now,
    );
  }

  return {
    skipped: false,
    deletedFamilies: summaries.length,
    deletedUsers,
    mediaStorageKeys,
    summaries,
    hasMore,
  };
}

/**
 * 在删除家庭前收集其媒体对象键（去重追加到 `target`）。
 *
 * @param tx 系统事务。
 * @param familyId 家庭 id。
 * @param target 收集目标数组（原地追加）。
 * @returns 该家庭的媒体对象数。
 */
async function collectFamilyDeletionContext(
  tx: SystemTx,
  familyId: string,
  target: string[],
): Promise<number> {
  const files = await tx.query<{ storage_key: string }>(
    'SELECT DISTINCT storage_key FROM files WHERE family_id = $1',
    [familyId],
  );
  for (const row of files.rows) {
    if (!target.includes(row.storage_key)) {
      target.push(row.storage_key);
    }
  }
  return files.rows.length;
}

/**
 * 删除一批已无家庭归属的用户（账号/凭证/会话级联清理）。
 *
 * @remarks 仅删除「不再是任何家庭成员、不是任何家庭 owner、没有邀请创建记录」的用户：
 * 前者避免误删仍属于其它家庭的账号，后者满足 `invitations.created_by ON DELETE RESTRICT`。
 *
 * @param tx 系统事务。
 * @param userIds 家庭删除前收集的成员用户 id。
 * @returns 实际删除的用户数。
 */
async function deleteOrphanedUsers(tx: SystemTx, userIds: readonly string[]): Promise<number> {
  if (userIds.length === 0) {
    return 0;
  }
  const result = await tx.query<{ id: string }>(
    `DELETE FROM users u
      WHERE u.id = ANY($1::uuid[])
        AND NOT EXISTS (SELECT 1 FROM family_members m WHERE m.user_id = u.id)
        AND NOT EXISTS (SELECT 1 FROM families f WHERE f.owner_user_id = u.id)
        AND NOT EXISTS (SELECT 1 FROM invitations i WHERE i.created_by = u.id)
      RETURNING id`,
    [userIds],
  );
  return result.rows.length;
}

/**
 * 创建家庭注销冷静期到期执行器。
 *
 * @param options 事务边界/时钟/批量/事务预算。
 * @returns 执行器实例。
 */
export function createFamilyDeletionCleanup(
  options: FamilyDeletionCleanupOptions,
): FamilyDeletionCleanup {
  return new FamilyDeletionCleanup(options);
}
