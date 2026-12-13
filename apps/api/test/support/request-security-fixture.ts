import type { Config } from '@guiwei/backend';
import type { FastifyInstance } from 'fastify';

import { API_BASE_PATH } from '@guiwei/shared';

/**
 * API 集成测试的合法写请求来源默认值。
 *
 * 为什么需要：生产写请求由浏览器发起，必然携带 `Origin`（或同源 `Referer`）与
 * `Sec-Fetch-Site`；Fastify `inject` 不会自动补这些头，若测试逐条手写会产生数百处重复且容易
 * 漏掉新用例。夹具在最后发送边界统一补默认头，负向用例用
 * {@link omitSecurityDefaults} 显式删除指定头，保证「默认合法来源 + 显式反例」。
 *
 * 边界：默认头只安装在测试夹具包装过的 `inject` 上；生产请求不会获得缺头放行。
 * 控制头 `x-guiwei-test-omit-security-defaults` 发出前删除，不进入 API。
 */

/** 测试 inject 包装器识别的控制器头；发送前删除，不进入 API。 */
export const TEST_OMIT_SECURITY_DEFAULTS_HEADER = 'x-guiwei-test-omit-security-defaults';

/** 可省略的默认安全头名称。 */
export type SecurityDefaultName = 'host' | 'origin' | 'referer' | 'sec-fetch-site' | 'content-type';

/** 默认安全头名称集合。 */
const SECURITY_DEFAULT_NAMES: readonly SecurityDefaultName[] = [
  'host',
  'origin',
  'referer',
  'sec-fetch-site',
  'content-type',
];

/** 正则转义（API 基路径含 `/`，不能直接拼进正则）。 */
function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

/** 媒体上传字节流的精确路径（内容类型必须是 octet-stream）。 */
const RAW_UPLOAD_PATH = new RegExp(`^${escapeRegExp(API_BASE_PATH)}/media/uploads/[^/]+/content$`, 'u');

/** 是否为写方法（与生产来源校验口径一致）。 */
function isWriteMethod(method: string): boolean {
  return method !== 'GET' && method !== 'HEAD';
}

/**
 * 构造删除指定安全默认头的控制器。
 *
 * @param names 要删除的默认头名称。
 * @returns 可直接放进 inject `headers` 的控制头集合。
 */
export function omitSecurityDefaults(...names: readonly SecurityDefaultName[]): Readonly<Record<string, string>> {
  return { [TEST_OMIT_SECURITY_DEFAULTS_HEADER]: names.join(',') };
}

/** 判断请求头集合中是否已有某头（大小写不敏感）。 */
function hasHeader(headers: Readonly<Record<string, string | readonly string[]>>, name: string): boolean {
  return Object.keys(headers).some((key) => key.toLowerCase() === name);
}

/**
 * 给测试请求补齐合法 Host / Origin / Fetch Site / Content-Type。
 *
 * @param input 请求方法与 URL、可选请求体与显式头。
 * @returns 补齐后的头集合（显式头优先；控制头被移除）。
 */
export function addSecurityTestHeaders(input: {
  readonly config: Pick<Config, 'publicOrigin'>;
  readonly method: string;
  readonly url: string;
  readonly payload?: unknown;
  readonly headers?: Readonly<Record<string, string | readonly string[]>>;
}): Record<string, string | readonly string[]> {
  const headers: Record<string, string | readonly string[]> = { ...input.headers };
  const omitRaw = Object.entries(headers)
    .filter(([name]) => name.toLowerCase() === TEST_OMIT_SECURITY_DEFAULTS_HEADER)
    .flatMap(([, value]) => (typeof value === 'string' ? [value] : value))
    .join(',');
  const omitted = new Set(
    omitRaw
      .split(',')
      .map((name) => name.trim().toLowerCase())
      .filter((name): name is SecurityDefaultName =>
        (SECURITY_DEFAULT_NAMES as readonly string[]).includes(name),
      ),
  );
  for (const name of Object.keys(headers)) {
    if (
      name.toLowerCase() === TEST_OMIT_SECURITY_DEFAULTS_HEADER ||
      omitted.has(name.toLowerCase() as SecurityDefaultName)
    ) {
      delete headers[name];
    }
  }
  if (!isWriteMethod(input.method)) {
    return headers;
  }
  const publicOrigin = input.config.publicOrigin;
  if (publicOrigin === undefined) {
    throw new Error('API 安全测试配置缺少 PUBLIC_ORIGIN');
  }
  const parsed = new URL(publicOrigin);
  const defaults: ReadonlyArray<readonly [SecurityDefaultName, string]> = [
    ['origin', parsed.origin],
    ['sec-fetch-site', 'same-origin'],
  ];
  for (const [name, value] of defaults) {
    if (!hasHeader(headers, name) && !omitted.has(name)) {
      headers[name] = value;
    }
  }
  if (input.payload !== undefined && !hasHeader(headers, 'content-type') && !omitted.has('content-type')) {
    headers['content-type'] = RAW_UPLOAD_PATH.test(input.url)
      ? 'application/octet-stream'
      : 'application/json; charset=utf-8';
  }
  return headers;
}

/** inject 输入的最小结构（light-my-request 兼容子集）。 */
interface InjectableRequest {
  readonly method?: string;
  readonly url?: string;
  readonly payload?: unknown;
  readonly headers?: Readonly<Record<string, string | readonly string[]>>;
}

/** 把对象/字符串请求体编码为 Buffer，避免传输库补回被显式删除的 Content-Type。 */
function encodePayload(payload: unknown): unknown {
  if (typeof payload === 'string') {
    return Buffer.from(payload);
  }
  if (
    typeof payload === 'object' &&
    payload !== null &&
    Object.getPrototypeOf(payload) === Object.prototype
  ) {
    return Buffer.from(JSON.stringify(payload));
  }
  return payload;
}

/**
 * 在测试夹具上包装 `app.inject`，使现有集成测试自动获得合法来源头。
 *
 * @param app 已构建的 Fastify 实例。
 * @param config 测试配置（提供 `PUBLIC_ORIGIN`）。
 */
export function installSecurityTestDefaults(app: FastifyInstance, config: Config): void {
  const target = app as unknown as { inject: (...args: never[]) => unknown };
  const originalInject = app.inject.bind(app) as (...args: unknown[]) => unknown;
  target.inject = ((input: unknown, ...rest: unknown[]) => {
    if (typeof input !== 'object' || input === null) {
      return originalInject(input, ...rest);
    }
    const request = input as InjectableRequest;
    if (typeof request.url !== 'string') {
      return originalInject(input, ...rest);
    }
    const headers = addSecurityTestHeaders({
      config,
      method: request.method ?? 'GET',
      url: request.url,
      ...(request.payload === undefined ? {} : { payload: request.payload }),
      ...(request.headers === undefined ? {} : { headers: request.headers }),
    });
    const contentTypePresent = Object.keys(headers).some((name) => name.toLowerCase() === 'content-type');
    const payload =
      request.payload === undefined || contentTypePresent
        ? request.payload
        : encodePayload(request.payload);
    const patched: Record<string, unknown> = {
      ...request,
      method: request.method ?? 'GET',
      headers,
    };
    if (payload !== undefined) {
      patched['payload'] = payload;
    } else {
      delete patched['payload'];
    }
    return originalInject(patched, ...rest);
  }) as (...args: never[]) => unknown;
}
