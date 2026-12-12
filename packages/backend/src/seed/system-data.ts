import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

import type { SqlExecutor } from '../db/query.js';
import { deterministicBarcodeId } from './ids.js';

/**
 * 系统级种子数据定义（`family_id IS NULL` 的系统数据）。
 *
 * 来源与边界（backend.md §10.3）：
 * - 系统分类维护在 `packages/backend/seed/categories.json`（代码内 JSON，随内容生产更新）；
 * - 系统模型目录由 Clay Library 构建产物提供；本模块只保留分类/商品目录等基础设施种子；
 * - 种子只写系统数据，不写任何家庭业务数据；生产环境禁止导入演示家庭。
 */

/** 系统分类种子条目：只需声明领域字段，稳定 ID 由名称确定性生成。 */
export interface SystemCategorySeed {
  /** 分类名（系统分类必须稳定，重命名等价于新增）。 */
  readonly name: string;
  /** 图标标识（前端设计系统约定，可选）。 */
  readonly icon?: string;
  /** 颜色标识（设计 token 名称，可选）。 */
  readonly color?: string;
  /** 同级排序值。 */
  readonly sortOrder?: number;
}

/** 分类种子文件路径：相对本模块解析，源码与编译产物都指向 `packages/backend/seed/`。 */
const CATEGORIES_FILE_URL = new URL('../../seed/categories.json', import.meta.url);

/**
 * 读取系统分类种子文件。
 *
 * @returns 分类条目列表；空文件表示无系统分类数据（合法状态，种子跳过）。
 * @throws 文件缺失或 JSON 结构非法时抛出（种子数据属于仓库内容，缺失必须可见）。
 */
export async function readSystemCategorySeeds(): Promise<readonly SystemCategorySeed[]> {
  const rawContent = await readFile(CATEGORIES_FILE_URL, 'utf8');
  const parsed: unknown = JSON.parse(rawContent);
  if (!Array.isArray(parsed)) {
    throw new Error('系统分类种子文件必须是 JSON 数组');
  }
  return parsed as readonly SystemCategorySeed[];
}

/**
 * 读取占位模型种子。
 *
 * @returns 占位模型列表；数据源为空时返回空数组（种子跳过），接口保留给模型平台模块填充。
 */
/**
 * 由名称生成确定性的 UUID（跨环境稳定，重复执行幂等）。
 *
 * @remarks 使用 SHA-256 前 16 字节并设置 UUID v5 版本位/变体位；不依赖数据库扩展，
 * 使种子在迁移前也可计算 ID。碰撞概率与 UUID v5 相同（可忽略），最终由唯一约束兜底。
 *
 * @param namespace 命名空间（如 `system-category`），用于隔离不同实体域。
 * @param name 业务名称。
 * @returns 形如 `xxxxxxxx-xxxx-5xxx-yxxx-xxxxxxxxxxxx` 的 UUID 字符串。
 */
export function deterministicUuid(namespace: string, name: string): string {
  const digest = createHash('sha256').update(`${namespace}:${name}`, 'utf8').digest();
  const bytes = Buffer.from(digest.subarray(0, 16));
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x50;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * 写入系统分类（幂等）。
 *
 * @remarks 写入扁平系统分类（无父子层级）；层级关系由分类 JSON 的扩展字段表达，
 * 本函数只负责稳定 ID 与幂等 upsert。空列表时返回 0。
 *
 * @param executor 事务/连接执行器。
 * @param categories 分类种子列表。
 * @returns 实际写入（新建）的分类数。
 */
export async function seedSystemCategories(
  executor: SqlExecutor,
  categories: readonly SystemCategorySeed[],
): Promise<number> {
  let inserted = 0;
  for (const [index, category] of categories.entries()) {
    const id = deterministicUuid('system-category', category.name);
    const result = await executor.query(
      `INSERT INTO categories (id, family_id, parent_id, name, icon, color, sort_order, is_system)
       VALUES ($1, NULL, NULL, $2, $3, $4, $5, true)
       ON CONFLICT (family_id, parent_id, name) DO NOTHING`,
      [id, category.name, category.icon ?? null, category.color ?? null, category.sortOrder ?? index],
    );
    inserted += result.rowCount ?? 0;
  }
  return inserted;
}

/** 系统商品目录种子条目（通用描述名，不伪造真实品牌；稳定 ID 由名称确定性生成）。 */
export interface SystemCatalogProductSeed {
  readonly name: string;
  readonly category: string;
  readonly brand?: string | null;
  readonly color?: string | null;
  readonly sizeCm?: readonly [number, number, number] | null;
  readonly suggestedStock?: number | null;
  readonly suggestedPlace?: string | null;
  readonly tags?: readonly string[];
  readonly barcodes?: readonly string[];
}

/** 24 条代表性系统商品（条码为 13 位示例号，非真实商品；品牌使用通用描述）。 */
export const SYSTEM_CATALOG_PRODUCT_SEEDS: readonly SystemCatalogProductSeed[] = [
  { name: '塑料收纳盒', category: '收纳容器', sizeCm: [30, 20, 15], tags: ['收纳', '盒子'], barcodes: ['6900000000001'] },
  { name: '透明整理箱', category: '收纳容器', sizeCm: [40, 30, 25], tags: ['收纳'], barcodes: ['6900000000002'] },
  { name: '桌面文件盒', category: '办公用品', sizeCm: [25, 9, 28], tags: ['办公'], barcodes: ['6900000000003'] },
  { name: '抽纸', category: '日用纸品', sizeCm: [22, 12, 6], suggestedStock: 6, tags: ['纸品'], barcodes: ['6900000000004'] },
  { name: '卷纸', category: '日用纸品', sizeCm: [12, 12, 10], suggestedStock: 8, tags: ['纸品'], barcodes: ['6900000000005'] },
  { name: '五号电池', category: '电子配件', sizeCm: [1.5, 5, 1.5], suggestedStock: 4, tags: ['电池'], barcodes: ['6900000000006'] },
  { name: '七号电池', category: '电子配件', sizeCm: [1, 4.4, 1], suggestedStock: 4, tags: ['电池'], barcodes: ['6900000000007'] },
  { name: 'Type-C 数据线', category: '电子配件', sizeCm: [12, 12, 3], tags: ['数据线'], barcodes: ['6900000000008'] },
  { name: 'USB 充电器', category: '电子配件', sizeCm: [6, 5, 4], tags: ['充电器'], barcodes: ['6900000000009'] },
  { name: '有线耳机', category: '电子配件', sizeCm: [8, 8, 3], tags: ['耳机'], barcodes: ['6900000000010'] },
  { name: '折叠雨伞', category: '出行用品', sizeCm: [6, 24, 6], tags: ['雨具'], barcodes: ['6900000000011'] },
  { name: '不锈钢水杯', category: '饮水器具', sizeCm: [7, 18, 7], tags: ['杯具'], barcodes: ['6900000000012'] },
  { name: '玻璃水杯', category: '饮水器具', sizeCm: [8, 10, 8], tags: ['杯具'], barcodes: ['6900000000013'] },
  { name: '通用毛巾', category: '清洁护理', sizeCm: [30, 2, 20], tags: ['毛巾'], barcodes: ['6900000000014'] },
  { name: '洗发水', category: '清洁护理', sizeCm: [7, 22, 7], tags: ['洗护'], barcodes: ['6900000000015'] },
  { name: '洗衣液', category: '清洁护理', sizeCm: [18, 25, 10], tags: ['清洁'], barcodes: ['6900000000016'] },
  { name: '中性笔', category: '办公用品', sizeCm: [1, 14, 1], suggestedStock: 10, tags: ['文具'], barcodes: ['6900000000017'] },
  { name: 'A5 笔记本', category: '办公用品', sizeCm: [15, 21, 2], tags: ['文具'], barcodes: ['6900000000018'] },
  { name: '长尾夹', category: '办公用品', sizeCm: [5, 5, 3], suggestedStock: 20, tags: ['文具'], barcodes: ['6900000000019'] },
  { name: '螺丝刀套装', category: '工具', sizeCm: [20, 4, 10], tags: ['工具'], barcodes: ['6900000000020'] },
  { name: '卷尺', category: '工具', sizeCm: [8, 8, 4], tags: ['工具'], barcodes: ['6900000000021'] },
  { name: 'LED 灯泡', category: '照明', sizeCm: [6, 11, 6], tags: ['灯具'], barcodes: ['6900000000022'] },
  { name: '保鲜袋', category: '厨房耗材', sizeCm: [20, 30, 3], tags: ['厨房'], barcodes: ['6900000000023'] },
  { name: '垃圾袋', category: '厨房耗材', sizeCm: [30, 40, 5], tags: ['清洁'], barcodes: ['6900000000024'] },
];

/**
 * 写入系统商品目录（幂等；条码按 `(barcode, product_id)` 去重）。
 *
 * @param executor 事务/连接执行器。
 * @param products 商品种子（缺省使用内置 24 条）。
 * @returns 新建商品与条码行数。
 */
export async function seedSystemCatalogProducts(
  executor: SqlExecutor,
  products: readonly SystemCatalogProductSeed[] = SYSTEM_CATALOG_PRODUCT_SEEDS,
): Promise<number> {
  let inserted = 0;
  for (const product of products) {
    const id = deterministicUuid('system-catalog-product', product.name);
    const result = await executor.query(
      `INSERT INTO catalog_products
         (id, scope, family_id, name, brand, category, specs, packaging, color, size_cm,
          suggested_stock, suggested_place, tags, source_ref, status, version)
       VALUES ($1, 'system', NULL, $2, $3, $4, '[]'::jsonb, NULL, $5, $6::jsonb, $7, $8, $9::text[], 'seed', 'active', 1)
       ON CONFLICT (id) DO NOTHING`,
      [
        id,
        product.name,
        product.brand ?? null,
        product.category,
        product.color ?? null,
        product.sizeCm === undefined || product.sizeCm === null ? null : JSON.stringify(product.sizeCm),
        product.suggestedStock ?? null,
        product.suggestedPlace ?? null,
        product.tags ?? [],
      ],
    );
    inserted += result.rowCount ?? 0;
    for (const barcode of product.barcodes ?? []) {
      await executor.query(
        `INSERT INTO product_barcodes (id, barcode, product_id, is_primary)
         VALUES ($1, $2, $3, true)
         ON CONFLICT (barcode, product_id) DO NOTHING`,
        [deterministicBarcodeId(id, barcode), barcode, id],
      );
    }
  }
  return inserted;
}
