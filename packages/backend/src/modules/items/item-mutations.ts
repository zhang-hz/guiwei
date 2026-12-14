import { randomUUID } from 'node:crypto';

import type { Tx } from '../../db/uow.js';

import type { CreateItemRequest, MoveItemRequest, PatchItemRequest, SplitItemRequest } from '@guiwei/shared';
import { normalizeItemColor } from '@guiwei/shared';

import { getActiveBorrow, getFamilyMemberDisplayName, getItem, insertItem, insertItemEvent, insertItemPhotos, listItemPhotos, moveItem, purgeItem, replaceItemTags, restoreItem, softDeleteItem, updateItem } from './repository.js';
import type { PlacementState } from './repository.js';
import { itemDto } from './item-dto.js';
import { resolveItemModelForRow } from './item-model-resolution.js';
import { bindItemModel } from './item-model-binding.js';
import { ItemServiceCore, ItemDomainError, itemNotFound, itemVersionConflict, assertPlacementExclusive, photoLimitExceeded, splitNotAllowed, type ItemMeta, type ItemScope } from './item-core.js';
import { assertCategoryAssignable, assertTagsAssignable } from './taxonomy.js';
import { insertItemAudit } from './item-audit.js';
import { activeBorrowDto } from './item-dto.js';
import { applyInitialStock } from '../inventory/initial-stock.js';

/**
 * 物品颜色的持久化归一。
 *
 * 已知颜色名/合法 hex（大小写不敏感）→ 规范大写 `#RRGGBB`；未知非空文本原样保留，
 * 不拒绝用户自由输入或历史数据；null/undefined/空白 → null（清空）。
 *
 * @param value 创建/更新请求或拆分来源中的颜色值。
 * @returns 可写入 `items.color` 的文本；空值返回 null。本函数不抛错。
 */
export function normalizeItemColorForStorage(value: string | null | undefined): string | null {
  const text = value?.trim() ?? '';
  if (text.length === 0) return null;
  return normalizeItemColor(text) ?? text;
}

export class ItemMutationMethods extends ItemServiceCore {
  /** 创建物品（位置唯一：格位或容器；inbox 即待归位；同一事务内落初始库存与批次）。 */
  async create(scope: ItemScope, input: CreateItemRequest, meta: ItemMeta): Promise<Record<string, unknown>> {
    const now = this.clock();
    return this.uow.run(this.familyScope(scope), { requestId: meta.requestId }, (tx) =>
      this.createInTransaction(tx, scope, input, meta, now),
    );
  }

  /**
   * 在调用方事务内创建物品（不自行开事务）。
   *
   * @remarks 供导入批次等“多行单事务”写路径复用：物品行、发码、标签、照片、初始库存、事件与检索
   * 入队全部落在调用方事务内，任一行失败整批回滚，避免“批次已提交、逐行各自提交”的中断半成品。
   *
   * @param tx 调用方事务执行器（家庭作用域）。
   * @param scope 家庭/成员作用域。
   * @param input 创建请求。
   * @param meta 请求元信息（请求 id/来源/审计字段）。
   * @param now 统一时间戳（同一事务内多行一致）。
   * @returns 物品 DTO。
   */
  async createInTransaction(
    tx: Tx,
    scope: ItemScope,
    input: CreateItemRequest,
    meta: ItemMeta,
    now: Date = this.clock(),
  ): Promise<Record<string, unknown>> {
    assertPlacementExclusive(input.placement);
    // 分类/标签归属在写入前校验：跨家庭/不存在返回 422，不静默丢弃（旧实现 tagIds 会被静默过滤）。
    if (input.categoryId !== undefined && input.categoryId !== null) {
      await assertCategoryAssignable(tx, scope.familyId, input.categoryId);
    }
    if ((input.tagIds ?? []).length > 0) {
      await assertTagsAssignable(tx, scope.familyId, input.tagIds ?? []);
    }
    const placement = await this.placement.resolve(scope.familyId, input.placement as never);
    const photoFileIds = input.photoFileIds ?? [];
    if (photoFileIds.length > 10) throw photoLimitExceeded();
    const lots = input.lots ?? [];
    const item = await insertItem(tx, {
      id: randomUUID(),
      familyId: scope.familyId,
      name: input.name,
      description: input.description,
      categoryId: input.categoryId,
      quantity: input.quantity ?? 1,
      unit: input.unit ?? '件',
      brand: input.brand,
      barcode: input.barcode,
      manufacturer: input.manufacturer,
      modelName: input.modelName,
      color: normalizeItemColorForStorage(input.color),
      material: input.material,
      dimensionsCm: input.dimensionsCm,
      attributes: input.attributes ?? {},
      packaging: input.packaging,
      specs: input.specs ?? [],
      purchaseDate: input.purchaseDate,
      purchasePriceCents: input.purchasePriceCents,
      currency: input.currency,
      warrantyUntil: input.warrantyUntil,
      expiresAt: input.expiresAt,
      splitFromItemId: input.splitFromItemId,
      placement,
      actorUserId: scope.userId,
      now,
    });
    if (input.model !== undefined && input.model !== null) {
      // 创建时绑定与物品写入同事务：可见性/current/内容门禁不满足时整条创建回滚。
      await bindItemModel(tx, {
        familyId: scope.familyId,
        itemId: item.id,
        actorUserId: scope.userId,
        modelId: input.model.modelId,
        revisionDigest: input.model.revisionDigest,
        overrides: input.model.overrides ?? null,
        currentBinding: { modelRevision: null, revisionDigest: null },
      });
    }
    // 创建即发码：与物品写入同一事务，发码失败整体回滚（禁止「成功但无码」）。
    await this.issueLabel(tx, scope, 'item', item.id, item.name, meta);
    await replaceItemTags(tx, scope.familyId, item.id, input.tagIds ?? []);
    if (photoFileIds.length > 0) {
      await insertItemPhotos(tx, scope.familyId, item.id, photoFileIds, 0, now);
      await this.attachPhotos(tx, item.id, photoFileIds);
    }
    // 初始库存/批次与物品同事务：库存型（inventory 非空）建聚合 + 流水 + 审计；
    // 非库存型只写批次信息（ADR-140）。校验失败整体回滚，不产生半成品物品。
    if ((input.inventory !== undefined && input.inventory !== null) || lots.length > 0) {
      await applyInitialStock(tx, {
        familyId: scope.familyId,
        itemId: item.id,
        itemQuantity: input.quantity ?? 1,
        inventory: input.inventory ?? null,
        lots: lots.map((lot) => ({
          batchNo: lot.batchNo,
          expiresAt: lot.expiresAt,
          quantity: lot.quantity,
          note: lot.note,
        })),
        packaging: input.packaging ?? null,
        requestId: meta.requestId,
        actorUserId: scope.userId,
        actorMemberId: scope.memberId,
        ip: meta.ip,
        userAgent: meta.userAgent,
        now,
      });
    }
    await insertItemEvent(tx, {
      familyId: scope.familyId,
      itemId: item.id,
      eventType: 'created',
      payload: { placement, quantity: input.quantity, unit: input.unit },
      actorUserId: scope.userId,
      requestId: meta.requestId,
      now,
    });
    const detail = await getItem(tx, scope.familyId, item.id, scope.memberId);
    // 绑定会推进物品版本：以事务内最新版本入队检索，避免索引版本早于实际行版本。
    await this.enqueueIndex(tx, item.id, scope.familyId, detail!.version);
    return { item: await this.decorateItem(scope, await itemDto(tx as never, detail!, this.photoUrls(), await resolveItemModelForRow(tx as never, scope.familyId, detail!)), tx) };

  }

  /**
   * 统计家庭物品数（首页/管理台聚合用；默认不含软删）。
   *
   * @param scope 家庭作用域。
   * @param filter `inbox=true` 时仅统计无位置（待归位）物品。
   * @returns 物品数量。
   */
  /** 更新物品属性（If-Match；位置/照片/库存/批次走各自端点）。 */
  async patch(scope: ItemScope, itemId: string, input: PatchItemRequest, expectedVersion: number, meta: ItemMeta): Promise<Record<string, unknown>> {
    const now = this.clock();
    return this.uow.run(this.familyScope(scope), { requestId: meta.requestId }, async (tx) => {
      if (input.categoryId !== undefined && input.categoryId !== null) {
        await assertCategoryAssignable(tx, scope.familyId, input.categoryId);
      }
      if (input.tagIds !== undefined) {
        await assertTagsAssignable(tx, scope.familyId, input.tagIds);
      }
      if (input.unit !== undefined) {
        // 有库存记录的物品单位由库存行维护（批次/流水单位一致性），不允许从物品侧改。
        const inventory = await tx.query(
          'SELECT 1 FROM item_inventory WHERE family_id = $1 AND item_id = $2',
          [scope.familyId, itemId],
        );
        if (inventory.rowCount !== 0) {
          throw new ItemDomainError('VALIDATION_FAILED', '库存型物品的计量单位由库存维护，不能直接修改', 422, {
            field: 'unit',
          });
        }
      }
      const patch: Record<string, unknown> = {};
      const map: Array<[keyof PatchItemRequest, string]> = [
        ['name', 'name'], ['description', 'description'], ['categoryId', 'category_id'],
        ['brand', 'brand'], ['barcode', 'barcode'], ['manufacturer', 'manufacturer'], ['modelName', 'model_name'],
        ['color', 'color'], ['material', 'material'],
        ['dimensionsCm', 'dimensions_cm'], ['attributes', 'attributes'], ['packaging', 'packaging'],
        ['specs', 'specs'], ['purchaseDate', 'purchase_date'], ['purchasePriceCents', 'purchase_price_cents'],
        ['currency', 'currency'], ['warrantyUntil', 'warranty_until'], ['expiresAt', 'expires_at'],
        ['status', 'status'], ['quantity', 'quantity'], ['unit', 'unit'],
      ];
      for (const [key, column] of map) {
        if (input[key] !== undefined) patch[column] = input[key];
      }
      // 颜色写路径统一归一到规范 hex；未知值保留原样，避免丢失用户自由输入。
      if (input.color !== undefined) patch.color = normalizeItemColorForStorage(input.color);
      const updated = await updateItem(tx, {
        familyId: scope.familyId,
        itemId,
        expectedVersion,
        actorUserId: scope.userId,
        now,
        patch,
      });
      if (updated === null) return this.raiseConflict(tx, scope, itemId);
      if (input.tagIds !== undefined) {
        await replaceItemTags(tx, scope.familyId, itemId, input.tagIds);
      }
      if (input.status !== undefined) {
        await insertItemEvent(tx, {
          familyId: scope.familyId,
          itemId,
          eventType: 'status_changed',
          payload: { status: input.status },
          actorUserId: scope.userId,
          requestId: meta.requestId,
          now,
        });
      }
      await this.enqueueIndex(tx, itemId, scope.familyId, updated.version);
      const detail = await getItem(tx, scope.familyId, itemId, scope.memberId);
      return { item: await this.decorateItem(scope, await itemDto(tx as never, detail!, this.photoUrls(), await resolveItemModelForRow(tx as never, scope.familyId, detail!))) };
    });
  }

  /** 软删物品（回收站；返回递增版本与删除时间）。 */
  async remove(scope: ItemScope, itemId: string, expectedVersion: number, meta: ItemMeta): Promise<Record<string, unknown>> {
    const now = this.clock();
    return this.uow.run(this.familyScope(scope), { requestId: meta.requestId }, async (tx) => {
      const result = await softDeleteItem(tx, {
        familyId: scope.familyId,
        itemId,
        expectedVersion,
        actorUserId: scope.userId,
        now,
      });
      if (result === null) return this.raiseConflict(tx, scope, itemId);
      await this.enqueueIndex(tx, itemId, scope.familyId, result.version);
      return { ok: true, version: result.version, deletedAt: result.deleted_at.toISOString() };
    });
  }

  /** 恢复软删物品（管理）。 */
  async restore(scope: ItemScope, itemId: string, meta: ItemMeta): Promise<Record<string, unknown>> {
    const now = this.clock();
    return this.uow.run(this.familyScope(scope), { requestId: meta.requestId }, async (tx) => {
      const row = await restoreItem(tx, scope.familyId, itemId, scope.userId, now, meta.requestId);
      if (row === null) throw itemNotFound();
      await this.enqueueIndex(tx, itemId, scope.familyId, row.version);
      const detail = await getItem(tx, scope.familyId, itemId, scope.memberId);
      return { item: await this.decorateItem(scope, await itemDto(tx as never, detail!, this.photoUrls(), await resolveItemModelForRow(tx as never, scope.familyId, detail!))) };
    });
  }

  /** 彻底删除物品（管理；P1 边界）。 */
  async purge(scope: ItemScope, itemId: string, meta: ItemMeta): Promise<void> {
    await this.uow.run(this.familyScope(scope), { requestId: meta.requestId }, async (tx) => {
      const row = await getItem(tx, scope.familyId, itemId, scope.memberId);
      if (row === null) throw itemNotFound();
      const photos = await listItemPhotos(tx, itemId);
      await this.detachPhotos(tx, itemId, photos.map((photo) => photo.file_id));
      await this.enqueueIndex(tx, itemId, scope.familyId, row.version);
      await purgeItem(tx, scope.familyId, itemId);
    });
  }

  /**
   * 读取单条检索投影（ADR-161 方案 B，供 search 模块补水）。
   *
   * @param scope 家庭作用域。
   * @param itemId 物品 id。
   * @returns 投影；不存在/跨家庭/彻底删除时 null。
   * @throws ItemDomainError 未注入位置读取端口（INTERNAL）。
   */
  /** 移动物品（If-Match；inbox 清空位置=待归位；写 item_moves）。 */
  async move(scope: ItemScope, itemId: string, input: MoveItemRequest, expectedVersion: number, meta: ItemMeta): Promise<Record<string, unknown>> {
    const now = this.clock();
    return this.uow.run(this.familyScope(scope), { requestId: meta.requestId }, async (tx) => {
      const existing = await getItem(tx, scope.familyId, itemId, scope.memberId);
      if (existing === null) throw itemNotFound();
      if (existing.version !== expectedVersion) throw itemVersionConflict(existing.version);
      assertPlacementExclusive(input.to);
      const isInbox = 'inbox' in input.to;
      const target = await this.placement.resolve(scope.familyId, input.to);
      const from: PlacementState = {
        cabinetId: existing.cabinet_id,
        cellId: existing.cell_id,
        containerId: existing.container_id,
        cellKey: existing.cell_key,
      };
      const row = await moveItem(tx, {
        familyId: scope.familyId,
        itemId,
        expectedVersion,
        actorUserId: scope.userId,
        requestId: meta.requestId,
        from,
        to: target,
        reason: isInbox ? 'inbox_restore' : 'move',
        now,
      });
      if (row === null) return this.raiseConflict(tx, scope, itemId);
      await this.enqueueIndex(tx, itemId, scope.familyId, row.version);
      const detail = await getItem(tx, scope.familyId, itemId, scope.memberId);
      return {
        item: await this.decorateItem(scope, await itemDto(tx as never, detail!, this.photoUrls(), await resolveItemModelForRow(tx as never, scope.familyId, detail!))),
        from: { cabinetId: from.cabinetId, cellKey: from.cellKey, containerId: from.containerId },
        capacity: null,
        version: row.version,
      };
    });
  }

  /** 集合拆分（数量守恒：源数量减少 splitCount，生成 splitCount 个数量 1 的新物品）。 */
  async split(
    scope: ItemScope,
    itemId: string,
    input: SplitItemRequest,
    expectedVersion: number,
    meta: ItemMeta,
  ): Promise<Record<string, unknown>> {
    const now = this.clock();
    return this.uow.run(this.familyScope(scope), { requestId: meta.requestId }, async (tx) => {
      const source = await getItem(tx, scope.familyId, itemId, scope.memberId);
      if (source === null) throw itemNotFound();
      if (source.version !== expectedVersion) throw itemVersionConflict(source.version);
      const quantity = Number(source.quantity);
      if (source.unit !== '件' && source.unit !== '个') {
        throw splitNotAllowed('库存型/计量物品不可按集合拆分');
      }
      if (quantity - input.splitCount < 1) {
        throw splitNotAllowed('拆分后原物品数量必须至少为 1');
      }
      const updatedSource = await updateItem(tx, {
        familyId: scope.familyId,
        itemId,
        expectedVersion: source.version,
        actorUserId: scope.userId,
        now,
        patch: { quantity: quantity - input.splitCount },
      });
      if (updatedSource === null) return this.raiseConflict(tx, scope, itemId);
      await this.enqueueIndex(tx, itemId, scope.familyId, updatedSource.version);
      const newItems: Record<string, unknown>[] = [];
      for (let index = 0; index < input.splitCount; index += 1) {
        const created = await insertItem(tx, {
          id: randomUUID(),
          familyId: scope.familyId,
          name: source.name,
          description: source.description,
          categoryId: source.category_id,
          quantity: 1,
          unit: source.unit,
          brand: source.brand,
          barcode: null,
          manufacturer: source.manufacturer,
          modelName: source.model_name,
          color: normalizeItemColorForStorage(source.color),
          material: source.material,
          dimensionsCm: source.dimensions_cm,
          attributes: source.attributes,
          specs: source.specs,
          modelId: source.model_id,
          modelRevision: source.model_revision,
          modelRevisionDigest: source.model_revision_digest,
          modelOverride: source.model_override,
          splitFromItemId: itemId,
          placement: {
            cabinetId: source.cabinet_id,
            cellId: source.cell_id,
            containerId: source.container_id,
            cellKey: source.cell_key,
          },
          actorUserId: scope.userId,
          now,
        });
        const detail = await getItem(tx, scope.familyId, created.id, scope.memberId);
        // 拆分出的每个新物品逐个同事务发码。
        await this.issueLabel(tx, scope, 'item', created.id, created.name, meta);
        newItems.push(await this.decorateItem(scope, await itemDto(tx as never, detail!, this.photoUrls(), await resolveItemModelForRow(tx as never, scope.familyId, detail!))));
        await this.enqueueIndex(tx, created.id, scope.familyId, created.version);
      }
      const sourceDetail = await getItem(tx, scope.familyId, itemId, scope.memberId);
      return {
        sourceItem: await this.decorateItem(
          scope,
          await itemDto(
            tx as never,
            sourceDetail!,
            this.photoUrls(),
            await resolveItemModelForRow(tx as never, scope.familyId, sourceDetail!),
          ),
        ),
        newItems,
      };
    });
  }

  /**
   * 借出物品（MVP）：状态置 `lent`，写借出记录/状态事件/审计；同一物品最多一条未归还记录。
   *
   * @param scope 家庭作用域（editor 及以上）。
   * @param itemId 物品 id。
   * @param input 借出人（家庭成员或外部姓名，二选一）、数量、约定归还时间、备注。
   * @param meta 请求元信息。
   * @returns `BorrowResponse`（物品详情 + 借出记录摘要）。
   * @throws {@link ItemDomainError} 404 物品不存在；409 已借出/版本冲突；422 校验失败。
   * @remarks 并发：借出记录部分唯一索引 + 物品版本 CAS 双保险；任一步失败整体回滚，不留半写记录。
   */
  async borrow(
    scope: ItemScope,
    itemId: string,
    input: { borrowerMemberId?: string | null; borrowerName?: string | null; quantity?: number; dueAt?: string | null; note?: string | null },
    meta: ItemMeta,
  ): Promise<Record<string, unknown>> {
    const now = this.clock();
    return this.uow.run(this.familyScope(scope), { requestId: meta.requestId }, async (tx) => {
      const existing = await getItem(tx, scope.familyId, itemId, scope.memberId);
      if (existing === null || existing.deleted_at !== null) throw itemNotFound();
      if (existing.status === 'lent') {
        throw new ItemDomainError('CONFLICT', '物品已借出，请先归还', 409, { currentVersion: existing.version });
      }
      const quantity = input.quantity ?? 1;
      if (Number(existing.quantity) < quantity) {
        throw new ItemDomainError('VALIDATION_FAILED', '借出数量不能超过物品当前数量', 422, { field: 'quantity' });
      }
      let borrowerName = input.borrowerName?.trim() ?? null;
      if (input.borrowerMemberId !== undefined && input.borrowerMemberId !== null) {
        const displayName = await getFamilyMemberDisplayName(tx as never, scope.familyId, input.borrowerMemberId);
        if (displayName === null) {
          throw new ItemDomainError('VALIDATION_FAILED', '借出人不是当前家庭成员', 422, { field: 'borrowerMemberId' });
        }
        borrowerName = displayName;
      }
      const dueAt = input.dueAt ?? null;
      if (dueAt !== null) {
        const dueTime = new Date(dueAt).getTime();
        if (!Number.isFinite(dueTime)) {
          throw new ItemDomainError('VALIDATION_FAILED', '约定归还时间格式非法', 422, { field: 'dueAt' });
        }
        if (dueTime < now.getTime()) {
          throw new ItemDomainError('VALIDATION_FAILED', '约定归还时间不能早于当前时间', 422, { field: 'dueAt' });
        }
      }
      let recordRows;
      try {
        recordRows = await tx.query<{ id: string; out_at: Date; due_at: Date | null; borrower_member_id: string | null; borrower_name: string | null }>(
          `INSERT INTO borrow_records (id, family_id, item_id, borrower_member_id, borrower_name, quantity, out_at, due_at, note)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
           RETURNING id, out_at, due_at, borrower_member_id, borrower_name`,
          [randomUUID(), scope.familyId, itemId, input.borrowerMemberId ?? null, borrowerName, quantity, now, dueAt, input.note ?? null],
        );
      } catch (error: unknown) {
        if (typeof error === 'object' && error !== null && (error as { code?: unknown }).code === '23505') {
          throw new ItemDomainError('CONFLICT', '物品已借出，请先归还', 409, { currentVersion: existing.version });
        }
        throw error;
      }
      const updated = await updateItem(tx, {
        familyId: scope.familyId,
        itemId,
        expectedVersion: existing.version,
        actorUserId: scope.userId,
        now,
        patch: { status: 'lent' },
      });
      if (updated === null) return this.raiseConflict(tx, scope, itemId);
      const row = recordRows.rows[0]!;
      await insertItemEvent(tx, {
        familyId: scope.familyId,
        itemId,
        eventType: 'status_changed',
        payload: { from: existing.status, to: 'lent', borrowRecordId: row.id, dueAt, quantity },
        actorUserId: scope.userId,
        requestId: meta.requestId,
        now,
      });
      await this.enqueueIndex(tx, itemId, scope.familyId, updated.version);
      await insertItemAudit(tx, {
        familyId: scope.familyId,
        actorUserId: scope.userId,
        action: 'item.borrow',
        entityType: 'item',
        entityId: itemId,
        requestId: meta.requestId,
        summary: {
          borrowRecordId: row.id,
          borrowerMemberId: row.borrower_member_id,
          quantity,
          dueAt,
        },
      });
      const detail = await getItem(tx, scope.familyId, itemId, scope.memberId);
      const decorated = await this.decorateItem(
        scope,
        await itemDto(tx as never, detail!, this.photoUrls(), await resolveItemModelForRow(tx as never, scope.familyId, detail!)),
        tx,
      );
      const activeBorrow = await getActiveBorrow(tx as never, scope.familyId, itemId);
      return {
        item: {
          ...decorated,
          activeBorrow: activeBorrow === null ? null : activeBorrowDto(activeBorrow, now),
        },
        borrowRecord: {
          id: row.id,
          outAt: row.out_at.toISOString(),
          dueAt: row.due_at?.toISOString() ?? null,
          borrowerMemberId: row.borrower_member_id,
          borrowerName: borrowerName ?? '家人',
        },
      };
    });
  }

  /**
   * 归还物品（MVP）：保留最近一条未归还记录的归还时间/归还人，状态置回 `stored`。
   *
   * @param scope 家庭作用域（editor 及以上）。
   * @param itemId 物品 id。
   * @param _input 归还备注（可空；当前实现不消费）。
   * @param meta 请求元信息。
   * @returns `ReturnResponse`（物品详情 + 借出记录摘要）。
   * @throws {@link ItemDomainError} 404 物品不存在；409 无未归还记录/版本冲突。
   */
  async returnItem(scope: ItemScope, itemId: string, _input: { note?: string | null }, meta: ItemMeta): Promise<Record<string, unknown>> {
    const now = this.clock();
    return this.uow.run(this.familyScope(scope), { requestId: meta.requestId }, async (tx) => {
      const existing = await getItem(tx, scope.familyId, itemId, scope.memberId);
      if (existing === null || existing.deleted_at !== null) throw itemNotFound();
      const record = await tx.query<{
        id: string;
        out_at: Date;
        due_at: Date | null;
        borrower_member_id: string | null;
        borrower_name: string | null;
      }>(
        `UPDATE borrow_records
            SET returned_at = $2, returned_by_member_id = $4, version = version + 1, updated_at = $2
          WHERE item_id = $1 AND family_id = $3 AND returned_at IS NULL
          RETURNING id, out_at, due_at, borrower_member_id, borrower_name`,
        [itemId, now, scope.familyId, scope.memberId],
      );
      const row = record.rows[0];
      if (row === undefined) {
        throw new ItemDomainError('CONFLICT', '该物品当前没有借出记录', 409, { currentVersion: existing.version });
      }
      const updated = await updateItem(tx, {
        familyId: scope.familyId,
        itemId,
        expectedVersion: existing.version,
        actorUserId: scope.userId,
        now,
        patch: { status: 'stored' },
      });
      if (updated === null) return this.raiseConflict(tx, scope, itemId);
      await insertItemEvent(tx, {
        familyId: scope.familyId,
        itemId,
        eventType: 'status_changed',
        payload: { from: existing.status, to: 'stored', borrowRecordId: row.id },
        actorUserId: scope.userId,
        requestId: meta.requestId,
        now,
      });
      await this.enqueueIndex(tx, itemId, scope.familyId, updated.version);
      await insertItemAudit(tx, {
        familyId: scope.familyId,
        actorUserId: scope.userId,
        action: 'item.return',
        entityType: 'item',
        entityId: itemId,
        requestId: meta.requestId,
        summary: { borrowRecordId: row.id },
      });
      const detail = await getItem(tx, scope.familyId, itemId, scope.memberId);
      const decorated = await this.decorateItem(
        scope,
        await itemDto(tx as never, detail!, this.photoUrls(), await resolveItemModelForRow(tx as never, scope.familyId, detail!)),
        tx,
      );
      const displayName =
        row.borrower_member_id === null
          ? (row.borrower_name ?? '借出人')
          : ((await getFamilyMemberDisplayName(tx as never, scope.familyId, row.borrower_member_id)) ?? row.borrower_name ?? '借出人');
      return {
        item: { ...decorated, activeBorrow: null },
        borrowRecord: {
          id: row.id,
          outAt: row.out_at.toISOString(),
          dueAt: row.due_at?.toISOString() ?? null,
          borrowerMemberId: row.borrower_member_id,
          borrowerName: displayName,
        },
      };
    });
   }
}
