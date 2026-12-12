/**
 * 商品目录服务：条码解析、商品列表/搜索、家庭商品 CRUD 与合并。
 *
 * 职责（data-and-api §7.8 P0 范围）：
 * - `resolve`：家庭商品（按条码）→ 系统商品 → miss；第三方关闭时不外呼（P1）；
 * - `listProducts`：系统商品 + 本家庭商品（scope/q 过滤、游标分页）；
 * - `create/patch/deleteFamilyProduct`：家庭商品（`catalog_products(scope='family')`），If-Match 版本、条码唯一、审计；
 * - `mergeProducts`：管理权限合并家庭商品（条码迁移、源标记 merged、审计；不物理删除）。
 *
 * 权威文档：`data-and-api.md` §7.8；`inventory-and-catalog.md` §7；ADR-142。
 * 快照/导入导出属 P1/模型域，本服务不实现。
 */
import type { CatalogProduct, CatalogProductListResponse } from '@guiwei/shared';
import type { FamilyScope } from '../../db/scope.js';
import type { UnitOfWork } from '../../db/uow.js';
import type { AppLogger } from '../../observability/logger.js';

import {
  catalogBarcodeConflict,
  catalogInvalidInput,
  catalogMergeConflict,
  catalogProductNotFound,
  catalogVersionConflict,
  CatalogDomainError,
} from './errors.js';
import {
  decodeCatalogCursor,
  deprecateFamilyProduct,
  encodeCatalogCursor,
  familyBarcodeOwner,
  insertCatalogAudit,
  insertFamilyProduct,
  listProducts,
  lockFamilyProduct,
  mergeFamilyProducts,
  replaceProductBarcodes,
  selectProductByBarcode,
  selectProductById,
  updateFamilyProduct,
} from './repository.js';
import type { CatalogListQuery, FamilyProductFields } from './types.js';
import { detectBarcodeFormat, toCatalogProduct } from './types.js';

/** 请求元信息。 */
export interface CatalogMeta {
  readonly requestId: string;
}

/** 服务选项。 */
export interface ProductCatalogServiceOptions {
  readonly uow: UnitOfWork;
  /** 部署级商品目录开关（关闭时第三方不调用；本地目录始终可读）。 */
  readonly catalogEnabled?: boolean;
  readonly logger?: AppLogger;
}

/** 条码解析结果（共享 ResolveResponse）。 */
export interface ResolveResult {
  readonly barcode: string;
  readonly format: 'ean13' | 'ean8' | 'upca' | 'upce';
  readonly status: 'hit' | 'miss' | 'unavailable';
  readonly product: CatalogProduct | null;
  readonly fallback: 'manual' | null;
  readonly message: string | null;
}

/** 家庭商品写入补丁（全部可选；来自共享 FamilyProductPatchRequest）。 */
export type FamilyProductPatch = Partial<FamilyProductFields>;

/** 商品目录服务。 */
export class ProductCatalogService {
  private readonly uow: UnitOfWork;
  private readonly catalogEnabled: boolean;

  public constructor(options: ProductCatalogServiceOptions) {
    this.uow = options.uow;
    this.catalogEnabled = options.catalogEnabled ?? true;
  }

  /**
   * 条码解析（编辑权限；命中只做预填，不写物品）。
   *
   * @param scope 家庭作用域。
   * @param barcode 8–14 位数字条码。
   * @returns 共享 `ResolveResponse`；第三方关闭/未命中时 200 降级。
   */
  public async resolve(scope: FamilyScope, barcode: string): Promise<ResolveResult> {
    const format = detectBarcodeFormat(barcode);
    const row = await this.uow.run(scope, { requestId: 'catalog.resolve' }, async (tx) =>
      selectProductByBarcode(tx, barcode, scope.familyId),
    );
    if (row !== null) {
      return { barcode, format, status: 'hit', product: toCatalogProduct(row), fallback: null, message: null };
    }
    if (!this.catalogEnabled) {
      return {
        barcode,
        format,
        status: 'unavailable',
        product: null,
        fallback: 'manual',
        message: '商品目录服务未启用，请手动填写物品信息',
      };
    }
    return { barcode, format, status: 'miss', product: null, fallback: 'manual', message: '未收录该条码，请手动填写' };
  }

  /**
   * 商品列表/搜索（成员；系统商品 + 本家庭商品）。
   *
   * @param scope 家庭作用域。
   * @param query 共享 CatalogProductsQuery。
   * @returns 共享 `CatalogProductListResponse`（游标分页）。
   */
  public async listProducts(scope: FamilyScope, query: CatalogListQuery): Promise<CatalogProductListResponse> {
    const offset = decodeCatalogCursor(query.cursor);
    const rows = await this.uow.run(scope, { requestId: 'catalog.list' }, async (tx) =>
      listProducts(tx, scope.familyId, query, offset + query.limit + 1),
    );
    const page = rows.slice(offset, offset + query.limit);
    const hasMore = offset + page.length < rows.length;
    return {
      items: page.map(toCatalogProduct),
      nextCursor: hasMore ? encodeCatalogCursor(offset + page.length) : null,
      hasMore,
    };
  }

  /**
   * 创建家庭商品（编辑 + 幂等）。
   *
   * @throws {@link CatalogDomainError} 条码被本家庭其他商品占用 409。
   */
  public async createFamilyProduct(
    scope: FamilyScope,
    input: FamilyProductFields,
    meta: CatalogMeta,
  ): Promise<CatalogProduct> {
    if (input.barcode !== null && input.barcode !== undefined) {
      const owner = await this.uow.run(scope, { requestId: meta.requestId }, async (tx) =>
        familyBarcodeOwner(tx, scope.familyId, input.barcode as string),
      );
      if (owner !== null) throw catalogBarcodeConflict(input.barcode);
    }
    const productId = await this.uow.run(scope, { requestId: meta.requestId }, async (tx) => {
      const id = await insertFamilyProduct(tx, scope.familyId, input);
      await replaceProductBarcodes(tx, id, input.barcode);
      await insertCatalogAudit(tx, {
        familyId: scope.familyId,
        actorUserId: scope.userId,
        action: 'catalog.family_product.create',
        entityId: id,
        requestId: meta.requestId,
        summary: { name: input.name },
      });
      return id;
    });
    return this.loadProduct(scope, productId);
  }

  /**
   * 更新家庭商品（编辑；If-Match 版本必填）。
   *
   * @throws 404 不存在/跨家庭；409 版本或条码冲突。
   */
  public async patchFamilyProduct(
    scope: FamilyScope,
    productId: string,
    expectedVersion: number,
    patch: FamilyProductPatch,
    meta: CatalogMeta,
  ): Promise<CatalogProduct> {
    if (patch.barcode !== null && patch.barcode !== undefined) {
      const owner = await this.uow.run(scope, { requestId: meta.requestId }, async (tx) =>
        familyBarcodeOwner(tx, scope.familyId, patch.barcode as string, productId),
      );
      if (owner !== null) throw catalogBarcodeConflict(patch.barcode);
    }
    await this.uow.run(scope, { requestId: meta.requestId }, async (tx) => {
      try {
        await updateFamilyProduct(tx, productId, expectedVersion, patch);
      } catch (error: unknown) {
        const current = (error as { currentVersion?: number; code?: string }).currentVersion;
        if ((error as { code?: string }).code === 'CONFLICT') {
          throw catalogVersionConflict(current);
        }
        throw error;
      }
      if (patch.barcode !== undefined) {
        await replaceProductBarcodes(tx, productId, patch.barcode);
      }
      await insertCatalogAudit(tx, {
        familyId: scope.familyId,
        actorUserId: scope.userId,
        action: 'catalog.family_product.patch',
        entityId: productId,
        requestId: meta.requestId,
        summary: { fields: Object.keys(patch).filter((key) => patch[key as keyof FamilyProductPatch] !== undefined) },
      });
    });
    return this.loadProduct(scope, productId);
  }

  /** 停用家庭商品（管理；204 端点）。 */
  public async deleteFamilyProduct(scope: FamilyScope, productId: string, meta: CatalogMeta): Promise<void> {
    const removed = await this.uow.run(scope, { requestId: meta.requestId }, async (tx) => {
      const ok = await deprecateFamilyProduct(tx, scope.familyId, productId);
      if (!ok) return false;
      await insertCatalogAudit(tx, {
        familyId: scope.familyId,
        actorUserId: scope.userId,
        action: 'catalog.family_product.deprecate',
        entityId: productId,
        requestId: meta.requestId,
        summary: {},
      });
      return true;
    });
    if (!removed) throw catalogProductNotFound();
  }

  /**
   * 合并家庭商品（管理 + 幂等；P1 端点按 P0 范围实现条码迁移与源标记）。
   *
   * @throws 404 源/目标不存在；409 自身/非 active 目标。
   */
  public async mergeProducts(
    scope: FamilyScope,
    sourceId: string,
    intoId: string,
    meta: CatalogMeta,
  ): Promise<CatalogProduct> {
    if (sourceId === intoId) throw catalogInvalidInput('不能合并到自身');
    await this.uow.run(scope, { requestId: meta.requestId }, async (tx) => {
      const source = await lockFamilyProduct(tx, scope.familyId, sourceId);
      const target = await lockFamilyProduct(tx, scope.familyId, intoId);
      if (source === null || target === null) throw catalogProductNotFound();
      if (source.status !== 'active' || target.status !== 'active') {
        throw catalogMergeConflict('只能合并状态为 active 的家庭商品');
      }
      await mergeFamilyProducts(tx, scope.familyId, sourceId, intoId);
      await insertCatalogAudit(tx, {
        familyId: scope.familyId,
        actorUserId: scope.userId,
        action: 'catalog.family_product.merge',
        entityId: intoId,
        requestId: meta.requestId,
        summary: { mergedFrom: sourceId, barcodesMoved: source.barcodes ?? [] },
      });
    });
    return this.loadProduct(scope, intoId);
  }

  /** 读取商品（跨家庭返回 404）。 */
  private async loadProduct(scope: FamilyScope, productId: string): Promise<CatalogProduct> {
    const row = await this.uow.run(scope, { requestId: 'catalog.product.read' }, async (tx) =>
      selectProductById(tx, productId),
    );
    if (row === null) throw catalogProductNotFound();
    if (row.scope === 'family' && row.family_id !== scope.familyId) throw catalogProductNotFound();
    return toCatalogProduct(row);
  }
}

/** 创建商品目录服务。 */
export function createProductCatalogService(options: ProductCatalogServiceOptions): ProductCatalogService {
  return new ProductCatalogService(options);
}

/** 判断是否目录领域错误。 */
export function isCatalogDomainError(value: unknown): value is CatalogDomainError {
  return value instanceof CatalogDomainError;
}
