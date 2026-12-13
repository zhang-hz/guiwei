/**
 * ShowAPI 66-22 商品条码 provider：把外部条码结果归一为目录内部字段。
 *
 * 职责：构造 `POST <CATALOG_BASE_URL>?appKey=...`（表单 `code=<barcode>`），解析 `showapi_res_code` /
 * `showapi_res_body.ret_code`，输出命中、未收录或可分类的错误；暴露稳定的 `CatalogProvider` 端口供
 * 商品目录服务注入。
 *
 * 边界：
 * - 只做单次 HTTP 尝试与结果分类；是否重试由 `ProductCatalogService` 按 `retryable` 决定；
 * - 只返回商品公共字段与内部 `imageUrl`，不读写数据库、不下载图片；
 * - 不记录/抛出 appKey、完整请求 URL 或源图 URL；错误对象只含分类、HTTP 状态与外部业务码。
 *
 * 依赖方向：本文件只依赖 `types.ts` 与 Node 标准库（全局 `fetch`/`AbortSignal`），
 * 不依赖 service/repository/API 层；上层通过 `CatalogProvider` 端口消费。
 *
 * 关键不变量：
 * - `ret_code` 非 `"0"` 是业务未收录（返回 `miss`，可写负缓存），不是网络错误；
 * - 网络、超时与 5xx 标记 `retryable=true`；429、其它 4xx、非法响应与外部系统码非零标记不可重试；
 * - 命中结果必须有非空名称；无名称的成功响应按非法响应处理，避免把 provider 故障写成负缓存。
 */

import type { CatalogSpec } from './types.js';

/** provider 在目录域内的稳定标识。 */
export const SHOWAPI_PROVIDER_NAME = 'showapi';

/** 第三方正缓存来源键前缀；完整值固定为 `showapi:<barcode>`。 */
export const SHOWAPI_SOURCE_PREFIX = 'showapi:';

/** 单次 HTTP 尝试的缺省超时（毫秒）；连接超时约 1s，总预算由商品目录服务控制。 */
export const SHOWAPI_ATTEMPT_TIMEOUT_MS = 2_500;

/**
 * provider 使用的最小 fetch 形态。
 *
 * @remarks 与全局 `fetch` 兼容；测试注入本地 fake 实现，不访问外网。
 */
export type CatalogFetch = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>;

/** provider 错误分类；决定目录服务是否自动重试一次。 */
export type CatalogProviderErrorKind =
  | 'network'
  | 'timeout'
  | 'server'
  | 'rate_limited'
  | 'client'
  | 'protocol'
  | 'provider';

/** provider 错误摘要；不得包含 appKey、完整 URL 或源图 URL。 */
export interface CatalogProviderError {
  /** 错误分类。 */
  readonly kind: CatalogProviderErrorKind;
  /** 是否允许目录服务自动重试一次（仅网络/超时/5xx 为 true）。 */
  readonly retryable: boolean;
  /** HTTP 状态码；未收到响应时为 null。 */
  readonly statusCode: number | null;
  /** 外部系统业务码（如 `showapi_res_code`）；不包含错误正文。 */
  readonly code: string | null;
}

/** provider 归一后的商品公共字段。 */
export interface CatalogProviderProduct {
  /** 商品名称（非空，已按 80 字截断）。 */
  readonly name: string;
  /** 品牌（可空，≤80 字）。 */
  readonly brand: string | null;
  /** 生产厂家（可空，≤80 字）。 */
  readonly manufacturer: string | null;
  /** 商品描述（可空，≤2000 字；只取结构化 `description`，不解析 `note`）。 */
  readonly description: string | null;
  /** 分类（可空，≤80 字）。 */
  readonly category: string | null;
  /** 规格建议（可为空数组）。 */
  readonly specs: readonly CatalogSpec[];
  /** 服务端内部源图地址（仅 http/https）；不进入客户端 DTO。 */
  readonly imageUrl: string | null;
}

/** provider 单次查询结果。 */
export type CatalogProviderOutcome =
  | { readonly status: 'hit'; readonly product: CatalogProviderProduct }
  | { readonly status: 'miss' }
  | { readonly status: 'error'; readonly error: CatalogProviderError };

/** 第三方商品目录端口（单次查询，不做重试与缓存）。 */
export interface CatalogProvider {
  /** provider 标识（用于安全日志字段）。 */
  readonly name: string;
  /**
   * 查询一个规范化条码。
   *
   * @param barcode 8–14 位数字条码（调用方已完成制式与校验位校验）。
   * @param signal 协作取消信号；超时/总预算到点时由调用方中止。
   * @returns 命中、未收录或错误分类；预期网络/HTTP 失败不抛异常。
   * @throws 仅当实现自身存在编程错误时可能抛出；目录服务会把异常按不可重试错误降级。
   */
  lookup(barcode: string, signal: AbortSignal): Promise<CatalogProviderOutcome>;
}

/** ShowAPI provider 构造选项。 */
export interface ShowApiCatalogProviderOptions {
  /** 接入点完整地址（含 `/66-22`）；缺省由部署配置注入。 */
  readonly baseUrl: string;
  /** appKey；只在请求查询串中出现，不写日志、不返回给调用方。 */
  readonly apiKey: string;
  /** fetch 实现（测试注入）；缺省使用全局 fetch。 */
  readonly fetchImpl?: CatalogFetch;
  /** 单次 HTTP 尝试超时（毫秒）；缺省 {@link SHOWAPI_ATTEMPT_TIMEOUT_MS}。 */
  readonly timeoutMs?: number;
}

/** 把条码编码为第三方正缓存来源键。 */
export function showApiSourceRef(barcode: string): string {
  return `${SHOWAPI_SOURCE_PREFIX}${barcode}`;
}

/** 读取可空文本并裁剪到上限；空串归一为 null。 */
function readText(value: unknown, maxLength: number): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  return trimmed.slice(0, maxLength);
}

/** 读取 http/https 源图地址；非法协议/空值归一为 null。 */
function readImageUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return url.toString();
  } catch {
    return null;
  }
}

/** 从 `goodsType`（`>>` 分层）或 `gpcType` 取最末级分类。 */
function readCategory(goodsType: unknown, gpcType: unknown): string | null {
  const text = readText(goodsType, 200) ?? readText(gpcType, 80);
  if (text === null) return null;
  const last = text
    .split('>>')
    .map((segment) => segment.trim())
    .filter((segment) => segment.length > 0)
    .at(-1);
  return (last ?? text).slice(0, 80);
}

/** 构造错误结果。 */
function providerError(
  kind: CatalogProviderErrorKind,
  retryable: boolean,
  statusCode: number | null = null,
  code: string | null = null,
): CatalogProviderOutcome {
  return { status: 'error', error: { kind, retryable, statusCode, code } };
}

/** 把 ShowAPI 业务体归一为命中结果；业务未收录返回 null。 */
function parseShowApiBody(body: Record<string, unknown>): CatalogProviderProduct | null {
  const name = readText(body['goodsName'], 80);
  if (name === null) return null;
  const rawImages = Array.isArray(body['imgList']) ? body['imgList'] : [];
  const imageUrl =
    readImageUrl(body['img']) ??
    rawImages.map((entry) => readImageUrl(entry)).find((entry): entry is string => entry !== null) ??
    null;
  const spec = readText(body['spec'], 200);
  return {
    name,
    brand: readText(body['trademark'], 80),
    manufacturer: readText(body['manuName'], 80),
    description: readText(body['description'], 2_000),
    category: readCategory(body['goodsType'], body['gpcType']),
    specs: spec === null ? [] : [{ label: '规格', value: spec }],
    imageUrl,
  };
}

/**
 * ShowAPI 66-22 商品条码 provider。
 *
 * @remarks 无状态、可并发复用；单次 `lookup` 只发起一次 HTTP 请求，重试与缓存由目录服务负责。
 */
export class ShowApiCatalogProvider implements CatalogProvider {
  public readonly name = SHOWAPI_PROVIDER_NAME;
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly fetchImpl: CatalogFetch;
  private readonly timeoutMs: number;

  public constructor(options: ShowApiCatalogProviderOptions) {
    this.baseUrl = options.baseUrl;
    this.apiKey = options.apiKey;
    this.fetchImpl =
      options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
    this.timeoutMs = options.timeoutMs ?? SHOWAPI_ATTEMPT_TIMEOUT_MS;
  }

  /**
   * 查询一个条码（单次 HTTP 尝试）。
   *
   * @param barcode 8–14 位数字条码。
   * @param signal 协作取消信号；总预算到点时由目录服务中止。
   * @returns 命中、未收录或错误分类；预期网络/HTTP 失败不抛异常。
   */
  public async lookup(barcode: string, signal: AbortSignal): Promise<CatalogProviderOutcome> {
    const endpoint = new URL(this.baseUrl);
    endpoint.searchParams.set('appKey', this.apiKey);
    const timeoutSignal = AbortSignal.timeout(this.timeoutMs);
    const combinedSignal = AbortSignal.any([signal, timeoutSignal]);
    let response: Response;
    try {
      response = await this.fetchImpl(endpoint.toString(), {
        method: 'POST',
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          accept: 'application/json',
        },
        body: new URLSearchParams({ code: barcode }).toString(),
        signal: combinedSignal,
      });
    } catch (error) {
      const name = error instanceof Error ? error.name : '';
      return name === 'TimeoutError' || name === 'AbortError'
        ? providerError('timeout', true)
        : providerError('network', true);
    }
    if (response.status === 429) {
      return providerError('rate_limited', false, response.status);
    }
    if (response.status >= 500) {
      return providerError('server', true, response.status);
    }
    if (response.status >= 400) {
      return providerError('client', false, response.status);
    }
    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      return providerError('protocol', false, response.status);
    }
    if (typeof payload !== 'object' || payload === null) {
      return providerError('protocol', false, response.status);
    }
    const record = payload as Record<string, unknown>;
    const outerCode = record['showapi_res_code'];
    if (typeof outerCode !== 'number' && typeof outerCode !== 'string') {
      return providerError('protocol', false, response.status);
    }
    if (Number(outerCode) !== 0) {
      return providerError('provider', false, response.status, String(outerCode));
    }
    const body = record['showapi_res_body'];
    if (typeof body !== 'object' || body === null || Array.isArray(body)) {
      return providerError('protocol', false, response.status);
    }
    const businessBody = body as Record<string, unknown>;
    const retCode = businessBody['ret_code'];
    if (retCode === undefined || retCode === null) {
      return providerError('protocol', false, response.status);
    }
    if (String(retCode) !== '0') {
      return { status: 'miss' };
    }
    const product = parseShowApiBody(businessBody);
    return product === null
      ? providerError('protocol', false, response.status)
      : { status: 'hit', product };
  }
}

/**
 * 创建 ShowAPI provider。
 *
 * @param options 接入点、appKey、可选 fetch 与超时。
 * @returns 可注入商品目录服务的 provider 实例。
 */
export function createShowApiCatalogProvider(
  options: ShowApiCatalogProviderOptions,
): ShowApiCatalogProvider {
  return new ShowApiCatalogProvider(options);
}
