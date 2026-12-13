/**
 * 管理域游标编解码：keyset 分页（`created_at` + `id`）的稳定编码。
 *
 * 职责：管理台任务/审计/物品列表共用同一游标格式；非法游标返回 null 由 service 映射
 * 400 `INVALID_CURSOR`，避免损坏游标被当成首页静默重置。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §6.5（分页）。
 *
 * 维护归属：管理与运维。
 */
import type { AdminCursor } from './types.js';

/**
 * 编码游标。
 *
 * @param cursor 时间戳 + id。
 * @returns base64url 字符串。
 */
export function encodeAdminCursor(cursor: AdminCursor): string {
  return Buffer.from(JSON.stringify({ k: cursor.createdAt, id: cursor.id }), 'utf8').toString('base64url');
}

/**
 * 解析游标。
 *
 * @param raw 客户端回传值。
 * @returns 解析结果；未提供返回 null；非法返回 `'invalid'`。
 */
export function decodeAdminCursor(raw: string | undefined): AdminCursor | null | 'invalid' {
  if (raw === undefined) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as {
      k?: unknown;
      id?: unknown;
    };
    return typeof parsed.k === 'string' && typeof parsed.id === 'string'
      ? { createdAt: parsed.k, id: parsed.id }
      : 'invalid';
  } catch {
    return 'invalid';
  }
}
