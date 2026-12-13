/**
 * 商品目录模块内部类型：数据库行映射、条码制式与查询/写入参数。
 *
 * 职责：把 `catalog_products`/`product_barcodes` 行映射为共享 `CatalogProduct` DTO（唯一对外契约
 * 来自 `@guiwei/shared`，本文件不定义第二套 DTO）；提供条码格式判定（EAN-8/13、UPC-A/E）；
 * 承载第三方正缓存 upsert 与负缓存读写所需的内部字段。
 *
 * 边界：`source_image_url`/`source_image_fetched_at` 只在本模块与商品图准备路径内使用，
 * 不进入 `CatalogProduct` DTO；本文件不实现第三方 HTTP 协议。
 *
 * 权威文档：`data-and-api.md` §7.8、§4.5（catalog_products/product_barcodes）；`inventory-and-catalog.md` §7。
 *
 * 维护归属：平台域后端（backend-platform）。
 */
import type { CatalogProduct } from '@guiwei/shared';

/** `catalog_products` 查询行（含聚合条码与服务端内部源图字段）。 */
export interface CatalogProductRow {
  readonly id: string;
  readonly scope: 'system' | 'family' | 'third_party_cache';
  readonly family_id: string | null;
  readonly name: string;
  readonly brand: string | null;
  readonly manufacturer: string | null;
  readonly description: string | null;
  readonly category: string | null;
  readonly specs: unknown;
  readonly packaging: unknown;
  readonly color: string | null;
  readonly size_cm: unknown;
  readonly suggested_stock: string | number | null;
  readonly suggested_place: string | null;
  readonly tags: string[] | null;
  readonly source_ref: string | null;
  readonly source_image_url: string | null;
  readonly source_image_fetched_at: Date | null;
  readonly status: 'active' | 'deprecated' | 'merged';
  readonly merged_into_id: string | null;
  readonly version: number;
  readonly barcodes: string[] | null;
}

/** 规格条目（与共享 CatalogProduct.specs 同形）。 */
export interface CatalogSpec {
  readonly label: string;
  readonly value: string;
}

/** 条码制式。 */
export type BarcodeFormat = 'ean13' | 'ean8' | 'upca' | 'upce';

/**
 * 判定条码制式（长度为主，UPC-E 以 8 位且前导 0/1 近似判定）。
 *
 * @param barcode 8–14 位数字条码（已在 schema/调用侧校验）。
 * @returns 共享 `ResolveResponse.format` 取值。
 */
export function detectBarcodeFormat(barcode: string): BarcodeFormat {
  if (barcode.length >= 13) return 'ean13';
  if (barcode.length === 12) return 'upca';
  if (barcode.length === 8) return barcode.startsWith('0') || barcode.startsWith('1') ? 'upce' : 'ean8';
  return 'ean13';
}

/** jsonb 规格 → 共享规格数组（防御非数组/脏数据）。 */
function toSpecs(value: unknown): CatalogSpec[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((entry): entry is { label?: unknown; value?: unknown } => typeof entry === 'object' && entry !== null)
    .map((entry) => ({ label: String(entry.label ?? ''), value: String(entry.value ?? '') }))
    .filter((entry) => entry.label.length > 0);
}

/** jsonb 尺寸 → 三元数组或 null。 */
function toSizeCm(value: unknown): [number, number, number] | null {
  if (!Array.isArray(value) || value.length !== 3) return null;
  const numbers = value.map((entry) => (typeof entry === 'number' ? entry : Number.NaN));
  return numbers.every((entry) => Number.isFinite(entry)) ? (numbers as [number, number, number]) : null;
}

/**
 * 把 `catalog_products` 行映射为共享 DTO。
 *
 * @param row 数据库行（含 barcodes 聚合）。
 * @returns 共享 `CatalogProduct`。
 */
export function toCatalogProduct(row: CatalogProductRow): CatalogProduct {
  return {
    id: row.id,
    scope: row.scope,
    name: row.name,
    brand: row.brand,
    manufacturer: row.manufacturer,
    description: row.description,
    category: row.category,
    specs: toSpecs(row.specs),
    packaging: (row.packaging ?? null) as CatalogProduct['packaging'],
    color: row.color,
    sizeCm: toSizeCm(row.size_cm),
    suggestedStock:
      row.suggested_stock === null ? null : typeof row.suggested_stock === 'number' ? row.suggested_stock : Number(row.suggested_stock),
    suggestedPlace: row.suggested_place,
    tags: row.tags ?? [],
    barcodes: row.barcodes ?? [],
    status: row.status,
    mergedIntoId: row.merged_into_id,
    version: row.version,
  };
}

/** 商品列表查询参数。 */
export interface CatalogListQuery {
  readonly scope?: 'system' | 'family' | 'third_party_cache' | undefined;
  readonly q?: string | undefined;
  readonly cursor?: string | undefined;
  readonly limit: number;
}

/** 家庭商品写入字段（来自共享 FamilyProductRequest，已通过 Zod 校验）。 */
export interface FamilyProductFields {
  readonly name: string;
  readonly brand?: string | null | undefined;
  readonly manufacturer?: string | null | undefined;
  readonly description?: string | null | undefined;
  readonly category?: string | null | undefined;
  readonly specs?: readonly CatalogSpec[] | undefined;
  readonly packaging?: unknown;
  readonly color?: string | null | undefined;
  readonly sizeCm?: readonly [number, number, number] | null | undefined;
  readonly suggestedStock?: number | null | undefined;
  readonly suggestedPlace?: string | null | undefined;
  readonly tags?: readonly string[] | undefined;
  readonly barcode?: string | null | undefined;
}

/** 第三方正缓存写入字段（已完成 provider 归一，不含源图下载结果）。 */
export interface ThirdPartyProductFields {
  /** 来源键，固定为 `showapi:<barcode>`。 */
  readonly sourceRef: string;
  /** 条码（写入 `product_barcodes`）。 */
  readonly barcode: string;
  readonly name: string;
  readonly brand: string | null;
  readonly manufacturer: string | null;
  readonly description: string | null;
  readonly category: string | null;
  readonly specs: readonly CatalogSpec[];
  /** 服务端内部源图地址；不进入客户端 DTO。 */
  readonly sourceImageUrl: string | null;
  /** 源图 URL 取得时间；无图时为 null。 */
  readonly sourceImageFetchedAt: Date | null;
}

/** 未收录负缓存行（`catalog_lookup_cache`）。 */
export interface NegativeCacheRow {
  readonly payload: unknown;
  readonly expires_at: Date;
}
