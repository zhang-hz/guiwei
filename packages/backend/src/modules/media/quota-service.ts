/**
 * 家庭媒体配额与磁盘水位服务。
 *
 * 职责：在创建上传与完成上传两个时点校验家庭配额（已提交文件 + open 会话预占 + 本次字节），
 * 并检查磁盘水位（80% 告警、90% 拒绝）；配额只统计 committed 文件，软删文件在物理清理前不再计费。
 *
 * 权威文档：`docs/architecture/backend/media-and-models.md` §3（存储预算与 20GB 配额）、§5（配额）；
 * `docs/architecture/implementation/data-and-api.md` §6.8（上传校验链）、§8（QUOTA_EXCEEDED/STORAGE_FULL）。
 *
 * 约束：本期用「单条 SQL 汇总 + 事务内校验」的保守实现，不做原子额度预留（单家庭、并发≤3，
 * 超卖窗口极小）；多家庭启用时改为 `media_quota` 行锁/预占。
 */
import type { SqlExecutor } from '../../db/query.js';
import type { AppLogger } from '../../observability/logger.js';
import { quotaExceeded, storageFull } from './errors.js';
import { DISK_REJECT_RATIO, DISK_WARN_RATIO, type MediaStore } from './media-store.js';
import { countOpenUploadSessions, sumFamilyCommittedBytes, sumOpenUploadDeclaredBytes } from './repository.js';

/** 单家庭同时进行的上传会话上限（data-and-api §6.8：并发上传 ≤3）。 */
export const MAX_CONCURRENT_UPLOADS = 3;

/** 配额服务构造选项。 */
export interface QuotaServiceOptions {
  /** 家庭配额（字节）。 */
  readonly quotaBytes: number;
  /** 存储端口（磁盘水位）。 */
  readonly store: MediaStore;
  /** 日志器（水位告警）。 */
  readonly logger?: AppLogger;
}

/** 配额快照。 */
export interface QuotaSnapshot {
  /** 已提交文件占用。 */
  readonly usedBytes: number;
  /** open 会话预占。 */
  readonly reservedBytes: number;
  /** 家庭配额。 */
  readonly quotaBytes: number;
  /** 剩余可上传字节（不小于 0）。 */
  readonly remainingBytes: number;
}

/** 家庭媒体配额服务。 */
export class QuotaService {
  private readonly quotaBytes: number;
  private readonly store: MediaStore;
  private readonly logger: AppLogger | undefined;

  /**
   * @param options 配额、存储与可选日志。
   */
  public constructor(options: QuotaServiceOptions) {
    this.quotaBytes = options.quotaBytes;
    this.store = options.store;
    this.logger = options.logger;
  }

  /** 读取配额快照。 */
  public async snapshot(executor: SqlExecutor, familyId: string, now: Date): Promise<QuotaSnapshot> {
    const usedBytes = await sumFamilyCommittedBytes(executor, familyId);
    const reservedBytes = await sumOpenUploadDeclaredBytes(executor, familyId, now);
    const remainingBytes = Math.max(0, this.quotaBytes - usedBytes - reservedBytes);
    return { usedBytes, reservedBytes, quotaBytes: this.quotaBytes, remainingBytes };
  }

  /**
   * 校验创建上传：并发会话上限 + 配额预占 + 磁盘水位。
   *
   * @param executor 事务/池执行器。
   * @param familyId 家庭 ID。
   * @param incomingBytes 声明字节数。
   * @param now 当前时间（注入测试时钟）。
   * @throws {@link import('./errors.js').MediaError} 超并发 429 RATE_LIMITED；超配额 429 QUOTA_EXCEEDED；
   *   磁盘水位达阈值 507 STORAGE_FULL。
   */
  public async assertCreateAllowed(
    executor: SqlExecutor,
    familyId: string,
    incomingBytes: number,
    now: Date,
  ): Promise<QuotaSnapshot> {
    const openSessions = await countOpenUploadSessions(executor, familyId, now);
    if (openSessions >= MAX_CONCURRENT_UPLOADS) {
      throw quotaExceeded(`同时进行的上传会话已达上限 ${MAX_CONCURRENT_UPLOADS}，请完成或取消后再试`);
    }
    const snapshot = await this.snapshot(executor, familyId, now);
    if (snapshot.usedBytes + snapshot.reservedBytes + incomingBytes > this.quotaBytes) {
      throw quotaExceeded(
        `家庭媒体配额不足（已用 ${snapshot.usedBytes} 字节，预占 ${snapshot.reservedBytes} 字节，配额 ${this.quotaBytes} 字节）`,
      );
    }
    await this.assertDiskWritable();
    return snapshot;
  }

  /**
   * 校验完成上传：把本会话从前述预占中剔除后再判断最终占用。
   *
   * @param executor 事务执行器。
   * @param familyId 家庭 ID。
   * @param finalBytes 本次文件最终字节数。
   * @param ownDeclaredBytes 本会话声明字节数（从预占中剔除）。
   * @param now 当前时间。
   * @throws {@link import('./errors.js').MediaError} 超配额 429。
   */
  public async assertCompleteAllowed(
    executor: SqlExecutor,
    familyId: string,
    finalBytes: number,
    ownDeclaredBytes: number,
    now: Date,
  ): Promise<void> {
    const snapshot = await this.snapshot(executor, familyId, now);
    const othersReserved = Math.max(0, snapshot.reservedBytes - ownDeclaredBytes);
    if (snapshot.usedBytes + othersReserved + finalBytes > this.quotaBytes) {
      throw quotaExceeded('家庭媒体配额不足，无法完成本次上传；请清理后重试');
    }
    await this.assertDiskWritable();
  }

  /** 校验磁盘水位：≥90% 拒绝、≥80% 告警。 */
  public async assertDiskWritable(): Promise<void> {
    let health;
    try {
      health = await this.store.health();
    } catch {
      throw storageFull('媒体存储不可用，请检查挂载与磁盘状态');
    }
    if (health.usedRatio >= DISK_REJECT_RATIO) {
      this.logger?.warn({ usedRatio: health.usedRatio }, '媒体磁盘水位超过拒绝阈值');
      throw storageFull('媒体磁盘空间不足，请清理后再上传');
    }
    if (health.usedRatio >= DISK_WARN_RATIO) {
      this.logger?.warn({ usedRatio: health.usedRatio }, '媒体磁盘水位超过告警阈值');
    }
  }
}

/**
 * 创建家庭媒体配额服务。
 *
 * @param options 配额、存储与可选日志。
 * @returns 配额服务实例。
 */
export function createQuotaService(options: QuotaServiceOptions): QuotaService {
  return new QuotaService(options);
}
