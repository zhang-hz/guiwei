/**
 * 公开 CDN 能力 URL 的公共响应头与条件请求判定。
 *
 * 职责：把公开只读内容路由共用的长期公共缓存、CORS、CORP 与 `nosniff` 头集中在一处，
 * 并提供 `If-None-Match` 精确匹配判定（弱 ETag 契约与私有媒体路由一致）。
 *
 * 边界：不解析会话、不读写 Cookie、不访问数据库或存储；只操作 Fastify reply/request。
 * 公开路由本身的鉴权语义由“URL 即读取权限”决定，本模块不新增签名或过期机制。
 *
 * 依赖方向：只依赖 Fastify 类型；被 `routes/media.ts` 与 `routes/models-catalog.ts` 引用，
 * 禁止反向依赖业务模块。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §6.10、§7.11；
 * 公开能力 URL 的安全边界见 `docs/architecture/backend/auth-and-security.md`。
 */
import type { FastifyReply, FastifyRequest } from 'fastify';

/** 公开能力 URL 的缓存策略：内容寻址资源不可变，允许 CDN 与浏览器长期缓存。 */
export const PUBLIC_CONTENT_CACHE_CONTROL = 'public, max-age=31536000, immutable';

/**
 * 写入公开内容路由的公共响应头（不包含内容类型与长度）。
 *
 * @param reply Fastify 响应对象。
 * @param etag 内容弱 ETag。
 * @remarks 允许跨源读取（`Access-Control-Allow-Origin: *`）但不允许携带凭据；
 * `Cross-Origin-Resource-Policy: cross-origin` 允许 CDN 子域与前端跨源直接使用图片。
 */
export function applyPublicContentHeaders(reply: FastifyReply, etag: string): void {
  reply
    .header('cache-control', PUBLIC_CONTENT_CACHE_CONTROL)
    .header('etag', etag)
    .header('access-control-allow-origin', '*')
    .header('access-control-allow-methods', 'GET, HEAD')
    .header('cross-origin-resource-policy', 'cross-origin')
    .header('x-content-type-options', 'nosniff');
}

/**
 * 判断请求的 `If-None-Match` 是否命中给定 ETag。
 *
 * @param request Fastify 请求。
 * @param etag 当前内容弱 ETag（如 `W/"<sha16>"`）。
 * @returns 命中返回 true（调用方应返回 304 且无响应体）。
 * @remarks 按逗号拆分候选值并逐项精确比较；通配符 `*` 不在此函数放宽，避免把公开能力 URL
 * 误当成任意匹配。
 */
export function isPublicContentNotModified(
  request: FastifyRequest,
  etag: string,
): boolean {
  const ifNoneMatch = request.headers['if-none-match'];
  return (
    typeof ifNoneMatch === 'string' &&
    ifNoneMatch.split(',').some((candidate) => candidate.trim() === etag)
  );
}
