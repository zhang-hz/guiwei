import type { ItemSearchProjection } from './projection.js';
import { loadFavoritedItemIds, loadItemSearchProjections } from './projection.js';
import type { ItemsFilter, ItemSummaryRow } from './repository.js';
import { countHistoryRows, countItems, getActiveBorrow, getFamilyInventorySettings, getItem, getItemExpiries, listBorrowRecords, listHistoryRows, listItems, lockItemForInventory, syncItemQuantity } from './repository.js';
import type { BorrowListStatus } from './repository.js';
import type { Queryable } from './repository.js';
import { activeBorrowDto, decodeItemCursor, encodeCursor, itemDto, summaryDto } from './item-dto.js';
import { resolveItemModel } from './item-model-resolution.js';
import { ItemDomainError, ItemServiceCore, itemNotFound, type ItemScope } from './item-core.js';
import type { SqlExecutor } from '../../db/query.js';

export class ItemQueryMethods extends ItemServiceCore {
  async countItems(scope: ItemScope, filter: { inbox?: boolean } = {}): Promise<number> {
    return countItems(this.uow.pool as unknown as Queryable, scope.familyId, filter);
  }

  /**
   * 库存模块端口：锁定物品行（调用方事务内），供库存原子操作读取数量/单位/版本。
   *
   * @param tx 事务句柄。
   * @param familyId 家庭作用域。
   * @param itemId 物品 id。
   * @returns 快照；不存在返回 null（软删由调用方按 deletedAt 判断）。
   */
  async lockInventoryItem(
    tx: SqlExecutor,
    familyId: string,
    itemId: string,
  ): Promise<{
    id: string;
    version: number;
    quantity: number;
    unit: string;
    status: string;
    expiresAt: string | null;
    deletedAt: string | null;
  } | null> {
    const row = await lockItemForInventory(tx, familyId, itemId);
    if (row === null) return null;
    return {
      id: row.id,
      version: row.version,
      quantity: Number(row.quantity),
      unit: row.unit,
      status: row.status,
      expiresAt: row.expires_at,
      deletedAt: row.deleted_at === null ? null : row.deleted_at.toISOString(),
    };
  }

  /**
   * 库存模块端口：同步 items.quantity=remaining 并递增版本（调用方事务内）。
   *
   * @param tx 事务句柄。
   * @param familyId 家庭作用域。
   * @param itemId 物品 id。
   * @param quantity 新数量（=库存 remaining）。
   * @param now 当前时间。
   * @returns 更新后快照。
   */
  async syncInventoryQuantity(
    tx: SqlExecutor,
    familyId: string,
    itemId: string,
    quantity: number,
    now: Date,
  ): Promise<{
    id: string;
    version: number;
    quantity: number;
    unit: string;
    status: string;
    expiresAt: string | null;
    deletedAt: string | null;
  }> {
    const row = await syncItemQuantity(tx, familyId, itemId, quantity, now);
    return {
      id: row.id,
      version: row.version,
      quantity: Number(row.quantity),
      unit: row.unit,
      status: row.status,
      expiresAt: row.expires_at,
      deletedAt: row.deleted_at === null ? null : row.deleted_at.toISOString(),
    };
  }

  /** 读取 ItemDTO（库存响应 item 字段；不存在 404）。 */
  async describeItem(scope: ItemScope, itemId: string): Promise<Record<string, unknown>> {
    const body = (await this.get(scope, itemId)) as { item: Record<string, unknown> };
    return body.item;
  }

  /** 读取家庭库存设置（settings.inventory；供 inventory/home/notify 共用口径）。 */
  async getFamilyInventorySettings(familyId: string): Promise<{ lowRatio: number; expiringWarnDays: number; timezone: string | null }> {
    return getFamilyInventorySettings(this.uow.pool as unknown as Queryable, familyId);
  }

  /** 批量读取物品级到期日（无批次时临期派生用）。 */
  async getItemExpiries(familyId: string, itemIds: readonly string[]): Promise<Map<string, string | null>> {
    return getItemExpiries(this.uow.pool as unknown as Queryable, familyId, itemIds);
  }

  /** 物品详情。 */
  async get(scope: ItemScope, itemId: string): Promise<Record<string, unknown>> {
    const row = await getItem(this.pool() as never, scope.familyId, itemId, scope.memberId);
    if (row === null) throw itemNotFound();
    // 未绑定保持 model=null（旧契约）；已绑定才进入四层回退链解析。
    const modelResolution =
      row.model_id === null
        ? undefined
        : await resolveItemModel(this.pool() as never, {
            familyId: scope.familyId,
            modelId: row.model_id,
            modelRevision: row.model_revision,
            modelRevisionDigest: row.model_revision_digest,
          });
    const decorated = await this.decorateItem(
      scope,
      await itemDto(this.pool() as never, row, this.photoUrls(), modelResolution),
    );
    const activeBorrow = await getActiveBorrow(this.pool() as never, scope.familyId, itemId);
    return {
      item: {
        ...decorated,
        activeBorrow: activeBorrow === null ? null : activeBorrowDto(activeBorrow, this.clock()),
      },
    };
  }

  /**
   * 解析 low/expiring 风险筛选（由 inventory 读模型提供命中 id；两个条件同时出现取交集）。
   *
   * @param scope 家庭作用域。
   * @param filter 列表筛选。
   * @returns 追加 `riskItemIds` 后的筛选；端口缺失时返回 null（显式空页）。
   */
  private async resolveRiskFilter(scope: ItemScope, filter: ItemsFilter): Promise<ItemsFilter | null> {
    const needLow = filter.low === true;
    const needExpiring = filter.expiring === true;
    if (!needLow && !needExpiring) return filter;
    if (this.risk === undefined) return null;
    const [lowIds, expiringIds] = await Promise.all([
      needLow ? this.risk.listItemIds(scope.familyId, 'low') : Promise.resolve(undefined),
      needExpiring ? this.risk.listItemIds(scope.familyId, 'expiring') : Promise.resolve(undefined),
    ]);
    let ids: readonly string[];
    if (lowIds !== undefined && expiringIds !== undefined) {
      const expiringSet = new Set(expiringIds);
      ids = lowIds.filter((id) => expiringSet.has(id));
    } else {
      ids = lowIds ?? expiringIds ?? [];
    }
    return { ...filter, riskItemIds: ids };
  }

  /** 物品列表（keyset 分页；inbox 与 trash 互斥由路由层校验）。 */
  async list(scope: ItemScope, filter: ItemsFilter, cursor: string | undefined, limit: number): Promise<Record<string, unknown>> {
    const resolvedFilter = await this.resolveRiskFilter(scope, filter);
    if (resolvedFilter === null || (resolvedFilter.riskItemIds !== undefined && resolvedFilter.riskItemIds.length === 0)) {
      // 风险读模型未注入或无命中：显式空页，不退回未过滤列表（避免把全部物品误当风险项）。
      return { items: [], nextCursor: null, hasMore: false };
    }
    filter = resolvedFilter;
    const parsedCursor = decodeItemCursor(cursor);
    const rows = await listItems(
      this.pool() as never,
      scope.familyId,
      filter,
      scope.memberId,
      { cursorKeys: parsedCursor?.keys, cursorId: parsedCursor?.id, limit },
    );
    const hasMore = rows.length > limit;
    const items = await Promise.all(
      rows.slice(0, limit).map(async (row) => {
        const modelResolution =
          row.model_id === null
            ? undefined
            : await resolveItemModel(this.pool() as never, {
                familyId: scope.familyId,
                modelId: row.model_id,
                modelRevision: row.model_revision,
                modelRevisionDigest: row.model_revision_digest,
              });
        return this.decorateItem(scope, summaryDto(row, modelResolution));
      }),
    );
    const last = rows[limit - 1];
    const sortKey = (row: ItemSummaryRow): string => {
      switch (filter.sort) {
        case 'createdAt': return row.created_at.toISOString();
        case 'name': return row.name;
        case 'lastUsedAt': return row.last_used_at?.toISOString() ?? '';
        default: return row.updated_at.toISOString();
      }
    };
    return {
      items,
      nextCursor: hasMore && last !== undefined ? encodeCursor(sortKey(last), last.id) : null,
      hasMore,
    };
  }

  /**
   * 借还记录列表（家庭作用域；keyset 游标按 `out_at` + id 倒序）。
   *
   * @param scope 家庭作用域。
   * @param query 状态筛选（active/overdue/returned/all）与游标。
   * @param limit 每页条数。
   * @returns 契约 `BorrowRecordsResponse`；`overdue` 由服务端按当前时间派生。
   */
  async borrowRecords(
    scope: ItemScope,
    query: { status: BorrowListStatus; cursor?: string | undefined },
    limit: number,
  ): Promise<Record<string, unknown>> {
    const parsed = decodeItemCursor(query.cursor);
    const cursor = parsed === null ? null : { outAt: parsed.keys[0] ?? '', id: parsed.id };
    const rows = await listBorrowRecords(this.pool() as never, scope.familyId, query.status, cursor, limit + 1);
    const hasMore = rows.length > limit;
    const page = rows.slice(0, limit);
    const now = this.clock();
    const last = page[page.length - 1];
    return {
      items: page.map((row) => ({
        id: row.id,
        itemId: row.item_id,
        itemName: row.item_name,
        itemThumbUrl: row.primary_file_id === null ? null : this.photoUrls().thumbUrl(row.primary_file_id),
        borrowerMemberId: row.borrower_member_id,
        borrowerName: row.borrower_name,
        quantity: Number(row.quantity),
        outAt: row.out_at.toISOString(),
        dueAt: row.due_at?.toISOString() ?? null,
        returnedAt: row.returned_at?.toISOString() ?? null,
        note: row.note,
        overdue: row.returned_at === null && row.due_at !== null && row.due_at.getTime() < now.getTime(),
        version: row.version,
      })),
      nextCursor: hasMore && last !== undefined ? encodeCursor(last.cursor_at, last.id) : null,
      hasMore,
    };
  }

  async getSearchProjection(scope: ItemScope, itemId: string): Promise<ItemSearchProjection | null> {
    const [projection] = await this.getSearchProjections(scope, [itemId]);
    return projection ?? null;
  }

  /**
   * 批量读取检索投影（顺序与入参一致，缺失/跨家庭项为 null，不抛错）。
   *
   * @param scope 家庭作用域。
   * @param itemIds 物品 id 列表（≤1000）。
   * @returns 与 itemIds 等长的投影数组。
   * @throws ItemDomainError 未注入位置读取端口（INTERNAL）。
   */
  async getSearchProjections(
    scope: ItemScope,
    itemIds: readonly string[],
  ): Promise<Array<ItemSearchProjection | null>> {
    const location = this.location;
    if (location === undefined) {
      throw new ItemDomainError('INTERNAL', '检索投影缺少位置读取端口', 500);
    }
    return loadItemSearchProjections(
      this.uow.pool as unknown as Queryable,
      scope.familyId,
      itemIds,
      location,
      (fileId) => this.photoUrls().thumbUrl(fileId),
      scope.memberId,
    );
  }

  /**
   * 批量查询当前成员已收藏的物品 id（供 search 的 `favorite` 过滤，成员级 ADR-145）。
   *
   * @param scope 家庭作用域（使用 `scope.memberId`）。
   * @param itemIds 候选物品 id 列表。
   * @returns 已收藏物品 id 集合；空入参返回空集。
   */
  async getFavoritedItemIds(scope: ItemScope, itemIds: readonly string[]): Promise<ReadonlySet<string>> {
    return loadFavoritedItemIds(
      this.uow.pool as unknown as Queryable,
      scope.familyId,
      scope.memberId,
      itemIds,
    );
  }

  /** 历史投影（事件 + 移动 + 库存流水 + 借还记录；keyset 用 offset cursor）。 */
  async history(scope: ItemScope, itemId: string, cursor: string | undefined, limit: number): Promise<Record<string, unknown>> {
    const row = await getItem(this.pool() as never, scope.familyId, itemId, scope.memberId);
    if (row === null) throw itemNotFound();
    let offset = 0;
    if (cursor !== undefined) {
      try {
        const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as { o?: unknown };
        if (typeof parsed.o === 'number' && parsed.o >= 0) offset = parsed.o;
      } catch {
        offset = 0;
      }
    }
    const rows = await listHistoryRows(this.pool() as never, scope.familyId, itemId, limit + 1, offset);
    const total = await countHistoryRows(this.pool() as never, scope.familyId, itemId);
    const items = rows.slice(0, limit).map((entry) => ({
      id: entry.id,
      type: entry.event_type,
      at: entry.at.toISOString(),
      actor:
        entry.actor_user_id === null
          ? null
          : { memberId: entry.actor_user_id, displayName: entry.display_name ?? '成员' },
      data: entry.payload,
    }));
    const nextOffset = offset + limit;
    return {
      items,
      nextCursor:
        nextOffset < total ? Buffer.from(JSON.stringify({ o: nextOffset }), 'utf8').toString('base64url') : null,
      hasMore: nextOffset < total,
    };
  }
}
