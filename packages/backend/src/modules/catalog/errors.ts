/**
 * 商品目录领域错误：404/409（版本冲突/条码冲突）与 422，映射为共享错误码的 Problem+JSON。
 */
import { ERROR_CATALOG, type ErrorCode } from '@guiwei/shared';

/**
 * 领域错误；`extension` 由 API 错误处理器透出到 Problem（如 `currentVersion`）。
 */
export class CatalogDomainError extends Error {
  public readonly code: ErrorCode;
  public readonly statusCode: number;
  public readonly detail: string;
  public readonly extension: Readonly<Record<string, unknown>>;

  public constructor(
    code: ErrorCode,
    detail: string,
    extension: Readonly<Record<string, unknown>> = {},
  ) {
    super(`${code}: ${detail}`);
    this.name = 'CatalogDomainError';
    this.code = code;
    this.statusCode = ERROR_CATALOG[code].httpStatus;
    this.detail = detail;
    this.extension = extension;
  }
}

/** 商品不存在（跨家庭/不存在统一 404）。 */
export function catalogProductNotFound(): CatalogDomainError {
  return new CatalogDomainError('NOT_FOUND', '商品不存在');
}

/** 版本冲突（If-Match 不一致；携带当前版本供前端重载）。 */
export function catalogVersionConflict(currentVersion: number | undefined): CatalogDomainError {
  return new CatalogDomainError('CONFLICT', '商品已被修改，请刷新后重试', {
    currentVersion: currentVersion ?? null,
  });
}

/** 家庭内条码冲突（同一家庭同一 active 商品仅允许一条该条码）。 */
export function catalogBarcodeConflict(barcode: string): CatalogDomainError {
  return new CatalogDomainError('CONFLICT', `条码 ${barcode} 已被本家庭其他商品占用`);
}

/** 合并目标非法（自身/状态不允许）。 */
export function catalogMergeConflict(detail: string): CatalogDomainError {
  return new CatalogDomainError('CONFLICT', detail);
}

/** 请求字段非法（例如尺寸/条码组合）。 */
export function catalogInvalidInput(detail: string): CatalogDomainError {
  return new CatalogDomainError('VALIDATION_FAILED', detail);
}
