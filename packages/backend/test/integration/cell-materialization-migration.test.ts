/**
 * 迁移 0045（格位物化派生列修复）真实数据库集成测试。
 *
 * 职责：在已完成全量迁移的 schema 上预置结构与 cell_key 可映射、但 section_index/row_index/
 * slot_index/kind 过期的活动格位，重新执行 `0045_cell_materialization_backfill.sql`，断言：
 * 可唯一映射的活动格位四列修复正确；软删格位、无法解析的历史 key、短 id 不符、分区/行 id
 * 缺失或重复、slot 越界、畸形结构、非法的行 kind/slots 与 hanging 行 slots<>1 保持原样；
 * 物品/容器与柜体结构未被移动或改写；除四个派生列外所有列不变；重复执行结果逐行一致。
 *
 * 边界：只验证数据迁移语义，不验证结构 apply 的运行时写入路径（由 cell-materialization.test 覆盖）；
 * 不连接开发或公网数据库，不复制迁移的映射逻辑。
 *
 * 依赖方向：测试 → `prepareMigratedDatabase` 夹具、迁移运行器目录常量与 0045 SQL 文件、
 * 共享 `buildCellKey`/`cabinetShortId` 生成 key；不导入应用 service。
 *
 * 关键不变量：迁移只 UPDATE 活动格位的四个派生列，不插入/删除行，不移动物品/容器，
 * 不修改 cabinets.structure、软删格位或与修复无关的列。
 */
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { buildCellKey, cabinetShortId } from '@guiwei/shared';
import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { MIGRATIONS_DIRECTORY } from '../../src/migrations/runner';
import { closeTestPool, createFamilyFixture, prepareMigratedDatabase } from '../support/database-fixture';

/** 迁移 0045 文件绝对路径。 */
const MIGRATION_FILE = join(MIGRATIONS_DIRECTORY, '0045_cell_materialization_backfill.sql');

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

/** 用给定 sections 构造一个结构外壳；畸形用例可传非数组 sections/rows。 */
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

/** 插入一个房间并返回 id。 */
async function insertRoom(name: string): Promise<string> {
  const roomId = randomUUID();
  await pool.query('INSERT INTO rooms (id, family_id, name) VALUES ($1, $2, $3)', [roomId, familyId, name]);
  return roomId;
}

/** 插入一个柜体并返回 id；structure 原样写入（含畸形数据用例）。 */
async function insertCabinet(
  roomId: string,
  structure: Record<string, unknown>,
  name: string,
): Promise<string> {
  const cabinetId = randomUUID();
  await pool.query(
    `INSERT INTO cabinets (id, family_id, room_id, name, template, structure, structure_revision, generator_version)
     VALUES ($1, $2, $3, $4, 'custom', $5::jsonb, 1, 1)`,
    [cabinetId, familyId, roomId, name, JSON.stringify(structure)],
  );
  return cabinetId;
}

/** 待迁移格位的预置字段。 */
interface CellSeed {
  readonly cabinetId: string;
  readonly cellKey: string;
  readonly sectionIndex: number;
  readonly rowIndex: number;
  readonly slotIndex: number;
  readonly kind: 'shelf' | 'drawer' | 'hanging';
  readonly deletedAt?: Date;
}

/** 插入一个格位并返回 id；坐标/容量固定为合法值，四列由用例预置。 */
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
      seed.sectionIndex,
      seed.rowIndex,
      seed.slotIndex,
      seed.kind,
      seed.deletedAt ?? null,
    ],
  );
  return cellId;
}

/** 读取整表快照（迁移前后逐行比较无关列）。 */
async function snapshotTable(
  table: 'cells' | 'cabinets' | 'items' | 'containers',
): Promise<Array<Record<string, unknown>>> {
  const result = await pool.query<Record<string, unknown>>(`SELECT * FROM ${table} ORDER BY id`);
  return result.rows;
}

/** 读取 0045 SQL 文件并执行。 */
async function applyCellMigration(): Promise<void> {
  const sql = await readFile(MIGRATION_FILE, 'utf8');
  await pool.query(sql);
}

/** 期望的派生列修复结果。 */
interface ExpectedDerivedColumns {
  readonly section_index: number;
  readonly row_index: number;
  readonly slot_index: number;
  readonly kind: string;
}

describe('迁移 0045：格位物化派生列修复', () => {
  it('按结构与 cell_key 修复活动格位，异常/软删格位与无关列保持原样，重复执行一致', async () => {
    const roomId = await insertRoom('迁移房间');

    // 主柜：多分区、多行；行 id 与分区 id 含 `-`/`_`，且 row_a 在两个分区中复用（合法）。
    const mainSections = [
      {
        id: 'left-1',
        widthRatio: 0.5,
        rows: [
          { id: 'row_a', heightRatio: 0.3, kind: 'shelf', slots: 2 },
          { id: 'row-b', heightRatio: 0.3, kind: 'shelf', slots: 2 },
          { id: 'row_c', heightRatio: 0.4, kind: 'drawer', slots: 1 },
        ],
      },
      {
        id: 'right_2',
        widthRatio: 0.5,
        rows: [
          { id: 'row_a', heightRatio: 0.5, kind: 'hanging', slots: 1 },
          { id: 'row_y', heightRatio: 0.5, kind: 'shelf', slots: 3 },
        ],
      },
    ];
    const mainCabinetId = await insertCabinet(roomId, structureWithSections(mainSections), '主柜');
    const mainShortId = cabinetShortId(mainCabinetId);

    // 可唯一映射、预期被修复的活动格位。
    const rowCCellId = await insertCell({
      cabinetId: mainCabinetId,
      cellKey: buildCellKey(mainCabinetId, 'left-1', 'row_c', 0),
      sectionIndex: 1,
      rowIndex: 0,
      slotIndex: 1,
      kind: 'shelf',
    });
    const rowASlotOneCellId = await insertCell({
      cabinetId: mainCabinetId,
      cellKey: buildCellKey(mainCabinetId, 'left-1', 'row_a', 1),
      sectionIndex: 1,
      rowIndex: 2,
      slotIndex: 0,
      kind: 'drawer',
    });
    const rightRowACellId = await insertCell({
      cabinetId: mainCabinetId,
      cellKey: buildCellKey(mainCabinetId, 'right_2', 'row_a', 0),
      sectionIndex: 0,
      rowIndex: 2,
      slotIndex: 3,
      kind: 'shelf',
    });
    const rightRowYCellId = await insertCell({
      cabinetId: mainCabinetId,
      cellKey: buildCellKey(mainCabinetId, 'right_2', 'row_y', 2),
      sectionIndex: 0,
      rowIndex: 0,
      slotIndex: 0,
      kind: 'drawer',
    });
    const alreadyCorrectCellId = await insertCell({
      cabinetId: mainCabinetId,
      cellKey: buildCellKey(mainCabinetId, 'left-1', 'row-b', 0),
      sectionIndex: 0,
      rowIndex: 1,
      slotIndex: 0,
      kind: 'shelf',
    });

    // 软删格位：即使 key 可映射也必须保持原值。
    const softDeletedCellId = await insertCell({
      cabinetId: mainCabinetId,
      cellKey: buildCellKey(mainCabinetId, 'left-1', 'row-b', 1),
      sectionIndex: 2,
      rowIndex: 2,
      slotIndex: 2,
      kind: 'drawer',
      deletedAt: new Date('2020-01-01T00:00:00.000Z'),
    });

    // 无法解析或无法唯一映射的异常活动格位。
    const legacyCellId = await insertCell({
      cabinetId: mainCabinetId,
      cellKey: 's0:r0:c0',
      sectionIndex: 2,
      rowIndex: 1,
      slotIndex: 0,
      kind: 'drawer',
    });
    const malformedKeyCellId = await insertCell({
      cabinetId: mainCabinetId,
      cellKey: 'cab-1234567-sleft-1:rrow_a:c0',
      sectionIndex: 1,
      rowIndex: 1,
      slotIndex: 1,
      kind: 'drawer',
    });
    const wrongShortId = mainShortId === '00000000' ? '11111111' : '00000000';
    const wrongShortIdCellId = await insertCell({
      cabinetId: mainCabinetId,
      cellKey: `cab-${wrongShortId}-sleft-1:rrow_a:c0`,
      sectionIndex: 1,
      rowIndex: 0,
      slotIndex: 0,
      kind: 'drawer',
    });
    const missingRowCellId = await insertCell({
      cabinetId: mainCabinetId,
      cellKey: buildCellKey(mainCabinetId, 'left-1', 'row_missing', 0),
      sectionIndex: 1,
      rowIndex: 0,
      slotIndex: 0,
      kind: 'drawer',
    });
    const missingSectionCellId = await insertCell({
      cabinetId: mainCabinetId,
      cellKey: buildCellKey(mainCabinetId, 'left_missing', 'row_a', 0),
      sectionIndex: 1,
      rowIndex: 0,
      slotIndex: 0,
      kind: 'drawer',
    });
    const slotOutOfRangeCellId = await insertCell({
      cabinetId: mainCabinetId,
      cellKey: buildCellKey(mainCabinetId, 'left-1', 'row_a', 2),
      sectionIndex: 1,
      rowIndex: 0,
      slotIndex: 0,
      kind: 'shelf',
    });
    const hugeSlotCellId = await insertCell({
      cabinetId: mainCabinetId,
      cellKey: `cab-${mainShortId}-sleft-1:rrow_a:c999999999999999999999`,
      sectionIndex: 1,
      rowIndex: 0,
      slotIndex: 0,
      kind: 'shelf',
    });

    // 重复分区 id：key 无法唯一映射到分区，保持原样。
    const duplicateSectionCabinetId = await insertCabinet(
      roomId,
      structureWithSections([
        { id: 'dup', widthRatio: 0.5, rows: [{ id: 'row', heightRatio: 1, kind: 'shelf', slots: 1 }] },
        { id: 'dup', widthRatio: 0.5, rows: [{ id: 'row', heightRatio: 1, kind: 'drawer', slots: 1 }] },
      ]),
      '重复分区柜',
    );
    const duplicateSectionCellId = await insertCell({
      cabinetId: duplicateSectionCabinetId,
      cellKey: buildCellKey(duplicateSectionCabinetId, 'dup', 'row', 0),
      sectionIndex: 0,
      rowIndex: 0,
      slotIndex: 0,
      kind: 'shelf',
    });

    // 重复行 id：重复行上的 key 保持原样，唯一行仍按当前结构修复。
    const duplicateRowCabinetId = await insertCabinet(
      roomId,
      structureWithSections([
        {
          id: 's0',
          widthRatio: 1,
          rows: [
            { id: 'dup', heightRatio: 0.4, kind: 'shelf', slots: 1 },
            { id: 'dup', heightRatio: 0.3, kind: 'drawer', slots: 1 },
            { id: 'uniq', heightRatio: 0.3, kind: 'hanging', slots: 1 },
          ],
        },
      ]),
      '重复行柜',
    );
    const duplicateRowCellId = await insertCell({
      cabinetId: duplicateRowCabinetId,
      cellKey: buildCellKey(duplicateRowCabinetId, 's0', 'dup', 0),
      sectionIndex: 0,
      rowIndex: 0,
      slotIndex: 0,
      kind: 'shelf',
    });
    const uniqueRowCellId = await insertCell({
      cabinetId: duplicateRowCabinetId,
      cellKey: buildCellKey(duplicateRowCabinetId, 's0', 'uniq', 0),
      sectionIndex: 1,
      rowIndex: 0,
      slotIndex: 0,
      kind: 'shelf',
    });

    // 畸形结构：sections 非数组、rows 非数组均不得导致迁移失败，格位保持原样。
    const malformedSectionsCabinetId = await insertCabinet(
      roomId,
      structureWithSections('not-an-array'),
      '畸形分区柜',
    );
    const malformedSectionsCellId = await insertCell({
      cabinetId: malformedSectionsCabinetId,
      cellKey: buildCellKey(malformedSectionsCabinetId, 's0', 'row_a', 0),
      sectionIndex: 1,
      rowIndex: 1,
      slotIndex: 0,
      kind: 'drawer',
    });
    const malformedRowsCabinetId = await insertCabinet(
      roomId,
      structureWithSections([{ id: 's0', widthRatio: 1, rows: 'not-an-array' }]),
      '畸形行柜',
    );
    const malformedRowsCellId = await insertCell({
      cabinetId: malformedRowsCabinetId,
      cellKey: buildCellKey(malformedRowsCabinetId, 's0', 'row_a', 0),
      sectionIndex: 1,
      rowIndex: 1,
      slotIndex: 0,
      kind: 'drawer',
    });

    // 非法的行 kind/slots：不得触发 CHECK/cast 错误，相关格位保持原样。
    const invalidRowCabinetId = await insertCabinet(
      roomId,
      structureWithSections([
        {
          id: 's0',
          widthRatio: 1,
          rows: [
            { id: 'badkind', heightRatio: 0.5, kind: 'unknown', slots: 1 },
            { id: 'badslots', heightRatio: 0.5, kind: 'shelf', slots: 9 },
          ],
        },
      ]),
      '非法行柜',
    );
    const invalidKindCellId = await insertCell({
      cabinetId: invalidRowCabinetId,
      cellKey: buildCellKey(invalidRowCabinetId, 's0', 'badkind', 0),
      sectionIndex: 1,
      rowIndex: 1,
      slotIndex: 1,
      kind: 'shelf',
    });
    const invalidSlotsCellId = await insertCell({
      cabinetId: invalidRowCabinetId,
      cellKey: buildCellKey(invalidRowCabinetId, 's0', 'badslots', 0),
      sectionIndex: 1,
      rowIndex: 1,
      slotIndex: 0,
      kind: 'drawer',
    });

    // 挂衣行按结构 schema 必须 slots=1；hanging + slots=2 属于非法行，不得被映射修复。
    const invalidHangingCabinetId = await insertCabinet(
      roomId,
      structureWithSections([
        {
          id: 's0',
          widthRatio: 1,
          rows: [{ id: 'hanging2', heightRatio: 1, kind: 'hanging', slots: 2 }],
        },
      ]),
      '非法挂衣柜',
    );
    const invalidHangingCellId = await insertCell({
      cabinetId: invalidHangingCabinetId,
      cellKey: buildCellKey(invalidHangingCabinetId, 's0', 'hanging2', 0),
      sectionIndex: 1,
      rowIndex: 1,
      slotIndex: 1,
      kind: 'shelf',
    });

    // 物品/容器锚定在将被修复的格位上：迁移不得移动它们。
    const itemId = randomUUID();
    await pool.query(
      `INSERT INTO items (id, family_id, cabinet_id, cell_id, name, quantity, unit)
       VALUES ($1, $2, $3, $4, '迁移物品', 1, '个')`,
      [itemId, familyId, mainCabinetId, rowCCellId],
    );
    const containerId = randomUUID();
    await pool.query(
      `INSERT INTO containers (id, family_id, cabinet_id, cell_id, kind, name)
       VALUES ($1, $2, $3, $4, 'box', '迁移收纳盒')`,
      [containerId, familyId, mainCabinetId, rowCCellId],
    );

    const expectedUpdates = new Map<string, ExpectedDerivedColumns>([
      [rowCCellId, { section_index: 0, row_index: 2, slot_index: 0, kind: 'drawer' }],
      [rowASlotOneCellId, { section_index: 0, row_index: 0, slot_index: 1, kind: 'shelf' }],
      [rightRowACellId, { section_index: 1, row_index: 0, slot_index: 0, kind: 'hanging' }],
      [rightRowYCellId, { section_index: 1, row_index: 1, slot_index: 2, kind: 'shelf' }],
      [alreadyCorrectCellId, { section_index: 0, row_index: 1, slot_index: 0, kind: 'shelf' }],
      [uniqueRowCellId, { section_index: 0, row_index: 2, slot_index: 0, kind: 'hanging' }],
    ]);

    const cabinetsBefore = await snapshotTable('cabinets');
    const itemsBefore = await snapshotTable('items');
    const containersBefore = await snapshotTable('containers');
    const cellsBefore = await snapshotTable('cells');
    const beforeById = new Map(cellsBefore.map((row) => [row.id as string, row]));
    // 确认预置数据确实过期，避免迁移未被验证。
    expect(beforeById.get(rowCCellId)).toMatchObject({
      section_index: 1,
      row_index: 0,
      slot_index: 1,
      kind: 'shelf',
    });
    expect(beforeById.get(rightRowACellId)).toMatchObject({
      section_index: 0,
      row_index: 2,
      slot_index: 3,
      kind: 'shelf',
    });

    await applyCellMigration();

    const expectedCells = cellsBefore.map((row) => {
      const update = expectedUpdates.get(row.id as string);
      return update === undefined ? row : { ...row, ...update };
    });
    const cellsAfter = await snapshotTable('cells');
    expect(cellsAfter).toEqual(expectedCells);

    const afterById = new Map(cellsAfter.map((row) => [row.id as string, row]));
    expect(afterById.get(rowCCellId)).toMatchObject({
      section_index: 0,
      row_index: 2,
      slot_index: 0,
      kind: 'drawer',
    });
    expect(afterById.get(rowASlotOneCellId)).toMatchObject({
      section_index: 0,
      row_index: 0,
      slot_index: 1,
      kind: 'shelf',
    });
    expect(afterById.get(rightRowACellId)).toMatchObject({
      section_index: 1,
      row_index: 0,
      slot_index: 0,
      kind: 'hanging',
    });
    expect(afterById.get(rightRowYCellId)).toMatchObject({
      section_index: 1,
      row_index: 1,
      slot_index: 2,
      kind: 'shelf',
    });
    expect(afterById.get(uniqueRowCellId)).toMatchObject({
      section_index: 0,
      row_index: 2,
      slot_index: 0,
      kind: 'hanging',
    });

    // 软删、无法解析/唯一映射、畸形结构与非法行均保持逐列不变。
    for (const unchangedId of [
      softDeletedCellId,
      legacyCellId,
      malformedKeyCellId,
      wrongShortIdCellId,
      missingRowCellId,
      missingSectionCellId,
      slotOutOfRangeCellId,
      hugeSlotCellId,
      duplicateSectionCellId,
      duplicateRowCellId,
      malformedSectionsCellId,
      malformedRowsCellId,
      invalidKindCellId,
      invalidSlotsCellId,
      invalidHangingCellId,
    ]) {
      expect(afterById.get(unchangedId), `异常/软删格位 ${unchangedId} 不应变化`).toEqual(
        beforeById.get(unchangedId),
      );
    }
    // hanging + slots=2 不得被改为 hanging；保留原 kind/序号，验证边界分类没有漏判。
    expect(afterById.get(invalidHangingCellId)).toMatchObject({
      section_index: 1,
      row_index: 1,
      slot_index: 1,
      kind: 'shelf',
    });

    // 不移动物品/容器，不改柜体结构。
    expect(await snapshotTable('cabinets')).toEqual(cabinetsBefore);
    expect(await snapshotTable('items')).toEqual(itemsBefore);
    expect(await snapshotTable('containers')).toEqual(containersBefore);

    // 重复执行：逐表逐行结果一致。
    await applyCellMigration();
    expect(await snapshotTable('cells')).toEqual(cellsAfter);
    expect(await snapshotTable('cabinets')).toEqual(cabinetsBefore);
    expect(await snapshotTable('items')).toEqual(itemsBefore);
    expect(await snapshotTable('containers')).toEqual(containersBefore);
  });
});
