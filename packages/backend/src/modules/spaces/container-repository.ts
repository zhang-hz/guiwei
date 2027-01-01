import type { QueryFn } from '../../db/query.js';

/**
 * 空间域容器仓储（格位内收纳盒：创建/读取/更新/排序/移动/软删/恢复/彻底删除）。
 *
 * 职责：容器 SQL 与行映射；家庭过滤显式参数；子容器不写格位，读取时用直接父容器的格位
 * 派生 `cell_key`；整体移动与删除时的子盒/物品位置同步、子盒提升与叠放槽位分配由 service 决策，
 * 本模块只提供行级更新；删除只软删，彻底删除仅管理可用。
 * 边界：叠放合法性（STACK_CONFLICT）与内容物去向由 service 决策；容量只读展示。
 * 按格位筛选只匹配容器自身的 `cell_id`，因此只返回顶层容器；待归位筛选只匹配
 * `cell_id` 与 `parent_container_id` 同时为空的行。
 */

/** 可执行查询的最小接口。 */
export type Queryable = { query: QueryFn };

/** 容器行。 */
export interface ContainerRow {
  id: string;
  cabinet_id: string;
  cell_id: string | null;
  parent_container_id: string | null;
  kind: 'box' | 'basket' | 'divider' | 'stack';
  name: string;
  color: string | null;
  capacity_points: string | null;
  compartments: Record<string, unknown>;
  placement_layer: number;
  placement_column: number;
  placement_units: number;
  depth: number;
  sort_order: number;
  version: number;
  deleted_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

/** 容器行 + 展示关联字段。 */
export interface ContainerListRow extends ContainerRow {
  /** 所在格位 key；子容器取直接父容器所在格位，待归位或父容器无格位时为 null。 */
  cell_key: string | null;
  item_count: number;
  child_count: number;
}

const CONTAINER_COLUMNS_PLAIN = `id, cabinet_id, cell_id, parent_container_id, kind, name, color,
  capacity_points::text, compartments, placement_layer, placement_column, placement_units,
  depth, sort_order, version, deleted_at, created_at, updated_at`;

const CONTAINER_COLUMNS = `k.id, k.cabinet_id, k.cell_id, k.parent_container_id, k.kind, k.name, k.color,
  k.capacity_points::text, k.compartments, k.placement_layer, k.placement_column, k.placement_units,
  k.depth, k.sort_order, k.version, k.deleted_at, k.created_at, k.updated_at`;

/** 按查询条件列出容器。 */
export async function listContainers(
  db: Queryable,
  familyId: string,
  query: { cabinetId?: string | undefined; inbox?: boolean | undefined; trash?: boolean | undefined; cellId?: string | undefined },
): Promise<ContainerListRow[]> {
  const result = await db.query<ContainerListRow>(
    `SELECT ${CONTAINER_COLUMNS}, COALESCE(c.cell_key, pc.cell_key) AS cell_key,
            (SELECT count(*)::int FROM items i WHERE i.container_id = k.id AND i.deleted_at IS NULL) AS item_count,
            (SELECT count(*)::int FROM containers ch WHERE ch.parent_container_id = k.id AND ch.deleted_at IS NULL) AS child_count
       FROM containers k
       LEFT JOIN cells c ON c.id = k.cell_id
       LEFT JOIN containers p ON p.id = k.parent_container_id
       LEFT JOIN cells pc ON pc.id = p.cell_id
      WHERE k.family_id = $1
        AND ($2::uuid IS NULL OR k.cabinet_id = $2)
        AND ($3::uuid IS NULL OR k.cell_id = $3)
        AND (($4::boolean = true AND k.deleted_at IS NOT NULL) OR ($4::boolean = false AND k.deleted_at IS NULL))
        AND ($5::boolean = false OR (k.cell_id IS NULL AND k.parent_container_id IS NULL))
      ORDER BY k.sort_order ASC, k.created_at ASC, k.id ASC`,
    [familyId, query.cabinetId ?? null, query.cellId ?? null, query.trash ?? false, query.inbox ?? false],
  );
  return result.rows;
}

/** 取容器（家庭内）。 */
export async function getContainer(
  db: Queryable,
  familyId: string,
  containerId: string,
  options: { includeDeleted?: boolean } = {},
): Promise<ContainerListRow | null> {
  const result = await db.query<ContainerListRow>(
    `SELECT ${CONTAINER_COLUMNS}, COALESCE(c.cell_key, pc.cell_key) AS cell_key,
            (SELECT count(*)::int FROM items i WHERE i.container_id = k.id AND i.deleted_at IS NULL) AS item_count,
            (SELECT count(*)::int FROM containers ch WHERE ch.parent_container_id = k.id AND ch.deleted_at IS NULL) AS child_count
       FROM containers k
       LEFT JOIN cells c ON c.id = k.cell_id
       LEFT JOIN containers p ON p.id = k.parent_container_id
       LEFT JOIN cells pc ON pc.id = p.cell_id
      WHERE k.id = $1 AND k.family_id = $2 AND ($3::boolean = true OR k.deleted_at IS NULL)`,
    [containerId, familyId, options.includeDeleted ?? false],
  );
  return result.rows[0] ?? null;
}

/** 锁定容器行。 */
export async function lockContainer(db: Queryable, familyId: string, containerId: string): Promise<ContainerRow | null> {
  const result = await db.query<ContainerRow>(
    `SELECT ${CONTAINER_COLUMNS} FROM containers k
      WHERE k.id = $1 AND k.family_id = $2 AND k.deleted_at IS NULL FOR UPDATE`,
    [containerId, familyId],
  );
  return result.rows[0] ?? null;
}

/** 插入容器。 */
export async function insertContainer(
  db: Queryable,
  input: {
    id: string;
    familyId: string;
    cabinetId: string;
    cellId: string | null;
    parentContainerId: string | null;
    kind: string;
    name: string;
    color?: string | null | undefined;
    capacityPoints?: number | null | undefined;
    compartments?: Record<string, unknown> | undefined;
    placementLayer: number;
    placementColumn: number;
    placementUnits: number;
    sortOrder: number;
    now: Date;
  },
): Promise<ContainerRow> {
  const result = await db.query<ContainerRow>(
    `INSERT INTO containers
       (id, family_id, cabinet_id, cell_id, parent_container_id, kind, name, color, capacity_points,
        compartments, placement_layer, placement_column, placement_units, depth, sort_order, created_at, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11,$12,$13,$14,$15,$16,$16)
     RETURNING ${CONTAINER_COLUMNS_PLAIN}`,
    [
      input.id, input.familyId, input.cabinetId, input.cellId, input.parentContainerId, input.kind,
      input.name, input.color ?? null, input.capacityPoints ?? null, JSON.stringify(input.compartments ?? { columns: [] }),
      input.placementLayer, input.placementColumn, input.placementUnits,
      input.parentContainerId === null ? 0 : 1, input.sortOrder, input.now,
    ],
  );
  return result.rows[0]!;
}

/** 更新容器属性（If-Match 版本 CAS）。 */
export async function updateContainer(
  db: Queryable,
  input: {
    familyId: string;
    containerId: string;
    expectedVersion: number;
    kind?: ContainerRow['kind'] | undefined;
    name?: string | undefined;
    color?: string | null | undefined;
    capacityPoints?: number | null | undefined;
    compartments?: Record<string, unknown> | undefined;
    sortOrder?: number | undefined;
    now: Date;
  },
): Promise<ContainerRow | null> {
  const result = await db.query<ContainerRow>(
    `UPDATE containers SET
       name = COALESCE($3, name),
       color = CASE WHEN $4::boolean THEN $5 ELSE color END,
       capacity_points = CASE WHEN $6::boolean THEN $7 ELSE capacity_points END,
       compartments = CASE WHEN $8::boolean THEN $9::jsonb ELSE compartments END,
       sort_order = COALESCE($10, sort_order),
       kind = COALESCE($13, kind),
       version = version + 1, updated_at = $11
     WHERE id = $1 AND family_id = $2 AND version = $12 AND deleted_at IS NULL
     RETURNING ${CONTAINER_COLUMNS_PLAIN}`,
    [
      input.containerId, input.familyId, input.name ?? null,
      input.color !== undefined, input.color ?? null,
      input.capacityPoints !== undefined, input.capacityPoints ?? null,
      input.compartments !== undefined, input.compartments === undefined ? null : JSON.stringify(input.compartments),
      input.sortOrder ?? null, input.now, input.expectedVersion, input.kind ?? null,
    ],
  );
  return result.rows[0] ?? null;
}

/** 更新单个容器叠放坐标（不校验容量）。 */
export async function updateContainerPlacement(
  db: Queryable,
  input: {
    familyId: string;
    containerId: string;
    expectedVersion: number;
    layer: number;
    column: number;
    units: number;
    now: Date;
  },
): Promise<ContainerRow | null> {
  const result = await db.query<ContainerRow>(
    `UPDATE containers SET placement_layer = $3, placement_column = $4, placement_units = $5,
            version = version + 1, updated_at = $6
      WHERE id = $1 AND family_id = $2 AND version = $7 AND deleted_at IS NULL
      RETURNING ${CONTAINER_COLUMNS_PLAIN}`,
    [input.containerId, input.familyId, input.layer, input.column, input.units, input.now, input.expectedVersion],
  );
  return result.rows[0] ?? null;
}

/** 整组重排（ids 必须与当前顶层集合一致，由 service 校验）。 */
export async function reorderContainers(
  db: Queryable,
  familyId: string,
  ids: readonly string[],
  now: Date,
): Promise<void> {
  await db.query(
    `UPDATE containers k SET sort_order = ordered.ord, version = k.version + 1, updated_at = $3
       FROM (SELECT * FROM unnest($2::uuid[]) WITH ORDINALITY AS t(id, ord)) AS ordered
      WHERE k.id = ordered.id AND k.family_id = $1 AND k.deleted_at IS NULL`,
    [familyId, ids, now],
  );
}

/** 软删容器（进入 30 天回收站）。 */
export async function softDeleteContainer(
  db: Queryable,
  familyId: string,
  containerId: string,
  now: Date,
): Promise<void> {
  await db.query(
    'UPDATE containers SET deleted_at = $3, version = version + 1, updated_at = $3 WHERE id = $1 AND family_id = $2 AND deleted_at IS NULL',
    [containerId, familyId, now],
  );
}

/** 恢复容器。 */
export async function restoreContainer(
  db: Queryable,
  familyId: string,
  containerId: string,
  now: Date,
): Promise<void> {
  await db.query(
    'UPDATE containers SET deleted_at = NULL, version = version + 1, updated_at = $3 WHERE id = $1 AND family_id = $2 AND deleted_at IS NOT NULL',
    [containerId, familyId, now],
  );
}

/** 彻底删除容器行（仅当无子容器/物品引用，service 预检）。 */
export async function purgeContainer(db: Queryable, familyId: string, containerId: string): Promise<boolean> {
  const result = await db.query('DELETE FROM containers WHERE id = $1 AND family_id = $2', [containerId, familyId]);
  return (result.rowCount ?? 0) > 0;
}

/** 容器内物品数。 */
export async function countContainerItems(db: Queryable, containerId: string): Promise<number> {
  const result = await db.query<{ count: string }>(
    'SELECT count(*)::text AS count FROM items WHERE container_id = $1 AND deleted_at IS NULL',
    [containerId],
  );
  return Number(result.rows[0]?.count ?? '0');
}

/** 容器子容器数。 */
export async function countContainerChildren(db: Queryable, containerId: string): Promise<number> {
  const result = await db.query<{ count: string }>(
    'SELECT count(*)::text AS count FROM containers WHERE parent_container_id = $1 AND deleted_at IS NULL',
    [containerId],
  );
  return Number(result.rows[0]?.count ?? '0');
}

/** 删除容器时直接物品的迁移目标。 */
export type ContainerItemMoveTarget =
  | { readonly kind: 'container'; readonly parentContainerId: string }
  | { readonly kind: 'cell'; readonly cabinetId: string; readonly cellId: string }
  | { readonly kind: 'inbox' };

/**
 * 把容器内直接物品移出到目标位置（删除策略使用）。
 *
 * @param target `container`：进入父容器，格位继续由父容器派生；`cell`：成为格位直接物品；
 *   `inbox`：清空位置三元组进入待归位。
 * @returns 迁移的物品数。
 */
export async function moveContainerItems(
  db: Queryable,
  familyId: string,
  containerId: string,
  target: ContainerItemMoveTarget,
  now: Date,
): Promise<number> {
  const result =
    target.kind === 'container'
      ? await db.query(
          `UPDATE items SET
             container_id = $3::uuid,
             version = version + 1, updated_at = $4, last_moved_at = $4
           WHERE container_id = $1 AND family_id = $2 AND deleted_at IS NULL`,
          [containerId, familyId, target.parentContainerId, now],
        )
      : target.kind === 'cell'
        ? await db.query(
            `UPDATE items SET
               container_id = NULL, cabinet_id = $3, cell_id = $4,
               version = version + 1, updated_at = $5, last_moved_at = $5
             WHERE container_id = $1 AND family_id = $2 AND deleted_at IS NULL`,
            [containerId, familyId, target.cabinetId, target.cellId, now],
          )
        : await db.query(
            `UPDATE items SET
               container_id = NULL, cabinet_id = NULL, cell_id = NULL,
               version = version + 1, updated_at = $3, last_moved_at = $3
             WHERE container_id = $1 AND family_id = $2 AND deleted_at IS NULL`,
            [containerId, familyId, now],
          );
  return result.rowCount ?? 0;
}

/**
 * 把容器的直接子容器上移到目标父容器或待归位（删除策略使用）。
 *
 * @param target `parentContainerId` 非空时挂到父容器；为空时清空格位，成为顶层待归位容器。
 * @returns 迁移的容器数。
 */
export async function moveContainerChildren(
  db: Queryable,
  familyId: string,
  containerId: string,
  target: { parentContainerId: string | null; cabinetId: string },
  now: Date,
): Promise<number> {
  const result = await db.query(
    `UPDATE containers SET
       parent_container_id = $3::uuid,
       depth = CASE WHEN $3::uuid IS NULL THEN 0 ELSE 1 END,
       cabinet_id = $4,
       cell_id = CASE WHEN $3::uuid IS NULL THEN NULL ELSE cell_id END,
       version = version + 1, updated_at = $5
     WHERE parent_container_id = $1 AND family_id = $2 AND deleted_at IS NULL`,
    [containerId, familyId, target.parentContainerId, target.cabinetId, now],
  );
  return result.rowCount ?? 0;
}

/**
 * 锁定并读取容器的直接子容器（活动行，按排序键稳定排序）。
 *
 * @returns 直接子容器行；顶层盒删除提升子盒时按该顺序分配槽位。
 */
export async function lockContainerChildren(
  db: Queryable,
  familyId: string,
  parentContainerId: string,
): Promise<ContainerRow[]> {
  const result = await db.query<ContainerRow>(
    `SELECT ${CONTAINER_COLUMNS} FROM containers k
      WHERE k.family_id = $1 AND k.parent_container_id = $2 AND k.deleted_at IS NULL
      ORDER BY k.sort_order ASC, k.created_at ASC, k.id ASC
      FOR UPDATE`,
    [familyId, parentContainerId],
  );
  return result.rows;
}

/** 子盒提升为顶层盒时的一项叠放槽位。 */
export interface PromotedContainerPlacement {
  /** 待提升子容器 id。 */
  readonly containerId: string;
  /** 顶层叠放层号。 */
  readonly layer: number;
  /** 同层列序。 */
  readonly column: number;
}

/**
 * 把父容器的直接子容器提升为目标格位的顶层容器（父容器删除时使用）。
 *
 * @param target `cellId`/`cabinetId` 为目标格位；`placements` 必须覆盖该父容器的全部活动子容器。
 * @returns 更新的子容器数。
 */
export async function promoteContainerChildren(
  db: Queryable,
  familyId: string,
  parentContainerId: string,
  target: {
    readonly cellId: string;
    readonly cabinetId: string;
    readonly placements: readonly PromotedContainerPlacement[];
  },
  now: Date,
): Promise<number> {
  let updated = 0;
  for (const placement of target.placements) {
    const result = await db.query(
      `UPDATE containers SET
         parent_container_id = NULL, depth = 0, cell_id = $4, cabinet_id = $5,
         placement_layer = $6, placement_column = $7,
         version = version + 1, updated_at = $8
       WHERE id = $1 AND family_id = $2 AND parent_container_id = $3 AND deleted_at IS NULL`,
      [
        placement.containerId,
        familyId,
        parentContainerId,
        target.cellId,
        target.cabinetId,
        placement.layer,
        placement.column,
        now,
      ],
    );
    updated += result.rowCount ?? 0;
  }
  return updated;
}

/**
 * 容器整体移动后同步内容物位置：直接子盒与全部（含子盒内）活动物品写入目标柜并清空格位引用。
 *
 * @param input `cabinetId` 为目标柜；移动到待归位时传被移动容器保留的柜体上下文。
 * @returns `movedItems` 为随行活动物品数（含子盒内），`movedContainers` 为直接子盒数。
 */
export async function syncMovedContainerContent(
  db: Queryable,
  input: {
    readonly familyId: string;
    readonly containerId: string;
    readonly cabinetId: string;
    readonly now: Date;
  },
): Promise<{ movedItems: number; movedContainers: number }> {
  const items = await db.query(
    `UPDATE items SET cabinet_id = $3, cell_id = NULL,
            version = version + 1, updated_at = $4, last_moved_at = $4
      WHERE family_id = $2 AND deleted_at IS NULL
        AND container_id IN (
          SELECT id FROM containers
           WHERE family_id = $2 AND deleted_at IS NULL AND (id = $1 OR parent_container_id = $1)
        )`,
    [input.containerId, input.familyId, input.cabinetId, input.now],
  );
  const children = await db.query(
    `UPDATE containers SET cabinet_id = $3, cell_id = NULL,
            version = version + 1, updated_at = $4
      WHERE family_id = $2 AND parent_container_id = $1 AND deleted_at IS NULL`,
    [input.containerId, input.familyId, input.cabinetId, input.now],
  );
  return { movedItems: items.rowCount ?? 0, movedContainers: children.rowCount ?? 0 };
}

/**
 * 容器整体移动到目标格位/待归位（仅更新容器自身行）。
 *
 * 子盒与内部物品的位置列由调用方通过 {@link syncMovedContainerContent} 同步。
 */
export async function relocateContainer(
  db: Queryable,
  input: {
    familyId: string;
    containerId: string;
    cabinetId: string;
    cellId: string | null;
    layer: number;
    column: number;
    units: number;
    now: Date;
  },
): Promise<ContainerRow | null> {
  const result = await db.query<ContainerRow>(
    `UPDATE containers SET cabinet_id = $3, cell_id = $4, depth = 0, parent_container_id = NULL,
            placement_layer = $5, placement_column = $6, placement_units = $7,
            version = version + 1, updated_at = $8
      WHERE id = $1 AND family_id = $2 AND deleted_at IS NULL
      RETURNING ${CONTAINER_COLUMNS_PLAIN}`,
    [input.containerId, input.familyId, input.cabinetId, input.cellId, input.layer, input.column, input.units, input.now],
  );
  return result.rows[0] ?? null;
}
