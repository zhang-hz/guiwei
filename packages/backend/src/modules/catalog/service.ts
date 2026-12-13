/**
 * 商品目录服务：条码解析、商品列表、家庭商品 CRUD、合并与第三方缓存删除。
 *
 * 职责（data-and-api §7.8）：
 * - `resolve`：家庭商品 → 系统商品 → `third_party_cache` 永久正缓存 → ShowAPI；
 *   一次逻辑查询最多 2 次 HTTP 尝试（首次 + 网络/超时/5xx 重试 1 次，429/4xx 不重试）；
 *   正缓存图片 URL 缺失或超过约 24 小时时在同一次逻辑查询内刷新并整条覆盖，失败保留旧字段；
 * - `listProducts`：系统商品 + 本家庭商品 + 只读第三方缓存（scope/q 过滤、游标分页）；
 * - `create/patch/deleteFamilyProduct`：家庭商品（`catalog_products(scope='family')`），If-Match 版本、条码唯一、审计；
 * - `mergeProducts`：管理权限合并家庭商品（条码迁移、源标记 merged、审计；不物理删除）；
 * - `deleteThirdPartyProduct`：管理权限硬删除第三方缓存商品、条码与对应负缓存，写审计。
 *
 * 边界：外部 HTTP 一律在数据库事务外执行；缓存写使用短系统事务，家庭商品写使用短家庭事务；
 * 商品图下载与媒体归档不在本服务内（商品图准备端点独立消费缓存行）。
 *
 * 权威文档：`data-and-api.md` §7.8；`inventory-and-catalog.md` §7；ADR-142。
 */
import type { BarcodePrepareResponse, CatalogProduct, CatalogProductListResponse } from '@guiwei/shared';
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
  deleteNegativeCache,
  deleteThirdPartyProductRow,
  deprecateFamilyProduct,
  encodeCatalogCursor,
  familyBarcodeOwner,
  insertCatalogAudit,
  insertFamilyProduct,
  listProducts,
  lockFamilyProduct,
  lockThirdPartyProduct,
  mergeFamilyProducts,
  replaceProductBarcodes,
  selectNegativeCache,
  selectProductByBarcode,
  selectProductById,
  selectThirdPartyProductBySourceRef,
  updateFamilyProduct,
  upsertNegativeCache,
  upsertThirdPartyProduct,
} from './repository.js';
import type {
  BarcodeFormat,
  CatalogListQuery,
  CatalogProductRow,
  FamilyProductFields,
} from './types.js';
import { detectBarcodeFormat, toCatalogProduct } from './types.js';
import { isCatalogImageError, type CatalogImageImporter } from './image-importer.js';
import { showApiSourceRef } from './showapi-provider.js';
import type {
  CatalogProvider,
  CatalogProviderOutcome,
  CatalogProviderProduct,
} from './showapi-provider.js';

/** 源图 URL 的新鲜窗口：约 24 小时。 */
const CATALOG_SOURCE_IMAGE_FRESH_MS = 24 * 60 * 60 * 1000;

/** 未收录负缓存有效期：7 天。 */
const CATALOG_NEGATIVE_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** 未收录负缓存来源键（与 provider 一致）。 */
const CATALOG_NEGATIVE_CACHE_SOURCE = 'showapi';

/** 一次逻辑查询的总外呼预算（毫秒）；覆盖两次 2.5s 尝试，单次尝试超时由 provider 控制。 */
const CATALOG_PROVIDER_TOTAL_BUDGET_MS = 5_000;

/** 一次逻辑查询最多 HTTP 尝试次数（首次 + 自动重试 1 次）。 */
const CATALOG_PROVIDER_MAX_ATTEMPTS = 2;

/** 目录不可用（部署/家庭开关关闭或凭据缺失）时的降级提示。 */
const MESSAGE_CATALOG_DISABLED = '商品目录服务未启用，请手动填写物品信息';

/** 第三方目录失败时的降级提示。 */
const MESSAGE_CATALOG_UNAVAILABLE = '商品目录暂时不可用，请手动填写物品信息';

/** 未收录提示。 */
const MESSAGE_CATALOG_MISS = '未收录该条码，请手动填写';

/**
 * 商品图准备的可读 warning（不是稳定错误码，不进入 `WARNING_CODES`）。
 *
 * @remarks 只说明「为什么没有图」，不包含源图 URL、appKey 或响应正文；
 * 客户端据此提示用户可继续创建物品并手动补充照片。
 */
export const CATALOG_IMAGE_PREPARE_WARNINGS = {
  cacheMissing: '未找到该条码的商品缓存，可继续创建并手动添加照片',
  imageMissing: '商品缓存中没有商品图，可继续创建并手动添加照片',
  imageExpired: '商品图缓存已过期，可继续创建并手动添加照片',
  importerUnavailable: '商品图下载未启用，可继续创建并手动添加照片',
  blocked: '商品图地址不可访问，已跳过下载',
  tooLarge: '商品图超过大小限制，已跳过下载',
  timeout: '商品图下载超时，已跳过',
  unsupported: '商品图格式不支持，已跳过',
  failed: '商品图下载失败，可继续创建并手动添加照片',
  archiveFailed: '商品图保存失败，可继续创建并手动添加照片',
} as const;

/** 请求元信息。 */
export interface CatalogMeta {
  readonly requestId: string;
}

/** 条码解析选项。 */
export interface CatalogResolveOptions {
  /**
   * 家庭级目录开关（部署开关与 `families.settings.catalog.enabled` 合成后的结果）。
   *
   * @remarks 缺省视为 true；只有部署开关、家庭开关与 provider 凭据同时就绪才发起第三方外呼。
   * 关闭时本地商品与永久正缓存仍可读，无缓存返回 `unavailable`。
   */
  readonly catalogEnabled?: boolean;
}

/** 服务选项。 */
export interface ProductCatalogServiceOptions {
  readonly uow: UnitOfWork;
  /** 部署级商品目录开关（关闭时第三方不调用；本地目录始终可读）。 */
  readonly catalogEnabled?: boolean;
  /** 第三方目录 provider；缺省表示第三方目录未配置（无缓存时返回 unavailable）。 */
  readonly provider?: CatalogProvider;
  /** 商品图导入端口；缺省表示商品图下载未启用（prepare 返回无图 warning）。 */
  readonly imageImporter?: CatalogImageImporter;
  /** 时钟注入（测试确定性）；默认系统时钟。 */
  readonly now?: () => Date;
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
  private readonly provider: CatalogProvider | null;
  private readonly imageImporter: CatalogImageImporter | null;
  private readonly now: () => Date;
  private readonly logger: AppLogger | undefined;

  public constructor(options: ProductCatalogServiceOptions) {
    this.uow = options.uow;
    this.catalogEnabled = options.catalogEnabled ?? true;
    this.provider = options.provider ?? null;
    this.imageImporter = options.imageImporter ?? null;
    this.now = options.now ?? (() => new Date());
    this.logger = options.logger;
  }

  /**
   * 条码解析（编辑权限；命中只做预填，不写物品）。
   *
   * @param scope 家庭作用域。
   * @param barcode 8–14 位数字条码。
   * @param options 家庭目录开关（缺省视为开启）。
   * @returns 共享 `ResolveResponse`；第三方不可用/未收录时 200 降级。
   */
  public async resolve(
    scope: FamilyScope,
    barcode: string,
    options: CatalogResolveOptions = {},
  ): Promise<ResolveResult> {
    const format = detectBarcodeFormat(barcode);
    const row = await this.uow.run(scope, { requestId: 'catalog.resolve' }, async (tx) =>
      selectProductByBarcode(tx, barcode, scope.familyId),
    );
    if (row !== null) {
      if (row.scope !== 'third_party_cache') return this.hit(row, format, barcode);
      if (this.isSourceImageFresh(row) || !this.isExternalEnabled(options)) {
        return this.hit(row, format, barcode);
      }
      const refreshed = await this.refreshThirdPartyCache(barcode, row);
      return this.hit(refreshed, format, barcode);
    }
    if (!this.isExternalEnabled(options)) {
      return this.unavailable(format, barcode, MESSAGE_CATALOG_DISABLED);
    }
    if (await this.hasNegativeCache(barcode)) {
      return this.miss(format, barcode);
    }
    const outcome = await this.lookupProvider(barcode);
    if (outcome.status === 'error') {
      return this.unavailable(format, barcode, MESSAGE_CATALOG_UNAVAILABLE);
    }
    if (outcome.status === 'miss') {
      await this.writeNegativeCache(barcode);
      return this.miss(format, barcode);
    }
    const stored = await this.writeThirdPartyCache(barcode, outcome.product);
    return this.hit(stored, format, barcode);
  }

  /**
   * 准备条码商品图：只读第三方永久缓存，按需下载并归档为 `item_photo`。
   *
   * @param scope 家庭作用域（归档文件归属与内容寻址去重范围）。
   * @param barcode 8–14 位数字条码。
   * @param meta 请求元信息（上传审计；缺省使用稳定内部请求 ID）。
   * @returns 共享 `BarcodePrepareResponse`；无缓存、源图缺失/过期、下载或归档失败时
   *   `imageFileId`/`width`/`height` 为 null、`warning` 为可读原因，HTTP 仍为 200。
   *
   * @remarks
   * - 不调用 ShowAPI，也不受部署/家庭目录开关影响：永久缓存始终可读；
   * - 仅当 `source_image_url` 非空且 `source_image_fetched_at` 在约 24 小时窗口内才发起下载；
   * - 网络与文件流不在数据库事务内执行；归档由可注入导入端口负责，目录服务不依赖媒体实现；
   * - 日志只写失败分类与条码长度，不写源图 URL、appKey 或响应正文。
   */
  public async prepareBarcodeImage(
    scope: FamilyScope,
    barcode: string,
    meta?: CatalogMeta,
  ): Promise<BarcodePrepareResponse> {
    const requestId = meta?.requestId ?? 'catalog.barcode.prepare';
    const row = await this.uow.runSystem({ requestId }, async (tx) =>
      selectThirdPartyProductBySourceRef(tx, showApiSourceRef(barcode)),
    );
    if (row === null) return this.prepareWarning(barcode, CATALOG_IMAGE_PREPARE_WARNINGS.cacheMissing);
    if (row.source_image_url === null || row.source_image_url.length === 0) {
      return this.prepareWarning(barcode, CATALOG_IMAGE_PREPARE_WARNINGS.imageMissing);
    }
    if (!this.isSourceImageFresh(row)) {
      return this.prepareWarning(barcode, CATALOG_IMAGE_PREPARE_WARNINGS.imageExpired);
    }
    if (this.imageImporter === null) {
      return this.prepareWarning(barcode, CATALOG_IMAGE_PREPARE_WARNINGS.importerUnavailable);
    }
    try {
      const archived = await this.imageImporter.importImage(scope, {
        sourceUrl: row.source_image_url,
        requestId,
      });
      return {
        barcode,
        imageFileId: archived.fileId,
        width: archived.width,
        height: archived.height,
        warning: null,
      };
    } catch (error: unknown) {
      this.logger?.warn(
        {
          barcodeLength: barcode.length,
          errorKind: isCatalogImageError(error) ? error.kind : 'unknown',
        },
        '商品图准备失败，已降级为无图',
      );
      return this.prepareWarning(barcode, this.prepareFailureWarning(error));
    }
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

  /**
   * 硬删除第三方缓存商品（管理；仅 `scope='third_party_cache'`）。
   *
   * @param scope 操作者家庭作用域（写入审计归属）。
   * @param productId 第三方商品 id。
   * @param expectedVersion `If-Match` 版本。
   * @param meta 请求元信息。
   * @throws 404 不存在、已删除或非第三方缓存；409 版本冲突（附当前版本）。
   *
   * @remarks 单系统事务内锁行、校验版本、删除商品与条码、清理对应负缓存并写审计；
   * 删除后下一次解析重新请求 provider，已创建物品与家庭商品持有各自快照。
   */
  public async deleteThirdPartyProduct(
    scope: FamilyScope,
    productId: string,
    expectedVersion: number,
    meta: CatalogMeta,
  ): Promise<void> {
    await this.uow.runSystem({ requestId: meta.requestId }, async (tx) => {
      const row = await lockThirdPartyProduct(tx, productId);
      if (row === null) throw catalogProductNotFound();
      if (row.version !== expectedVersion) throw catalogVersionConflict(row.version);
      const barcodes = row.barcodes ?? [];
      await deleteThirdPartyProductRow(tx, productId);
      await deleteNegativeCache(tx, barcodes, CATALOG_NEGATIVE_CACHE_SOURCE);
      await insertCatalogAudit(tx, {
        familyId: scope.familyId,
        actorUserId: scope.userId,
        action: 'catalog.third_party_product.delete',
        entityId: productId,
        requestId: meta.requestId,
        summary: { barcodes, sourceRef: row.source_ref },
      });
    });
  }

  /** 构造无图响应（HTTP 200；warning 为可读原因，不是稳定错误码）。 */
  private prepareWarning(barcode: string, warning: string): BarcodePrepareResponse {
    return { barcode, imageFileId: null, width: null, height: null, warning };
  }

  /** 把商品图导入失败分类映射为可读 warning；未分类异常按通用失败处理。 */
  private prepareFailureWarning(error: unknown): string {
    if (!isCatalogImageError(error)) return CATALOG_IMAGE_PREPARE_WARNINGS.failed;
    switch (error.kind) {
      case 'invalid_url':
      case 'blocked_target':
      case 'dns_failure':
        return CATALOG_IMAGE_PREPARE_WARNINGS.blocked;
      case 'too_large':
        return CATALOG_IMAGE_PREPARE_WARNINGS.tooLarge;
      case 'timeout':
        return CATALOG_IMAGE_PREPARE_WARNINGS.timeout;
      case 'unsupported_type':
      case 'invalid_image':
        return CATALOG_IMAGE_PREPARE_WARNINGS.unsupported;
      case 'archive_failed':
        return CATALOG_IMAGE_PREPARE_WARNINGS.archiveFailed;
      default:
        return CATALOG_IMAGE_PREPARE_WARNINGS.failed;
    }
  }

  /**
   * 判断第三方外呼是否就绪：部署开关、家庭开关与 provider 凭据同时为真。
   *
   * @param options 家庭级目录开关。
   * @returns 允许外呼时为 true；关闭时本地目录与永久缓存仍可读。
   */
  private isExternalEnabled(options: CatalogResolveOptions): boolean {
    if (!this.catalogEnabled) return false;
    if (options.catalogEnabled === false) return false;
    return this.provider !== null;
  }

  /** 判断缓存行的源图 URL 是否仍在约 24 小时新鲜窗口内。 */
  private isSourceImageFresh(row: CatalogProductRow): boolean {
    if (row.source_image_url === null || row.source_image_fetched_at === null) return false;
    const age = this.now().getTime() - row.source_image_fetched_at.getTime();
    return age <= CATALOG_SOURCE_IMAGE_FRESH_MS;
  }

  /**
   * 在事务外调用 provider，最多 2 次 HTTP 尝试。
   *
   * @param barcode 条码。
   * @returns 命中、未收录或错误分类；总预算到点后不再重试。
   */
  private async lookupProvider(barcode: string): Promise<CatalogProviderOutcome> {
    const provider = this.provider;
    if (provider === null) {
      return {
        status: 'error',
        error: { kind: 'provider', retryable: false, statusCode: null, code: 'not_configured' },
      };
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), CATALOG_PROVIDER_TOTAL_BUDGET_MS);
    let last: CatalogProviderOutcome = {
      status: 'error',
      error: { kind: 'provider', retryable: false, statusCode: null, code: 'not_attempted' },
    };
    try {
      for (let attempt = 1; attempt <= CATALOG_PROVIDER_MAX_ATTEMPTS; attempt += 1) {
        let outcome: CatalogProviderOutcome;
        try {
          outcome = await provider.lookup(barcode, controller.signal);
        } catch {
          outcome = {
            status: 'error',
            error: { kind: 'protocol', retryable: false, statusCode: null, code: null },
          };
        }
        if (outcome.status !== 'error') return outcome;
        last = outcome;
        if (!outcome.error.retryable || controller.signal.aborted) {
          this.logProviderFailure(barcode, outcome, attempt);
          return outcome;
        }
        this.logger?.debug(
          {
            provider: provider.name,
            errorKind: outcome.error.kind,
            attempt,
            barcodeLength: barcode.length,
          },
          '商品目录第三方查询失败，准备重试',
        );
      }
      this.logProviderFailure(barcode, last, CATALOG_PROVIDER_MAX_ATTEMPTS);
      return last;
    } finally {
      clearTimeout(timer);
    }
  }

  /** 记录最终 provider 失败；只写分类、状态码与条码长度，不写密钥与完整 URL。 */
  private logProviderFailure(
    barcode: string,
    outcome: Extract<CatalogProviderOutcome, { status: 'error' }>,
    attempt: number,
  ): void {
    this.logger?.warn(
      {
        provider: this.provider?.name ?? 'unknown',
        errorKind: outcome.error.kind,
        statusCode: outcome.error.statusCode,
        attempt,
        barcodeLength: barcode.length,
      },
      '商品目录第三方查询失败',
    );
  }

  /** 读取未收录负缓存；过期行不参与降级，交由保留策略清理。 */
  private async hasNegativeCache(barcode: string): Promise<boolean> {
    const row = await this.uow.runSystem({ requestId: 'catalog.resolve.negative' }, async (tx) =>
      selectNegativeCache(tx, barcode, CATALOG_NEGATIVE_CACHE_SOURCE),
    );
    return row !== null && row.expires_at.getTime() > this.now().getTime();
  }

  /** 写入 7 天未收录负缓存。 */
  private async writeNegativeCache(barcode: string): Promise<void> {
    const fetchedAt = this.now();
    const expiresAt = new Date(fetchedAt.getTime() + CATALOG_NEGATIVE_CACHE_TTL_MS);
    await this.uow.runSystem({ requestId: 'catalog.resolve.negative' }, async (tx) =>
      upsertNegativeCache(tx, {
        barcode,
        source: CATALOG_NEGATIVE_CACHE_SOURCE,
        payload: { status: 'miss' },
        fetchedAt,
        expiresAt,
      }),
    );
  }

  /**
   * 写入或整条覆盖第三方永久正缓存，并清理同条码负缓存。
   *
   * @param barcode 条码。
   * @param product provider 归一后的商品字段。
   * @returns 写入后的数据库行（含聚合条码）。
   */
  private async writeThirdPartyCache(
    barcode: string,
    product: CatalogProviderProduct,
  ): Promise<CatalogProductRow> {
    const fetchedAt = this.now();
    return this.uow.runSystem({ requestId: 'catalog.resolve.cache' }, async (tx) => {
      const productId = await upsertThirdPartyProduct(tx, {
        sourceRef: showApiSourceRef(barcode),
        barcode,
        name: product.name,
        brand: product.brand,
        manufacturer: product.manufacturer,
        description: product.description,
        category: product.category,
        specs: product.specs,
        sourceImageUrl: product.imageUrl,
        sourceImageFetchedAt: product.imageUrl === null ? null : fetchedAt,
      });
      await deleteNegativeCache(tx, [barcode], CATALOG_NEGATIVE_CACHE_SOURCE);
      const stored = await selectProductById(tx, productId);
      if (stored === null) throw new Error('第三方商品缓存写入后读取失败');
      return stored;
    });
  }

  /** 图片 URL 缺失/过期时在同一逻辑查询内刷新；失败保留旧行。 */
  private async refreshThirdPartyCache(
    barcode: string,
    fallbackRow: CatalogProductRow,
  ): Promise<CatalogProductRow> {
    const outcome = await this.lookupProvider(barcode);
    if (outcome.status !== 'hit') return fallbackRow;
    return this.writeThirdPartyCache(barcode, outcome.product);
  }

  /** 构造命中结果（不暴露内部源图字段）。 */
  private hit(row: CatalogProductRow, format: BarcodeFormat, barcode: string): ResolveResult {
    return {
      barcode,
      format,
      status: 'hit',
      product: toCatalogProduct(row),
      fallback: null,
      message: null,
    };
  }

  /** 构造未收录结果。 */
  private miss(format: BarcodeFormat, barcode: string): ResolveResult {
    return {
      barcode,
      format,
      status: 'miss',
      product: null,
      fallback: 'manual',
      message: MESSAGE_CATALOG_MISS,
    };
  }

  /** 构造降级结果。 */
  private unavailable(format: BarcodeFormat, barcode: string, message: string): ResolveResult {
    return {
      barcode,
      format,
      status: 'unavailable',
      product: null,
      fallback: 'manual',
      message,
    };
  }

  /** 读取商品（跨家庭返回 404）。 */
  private async loadProduct(scope: FamilyScope, productId: string): Promise<CatalogProduct> {
    const row = await this.uow.run(scope, { requestId: 'catalog.product.read' }, async (tx) =>
      selectProductById(tx, productId),
    );
    if (row === null || (row.scope === 'family' && row.family_id !== scope.familyId)) {
      throw catalogProductNotFound();
    }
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
