/**
 * 管理台服务：统计（KPI/分类/房间/模型覆盖/存储）、审计查询与存储用量只读视图。
 *
 * 职责：
 * - `stats`：与首页同口径的计数 + 分类/房间聚合 + 模型库指标（models 的派生发布状态与
 *   model_revisions 审核状态计数 + 已发布系统模型数）+ 存储指标（跨域只读聚合）；
 * - `audit`：`audit_logs` 游标分页（动作/操作者筛选，联表操作者展示名；P1 边界只读）；
 * - `storage`：媒体配额/磁盘水位/导出产物字节（`StorageStatsResponse`，只读）。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §7.16（管理端点）、§7.15（计数同口径）、
 * §4.4（export_jobs/审计 DDL）；ADR-143（管理台鉴权=owner/admin）、ADR-151（审计为 P1 边界）、
 * ADR-162（跨模块只读聚合例外）。
 *
 * 模型域口径：目录/模型 KPI 全部来自新模型库表 `models`/`model_revisions`——目录是当前态查询
 * （`current_revision_digest` 非空即已发布），没有目录条目、发布台账或快照可读。
 *
 * 边界（BIM-4 例外，ADR-162）：统计/审计/存储为**只读聚合读模型**，不写其他模块业务状态、不参与其写事务；
 * 新增跨模块读取需评审。低库存/临期经 `AdminInventorySummaryPort`（inventory `InventoryRiskReader` 口径）回填，
 * 未注入时显式空占位。
 *
 * 维护归属：管理与运维。
 */
import type {
  AdminAuditResponse,
  AdminStatsResponse,
  StorageStatsResponse,
} from '@guiwei/shared';

import type { SqlExecutor } from '../../db/query.js';
import type { UnitOfWork } from '../../db/uow.js';
import type { ItemScope } from '../items/service.js';
import type { MediaStore } from '../media/media-store.js';
import type { QuotaService } from '../media/quota-service.js';
import {
  listAuditRows,
  selectAdminCounts,
  selectCatalogMetrics,
  selectCategoryCounts,
  selectModelLibraryMetrics,
  selectRoomCounts,
  selectStorageMetrics,
} from './admin-repository.js';
import { decodeAdminCursor, encodeAdminCursor } from './cursor.js';
import { invalidAdminCursor } from './errors.js';
import type { AdminInventorySummaryPort } from './inventory-risk.js';

/** 管理台服务选项。 */
export interface AdminServiceOptions {
  /** 事务边界（只读查询与配额快照）。 */
  readonly uow: UnitOfWork;
  /** 媒体配额服务（家庭媒体用量/配额）。 */
  readonly quota: QuotaService;
  /** 媒体存储端口（磁盘水位）。 */
  readonly store: MediaStore;
  /** 库存风险摘要端口（inventory 只读；省略时 lowStock/expiring 保持 0 占位）。 */
  readonly inventory?: AdminInventorySummaryPort;
  /** 时钟注入（测试确定性）；默认系统时钟。 */
  readonly clock?: () => Date;
}

/** 审计查询入参。 */
export interface AdminAuditQueryInput {
  readonly action?: string;
  readonly actionPrefix?: string;
  readonly actorId?: string;
  readonly entityType?: string;
  readonly entityId?: string;
  readonly result?: 'success' | 'failure';
  readonly createdFrom?: string;
  readonly createdTo?: string;
  readonly cursor?: string;
  readonly limit: number;
}

/** 管理台服务。 */
export class AdminService {
  private readonly uow: UnitOfWork;
  private readonly quota: QuotaService;
  private readonly store: MediaStore;
  private readonly inventory: AdminInventorySummaryPort | undefined;
  private readonly clock: () => Date;

  /**
   * @param options 事务、媒体配额/存储与时钟。
   */
  public constructor(options: AdminServiceOptions) {
    this.uow = options.uow;
    this.quota = options.quota;
    this.store = options.store;
    this.inventory = options.inventory;
    this.clock = options.clock ?? (() => new Date());
  }

  /** 只读连接池执行器。 */
  private executor(): SqlExecutor {
    return { query: this.uow.pool.query.bind(this.uow.pool) };
  }

  /**
   * 管理台统计。
   *
   * @param scope 家庭作用域（库存风险摘要需要成员上下文）。
   * @returns 契约 `AdminStatsResponse`。
   */
  public async stats(scope: ItemScope): Promise<AdminStatsResponse> {
    const executor = this.executor();
    const familyId = scope.familyId;
    const [counts, byCategory, byRoom, catalog, modelLibrary, storage, health, inventoryOverview] =
      await Promise.all([
        selectAdminCounts(executor, familyId),
        selectCategoryCounts(executor, familyId),
        selectRoomCounts(executor, familyId),
        selectCatalogMetrics(executor, familyId),
        selectModelLibraryMetrics(executor, familyId),
        selectStorageMetrics(executor, familyId),
        this.store.health(),
        this.inventory === undefined ? Promise.resolve(null) : this.inventory.overview(scope),
      ]);
    return {
      counts: {
        rooms: counts.rooms,
        cabinets: counts.cabinets,
        items: counts.items,
        inboxItems: counts.inboxItems,
        inboxContainers: counts.inboxContainers,
        lowStock: inventoryOverview === null ? 0 : inventoryOverview.counts.lowStock,
        expiring: inventoryOverview === null ? 0 : inventoryOverview.counts.expiring,
      },
      byCategory,
      byRoom,
      lowStock: inventoryOverview === null ? [] : [...inventoryOverview.lowStock],
      expiring: inventoryOverview === null ? [] : [...inventoryOverview.expiring],
      model: {
        entries: catalog.entries,
        byStatus: { ...catalog.byStatus },
        placeholderRate: catalog.placeholderRate,
        coverage: null,
        modelsByScopeStatus: { ...modelLibrary.modelsByScopeStatus },
        revisionsByStatus: { ...modelLibrary.revisionsByStatus },
        systemModels: modelLibrary.systemModels,
      },
      storage: {
        mediaBytes: storage.mediaBytes,
        fileCount: storage.fileCount,
        diskUsedRatio: health.usedRatio,
      },
      updatedAt: this.clock().toISOString(),
    };
  }

  /**
   * 审计查询（P1 边界只读；游标分页）。
   *
   * @param familyId 家庭 id。
   * @param query 动作/操作者筛选与游标。
   * @returns 契约 `AdminAuditResponse`。
   * @throws {@link import('./errors.js').AdminDomainError} 游标非法（400 INVALID_CURSOR）。
   */
  public async audit(familyId: string, query: AdminAuditQueryInput): Promise<AdminAuditResponse> {
    const cursor = decodeAdminCursor(query.cursor);
    if (cursor === 'invalid') {
      throw invalidAdminCursor();
    }
    const page = await listAuditRows(this.executor(), {
      familyId,
      ...(query.action === undefined ? {} : { action: query.action }),
      ...(query.actionPrefix === undefined ? {} : { actionPrefix: query.actionPrefix }),
      ...(query.actorId === undefined ? {} : { actorId: query.actorId }),
      ...(query.entityType === undefined ? {} : { entityType: query.entityType }),
      ...(query.entityId === undefined ? {} : { entityId: query.entityId }),
      ...(query.result === undefined ? {} : { result: query.result }),
      ...(query.createdFrom === undefined ? {} : { createdFrom: query.createdFrom }),
      ...(query.createdTo === undefined ? {} : { createdTo: query.createdTo }),
      ...(cursor === null ? {} : { cursor }),
      limit: query.limit,
    });
    const last = page.rows[page.rows.length - 1];
    return {
      items: page.rows.map((row) => ({
        id: row.id,
        action: row.action,
        actorName: row.actor_name,
        entityType: row.entity_type,
        entityId: row.entity_id,
        result: row.result,
        failureCode: row.failure_code,
        summary: { ...row.summary },
        requestId: row.request_id,
        createdAt: row.created_at.toISOString(),
      })),
      nextCursor:
        page.hasMore && last !== undefined
          ? encodeAdminCursor({ createdAt: last.cursor_at, id: last.id })
          : null,
      hasMore: page.hasMore,
    };
  }

  /**
   * 存储统计（只读）。
   *
   * @param familyId 家庭 id。
   * @returns 契约 `StorageStatsResponse`。
   */
  public async storage(familyId: string): Promise<StorageStatsResponse> {
    const executor = this.executor();
    const [metrics, quota, health] = await Promise.all([
      selectStorageMetrics(executor, familyId),
      this.quota.snapshot(executor, familyId, this.clock()),
      this.store.health(),
    ]);
    return {
      mediaBytes: metrics.mediaBytes,
      fileCount: metrics.fileCount,
      exportBytes: metrics.exportBytes,
      diskUsedRatio: health.usedRatio,
      mediaQuotaBytes: quota.quotaBytes,
    };
  }
}

/** 创建管理台服务。 */
export function createAdminService(options: AdminServiceOptions): AdminService {
  return new AdminService(options);
}
