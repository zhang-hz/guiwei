import { createHash } from 'node:crypto';

import type { FastifyReply, FastifyRequest } from 'fastify';

import { HttpError } from './errors.js';

/**
 * ETag / If-Match / If-None-Match 辅助（§6.4）。
 *
 * 职责：
 * - 资源版本 → 弱 ETag `W/"<version>"`；内容聚合 → `W/"<sha256 前 16 hex>"`；
 * - 写操作要求 `If-Match`：缺失 428 `PRECONDITION_REQUIRED`，不匹配 409 `CONFLICT`（附 current/currentVersion）；
 * - 缓存读：`If-None-Match` 命中返回 304（无响应体）；
 * - 统一设置 `Cache-Control: private, no-cache`（浏览器复验，离线读由 Service Worker 缓存）。
 *
 * 边界：本模块只提供传输层辅助，不判断资源当前版本；版本来自 service 查询结果。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §6.4。
 */

/** 资源版本化 ETag。 */
export function versionEtag(version: number): string {
  return `W/"${Math.trunc(version)}"`;
}

/**
 * 内容寻址 ETag：取内容 SHA-256 前 16 hex。
 *
 * @param content 内容字符串或字节。
 * @returns 弱 ETag。
 */
export function contentEtag(content: string | Buffer): string {
  const hash = createHash('sha256').update(content).digest('hex').slice(0, 16);
  return `W/"${hash}"`;
}

/**
 * 解析 `If-Match` 头中的数字版本。
 *
 * @param headerValue If-Match 头（可含 W/ 前缀与逗号分隔多值）。
 * @returns 版本号；无法解析时 null。
 */
export function parseIfMatchVersion(headerValue: string | undefined): number | null {
  if (headerValue === undefined) {
    return null;
  }
  for (const candidate of headerValue.split(',')) {
    const trimmed = candidate.trim();
    const match = /^(?:W\/)?"(\d+)"$/u.exec(trimmed);
    if (match) {
      return Number.parseInt(match[1] as string, 10);
    }
  }
  return null;
}

/**
 * 校验 `If-Match` 并与当前版本比较。
 *
 * @param request Fastify 请求。
 * @param currentVersion 资源当前版本；调用方已确认资源存在。
 * @throws {@link HttpError} 缺失 If-Match → 428；版本不匹配 → 409（附 current/currentVersion）。
 */
export function assertIfMatch(request: FastifyRequest, currentVersion: number): void {
  const headerValue = request.headers['if-match'];
  const header = Array.isArray(headerValue) ? headerValue[0] : headerValue;
  if (header === undefined) {
    throw new HttpError('PRECONDITION_REQUIRED', '写操作必须携带 If-Match 版本头');
  }
  const expectedVersion = parseIfMatchVersion(header);
  if (expectedVersion !== currentVersion) {
    throw new HttpError('CONFLICT', '资源版本已变化，请刷新后重试', {
      currentVersion,
    });
  }
}

/**
 * 条件读：`If-None-Match` 命中当前 ETag 时设置 304。
 *
 * @param request Fastify 请求。
 * @param reply Fastify 响应。
 * @param etag 当前资源 ETag。
 * @returns 已发送 304 时返回 true（调用方应停止写正文）。
 */
export function replyNotModifiedIfMatched(
  request: FastifyRequest,
  reply: FastifyReply,
  etag: string,
): boolean {
  const headerValue = request.headers['if-none-match'];
  const header =
    typeof headerValue === 'string'
      ? headerValue
      : Array.isArray(headerValue)
        ? headerValue[0]
        : undefined;
  reply.header('etag', etag);
  reply.header('cache-control', 'private, no-cache');
  if (header === undefined) {
    return false;
  }
  const candidates = header.split(',').map((value: string) => value.trim());
  if (candidates.includes(etag) || candidates.includes('*')) {
    reply.code(304).send();
    return true;
  }
  return false;
}

/**
 * 发送版本化单资源响应：设置 ETag 与缓存头后写正文。
 *
 * @param reply Fastify 响应。
 * @param statusCode 成功状态码（资源创建 201、动作/计算 200，ADR-153）。
 * @param payload 响应体。
 * @param version 资源版本。
 */
export function sendVersioned(
  reply: FastifyReply,
  statusCode: number,
  payload: unknown,
  version: number,
): void {
  reply.header('etag', versionEtag(version));
  reply.header('cache-control', 'private, no-cache');
  reply.code(statusCode).send(payload);
}
