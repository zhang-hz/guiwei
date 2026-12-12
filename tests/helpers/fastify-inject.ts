/**
 * Fastify inject 辅助。
 *
 * 目的：集成/契约测试用 Fastify 的 `app.inject()` 在进程内发起 HTTP 请求，不监听端口、不走真实网络。
 * 当前工程骨架阶段 Fastify 尚未接入 apps/api，因此本文件用结构化接口描述 Fastify inject 的最小契约，
 * 不引入 fastify 依赖；apps/api 暴露 app 实例后，直接把它传入这些辅助函数即可，无需改测试。
 *
 * 边界：只做请求构造、JSON 解析与断言工具，不重复实现序列化、错误映射或权限逻辑。
 */

/** Fastify inject 支持的最小请求描述。 */
export interface InjectRequest {
  readonly method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  readonly url: string;
  readonly payload?: unknown;
  readonly headers?: Readonly<Record<string, string>>;
}

/** Fastify inject 支持的最小响应描述。 */
export interface InjectResponse {
  readonly statusCode: number;
  readonly headers: Readonly<Record<string, string | string[] | undefined>>;
  readonly body: string;
  json<T = unknown>(): T;
}

/**
 * Fastify 应用的 inject 能力（结构化类型）。
 * 只要对象提供签名匹配的 inject 方法即可传入，避免测试基建反向依赖 fastify 包。
 */
export interface InjectableApp {
  inject(request: InjectRequest): Promise<InjectResponse>;
}

/** 进程内请求结果：JSON 已解析，响应头与状态码保留，便于契约断言（Problem+JSON、ETag 等）。 */
export interface JsonInjectResult<T = unknown> {
  readonly statusCode: number;
  readonly headers: InjectResponse['headers'];
  readonly body: T;
  readonly rawBody: string;
}

/**
 * 发送进程内请求并解析 JSON 响应体。
 * 非 JSON 响应体会抛错并带上状态码与截断后的原文，便于定位契约偏差而不是静默返回空对象。
 */
export async function injectJson<T = unknown>(
  app: InjectableApp,
  request: InjectRequest,
): Promise<JsonInjectResult<T>> {
  const response = await app.inject(request);
  const rawBody = response.body;
  try {
    return {
      statusCode: response.statusCode,
      headers: response.headers,
      body: (rawBody.length === 0 ? undefined : JSON.parse(rawBody)) as T,
      rawBody,
    };
  } catch {
    const preview = rawBody.length > 200 ? `${rawBody.slice(0, 200)}…` : rawBody;
    throw new Error(
      `期望 JSON 响应，但 ${request.method} ${request.url} 返回 ${response.statusCode} 且响应体无法解析：${preview}`,
    );
  }
}

/**
 * 读取响应头为单个字符串（Fastify 头值可能是数组）。
 * 缺失或为数组时抛错，避免在 ETag/Cache-Control 等断言里静默放过格式错误。
 */
export function readResponseHeader(
  response: Pick<JsonInjectResult, 'headers'>,
  name: string,
): string {
  const value = response.headers[name.toLowerCase()];
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`响应缺少单值头部 ${name}（实际：${JSON.stringify(value)}）`);
  }
  return value;
}

/**
 * 断言响应命中 Problem+JSON 形态（RFC 9457）：`application/problem+json` 且带 status/title。
 * 仅做结构断言；错误码枚举与文案由共享契约模块校验。
 */
export function expectProblemJson(result: JsonInjectResult<Record<string, unknown>>): {
  status: number;
  title: string;
  detail?: string;
} {
  const contentType = result.headers['content-type'];
  const isProblemJson =
    typeof contentType === 'string' && contentType.toLowerCase().startsWith('application/problem+json');
  if (!isProblemJson) {
    throw new Error(`期望 application/problem+json，实际 content-type=${String(contentType)}`);
  }
  const body = result.body;
  const status = body.status;
  const title = body.title;
  if (typeof status !== 'number' || typeof title !== 'string') {
    throw new Error(`Problem+JSON 缺少 status/title 字段：${JSON.stringify(body)}`);
  }
  return {
    status,
    title,
    detail: typeof body.detail === 'string' ? body.detail : undefined,
  };
}
