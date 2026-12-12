/**
 * 商品目录模块内部类型：数据库行映射、条码制式与查询/写入参数。
 *
 * 职责：把 `catalog_products`/`product_barcodes` 行映射为共享 `CatalogProduct` DTO（唯一对外契约
 * 来自 `@guiwei/shared`，本文件不定义第二套 DTO）；提供条码格式判定（EAN-8/13、UPC-A/E）。
 *
 * 权威文档：`data-and-api.md` §7.8、§4.5（catalog_products/product_barcodes）；`inventory-and-catalog.md` §7。
 *
 * 维护归属：平台域后端（backend-platform）。
 */
import type { CatalogProduct } from '@guiwei/shared';

/** `catalog_products` 查询行（含聚合条码）。 */
export interface CatalogProductRow {
  readonly id: string;
  readonly scope: 'system' | 'family' | 'third_party_cache';
  readonly family_id: string | null;
  readonly name: string;
  readonly brand: string | null;
  readonly category: string | null;
  readonly specs: unknown;
  readonly packaging: unknown;
  readonly color: string | null;
  readonly size_cm: unknown;
  readonly suggested_stock: string | number | null;
  readonly suggested_place: string | null;
  readonly tags: string[] | null;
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
