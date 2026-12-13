/**
 * 最小种子 SQL 渲染单测。
 *
 * 职责：验证 `renderMinimalSeedSql` 的确定性、转义、幂等键与计数，并确认其与
 * `system-data.ts` 的种子定义/ID 生成同口径；不连接数据库、不读写环境。
 *
 * 边界：只调用纯函数；不执行 SQL、不读取 secrets、不依赖构建产物。
 *
 * 依赖方向：Vitest + 同包种子模块。
 *
 * 关键不变量：同一输入两次渲染字节相同；输出以事务包裹；所有插入都带 ON CONFLICT
 * DO NOTHING；字面量中的单引号被转义。
 */
import { describe, expect, it } from 'vitest';

import { deterministicBarcodeId } from './ids.js';
import { SYSTEM_CATALOG_PRODUCT_SEEDS, readSystemCategorySeeds } from './system-data.js';
import { renderMinimalSeedSql } from './sql.js';

describe('最小种子 SQL', () => {
  it('对系统种子定义渲染出确定性的幂等 SQL', async () => {
    const categories = await readSystemCategorySeeds();
    const first = renderMinimalSeedSql({ categories, products: SYSTEM_CATALOG_PRODUCT_SEEDS });
    const second = renderMinimalSeedSql({ categories, products: SYSTEM_CATALOG_PRODUCT_SEEDS });

    expect(first.sql).toBe(second.sql);
    expect(first.sha256).toMatch(/^[0-9a-f]{64}$/u);
    expect(first.sha256).toBe(second.sha256);
    expect(first.counts).toEqual({
      categories: categories.length,
      catalogProducts: SYSTEM_CATALOG_PRODUCT_SEEDS.length,
      barcodes: SYSTEM_CATALOG_PRODUCT_SEEDS.reduce(
        (total, product) => total + (product.barcodes?.length ?? 0),
        0,
      ),
    });
    expect(first.counts.catalogProducts).toBe(24);
    expect(first.counts.barcodes).toBe(24);
    expect(first.sql.startsWith('BEGIN;\n')).toBe(true);
    expect(first.sql.trimEnd().endsWith('COMMIT;')).toBe(true);
    const insertCount = (first.sql.match(/^INSERT /gm) ?? []).length;
    expect(insertCount).toBe(first.counts.categories + first.counts.catalogProducts + first.counts.barcodes);
    expect((first.sql.match(/ON CONFLICT /g) ?? []).length).toBe(insertCount);
    expect(first.sql).not.toMatch(/demo|stress|edge/iu);
    expect(first.sql).not.toMatch(/\d{4}-\d{2}-\d{2}/u);
  });

  it('转义字符串并保留空值语义', () => {
    const result = renderMinimalSeedSql({
      categories: [{ name: "O'Reilly 分类", icon: 'box', sortOrder: 7 }],
      products: [
        {
          name: "5' 收纳盒",
          category: '收纳容器',
          brand: null,
          sizeCm: [1, 2, 3],
          tags: ["it's", 'a'],
          barcodes: ['6900000000099'],
        },
      ],
    });
    expect(result.sql).toContain("'O''Reilly 分类'");
    expect(result.sql).toContain("'5'' 收纳盒'");
    expect(result.sql).toContain("ARRAY['it''s','a']::text[]");
    expect(result.counts).toEqual({ categories: 1, catalogProducts: 1, barcodes: 1 });
    const productId = /VALUES \('([0-9a-f-]{36})'::uuid, 'system'/u.exec(result.sql)?.[1] ?? '';
    expect(result.sql).toContain(`'${deterministicBarcodeId(productId, '6900000000099')}'::uuid`);
  });

  it('空种子仍是合法事务', () => {
    const result = renderMinimalSeedSql({ categories: [], products: [] });
    expect(result.sql).toBe('BEGIN;\nCOMMIT;\n');
    expect(result.counts).toEqual({ categories: 0, catalogProducts: 0, barcodes: 0 });
  });
});
