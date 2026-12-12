/**
 * 商品目录域后端模块入口（P3k P0 范围：条码解析/商品列表/家庭商品/合并）。
 *
 * 权威文档：`data-and-api.md` §7.8；`inventory-and-catalog.md` §7；ADR-142。
 */
export {
  CatalogDomainError,
  catalogBarcodeConflict,
  catalogInvalidInput,
  catalogMergeConflict,
  catalogProductNotFound,
  catalogVersionConflict,
} from './errors.js';
export {
  createProductCatalogService,
  isCatalogDomainError,
  ProductCatalogService,
  type CatalogMeta,
  type FamilyProductPatch,
  type ProductCatalogServiceOptions,
  type ResolveResult,
} from './service.js';
export {
  decodeCatalogCursor,
  encodeCatalogCursor,
  insertCatalogAudit,
  listProducts,
  selectProductByBarcode,
  selectProductById,
} from './repository.js';
export {
  detectBarcodeFormat,
  toCatalogProduct,
  type BarcodeFormat,
  type CatalogListQuery,
  type CatalogProductRow,
  type FamilyProductFields,
} from './types.js';
