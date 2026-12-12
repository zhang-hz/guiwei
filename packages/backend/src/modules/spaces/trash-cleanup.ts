/**
 * 柜子/收纳盒回收站到期清理（`ops.cleanup` 的 `spaces-trash` 目标）。
 *
 * 职责：把软删满保留期（30 天）的 `cabinets` / `containers` 从「回收站可见但永不消失」推进到
 * 「物理删除」：按 `deleted_at` 到期分批选择候选，逐行在保存点内删除（柜体级联格位/结构修订，
 * 容器子表由外键级联），被 RESTRICT 外键（仍有物品/子容器/格位引用）阻塞的行**跳过并计数**，
 * 绝不强删；成功删除写审计。删除柜体前解除 `file_refs(owner_type='cabinet'/'room')` 引用，
 * 避免 owner 行删除后引用悬空导致媒体文件被永久保护。
 *
 * 边界：
 * - 只删除已到期回收站行；未到期回收站项与未删除实体不受影响；
 * - 不移动、不删除物品（物品归属清理由 items 域负责；被引用时本目标跳过该柜子/容器）；
 * - 不直接写 media 表：文件引用经注入端口解除（引用归零时由 media 侧软删文件）；
 * - 不调度任务（复用每日 `ops.cleanup`）；删除是幂等的（行不存在即 0 行）。
 *
 * 关键不变量：
 * - 每个候选一个 `SAVEPOINT`：外键阻塞（SQLSTATE 23503）只跳过该候选并计数，不让整批失败；
 * - 删除语句重复校验 `deleted_at` 到期条件，避免与用户「回收站恢复」竞争时误删；
 * - 审计只含 id/时间/计数，不含实体名称等用户内容。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §7.3–7.5（回收站语义）；
 * `docs/architecture/backend/persistence.md` §8（业务实体软删 → 回收站 30 天 → 物理删除）；
 * `docs/progress/garbage-data-red-team-087.md` §2 R6（编排缺失但契约存在）。
 *
 * 维护归属：空间与位置域（spaces）。
 */
import { randomUUID } from 'node:crypto';

import type { SqlExecutor } from '../../db/query.js';
import type { SystemTx, UnitOfWork } from '../../db/uow.js';

/** 回收站保留期（天）：与物品回收站一致（30 天）。 */
export const SPACES_TRASH_RETENTION_DAYS = 30;

/** 单批默认上限（每行一个保存点，避免长事务与长锁）。 */
export const SPACES_TRASH_CLEANUP_BATCH_LIMIT = 100;

/** 清理审计动作名。 */
export const SPACES_TRASH_PURGE_AUDIT_ACTION = 'spaces.trash.purge';

/** 清理任务标识（审计 request_id 追溯）。 */
const SPACES_TRASH_REQUEST_ID = 'ops:spaces-trash:cleanup';

/** 回收站候选类型。 */
export type SpacesTrashKind = 'cabinet' | 'container';

/** 到期回收站候选行。 */
interface SpacesTrashCandidateRow {
  readonly kind: SpacesTrashKind;
  readonly id: string;
  readonly family_id: string;
  readonly deleted_at: Date;
}

/** 文件引用解除端口（worker 组合根以 media 服务实现；须在调用方事务内执行）。 */
export interface SpacesTrashFileReleasePort {
  /**
   * 解除柜体/房间封面文件引用（引用归零时由 media 侧软删文件）。
   *
   * @param tx 调用方事务。
   * @param fileId 文件 id。
   * @param ownerType 引用方类型（柜体/房间封面）。
   * @param ownerId 柜体/房间 id。
   * @returns 是否因无剩余引用而软删文件。
   */
  release(
    tx: SqlExecutor,
    fileId: string,
    ownerType: 'cabinet' | 'room',
    ownerId: string,
  ): Promise<boolean>;
}

/** 单批清理结果。 */
export interface SpacesTrashPurgeBatchResult {
  /** 本批物理删除的柜子数。 */
  readonly purgedCabinets: number;
  /** 本批物理删除的收纳盒数。 */
  readonly purgedContainers: number;
  /** 因 RESTRICT 外键（仍有物品/子容器/格位引用）跳过、未删除的候选数。 */
  readonly skippedBlocked: number;
  /** 是否还有到期候选（调用方据此继续循环）。 */
  readonly hasMore: boolean;
}

/** 清理器构造选项。 */
export interface SpacesTrashCleanupOptions {
  /** 事务边界（每批一个系统事务）。 */
  readonly uow: Pick<UnitOfWork, 'runSystem'>;
  /** 文件引用解除端口（有封面引用的柜子必须装配，否则该候选按阻塞跳过，不强删）。 */
  readonly files?: SpacesTrashFileReleasePort;
  /** 时钟注入（测试确定性）；缺省系统时钟。 */
  readonly clock?: () => Date;
  /** 保留期（天，默认 30；供部署/测试覆盖）。 */
  readonly retentionDays?: number;
  /** 单批上限（默认 {@link SPACES_TRASH_CLEANUP_BATCH_LIMIT}）。 */
  readonly batchLimit?: number;
}

/** 柜子/收纳盒回收站到期清理器（`ops.cleanup` 的 `spaces-trash` 目标）。 */
export class SpacesTrashCleanup {
  private readonly uow: Pick<UnitOfWork, 'runSystem'>;

  private readonly files: SpacesTrashFileReleasePort | undefined;

  private readonly clock: () => Date;

  private readonly retentionDays: number;

  private readonly batchLimit: number;

  /**
   * @param options 事务边界/文件引用端口/时钟/保留期/批量。
   */
  constructor(options: SpacesTrashCleanupOptions) {
    this.uow = options.uow;
    this.files = options.files;
    this.clock = options.clock ?? (() => new Date());
    this.retentionDays = Math.max(1, options.retentionDays ?? SPACES_TRASH_RETENTION_DAYS);
    this.batchLimit = Math.max(1, options.batchLimit ?? SPACES_TRASH_CLEANUP_BATCH_LIMIT);
  }

  /**
   * 清理一批到期回收站柜子/收纳盒（独立系统事务；幂等、可重试）。
   *
   * @param limit 单批上限（缺省构造时批量）。
   * @returns 删除/跳过计数与是否还有后续批次。
   */
  async purgeBatch(limit: number = this.batchLimit): Promise<SpacesTrashPurgeBatchResult> {
    const now = this.clock();
    const batchSize = Math.max(1, limit);
    return this.uow.runSystem({ requestId: SPACES_TRASH_REQUEST_ID }, async (tx) =>
      purgeSpacesTrashBatchInTransaction(tx, now, batchSize, {
        retentionDays: this.retentionDays,
        ...(this.files === undefined ? {} : { files: this.files }),
      }),
    );
  }
}

/** 回收站清理阻塞（端口缺失/引用未解除等不可强删场景）：按 skippedBlocked 计数并跳过。 */
class SpacesTrashBlockedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SpacesTrashBlockedError';
  }
}

/** 判断错误是否为外键阻塞（RESTRICT 引用仍存在）。 */
function isForeignKeyViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: unknown }).code === '23503'
  );
}

/**
 * 事务内执行一批回收站到期清理（供清理器与集成测试复用）。
 *
 * @param tx 系统事务。
 * @param now 判定基准时刻。
 * @param limit 单批上限。
 * @param options 保留期与文件引用解除端口。
 * @returns 本批结果。
 */
export async function purgeSpacesTrashBatchInTransaction(
  tx: SystemTx,
  now: Date,
  limit: number,
  options: {
    readonly retentionDays: number;
    readonly files?: SpacesTrashFileReleasePort;
  },
): Promise<SpacesTrashPurgeBatchResult> {
  const batchSize = Math.max(1, Math.trunc(limit));
  const cutoff = new Date(now.getTime() - Math.max(1, options.retentionDays) * 24 * 60 * 60 * 1_000);
  const candidates = await selectDueCandidates(tx, cutoff, batchSize);
  const rows = candidates.slice(0, batchSize);
  const hasMore = candidates.length > batchSize;

  let purgedCabinets = 0;
  let purgedContainers = 0;
  let skippedBlocked = 0;

  for (const candidate of rows) {
    await tx.query('SAVEPOINT spaces_trash_candidate');
    try {
      const purged =
        candidate.kind === 'cabinet'
          ? await purgeCabinetCandidate(tx, candidate, cutoff, options.files)
          : await purgeContainerCandidate(tx, candidate, cutoff);
      await tx.query('RELEASE SAVEPOINT spaces_trash_candidate');
      if (purged) {
        if (candidate.kind === 'cabinet') purgedCabinets += 1;
        else purgedContainers += 1;
        await insertSpacesTrashAudit(tx, candidate, now);
      }
    } catch (error: unknown) {
      await tx.query('ROLLBACK TO SAVEPOINT spaces_trash_candidate');
      await tx.query('RELEASE SAVEPOINT spaces_trash_candidate');
      if (isForeignKeyViolation(error) || error instanceof SpacesTrashBlockedError) {
        // 仍有物品/子容器/格位引用或缺少解除端口：跳过该候选，绝不强删；下一轮仍会重新评估。
        skippedBlocked += 1;
        continue;
      }
      throw error;
    }
  }

  return { purgedCabinets, purgedContainers, skippedBlocked, hasMore };
}

/**
 * 选择到期候选（柜子优先，按 `deleted_at` 升序合并；`FOR UPDATE SKIP LOCKED` 与恢复操作串行化）。
 *
 * @param tx 系统事务。
 * @param cutoff 到期截止时刻。
 * @param limit 单批上限（多取 1 行用于判断 hasMore）。
 * @returns 合并排序后的候选（最多 limit+1 行）。
 */
async function selectDueCandidates(
  tx: SystemTx,
  cutoff: Date,
  limit: number,
): Promise<SpacesTrashCandidateRow[]> {
  const fetchSize = limit + 1;
  const cabinets = await tx.query<SpacesTrashCandidateRow>(
    `SELECT 'cabinet' AS kind, id, family_id, deleted_at FROM cabinets
      WHERE deleted_at IS NOT NULL AND deleted_at <= $1
      ORDER BY deleted_at ASC, id ASC
      LIMIT $2
      FOR UPDATE SKIP LOCKED`,
    [cutoff, fetchSize],
  );
  const containers = await tx.query<SpacesTrashCandidateRow>(
    `SELECT 'container' AS kind, id, family_id, deleted_at FROM containers
      WHERE deleted_at IS NOT NULL AND deleted_at <= $1
      ORDER BY deleted_at ASC, id ASC
      LIMIT $2
      FOR UPDATE SKIP LOCKED`,
    [cutoff, fetchSize],
  );
  return [...cabinets.rows, ...containers.rows]
    .sort((left, right) => {
      const delta = left.deleted_at.getTime() - right.deleted_at.getTime();
      return delta !== 0 ? delta : left.id.localeCompare(right.id);
    })
    .slice(0, fetchSize);
}

/**
 * 删除一个到期柜子候选（先解除封面文件引用，再删行）。
 *
 * @param tx 系统事务。
 * @param candidate 候选行。
 * @param cutoff 到期截止时刻（删除条件复核）。
 * @param files 文件引用解除端口；缺失且有引用时按阻塞跳过。
 * @returns 是否实际删除。
 */
async function purgeCabinetCandidate(
  tx: SystemTx,
  candidate: SpacesTrashCandidateRow,
  cutoff: Date,
  files: SpacesTrashFileReleasePort | undefined,
): Promise<boolean> {
  const refs = await tx.query<{ file_id: string; owner_type: 'cabinet' | 'room' }>(
    `SELECT file_id, owner_type FROM file_refs
      WHERE owner_type IN ('cabinet', 'room') AND owner_id = $1`,
    [candidate.id],
  );
  if (refs.rows.length > 0) {
    if (files === undefined) {
      // 无解除端口时不强行删除：owner 行删除后引用会悬空并永久保护文件，按阻塞跳过等待装配。
      throw new SpacesTrashBlockedError('回收站柜子清理缺少文件引用解除端口，跳过带封面引用的柜子');
    }
    for (const ref of refs.rows) {
      await files.release(tx, ref.file_id, ref.owner_type, candidate.id);
    }
  }
  const deleted = await tx.query(
    `DELETE FROM cabinets
      WHERE id = $1 AND family_id = $2 AND deleted_at IS NOT NULL AND deleted_at <= $3`,
    [candidate.id, candidate.family_id, cutoff],
  );
  return (deleted.rowCount ?? 0) > 0;
}

/**
 * 删除一个到期收纳盒候选。
 *
 * @param tx 系统事务。
 * @param candidate 候选行。
 * @param cutoff 到期截止时刻（删除条件复核）。
 * @returns 是否实际删除。
 */
async function purgeContainerCandidate(
  tx: SystemTx,
  candidate: SpacesTrashCandidateRow,
  cutoff: Date,
): Promise<boolean> {
  const deleted = await tx.query(
    `DELETE FROM containers
      WHERE id = $1 AND family_id = $2 AND deleted_at IS NOT NULL AND deleted_at <= $3`,
    [candidate.id, candidate.family_id, cutoff],
  );
  return (deleted.rowCount ?? 0) > 0;
}

/**
 * 写回收站清理审计（只含 id/时间，不含实体名称）。
 *
 * @param tx 系统事务。
 * @param candidate 已删除候选。
 * @param now 清理时刻。
 */
async function insertSpacesTrashAudit(
  tx: SystemTx,
  candidate: SpacesTrashCandidateRow,
  now: Date,
): Promise<void> {
  await tx.query(
    `INSERT INTO audit_logs
       (id, family_id, actor_user_id, action, entity_type, entity_id, result, summary, request_id, created_at)
     VALUES ($8, $1, NULL, $2, $3, $4, 'success', $5::jsonb, $6, $7)`,
    [
      candidate.family_id,
      SPACES_TRASH_PURGE_AUDIT_ACTION,
      candidate.kind,
      candidate.id,
      JSON.stringify({ deletedAt: candidate.deleted_at.toISOString() }),
      SPACES_TRASH_REQUEST_ID,
      now,
      randomUUID(),
    ],
  );
}

/**
 * 创建回收站到期清理器。
 *
 * @param options 事务边界/文件引用端口/时钟/保留期/批量。
 * @returns 清理器实例。
 */
export function createSpacesTrashCleanup(
  options: SpacesTrashCleanupOptions,
): SpacesTrashCleanup {
  return new SpacesTrashCleanup(options);
}
