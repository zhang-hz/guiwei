import { createHash } from 'node:crypto';

import { deterministicBarcodeId } from './ids.js';
import {
  deterministicUuid,
  type SystemCatalogProductSeed,
  type SystemCategorySeed,
} from './system-data.js';

/**
 * 最小种子 SQL 渲染。
 *
 * 职责：把系统级种子定义渲染为一段可直接由 psql 执行、可重复执行的 SQL。发布产物在
 * 目标主机没有 Node 运行时，`ops` 只依赖 psql 执行 seed；本模块保证 SQL 与
 * `system-data.ts` 的写入语义一致（同一确定性 ID 与 ON CONFLICT 幂等键）。
 *
 * 边界：只渲染系统级数据（`family_id IS NULL`），不渲染演示家庭、测试账号或凭据；
 * 不连接数据库、不读取环境配置；不写迁移版本表（由迁移执行器负责）。
 *
 * 依赖方向：只依赖 Node 内置模块与 `system-data.ts` 的种子定义/ID 生成；禁止依赖
 * CLI、API 或宿主脚本。`scripts/ci` 的 seed 打包器与 `db-rebuild.py` 消费本模块的产物。
 *
 * 关键不变量：
 * - 输出以 `BEGIN;`/`COMMIT;` 包裹，任一条失败即整体回滚，不留下半份种子；
 * - 所有 ID 由 `deterministicUuid` 或 `deterministicBarcodeId` 生成，重复执行命中幂等键；
 * - 字面量统一转义单引号，空值写 NULL；输出不包含时间戳、主机路径或环境值；
 * - 同样的输入必须产生逐字节相同的 SQL 与摘要。
 */

/** 渲染输入：已加载的种子定义（分类为空是合法状态）。 */
export interface MinimalSeedSqlOptions {
  /** 系统分类种子。 */
  readonly categories: readonly SystemCategorySeed[];
  /** 系统商品目录种子。 */
  readonly products: readonly SystemCatalogProductSeed[];
}

/** 渲染结果的计数：用于部署后对账。 */
export interface MinimalSeedSqlCounts {
  /** 本次渲染的分类行数。 */
  readonly categories: number;
  /** 本次渲染的商品行数。 */
  readonly catalogProducts: number;
  /** 本次渲染的商品条码行数。 */
  readonly barcodes: number;
}

/** 渲染结果。 */
export interface MinimalSeedSqlResult {
  /** 逐字节稳定的 SQL 文本。 */
  readonly sql: string;
  /** 期望写入/命中的行数。 */
  readonly counts: MinimalSeedSqlCounts;
  /** SQL 文本的 SHA-256（十六进制），写入 seed 清单供部署校验。 */
  readonly sha256: string;
}

/**
 * 把字符串渲染为 SQL 字符串字面量。
 *
 * @param value 原始值。
 * @returns 单引号转义后的字面量（不含外层空白）。
 */
function quoteLiteral(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}

/**
 * 渲染可空字符串字面量。
 *
 * @param value 原始值；null/undefined 渲染为 NULL。
 * @returns SQL 字面量或 NULL。
 */
function quoteNullable(value: string | null | undefined): string {
  return value === null || value === undefined ? 'NULL' : quoteLiteral(value);
}

/**
 * 渲染 text[] 字面量。
 *
 * @param values 标签列表；空数组渲染为空数组。
 * @returns `ARRAY[...]::text[]` 形式。
 */
function quoteTextArray(values: readonly string[] | undefined): string {
  if (values === undefined || values.length === 0) return 'ARRAY[]::text[]';
  return `ARRAY[${values.map((value) => quoteLiteral(value)).join(',')}]::text[]`;
}

/**
 * 渲染最小种子 SQL。
 *
 * @param options 分类与商品种子。
 * @returns SQL 文本、各表行数与 SQL 摘要。
 * @throws 不抛异常；输入不合法由调用方的类型系统约束。
 */
export function renderMinimalSeedSql(options: MinimalSeedSqlOptions): MinimalSeedSqlResult {
  const statements: string[] = ['BEGIN;'];
  let categoryRows = 0;
  let productRows = 0;
  let barcodeRows = 0;

  for (const [index, category] of options.categories.entries()) {
    const id = deterministicUuid('system-category', category.name);
    statements.push(
      'INSERT INTO categories (id, family_id, parent_id, name, icon, color, sort_order, is_system)\n' +
        `VALUES (${quoteLiteral(id)}::uuid, NULL, NULL, ${quoteLiteral(category.name)}, ` +
        `${quoteNullable(category.icon)}, ${quoteNullable(category.color)}, ` +
        `${category.sortOrder ?? index}, true)\n` +
        'ON CONFLICT (family_id, parent_id, name) DO NOTHING;',
    );
    categoryRows += 1;
  }

  for (const product of options.products) {
    const id = deterministicUuid('system-catalog-product', product.name);
    const size = product.sizeCm === undefined || product.sizeCm === null
      ? 'NULL'
      : `${quoteLiteral(JSON.stringify(product.sizeCm))}::jsonb`;
    statements.push(
      'INSERT INTO catalog_products\n' +
        '  (id, scope, family_id, name, brand, category, specs, packaging, color, size_cm,\n' +
        '   suggested_stock, suggested_place, tags, source_ref, status, version)\n' +
        `VALUES (${quoteLiteral(id)}::uuid, 'system', NULL, ${quoteLiteral(product.name)}, ` +
        `${quoteNullable(product.brand)}, ${quoteLiteral(product.category)}, '[]'::jsonb, NULL, ` +
        `${quoteNullable(product.color)}, ${size}, ` +
        `${product.suggestedStock ?? 'NULL'}, ${quoteNullable(product.suggestedPlace)}, ` +
        `${quoteTextArray(product.tags)}, 'seed', 'active', 1)\n` +
        'ON CONFLICT (id) DO NOTHING;',
    );
    productRows += 1;
    for (const barcode of product.barcodes ?? []) {
      const barcodeId = deterministicBarcodeId(id, barcode);
      statements.push(
        'INSERT INTO product_barcodes (id, barcode, product_id, is_primary)\n' +
          `VALUES (${quoteLiteral(barcodeId)}::uuid, ${quoteLiteral(barcode)}, ` +
          `${quoteLiteral(id)}::uuid, true)\n` +
          'ON CONFLICT (barcode, product_id) DO NOTHING;',
      );
      barcodeRows += 1;
    }
  }

  statements.push('COMMIT;');
  const sql = `${statements.join('\n')}\n`;
  return {
    sql,
    counts: { categories: categoryRows, catalogProducts: productRows, barcodes: barcodeRows },
    sha256: createHash('sha256').update(sql, 'utf8').digest('hex'),
  };
}
