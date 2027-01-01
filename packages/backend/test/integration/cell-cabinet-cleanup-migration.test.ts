/**
 * 迁移 0046（异常格位柜一次性清理）真实数据库集成测试。
 *
 * 职责：在已全量迁移的 schema 上预置各类无法按 0045 规则唯一映射的活动格位，按升级顺序执行
 * 0045 回填与 0046 清理，断言：含异常活动格位的空柜被软删且 version/updated_at 更新；正常柜、
 * 已软删柜、无活动格位柜不变；格位/结构/物品/容器不因 0046 改变；任一目标柜非空时抛出异常且
 * 全部回滚；重复执行无额外影响。
 *
 * 边界：不重复覆盖 0045 的完整映射矩阵（由 cell-materialization-migration.test 覆盖），
 * 不连接生产。
 *
 * 依赖方向：测试 → 迁移运行器目录常量、prepareMigratedDatabase 夹具与 0045/0046 SQL 文件。
 *
 * 关键不变量：0046 只软删“活动异常格位柜且当前为空”的目标柜；非空目标柜触发整体回滚；
 * 格位保留、结构与物品/容器不变；已软删柜不重复处理。
 */
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { buildCellKey, cabinetShortId } from '@guiwei/shared';
import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { MIGRATIONS_DIRECTORY } from '../../src/migrations/runner';
import { closeTestPool, createFamilyFixture, prepareMigratedDatabase } from '../support/database-fixture';

/** 迁移 0045 回填文件绝对路径。 */
const MIGRATION_0045_FILE = join(MIGRATIONS_DIRECTORY, '0045_cell_materialization_backfill.sql');
/** 迁移 0046 清理文件绝对路径。 */
const MIGRATION_0046_FILE = join(MIGRATIONS_DIRECTORY, '0046_unmappable_cell_cabinet_cleanup.sql');

let pool: Pool;
let familyId: string;

beforeAll(async () => {
  pool = await prepareMigratedDatabase();
  const family = await createFamilyFixture(pool);
  familyId = family.familyId;
});

afterAll(async () => {
  await closeTestPool(pool);
});

/** 用给定 sections 构造结构外壳；畸形用例可传非数组 sections/rows。 */
function structureWithSections(sections: unknown): Record<string, unknown> {
  return {
    schema: 'guiwei.cabinet/2',
    generatorVersion: 1,
    template: 'custom',
    dimsCm: { w: 120, h: 180, d: 55 },
    sections,
    doors: { type: 'none', count: 1, handle: 'none' },
    material: { carcass: 'cream', front: 'cream', handle: 'none' },
    options: { showBackPanel: true, skirtingCm: 0 },
  };
}

/** 插入房间并返回 id。 */
async function insertRoom(name: string): Promise<string> {
  const roomId = randomUUID();
  await pool.query('INSERT INTO rooms (id, family_id, name) VALUES ($1, $2, $3)', [roomId, familyId, name]);
  return roomId;
}

/** 插入柜体并返回 id。 */
async function insertCabinet(
  roomId: string,
  structure: Record<string, unknown>,
  name: string,
  options: { deletedAt?: Date; version?: number; structureRevision?: number } = {},
): Promise<string> {
  const cabinetId = randomUUID();
  await pool.query(
    `INSERT INTO cabinets
       (id, family_id, room_id, name, template, structure, structure_revision, generator_version, version, deleted_at)
     VALUES ($1, $2, $3, $4, 'custom', $5::jsonb, $6, 1, $7, $8)`,
    [
      cabinetId,
      familyId,
      roomId,
      name,
      JSON.stringify(structure),
      options.structureRevision ?? 1,
      options.version ?? 1,
      options.deletedAt ?? null,
    ],
  );
  return cabinetId;
}

/** 活动格位预置字段。 */
interface CellSeed {
  readonly cabinetId: string;
  readonly cellKey: string;
  readonly sectionIndex?: number;
  readonly rowIndex?: number;
  readonly slotIndex?: number;
  readonly kind?: 'shelf' | 'drawer' | 'hanging';
  readonly deletedAt?: Date | null;
}

/** 插入格位并返回 id；坐标/容量固定为合法值。 */
async function insertCell(seed: CellSeed): Promise<string> {
  const cellId = randomUUID();
  await pool.query(
    `INSERT INTO cells
       (id, family_id, cabinet_id, cell_key, section_index, row_index, slot_index, kind,
        x, y, w, h, capacity_points, structure_revision, deleted_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 0, 0, 1, 1, 6.0, 1, $9)`,
    [
      cellId,
      familyId,
      seed.cabinetId,
      seed.cellKey,
      seed.sectionIndex ?? 0,
      seed.rowIndex ?? 0,
      seed.slotIndex ?? 0,
      seed.kind ?? 'shelf',
      seed.deletedAt ?? null,
    ],
  );
  return cellId;
}

/** 插入活动物品；位置列按用例给出（cabinetId 可空，表示物品自身无 cabinet 上下文）。 */
async function insertItem(input: {
  cabinetId: string | null;
  cellId?: string | null;
  containerId?: string | null;
}): Promise<string> {
  const itemId = randomUUID();
  await pool.query(
    `INSERT INTO items (id, family_id, cabinet_id, cell_id, container_id, name, quantity, unit)
     VALUES ($1, $2, $3, $4, $5, '清理测试物品', 1, '个')`,
    [itemId, familyId, input.cabinetId, input.cellId ?? null, input.containerId ?? null],
  );
  return itemId;
}

/** 插入活动容器；子容器需 parentContainerId 且 cellId 为空（遵循 depth=1 CHECK）。 */
async function insertContainer(input: {
  cabinetId: string;
  cellId?: string | null;
  parentContainerId?: string | null;
}): Promise<string> {
  const containerId = randomUUID();
  const parent = input.parentContainerId ?? null;
  await pool.query(
    `INSERT INTO containers
       (id, family_id, cabinet_id, cell_id, parent_container_id, kind, name, depth)
     VALUES ($1, $2, $3, $4, $5, 'box', '清理测试收纳盒', $6)`,
    [containerId, familyId, input.cabinetId, input.cellId ?? null, parent, parent === null ? 0 : 1],
  );
  return containerId;
}

/** 读取整表快照（按 id 排序）用于迁移前后逐行比较。 */
async function snapshotTable(
  table: 'cabinets' | 'cells' | 'items' | 'containers',
): Promise<Array<Record<string, unknown>>> {
  const result = await pool.query<Record<string, unknown>>(`SELECT * FROM ${table} ORDER BY id`);
  return result.rows;
}

/** 柜体快照行。 */
interface CabinetSnapshot {
  id: string;
  family_id: string;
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

/** 读取柜体快照。 */
async function snapshotCabinets(): Promise<CabinetSnapshot[]> {
  return (await snapshotTable('cabinets')) as unknown as CabinetSnapshot[];
}

/** 取一个不会与柜体实际短 id 相同的小写十六进制短 id。 */
function wrongShortIdOf(cabinetId: string): string {
  return cabinetShortId(cabinetId) === '00000000' ? '11111111' : '00000000';
}

/** 插入“柜体 + 一个异常活动格位”，返回柜体 id。 */
async function addAbnormalTarget(
  roomId: string,
  structure: Record<string, unknown>,
  cellKey: (cabinetId: string) => string,
  name: string,
): Promise<string> {
  const cabinetId = await insertCabinet(roomId, structure, name);
  await insertCell({ cabinetId, cellKey: cellKey(cabinetId) });
  return cabinetId;
}

describe('迁移 0046：异常格位柜一次性清理', () => {
  it('一次性软删含各类无法映射活动格位的空柜，正常柜与已软删柜不变', async () => {
    const roomId = await insertRoom('清理房间');
    const simpleStructure = structureWithSections([
      { id: 's0', widthRatio: 1, rows: [{ id: 'r0', heightRatio: 1, kind: 'shelf', slots: 1 }] },
    ]);
    const duplicateSectionStructure = structureWithSections([
      { id: 'dup', widthRatio: 0.5, rows: [{ id: 'r0', heightRatio: 1, kind: 'shelf', slots: 1 }] },
      { id: 'dup', widthRatio: 0.5, rows: [{ id: 'r0', heightRatio: 1, kind: 'shelf', slots: 1 }] },
    ]);
    const duplicateRowStructure = structureWithSections([
      {
        id: 's0',
        widthRatio: 1,
        rows: [
          { id: 'dup', heightRatio: 0.5, kind: 'shelf', slots: 1 },
          { id: 'dup', heightRatio: 0.5, kind: 'shelf', slots: 1 },
        ],
      },
    ]);
    const slotRangeStructure = structureWithSections([
      { id: 's0', widthRatio: 1, rows: [{ id: 'r0', heightRatio: 1, kind: 'shelf', slots: 2 }] },
    ]);
    const malformedSectionsStructure = structureWithSections('not-an-array');
    const malformedRowsStructure = structureWithSections([
      { id: 's0', widthRatio: 1, rows: 'not-an-array' },
    ]);
    const invalidKindStructure = structureWithSections([
      { id: 's0', widthRatio: 1, rows: [{ id: 'r0', heightRatio: 1, kind: 'unknown', slots: 1 }] },
    ]);
    const invalidSlotsStructure = structureWithSections([
      { id: 's0', widthRatio: 1, rows: [{ id: 'r0', heightRatio: 1, kind: 'shelf', slots: 9 }] },
    ]);
    const hangingStructure = structureWithSections([
      { id: 's0', widthRatio: 1, rows: [{ id: 'r0', heightRatio: 1, kind: 'hanging', slots: 2 }] },
    ]);

    const abnormal: Array<{ category: string; cabinetId: string }> = [];
    const registerTarget = (category: string, cabinetId: string): void => {
      abnormal.push({ category, cabinetId });
    };

    // 混合柜：既有非 cab- 异常格位，也有可唯一映射但序号过期的格位（0045 修复后者，0046 仍软删柜）。
    const nonCabStructure = structureWithSections([
      {
        id: 's0',
        widthRatio: 1,
        rows: [
          { id: 'r0', heightRatio: 0.5, kind: 'shelf', slots: 1 },
          { id: 'r1', heightRatio: 0.5, kind: 'shelf', slots: 1 },
        ],
      },
    ]);
    const nonCabTargetId = await insertCabinet(roomId, nonCabStructure, '非 cab key 柜');
    await insertCell({ cabinetId: nonCabTargetId, cellKey: 's0:r0:c0' });
    await insertCell({
      cabinetId: nonCabTargetId,
      cellKey: buildCellKey(nonCabTargetId, 's0', 'r1', 0),
      rowIndex: 0,
    });
    registerTarget('non_cab_key', nonCabTargetId);

    registerTarget(
      'malformed_cab_key',
      await addAbnormalTarget(roomId, simpleStructure, () => 'cab-1234567-s0:r0:c0', '畸形 cab key 柜'),
    );
    registerTarget(
      'short_id_mismatch',
      await addAbnormalTarget(
        roomId,
        simpleStructure,
        (cabinetId) => `cab-${wrongShortIdOf(cabinetId)}-ss0:rr0:c0`,
        '短 id 不符柜',
      ),
    );
    registerTarget(
      'section_missing',
      await addAbnormalTarget(roomId, simpleStructure, (cabinetId) => buildCellKey(cabinetId, 'missing', 'r0', 0), '分区缺失柜'),
    );
    registerTarget(
      'section_duplicate',
      await addAbnormalTarget(roomId, duplicateSectionStructure, (cabinetId) => buildCellKey(cabinetId, 'dup', 'r0', 0), '分区重复柜'),
    );
    registerTarget(
      'row_missing',
      await addAbnormalTarget(roomId, simpleStructure, (cabinetId) => buildCellKey(cabinetId, 's0', 'missing', 0), '行缺失柜'),
    );
    registerTarget(
      'row_duplicate',
      await addAbnormalTarget(roomId, duplicateRowStructure, (cabinetId) => buildCellKey(cabinetId, 's0', 'dup', 0), '行重复柜'),
    );
    registerTarget(
      'slot_out_of_range',
      await addAbnormalTarget(roomId, slotRangeStructure, (cabinetId) => buildCellKey(cabinetId, 's0', 'r0', 2), '格序号越界柜'),
    );
    registerTarget(
      'malformed_structure',
      await addAbnormalTarget(roomId, malformedSectionsStructure, (cabinetId) => buildCellKey(cabinetId, 's0', 'r0', 0), '畸形分区柜'),
    );
    registerTarget(
      'malformed_structure',
      await addAbnormalTarget(roomId, malformedRowsStructure, (cabinetId) => buildCellKey(cabinetId, 's0', 'r0', 0), '畸形行柜'),
    );
    registerTarget(
      'invalid_row_kind',
      await addAbnormalTarget(roomId, invalidKindStructure, (cabinetId) => buildCellKey(cabinetId, 's0', 'r0', 0), '非法行类型柜'),
    );
    registerTarget(
      'invalid_row_slots',
      await addAbnormalTarget(roomId, invalidSlotsStructure, (cabinetId) => buildCellKey(cabinetId, 's0', 'r0', 0), '非法行格数柜'),
    );
    registerTarget(
      'hanging_slots_not_one',
      await addAbnormalTarget(roomId, hangingStructure, (cabinetId) => buildCellKey(cabinetId, 's0', 'r0', 0), '非法挂衣柜'),
    );
    expect(abnormal).toHaveLength(13);

    // 正常柜：一个仅有可映射格位（0045 会修复其过期序号）的空柜，一个带物品/容器的正常柜。
    const normalEmptyId = await insertCabinet(roomId, simpleStructure, '正常空柜');
    await insertCell({
      cabinetId: normalEmptyId,
      cellKey: buildCellKey(normalEmptyId, 's0', 'r0', 0),
      sectionIndex: 3,
      rowIndex: 3,
      slotIndex: 1,
      kind: 'drawer',
    });
    const normalWithContentId = await insertCabinet(roomId, simpleStructure, '正常有内容柜');
    const normalContentCellId = await insertCell({
      cabinetId: normalWithContentId,
      cellKey: buildCellKey(normalWithContentId, 's0', 'r0', 0),
    });
    await insertItem({ cabinetId: normalWithContentId, cellId: normalContentCellId });
    await insertContainer({ cabinetId: normalWithContentId, cellId: normalContentCellId });

    // 畸形结构但没有活动格位：不是目标。
    const malformedNoActiveCellsId = await insertCabinet(roomId, malformedSectionsStructure, '畸形无活动格位柜');
    await insertCell({
      cabinetId: malformedNoActiveCellsId,
      cellKey: buildCellKey(malformedNoActiveCellsId, 's0', 'r0', 0),
      deletedAt: new Date('2025-01-01T00:00:00.000Z'),
    });

    // 已软删柜：即使有异常活动格位也不重复处理。
    const alreadyDeletedId = await insertCabinet(roomId, simpleStructure, '已软删柜', {
      deletedAt: new Date('2025-01-01T00:00:00.000Z'),
      version: 4,
    });
    await insertCell({ cabinetId: alreadyDeletedId, cellKey: 's9:r9:c9' });

    // 按升级顺序先执行 0045 回填，再执行 0046 清理。
    await pool.query(await readFile(MIGRATION_0045_FILE, 'utf8'));
    const repairedNormal = await pool.query<{
      section_index: number;
      row_index: number;
      slot_index: number;
      kind: string;
    }>('SELECT section_index, row_index, slot_index, kind FROM cells WHERE cell_key = $1', [
      buildCellKey(normalEmptyId, 's0', 'r0', 0),
    ]);
    expect(repairedNormal.rows[0]).toMatchObject({
      section_index: 0,
      row_index: 0,
      slot_index: 0,
      kind: 'shelf',
    });

    const cabinetsBefore = await snapshotCabinets();
    const cellsBefore = await snapshotTable('cells');
    const itemsBefore = await snapshotTable('items');
    const containersBefore = await snapshotTable('containers');

    await pool.query(await readFile(MIGRATION_0046_FILE, 'utf8'));

    const cabinetsAfter = await snapshotCabinets();
    const beforeById = new Map(cabinetsBefore.map((row) => [row.id, row]));
    const afterById = new Map(cabinetsAfter.map((row) => [row.id, row]));
    for (const target of abnormal) {
      const before = beforeById.get(target.cabinetId);
      const after = afterById.get(target.cabinetId);
      expect(before, `${target.category} 目标柜应存在`).toBeDefined();
      expect(after, `${target.category} 目标柜应存在`).toBeDefined();
      if (before === undefined || after === undefined) continue;
      expect(before.deleted_at, `${target.category} 目标柜迁移前应活动`).toBeNull();
      expect(after.deleted_at, `${target.category} 目标柜应被软删`).toBeInstanceOf(Date);
      expect(after.version, `${target.category} 目标柜版本应递增`).toBe(before.version + 1);
      expect(after.updated_at, `${target.category} updated_at 应随软删更新`).toEqual(after.deleted_at);
      expect(after).toMatchObject({
        family_id: before.family_id,
        room_id: before.room_id,
        name: before.name,
        template: before.template,
        structure: before.structure,
        structure_revision: before.structure_revision,
        generator_version: before.generator_version,
        cover_file_id: before.cover_file_id,
        sort_order: before.sort_order,
        note: before.note,
        created_at: before.created_at,
      });
    }
    for (const unaffectedId of [normalEmptyId, normalWithContentId, malformedNoActiveCellsId, alreadyDeletedId]) {
      expect(afterById.get(unaffectedId), `非目标柜 ${unaffectedId} 不应变化`).toEqual(
        beforeById.get(unaffectedId),
      );
    }
    expect(cabinetsAfter.filter((row) => row.deleted_at !== null).length).toBe(
      cabinetsBefore.filter((row) => row.deleted_at !== null).length + abnormal.length,
    );
    expect(await snapshotTable('cells')).toEqual(cellsBefore);
    expect(await snapshotTable('items')).toEqual(itemsBefore);
    expect(await snapshotTable('containers')).toEqual(containersBefore);

    // 重复执行：已软删柜不再是目标，所有表逐行不变。
    await pool.query(await readFile(MIGRATION_0046_FILE, 'utf8'));
    expect(await snapshotCabinets()).toEqual(cabinetsAfter);
    expect(await snapshotTable('cells')).toEqual(cellsBefore);
    expect(await snapshotTable('items')).toEqual(itemsBefore);
    expect(await snapshotTable('containers')).toEqual(containersBefore);
  });

  it('任一目标柜非空时抛出异常并整体回滚，不软删任何柜子（含空目标柜）', async () => {
    const roomId = await insertRoom('护栏房间');
    const simpleStructure = structureWithSections([
      { id: 's0', widthRatio: 1, rows: [{ id: 'r0', heightRatio: 1, kind: 'shelf', slots: 1 }] },
    ]);

    const emptyTargetId = await insertCabinet(roomId, simpleStructure, '空目标柜');
    await insertCell({ cabinetId: emptyTargetId, cellKey: 'legacy-fail-empty' });

    const cellItemTargetId = await insertCabinet(roomId, simpleStructure, '格位物品目标柜');
    const cellItemCellId = await insertCell({ cabinetId: cellItemTargetId, cellKey: 'legacy-fail-cell' });
    await insertItem({ cabinetId: cellItemTargetId, cellId: cellItemCellId });
    await insertItem({ cabinetId: null, cellId: cellItemCellId });

    const inboxItemTargetId = await insertCabinet(roomId, simpleStructure, '待归位上下文目标柜');
    await insertCell({ cabinetId: inboxItemTargetId, cellKey: 'legacy-fail-inbox' });
    await insertItem({ cabinetId: inboxItemTargetId });

    const containerOnlyTargetId = await insertCabinet(roomId, simpleStructure, '容器目标柜');
    const containerOnlyCellId = await insertCell({
      cabinetId: containerOnlyTargetId,
      cellKey: 'legacy-fail-container',
    });
    await insertContainer({ cabinetId: containerOnlyTargetId, cellId: containerOnlyCellId });

    const containerItemTargetId = await insertCabinet(roomId, simpleStructure, '容器链内容物目标柜');
    const containerItemCellId = await insertCell({
      cabinetId: containerItemTargetId,
      cellKey: 'legacy-fail-container-item',
    });
    const parentContainerId = await insertContainer({
      cabinetId: containerItemTargetId,
      cellId: containerItemCellId,
    });
    const childContainerId = await insertContainer({
      cabinetId: containerItemTargetId,
      parentContainerId,
    });
    await insertItem({ cabinetId: null, containerId: childContainerId });

    const cabinetsBefore = await snapshotCabinets();
    const cellsBefore = await snapshotTable('cells');
    const itemsBefore = await snapshotTable('items');
    const containersBefore = await snapshotTable('containers');

    let failureMessage = '';
    try {
      await pool.query(await readFile(MIGRATION_0046_FILE, 'utf8'));
    } catch (error) {
      failureMessage = error instanceof Error ? error.message : String(error);
    }

    expect(failureMessage, '非空目标柜必须中止迁移').not.toBe('');
    expect(failureMessage).toContain('0046');
    expect(failureMessage).toContain('目标柜 5 个');
    expect(failureMessage).toContain('4 个仍有活动物品/容器');
    expect(failureMessage).toContain(`${cellItemTargetId}(items=2;containers=0)`);
    expect(failureMessage).toContain(`${inboxItemTargetId}(items=1;containers=0)`);
    expect(failureMessage).toContain(`${containerOnlyTargetId}(items=0;containers=1)`);
    expect(failureMessage).toContain(`${containerItemTargetId}(items=1;containers=2)`);
    expect(failureMessage).not.toContain(emptyTargetId);

    // 事务回滚：全部表逐行不变，空目标柜也没有被顺手软删。
    expect(await snapshotCabinets()).toEqual(cabinetsBefore);
    expect(await snapshotTable('cells')).toEqual(cellsBefore);
    expect(await snapshotTable('items')).toEqual(itemsBefore);
    expect(await snapshotTable('containers')).toEqual(containersBefore);
  });
});
