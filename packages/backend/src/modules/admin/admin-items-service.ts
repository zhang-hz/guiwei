/**
 * 管理台物品服务：物品表格（含 total）、批量操作（逐行结果）与 CSV 导入预览/应用。
 *
 * 职责：
 * - `list`：管理台物品表格（跨状态/筛选；`total` 仅展示，分页仍用游标）；
 * - `bulk`：移动/状态/软删/恢复，逐项独立事务、逐行返回结果（失败不吞行）；
 * - `previewImport` / `applyImport`：CSV dry-run 字段级错误与差异摘要；apply 幂等（请求幂等键 +
 *   `contentHash` 校验）并逐行返回创建结果。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §7.16（管理台物品/批量/导出/导入）、
 * §6.3（幂等）、§7.6（物品读模型）；ADR-151（CSV 导入为 P1 边界，首版管理台不渲染入口）、
 * ADR-162（跨模块只读聚合例外）。
 *
 * 约束：物品写只经 items 模块 service（不写跨模块写 SQL）；表格 `total` 的跨模块只读计数属 ADR-162 例外；
 * 批量操作可部分成功，失败行给稳定错误码；低库存/临期筛选经 `AdminInventorySummaryPort`（inventory 读模型），
 * 未注入时返回空占位。
 *
 * 维护归属：管理与运维。
 */
import { randomUUID } from 'node:crypto';

import type {
  AdminItemsResponse,
  BulkItemsRequest,
  BulkItemsResponse,
  CategoryDTO,
  CreateItemRequest,
  ImportApplyResponse,
  ImportPreviewResponse,
  ImportRollbackResponse,
  ImportTemplateResponse,
  ItemSummaryDTO,
  TagDTO,
} from '@guiwei/shared';

import type { SqlExecutor } from '../../db/query.js';
import type { UnitOfWork } from '../../db/uow.js';
import type { ItemScope, ItemService } from '../items/service.js';
import type { TaxonomyService } from '../items/taxonomy.js';
import type { AdminInventorySummaryPort } from './inventory-risk.js';
import { insertAdminAudit, selectAdminItemTotal } from './admin-repository.js';

/** 物品列表筛选（从 items service 公共签名派生，避免反向依赖 items 仓储内部类型）。 */
type ItemListFilter = Parameters<ItemService['list']>[1];
import { parseCsv, sha256HexOf } from './archive.js';
import { buildImportHeaderMapping, buildImportPreview, buildImportTemplate, IMPORT_MAX_BYTES, parseImportedItemRow, validateImportedItemRow } from './admin-import-mapping.js';
import { adminNotFound, adminStateConflict, adminValidationFailed } from './errors.js';

/** 管理台物品列表查询（服务层入参）。 */
export interface AdminItemsListQuery {
  readonly status?: string;
  readonly roomId?: string;
  readonly cabinetId?: string;
  readonly containerId?: string;
  readonly cellKey?: string;
  readonly category?: string;
  readonly categoryId?: string;
  readonly tag?: string;
  readonly tagId?: string;
  readonly favorite?: boolean;
  readonly borrowed?: boolean;
  readonly inbox?: boolean;
  readonly trash?: boolean;
  readonly q?: string;
  readonly sort?: 'updatedAt' | 'createdAt' | 'name' | 'lastUsedAt';
  /** 只看低库存（等义于 filter=low；库存读模型未注入时为空占位）。 */
  readonly lowOnly?: boolean;
  /** 快捷筛选（low/expiring 经库存风险读模型；inbox 走物品 inbox 筛选）。 */
  readonly filter?: 'low' | 'expiring' | 'inbox';
  readonly cursor?: string;
  readonly limit: number;
}

/** 导入文件读取端口（媒体模块实现；返回原始字节）。 */
export interface AdminImportFilePort {
  /**
   * 读取家庭内已上传文件的原始字节（CSV）。
   *
   * @param scope 家庭作用域。
   * @param fileId 文件 id。
   * @returns 字节内容与 MIME。
   */
  readCsv(scope: ItemScope, fileId: string): Promise<{ readonly bytes: Buffer; readonly mime: string }>;
}

/** 物品管理服务选项。 */
export interface AdminItemsServiceOptions {
  /** 事务边界（批量逐项事务）。 */
  readonly uow: UnitOfWork;
  /** 物品服务（唯一写入口）。 */
  readonly items: ItemService;
  /** 导入文件读取端口。 */
  readonly importFile: AdminImportFilePort;
  /** 分类/标签目录服务（导入时按名称解析并自动创建；省略时导入仅支持无分类/标签行）。 */
  readonly taxonomy?: TaxonomyService;
  /** 库存风险摘要端口（inventory 只读；省略时 low/expiring 筛选保持空占位）。 */
  readonly inventory?: AdminInventorySummaryPort;
  /**
   * 导入文件 owner 释放端口（media `FileAccessService.releaseRef`）。
   *
   * @remarks 导入应用成功后必须释放 `file_refs(owner_type='import_upload')`，否则媒体 GC 会
   * 永久保护该 CSV（G-05：owner 生命周期不闭合）；省略时仅标记 consumed，不释放引用。
   */
  readonly importOwner?: AdminImportOwnerPort;
}

/**
 * 导入文件引用释放端口（只释放 `import_upload` owner，不删除业务行）。
 */
export interface AdminImportOwnerPort {
  /**
   * 解除导入上传的文件引用；若已无任何引用，由媒体层软删文件（宽限后 GC 回收字节）。
   *
   * @param tx 导入批次事务执行器。
   * @param fileId 文件 id。
   * @param ownerType 固定 `import_upload`。
   * @param ownerId 上传会话 id。
   * @returns 是否因无剩余引用而软删文件。
   */
  releaseRef(
    tx: SqlExecutor,
    fileId: string,
    ownerType: 'import_upload',
    ownerId: string,
  ): Promise<boolean>;
}

/** 批量行结果。 */
interface BulkRow {
  index: number;
  itemId: string;
  ok: boolean;
  code: string | null;
  message: string | null;
  version: number | null;
}

/** 管理台物品服务。 */
export class AdminItemsService {
  private readonly uow: UnitOfWork;
  private readonly items: ItemService;
  private readonly importFile: AdminImportFilePort;
  private readonly taxonomy: TaxonomyService | undefined;
  private readonly inventory: AdminInventorySummaryPort | undefined;
  private readonly importOwner: AdminImportOwnerPort | undefined;

  /**
   * @param options 事务、物品服务、导入文件端口、owner 释放端口与可选库存风险端口。
   */
  public constructor(options: AdminItemsServiceOptions) {
    this.uow = options.uow;
    this.items = options.items;
    this.importFile = options.importFile;
    this.taxonomy = options.taxonomy;
    this.inventory = options.inventory;
    this.importOwner = options.importOwner;
  }

  /**
   * 物品表格列表（管理台；含 `total`）。
   *
   * @param scope 家庭作用域。
   * @param query 筛选/排序/游标。
   * @returns 契约 `AdminItemsResponse`。
   */
  public async list(scope: ItemScope, query: AdminItemsListQuery): Promise<AdminItemsResponse> {
    const riskFilter =
      query.filter === 'expiring' ? 'expiring' : query.filter === 'low' || query.lowOnly === true ? 'low' : null;
    if (riskFilter !== null) {
      if (this.inventory === undefined) {
        // 读模型未注入：显式空占位，不伪造数据。
        return { items: [], nextCursor: null, hasMore: false, total: 0 };
      }
      const page = await this.inventory.page(scope, riskFilter, query.limit, query.cursor);
      return {
        items: [...page.items],
        nextCursor: page.nextCursor,
        hasMore: page.hasMore,
        total: page.total,
      };
    }
    const inbox = query.filter === 'inbox' ? true : query.inbox;
    const filter: ItemListFilter = {
      ...(query.status === undefined ? {} : { status: query.status }),
      ...(query.roomId === undefined ? {} : { roomId: query.roomId }),
      ...(query.cabinetId === undefined ? {} : { cabinetId: query.cabinetId }),
      ...(query.containerId === undefined ? {} : { containerId: query.containerId }),
      ...(query.cellKey === undefined ? {} : { cellKey: query.cellKey }),
      ...(query.category === undefined ? {} : { category: query.category }),
      ...(query.categoryId === undefined ? {} : { categoryId: query.categoryId }),
      ...(query.tag === undefined ? {} : { tag: query.tag }),
      ...(query.tagId === undefined ? {} : { tagId: query.tagId }),
      ...(query.favorite === undefined ? {} : { favorite: query.favorite }),
      ...(query.borrowed === undefined ? {} : { borrowed: query.borrowed }),
      ...(inbox === undefined ? {} : { inbox }),
      ...(query.trash === undefined ? {} : { trash: query.trash }),
      ...(query.q === undefined ? {} : { q: query.q }),
      sort: query.sort ?? 'updatedAt',
    };
    // items service 返回 Record（DTO 映射兼容层）；在 admin 边界收敛为分页视图一次断言。
    const page = (await this.items.list(scope, filter, query.cursor, query.limit)) as {
      items?: readonly ItemSummaryDTO[];
      nextCursor?: string | null;
      hasMore?: boolean;
    };
    const total = await selectAdminItemTotal(
      { query: this.uow.pool.query.bind(this.uow.pool) },
      scope.familyId,
      {
        ...(query.status === undefined ? {} : { status: query.status }),
        ...(inbox === undefined ? {} : { inbox }),
        ...(query.trash === undefined ? {} : { trash: query.trash }),
        ...(query.q === undefined ? {} : { q: query.q }),
        ...(query.categoryId === undefined ? {} : { categoryId: query.categoryId }),
        ...(query.category === undefined ? {} : { category: query.category }),
        ...(query.roomId === undefined ? {} : { roomId: query.roomId }),
        ...(query.cabinetId === undefined ? {} : { cabinetId: query.cabinetId }),
        ...(query.tagId === undefined ? {} : { tagId: query.tagId }),
        ...(query.tag === undefined ? {} : { tag: query.tag }),
        ...(query.favorite === undefined ? {} : { favorite: query.favorite }),
        ...(query.borrowed === undefined ? {} : { borrowed: query.borrowed }),
        memberId: scope.memberId,
      },
    );
    return {
      items: [...(page.items ?? [])],
      nextCursor: page.nextCursor ?? null,
      hasMore: page.hasMore === true,
      total,
    };
  }

  /**
   * 批量物品操作（逐项独立事务，逐行结果；失败不吞行）。
   *
   * @param scope 家庭作用域。
   * @param request 批量请求（动作/物品/载荷）。
   * @param requestId 请求标识（审计/行级 meta）。
   * @returns 契约 `BulkItemsResponse`。
   */
  public async bulk(
    scope: ItemScope,
    request: BulkItemsRequest,
    requestId: string,
  ): Promise<BulkItemsResponse> {
    const rows: BulkRow[] = [];
    for (const [index, itemId] of request.itemIds.entries()) {
      const row = await this.bulkOne(scope, request, itemId, index, requestId);
      rows.push(row);
    }
    const succeeded = rows.filter((row) => row.ok).length;
    return {
      requestId,
      total: rows.length,
      succeeded,
      failed: rows.length - succeeded,
      items: rows,
    };
  }

  /** 执行单行批量操作（独立事务 + 结构化失败）。 */
  private async bulkOne(
    scope: ItemScope,
    request: BulkItemsRequest,
    itemId: string,
    index: number,
    requestId: string,
  ): Promise<BulkRow> {
    try {
      const result = await this.uow.run(scope, { requestId: `${requestId}:${index}` }, async () => {
        const detail = (await this.items.get(scope, itemId)) as { item?: { version?: number } };
        const version = detail.item?.version;
        if (typeof version !== 'number') {
          throw new Error('物品详情缺少版本号');
        }
        const meta = { requestId: `${requestId}:${index}` };
        switch (request.action) {
          case 'move': {
            const payload = request.payload as Extract<BulkItemsRequest['payload'], { to: unknown }>;
            return this.items.move(scope, itemId, { to: payload.to }, version, meta);
          }
          case 'status': {
            const payload = request.payload as Extract<BulkItemsRequest['payload'], { status: unknown }>;
            return this.items.patch(scope, itemId, { status: payload.status }, version, meta);
          }
          case 'delete':
            return this.items.remove(scope, itemId, version, meta);
          case 'restore':
            return this.items.restore(scope, itemId, meta);
          default: {
            const exhaustive: never = request.action;
            throw new Error(`不支持的批量动作：${String(exhaustive)}`);
          }
        }
      });
      const updated = result as { item?: { version?: number } };
      return {
        index,
        itemId,
        ok: true,
        code: null,
        message: null,
        version: typeof updated.item?.version === 'number' ? updated.item.version : null,
      };
    } catch (error: unknown) {
      const code =
        typeof error === 'object' && error !== null && typeof (error as { code?: unknown }).code === 'string'
          ? (error as { code: string }).code
          : 'INTERNAL';
      const message =
        typeof error === 'object' && error !== null && typeof (error as { detail?: unknown }).detail === 'string'
          ? (error as { detail: string }).detail
          : error instanceof Error
            ? error.message
            : '批量操作失败';
      return { index, itemId, ok: false, code, message, version: null };
    }
  }

  /**
   * CSV 导入模板（物品侧列契约/样例/限制；上传由导入上传端点负责）。
   *
   * @returns 契约 `ImportTemplateResponse`。
   */
  public getImportTemplate(): ImportTemplateResponse {
    return buildImportTemplate();
  }

  /**
   * CSV 导入预览（dry-run：字段级错误 + 映射 + 差异摘要；不写业务数据）。
   *
   * @param scope 家庭作用域。
   * @param fileId 已上传 CSV 文件 id。
   * @returns 契约 `ImportPreviewResponse`。
   * @throws {@link import('./errors.js').AdminDomainError} 文件不可读/类型/大小/格式非法（422）。
   */
  public async previewImport(scope: ItemScope, fileId: string): Promise<ImportPreviewResponse> {
    const read = await this.readImportCsv(scope, fileId);
    return buildImportPreview(read.header, read.rows, read.contentHash);
  }

  /**
   * CSV 导入应用（幂等：HTTP 幂等键 + 文件内容哈希唯一；按批记录创建物品供回滚）。
   *
   * @param scope 家庭作用域。
   * @param input 文件 id 与内容哈希。
   * @param requestId 请求标识。
   * @returns 契约 `ImportApplyResponse`（逐行结果 + 批次 id）。
   * @throws {@link import('./errors.js').AdminDomainError} 哈希不一致/格式非法（422）、
   *   同内容或同请求已导入（409）。
   */
  public async applyImport(
    scope: ItemScope,
    input: { readonly fileId: string; readonly contentHash: string },
    requestId: string,
  ): Promise<ImportApplyResponse> {
    const read = await this.readImportCsv(scope, input.fileId);
    if (read.contentHash !== input.contentHash) {
      throw adminValidationFailed('文件内容哈希与请求不一致，请重新预览后重试');
    }
    const headerMapping = buildImportHeaderMapping(read.header);
    const batchId = randomUUID();
    const categoryCache = new Map<string, string | null>();
    let categories: readonly CategoryDTO[] = [];
    let tags: readonly TagDTO[] = [];
    const tagCache = new Map<string, string | null>();
    const rows: BulkRow[] = [];
    let createdCount = 0;
    try {
      // 单事务写路径（G-06）：批次行 + 每行物品（含发码/标签/库存/事件/检索入队）+ 计数汇总 +
      // 审计 + 上传消费/owner 释放全部同一事务；任一行抛错整批回滚，不再出现“批次已 applied、
      // 计数为 0、部分物品已创建且不可续跑”的中断中间态。逐行校验失败仍按行返回（不阻断其它行）。
      await this.uow.run(scope, { requestId }, async (tx) => {
        const duplicate = await tx.query<{ id: string }>(
          'SELECT id FROM item_import_batches WHERE family_id = $1 AND content_hash = $2',
          [scope.familyId, input.contentHash],
        );
        if (duplicate.rows[0] !== undefined) {
          throw adminStateConflict(
            `同一文件内容已导入（批次 ${duplicate.rows[0].id}），如需重试请先回滚或修改内容`,
          );
        }
        await tx.query(
          `INSERT INTO item_import_batches
             (id, family_id, request_id, content_hash, file_id, row_count, created_count, failed_count, status, created_by)
           VALUES ($1,$2,$3,$4,$5,$6,0,0,'applied',$7)`,
          [batchId, scope.familyId, requestId, input.contentHash, input.fileId, read.rows.length, scope.userId],
        );
        for (const [index, rawRow] of read.rows.entries()) {
          const record = parseImportedItemRow(rawRow, headerMapping.indexes);
          const rowErrors = validateImportedItemRow(index + 2, record);
          if (rowErrors.length > 0) {
            rows.push({
              index,
              itemId: '',
              ok: false,
              code: 'VALIDATION_FAILED',
              message: rowErrors.map((issue) => `${issue.field}:${issue.message}`).join('；'),
              version: null,
            });
            continue;
          }
          try {
            if ((record.category !== null || record.tags.length > 0) && this.taxonomy === undefined) {
              throw new Error('分类/标签目录服务未装配，无法解析导入行');
            }
            const taxonomy = this.taxonomy;
            let categoryId: string | null = null;
            if (record.category !== null && taxonomy !== undefined) {
              if (categories.length === 0) categories = (await taxonomy.listCategories(scope)).items;
              categoryId = await this.resolveCategoryId(scope, record.category, categoryCache, categories, requestId);
            }
            const tagIds: string[] = [];
            if (record.tags.length > 0 && taxonomy !== undefined) {
              if (tags.length === 0) tags = (await taxonomy.listTags(scope)).items;
              for (const name of record.tags) {
                const tagId = await this.resolveTagId(scope, name, tagCache, tags, requestId);
                if (tagId !== null) tagIds.push(tagId);
              }
            }
            const created = await this.items.createInTransaction(
              tx,
              scope,
              this.toCreateRequest(record, categoryId, tagIds),
              { requestId: `${requestId}:${index}` },
            );
            rows.push(await this.recordImportedItem(tx, batchId, index, created));
            createdCount += 1;
          } catch (error: unknown) {
            rows.push({
              index,
              itemId: '',
              ok: false,
              code:
                typeof error === 'object' && error !== null && typeof (error as { code?: unknown }).code === 'string'
                  ? (error as { code: string }).code
                  : 'INTERNAL',
              message: error instanceof Error ? error.message : '导入失败',
              version: null,
            });
          }
        }
        const failed = rows.length - rows.filter((row) => row.ok).length;
        await tx.query(
          `UPDATE item_import_batches
              SET row_count = $3, created_count = $4, failed_count = $5
            WHERE id = $1 AND family_id = $2`,
          [batchId, scope.familyId, read.rows.length, createdCount, failed],
        );
        await insertAdminAudit(tx, {
          familyId: scope.familyId,
          actorUserId: scope.userId,
          action: 'admin.items.import.apply',
          entityType: 'import_batch',
          entityId: batchId,
          requestId,
          summary: { contentHash: input.contentHash, total: read.rows.length, created: createdCount, failed },
        });
        // G-05：消费上传会话并释放 owner 引用（文件无引用后由媒体 GC 宽限回收；批次行保留 file_id 审计）。
        await this.consumeImportUpload(tx, scope, input.fileId, requestId);
      });
    } catch (error: unknown) {
      if (typeof error === 'object' && error !== null && (error as { code?: unknown }).code === '23505') {
        throw adminStateConflict('该导入请求已处理，请勿重复提交');
      }
      throw error;
    }
    const failed = rows.length - rows.filter((row) => row.ok).length;
    return {
      requestId,
      batchId,
      contentHash: input.contentHash,
      total: rows.length,
      succeeded: rows.filter((row) => row.ok).length,
      failed,
      items: rows,
    };
  }

  /**
   * 消费导入上传：标记会话 consumed 并释放 `import_upload` owner 引用（幂等）。
   *
   * @param tx 导入批次事务执行器。
   * @param scope 家庭作用域。
   * @param fileId 导入文件 id。
   * @param requestId 请求标识。
   */
  private async consumeImportUpload(
    tx: SqlExecutor,
    scope: ItemScope,
    fileId: string,
    requestId: string,
  ): Promise<void> {
    const upload = await tx.query<{ id: string }>(
      `SELECT id FROM admin_import_uploads
        WHERE family_id = $1 AND file_id = $2
        ORDER BY created_at DESC
        LIMIT 1
        FOR UPDATE`,
      [scope.familyId, fileId],
    );
    const uploadId = upload.rows[0]?.id;
    if (uploadId === undefined) {
      return;
    }
    await tx.query(
      `UPDATE admin_import_uploads
          SET status = 'consumed', consumed_at = COALESCE(consumed_at, now())
        WHERE id = $1 AND family_id = $2 AND status IN ('completed', 'consumed')`,
      [uploadId, scope.familyId],
    );
    await this.importOwner?.releaseRef(tx, fileId, 'import_upload', uploadId);
    await insertAdminAudit(tx, {
      familyId: scope.familyId,
      actorUserId: scope.userId,
      action: 'admin.import.upload.consume',
      entityType: 'import_upload',
      entityId: uploadId,
      requestId,
      summary: { fileId, refReleased: this.importOwner !== undefined },
    });
  }

  /**
   * 按批次回滚导入：软删该批次创建且导入后未被修改的物品；幂等（已回滚批次重复调用返回当前状态）。
   *
   * @param scope 家庭作用域。
   * @param batchId 导入批次 id。
   * @param requestId 请求标识。
   * @returns 契约 `ImportRollbackResponse`（逐行结果）。
   * @throws {@link import('./errors.js').AdminDomainError} 404 批次不存在/跨家庭。
   */
  public async rollbackImport(
    scope: ItemScope,
    batchId: string,
    requestId: string,
  ): Promise<ImportRollbackResponse> {
    const batchResult = await this.uow.pool.query<{
      request_id: string;
      status: 'applied' | 'rolled_back' | 'partially_rolled_back';
      created_count: number;
    }>(
      `SELECT request_id, status, created_count FROM item_import_batches
        WHERE id = $1 AND family_id = $2`,
      [batchId, scope.familyId],
    );
    const batch = batchResult.rows[0];
    if (batch === undefined) throw adminNotFound('导入批次');
    if (batch.status === 'rolled_back') {
      return {
        batchId,
        requestId: batch.request_id,
        status: 'rolled_back',
        total: batch.created_count,
        rolledBack: 0,
        skipped: batch.created_count,
        items: [],
      };
    }
    const itemRows = await this.uow.pool.query<{
      item_id: string;
      item_version: number;
      current_version: number | null;
      deleted_at: Date | null;
    }>(
      `SELECT bi.item_id, bi.item_version, i.version AS current_version, i.deleted_at
         FROM item_import_batch_items bi
         LEFT JOIN items i ON i.id = bi.item_id
        WHERE bi.batch_id = $1
        ORDER BY bi.item_id`,
      [batchId],
    );
    const results: Array<{ itemId: string; ok: boolean; code: string | null; message: string | null }> = [];
    let rolledBack = 0;
    for (const row of itemRows.rows) {
      if (row.current_version === null || row.deleted_at !== null) {
        results.push({ itemId: row.item_id, ok: false, code: 'ALREADY_DELETED', message: '物品已被删除，无需回滚' });
        continue;
      }
      if (row.current_version !== row.item_version) {
        results.push({ itemId: row.item_id, ok: false, code: 'ITEM_MODIFIED', message: '物品导入后被修改，已跳过' });
        continue;
      }
      try {
        await this.items.remove(scope, row.item_id, row.current_version, { requestId: `${requestId}:${row.item_id}` });
        rolledBack += 1;
        results.push({ itemId: row.item_id, ok: true, code: null, message: null });
      } catch (error: unknown) {
        results.push({
          itemId: row.item_id,
          ok: false,
          code:
            typeof error === 'object' && error !== null && typeof (error as { code?: unknown }).code === 'string'
              ? (error as { code: string }).code
              : 'INTERNAL',
          message: error instanceof Error ? error.message : '回滚失败',
        });
      }
    }
    const status = rolledBack === itemRows.rows.length ? 'rolled_back' : 'partially_rolled_back';
    await this.uow.run(scope, { requestId }, async (tx) => {
      await tx.query(
        `UPDATE item_import_batches
            SET status = $3, rolled_back_at = now(), rolled_back_by = $4
          WHERE id = $1 AND family_id = $2`,
        [batchId, scope.familyId, status, scope.userId],
      );
      await insertAdminAudit(tx, {
        familyId: scope.familyId,
        actorUserId: scope.userId,
        action: 'admin.items.import.rollback',
        entityType: 'import_batch',
        entityId: batchId,
        requestId,
        summary: { total: itemRows.rows.length, rolledBack, skipped: itemRows.rows.length - rolledBack },
      });
    });
    return {
      batchId,
      requestId: batch.request_id,
      status,
      total: itemRows.rows.length,
      rolledBack,
      skipped: itemRows.rows.length - rolledBack,
      items: results,
    };
  }

  /** 读取并解析已上传 CSV（大小/MIME/表头保护）。 */
  private async readImportCsv(
    scope: ItemScope,
    fileId: string,
  ): Promise<{ header: readonly string[]; rows: readonly (readonly string[])[]; contentHash: string }> {
    const read = await this.importFile.readCsv(scope, fileId);
    if (read.bytes.length > IMPORT_MAX_BYTES) {
      throw adminValidationFailed(`CSV 文件超过 ${Math.round(IMPORT_MAX_BYTES / 1024 / 1024)} MiB 上限`);
    }
    if (!['text/csv', 'text/plain', 'application/csv'].includes(read.mime)) {
      throw adminValidationFailed(`不支持的导入文件类型：${read.mime}`);
    }
    let parsed: { header: readonly string[]; rows: readonly (readonly string[])[] };
    try {
      parsed = parseCsv(read.bytes.toString('utf8'));
    } catch (error: unknown) {
      throw adminValidationFailed(error instanceof Error ? error.message : 'CSV 解析失败');
    }
    if (parsed.header.length === 0) throw adminValidationFailed('CSV 缺少表头');
    return { header: parsed.header, rows: parsed.rows, contentHash: sha256HexOf(read.bytes) };
  }

  /** 把导入行转换为创建请求（分类/标签已解析为家庭目录 id）。 */
  private toCreateRequest(
    record: ReturnType<typeof parseImportedItemRow>,
    categoryId: string | null | undefined,
    tagIds: readonly string[],
  ): CreateItemRequest {
    return {
      name: record.name,
      quantity: record.quantity,
      unit: record.unit,
      tagIds: [...tagIds],
      attributes: {},
      specs: [],
      photoFileIds: [],
      lots: [],
      placement: { inbox: true },
      ...(record.description === null ? {} : { description: record.description }),
      ...(categoryId === null || categoryId === undefined ? {} : { categoryId }),
      ...(record.brand === null ? {} : { brand: record.brand }),
      ...(record.color === null ? {} : { color: record.color }),
      ...(record.material === null ? {} : { material: record.material }),
      ...(record.barcode === null ? {} : { barcode: record.barcode }),
      ...(record.purchaseDate === null ? {} : { purchaseDate: record.purchaseDate }),
      ...(record.purchasePriceCents === null ? {} : { purchasePriceCents: record.purchasePriceCents }),
      currency: record.currency,
      ...(record.warrantyUntil === null ? {} : { warrantyUntil: record.warrantyUntil }),
      ...(record.expiresAt === null ? {} : { expiresAt: record.expiresAt }),
    };
  }

  /**
   * 记录导入创建结果（与物品/批次同一事务写入，G-06）。
   *
   * @param tx 导入批次事务执行器。
   * @param batchId 批次 id。
   * @param index 行下标。
   * @param created 物品创建响应。
   * @returns 行结果。
   */
  private async recordImportedItem(
    tx: SqlExecutor,
    batchId: string,
    index: number,
    created: unknown,
  ): Promise<BulkRow> {
    const item = (created as { item?: { id?: string; version?: number } }).item;
    const itemId = typeof item?.id === 'string' ? item.id : '';
    const version = typeof item?.version === 'number' ? item.version : null;
    if (itemId === '' || version === null) {
      return { index, itemId: '', ok: false, code: 'INTERNAL', message: '物品创建响应缺少 id/version', version: null };
    }
    await tx.query(
      `INSERT INTO item_import_batch_items (batch_id, item_id, item_version)
       VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
      [batchId, itemId, version],
    );
    return { index, itemId, ok: true, code: null, message: null, version };
  }

  /** 按名称解析/创建家庭分类（支持「父 / 子」路径，最多 3 级）。 */
  private async resolveCategoryId(
    scope: ItemScope,
    name: string,
    cache: Map<string, string | null>,
    categories: readonly CategoryDTO[],
    requestId: string,
  ): Promise<string | null> {
    const taxonomy = this.taxonomy;
    if (taxonomy === undefined) throw new Error('分类目录服务未装配');
    const key = name.trim();
    if (key === '') return null;
    if (cache.has(key)) return cache.get(key) ?? null;
    const existing = categories.find((item) => item.path === key) ?? categories.find((item) => item.name === key);
    if (existing !== undefined) {
      cache.set(key, existing.id);
      return existing.id;
    }
    const parts = key
      .split('/')
      .map((part) => part.trim())
      .filter((part) => part.length > 0)
      .slice(0, 3);
    let parentId: string | null = null;
    for (const part of parts) {
      const list = await taxonomy.listCategories(scope);
      const match = list.items.find((item) => item.name === part && item.parentId === parentId);
      if (match !== undefined) {
        parentId = match.id;
      } else {
        const created = await taxonomy.createCategory(scope, { name: part, parentId }, { requestId });
        parentId = created.category.id;
      }
    }
    cache.set(key, parentId);
    return parentId;
  }

  /** 按名称解析/创建家庭标签。 */
  private async resolveTagId(
    scope: ItemScope,
    name: string,
    cache: Map<string, string | null>,
    tags: readonly TagDTO[],
    requestId: string,
  ): Promise<string | null> {
    const taxonomy = this.taxonomy;
    if (taxonomy === undefined) throw new Error('标签目录服务未装配');
    const key = name.trim();
    if (key === '') return null;
    if (cache.has(key)) return cache.get(key) ?? null;
    const existing = tags.find((tag) => tag.name === key);
    if (existing !== undefined) {
      cache.set(key, existing.id);
      return existing.id;
    }
    const created = await taxonomy.createTag(scope, { name: key }, { requestId });
    cache.set(key, created.tag.id);
    return created.tag.id;
  }
}

/** 创建物品管理服务。 */
export function createAdminItemsService(options: AdminItemsServiceOptions): AdminItemsService {
  return new AdminItemsService(options);
}
