/**
 * HTTP 层公共类型：读/写选项与结果形状。
 *
 * 设计约束（frontend §5.2）：
 * - 读方法支持 `{ signal, etag }` 用于取消与 304 复用；
 * - 写方法统一接收 `{ ifMatch?, idempotencyKey? }`；
 * - 返回值是解析后的 DTO，错误一律抛 `AppError`。
 */

/** 查询参数值；布尔按 §6.1 显式序列化为 `1`/`0`，数组未在 P0 查询中使用。 */
export type QueryValue = string | number | boolean | null | undefined;

/** 查询参数集合；未定义/`null` 的键不进入 URL。 */
export type QueryParams = Readonly<Record<string, QueryValue>>;

/**
 * 单次请求的总时长覆盖。
 *
 * 缺省使用 HTTP 客户端的普通请求超时；`0` 或 `null` 关闭总时长上限。上传、导入与
 * 环境级长事务的完成时间取决于数据量或服务端事务预算，不能套用普通请求的固定 10 秒。
 */
export interface RequestTimeoutOptions {
  /** 本次请求的总超时（毫秒）；`0` 或 `null` 表示不设总时长上限。 */
  timeoutMs?: number | null;
}

/** 读请求选项。 */
export interface ReadOptions extends RequestTimeoutOptions {
  /** 取消信号；路由切换/参数变化时由调用方中止。 */
  signal?: AbortSignal;
  /** 缓存中的弱 ETag；命中返回 304 时不替换数据。 */
  etag?: string | null;
  /** 附加请求头（如扫码轮询的 `X-Pair-Poll-Token`）；不得承载会话令牌。 */
  headers?: Readonly<Record<string, string>>;
}

/** 写请求选项。 */
export interface WriteOptions extends RequestTimeoutOptions {
  /** 取消信号。 */
  signal?: AbortSignal;
  /** 版本化写入：数字自动格式化 `W/"<version>"`；缺失触发 428，由服务端判定。 */
  ifMatch?: number | string | null;
  /** 幂等键；同一操作重试必须复用，操作成功后丢弃。 */
  idempotencyKey?: string;
}

/**
 * 读结果：304 时 `notModified=true` 且 `data=null`，调用方复用缓存数据；
 * 200 时 `data` 为解析后的 DTO，`etag` 供下一次条件读使用。
 */
export type ReadResult<T> =
  | { data: T; etag: string | null; notModified: false }
  | { data: null; etag: string | null; notModified: true };

/** 写结果：DTO + 响应 ETag + 是否幂等重放。 */
export interface WriteResult<T> {
  data: T;
  etag: string | null;
  /** 服务端标记该响应为幂等重放（`Idempotent-Replayed: true`）。 */
  replayed: boolean;
}

/**
 * 二进制下载结果（标签 PNG/PDF）。
 *
 * 约束：只有渲染类端点使用；JSON 端点一律走 {@link ReadResult}/{@link WriteResult}，
 * 页面不得自行 `fetch` 二进制。渲染头缺失时字段为 `null`，由调用方按契约兜底。
 */
export interface BinaryResult {
  /** 原始字节。 */
  blob: Blob;
  /** `Content-Disposition` 文件名（仅 ASCII）；缺失为 null。 */
  filename: string | null;
  /** 响应内容类型（`image/png`/`application/pdf`）。 */
  contentType: string;
  /** `X-Label-Render-Key`（64 hex）；缺失为 null。 */
  renderKey: string | null;
  /** `X-Label-Width-Dots`；缺失为 null。 */
  widthDots: number | null;
  /** `X-Label-Height-Dots`；缺失为 null。 */
  heightDots: number | null;
  /** `X-Label-Variant`；缺失为 null。 */
  variant: string | null;
  /** `X-Label-Code`；缺失为 null。 */
  code: string | null;
}

/** 可注入的 fetch 实现；测试用假实现替换网络。 */
export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/** HTTP 方法中允许写请求的子集（读固定为 GET）。 */
export type WriteMethod = "POST" | "PATCH" | "PUT" | "DELETE";
