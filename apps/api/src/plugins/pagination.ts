import { CursorQuery } from '@guiwei/shared';

import { HttpError } from './errors.js';

/**
 * 游标分页辅助（§6.5）。
 *
 * 职责：
 * - 游标 = `base64url(JSON { k: [排序键值…, id] })`，服务端校验结构与筛选组合（非法 400 `INVALID_CURSOR`）；
 * - 查询参数使用共享 `CursorQuery`（`limit` 1–100，默认 20），未知参数由 schema strict 拒绝；
 * - 统一构造 `{ items, nextCursor, hasMore, total? }` 响应，`total` 仅管理台/通知列表使用。
 *
 * 边界：本模块只做编解码与分页形状，不实现具体排序/筛选 SQL；repository 按白名单排序。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §6.5。
 */

/** 游标位置：排序键值序列 + 唯一 id。 */
export interface CursorPosition {
  /** 排序键值序列（与查询排序白名单一一对应）。 */
  readonly keys: readonly unknown[];
  /** 唯一 id（打破并列，保证稳定翻页）。 */
  readonly id: string;
}

/** 游标分页响应。 */
export interface CursorPage<T> {
  /** 当前页条目。 */
  readonly items: T[];
  /** 下一页游标；无更多时 null。 */
  readonly nextCursor: string | null;
  /** 是否还有下一页。 */
  readonly hasMore: boolean;
  /** 总数（仅管理台/通知列表返回，仅展示用途）。 */
  readonly total?: number;
}

/** 游标查询参数。 */
export interface ParsedCursorQuery {
  /** 游标；首页为 undefined。 */
  readonly cursor: string | undefined;
  /** 每页条数（1–100，默认 20）。 */
  readonly limit: number;
}

/**
 * 编码游标。
 *
 * @param position 排序键值 + id。
 * @returns base64url 游标字符串。
 */
export function encodeCursor(position: CursorPosition): string {
  return Buffer.from(
    JSON.stringify({ k: position.keys, id: position.id }),
    'utf8',
  ).toString('base64url');
}

/**
 * 解码游标。
 *
 * @param cursor base64url 游标。
 * @returns 游标位置。
 * @throws {@link HttpError} 结构非法时返回 400 `INVALID_CURSOR`。
 */
export function decodeCursor(cursor: string): CursorPosition {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    if (typeof parsed !== 'object' || parsed === null) {
      throw new Error('游标不是对象');
    }
    const record = parsed as { k?: unknown; id?: unknown };
    if (!Array.isArray(record.k) || typeof record.id !== 'string' || record.id.length === 0) {
      throw new Error('游标缺少 k/id');
    }
    return { keys: record.k, id: record.id };
  } catch {
    throw new HttpError('INVALID_CURSOR', '分页游标损坏或与当前筛选组合不匹配');
  }
}

/**
 * 解析并校验游标查询参数。
 *
 * @param rawQuery Fastify 解析后的查询对象。
 * @returns 规范化查询参数。
 * @throws {@link HttpError} 参数非法时返回 422 `VALIDATION_FAILED`。
 */
export function parseCursorQuery(rawQuery: unknown): ParsedCursorQuery {
  const parsed = CursorQuery.safeParse(rawQuery);
  if (!parsed.success) {
    throw new HttpError('VALIDATION_FAILED', '分页参数校验失败', {
      errors: parsed.error.issues.map((issue) => ({
        path: issue.path.join('.'),
        message: issue.message,
      })),
    });
  }
  return { cursor: parsed.data.cursor, limit: parsed.data.limit };
}

/**
 * 由「多取一条」的行集构造分页响应。
 *
 * @typeParam T 行类型。
 * @param rows 查询结果（应多取 1 条用于判断 hasMore）。
 * @param limit 每页条数。
 * @param cursorOf 由最后一条计算下一页游标。
 * @param total 可选总数（仅特定列表）。
 * @returns 分页响应。
 */
export function buildCursorPage<T>(
  rows: readonly T[],
  limit: number,
  cursorOf: (row: T) => CursorPosition,
  total?: number,
): CursorPage<T> {
  const hasMore = rows.length > limit;
  const items = hasMore ? rows.slice(0, limit) : rows.slice();
  const last = items.at(-1);
  const nextCursor = hasMore && last !== undefined ? encodeCursor(cursorOf(last)) : null;
  return {
    items,
    nextCursor,
    hasMore,
    ...(total === undefined ? {} : { total }),
  };
}
