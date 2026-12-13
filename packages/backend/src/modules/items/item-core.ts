import type { LabelsTxPort } from '../labels/index.js';

import type { SqlExecutor } from '../../db/query.js';
import type { Tx, UnitOfWork } from '../../db/uow.js';
import { createFamilyScope } from '../../db/scope.js';

import { getItem } from './repository.js';
import type { PlacementState } from './repository.js';
import type { Queryable } from './repository.js';
import type { ItemLocationReader } from './projection.js';

/** 家庭作用域。 */
export interface ItemScope {
  readonly familyId: string;
  readonly userId: string;
  readonly memberId: string;
  readonly role: 'owner' | 'admin' | 'editor' | 'viewer' | 'child';
}

/** 请求元信息。 */
export interface ItemMeta {
  readonly requestId: string;
  readonly ip?: string | undefined;
  readonly userAgent?: string | undefined;
}

/** 位置解析端口（由 spaces 模块实现，避免跨模块 SQL）。 */
export interface PlacementPort {
  /**
   * 解析目标位置。
   *
   * @param familyId 家庭 id。
   * @param target 目标（cellKey/containerId/inbox）。
   * @returns 规范化位置；格位/容器不存在时抛 NOT_FOUND。
   */
  resolve(familyId: string, target: { cellKey?: string; containerId?: string; inbox?: true }): Promise<PlacementState>;
}

/**
 * 物品照片资产端口：维护 file_refs 生命周期并生成服务端内容 URL。
 *
 * @remarks 由 API 组合根用 media 模块 MediaService.attach/release 与 FileAccessService.fileUrl`n * 实现；同一事务内登记/解除引用，GC 以引用数保护仍被物品使用的文件。
 */
export interface PhotoAssetPort {
  /** 在调用方事务内登记照片文件引用（owner_type='item'，owner_id=itemId）。 */
  attach(tx: SqlExecutor, itemId: string, fileIds: readonly string[]): Promise<void>;
  /** 在调用方事务内解除照片文件引用。 */
  detach(tx: SqlExecutor, itemId: string, fileIds: readonly string[]): Promise<void>;
  /** 服务端内容 URL（禁止客户端拼 storage key）。 */
  contentUrl(fileId: string): string;
  /** 缩略图 URL（无派生图时回落到内容 URL）。 */
  thumbUrl(fileId: string): string;
}

/**
 * 只读库存端口（inventory 模块实现，BIM-4）。
 *
 * @remarks 未注入时 ItemDTO.inventory/lots 保持契约占位（null/[]）；注入后在详情/列表/
 * StockMutationResponse 中回填库存与批次，数量口径来自 item_inventory/item_lots。
 */
export interface ItemInventoryReadPort {
  /**
   * 读取库存与批次。
   *
   * @param familyId 家庭 id。
   * @param itemId 物品 id。
   * @param tx 可选事务执行器；创建物品的事务内回填时传入，以读到未提交的初始库存/批次。
   * @returns 库存 DTO 与批次 DTO；非库存型物品返回 null/[]。
   */
  read(
    familyId: string,
    itemId: string,
    tx?: SqlExecutor,
  ): Promise<{
    inventory: Record<string, unknown> | null;
    lots: Array<Record<string, unknown>>;
  }>;
}

/** 搜索索引入队端口（search.index.item）。 */
export interface SearchIndexPort {
  /**
   * 同事务入队物品索引任务。
   *
   * @param tx 事务句柄。
   * @param itemId 物品 id。
   * @param familyId 家庭 id。
   */
  enqueue(tx: { query: unknown }, itemId: string, familyId: string, itemVersion: number): Promise<void>;
}

/** 物品服务选项。 */
export interface ItemServiceOptions {
  readonly uow: UnitOfWork;
  readonly placement: PlacementPort;
  readonly searchIndex?: SearchIndexPort;
  /** 照片资产端口（生产必配；测试可省略以隔离媒体）。 */
  readonly photos?: PhotoAssetPort;
  /** 只读库存端口（inventory 模块实现；测试可省略）。 */
  readonly inventory?: ItemInventoryReadPort;
  /** 位置读取端口（检索投影需要；生产由 spaces 模块实现）。 */
  readonly location?: ItemLocationReader;
  /** 库存风险筛选端口（inventory 读模型；测试可省略，此时 low/expiring 返回空页）。 */
  readonly risk?: ItemRiskFilterPort;
  /** 标签域创建端口（创建即发码；生产必配，测试可按需省略）。 */
  readonly labels?: LabelsTxPort | undefined;
  readonly clock?: () => Date;
}

/**
 * 库存风险筛选端口（inventory 读模型实现，list 的 low/expiring 筛选消费）。
 *
 * @remarks 风险口径（阈值比例、临期天数、家庭时区）由 inventory 读模型与共享 `stockState` 唯一维护；
 * items 模块只消费命中物品 id 集合，不复制派生规则。端口未注入时 low/expiring 返回显式空页，不伪造数据。
 */
export interface ItemRiskFilterPort {
  /**
   * 列出家庭内命中风险类型的物品 id。
   *
   * @param familyId 家庭作用域。
   * @param kind `low`=低库存，`expiring`=临期（含已过期）。
   * @returns 物品 id 列表；空数组表示无命中。
   */
  listItemIds(familyId: string, kind: 'low' | 'expiring'): Promise<readonly string[]>;
}

/** 物品域错误（可映射为 Problem+JSON）。 */
export class ItemDomainError extends Error {
  /** 稳定错误码。 */
  readonly code: string;
  /** HTTP 状态码。 */
  readonly statusCode: number;
  /** 可读详情。 */
  readonly detail: string;
  /** Problem 扩展字段（409 时携带 current/currentVersion）。 */
  readonly extension: Record<string, unknown>;

  /**
   * @param code 错误码。
   * @param detail 详情。
   * @param statusCode HTTP 状态码（默认 409）。
   * @param extension Problem 扩展字段（默认空）。
   */
  constructor(code: string, detail: string, statusCode = 409, extension: Record<string, unknown> = {}) {
    super(`${code}: ${detail}`);
    this.name = 'ItemDomainError';
    this.code = code;
    this.statusCode = statusCode;
    this.detail = detail;
    this.extension = extension;
  }
}

/** 资源不存在（跨家庭 404）。 */
export function itemNotFound(): ItemDomainError {
  return new ItemDomainError('NOT_FOUND', '物品不存在', 404);
}

/** 版本冲突（If-Match）；附当前版本与资源摘要（§6.4）。 */
export function itemVersionConflict(currentVersion?: number): ItemDomainError {
  return new ItemDomainError('CONFLICT', '物品版本已变化，请刷新后重试', 409, {
    ...(currentVersion === undefined ? {} : { currentVersion }),
    ...(currentVersion === undefined ? {} : { current: { version: currentVersion } }),
  });
}

/**
 * 校验位置互斥（create/move 的 placement 运行时对象）。
 *
 * @param placement 位置对象（cellKey/containerId/inbox）。
 * @throws ItemDomainError 同时提供 cellKey 与 containerId，或 inbox 与其他位置并存 → 422 VALIDATION_FAILED。
 */
export function assertPlacementExclusive(placement: unknown): void {
  if (typeof placement !== 'object' || placement === null) return;
  const value = placement as Record<string, unknown>;
  const hasCell = typeof value['cellKey'] === 'string';
  const hasContainer = typeof value['containerId'] === 'string';
  const hasInbox = value['inbox'] === true;
  if (hasCell && hasContainer) {
    throw new ItemDomainError('VALIDATION_FAILED', 'cellKey 与 containerId 互斥，请只提供一种位置', 422);
  }
  if (hasInbox && (hasCell || hasContainer)) {
    throw new ItemDomainError('VALIDATION_FAILED', 'inbox 不能与格位/容器同时提供', 422);
  }
}

/** 照片总量超限（422 PHOTO_LIMIT_EXCEEDED）。 */
export function photoLimitExceeded(): ItemDomainError {
  return new ItemDomainError('PHOTO_LIMIT_EXCEEDED', '每件物品照片（含主图）最多 10 张', 422);
}

/** 拆分数非法（数量守恒要求）。 */
export function splitNotAllowed(detail: string): ItemDomainError {
  return new ItemDomainError('VALIDATION_FAILED', detail, 422);
}

export class ItemServiceCore {
  protected readonly uow: UnitOfWork;
  protected readonly placement: PlacementPort;
  protected readonly searchIndex: SearchIndexPort | undefined;
  protected readonly photos: PhotoAssetPort | undefined;
  protected readonly inventory: ItemInventoryReadPort | undefined;
  protected readonly location: ItemLocationReader | undefined;
  protected readonly risk: ItemRiskFilterPort | undefined;
  protected readonly labels: LabelsTxPort | undefined;
  protected readonly clock: () => Date;

  /**
   * @param options UoW、位置解析端口、搜索入队端口与时钟。
   */
  constructor(options: ItemServiceOptions) {
    this.uow = options.uow;
    this.placement = options.placement;
    this.searchIndex = options.searchIndex;
    this.photos = options.photos;
    this.inventory = options.inventory;
    this.location = options.location;
    this.risk = options.risk;
    this.labels = options.labels;
    this.clock = options.clock ?? (() => new Date());
  }

  /**
   * 同事务为新建实体发码并绑定（创建即发码；标签端口未注入时跳过，仅测试隔离场景）。
   *
   * @param tx 物品创建/拆分事务。
   * @param scope 家庭作用域。
   * @param entityType 实体类型。
   * @param entityId 实体 id。
   * @param entityName 实体名称（绑定快照）。
   * @param meta 请求元信息（审计 requestId）。
   * @throws LabelDomainError 发码失败（序列耗尽等）→ 整个创建事务回滚。
   */
  protected async issueLabel(
    tx: Tx,
    scope: ItemScope,
    entityType: 'item' | 'container',
    entityId: string,
    entityName: string,
    meta: ItemMeta,
  ): Promise<void> {
    if (this.labels === undefined) return;
    await this.labels.issueAndBind(tx as never, {
      familyId: scope.familyId,
      entityType,
      entityId,
      entityName,
      source: 'create',
      requestId: meta.requestId,
      actorUserId: scope.userId,
    });
  }

  /** 只读执行器。 */
  protected pool(): { query: never } {
    return this.uow.pool as never;
  }

  /** 照片 URL 提供者（未注入媒体端口时回落固定内容路由）。 */
  protected photoUrls(): { contentUrl(fileId: string): string; thumbUrl(fileId: string): string } {
    const port = this.photos;
    return {
      contentUrl: (fileId) => port?.contentUrl(fileId) ?? `/api/v1/media/${fileId}/content`,
      thumbUrl: (fileId) => port?.thumbUrl(fileId) ?? `/api/v1/media/${fileId}/content`,
    };
  }

  /** 同事务登记照片引用。 */
  protected async attachPhotos(tx: SqlExecutor, itemId: string, fileIds: readonly string[]): Promise<void> {
    if (this.photos !== undefined && fileIds.length > 0) {
      await this.photos.attach(tx, itemId, fileIds);
    }
  }

  /** 同事务解除照片引用。 */
  protected async detachPhotos(tx: SqlExecutor, itemId: string, fileIds: readonly string[]): Promise<void> {
    if (this.photos !== undefined && fileIds.length > 0) {
      await this.photos.detach(tx, itemId, fileIds);
    }
  }

  /** 家庭作用域。 */
  protected familyScope(scope: ItemScope) {
    return createFamilyScope({
      familyId: scope.familyId,
      userId: scope.userId,
      memberId: scope.memberId,
      role: scope.role,
    });
  }

  /** 搜索索引入队（可选端口；失败由事务回滚）。 */
  protected async enqueueIndex(
    tx: { query: unknown },
    itemId: string,
    familyId: string,
    itemVersion: number,
  ): Promise<void> {
    if (this.searchIndex !== undefined) {
      await this.searchIndex.enqueue(tx, itemId, familyId, itemVersion);
    }
  }

  /** 409 冲突：拉取当前版本并附 current/currentVersion；物品已不存在/已删除时 404。 */
  protected async raiseConflict(tx: Queryable, scope: ItemScope, itemId: string): Promise<never> {
    const current = await getItem(tx, scope.familyId, itemId, scope.memberId);
    if (current === null || current.deleted_at !== null) throw itemNotFound();
    throw itemVersionConflict(current.version);
  }

  /** 回填库存/批次（只读端口；未注入时保持契约占位）。 */
  protected async decorateItem(
    _scope: ItemScope,
    item: Record<string, unknown>,
    tx?: SqlExecutor,
  ): Promise<Record<string, unknown>> {
    if (this.inventory === undefined) return item;
    const data = await this.inventory.read(_scope.familyId, String(item['id']), tx);
    return { ...item, inventory: data.inventory, lots: data.lots };
  }

}
