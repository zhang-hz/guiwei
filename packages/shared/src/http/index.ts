/**
 * HTTP 协议常量与弱 ETag 纯函数（无 Zod 依赖，可安全进入浏览器首屏）。
 *
 * 职责：定义 API 基础路径、Problem+JSON 内容类型、会话 Cookie、幂等保留期、协议头常量、
 * 排序白名单、SSE 心跳/保留期常量与弱 ETag 生成/解析纯函数；`schemas/common.ts` 从这里
 * re-export 同名常量，服务端 schema 与本模块共享单一事实源。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §6（HTTP 全局约定：§6.1 基础、
 * §6.2 Problem、§6.4 ETag、§6.5 分页排序、§6.7 限流头、§6.9 SSE）。
 *
 * 约束：本模块禁止引入 zod 或任何运行时依赖；类型别名 `WeakEtag` 为模板字面量，
 * 服务端 Zod 校验仍用 `schemas/common.ts` 的 `WeakEtag` schema。
 *
 * @packageDocumentation
 */

/** HTTP API 基础路径；PWA、SSE 与 API 同源，无 CORS。 */
export const API_BASE_PATH = '/api/v1';

/** Problem+JSON 响应内容类型；错误响应必须以此类型返回。 */
export const PROBLEM_CONTENT_TYPE = 'application/problem+json';

/** 会话 Cookie 名（HttpOnly、Secure、SameSite=Lax、Path=/）。 */
export const SESSION_COOKIE_NAME = '__Host-guiwei_sid';

/** 幂等键保留时长（小时）；过期由 `ops.cleanup` 清理。 */
export const IDEMPOTENCY_TTL_HOURS = 24;

/** 协议头常量；服务端、Worker、前端 DataSource 与契约测试共用同一份字符串，避免笔误。 */
export const API_HEADERS = {
  /** 请求/响应链路 id；客户端可传 ULID，缺省由服务端生成。 */
  requestId: 'X-Request-Id',
  /** 幂等键请求头；作用域 `(familyId, userId, endpoint, key)`。 */
  idempotencyKey: 'Idempotency-Key',
  /** 条件写请求头；值为 `W/"<version>"`，缺失返回 428。 */
  ifMatch: 'If-Match',
  /** 条件读请求头；命中返回 304 且无响应体。 */
  ifNoneMatch: 'If-None-Match',
  /** 响应头；版本化资源为 `W/"<version>"`，内容寻址资产为 `W/"<sha256 前 16 位>"`。 */
  etag: 'ETag',
  /** 重放响应头；幂等命中时为 `true`。 */
  idempotentReplayed: 'Idempotent-Replayed',
  /** 限流响应头组。 */
  rateLimitLimit: 'RateLimit-Limit',
  /** 剩余额度。 */
  rateLimitRemaining: 'RateLimit-Remaining',
  /** 额度重置时间。 */
  rateLimitReset: 'RateLimit-Reset',
  /** 重试等待秒数；429 响应必须携带。 */
  retryAfter: 'Retry-After',
  /** 废弃提示（废弃期响应用）。 */
  deprecation: 'Deprecation',
  /** 停止服务时间（废弃期响应用）。 */
  sunset: 'Sunset',
  /** SSE 续传请求头；值为 `job_events.seq`。 */
  lastEventId: 'Last-Event-ID',
} as const;

/** 弱 ETag：`W/"<版本或内容哈希前缀>"`，大写 W、双引号包裹。 */
export type WeakEtag = `W/"${string}"`;

/**
 * 生成版本化资源的 ETag（`W/"<version>"`）。
 *
 * @param version 实体乐观锁版本号（正整数）。
 * @returns 可直接写入 `ETag` 响应头的弱 ETag。
 */
export function formatVersionEtag(version: number): WeakEtag {
  return `W/"${version}"`;
}

/**
 * 解析 `If-Match` / `ETag` 中的版本号。
 *
 * @param etag 请求或响应头值，例如 `W/"7"`。
 * @returns 版本号；格式不合法时返回 `null`（由调用方映射 428/409）。
 */
export function parseVersionEtag(etag: string): number | null {
  const matched = /^W\/"(\d+)"$/.exec(etag.trim());
  if (!matched) {
    return null;
  }
  const version = Number.parseInt(matched[1] as string, 10);
  return Number.isSafeInteger(version) ? version : null;
}

/**
 * 生成内容寻址资产的 ETag（`W/"<sha256 前 16 位>"`）。
 *
 * @param sha256Hex 64 位小写十六进制内容哈希（服务端计算）。
 * @returns 可直接写入 `ETag` 响应头的弱 ETag。
 */
export function formatContentEtag(sha256Hex: string): WeakEtag {
  return `W/"${sha256Hex.slice(0, 16).toLowerCase()}"`;
}

/**
 * 排序白名单（data-and-api §6.5）：客户端只能传这些字段，未知字段按 422 拒绝。
 *
 * 约束：物品默认 `updatedAt` 倒序；柜子/房间/容器按排序键；通知按 `createdAt`；
 * 模型按 `updatedAt` 或 `name`。域 DTO 用 `z.enum(SORT_WHITELISTS.items)` 等方式复用本表。
 */
export const SORT_WHITELISTS = {
  /** 物品排序字段。 */
  items: ['updatedAt', 'createdAt', 'name', 'lastUsedAt'],
  /** 房间排序字段。 */
  rooms: ['sortOrder'],
  /** 柜体排序字段。 */
  cabinets: ['sortOrder'],
  /** 容器排序字段（含叠放层/列）。 */
  containers: ['sortOrder', 'placementLayer', 'placementColumn'],
  /** 通知排序字段。 */
  notifications: ['createdAt'],
  /** 模型排序字段。 */
  models: ['updatedAt', 'name'],
} as const;
/** 排序白名单的资源键；用于类型安全的通用排序处理。 */
export type SortWhitelistResource = keyof typeof SORT_WHITELISTS;

/** SSE 心跳注释行；每 15 秒发送一次，浏览器据此保活但不会触发事件回调。 */
export const SSE_HEARTBEAT_COMMENT = ': ping';

/** SSE 心跳间隔（毫秒）。 */
export const SSE_HEARTBEAT_INTERVAL_MS = 15_000;

/** SSE 事件保留期（小时）；超过后不从历史补发，只从当前进度继续。 */
export const SSE_EVENT_RETENTION_HOURS = 24;
