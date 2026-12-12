/**
 * 回收站到期清理（任务化、可重试）。
 *
 * 职责：为 `ops.cleanup` 的 `items-trash` 目标提供分批彻底删除：
 * - 只选择**已到期**的软删物品（`deleted_at <= now - 30 天`），未到期回收站项不受影响；
 * - 每批在独立系统事务中执行：先解除照片文件引用（media `release`），再删除物品行
 *   （`item_photos`/`tags`/`favorites`/事件/移动/库存/批次/借还等子表由 FK `ON DELETE CASCADE` 清理），
 *   最后写审计（`items.trash.purge`）；
 * - 单批有限（默认 100）并由调用方循环；条件删除 + 引用解除幂等，失败整批回滚后任务重试安全。
 *
 * 边界：只处理 items 域数据与 `audit_logs` 写入；不调度任务（调度复用 worker 既有 `ops.cleanup`），
 * 不直接操作 media 表（照片引用经传入端口解除）。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §7.6（回收站 30 天）；
 * `backend.md` §7.5–§7.6（`ops.cleanup`）。
 */

import { randomUUID } from 'node:crypto';

import type { SqlExecutor } from '../../db/query.js';
import type { SystemTx, UnitOfWork } from '../../db/uow.js';

import { TRASH_RETENTION_DAYS, trashCutoff } from './trash-policy.js';

/** 默认单批清理上限（避免长事务；由调用方循环）。 */
export const TRASH_CLEANUP_BATCH_LIMIT = 100;

/** 照片引用解除端口（worker 组合根以 media 服务实现；须在调用方事务内执行）。 */
export interface TrashPhotoReleasePort {
  /** 解除 `files` 对 `item` 的引用（引用归零时由 media 侧软删文件）。 */
  release(
    tx: SqlExecutor,
    fileId: string,
    ownerType: 'item',
    ownerId: string,
  ): Promise<boolean>;
}

/** 清理审计动作名（与其它审计动作一致的领域前缀）。 */
export const TRASH_PURGE_AUDIT_ACTION = 'items.trash.purge';

/** 清理任务标识（用于审计 request_id 追溯）。 */
const CLEANUP_REQUEST_ID = 'ops:items-trash:cleanup';

/** 构造选项。 */
export interface ItemTrashCleanupOptions {
  /** 事务执行器（只用系统短事务）。 */
  readonly uow: Pick<UnitOfWork, 'runSystem'>;
  /** 照片引用解除端口（有照片的到期物品必须配置，否则整批失败避免引用泄漏）。 */
  readonly photos?: TrashPhotoReleasePort;
  /** 可注入时钟（测试覆盖到期边界；缺省 `new Date()`）。 */
  readonly clock?: () => Date;
  /** 保留期（天，默认 30；供部署/测试覆盖）。 */
  readonly retentionDays?: number;
  /** 单批上限（默认 {@link TRASH_CLEANUP_BATCH_LIMIT}）。 */
  readonly batchLimit?: number;
}

/** 单批清理结果。 */
export interface TrashCleanupBatchResult {
  /** 实际彻底删除的物品数。 */
  readonly purged: number;
  /** 是否还有到期批次（调用方据此继续循环）。 */
  readonly hasMore: boolean;
}

/** 到期回收站物品清理器（`ops.cleanup` 的 `items-trash` 目标）。 */
export class ItemTrashCleanup {
  private readonly uow: Pick<UnitOfWork, 'runSystem'>;

  private readonly photos: TrashPhotoReleasePort | undefined;

  private readonly clock: () => Date;

  private readonly retentionDays: number;

  private readonly batchLimit: number;

  /**
   * @param options 事务/照片引用端口/时钟/保留期/批量。
   */
  constructor(options: ItemTrashCleanupOptions) {
    this.uow = options.uow;
    this.photos = options.photos;
    this.clock = options.clock ?? (() => new Date());
    this.retentionDays = options.retentionDays ?? TRASH_RETENTION_DAYS;
    this.batchLimit = Math.max(1, options.batchLimit ?? TRASH_CLEANUP_BATCH_LIMIT);
  }

  /**
   * 清理一批到期回收站物品（独立系统事务；幂等、可重试）。
   *
   * @param limit 单批上限（缺省用构造时批量）。
   * @returns 实际删除数量与是否还有后续批次。
   */
  async purgeBatch(limit: number = this.batchLimit): Promise<TrashCleanupBatchResult> {
    const now = this.clock();
    const cutoff = trashCutoff(now, this.retentionDays);
    const batchSize = Math.max(1, limit);
    return this.uow.runSystem({ requestId: CLEANUP_REQUEST_ID }, async (tx) =>
      this.purgeInTransaction(tx, cutoff, batchSize, now),
    );
  }

  /**
   * 事务内执行一批清理（先解除照片引用，再删物品，逐项写审计）。
   *
   * @param tx 系统事务。
   * @param cutoff 到期截止时刻。
   * @param limit 批量。
   * @param now 清理时刻（审计/日志）。
   * @returns 单批结果。
   */
  private async purgeInTransaction(
    tx: SystemTx,
    cutoff: Date,
    limit: number,
    now: Date,
  ): Promise<TrashCleanupBatchResult> {
    const candidates = await tx.query<{ id: string; family_id: string; deleted_at: Date }>(
      `SELECT id, family_id, deleted_at FROM items
        WHERE deleted_at IS NOT NULL AND deleted_at <= $1
        ORDER BY deleted_at ASC, id ASC
        LIMIT $2`,
      [cutoff, limit + 1],
    );
    const rows = candidates.rows.slice(0, limit);
    const hasMore = candidates.rows.length > limit;
    let purged = 0;

    for (const row of rows) {
      const photos = await tx.query<{ file_id: string }>(
        'SELECT file_id FROM item_photos WHERE item_id = $1 ORDER BY sort_order ASC, file_id ASC',
        [row.id],
      );
      if (photos.rows.length > 0) {
        if (this.photos === undefined) {
          // 有照片引用却未装配解除端口：抛错回滚整批（避免删物品后文件引用悬空、可重试）。
          throw new Error('回收站清理缺少照片引用解除端口，无法安全彻底删除带照片物品');
        }
        for (const photo of photos.rows) {
          await this.photos.release(tx, photo.file_id, 'item', row.id);
        }
      }
      const deleted = await tx.query(
        `DELETE FROM items
          WHERE id = $1 AND family_id = $2 AND deleted_at IS NOT NULL AND deleted_at <= $3`,
        [row.id, row.family_id, cutoff],
      );
      if ((deleted.rowCount ?? 0) === 0) {
        continue;
      }
      purged += 1;
      await this.insertPurgeAudit(tx, row, now);
    }

    return { purged, hasMore };
  }

  /**
   * 写彻底删除审计（家庭作用域，操作者为系统清理任务）。
   *
   * @param tx 系统事务。
   * @param row 被删物品行。
   * @param now 清理时刻。
   */
  private async insertPurgeAudit(
    tx: SystemTx,
    row: { id: string; family_id: string; deleted_at: Date },
    now: Date,
  ): Promise<void> {
    await tx.query(
      `INSERT INTO audit_logs
         (id, family_id, actor_user_id, session_id, action, entity_type, entity_id, result, summary, request_id, created_at)
       VALUES ($1, $2, NULL, NULL, $3, 'item', $4, 'success', $5::jsonb, $6, $7)`,
      [
        randomUUID(),
        row.family_id,
        TRASH_PURGE_AUDIT_ACTION,
        row.id,
        JSON.stringify({
          deletedAt: row.deleted_at.toISOString(),
          purgedAt: now.toISOString(),
          retentionDays: this.retentionDays,
        }),
        CLEANUP_REQUEST_ID,
        now,
      ],
    );
  }
}
