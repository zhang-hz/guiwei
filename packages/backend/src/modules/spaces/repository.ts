import type { QueryFn } from '../../db/query.js';

/**
 * 空间域仓储（房间/柜体/格位/结构修订/场景读取）。
 *
 * 职责：只承载 SQL 与行映射；家庭过滤一律显式参数化 `family_id`，写操作由 service 事务调用。
 * 边界：不含业务规则（结构生成/迁移/容量在 domain 与 service）；不跨模块写其它模块拥有的表。
 */

/** 可执行查询的最小接口（Pool 或事务句柄）。 */
export type Queryable = { query: QueryFn };

/** 房间行。 */
export interface RoomRow {
  id: string;
  name: string;
  icon: string | null;
  color: string | null;
  sort_order: number;
  cover_file_id: string | null;
  note: string | null;
  version: number;
  created_at: Date;
  updated_at: Date;
}

/** 柜体行。 */
export interface CabinetRow {
  id: string;
  room_id: string;
  name: string;
  template: string;
  structure: unknown;
  structure_revision: number;
  generator_version: number;
  cover_file_id: string | null;
  sort_order: number;
  note: string | null;
  version: number;
  deleted_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

/** 格位行。 */
export interface CellRow {
  id: string;
  cabinet_id: string;
  cell_key: string;
  section_index: number;
  row_index: number;
  slot_index: number;
  kind: 'shelf' | 'drawer' | 'hanging';
  x: string;
  y: string;
  w: string;
  h: string;
  capacity_points: string;
  structure_revision: number;
}

/** 房间列表（`trash` 预留，房间无回收站恒取未删除）。 */
export async function listRooms(db: Queryable, familyId: string): Promise<RoomRow[]> {
  const result = await db.query<RoomRow>(
    `SELECT id, name, icon, color, sort_order, cover_file_id, note, version, created_at, updated_at
       FROM rooms WHERE family_id = $1 AND deleted_at IS NULL
      ORDER BY sort_order ASC, created_at ASC, id ASC`,
    [familyId],
  );
  return result.rows;
}

/** 按 id 取房间（家庭内）。 */
export async function getRoom(db: Queryable, familyId: string, roomId: string): Promise<RoomRow | null> {
  const result = await db.query<RoomRow>(
    `SELECT id, name, icon, color, sort_order, cover_file_id, note, version, created_at, updated_at
       FROM rooms WHERE id = $1 AND family_id = $2 AND deleted_at IS NULL`,
    [roomId, familyId],
  );
  return result.rows[0] ?? null;
}

/** 锁定房间行（排序/删除并发控制）。 */
export async function lockRoom(db: Queryable, familyId: string, roomId: string): Promise<RoomRow | null> {
  const result = await db.query<RoomRow>(
    `SELECT id, name, icon, color, sort_order, cover_file_id, note, version, created_at, updated_at
       FROM rooms WHERE id = $1 AND family_id = $2 AND deleted_at IS NULL FOR UPDATE`,
    [roomId, familyId],
  );
  return result.rows[0] ?? null;
}

/** 插入房间。 */
export async function insertRoom(
  db: Queryable,
  input: {
    id: string;
    familyId: string;
    name: string;
    icon?: string | null | undefined;
    color?: string | null | undefined;
    sortOrder?: number | undefined;
    coverFileId?: string | null | undefined;
    note?: string | null | undefined;
    now: Date;
  },
): Promise<RoomRow> {
  const result = await db.query<RoomRow>(
    `INSERT INTO rooms (id, family_id, name, icon, color, sort_order, cover_file_id, note, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, COALESCE($6, 0), $7, $8, $9, $9)
     RETURNING id, name, icon, color, sort_order, cover_file_id, note, version, created_at, updated_at`,
    [
      input.id,
      input.familyId,
      input.name,
      input.icon ?? null,
      input.color ?? null,
      input.sortOrder ?? null,
      input.coverFileId ?? null,
      input.note ?? null,
      input.now,
    ],
  );
  return result.rows[0]!;
}

/** 更新房间（If-Match 版本 CAS；返回 null 表示版本冲突）。 */
export async function updateRoom(
  db: Queryable,
  input: {
    familyId: string;
    roomId: string;
    expectedVersion: number;
    name?: string | undefined;
    icon?: string | null | undefined;
    color?: string | null | undefined;
    sortOrder?: number | undefined;
    coverFileId?: string | null | undefined;
    note?: string | null | undefined;
    now: Date;
  },
): Promise<RoomRow | null> {
  const result = await db.query<RoomRow>(
    `UPDATE rooms SET
       name = COALESCE($3, name),
       icon = CASE WHEN $4::boolean THEN $5 ELSE icon END,
       color = CASE WHEN $6::boolean THEN $7 ELSE color END,
       sort_order = COALESCE($8, sort_order),
       cover_file_id = CASE WHEN $9::boolean THEN $10 ELSE cover_file_id END,
       note = CASE WHEN $11::boolean THEN $12 ELSE note END,
       version = version + 1, updated_at = $13
     WHERE id = $1 AND family_id = $2 AND version = $14 AND deleted_at IS NULL
     RETURNING id, name, icon, color, sort_order, cover_file_id, note, version, created_at, updated_at`,
    [
      input.roomId,
      input.familyId,
      input.name ?? null,
      input.icon !== undefined,
      input.icon ?? null,
      input.color !== undefined,
      input.color ?? null,
      input.sortOrder ?? null,
      input.coverFileId !== undefined,
      input.coverFileId ?? null,
      input.note !== undefined,
      input.note ?? null,
      input.now,
      input.expectedVersion,
    ],
  );
  return result.rows[0] ?? null;
}

/** 批量设置房间排序。 */
export async function reorderRooms(
  db: Queryable,
  familyId: string,
  ids: readonly string[],
  now: Date,
): Promise<void> {
  await db.query(
    `UPDATE rooms SET sort_order = ordered.ord, updated_at = $3, version = version + 1
       FROM (SELECT * FROM unnest($2::uuid[]) WITH ORDINALITY AS t(id, ord)) AS ordered
      WHERE rooms.id = ordered.id AND rooms.family_id = $1 AND rooms.deleted_at IS NULL`,
    [familyId, ids, now],
  );
}

/** 房间下柜体数（删除非空校验）。 */
export async function countCabinetsInRoom(db: Queryable, familyId: string, roomId: string): Promise<number> {
  const result = await db.query<{ count: string }>(
    'SELECT count(*)::text AS count FROM cabinets WHERE family_id = $1 AND room_id = $2',
    [familyId, roomId],
  );
  return Number(result.rows[0]?.count ?? '0');
}

/** 删除空房间。 */
export async function deleteRoom(db: Queryable, familyId: string, roomId: string): Promise<boolean> {
  const result = await db.query('DELETE FROM rooms WHERE id = $1 AND family_id = $2', [roomId, familyId]);
  return (result.rowCount ?? 0) > 0;
}

/** 柜体列表。 */
export async function listCabinets(
  db: Queryable,
  familyId: string,
  query: { roomId?: string | undefined; trash?: boolean | undefined },
): Promise<CabinetRow[]> {
  const result = await db.query<CabinetRow>(
    `SELECT id, room_id, name, template, structure, structure_revision, generator_version,
            cover_file_id, sort_order, note, version, deleted_at, created_at, updated_at
       FROM cabinets
      WHERE family_id = $1
        AND ($2::uuid IS NULL OR room_id = $2)
        AND (($3::boolean = true AND deleted_at IS NOT NULL) OR ($3::boolean = false AND deleted_at IS NULL))
      ORDER BY sort_order ASC, created_at ASC, id ASC`,
    [familyId, query.roomId ?? null, query.trash ?? false],
  );
  return result.rows;
}

/** 取柜体（默认只取未删除；trash 时取已删除）。 */
export async function getCabinet(
  db: Queryable,
  familyId: string,
  cabinetId: string,
  options: { includeDeleted?: boolean } = {},
): Promise<CabinetRow | null> {
  const result = await db.query<CabinetRow>(
    `SELECT id, room_id, name, template, structure, structure_revision, generator_version,
            cover_file_id, sort_order, note, version, deleted_at, created_at, updated_at
       FROM cabinets WHERE id = $1 AND family_id = $2
         AND ($3::boolean = true OR deleted_at IS NULL)`,
    [cabinetId, familyId, options.includeDeleted ?? false],
  );
  return result.rows[0] ?? null;
}

/** 锁定柜体行（结构 apply/PATCH/删除）。 */
export async function lockCabinet(db: Queryable, familyId: string, cabinetId: string): Promise<CabinetRow | null> {
  const result = await db.query<CabinetRow>(
    `SELECT id, room_id, name, template, structure, structure_revision, generator_version,
            cover_file_id, sort_order, note, version, deleted_at, created_at, updated_at
       FROM cabinets WHERE id = $1 AND family_id = $2 FOR UPDATE`,
    [cabinetId, familyId],
  );
  return result.rows[0] ?? null;
}

/** 插入柜体。 */
export async function insertCabinet(
  db: Queryable,
  input: {
    id: string;
    familyId: string;
    roomId: string;
    name: string;
    template: string;
    structure: unknown;
    structureRevision: number;
    generatorVersion: number;
    coverFileId?: string | null | undefined;
    sortOrder?: number | undefined;
    note?: string | null | undefined;
    now: Date;
  },
): Promise<CabinetRow> {
  const result = await db.query<CabinetRow>(
    `INSERT INTO cabinets
       (id, family_id, room_id, name, template, structure, structure_revision, generator_version,
        cover_file_id, sort_order, note, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9, COALESCE($10, 0), $11, $12, $12)
     RETURNING id, room_id, name, template, structure, structure_revision, generator_version,
               cover_file_id, sort_order, note, version, deleted_at, created_at, updated_at`,
    [
      input.id,
      input.familyId,
      input.roomId,
      input.name,
      input.template,
      JSON.stringify(input.structure),
      input.structureRevision,
      input.generatorVersion,
      input.coverFileId ?? null,
      input.sortOrder ?? null,
      input.note ?? null,
      input.now,
    ],
  );
  return result.rows[0]!;
}

/** 更新柜体属性（If-Match 版本 CAS；structure 不在此更新）。 */
export async function updateCabinet(
  db: Queryable,
  input: {
    familyId: string;
    cabinetId: string;
    expectedVersion: number;
    name?: string | undefined;
    roomId?: string | undefined;
    sortOrder?: number | undefined;
    coverFileId?: string | null | undefined;
    note?: string | null | undefined;
    template?: string | undefined;
    now: Date;
  },
): Promise<CabinetRow | null> {
  const result = await db.query<CabinetRow>(
    `UPDATE cabinets SET
       name = COALESCE($3, name),
       room_id = COALESCE($4::uuid, room_id),
       sort_order = COALESCE($5, sort_order),
       cover_file_id = CASE WHEN $6::boolean THEN $7 ELSE cover_file_id END,
       note = CASE WHEN $8::boolean THEN $9 ELSE note END,
       template = COALESCE($10, template),
       version = version + 1, updated_at = $11
     WHERE id = $1 AND family_id = $2 AND version = $12 AND deleted_at IS NULL
     RETURNING id, room_id, name, template, structure, structure_revision, generator_version,
               cover_file_id, sort_order, note, version, deleted_at, created_at, updated_at`,
    [
      input.cabinetId,
      input.familyId,
      input.name ?? null,
      input.roomId ?? null,
      input.sortOrder ?? null,
      input.coverFileId !== undefined,
      input.coverFileId ?? null,
      input.note !== undefined,
      input.note ?? null,
      input.template ?? null,
      input.now,
      input.expectedVersion,
    ],
  );
  return result.rows[0] ?? null;
}

/** 应用结构后更新柜体（版本 + 结构修订递增）。 */
export async function applyCabinetStructure(
  db: Queryable,
  input: {
    familyId: string;
    cabinetId: string;
    expectedVersion: number;
    structure: unknown;
    generatorVersion: number;
    now: Date;
  },
): Promise<CabinetRow | null> {
  const result = await db.query<CabinetRow>(
    `UPDATE cabinets SET
       structure = $4::jsonb,
       generator_version = $5,
       structure_revision = structure_revision + 1,
       version = version + 1,
       updated_at = $6
     WHERE id = $1 AND family_id = $2 AND version = $3 AND deleted_at IS NULL
     RETURNING id, room_id, name, template, structure, structure_revision, generator_version,
               cover_file_id, sort_order, note, version, deleted_at, created_at, updated_at`,
    [input.cabinetId, input.familyId, input.expectedVersion, JSON.stringify(input.structure), input.generatorVersion, input.now],
  );
  return result.rows[0] ?? null;
}

/** 软删柜体（版本递增）。 */
export async function softDeleteCabinet(
  db: Queryable,
  familyId: string,
  cabinetId: string,
  expectedVersion: number,
  now: Date,
): Promise<CabinetRow | null> {
  const result = await db.query<CabinetRow>(
    `UPDATE cabinets SET deleted_at = $4, version = version + 1, updated_at = $4
      WHERE id = $1 AND family_id = $2 AND version = $3 AND deleted_at IS NULL
      RETURNING id, room_id, name, template, structure, structure_revision, generator_version,
                cover_file_id, sort_order, note, version, deleted_at, created_at, updated_at`,
    [cabinetId, familyId, expectedVersion, now],
  );
  return result.rows[0] ?? null;
}

/** 恢复柜体（回收站）。 */
export async function restoreCabinet(
  db: Queryable,
  familyId: string,
  cabinetId: string,
  now: Date,
): Promise<CabinetRow | null> {
  const result = await db.query<CabinetRow>(
    `UPDATE cabinets SET deleted_at = NULL, version = version + 1, updated_at = $3
      WHERE id = $1 AND family_id = $2 AND deleted_at IS NOT NULL
      RETURNING id, room_id, name, template, structure, structure_revision, generator_version,
                cover_file_id, sort_order, note, version, deleted_at, created_at, updated_at`,
    [cabinetId, familyId, now],
  );
  return result.rows[0] ?? null;
}

/** 插入结构修订。 */
export async function insertStructureRevision(
  db: Queryable,
  input: {
    id: string;
    familyId: string;
    cabinetId: string;
    revision: number;
    structureBefore: unknown;
    structureAfter: unknown;
    migrationReport: Record<string, unknown>;
    createdBy: string | null;
    now: Date;
  },
): Promise<void> {
  await db.query(
    `INSERT INTO cabinet_structure_revisions
       (id, family_id, cabinet_id, revision, structure_before, structure_after, migration_report, created_by, created_at)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7::jsonb, $8, $9)`,
    [
      input.id,
      input.familyId,
      input.cabinetId,
      input.revision,
      JSON.stringify(input.structureBefore),
      JSON.stringify(input.structureAfter),
      JSON.stringify(input.migrationReport),
      input.createdBy,
      input.now,
    ],
  );
}

/** 结构修订列表。 */
export async function listStructureRevisions(
  db: Queryable,
  familyId: string,
  cabinetId: string,
): Promise<Array<{ revision: number; created_at: Date; created_by: string | null; display_name: string | null; migration_report: Record<string, unknown> }>> {
  const result = await db.query<{
    revision: number;
    created_at: Date;
    created_by: string | null;
    display_name: string | null;
    migration_report: Record<string, unknown>;
  }>(
    `SELECT r.revision, r.created_at, r.created_by, u.display_name, r.migration_report
       FROM cabinet_structure_revisions r LEFT JOIN users u ON u.id = r.created_by
      WHERE r.cabinet_id = $1 AND r.family_id = $2
      ORDER BY r.revision DESC`,
    [cabinetId, familyId],
  );
  return result.rows;
}

/** 当前未删除格位。 */
export async function listActiveCells(db: Queryable, cabinetId: string): Promise<CellRow[]> {
  const result = await db.query<CellRow>(
    `SELECT id, cabinet_id, cell_key, section_index, row_index, slot_index, kind,
            x::text, y::text, w::text, h::text, capacity_points::text, structure_revision
       FROM cells WHERE cabinet_id = $1 AND deleted_at IS NULL
      ORDER BY section_index, row_index, slot_index`,
    [cabinetId],
  );
  return result.rows;
}

/** 按 cellKey 取格位（家庭内，join 柜体过滤）。 */
export async function getCellByKey(db: Queryable, familyId: string, cellKey: string): Promise<CellRow | null> {
  const result = await db.query<CellRow>(
    `SELECT c.id, c.cabinet_id, c.cell_key, c.section_index, c.row_index, c.slot_index, c.kind,
            c.x::text, c.y::text, c.w::text, c.h::text, c.capacity_points::text, c.structure_revision
       FROM cells c JOIN cabinets b ON b.id = c.cabinet_id
      WHERE c.cell_key = $1 AND c.family_id = $2 AND c.deleted_at IS NULL AND b.deleted_at IS NULL`,
    [cellKey, familyId],
  );
  return result.rows[0] ?? null;
}

/** 插入物化格位。 */
export async function insertCell(
  db: Queryable,
  input: {
    id: string;
    familyId: string;
    cabinetId: string;
    cellKey: string;
    sectionIndex: number;
    rowIndex: number;
    slotIndex: number;
    kind: string;
    x: number;
    y: number;
    w: number;
    h: number;
    capacityPoints: number;
    structureRevision: number;
    now: Date;
  },
): Promise<void> {
  await db.query(
    `INSERT INTO cells
       (id, family_id, cabinet_id, cell_key, section_index, row_index, slot_index, kind,
        x, y, w, h, capacity_points, structure_revision, created_at, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$15)`,
    [
      input.id, input.familyId, input.cabinetId, input.cellKey, input.sectionIndex, input.rowIndex,
      input.slotIndex, input.kind, input.x, input.y, input.w, input.h, input.capacityPoints,
      input.structureRevision, input.now,
    ],
  );
}

/**
 * 更新保留格位的全部物化字段（分区/行/格序号、类型、坐标、容量与结构修订号）。
 *
 * @param db 查询执行器（结构 apply 事务句柄）。
 * @param cellKey 保留格位的 `cell_key`。
 * @param input 与共享 `generateCells` 一致的物化字段；坐标/容量按 `cells` 列精度写入。
 * @returns 无返回值；无匹配活动格位时不报错（由 apply 后的事务内不变量校验兜底）。
 */
export async function updateCellMaterialized(
  db: Queryable,
  cellKey: string,
  input: {
    sectionIndex: number;
    rowIndex: number;
    slotIndex: number;
    kind: string;
    x: number;
    y: number;
    w: number;
    h: number;
    capacityPoints: number;
    structureRevision: number;
    now: Date;
  },
): Promise<void> {
  await db.query(
    `UPDATE cells SET section_index = $2, row_index = $3, slot_index = $4, kind = $5,
            x = $6, y = $7, w = $8, h = $9, capacity_points = $10,
            structure_revision = $11, updated_at = $12
      WHERE cell_key = $1 AND deleted_at IS NULL`,
    [
      cellKey,
      input.sectionIndex,
      input.rowIndex,
      input.slotIndex,
      input.kind,
      input.x,
      input.y,
      input.w,
      input.h,
      input.capacityPoints,
      input.structureRevision,
      input.now,
    ],
  );
}

/** 软删移除格位。 */
export async function softDeleteCells(db: Queryable, familyId: string, cabinetId: string, keys: readonly string[], now: Date): Promise<void> {
  if (keys.length === 0) return;
  await db.query(
    `UPDATE cells SET deleted_at = $4, updated_at = $4
      WHERE family_id = $1 AND cabinet_id = $2 AND cell_key = ANY($3::text[]) AND deleted_at IS NULL`,
    [familyId, cabinetId, keys, now],
  );
}

/** 统计移除格位上的直接物品数。 */
export async function countItemsOnCellKeys(db: Queryable, familyId: string, cabinetId: string, keys: readonly string[]): Promise<number> {
  if (keys.length === 0) return 0;
  const result = await db.query<{ count: string }>(
    `SELECT count(*)::text AS count FROM items i JOIN cells c ON c.id = i.cell_id
      WHERE i.family_id = $1 AND c.cabinet_id = $2 AND c.cell_key = ANY($3::text[]) AND i.deleted_at IS NULL`,
    [familyId, cabinetId, keys],
  );
  return Number(result.rows[0]?.count ?? '0');
}

/** 统计移除格位上的顶层容器数。 */
export async function countTopContainersOnCellKeys(db: Queryable, familyId: string, cabinetId: string, keys: readonly string[]): Promise<number> {
  if (keys.length === 0) return 0;
  const result = await db.query<{ count: string }>(
    `SELECT count(*)::text AS count FROM containers k JOIN cells c ON c.id = k.cell_id
      WHERE k.family_id = $1 AND c.cabinet_id = $2 AND c.cell_key = ANY($3::text[])
        AND k.parent_container_id IS NULL AND k.deleted_at IS NULL`,
    [familyId, cabinetId, keys],
  );
  return Number(result.rows[0]?.count ?? '0');
}

/** 把移除格位上的物品移入待归位（保持物品存在性）。 */
export async function moveItemsToInboxOnCells(db: Queryable, familyId: string, cabinetId: string, keys: readonly string[], now: Date): Promise<number> {
  if (keys.length === 0) return 0;
  const result = await db.query(
    `UPDATE items i SET cabinet_id = NULL, cell_id = NULL, container_id = NULL,
            version = version + 1, updated_at = $4, last_moved_at = $4
       FROM cells c
      WHERE i.cell_id = c.id AND c.family_id = $1 AND c.cabinet_id = $2
        AND c.cell_key = ANY($3::text[]) AND i.deleted_at IS NULL`,
    [familyId, cabinetId, keys, now],
  );
  return result.rowCount ?? 0;
}

/** 把移除格位上的顶层容器移入待归位（子容器随父级保留嵌套）。 */
export async function moveTopContainersToInboxOnCells(db: Queryable, familyId: string, cabinetId: string, keys: readonly string[], now: Date): Promise<number> {
  if (keys.length === 0) return 0;
  const result = await db.query(
    `UPDATE containers k SET cell_id = NULL, version = version + 1, updated_at = $4
       FROM cells c
      WHERE k.cell_id = c.id AND c.family_id = $1 AND c.cabinet_id = $2
        AND c.cell_key = ANY($3::text[]) AND k.parent_container_id IS NULL AND k.deleted_at IS NULL`,
    [familyId, cabinetId, keys, now],
  );
  return result.rowCount ?? 0;
}

/** 场景读取：格位使用量与计数。 */
export async function cellUsage(
  db: Queryable,
  cabinetId: string,
): Promise<Array<{ cell_key: string; item_count: number; container_count: number; used_points: number }>> {
  const result = await db.query<{ cell_key: string; item_count: number; container_count: number; used_points: number }>(
    `SELECT c.cell_key,
            (SELECT count(*)::int FROM items i WHERE i.cell_id = c.id AND i.deleted_at IS NULL) AS item_count,
            (SELECT count(*)::int FROM containers k WHERE k.cell_id = c.id AND k.parent_container_id IS NULL AND k.deleted_at IS NULL) AS container_count,
            COALESCE((
              SELECT sum(i.quantity)::float FROM items i
               WHERE i.deleted_at IS NULL AND (
                 i.cell_id = c.id OR i.container_id IN (
                   SELECT k.id FROM containers k WHERE k.cell_id = c.id AND k.deleted_at IS NULL
                 )
               )
            ), 0) AS used_points
       FROM cells c WHERE c.cabinet_id = $1 AND c.deleted_at IS NULL`,
    [cabinetId],
  );
  return result.rows;
}
