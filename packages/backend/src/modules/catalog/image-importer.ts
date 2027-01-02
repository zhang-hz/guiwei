/**
 * 商品图导入端口：把第三方缓存中的源图下载并归档为物品照片。
 *
 * 职责：定义商品目录服务消费的 `CatalogImageImporter`，以及下载与归档两个可替换端口；
 * `createCatalogImageImporter` 只负责把「校验后的字节」交给归档端口，不关心 HTTP 细节与媒体实现。
 *
 * 边界：
 * - 本文件不做网络 I/O、不读写数据库、不依赖媒体服务实现；
 * - 下载端口负责协议/地址/大小/超时/魔数校验，归档端口负责生成已提交 `files` 行与派生任务；
 * - 错误对象只含稳定分类，不携带源图 URL、appKey 或响应正文，避免进入日志与客户端。
 *
 * 依赖方向：只依赖 `@guiwei/backend` 内部的家庭作用域类型；API 组合根与单元测试分别注入具体实现。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §7.8；
 * `docs/architecture/backend/media-and-models.md` §5.1。
 *
 * 维护归属：平台域后端（backend-platform）。
 */
import type { FamilyScope } from '../../db/scope.js';

/** 商品图允许的 MIME（与上传白名单一致；SVG/HTML/HEIC 不在其中）。 */
export type CatalogImageMime = 'image/jpeg' | 'image/png' | 'image/webp' | 'image/avif';

/** 下载并完成魔数校验后的图片字节。 */
export interface LoadedCatalogImage {
  /** 完整图片字节；大小上限由下载端口保证。 */
  readonly bytes: Buffer;
  /** 由文件头归一出的 MIME，而不是响应声明的 Content-Type。 */
  readonly mime: CatalogImageMime;
}

/** 商品图下载端口。 */
export interface CatalogImageLoader {
  /**
   * 下载并校验一张源图。
   *
   * @param sourceUrl 第三方缓存中的源图地址（只允许 http/https）。
   * @returns 校验通过的字节与 MIME。
   * @throws {@link CatalogImageError} 地址非法、目标被 SSRF 策略拒绝、超时、超限、HTTP 失败或格式不支持。
   */
  load(sourceUrl: string): Promise<LoadedCatalogImage>;
}

/** 商品图归档入参；只包含已校验的字节与展示用文件名。 */
export interface CatalogImageArchiveInput {
  /** 已通过下载端口校验的图片字节。 */
  readonly bytes: Buffer;
  /** 由文件头归一出的 MIME。 */
  readonly mime: CatalogImageMime;
  /** 归档后的原始文件名（仅展示/审计；不得包含源图 URL）。 */
  readonly fileName: string;
  /**
   * 来源标记；条码商品图必须原样归档为 `catalog_barcode`。
   *
   * @remarks 媒体服务据此跳过 WebP 规范化并写入条码排除证据。
   */
  readonly source: 'catalog_barcode';
  /** 关联请求 ID（上传审计使用）。 */
  readonly requestId: string;
}

/** 已归档的商品图。 */
export interface CatalogArchivedImage {
  /** 已提交文件 ID（同家庭内容寻址复用）。 */
  readonly fileId: string;
  /** 图片像素宽度。 */
  readonly width: number;
  /** 图片像素高度。 */
  readonly height: number;
}

/** 商品图归档端口（由 API 组合根用媒体上传服务实现）。 */
export interface CatalogImageArchiver {
  /**
   * 把图片字节归档为 `item_photo` 已提交文件并排队缩略图任务。
   *
   * @param scope 家庭作用域（文件归属与去重范围）。
   * @param input 已校验字节、MIME、文件名与请求 ID。
   * @returns 已提交文件 ID 与像素尺寸。
   * @throws 媒体配额/格式/存储失败；由调用方映射为可读 warning。
   */
  archive(scope: FamilyScope, input: CatalogImageArchiveInput): Promise<CatalogArchivedImage>;
}

/** 商品图导入请求。 */
export interface CatalogImageImportRequest {
  /** 第三方缓存中的源图地址；只在下游使用，不进入日志与响应。 */
  readonly sourceUrl: string;
  /** 关联请求 ID（上传审计使用）。 */
  readonly requestId: string;
}

/** 商品图导入端口（商品目录服务唯一依赖）。 */
export interface CatalogImageImporter {
  /**
   * 下载并归档一张商品图。
   *
   * @param scope 家庭作用域。
   * @param request 源图地址与请求 ID。
   * @returns 已提交文件 ID 与像素尺寸。
   * @throws {@link CatalogImageError} 下载、校验或归档失败；商品目录服务会降级为 warning。
   */
  importImage(scope: FamilyScope, request: CatalogImageImportRequest): Promise<CatalogArchivedImage>;
}

/** 商品图导入失败分类（稳定枚举；不等于客户端错误码）。 */
export type CatalogImageErrorKind =
  | 'invalid_url'
  | 'blocked_target'
  | 'dns_failure'
  | 'too_many_redirects'
  | 'timeout'
  | 'network'
  | 'http_status'
  | 'too_large'
  | 'unsupported_type'
  | 'invalid_image'
  | 'archive_failed';

/** 商品图导入错误：只保留分类与可选 HTTP 状态，不携带 URL/正文。 */
export class CatalogImageError extends Error {
  /** 失败分类。 */
  public readonly kind: CatalogImageErrorKind;
  /** 非 200 响应的 HTTP 状态码；未收到响应时为 null。 */
  public readonly httpStatus: number | null;

  /**
   * @param kind 失败分类。
   * @param message 可读原因（不得包含源图 URL）。
   * @param options HTTP 状态码与底层原因（底层原因不写日志、不回显）。
   */
  public constructor(
    kind: CatalogImageErrorKind,
    message: string,
    options: { readonly httpStatus?: number | null; readonly cause?: unknown } = {},
  ) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'CatalogImageError';
    this.kind = kind;
    this.httpStatus = options.httpStatus ?? null;
  }
}

/**
 * 判断是否为商品图导入错误。
 *
 * @param value 任意异常值。
 * @returns 是 {@link CatalogImageError} 时为 true。
 */
export function isCatalogImageError(value: unknown): value is CatalogImageError {
  return value instanceof CatalogImageError;
}

/** 商品图导入器构造选项。 */
export interface CatalogImageImporterOptions {
  /** 下载与字节校验端口。 */
  readonly loader: CatalogImageLoader;
  /** 媒体归档端口。 */
  readonly archiver: CatalogImageArchiver;
}

/** MIME → 归档文件名扩展名（仅展示，不参与路径）。 */
const FILE_EXTENSION: Readonly<Record<CatalogImageMime, string>> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/avif': 'avif',
};

/**
 * 组装商品图导入器。
 *
 * @param options 下载与归档端口。
 * @returns 商品目录服务可注入的导入器。
 *
 * @remarks 归档阶段抛出的异常统一归一为 `archive_failed`，避免媒体错误分类泄漏到目录契约；
 * 下载端口抛出的 {@link CatalogImageError} 原样保留，便于服务层生成可读 warning。
 */
export function createCatalogImageImporter(options: CatalogImageImporterOptions): CatalogImageImporter {
  return {
    async importImage(scope, request) {
      const loaded = await options.loader.load(request.sourceUrl);
      try {
        return await options.archiver.archive(scope, {
          bytes: loaded.bytes,
          mime: loaded.mime,
          fileName: `product-image.${FILE_EXTENSION[loaded.mime]}`,
          source: 'catalog_barcode',
          requestId: request.requestId,
        });
      } catch (error: unknown) {
        if (isCatalogImageError(error)) {
          throw error;
        }
        throw new CatalogImageError('archive_failed', '商品图归档失败', { cause: error });
      }
    },
  };
}
