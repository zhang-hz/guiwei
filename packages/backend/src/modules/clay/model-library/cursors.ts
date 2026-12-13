/**
 * 模型库列表游标编解码：`base64url(JSON { k: [排序键…], id })`，与目录/工作台/target/批次共用。
 *
 * 职责：把「排序键 + 唯一 id」编码为不透传 SQL 的游标，并提供解码与合法性判断。
 *
 * 边界：只做编解码与类型校验；非法游标由路由层映射 400 `INVALID_CURSOR`，本模块返回 null。
 * 依赖方向：仅标准库。
 *
 * 关键不变量：游标包含与排序白名单对应的键；同一筛选组合下翻页稳定（keyset 分页）。
 *
 * 权威文档：`docs/architecture/implementation/model-library.md` §11.8；
 * 全局游标约定见 `docs/architecture/implementation/data-and-api.md` §6.5。
 */

/**
 * 编码模型库列表游标（排序键 + id，base64url）。
 *
 * @param position 排序键与 id。
 * @returns 游标字符串。
 */
export function encodeCatalogCursor(position: {
  readonly updatedAt: Date;
  readonly id: string;
}): string {
  return Buffer.from(
    JSON.stringify({ k: [position.updatedAt.toISOString()], id: position.id }),
    'utf8',
  ).toString('base64url');
}

/**
 * 解码模型库列表游标。
 *
 * @param cursor 游标字符串。
 * @returns 排序键与 id；非法返回 null（由路由映射 400 `INVALID_CURSOR`）。
 */
export function decodeCatalogCursor(
  cursor: string,
): { readonly updatedAt: Date; readonly id: string } | null {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    if (typeof parsed !== 'object' || parsed === null) {
      return null;
    }
    const record = parsed as { k?: unknown; id?: unknown };
    if (!Array.isArray(record.k) || record.k.length !== 1 || typeof record.id !== 'string') {
      return null;
    }
    const updatedAt = new Date(String(record.k[0]));
    if (Number.isNaN(updatedAt.getTime())) {
      return null;
    }
    return { updatedAt, id: record.id };
  } catch {
    return null;
  }
}

