/**
 * 商品目录域后端模块入口（条码解析/商品列表/家庭商品/合并/第三方永久缓存与删除/商品图准备）。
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
  CATALOG_IMAGE_PREPARE_WARNINGS,
  createProductCatalogService,
  isCatalogDomainError,
  ProductCatalogService,
  type CatalogMeta,
  type CatalogResolveOptions,
  type FamilyProductPatch,
  type ProductCatalogServiceOptions,
  type ResolveResult,
} from './service.js';
export {
  CatalogImageError,
  createCatalogImageImporter,
  isCatalogImageError,
  type CatalogArchivedImage,
  type CatalogImageArchiveInput,
  type CatalogImageArchiver,
  type CatalogImageErrorKind,
  type CatalogImageImportRequest,
  type CatalogImageImporter,
  type CatalogImageImporterOptions,
  type CatalogImageLoader,
  type CatalogImageMime,
  type LoadedCatalogImage,
} from './image-importer.js';
export {
  CATALOG_IMAGE_MAX_BYTES,
  CATALOG_IMAGE_MAX_REDIRECTS,
  CATALOG_IMAGE_TIMEOUT_MS,
  createHttpCatalogImageLoader,
  HttpCatalogImageLoader,
  isBlockedCatalogImageAddress,
  type CatalogImageFetch,
  type CatalogImageResolveHost,
  type HttpCatalogImageLoaderOptions,
} from './image-loader.js';
export {
  decodeCatalogCursor,
  deleteNegativeCache,
  deleteThirdPartyProductRow,
  encodeCatalogCursor,
  insertCatalogAudit,
  listProducts,
  lockThirdPartyProduct,
  selectNegativeCache,
  selectProductByBarcode,
  selectProductById,
  selectThirdPartyProductBySourceRef,
  upsertNegativeCache,
  upsertThirdPartyProduct,
} from './repository.js';
export {
  createShowApiCatalogProvider,
  ShowApiCatalogProvider,
  SHOWAPI_ATTEMPT_TIMEOUT_MS,
  SHOWAPI_PROVIDER_NAME,
  SHOWAPI_SOURCE_PREFIX,
  showApiSourceRef,
  type CatalogFetch,
  type CatalogProvider,
  type CatalogProviderError,
  type CatalogProviderErrorKind,
  type CatalogProviderOutcome,
  type CatalogProviderProduct,
  type ShowApiCatalogProviderOptions,
} from './showapi-provider.js';
export {
  detectBarcodeFormat,
  toCatalogProduct,
  type BarcodeFormat,
  type CatalogListQuery,
  type CatalogProductRow,
  type FamilyProductFields,
  type NegativeCacheRow,
  type ThirdPartyProductFields,
} from './types.js';
