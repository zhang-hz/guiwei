/**
 * 标签域游标分页（base64url(JSON `{k:[createdAt],id}`)）。
 *
 * 职责：实体列表与记录列表共用同一游标格式与排序口径 `created_at DESC, id DESC`；
 * 非法游标统一 400 `INVALID_CURSOR`（不静默回退第一页）。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §6.5（分页、排序与筛选）。
 *
 * 边界：只编解码游标；不执行查询、不校验筛选组合（同一游标跨筛选使用由各 service 的
 * 语义决定，记录列表游标只含时间与 id，与筛选组合无关）。
 *
 * 关键不变量：`k` 恒为单元素 ISO-8601 字符串数组；`id` 为非空字符串；解码失败抛 INVALID_CURSOR。
 */
import { LabelDomainError } from './errors.js';

/** 游标键：上一页最后一条的 created_at 与 id。 */
export interface LabelCursor {
  /** created_at（UTC，毫秒精度 Date；实体列表内存比较用）。 */
  readonly createdAt: Date;
  /** created_at 的原始高精度文本（记录列表 SQL keyset 用；保留微秒，避免同毫秒漏行）。 */
  readonly createdAtText: string;
  /** 行 id（uuid）。 */
  readonly id: string;
}

/**
 * 编码游标。
 *
 * @param createdAt 上一页最后一条的 created_at。
 * @param id 上一页最后一条的 id。
 * @returns base64url 游标。
 */
export function encodeLabelCursor(createdAt: Date | string, id: string): string {
  const text = typeof createdAt === 'string' ? createdAt : createdAt.toISOString();
  return Buffer.from(JSON.stringify({ k: [text], id }), 'utf8').toString('base64url');
}

/**
 * 解码游标。
 *
 * @param cursor 请求参数中的游标；undefined 表示第一页。
 * @returns 游标；第一页返回 null。
 * @throws {@link LabelDomainError} 400 `INVALID_CURSOR`：非 base64url / 结构不符 / 时间非法。
 */
export function decodeLabelCursor(cursor: string | undefined): LabelCursor | null {
  if (cursor === undefined || cursor.length === 0) return null;
  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as {
      k?: unknown;
      id?: unknown;
    };
    if (!Array.isArray(parsed.k) || parsed.k.length !== 1) throw new Error('cursor.keys');
    const rawTime = parsed.k[0];
    if (typeof rawTime !== 'string') throw new Error('cursor.time');
    const createdAt = new Date(rawTime);
    if (Number.isNaN(createdAt.getTime())) throw new Error('cursor.time.invalid');
    if (typeof parsed.id !== 'string' || parsed.id.length === 0 || parsed.id.length > 64) {
      throw new Error('cursor.id');
    }
    return { createdAt, createdAtText: rawTime, id: parsed.id };
  } catch {
    throw new LabelDomainError('INVALID_CURSOR', '分页游标无效');
  }
}

/**
 * 判断行是否位于游标之后（用数据库高精度 UTC 文本比较；避免 JS Date 毫秒截断丢行）。
 *
 * @param cursor 当前游标。
 * @param createdAtText 行 created_at 的 UTC 文本（固定宽度 `YYYY-MM-DDTHH:MM:SS.ffffffZ`）。
 * @param id 行 id。
 * @returns 严格位于游标之后返回 true。
 * @remarks 同一格式的 UTC ISO 文本可按字典序比较；游标缺失高精度文本时回退毫秒比较。
 */
export function isAfterLabelCursorText(
  cursor: LabelCursor,
  createdAtText: string,
  id: string,
): boolean {
  if (createdAtText !== cursor.createdAtText) return createdAtText < cursor.createdAtText;
  return id < cursor.id;
}

/**
 * 判断行是否位于游标之后（DESC 顺序：created_at 更小，或时间相同且 id 更小）。
 *
 * @param cursor 当前游标。
 * @param createdAt 行 created_at。
 * @param id 行 id。
 * @returns 严格位于游标之后返回 true（应包含在下一页）。
 */
export function isAfterLabelCursor(
  cursor: LabelCursor,
  createdAt: Date,
  id: string,
): boolean {
  const time = createdAt.getTime();
  const cursorTime = cursor.createdAt.getTime();
  if (time !== cursorTime) return time < cursorTime;
  return id < cursor.id;
}
