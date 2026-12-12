import { randomUUID } from 'node:crypto';

import type { QueryFn } from '../../db/query.js';

import { TRASH_RETENTION_DAYS } from './trash-policy.js';

/**
 * 物品域类型与仓储。
 *
 * 职责：`items`/`item_tags`/`tags`/`item_photos`/`item_favorites`/`item_events`/`item_moves`
 * 的读写；项目位置唯一性、软删/回收站、事件与移动流水均为只追加语义。
 *
 * 边界：库存/批次（`item_inventory`/`item_lots`/`stock_logs`）由 inventory 模块负责写入，
 * 本模块只读投影历史；媒体文件是否存在由 media 模块负责（照片只存 file_id 关联）。
 */

/** 可执行查询的最小接口。 */
export type Queryable = { query: QueryFn };

/** 物品行。 */
export interface ItemRow {
  id: string;
  cabinet_id: string | null;
  cell_id: string | null;
  container_id: string | null;
  name: string;
  description: string | null;
  category_id: string | null;
  quantity: string;
  unit: string;
  status: 'stored' | 'lent' | 'lost' | 'discarded' | 'donated' | 'wishlist';
  brand: string | null;
  barcode: string | null;
  manufacturer: string | null;
  model_name: string | null;
  color: string | null;
  material: string | null;
  dimensions_cm: { w: number; h: number; d: number } | null;
  attributes: Record<string, unknown>;
  packaging: unknown;
  specs: Array<{ label: string; value: string }>;
  purchase_date: string | null;
  purchase_price_cents: number | null;
  currency: string | null;
  warranty_until: string | null;
  expires_at: string | null;
  model_id: string | null;
  model_revision: number | null;
  model_revision_digest: string | null;
  model_override: Record<string, unknown>;
  last_used_at: Date | null;
  last_moved_at: Date | null;
  split_from_item_id: string | null;
  version: number;
  created_by: string | null;
  updated_by: string | null;
  deleted_by: string | null;
  created_at: Date;
  updated_at: Date;
  deleted_at: Date | null;
}

/** 物品照片行。 */
export interface ItemPhotoRow {
  id: string;
  file_id: string;
  sort_order: number;
}

/** 物品标签行。 */
export interface ItemTagRow {
  id: string;
  name: string;
  color: string | null;
}

/** 物品详情行（join 分类路径/房间/格位 key）。 */
export interface ItemDetailRow extends ItemRow {
  category_path: string | null;
  room_id: string | null;
  cell_key: string | null;
  is_favorite: boolean;
}

/** 分页查询参数。 */
export interface ItemsFilter {
  status?: string | undefined;
  roomId?: string | undefined;
  cabinetId?: string | undefined;
  containerId?: string | undefined;
  cellKey?: string | undefined;
  /** 分类筛选：uuid 按 id，其余按分类名或「父 / 子」路径文本。 */
  category?: string | undefined;
  /** 分类 id（精确）。 */
  categoryId?: string | undefined;
  /** 标签名（精确，大小写不敏感）。 */
  tag?: string | undefined;
  /** 标签 id（精确）。 */
  tagId?: string | undefined;
  favorite?: boolean | undefined;
  /** 只看当前借出中。 */
  borrowed?: boolean | undefined;
  /** 只看低库存（由 `riskItemIds` 传入风险 id 集合，口径来自 inventory 读模型）。 */
  low?: boolean | undefined;
  /** 只看临期/已过期（由 `riskItemIds` 传入风险 id 集合）。 */
  expiring?: boolean | undefined;
  /** 风险筛选命中的物品 id 集合（由 service 从 inventory 读模型解析后传入）。 */
  riskItemIds?: readonly string[] | undefined;
  inbox?: boolean | undefined;
  trash?: boolean | undefined;
  q?: string | undefined;
  sort: 'updatedAt' | 'createdAt' | 'name' | 'lastUsedAt';
}

/** UUID 文本形态（分类筛选兼容旧契约：`?category=中文` 不能被 `::uuid` 转换）。 */
const UUID_TEXT = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

/** 位置写入结果。 */
export interface PlacementState {
  cabinetId: string | null;
  cellId: string | null;
  containerId: string | null;
  cellKey: string | null;
}

/** 插入物品参数。 */
export interface InsertItemInput {
  id: string;
  familyId: string;
  name: string;
  description?: string | null | undefined;
  categoryId?: string | null | undefined;
  quantity: number;
  unit: string;
  brand?: string | null | undefined;
  barcode?: string | null | undefined;
  manufacturer?: string | null | undefined;
  modelName?: string | null | undefined;
  color?: string | null | undefined;
  material?: string | null | undefined;
  dimensionsCm?: { w: number; h: number; d: number } | null | undefined;
  attributes: Record<string, unknown>;
  packaging?: unknown;
  specs: Array<{ label: string; value: string }>;
  purchaseDate?: string | null | undefined;
  purchasePriceCents?: number | null | undefined;
  currency?: string | null | undefined;
  warrantyUntil?: string | null | undefined;
  expiresAt?: string | null | undefined;
  modelId?: string | null | undefined;
  modelRevision?: number | null | undefined;
  modelRevisionDigest?: string | null | undefined;
  modelOverride?: Record<string, unknown> | undefined;
  splitFromItemId?: string | null | undefined;
  placement: PlacementState;
  actorUserId: string;
  now: Date;
}

/** 物品列表行（摘要）。 */
export interface ItemSummaryRow extends ItemRow {
  category_path: string | null;
  cell_key: string | null;
  is_favorite: boolean;
  photo_count: number;
}

/** 排序字段 → SQL 列（白名单，禁止拼接用户输入）。 */
function sortColumn(sort: ItemsFilter['sort']): string {
  switch (sort) {
    case 'createdAt':
      return 'i.created_at';
    case 'name':
      return 'i.name';
    case 'lastUsedAt':
      return 'i.last_used_at';
    default:
      return 'i.updated_at';
  }
}

/** 查询物品列表（keyset 分页由调用方提供 cursor 条件）。 */
export async function listItems(
  db: Queryable,
  familyId: string,
  filter: ItemsFilter,
  memberId: string,
  options: { cursorKeys?: readonly string[] | undefined; cursorId?: string | undefined; limit: number },
): Promise<ItemSummaryRow[]> {
  const column = sortColumn(filter.sort);
  const params: unknown[] = [familyId, memberId];
  const where: string[] = ['i.family_id = $1'];
  const add = (value: unknown, clause: string) => {
    params.push(value);
    where.push(clause.replace('?', `$${params.length}`));
  };
  where.push(
    filter.trash === true
      // 回收站默认仅返回未到期项（30 天保留期内）；到期项对普通查询不可见，由 ops.cleanup 彻底删除。
      ? `i.deleted_at IS NOT NULL AND i.deleted_at > now() - interval '${TRASH_RETENTION_DAYS} days'`
      : 'i.deleted_at IS NULL',
  );
  if (filter.status !== undefined) add(filter.status, 'i.status = ?');
  if (filter.cabinetId !== undefined) add(filter.cabinetId, 'i.cabinet_id = ?');
  if (filter.containerId !== undefined) add(filter.containerId, 'i.container_id = ?');
  if (filter.cellKey !== undefined) add(filter.cellKey, 'COALESCE(c.cell_key, c2.cell_key) = ?');
  if (filter.roomId !== undefined) add(filter.roomId, 'b.room_id = ?');
  if (filter.categoryId !== undefined) add(filter.categoryId, 'i.category_id = ?::uuid');
  else if (filter.category !== undefined) {
    if (UUID_TEXT.test(filter.category)) {
      add(filter.category, 'i.category_id = ?::uuid');
    } else {
      params.push(filter.category);
      const value = `$${params.length}`;
      where.push(
        `(cat.name = ${value} OR cat_parent.name = ${value}
          OR (cat_parent.name || ' / ' || cat.name) = ${value})`,
      );
    }
  }
  if (filter.tagId !== undefined) {
    add(filter.tagId, `EXISTS (SELECT 1 FROM item_tags it
      WHERE it.item_id = i.id AND it.tag_id = ?::uuid)`);
  } else if (filter.tag !== undefined) {
    params.push(filter.tag);
    where.push(`EXISTS (SELECT 1 FROM item_tags it JOIN tags t ON t.id = it.tag_id
      WHERE it.item_id = i.id AND lower(t.name) = lower($${params.length}))`);
  }
  if (filter.borrowed === true) {
    where.push(`EXISTS (SELECT 1 FROM borrow_records br
      WHERE br.item_id = i.id AND br.family_id = i.family_id AND br.returned_at IS NULL)`);
  }
  if (filter.riskItemIds !== undefined) {
    if (filter.riskItemIds.length === 0) {
      where.push('false');
    } else {
      add([...new Set(filter.riskItemIds)], 'i.id = ANY(?::uuid[])');
    }
  }
  if (filter.favorite === true) {
    // 成员级收藏（ADR-145）：$2 = 当前请求成员；缺占位符会导致语法错误 500。
    where.push('EXISTS (SELECT 1 FROM item_favorites fv WHERE fv.item_id = i.id AND fv.member_id = $2)');
  }
  if (filter.inbox === true) {
    where.push('i.cell_id IS NULL AND i.container_id IS NULL');
  }
  if (filter.q !== undefined) {
    params.push(`%${filter.q}%`);
    where.push(`(i.name ILIKE $${params.length} OR i.description ILIKE $${params.length})`);
  }
  if (options.cursorKeys !== undefined && options.cursorId !== undefined) {
    // keyset：(sortKey, id) 元组比较，避免深分页 OFFSET。
    params.push(options.cursorKeys[0] ?? '');
    const keyParam = `$${params.length}`;
    params.push(options.cursorId);
    const idParam = `$${params.length}`;
    where.push(`(${column}, i.id) < (${keyParam}, ${idParam})`);
  }
  params.push(options.limit + 1);
  const result = await db.query<ItemSummaryRow>(
    `SELECT i.id, i.cabinet_id, i.cell_id, i.container_id, i.name, i.description, i.category_id,
            i.quantity::text, i.unit, i.status, i.brand, i.barcode, i.manufacturer, i.model_name,
            i.color, i.material, i.dimensions_cm,
            i.attributes, i.packaging, i.specs, i.purchase_date::text, i.purchase_price_cents, i.currency,
            i.warranty_until::text, i.expires_at::text, i.model_id, i.model_revision, i.model_revision_digest, i.model_override,
            i.last_used_at, i.last_moved_at, i.split_from_item_id, i.version, i.created_by, i.updated_by,
            i.deleted_by, i.created_at, i.updated_at, i.deleted_at,
            CASE WHEN cat.id IS NULL THEN NULL
                 WHEN cat_parent.id IS NULL THEN cat.name
                 ELSE cat_parent.name || ' / ' || cat.name END AS category_path,
            COALESCE(c.cell_key, c2.cell_key) AS cell_key,
            EXISTS (SELECT 1 FROM item_favorites f WHERE f.item_id = i.id AND f.member_id = $2) AS is_favorite,
            (SELECT count(*)::int FROM item_photos p WHERE p.item_id = i.id) AS photo_count
       FROM items i
       LEFT JOIN cabinets b ON b.id = i.cabinet_id
       LEFT JOIN cells c ON c.id = i.cell_id
       LEFT JOIN containers ctn ON ctn.id = i.container_id
       LEFT JOIN containers ctn_parent ON ctn_parent.id = ctn.parent_container_id
       LEFT JOIN cells c2 ON c2.id = COALESCE(ctn.cell_id, ctn_parent.cell_id)
       LEFT JOIN categories cat ON cat.id = i.category_id
       LEFT JOIN categories cat_parent ON cat_parent.id = cat.parent_id
      WHERE ${where.join(' AND ')}
      ORDER BY ${column} DESC, i.id DESC
      LIMIT $${params.length}`,
    params,
  );
  return result.rows;
}

/**
 * 统计家庭物品数（默认不含软删；inbox=true 仅待归位）。
 *
 * @param db 查询执行器。
 * @param familyId 家庭作用域。
 * @param filter inbox 过滤（无位置=待归位）。
 * @returns 物品数量。
 */
/** 库存模块端口：锁定物品行（不筛软删，调用方判断）。 */
export async function lockItemForInventory(
  db: Queryable,
  familyId: string,
  itemId: string,
): Promise<{
  id: string;
  version: number;
  quantity: string;
  unit: string;
  status: string;
  expires_at: string | null;
  deleted_at: Date | null;
} | null> {
  const result = await db.query<{
    id: string;
    version: number;
    quantity: string;
    unit: string;
    status: string;
    expires_at: string | null;
    deleted_at: Date | null;
  }>(
    `SELECT id, version, quantity::text, unit, status, expires_at::text, deleted_at
       FROM items WHERE id = $1 AND family_id = $2 FOR UPDATE`,
    [itemId, familyId],
  );
  return result.rows[0] ?? null;
}

/** 库存模块端口：同步 items.quantity 并递增版本。 */
export async function syncItemQuantity(
  db: Queryable,
  familyId: string,
  itemId: string,
  quantity: number,
  now: Date,
): Promise<{
  id: string;
  version: number;
  quantity: string;
  unit: string;
  status: string;
  expires_at: string | null;
  deleted_at: Date | null;
}> {
  const result = await db.query<{
    id: string;
    version: number;
    quantity: string;
    unit: string;
    status: string;
    expires_at: string | null;
    deleted_at: Date | null;
  }>(
    `UPDATE items SET quantity = $3, version = version + 1, updated_at = $4
      WHERE id = $1 AND family_id = $2
      RETURNING id, version, quantity::text, unit, status, expires_at::text, deleted_at`,
    [itemId, familyId, quantity, now],
  );
  return result.rows[0]!;
}

/** 库存模块端口：批量读取物品级到期日（ISO date 字符串；无批次时用于临期派生）。 */
export async function getItemExpiries(
  db: Queryable,
  familyId: string,
  itemIds: readonly string[],
): Promise<Map<string, string | null>> {
  if (itemIds.length === 0) return new Map();
  const result = await db.query<{ id: string; expires_at: string | null }>(
    `SELECT id, expires_at::text AS expires_at FROM items
      WHERE family_id = $1 AND id = ANY($2::uuid[])`,
    [familyId, [...new Set(itemIds)]],
  );
  return new Map(result.rows.map((row) => [row.id, row.expires_at]));
}

/** 读取家庭库存设置（settings.inventory；缺省回默认口径）。 */
export async function getFamilyInventorySettings(
  db: Queryable,
  familyId: string,
): Promise<{ lowRatio: number; expiringWarnDays: number; timezone: string | null }> {
  const result = await db.query<{ settings: unknown }>(
    'SELECT settings FROM families WHERE id = $1',
    [familyId],
  );
  const settings = (result.rows[0]?.settings ?? {}) as {
    timezone?: unknown;
    inventory?: { lowRatio?: unknown; expiringWarnDays?: unknown };
  };
  const lowRatio = Number(settings.inventory?.lowRatio);
  const expiringWarnDays = Number(settings.inventory?.expiringWarnDays);
  return {
    lowRatio: Number.isFinite(lowRatio) && lowRatio >= 0 && lowRatio <= 1 ? lowRatio : 0.25,
    expiringWarnDays:
      Number.isInteger(expiringWarnDays) && expiringWarnDays >= 0 && expiringWarnDays <= 180
        ? expiringWarnDays
        : 30,
    timezone: typeof settings.timezone === 'string' ? settings.timezone : null,
  };
}

export async function countItems(
  db: Queryable,
  familyId: string,
  filter: { inbox?: boolean | undefined } = {},
): Promise<number> {
  const where = ['family_id = $1', 'deleted_at IS NULL'];
  if (filter.inbox === true) {
    where.push('cell_id IS NULL', 'container_id IS NULL');
  }
  const result = await db.query<{ count: string }>(
    `SELECT count(*)::text AS count FROM items WHERE ${where.join(' AND ')}`,
    [familyId],
  );
  return Number(result.rows[0]?.count ?? '0');
}

/** 读取物品详情（含分类路径/房间/格位 key/收藏）。 */
export async function getItem(db: Queryable, familyId: string, itemId: string, memberId: string): Promise<ItemDetailRow | null> {
  const result = await db.query<ItemDetailRow>(
    `SELECT i.*, i.quantity::text, i.purchase_date::text, i.warranty_until::text, i.expires_at::text,
            COALESCE(c.cell_key, c2.cell_key) AS cell_key, b.room_id,
            EXISTS (SELECT 1 FROM item_favorites f WHERE f.item_id = i.id AND f.member_id = $3) AS is_favorite,
            CASE WHEN cat.id IS NULL THEN NULL
                 WHEN cat_parent.id IS NULL THEN cat.name
                 ELSE cat_parent.name || ' / ' || cat.name END AS category_path
       FROM items i
       LEFT JOIN cells c ON c.id = i.cell_id
       LEFT JOIN cabinets b ON b.id = i.cabinet_id
       LEFT JOIN containers ctn ON ctn.id = i.container_id
       LEFT JOIN containers ctn_parent ON ctn_parent.id = ctn.parent_container_id
       LEFT JOIN cells c2 ON c2.id = COALESCE(ctn.cell_id, ctn_parent.cell_id)
       LEFT JOIN categories cat ON cat.id = i.category_id
       LEFT JOIN categories cat_parent ON cat_parent.id = cat.parent_id
      WHERE i.id = $1 AND i.family_id = $2`,
    [itemId, familyId, memberId],
  );
  return result.rows[0] ?? null;
}

/** 插入物品。 */
export async function insertItem(db: Queryable, input: InsertItemInput): Promise<ItemRow> {
  const result = await db.query<ItemRow>(
    `INSERT INTO items
       (id, family_id, cabinet_id, cell_id, container_id, name, description, category_id, quantity, unit,
        status, brand, barcode, color, material, dimensions_cm, attributes, packaging, specs,
        purchase_date, purchase_price_cents, currency, warranty_until, expires_at,
        model_id, model_revision, model_revision_digest, model_override, split_from_item_id, created_by, updated_by, created_at, updated_at,
        manufacturer, model_name)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'stored',$11,$12,$13,$14,$15::jsonb,$16::jsonb,$17::jsonb,$18::jsonb,
             $19,$20,$21,$22,$23,$24,$25,$26,$27::jsonb,$28,$29,$29,$30,$30,$31,$32)
     RETURNING *`,
    [
      input.id, input.familyId, input.placement.cabinetId, input.placement.cellId, input.placement.containerId,
      input.name, input.description ?? null, input.categoryId ?? null, input.quantity, input.unit,
      input.brand ?? null, input.barcode ?? null, input.color ?? null, input.material ?? null,
      input.dimensionsCm === undefined || input.dimensionsCm === null ? null : JSON.stringify(input.dimensionsCm),
      JSON.stringify(input.attributes), input.packaging === undefined ? null : JSON.stringify(input.packaging),
      JSON.stringify(input.specs), input.purchaseDate ?? null, input.purchasePriceCents ?? null,
      input.currency ?? null, input.warrantyUntil ?? null, input.expiresAt ?? null,
      input.modelId ?? null, input.modelRevision ?? null, input.modelRevisionDigest ?? null,
      JSON.stringify(input.modelOverride ?? {}),
      input.splitFromItemId ?? null,
      input.actorUserId, input.now, input.manufacturer ?? null, input.modelName ?? null,
    ],
  );
  return result.rows[0]!;
}

/** 更新物品属性（If-Match 版本 CAS；位置/照片/库存/批次不在此更新）。 */
export async function updateItem(
  db: Queryable,
  input: {
    familyId: string;
    itemId: string;
    expectedVersion: number;
    actorUserId: string;
    now: Date;
    patch: Record<string, unknown>;
  },
): Promise<ItemRow | null> {
  const allowed: Array<[string, string]> = [
    ['name', 'name'], ['description', 'description'], ['category_id', 'category_id'],
    ['brand', 'brand'], ['barcode', 'barcode'], ['manufacturer', 'manufacturer'], ['model_name', 'model_name'],
    ['color', 'color'], ['material', 'material'],
    ['dimensions_cm', 'dimensions_cm'], ['attributes', 'attributes'], ['packaging', 'packaging'],
    ['specs', 'specs'], ['purchase_date', 'purchase_date'], ['purchase_price_cents', 'purchase_price_cents'],
    ['currency', 'currency'], ['warranty_until', 'warranty_until'], ['expires_at', 'expires_at'],
    ['status', 'status'], ['quantity', 'quantity'], ['unit', 'unit'], ['model_id', 'model_id'],
    ['model_revision', 'model_revision'], ['model_revision_digest', 'model_revision_digest'],
    ['model_override', 'model_override'],
  ];
  const sets: string[] = [];
  const params: unknown[] = [input.itemId, input.familyId, input.expectedVersion, input.actorUserId, input.now];
  const JSONB_COLUMNS = new Set(['dimensions_cm', 'attributes', 'packaging', 'specs', 'model_override']);
  for (const [key, column] of allowed) {
    if (input.patch[key] === undefined) continue;
    // node-postgres 会把 JS 数组序列化成 Postgres 数组字面量（{"..."}），再 ::jsonb 会报
    // invalid input syntax for type json；JSONB 列必须显式 JSON.stringify。
    params.push(JSONB_COLUMNS.has(column) ? JSON.stringify(input.patch[key]) : input.patch[key]);
    const value = `$${params.length}`;
    const cast = JSONB_COLUMNS.has(column)
      ? `${value}::jsonb`
      : column === 'quantity'
        ? `${value}::numeric`
        : value;
    sets.push(`${column} = ${cast}`);
  }
  if (sets.length === 0) return null;
  const result = await db.query<ItemRow>(
    `UPDATE items SET ${sets.join(', ')}, version = version + 1, updated_by = $4, updated_at = $5
      WHERE id = $1 AND family_id = $2 AND version = $3 AND deleted_at IS NULL
      RETURNING *`,
    params,
  );
  return result.rows[0] ?? null;
}

/** 软删物品（版本递增，返回新版本与删除时间）。 */
export async function softDeleteItem(
  db: Queryable,
  input: { familyId: string; itemId: string; expectedVersion: number; actorUserId: string; now: Date },
): Promise<{ version: number; deleted_at: Date } | null> {
  const result = await db.query<{ version: number; deleted_at: Date }>(
    `UPDATE items SET deleted_at = $5, deleted_by = $4, version = version + 1, updated_by = $4, updated_at = $5
      WHERE id = $1 AND family_id = $2 AND version = $3 AND deleted_at IS NULL
      RETURNING version, deleted_at`,
    [input.itemId, input.familyId, input.expectedVersion, input.actorUserId, input.now],
  );
  return result.rows[0] ?? null;
}

/** 恢复软删物品。 */
export async function restoreItem(
  db: Queryable,
  familyId: string,
  itemId: string,
  actorUserId: string,
  now: Date,
  requestId?: string,
): Promise<ItemRow | null> {
  const current = await db.query<ItemRow & { cell_key: string | null }>(
    `SELECT i.*, ce.cell_key
       FROM items i
       LEFT JOIN cells ce ON ce.id = i.cell_id
      WHERE i.id = $1 AND i.family_id = $2 AND i.deleted_at IS NOT NULL
        AND i.deleted_at > now() - interval '${TRASH_RETENTION_DAYS} days'
      FOR UPDATE OF i`,
    [itemId, familyId],
  );
  const trashItem = current.rows[0];
  if (trashItem === undefined) return null;

  const position = await db.query<{
    cabinet_ok: boolean;
    cell_ok: boolean;
    container_ok: boolean;
  }>(
    `SELECT
       ($1::uuid IS NULL OR EXISTS (
         SELECT 1 FROM cabinets c WHERE c.id = $1 AND c.family_id = $2 AND c.deleted_at IS NULL
       )) AS cabinet_ok,
       ($3::uuid IS NULL OR EXISTS (
         SELECT 1 FROM cells ce JOIN cabinets c ON c.id = ce.cabinet_id
          WHERE ce.id = $3 AND ce.family_id = $2 AND ce.deleted_at IS NULL AND c.deleted_at IS NULL
       )) AS cell_ok,
       ($4::uuid IS NULL OR EXISTS (
         SELECT 1 FROM containers ct JOIN cabinets c ON c.id = ct.cabinet_id
          WHERE ct.id = $4 AND ct.family_id = $2 AND ct.deleted_at IS NULL AND c.deleted_at IS NULL
       )) AS container_ok`,
    [trashItem.cabinet_id, familyId, trashItem.cell_id, trashItem.container_id],
  );
  const positionRow = position.rows[0];
  const positionValid =
    positionRow !== undefined && positionRow.cabinet_ok && positionRow.cell_ok && positionRow.container_ok;

  if (positionValid) {
    const result = await db.query<ItemRow>(
      `UPDATE items SET deleted_at = NULL, deleted_by = NULL, version = version + 1, updated_by = $3, updated_at = $4
        WHERE id = $1 AND family_id = $2 AND deleted_at IS NOT NULL
          AND deleted_at > now() - interval '${TRASH_RETENTION_DAYS} days'
        RETURNING *`,
      [itemId, familyId, actorUserId, now],
    );
    return result.rows[0] ?? null;
  }

  // 原位置（柜体/格位/收纳盒）已删除：恢复到待归位，保留移动历史。
  const result = await db.query<ItemRow>(
    `UPDATE items SET deleted_at = NULL, deleted_by = NULL,
            cabinet_id = NULL, cell_id = NULL, container_id = NULL,
            version = version + 1, updated_by = $3, updated_at = $4, last_moved_at = $4
      WHERE id = $1 AND family_id = $2 AND deleted_at IS NOT NULL
        AND deleted_at > now() - interval '${TRASH_RETENTION_DAYS} days'
      RETURNING *`,
    [itemId, familyId, actorUserId, now],
  );
  const restored = result.rows[0] ?? null;
  if (restored !== null) {
    await db.query(
      `INSERT INTO item_moves (id, family_id, item_id, from_state, to_state, reason, actor_user_id, request_id, created_at)
       VALUES ($1,$2,$3,$4::jsonb,$5::jsonb,'inbox_restore',$6,$7,$8)`,
      [
        randomUUID(),
        familyId,
        itemId,
        JSON.stringify({
          cabinetId: trashItem.cabinet_id,
          cellId: trashItem.cell_id,
          containerId: trashItem.container_id,
          cellKey: trashItem.cell_key,
        }),
        JSON.stringify({ cabinetId: null, cellId: null, containerId: null, cellKey: null }),
        actorUserId,
        requestId ?? null,
        now,
      ],
    );
  }
  return restored;
}

/** 彻底删除物品（P1 边界；关联照片/标签/收藏/事件按 FK 级联或先清理）。 */
export async function purgeItem(db: Queryable, familyId: string, itemId: string): Promise<boolean> {
  await db.query('DELETE FROM item_photos WHERE item_id = $1', [itemId]);
  await db.query('DELETE FROM item_tags WHERE item_id = $1', [itemId]);
  await db.query('DELETE FROM item_favorites WHERE item_id = $1', [itemId]);
  const result = await db.query('DELETE FROM items WHERE id = $1 AND family_id = $2', [itemId, familyId]);
  return (result.rowCount ?? 0) > 0;
}

/** 更新物品位置并记录移动流水。 */
export async function moveItem(
  db: Queryable,
  input: {
    familyId: string;
    itemId: string;
    expectedVersion: number;
    actorUserId: string;
    requestId: string;
    from: PlacementState;
    to: PlacementState;
    reason: 'move' | 'inbox_restore';
    now: Date;
  },
): Promise<ItemRow | null> {
  const result = await db.query<ItemRow>(
    `UPDATE items SET cabinet_id = $4, cell_id = $5, container_id = $6,
            version = version + 1, updated_by = $7, updated_at = $8, last_moved_at = $8
      WHERE id = $1 AND family_id = $2 AND version = $3 AND deleted_at IS NULL
      RETURNING *`,
    [input.itemId, input.familyId, input.expectedVersion, input.to.cabinetId, input.to.cellId, input.to.containerId, input.actorUserId, input.now],
  );
  const row = result.rows[0] ?? null;
  if (row !== null) {
    await db.query(
      `INSERT INTO item_moves (id, family_id, item_id, from_state, to_state, reason, actor_user_id, request_id, created_at)
       VALUES ($1,$2,$3,$4::jsonb,$5::jsonb,$6,$7,$8,$9)`,
      [
        randomUUID(), input.familyId, input.itemId,
        JSON.stringify(input.from), JSON.stringify(input.to), input.reason,
        input.actorUserId, input.requestId, input.now,
      ],
    );
  }
  return row;
}

/** 列出物品标签。 */
export async function listItemTags(db: Queryable, itemId: string): Promise<ItemTagRow[]> {
  const result = await db.query<ItemTagRow>(
    `SELECT t.id, t.name, t.color FROM item_tags it JOIN tags t ON t.id = it.tag_id
      WHERE it.item_id = $1 ORDER BY t.name ASC`,
    [itemId],
  );
  return result.rows;
}

/** 覆盖物品标签关联。 */
export async function replaceItemTags(db: Queryable, familyId: string, itemId: string, tagIds: readonly string[]): Promise<void> {
  await db.query('DELETE FROM item_tags WHERE item_id = $1', [itemId]);
  if (tagIds.length === 0) return;
  await db.query(
    `INSERT INTO item_tags (item_id, tag_id)
     SELECT $1::uuid, t.id FROM tags t WHERE t.family_id = $2 AND t.id = ANY($3::uuid[])`,
    [itemId, familyId, tagIds],
  );
}

/** 列出物品照片。 */
export async function listItemPhotos(db: Queryable, itemId: string): Promise<ItemPhotoRow[]> {
  const result = await db.query<ItemPhotoRow>(
    'SELECT id, file_id, sort_order FROM item_photos WHERE item_id = $1 ORDER BY sort_order ASC, created_at ASC',
    [itemId],
  );
  return result.rows;
}

/** 添加照片（调用方保证数量与排序）。 */
export async function insertItemPhotos(
  db: Queryable,
  familyId: string,
  itemId: string,
  fileIds: readonly string[],
  startOrder: number,
  now: Date,
): Promise<void> {
  for (const [index, fileId] of fileIds.entries()) {
    await db.query(
      `INSERT INTO item_photos (id, family_id, item_id, file_id, sort_order, created_at)
       VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (item_id, file_id) DO NOTHING`,
      [randomUUID(), familyId, itemId, fileId, startOrder + index, now],
    );
  }
}

/** 更新照片排序/主图。 */
export async function updateItemPhoto(
  db: Queryable,
  itemId: string,
  photoId: string,
  patch: { sortOrder?: number | undefined; isPrimary?: boolean | undefined },
): Promise<void> {
  if (patch.isPrimary === true) {
    await db.query('UPDATE item_photos SET sort_order = sort_order + 1 WHERE item_id = $1', [itemId]);
    await db.query('UPDATE item_photos SET sort_order = 0 WHERE id = $1 AND item_id = $2', [photoId, itemId]);
    return;
  }
  if (patch.sortOrder !== undefined) {
    await db.query('UPDATE item_photos SET sort_order = $3 WHERE id = $1 AND item_id = $2', [photoId, itemId, patch.sortOrder]);
  }
}

/** 删除照片并顺延主图（最小 sort_order 自动成为主图）。 */
export async function deleteItemPhoto(db: Queryable, itemId: string, photoId: string): Promise<void> {
  await db.query('DELETE FROM item_photos WHERE id = $1 AND item_id = $2', [photoId, itemId]);
  const remaining = await db.query<{ id: string }>(
    'SELECT id FROM item_photos WHERE item_id = $1 ORDER BY sort_order ASC, created_at ASC',
    [itemId],
  );
  for (const [index, row] of remaining.rows.entries()) {
    await db.query('UPDATE item_photos SET sort_order = $2 WHERE id = $1', [row.id, index]);
  }
}

/** 统计物品照片数。 */
export async function countItemPhotos(db: Queryable, itemId: string): Promise<number> {
  const result = await db.query<{ count: string }>('SELECT count(*)::text AS count FROM item_photos WHERE item_id = $1', [itemId]);
  return Number(result.rows[0]?.count ?? '0');
}

/** 收藏切换（成员级）。 */
export async function setFavorite(db: Queryable, memberId: string, itemId: string, isFavorite: boolean, now: Date): Promise<void> {
  if (isFavorite) {
    await db.query(
      'INSERT INTO item_favorites (member_id, item_id, created_at) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING',
      [memberId, itemId, now],
    );
  } else {
    await db.query('DELETE FROM item_favorites WHERE member_id = $1 AND item_id = $2', [memberId, itemId]);
  }
}

/** 写入物品事件（只追加）。 */
export async function insertItemEvent(
  db: Queryable,
  input: {
    familyId: string;
    itemId: string;
    eventType: 'created' | 'status_changed' | 'model_changed' | 'lot_changed' | 'inventory_changed';
    payload: Record<string, unknown>;
    actorUserId: string | null;
    requestId: string | null;
    now: Date;
  },
): Promise<void> {
  await db.query(
    `INSERT INTO item_events (id, family_id, item_id, event_type, payload, actor_user_id, request_id, created_at)
     VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7,$8)`,
    [randomUUID(), input.familyId, input.itemId, input.eventType, JSON.stringify(input.payload), input.actorUserId, input.requestId, input.now],
  );
}

/** 历史投影原始行（item_events + item_moves + stock_logs + borrow_records）。 */
export async function listHistoryRows(
  db: Queryable,
  familyId: string,
  itemId: string,
  limit: number,
  offset: number,
): Promise<Array<{ kind: string; id: string; at: Date; payload: Record<string, unknown>; actor_user_id: string | null; display_name: string | null; event_type: string }>> {
  const result = await db.query<{
    kind: string; id: string; at: Date; payload: Record<string, unknown>;
    actor_user_id: string | null; display_name: string | null; event_type: string;
  }>(
    `SELECT * FROM (
       SELECT 'event' AS kind, e.id, e.created_at AS at, e.payload,
              e.actor_user_id, u.display_name, e.event_type
         FROM item_events e LEFT JOIN users u ON u.id = e.actor_user_id
        WHERE e.item_id = $1 AND e.family_id = $2
       UNION ALL
       SELECT 'move' AS kind, m.id, m.created_at AS at,
              jsonb_build_object('from', m.from_state, 'to', m.to_state, 'reason', m.reason) AS payload,
              m.actor_user_id, u2.display_name, 'moved' AS event_type
         FROM item_moves m LEFT JOIN users u2 ON u2.id = m.actor_user_id
        WHERE m.item_id = $1 AND m.family_id = $2
       UNION ALL
       SELECT 'stock' AS kind, s.id, s.created_at AS at,
              jsonb_build_object('action', s.action, 'amount', s.amount, 'note', s.note) AS payload,
              s.by_member_id, u3.display_name, 'inventory_changed' AS event_type
         FROM stock_logs s LEFT JOIN users u3 ON u3.id = s.by_member_id
        WHERE s.item_id = $1 AND s.family_id = $2
       UNION ALL
       SELECT 'borrow' AS kind, b.id, COALESCE(b.returned_at, b.out_at) AS at,
              jsonb_build_object('outAt', b.out_at, 'dueAt', b.due_at, 'returnedAt', b.returned_at,
                                 'borrowerMemberId', b.borrower_member_id, 'borrowerName', b.borrower_name,
                                 'quantity', b.quantity, 'note', b.note) AS payload,
              NULL AS actor_user_id, NULL AS display_name,
              CASE WHEN b.returned_at IS NULL THEN 'lent' ELSE 'returned' END AS event_type
         FROM borrow_records b
        WHERE b.item_id = $1 AND b.family_id = $2
     ) history
     ORDER BY at DESC, id DESC
     LIMIT $3 OFFSET $4`,
    [itemId, familyId, limit, offset],
  );
  return result.rows;
}

/** 统计历史条目数。 */
export async function countHistoryRows(db: Queryable, familyId: string, itemId: string): Promise<number> {
  const result = await db.query<{ count: string }>(
    `SELECT (
       (SELECT count(*) FROM item_events WHERE item_id = $1 AND family_id = $2)
       + (SELECT count(*) FROM item_moves WHERE item_id = $1 AND family_id = $2)
       + (SELECT count(*) FROM stock_logs WHERE item_id = $1 AND family_id = $2)
       + (SELECT count(*) FROM borrow_records WHERE item_id = $1 AND family_id = $2)
     )::text AS count`,
    [itemId, familyId],
  );
  return Number(result.rows[0]?.count ?? '0');
}

/** 当前借出状态行（详情投影 `ItemDTO.activeBorrow`）。 */
export interface ActiveBorrowRow {
  readonly id: string;
  readonly borrower_member_id: string | null;
  readonly borrower_name: string;
  readonly quantity: string;
  readonly out_at: Date;
  readonly due_at: Date | null;
}

/**
 * 读取物品当前未归还的借出记录（同一物品最多一条，由部分唯一索引保证）。
 *
 * @param db 查询执行器。
 * @param familyId 家庭作用域。
 * @param itemId 物品 id。
 * @returns 借出状态行；未借出返回 null。
 */
export async function getActiveBorrow(
  db: Queryable,
  familyId: string,
  itemId: string,
): Promise<ActiveBorrowRow | null> {
  const result = await db.query<ActiveBorrowRow>(
    `SELECT b.id, b.borrower_member_id,
            COALESCE(NULLIF(m.nickname, ''), u.display_name, b.borrower_name, '家人') AS borrower_name,
            b.quantity::text, b.out_at, b.due_at
       FROM borrow_records b
       LEFT JOIN family_members m ON m.id = b.borrower_member_id AND m.family_id = b.family_id
       LEFT JOIN users u ON u.id = m.user_id
      WHERE b.family_id = $1 AND b.item_id = $2 AND b.returned_at IS NULL
      LIMIT 1`,
    [familyId, itemId],
  );
  return result.rows[0] ?? null;
}

/** 借还记录列表行（含物品摘要与借出人展示名）。 */
export interface BorrowListRow {
  readonly id: string;
  readonly item_id: string;
  readonly item_name: string;
  readonly primary_file_id: string | null;
  readonly borrower_member_id: string | null;
  readonly borrower_name: string;
  readonly quantity: string;
  readonly out_at: Date;
  readonly due_at: Date | null;
  readonly returned_at: Date | null;
  readonly note: string | null;
  readonly version: number;
  readonly cursor_at: string;
}

/** 借还记录筛选：未归还（含逾期）/仅逾期/已归还/全部。 */
export type BorrowListStatus = 'active' | 'overdue' | 'returned' | 'all';

/**
 * 查询家庭借还记录（keyset 游标：`out_at` + `id` 倒序）。
 *
 * @param db 查询执行器。
 * @param familyId 家庭作用域。
 * @param status 状态筛选。
 * @param cursor 上一页游标（out_at 的数据库微秒文本与 id）；首页为 null。
 * @param limit 每页条数（调用方加 1 判断 hasMore）。
 * @returns 借还记录行。
 */
export async function listBorrowRecords(
  db: Queryable,
  familyId: string,
  status: BorrowListStatus,
  cursor: { outAt: string; id: string } | null,
  limit: number,
): Promise<BorrowListRow[]> {
  const params: unknown[] = [familyId];
  const where: string[] = ['b.family_id = $1'];
  if (status === 'active') where.push('b.returned_at IS NULL');
  else if (status === 'overdue') where.push('b.returned_at IS NULL', 'b.due_at IS NOT NULL', 'b.due_at < now()');
  else if (status === 'returned') where.push('b.returned_at IS NOT NULL');
  if (cursor !== null) {
    params.push(cursor.outAt, cursor.id);
    where.push(`(b.out_at, b.id) < ($${params.length - 1}::timestamptz, $${params.length}::uuid)`);
  }
  params.push(limit);
  const result = await db.query<BorrowListRow>(
    `SELECT b.id, b.item_id, i.name AS item_name,
            (SELECT p.file_id FROM item_photos p
              WHERE p.item_id = i.id ORDER BY p.sort_order ASC, p.created_at ASC LIMIT 1) AS primary_file_id,
            b.borrower_member_id,
            COALESCE(NULLIF(m.nickname, ''), u.display_name, b.borrower_name, '家人') AS borrower_name,
            b.quantity::text, b.out_at, b.due_at, b.returned_at, b.note, b.version,
            to_char(b.out_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_at
       FROM borrow_records b
       JOIN items i ON i.id = b.item_id AND i.family_id = b.family_id
       LEFT JOIN family_members m ON m.id = b.borrower_member_id AND m.family_id = b.family_id
       LEFT JOIN users u ON u.id = m.user_id
      WHERE ${where.join(' AND ')}
      ORDER BY b.out_at DESC, b.id DESC
      LIMIT $${params.length}`,
    params,
  );
  return result.rows;
}

/**
 * 读取家庭内成员展示名（借出人校验/审计用）。
 *
 * @param db 查询执行器。
 * @param familyId 家庭作用域。
 * @param memberId 成员 id。
 * @returns 展示名；成员不存在/跨家庭返回 null。
 */
export async function getFamilyMemberDisplayName(
  db: Queryable,
  familyId: string,
  memberId: string,
): Promise<string | null> {
  const result = await db.query<{ display_name: string }>(
    `SELECT COALESCE(NULLIF(m.nickname, ''), u.display_name, '家人') AS display_name
       FROM family_members m JOIN users u ON u.id = m.user_id
      WHERE m.id = $1 AND m.family_id = $2`,
    [memberId, familyId],
  );
  return result.rows[0]?.display_name ?? null;
}
