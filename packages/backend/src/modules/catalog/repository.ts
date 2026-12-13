/**
 * 商品目录仓储：`catalog_products`/`product_barcodes`/`catalog_lookup_cache` 的参数化 SQL
 * （读取、搜索、家庭 CRUD、合并、第三方正缓存 upsert、未收录负缓存与第三方硬删除、审计）。
 *
 * 约束（BIM-4）：只访问 catalog 自有表与 `audit_logs`；不 JOIN items/媒体等其它域表；
 * 家庭隔离通过 `family_id`/`scope` 显式过滤；合并只迁移条码并标记 merged，不物理删除商品。
 * 第三方正缓存为全局行（`family_id IS NULL`），由系统事务写入；负缓存只保存未收录结果。
 *
 * 权威文档：`data-and-api.md` §7.8；ADR-142（目录/发布边界）；`inventory-and-catalog.md` §7。
 */
import { randomUUID } from 'node:crypto';

import type { SqlExecutor } from '../../db/query.js';
import type {
  CatalogListQuery,
  CatalogProductRow,
  FamilyProductFields,
  NegativeCacheRow,
  ThirdPartyProductFields,
} from './types.js';

/** 产品查询公共 SELECT（聚合条码 + 服务端内部源图字段）。 */
const PRODUCT_SELECT = `
  SELECT p.id, p.scope, p.family_id, p.name, p.brand, p.manufacturer, p.description,
         p.category, p.specs, p.packaging, p.color, p.size_cm, p.suggested_stock,
         p.suggested_place, p.tags, p.source_ref, p.source_image_url,
         p.source_image_fetched_at, p.status, p.merged_into_id, p.version,
         COALESCE(array_agg(b.barcode ORDER BY b.barcode) FILTER (WHERE b.barcode IS NOT NULL), '{}') AS barcodes
    FROM catalog_products p
    LEFT JOIN product_barcodes b ON b.product_id = p.id`;

/** 按 id 读取商品（含条码；不按家庭过滤，调用方负责作用域断言）。 */
export async function selectProductById(
  executor: SqlExecutor,
  productId: string,
): Promise<CatalogProductRow | null> {
  const result = await executor.query<CatalogProductRow>(
    `${PRODUCT_SELECT} WHERE p.id = $1 GROUP BY p.id`,
    [productId],
  );
  return result.rows[0] ?? null;
}

/**
 * 按条码解析商品（家庭商品 → 系统商品 → 第三方永久缓存；只返回 active）。
 *
 * @param executor 事务执行器。
 * @param barcode 条码。
 * @param familyId 当前家庭（家庭商品作用域）。
 * @returns 命中行或 null。
 */
export async function selectProductByBarcode(
  executor: SqlExecutor,
  barcode: string,
  familyId: string,
): Promise<CatalogProductRow | null> {
  const result = await executor.query<CatalogProductRow>(
    `${PRODUCT_SELECT}
      WHERE b.barcode = $1 AND p.status = 'active'
        AND (
          (p.scope = 'family' AND p.family_id = $2)
          OR (p.scope = 'system' AND p.family_id IS NULL)
          OR p.scope = 'third_party_cache'
        )
      GROUP BY p.id
      ORDER BY CASE p.scope
                 WHEN 'family' THEN 0
                 WHEN 'system' THEN 1
                 WHEN 'third_party_cache' THEN 2
                 ELSE 3
               END,
               p.updated_at DESC
      LIMIT 1`,
    [barcode, familyId],
  );
  return result.rows[0] ?? null;
}

/**
 * 按来源键读取第三方永久缓存商品（只读；不按家庭过滤）。
 *
 * @param executor 事务执行器。
 * @param sourceRef 来源键，固定为 `showapi:<barcode>`。
 * @returns 第三方缓存行或 null；非 `third_party_cache` 行不会返回。
 */
export async function selectThirdPartyProductBySourceRef(
  executor: SqlExecutor,
  sourceRef: string,
): Promise<CatalogProductRow | null> {
  const result = await executor.query<CatalogProductRow>(
    `${PRODUCT_SELECT}
      WHERE p.scope = 'third_party_cache' AND p.source_ref = $1 AND p.status = 'active'
      GROUP BY p.id
      LIMIT 1`,
    [sourceRef],
  );
  return result.rows[0] ?? null;
}

/** 游标编解码（不透明偏移）。 */
export function encodeCatalogCursor(offset: number): string {
  return Buffer.from(JSON.stringify({ o: offset }), 'utf8').toString('base64url');
}

/** 解码游标；非法返回 0。 */
export function decodeCatalogCursor(cursor: string | undefined): number {
  if (cursor === undefined) return 0;
  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as { o?: unknown };
    return typeof parsed.o === 'number' && Number.isInteger(parsed.o) && parsed.o >= 0 ? parsed.o : 0;
  } catch {
    return 0;
  }
}

/**
 * 列表查询（系统商品始终可见 + 家庭商品仅本家庭；scope 显式过滤时只返回该 scope）。
 *
 * @returns 当前窗口行（调用方截断 limit）与窗口前总数（用于 hasMore 近似）。
 */
export async function listProducts(
  executor: SqlExecutor,
  familyId: string,
  query: CatalogListQuery,
  window: number,
): Promise<readonly CatalogProductRow[]> {
  const params: unknown[] = [familyId];
  const where: string[] = ["p.status = 'active'"];
  if (query.scope === 'system') {
    where.push("p.scope = 'system' AND p.family_id IS NULL");
  } else if (query.scope === 'family') {
    where.push("p.scope = 'family' AND p.family_id = $1");
  } else if (query.scope === 'third_party_cache') {
    where.push("p.scope = 'third_party_cache'");
  } else {
    where.push("((p.scope = 'system' AND p.family_id IS NULL) OR (p.scope = 'family' AND p.family_id = $1))");
  }
  if (query.q !== undefined && query.q.length > 0) {
    params.push(`%${query.q.toLowerCase()}%`);
    const index = params.length;
    where.push(
      `(lower(p.name) LIKE $${index} OR lower(p.brand) LIKE $${index} OR lower(p.category) LIKE $${index}
        OR EXISTS (SELECT 1 FROM unnest(p.tags) tag WHERE lower(tag) LIKE $${index}))`,
    );
  }
  params.push(window);
  const result = await executor.query<CatalogProductRow>(
    `${PRODUCT_SELECT}
      WHERE ${where.join(' AND ')}
      GROUP BY p.id
      ORDER BY lower(p.name) ASC, p.id ASC
      LIMIT $${params.length}`,
    params,
  );
  return result.rows;
}

/** 统计家庭商品占用（用于 code 检查/诊断）。 */
export async function countFamilyProducts(executor: SqlExecutor, familyId: string): Promise<number> {
  const result = await executor.query<{ count: string }>(
    "SELECT count(*)::text AS count FROM catalog_products WHERE family_id = $1 AND status = 'active'",
    [familyId],
  );
  return Number(result.rows[0]?.count ?? '0');
}

/** 家庭内条码是否已被其他商品占用。 */
export async function familyBarcodeOwner(
  executor: SqlExecutor,
  familyId: string,
  barcode: string,
  excludeProductId?: string,
): Promise<string | null> {
  const result = await executor.query<{ product_id: string }>(
    `SELECT b.product_id FROM product_barcodes b
       JOIN catalog_products p ON p.id = b.product_id
      WHERE b.barcode = $1 AND p.scope = 'family' AND p.family_id = $2 AND p.status = 'active'
        AND ($3::uuid IS NULL OR p.id <> $3::uuid)
      LIMIT 1`,
    [barcode, familyId, excludeProductId ?? null],
  );
  return result.rows[0]?.product_id ?? null;
}

/** 插入家庭商品。 */
export async function insertFamilyProduct(
  executor: SqlExecutor,
  familyId: string,
  fields: FamilyProductFields,
): Promise<string> {
  const result = await executor.query<{ id: string }>(
    `INSERT INTO catalog_products
       (id, scope, family_id, name, brand, manufacturer, category, description, specs, packaging,
        color, size_cm, suggested_stock, suggested_place, tags, source_ref, status, version)
     VALUES ($1, 'family', $2, $3, $4, $5, $6, $7, $8::jsonb, $9::jsonb, $10, $11::jsonb, $12, $13, $14::text[], $15, 'active', 1)
     RETURNING id`,
    [
      randomUUID(),
      familyId,
      fields.name,
      fields.brand ?? null,
      fields.manufacturer ?? null,
      fields.category ?? null,
      fields.description ?? null,
      JSON.stringify(fields.specs ?? []),
      fields.packaging === undefined || fields.packaging === null ? null : JSON.stringify(fields.packaging),
      fields.color ?? null,
      fields.sizeCm === undefined || fields.sizeCm === null ? null : JSON.stringify(fields.sizeCm),
      fields.suggestedStock ?? null,
      fields.suggestedPlace ?? null,
      fields.tags ?? [],
      'family',
    ],
  );
  return result.rows[0]?.id as string;
}

/** 替换商品条码（先删后插；幂等）。 */
export async function replaceProductBarcodes(
  executor: SqlExecutor,
  productId: string,
  barcode: string | null | undefined,
): Promise<void> {
  await executor.query('DELETE FROM product_barcodes WHERE product_id = $1', [productId]);
  if (barcode !== null && barcode !== undefined) {
    await executor.query(
      `INSERT INTO product_barcodes (id, barcode, product_id, is_primary)
       VALUES ($1, $2, $3, true)
       ON CONFLICT (barcode, product_id) DO NOTHING`,
      [randomUUID(), barcode, productId],
    );
  }
}

/** 锁定家庭商品行（FOR UPDATE；先锁行再读聚合条码，避免 GROUP BY 与 FOR UPDATE 冲突）。 */
export async function lockFamilyProduct(
  executor: SqlExecutor,
  familyId: string,
  productId: string,
): Promise<CatalogProductRow | null> {
  const locked = await executor.query<{ id: string }>(
    'SELECT id FROM catalog_products WHERE id = $1 AND family_id = $2 FOR UPDATE',
    [productId, familyId],
  );
  if (locked.rows[0] === undefined) return null;
  return selectProductById(executor, productId);
}

/** 版本化更新家庭商品（只写出现的字段；返回新版本）。 */
export async function updateFamilyProduct(
  executor: SqlExecutor,
  productId: string,
  expectedVersion: number,
  fields: Partial<FamilyProductFields>,
): Promise<number> {
  const sets: string[] = [];
  const params: unknown[] = [productId, expectedVersion];
  const push = (column: string, value: unknown, cast = ''): void => {
    params.push(value);
    sets.push(`${column} = $${params.length}${cast}`);
  };
  if (fields.name !== undefined) push('name', fields.name);
  if (fields.brand !== undefined) push('brand', fields.brand);
  if (fields.manufacturer !== undefined) push('manufacturer', fields.manufacturer);
  if (fields.description !== undefined) push('description', fields.description);
  if (fields.category !== undefined) push('category', fields.category);
  if (fields.specs !== undefined) push('specs', JSON.stringify(fields.specs), '::jsonb');
  if (fields.packaging !== undefined) push('packaging', fields.packaging === null ? null : JSON.stringify(fields.packaging), '::jsonb');
  if (fields.color !== undefined) push('color', fields.color);
  if (fields.sizeCm !== undefined) push('size_cm', fields.sizeCm === null ? null : JSON.stringify(fields.sizeCm), '::jsonb');
  if (fields.suggestedStock !== undefined) push('suggested_stock', fields.suggestedStock);
  if (fields.suggestedPlace !== undefined) push('suggested_place', fields.suggestedPlace);
  if (fields.tags !== undefined) push('tags', [...fields.tags], '::text[]');
  const result = await executor.query<{ version: number }>(
    `UPDATE catalog_products
        SET ${sets.length === 0 ? 'version = version' : sets.join(', ')}, version = version + 1, updated_at = now()
      WHERE id = $1 AND version = $2 AND scope = 'family'
      RETURNING version`,
    params,
  );
  const row = result.rows[0];
  if (row === undefined) {
    const current = await executor.query<{ version: number }>(
      'SELECT version FROM catalog_products WHERE id = $1',
      [productId],
    );
    throw Object.assign(new Error('版本冲突'), { code: 'CONFLICT', currentVersion: current.rows[0]?.version });
  }
  return row.version;
}

/** 停用家庭商品（软状态；DELETE 端点 204）。 */
export async function deprecateFamilyProduct(
  executor: SqlExecutor,
  familyId: string,
  productId: string,
): Promise<boolean> {
  const result = await executor.query(
    `UPDATE catalog_products SET status = 'deprecated', version = version + 1, updated_at = now()
      WHERE id = $1 AND family_id = $2 AND status = 'active'`,
    [productId, familyId],
  );
  return (result.rowCount ?? 0) > 0;
}

/** 合并家庭商品：迁移条码、标记源商品 merged。 */
export async function mergeFamilyProducts(
  executor: SqlExecutor,
  familyId: string,
  sourceId: string,
  intoId: string,
): Promise<void> {
  await executor.query(
    `DELETE FROM product_barcodes b
      WHERE b.product_id = $1
        AND EXISTS (SELECT 1 FROM product_barcodes t WHERE t.product_id = $2 AND t.barcode = b.barcode)`,
    [sourceId, intoId],
  );
  await executor.query('UPDATE product_barcodes SET product_id = $2 WHERE product_id = $1', [sourceId, intoId]);
  await executor.query(
    `UPDATE catalog_products SET status = 'merged', merged_into_id = $2, version = version + 1, updated_at = now()
      WHERE id = $1 AND family_id = $3`,
    [sourceId, intoId, familyId],
  );
}

/**
 * 按 `source_ref` 写入或整条覆盖第三方永久正缓存，并替换该商品的条码映射。
 *
 * @param executor 系统事务执行器（第三方缓存 `family_id IS NULL`）。
 * @param fields 已完成 provider 归一的商品字段与内部源图信息。
 * @returns 商品 id（首次插入或命中部分唯一索引后更新同一行）。
 *
 * @remarks 冲突目标 `(source_ref) WHERE scope='third_party_cache' AND source_ref IS NOT NULL`
 * 必须与迁移 `0040` 的部分唯一索引一致；更新推进 `version` 供管理台 If-Match 使用。
 */
export async function upsertThirdPartyProduct(
  executor: SqlExecutor,
  fields: ThirdPartyProductFields,
): Promise<string> {
  const result = await executor.query<{ id: string }>(
    `INSERT INTO catalog_products
       (id, scope, family_id, name, brand, manufacturer, category, description, specs, packaging,
        color, size_cm, suggested_stock, suggested_place, tags, source_ref, source_image_url,
        source_image_fetched_at, status, version)
     VALUES ($1, 'third_party_cache', NULL, $2, $3, $4, $5, $6, $7::jsonb, NULL,
             NULL, NULL, NULL, NULL, '{}'::text[], $8, $9, $10, 'active', 1)
     ON CONFLICT (source_ref) WHERE scope = 'third_party_cache' AND source_ref IS NOT NULL
     DO UPDATE SET
       name = EXCLUDED.name,
       brand = EXCLUDED.brand,
       manufacturer = EXCLUDED.manufacturer,
       category = EXCLUDED.category,
       description = EXCLUDED.description,
       specs = EXCLUDED.specs,
       packaging = EXCLUDED.packaging,
       color = EXCLUDED.color,
       size_cm = EXCLUDED.size_cm,
       suggested_stock = EXCLUDED.suggested_stock,
       suggested_place = EXCLUDED.suggested_place,
       tags = EXCLUDED.tags,
       source_image_url = EXCLUDED.source_image_url,
       source_image_fetched_at = EXCLUDED.source_image_fetched_at,
       status = 'active',
       version = catalog_products.version + 1,
       updated_at = now()
     RETURNING id`,
    [
      randomUUID(),
      fields.name,
      fields.brand,
      fields.manufacturer,
      fields.category,
      fields.description,
      JSON.stringify(fields.specs),
      fields.sourceRef,
      fields.sourceImageUrl,
      fields.sourceImageFetchedAt,
    ],
  );
  const productId = result.rows[0]?.id as string;
  await replaceProductBarcodes(executor, productId, fields.barcode);
  return productId;
}

/**
 * 读取未收录负缓存（是否过期由调用方按时钟判断）。
 *
 * @param executor 系统事务执行器。
 * @param barcode 条码。
 * @param source 负缓存来源（固定 `showapi`）。
 * @returns 缓存行或 null。
 */
export async function selectNegativeCache(
  executor: SqlExecutor,
  barcode: string,
  source: string,
): Promise<NegativeCacheRow | null> {
  const result = await executor.query<NegativeCacheRow>(
    `SELECT payload, expires_at
       FROM catalog_lookup_cache
      WHERE barcode = $1 AND source = $2`,
    [barcode, source],
  );
  return result.rows[0] ?? null;
}

/**
 * 写入或覆盖未收录负缓存。
 *
 * @param executor 系统事务执行器。
 * @param input 条码、来源、最小 payload、取得时间与到期时间（应用层固定 7 天）。
 */
export async function upsertNegativeCache(
  executor: SqlExecutor,
  input: {
    readonly barcode: string;
    readonly source: string;
    readonly payload: Readonly<Record<string, unknown>>;
    readonly fetchedAt: Date;
    readonly expiresAt: Date;
  },
): Promise<void> {
  await executor.query(
    `INSERT INTO catalog_lookup_cache (barcode, source, payload, fetched_at, expires_at)
     VALUES ($1, $2, $3::jsonb, $4, $5)
     ON CONFLICT (barcode, source) DO UPDATE SET
       payload = EXCLUDED.payload,
       fetched_at = EXCLUDED.fetched_at,
       expires_at = EXCLUDED.expires_at`,
    [input.barcode, input.source, JSON.stringify(input.payload), input.fetchedAt, input.expiresAt],
  );
}

/**
 * 删除指定条码的未收录负缓存（正缓存写入或第三方缓存删除后清理）。
 *
 * @param executor 事务执行器。
 * @param barcodes 条码列表；空数组为 no-op。
 * @param source 负缓存来源（固定 `showapi`）。
 */
export async function deleteNegativeCache(
  executor: SqlExecutor,
  barcodes: readonly string[],
  source: string,
): Promise<void> {
  if (barcodes.length === 0) return;
  await executor.query(
    `DELETE FROM catalog_lookup_cache
      WHERE source = $2 AND barcode = ANY($1::text[])`,
    [barcodes, source],
  );
}

/**
 * 锁定第三方缓存商品行（`FOR UPDATE`；先锁行再读聚合条码，避免 GROUP BY 与 FOR UPDATE 冲突）。
 *
 * @param executor 系统事务执行器。
 * @param productId 商品 id。
 * @returns 仅 `scope='third_party_cache'` 时返回行；不存在或其它 scope 返回 null。
 */
export async function lockThirdPartyProduct(
  executor: SqlExecutor,
  productId: string,
): Promise<CatalogProductRow | null> {
  const locked = await executor.query<{ id: string }>(
    `SELECT id FROM catalog_products
      WHERE id = $1 AND scope = 'third_party_cache'
      FOR UPDATE`,
    [productId],
  );
  if (locked.rows[0] === undefined) return null;
  return selectProductById(executor, productId);
}

/**
 * 硬删除第三方缓存商品与其条码映射（调用方已在同一事务内锁行并校验版本）。
 *
 * @param executor 系统事务执行器。
 * @param productId 商品 id。
 */
export async function deleteThirdPartyProductRow(
  executor: SqlExecutor,
  productId: string,
): Promise<void> {
  await executor.query('DELETE FROM product_barcodes WHERE product_id = $1', [productId]);
  await executor.query(
    `DELETE FROM catalog_products WHERE id = $1 AND scope = 'third_party_cache'`,
    [productId],
  );
}

/** 商品目录审计记录。 */
export async function insertCatalogAudit(
  executor: SqlExecutor,
  input: {
    readonly familyId: string | null;
    readonly actorUserId: string | null;
    readonly action: string;
    readonly entityId: string;
    readonly requestId: string | null;
    readonly summary: Readonly<Record<string, unknown>>;
  },
): Promise<void> {
  await executor.query(
    `INSERT INTO audit_logs
       (id, family_id, actor_user_id, action, entity_type, entity_id, result, summary, request_id)
     VALUES ($1, $2, $3, $4, 'catalog_product', $5, 'success', $6::jsonb, $7)`,
    [
      randomUUID(),
      input.familyId,
      input.actorUserId,
      input.action,
      input.entityId,
      JSON.stringify(input.summary),
      input.requestId,
    ],
  );
}
