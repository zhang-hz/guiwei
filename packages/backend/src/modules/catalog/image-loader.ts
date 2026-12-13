/**
 * 商品图 HTTP 下载器：SSRF 防护、重定向逐跳校验、超时/大小限制与魔数白名单。
 *
 * 职责：实现 {@link CatalogImageLoader}，把第三方缓存中的源图取回为受限字节流，并归一 MIME；
 * 供商品图准备路径注入，保证目录服务不直接依赖网络实现。
 *
 * 边界：
 * - 只下载图片，不做媒体归档、不写数据库、不调用 ShowAPI；
 * - 只接受 http/https；DNS 解析后检查全部地址，拒绝私网、回环、链路本地、云元数据与保留地址；
 * - 重定向最多 3 跳，每一跳重新解析并校验地址；不跟随非 http(s) 目标；
 * - 单次总超时 ≤5s，响应体 ≤10 MiB；按字节流累计，超限立即中止；
 * - 只接受 JPEG/PNG/WebP/AVIF，拒绝 SVG/HTML/HEIC 与声明不一致的内容；
 * - 错误与日志不包含完整源图 URL、appKey 或响应正文。
 *
 * 依赖方向：Node 标准库 + media 的纯函数 `sniffImageFormat`（格式判定的单一事实源）；
 * 不依赖媒体 service、存储、UoW 或路由层。URL 地址校验与 fetch 实现均可注入，便于隔离测试。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §7.8；
 * `docs/architecture/backend/media-and-models.md` §5.1。
 *
 * 维护归属：平台域后端（backend-platform）。
 */
import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';

import { sniffImageFormat } from '../media/image-sniff.js';

import {
  CatalogImageError,
  type CatalogImageLoader,
  type CatalogImageMime,
  type LoadedCatalogImage,
} from './image-importer.js';

/** 响应体上限：10 MiB。 */
export const CATALOG_IMAGE_MAX_BYTES = 10 * 1024 * 1024;

/** 单次下载总超时（毫秒）。 */
export const CATALOG_IMAGE_TIMEOUT_MS = 5_000;

/** 允许跟随的重定向跳数。 */
export const CATALOG_IMAGE_MAX_REDIRECTS = 3;

/** fetch 的最小形态（测试注入本地实现，不访问外网）。 */
export type CatalogImageFetch = (input: string, init?: RequestInit) => Promise<Response>;

/** 主机名 → 全部解析地址（测试注入确定性结果）。 */
export type CatalogImageResolveHost = (hostname: string) => Promise<readonly string[]>;

/** 下载器构造选项。 */
export interface HttpCatalogImageLoaderOptions {
  /** fetch 实现；缺省使用全局 fetch。 */
  readonly fetchImpl?: CatalogImageFetch;
  /** DNS 解析实现；缺省使用系统解析器。 */
  readonly resolveHost?: CatalogImageResolveHost;
  /** 总超时（毫秒）；只能收紧，不得超过 {@link CATALOG_IMAGE_TIMEOUT_MS}。 */
  readonly timeoutMs?: number;
  /** 响应体上限（字节）；只能收紧，不得超过 {@link CATALOG_IMAGE_MAX_BYTES}。 */
  readonly maxBytes?: number;
  /** 最大重定向跳数；只能收紧，不得超过 {@link CATALOG_IMAGE_MAX_REDIRECTS}。 */
  readonly maxRedirects?: number;
}

/** 需要拒绝的 IPv4 网段（含私网、回环、链路本地、元数据、文档与保留段）。 */
const BLOCKED_IPV4_SUBNETS: readonly (readonly [string, number])[] = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
];

/** 需要拒绝的 IPv6 网段（含未指定、回环、ULA、链路本地、站点本地、多播、文档与转换前缀）。 */
const BLOCKED_IPV6_SUBNETS: readonly (readonly [string, number])[] = [
  ['::', 96],
  ['64:ff9b::', 96],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['fc00::', 7],
  ['fe80::', 10],
  ['fec0::', 10],
  ['ff00::', 8],
];

/** 地址黑名单（模块级构建一次；BlockList 对 IPv4-mapped IPv6 会按 IPv4 规则判定）。 */
const BLOCKED_ADDRESSES = createBlockedAddressList();

/** 构建拒绝网段表。 */
function createBlockedAddressList(): BlockList {
  const list = new BlockList();
  for (const [network, prefix] of BLOCKED_IPV4_SUBNETS) {
    list.addSubnet(network, prefix, 'ipv4');
  }
  for (const [network, prefix] of BLOCKED_IPV6_SUBNETS) {
    list.addSubnet(network, prefix, 'ipv6');
  }
  return list;
}

/**
 * 判断解析地址是否落在禁止访问的网段。
 *
 * @param address IPv4 或 IPv6 字面量。
 * @returns 命中私网/回环/链路本地/元数据/保留网段或无法解析时为 true。
 */
export function isBlockedCatalogImageAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) {
    return BLOCKED_ADDRESSES.check(address, 'ipv4');
  }
  if (family === 6) {
    return BLOCKED_ADDRESSES.check(address, 'ipv6');
  }
  return true;
}

/** 文件头 → MIME（只保留白名单格式）。 */
function mimeForFormat(format: ReturnType<typeof sniffImageFormat>): CatalogImageMime | null {
  switch (format) {
    case 'jpeg':
      return 'image/jpeg';
    case 'png':
      return 'image/png';
    case 'webp':
      return 'image/webp';
    case 'avif':
      return 'image/avif';
    default:
      return null;
  }
}

/** 带超时的地址解析；DNS 卡住时也必须受总超时约束。 */
async function resolveWithSignal(
  resolver: CatalogImageResolveHost,
  hostname: string,
  signal: AbortSignal,
): Promise<readonly string[]> {
  if (signal.aborted) {
    throw new CatalogImageError('timeout', '商品图下载超时');
  }
  return new Promise<readonly string[]>((resolve, reject) => {
    const onAbort = (): void => {
      reject(new CatalogImageError('timeout', '商品图下载超时'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
    resolver(hostname).then(
      (addresses) => {
        signal.removeEventListener('abort', onAbort);
        resolve(addresses);
      },
      (error: unknown) => {
        signal.removeEventListener('abort', onAbort);
        reject(error);
      },
    );
  });
}

/** 判定 3xx 是否属于需要跟随的重定向状态。 */
function isRedirectStatus(status: number): boolean {
  return status === 301 || status === 302 || status === 303 || status === 307 || status === 308;
}

/** 释放重定向/错误响应体，避免占用连接。 */
async function discardBody(response: Response): Promise<void> {
  try {
    await response.body?.cancel();
  } catch {
    // 响应体已关闭或不可取消：忽略即可，不掩盖原始错误。
  }
}

/** 商品图 HTTP 下载器。 */
export class HttpCatalogImageLoader implements CatalogImageLoader {
  private readonly fetchImpl: CatalogImageFetch;
  private readonly resolveHost: CatalogImageResolveHost;
  private readonly timeoutMs: number;
  private readonly maxBytes: number;
  private readonly maxRedirects: number;

  /**
   * @param options fetch/DNS 注入与限制覆盖；缺省使用系统实现与文档规定上限。
   */
  public constructor(options: HttpCatalogImageLoaderOptions = {}) {
    this.fetchImpl = options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
    this.resolveHost =
      options.resolveHost ??
      (async (hostname) => {
        const records = await lookup(hostname, { all: true, verbatim: true });
        return records.map((record) => record.address);
      });
    // 覆盖值只能收紧安全上限；非法值回落默认值，调用方不能把超时/大小/跳数放开到契约之外。
    const timeoutMs = options.timeoutMs;
    this.timeoutMs =
      timeoutMs !== undefined && Number.isFinite(timeoutMs) && timeoutMs > 0
        ? Math.min(timeoutMs, CATALOG_IMAGE_TIMEOUT_MS)
        : CATALOG_IMAGE_TIMEOUT_MS;
    const maxBytes = options.maxBytes;
    this.maxBytes =
      maxBytes !== undefined && Number.isFinite(maxBytes) && maxBytes > 0
        ? Math.min(Math.floor(maxBytes), CATALOG_IMAGE_MAX_BYTES)
        : CATALOG_IMAGE_MAX_BYTES;
    const maxRedirects = options.maxRedirects;
    this.maxRedirects =
      maxRedirects !== undefined && Number.isInteger(maxRedirects) && maxRedirects >= 0
        ? Math.min(maxRedirects, CATALOG_IMAGE_MAX_REDIRECTS)
        : CATALOG_IMAGE_MAX_REDIRECTS;
  }

  /**
   * 下载并校验一张源图。
   *
   * @param sourceUrl 源图地址（必须是 http/https）。
   * @returns 字节、归一 MIME 与 sha256（供归档/内容寻址使用）。
   * @throws {@link CatalogImageError} 地址/目标/重定向/超时/大小/格式失败。
   */
  public async load(sourceUrl: string): Promise<LoadedCatalogImage> {
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, this.timeoutMs);
    try {
      let current = this.parseSourceUrl(sourceUrl);
      let redirects = 0;
      while (true) {
        await this.assertAddressAllowed(current, controller.signal);
        let response: Response;
        try {
          response = await this.fetchImpl(current.toString(), {
            method: 'GET',
            redirect: 'manual',
            signal: controller.signal,
            headers: { accept: 'image/avif,image/webp,image/png,image/jpeg' },
          });
        } catch (error: unknown) {
          throw this.normalizeFailure(error, timedOut);
        }
        if (isRedirectStatus(response.status)) {
          if (redirects >= this.maxRedirects) {
            await discardBody(response);
            throw new CatalogImageError('too_many_redirects', '商品图重定向次数过多');
          }
          redirects += 1;
          const location = response.headers.get('location');
          await discardBody(response);
          if (location === null || location.trim().length === 0) {
            throw new CatalogImageError('invalid_url', '商品图重定向缺少目标地址');
          }
          let next: URL;
          try {
            next = new URL(location, current);
          } catch {
            throw new CatalogImageError('invalid_url', '商品图重定向目标无效');
          }
          current = this.parseSourceUrl(next.toString());
          continue;
        }
        if (response.status !== 200) {
          await discardBody(response);
          throw new CatalogImageError('http_status', '商品图源站返回失败状态', {
            httpStatus: response.status,
          });
        }
        const declaredLength = response.headers.get('content-length');
        if (declaredLength !== null) {
          const length = Number.parseInt(declaredLength, 10);
          if (Number.isFinite(length) && length > this.maxBytes) {
            await discardBody(response);
            throw new CatalogImageError('too_large', '商品图超过大小限制');
          }
        }
        const bytes = await this.readBody(response);
        const mime = this.validateImage(bytes, response.headers.get('content-type'), current);
        return { bytes, mime };
      }
    } catch (error: unknown) {
      if (error instanceof CatalogImageError) {
        throw error;
      }
      throw this.normalizeFailure(error, timedOut);
    } finally {
      clearTimeout(timer);
    }
  }

  /** 解析并校验协议/凭据/主机名。 */
  private parseSourceUrl(raw: string): URL {
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      throw new CatalogImageError('invalid_url', '商品图地址无效');
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      throw new CatalogImageError('invalid_url', '商品图地址只允许 http/https');
    }
    if (url.username.length > 0 || url.password.length > 0) {
      throw new CatalogImageError('invalid_url', '商品图地址不能包含凭据');
    }
    if (url.hostname.length === 0) {
      throw new CatalogImageError('invalid_url', '商品图地址缺少主机名');
    }
    return url;
  }

  /** 解析全部地址并拒绝任一命中禁止网段的目标；失败即中止，不向后端发起请求。 */
  private async assertAddressAllowed(url: URL, signal: AbortSignal): Promise<void> {
    const hostname = stripIpv6Brackets(url.hostname).toLowerCase();
    if (hostname.length === 0) {
      throw new CatalogImageError('invalid_url', '商品图地址缺少主机名');
    }
    if (hostname === 'localhost' || hostname.endsWith('.localhost')) {
      throw new CatalogImageError('blocked_target', '商品图地址不可访问');
    }
    if (isIP(hostname) !== 0) {
      if (isBlockedCatalogImageAddress(hostname)) {
        throw new CatalogImageError('blocked_target', '商品图地址不可访问');
      }
      return;
    }
    let addresses: readonly string[];
    try {
      addresses = await resolveWithSignal(this.resolveHost, hostname, signal);
    } catch (error: unknown) {
      if (error instanceof CatalogImageError) throw error;
      throw new CatalogImageError('dns_failure', '商品图地址无法解析');
    }
    if (addresses.length === 0) {
      throw new CatalogImageError('dns_failure', '商品图地址无法解析');
    }
    for (const address of addresses) {
      if (isIP(address) === 0) {
        throw new CatalogImageError('dns_failure', '商品图地址无法解析');
      }
      if (isBlockedCatalogImageAddress(address)) {
        throw new CatalogImageError('blocked_target', '商品图地址不可访问');
      }
    }
  }

  /** 读取响应体并累计大小；超过上限立即取消流。 */
  private async readBody(response: Response): Promise<Buffer> {
    const body = response.body;
    if (body === null) {
      throw new CatalogImageError('invalid_image', '商品图响应为空');
    }
    const reader = body.getReader();
    const chunks: Buffer[] = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value === undefined) continue;
        total += value.byteLength;
        if (total > this.maxBytes) {
          await reader.cancel().catch(() => undefined);
          throw new CatalogImageError('too_large', '商品图超过大小限制');
        }
        chunks.push(Buffer.from(value));
      }
    } finally {
      reader.releaseLock();
    }
    if (total === 0) {
      throw new CatalogImageError('invalid_image', '商品图响应为空');
    }
    return Buffer.concat(chunks, total);
  }

  /** 魔数 + Content-Type + URL 扩展名三重校验，返回归一 MIME。 */
  private validateImage(bytes: Buffer, contentType: string | null, url: URL): CatalogImageMime {
    const mime = mimeForFormat(sniffImageFormat(bytes.subarray(0, 64)));
    if (mime === null) {
      throw new CatalogImageError('unsupported_type', '商品图格式不支持');
    }
    this.assertContentType(contentType, mime);
    this.assertUrlExtension(url, mime);
    return mime;
  }

  /** 声明的 Content-Type 必须与魔数一致；仅允许省略或通用二进制类型。 */
  private assertContentType(header: string | null, detected: CatalogImageMime): void {
    if (header === null) return;
    const essence = header.split(';')[0]?.trim().toLowerCase() ?? '';
    if (essence.length === 0) return;
    if (essence === 'image/svg+xml' || essence.includes('svg')) {
      throw new CatalogImageError('unsupported_type', '商品图格式不支持');
    }
    if (essence === 'application/octet-stream' || essence === 'binary/octet-stream') {
      return;
    }
    const normalized = essence === 'image/jpg' ? 'image/jpeg' : essence;
    if (normalized !== detected) {
      throw new CatalogImageError('unsupported_type', '商品图类型与内容不一致');
    }
  }

  /** URL 路径扩展名不得与魔数冲突；显式拒绝 SVG/GIF/HEIC 扩展名。 */
  private assertUrlExtension(url: URL, detected: CatalogImageMime): void {
    const pathname = url.pathname.toLowerCase();
    const lastSegment = pathname.slice(pathname.lastIndexOf('/') + 1);
    const dot = lastSegment.lastIndexOf('.');
    if (dot <= 0 || dot === lastSegment.length - 1) return;
    const extension = lastSegment.slice(dot + 1);
    if (extension === 'svg' || extension === 'svgz' || extension === 'gif' || extension === 'heic' || extension === 'heif') {
      throw new CatalogImageError('unsupported_type', '商品图格式不支持');
    }
    const expected: Readonly<Record<string, string>> = {
      jpg: 'jpeg',
      jpeg: 'jpeg',
      png: 'png',
      webp: 'webp',
      avif: 'avif',
    };
    const expectedFormat = expected[extension];
    if (expectedFormat !== undefined && expectedFormat !== detected.replace('image/', '')) {
      throw new CatalogImageError('unsupported_type', '商品图扩展名与内容不一致');
    }
  }

  /** 把 fetch/流异常归一为稳定分类；不携带底层消息，避免 URL 泄漏。 */
  private normalizeFailure(error: unknown, timedOut: boolean): CatalogImageError {
    if (error instanceof CatalogImageError) {
      return error;
    }
    if (timedOut) {
      return new CatalogImageError('timeout', '商品图下载超时');
    }
    if (error instanceof Error && error.name === 'AbortError') {
      return new CatalogImageError('timeout', '商品图下载已中止');
    }
    return new CatalogImageError('network', '商品图下载失败');
  }
}

/** 去掉 URL.hostname 对 IPv6 字面量的方括号。 */
function stripIpv6Brackets(hostname: string): string {
  return hostname.startsWith('[') && hostname.endsWith(']') ? hostname.slice(1, -1) : hostname;
}

/**
 * 创建商品图 HTTP 下载器。
 *
 * @param options fetch/DNS 注入与限制覆盖。
 * @returns 可注入商品图导入器的下载端口。
 */
export function createHttpCatalogImageLoader(options: HttpCatalogImageLoaderOptions = {}): HttpCatalogImageLoader {
  return new HttpCatalogImageLoader(options);
}
