/**
 * 标签域的家庭只读投影（authFamily 模块实现 `LabelFamilyReadPort`）。
 *
 * 职责：为标签中心列表/记录提供家庭名称（item 标签 meta）与时区（打印记录 today/7d 自然日）。
 *
 * 权威文档：`docs/architecture/implementation/backend.md` §4.9（labels 只读端口与家庭投影）、
 * `docs/architecture/implementation/data-and-api.md` §7.19（家庭时区自然日）。
 *
 * 边界：只读 `families` 两列；不返回设置全文、不写家庭；家庭不存在时返回空串/UTC。
 *
 * 关键不变量：查询按 `families.id` 单行读取；`settings.timezone` 缺失或非法时回退 `UTC`。
 */
import type { SqlExecutor } from '../../db/query.js';
import type { LabelFamilyReadPort } from '../labels/entity-port.js';

/** 默认时区（家庭设置缺失/非法时）。 */
const DEFAULT_TIMEZONE = 'UTC';

/**
 * 创建家庭只读端口。
 *
 * @param options 数据库执行器（池）。
 * @returns `LabelFamilyReadPort` 实现。
 */
export function createLabelFamilyReader(options: { readonly db: SqlExecutor }): LabelFamilyReadPort {
  const db = options.db;
  return {
    async name(familyId) {
      const result = await db.query<{ name: string }>('SELECT name FROM families WHERE id = $1', [familyId]);
      return result.rows[0]?.name ?? '';
    },

    async timezone(familyId) {
      const result = await db.query<{ timezone: string | null }>(
        `SELECT settings->>'timezone' AS timezone FROM families WHERE id = $1`,
        [familyId],
      );
      const timezone = result.rows[0]?.timezone;
      return timezone === undefined || timezone === null || timezone.length === 0 ? DEFAULT_TIMEZONE : timezone;
    },
  };
}
