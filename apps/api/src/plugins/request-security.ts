import { API_BASE_PATH, MAX_RELEASE_PACKAGE_BYTES } from '@guiwei/shared';
import { CLAY_RENDER_CLIENT_MAX_FRAME_BYTES } from '@guiwei/shared/schemas/clay-render-client';
import type { Config } from '@guiwei/backend';
import type { FastifyInstance, FastifyRequest } from 'fastify';

import { HttpError } from './errors.js';
import { recordSecurityEvent } from './security-audit.js';

/**
 * 写请求来源与内容类型边界（Origin / Fetch Metadata / CSRF）。
 *
 * 职责：在业务鉴权与请求体解析之前，对所有非 GET/HEAD 请求执行同源校验：
 * 1. `Origin` 必须与部署配置 `PUBLIC_ORIGIN` 精确相等；缺少 `Origin` 时回退校验 `Referer` 的
 *    origin；两者都缺失则拒绝（浏览器写请求不会同时缺少两者，非浏览器客户端必须显式携带）；
 * 2. 存在 `Sec-Fetch-Site` 时只接受 `same-origin` / `none`，拒绝 `cross-site`、`same-site` 与畸形值；
 * 3. 路由级内容类型：JSON 写端点只接受 `application/json`（可选 `charset=utf-8`）；
 *    字节流写端点只接受 `application/octet-stream`，且必须在 {@link createRawWriteRoutes}
 *    的精确白名单中同时命中方法与路径（媒体上传、客户端渲染产物上传），`Content-Length`
 *    超过该端点上限时提前 413；CSP 报告端点只接受浏览器的报告 MIME；
 * 4. 拒绝事件写 `audit_logs`（`security.csrf.rejected`），摘要不含来源原文、Cookie 或请求体。
 *
 * 为何不采用双提交 Token：部署是单源同站（无 CORS、无第三方嵌入），Cookie `SameSite=Lax`
 * 已阻断跨站写请求携带会话；Origin 精确匹配 + Fetch Metadata + 严格内容类型覆盖了剩余
 * 浏览器 CSRF 面，并且不需要前端持有第二份令牌。开放跨域 API 或引入第三方嵌入时再评估 Token。
 *
 * 边界：不校验 Host（Origin 已是权威来源）；不解析会话、不读取 Cookie；CSP 报告端点是无状态的
 * 浏览器诊断通道，按 MIME 精确区分后跳过来源校验，由路由做限流与脱敏后的审计。
 *
 * 依赖方向：只依赖共享 API 基路径、配置类型、HttpError 与安全审计；被 app.ts 在路由注册前装配。
 *
 * 权威文档：`docs/architecture/backend/auth-and-security.md` §6.3、§9.3；
 * `docs/architecture/operations/runtime-security-design.md` §2.1、附录威胁矩阵。
 */

/** 写请求来源策略（由部署配置派生的不可变快照）。 */
export interface RequestSecurityPolicy {
  /** `PUBLIC_ORIGIN` 的规范化 origin。 */
  readonly expectedOrigin: string;
  /** 允许 octet-stream 字节流的精确写端点（路径/方法/内容类型/大小上限）。 */
  readonly rawWriteRoutes: readonly RawWriteRoute[];
}

/**
 * 原始字节流写端点声明。
 *
 * @remarks 只有同时命中方法、精确路径与 `application/octet-stream` 的请求才绕过 JSON 内容类型
 * 要求；大小上限在此处提前拒绝，路由层 `bodyLimit` 仍作为第二道防线（分块传输无法用
 * `Content-Length` 预判）。新增字节流端点必须在此登记，禁止在别处散落路径正则。
 */
export interface RawWriteRoute {
  /** 稳定标识（审计/测试用）。 */
  readonly id: 'media.upload' | 'clay.render.complete' | 'model.release-asset' | 'model.release-package';
  /** 允许的 HTTP 方法；必须与路由注册一致（媒体上传 PUT、渲染完成 POST）。 */
  readonly method: 'POST' | 'PUT';
  /** 精确路径正则（已转义 API 基路径，且以 `$` 结尾）。 */
  readonly path: RegExp;
  /** 请求体大小上限（字节，含 `Content-Length` 预检）。 */
  readonly maxBytes: number;
}

/** CSP 报告接收端点路径；浏览器按 CSP `report-uri` 上报，路由按 MIME 精确接收。 */
export const CSP_REPORT_PATH = `${API_BASE_PATH}/security/csp-report`;

/** CSP 报告端点接受的浏览器 MIME：经典 `report-uri` 与 Reporting API。 */
export const CSP_REPORT_CONTENT_TYPES = ['application/csp-report', 'application/reports+json'] as const;

/** 写请求拒绝原因码（写入审计 `failure_code`，不进入响应体）。 */
export type WriteRejectionCode =
  | 'ORIGIN_MISSING'
  | 'ORIGIN_DUPLICATE'
  | 'ORIGIN_MISMATCH'
  | 'REFERER_MISMATCH'
  | 'FETCH_SITE_REJECTED'
  | 'CONTENT_TYPE_MISSING'
  | 'CONTENT_TYPE_DUPLICATE'
  | 'CONTENT_TYPE_REJECTED'
  | 'CONTENT_LENGTH_TOO_LARGE'
  | 'CONTENT_LENGTH_INVALID';

/** 来源校验结果：放行返回 null，拒绝返回错误码与响应错误码。 */
export interface WriteRejection {
  /** 审计原因码。 */
  readonly code: WriteRejectionCode;
  /** 响应用的共享错误码（来源问题 403，内容类型问题 415，超限 413）。 */
  readonly errorCode: 'FORBIDDEN' | 'UNSUPPORTED_FORMAT' | 'PAYLOAD_TOO_LARGE';
  /** 面向客户端的中文细节（不泄漏服务端配置值）。 */
  readonly detail: string;
}

/** 转义正则元字符（路径片段原样嵌入正则）。 */
function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

/** 由 API 基路径生成精确写端点正则：锚定开头与结尾，路径参数只接受单段。 */
function rawPath(pattern: string): RegExp {
  return new RegExp(`^${escapeRegExp(API_BASE_PATH)}${pattern}$`, 'u');
}

/**
 * 字节流写端点白名单（唯一允许 octet-stream 的写请求集合）。
 *
 * @param mediaUploadMaxBytes 媒体上传体积上限（部署配置 `UPLOAD_MAX_BYTES`）。
 * @returns 冻结的路由表；调用方不得修改。
 */
export function createRawWriteRoutes(mediaUploadMaxBytes: number): readonly RawWriteRoute[] {
  if (!Number.isSafeInteger(mediaUploadMaxBytes) || mediaUploadMaxBytes <= 0) {
    throw new Error('字节流写端点白名单缺少合法的媒体上传体积上限');
  }
  return Object.freeze([
    Object.freeze({
      id: 'media.upload' as const,
      method: 'PUT' as const,
      path: rawPath('/media/uploads/[^/]+/content'),
      maxBytes: mediaUploadMaxBytes,
    }),
    Object.freeze({
      id: 'clay.render.complete' as const,
      method: 'POST' as const,
      path: rawPath('/render-jobs/[^/]+/complete'),
      maxBytes: CLAY_RENDER_CLIENT_MAX_FRAME_BYTES,
    }),
    // 模型库发行物导入暂存：管理员上传内容寻址资产，摘要来自路径，大小受媒体上传上限约束。
    Object.freeze({
      id: 'model.release-asset' as const,
      method: 'PUT' as const,
      path: rawPath('/model-assets/[0-9a-f]{64}'),
      maxBytes: mediaUploadMaxBytes,
    }),
    // 发行物整包上传：管理员一次提交 ZIP，服务端解包并暂存全部资产；大小受发行物格式上限约束。
    Object.freeze({
      id: 'model.release-package' as const,
      method: 'POST' as const,
      path: rawPath('/admin/model-library/releases/import/package'),
      maxBytes: MAX_RELEASE_PACKAGE_BYTES,
    }),
  ]);
}

/**
 * 匹配字节流写端点：方法、精确路径必须同时命中。
 *
 * @param policy 来源策略（含白名单）。
 * @param method HTTP 方法。
 * @param pathname 不含查询串的请求路径。
 * @returns 命中的路由；未命中返回 null（回落 JSON 内容类型要求）。
 */
export function matchRawWriteRoute(
  policy: RequestSecurityPolicy,
  method: string,
  pathname: string,
): RawWriteRoute | null {
  return policy.rawWriteRoutes.find((route) => route.method === method && route.path.test(pathname)) ?? null;
}

/**
 * 由部署配置创建写请求来源策略。
 *
 * @param config 部署配置；`PUBLIC_ORIGIN` 在 api 进程为必填且已校验。
 * @returns 不可变策略；配置缺失时抛错（启动期失败，不静默放行）。
 */
export function createRequestSecurityPolicy(
  config: Pick<Config, 'publicOrigin' | 'media'>,
): RequestSecurityPolicy {
  if (config.publicOrigin === undefined) {
    throw new Error('写请求来源策略缺少 PUBLIC_ORIGIN');
  }
  const parsed = new URL(config.publicOrigin);
  return Object.freeze({
    expectedOrigin: parsed.origin,
    rawWriteRoutes: createRawWriteRoutes(config.media.uploadMaxBytes),
  });
}

/** 是否为无副作用方法（GET/HEAD 不校验来源）。 */
export function isSafeMethod(method: string): boolean {
  return method === 'GET' || method === 'HEAD';
}

/**
 * 从 Node 原始头数组读取同名头的全部值。
 *
 * Node 会合并/丢弃部分重复头，因此重复检测必须读取 `rawHeaders`，不能只看 `request.headers`。
 *
 * @param rawHeaders Node 原始头数组（name/value 交替）。
 * @param name 头名（大小写不敏感）。
 * @returns 按出现顺序的取值数组。
 */
export function rawHeaderValues(rawHeaders: readonly string[], name: string): string[] {
  const normalized = name.toLowerCase();
  const values: string[] = [];
  for (let index = 0; index + 1 < rawHeaders.length; index += 2) {
    if (rawHeaders[index]?.toLowerCase() === normalized) {
      values.push(rawHeaders[index + 1] ?? '');
    }
  }
  return values;
}

/** 读取单值头；缺失返回 undefined，重复返回 'duplicate'。 */
function readSingleHeader(
  request: FastifyRequest,
  name: string,
): { readonly value: string | undefined } | { readonly duplicate: true } {
  const values = rawHeaderValues(request.raw.rawHeaders, name);
  if (values.length > 1) {
    return { duplicate: true };
  }
  return { value: values[0] };
}

/**
 * 判断 Origin 是否为配置的站点 origin。
 *
 * 要求浏览器发送的规范形式：URL 可解析、无 userinfo、`origin` 与原文完全一致（
 * 因此 `https://host:443`、带路径、带查询或 `null` 均不接受）。
 */
export function isExpectedOrigin(value: string, expectedOrigin: string): boolean {
  try {
    const parsed = new URL(value);
    return (
      parsed.username === '' &&
      parsed.password === '' &&
      parsed.origin === value &&
      parsed.origin === expectedOrigin
    );
  } catch {
    return false;
  }
}

/** 判断 Referer 的 origin 是否为配置站点（路径与查询不参与比较）。 */
export function hasExpectedRefererOrigin(value: string, expectedOrigin: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.username === '' && parsed.password === '' && parsed.origin === expectedOrigin;
  } catch {
    return false;
  }
}

/** 解析 Content-Type 为小写 MIME 与参数列表；格式非法返回 null。 */
export function parseContentType(value: string): { readonly mime: string; readonly parameters: readonly string[] } | null {
  const segments = value.split(';').map((segment) => segment.trim());
  const mime = segments[0]?.toLowerCase() ?? '';
  if (!/^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/u.test(mime)) {
    return null;
  }
  return { mime, parameters: segments.slice(1) };
}

/** JSON 内容类型只允许缺省或 `charset=utf-8`。 */
function isJsonContentType(mime: string, parameters: readonly string[]): boolean {
  if (mime !== 'application/json') {
    return false;
  }
  if (parameters.length === 0) {
    return true;
  }
  if (parameters.length !== 1) {
    return false;
  }
  const [name, parameterValue, ...rest] = (parameters[0] as string).split('=');
  return (
    rest.length === 0 &&
    name?.trim().toLowerCase() === 'charset' &&
    parameterValue?.trim().toLowerCase() === 'utf-8'
  );
}

/** 上传字节流只允许 `application/octet-stream`（允许 charset 参数但忽略其值）。 */
function isOctetStreamContentType(mime: string): boolean {
  return mime === 'application/octet-stream';
}

/** 判断是否为 CSP 报告端点的受支持 MIME。 */
export function isCspReportContentType(mime: string): boolean {
  return (CSP_REPORT_CONTENT_TYPES as readonly string[]).includes(mime);
}

/**
 * 提取写请求路径（不含查询串），用于路由级内容类型判定。
 *
 * @param url Fastify 请求 URL（通常为 origin-form）。
 * @returns 路径部分。
 */
export function requestPathname(url: string): string {
  const queryIndex = url.indexOf('?');
  return queryIndex === -1 ? url : url.slice(0, queryIndex);
}

/** 请求是否声明了请求体（用于判断缺失 Content-Type 是否可接受）。 */
function hasBodyIndicator(request: FastifyRequest): boolean {
  const length = request.headers['content-length'];
  if (typeof length === 'string' && length.trim() !== '' && length.trim() !== '0') {
    return true;
  }
  return request.headers['transfer-encoding'] !== undefined;
}

/**
 * 校验写请求来源、Fetch Metadata 与内容类型。
 *
 * @param request Fastify 请求。
 * @param policy 来源策略。
 * @returns 放行返回 null；拒绝返回原因与响应错误码。
 */
export function inspectWriteRequest(
  request: FastifyRequest,
  policy: RequestSecurityPolicy,
): WriteRejection | null {
  const pathname = requestPathname(request.url);

  // CSP 报告通路只接受浏览器报告 MIME；它不是状态变更端点，由路由限流并脱敏后审计。
  const contentTypeHeader = readSingleHeader(request, 'content-type');
  if ('duplicate' in contentTypeHeader) {
    return {
      code: 'CONTENT_TYPE_DUPLICATE',
      errorCode: 'UNSUPPORTED_FORMAT',
      detail: '写请求只能携带一个 Content-Type',
    };
  }
  const contentType = contentTypeHeader.value;
  const parsedContentType = contentType === undefined ? null : parseContentType(contentType);
  const isCspReportPath = pathname === CSP_REPORT_PATH;
  if (isCspReportPath && parsedContentType !== null && isCspReportContentType(parsedContentType.mime)) {
    return null;
  }

  const originHeader = readSingleHeader(request, 'origin');
  if ('duplicate' in originHeader) {
    return {
      code: 'ORIGIN_DUPLICATE',
      errorCode: 'FORBIDDEN',
      detail: '写请求来源校验失败',
    };
  }
  if (originHeader.value !== undefined) {
    if (!isExpectedOrigin(originHeader.value, policy.expectedOrigin)) {
      return { code: 'ORIGIN_MISMATCH', errorCode: 'FORBIDDEN', detail: '写请求来源校验失败' };
    }
  } else {
    const refererHeader = readSingleHeader(request, 'referer');
    if ('duplicate' in refererHeader || refererHeader.value === undefined) {
      return {
        code: 'ORIGIN_MISSING',
        errorCode: 'FORBIDDEN',
        detail: '写请求缺少来源信息，已拒绝',
      };
    }
    if (!hasExpectedRefererOrigin(refererHeader.value, policy.expectedOrigin)) {
      return { code: 'REFERER_MISMATCH', errorCode: 'FORBIDDEN', detail: '写请求来源校验失败' };
    }
  }

  // 浏览器 Fetch Metadata：只有用户直接发起（none）或同源请求可写；跨站与同站子域一律拒绝。
  const fetchSiteHeader = readSingleHeader(request, 'sec-fetch-site');
  if ('duplicate' in fetchSiteHeader) {
    return { code: 'FETCH_SITE_REJECTED', errorCode: 'FORBIDDEN', detail: '写请求来源校验失败' };
  }
  const fetchSite = fetchSiteHeader.value?.trim().toLowerCase();
  if (fetchSite !== undefined && fetchSite !== 'same-origin' && fetchSite !== 'none') {
    return { code: 'FETCH_SITE_REJECTED', errorCode: 'FORBIDDEN', detail: '写请求来源校验失败' };
  }

  if (isCspReportPath) {
    return {
      code: 'CONTENT_TYPE_REJECTED',
      errorCode: 'UNSUPPORTED_FORMAT',
      detail: 'CSP 报告端点只接受浏览器报告内容类型',
    };
  }

  if (contentType === undefined) {
    if (hasBodyIndicator(request)) {
      return {
        code: 'CONTENT_TYPE_MISSING',
        errorCode: 'UNSUPPORTED_FORMAT',
        detail: '写请求缺少内容类型',
      };
    }
    // 字节流端点必须显式声明 octet-stream：无 Content-Type 的“空上传”直接拒绝。
    if (matchRawWriteRoute(policy, request.method, pathname) !== null) {
      return {
        code: 'CONTENT_TYPE_MISSING',
        errorCode: 'UNSUPPORTED_FORMAT',
        detail: '字节流写请求缺少内容类型',
      };
    }
    return null;
  }
  if (parsedContentType === null) {
    return { code: 'CONTENT_TYPE_REJECTED', errorCode: 'UNSUPPORTED_FORMAT', detail: '写请求内容类型不符合路由契约' };
  }
  const rawRoute = matchRawWriteRoute(policy, request.method, pathname);
  if (rawRoute !== null) {
    if (!isOctetStreamContentType(parsedContentType.mime)) {
      return {
        code: 'CONTENT_TYPE_REJECTED',
        errorCode: 'UNSUPPORTED_FORMAT',
        detail: '字节流写请求必须使用 application/octet-stream',
      };
    }
    const length = readContentLength(request);
    if (length === 'invalid') {
      return {
        code: 'CONTENT_LENGTH_INVALID',
        errorCode: 'UNSUPPORTED_FORMAT',
        detail: '写请求 Content-Length 非法',
      };
    }
    if (length !== null && length > rawRoute.maxBytes) {
      return {
        code: 'CONTENT_LENGTH_TOO_LARGE',
        errorCode: 'PAYLOAD_TOO_LARGE',
        detail: '请求体超过该端点允许的大小上限',
      };
    }
    return null;
  }
  return isJsonContentType(parsedContentType.mime, parsedContentType.parameters)
    ? null
    : { code: 'CONTENT_TYPE_REJECTED', errorCode: 'UNSUPPORTED_FORMAT', detail: '写请求只接受 application/json' };
}

/**
 * 读取 `Content-Length` 数值；缺失返回 null，非法/重复/负数返回 `'invalid'`。
 *
 * @param request Fastify 请求。
 * @returns 体长度（字节）、null 或 `'invalid'`。
 */
function readContentLength(request: FastifyRequest): number | null | 'invalid' {
  const values = rawHeaderValues(request.raw.rawHeaders, 'content-length');
  const unique = [...new Set(values.map((value) => value.trim()))];
  if (unique.length === 0) {
    return null;
  }
  if (unique.length > 1 || !/^\d+$/u.test(unique[0] as string)) {
    return 'invalid';
  }
  const length = Number(unique[0]);
  return Number.isSafeInteger(length) ? length : 'invalid';
}

/**
 * 注册写请求来源防护。
 *
 * @param app Fastify 实例；必须在注册业务路由之前调用，钩子按注册顺序在校验与解析之前执行。
 */
export function registerRequestSecurity(app: FastifyInstance): void {
  const policy = createRequestSecurityPolicy(app.deps.config);
  app.addHook('onRequest', async (request) => {
    if (isSafeMethod(request.method)) {
      return;
    }
    const rejection = inspectWriteRequest(request, policy);
    if (rejection === null) {
      return;
    }
    // 审计在拒绝路径上完成；写入失败不影响拒绝判定（recordSecurityEvent 内部兜底）。
    await recordSecurityEvent(app.deps, request, {
      action: 'security.csrf.rejected',
      result: 'failure',
      failureCode: rejection.code,
      summary: {
        method: request.method,
        path: requestPathname(request.url),
        reason: rejection.code,
      },
    });
    throw new HttpError(rejection.errorCode, rejection.detail);
  });
}
