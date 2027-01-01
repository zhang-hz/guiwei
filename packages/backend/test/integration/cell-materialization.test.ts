/**
 * 柜体结构 apply 的格位物化集成测试（真实数据库）。
 *
 * 职责：覆盖结构 apply 的保留格位序号/类型/坐标/容量/修订号同步与 INV-CELL-2 事务内校验，
 * 复现多分区抽屉柜在「抽屉 4」后插入新抽屉行后的用户场景：旧抽屉 5 的保留格位行号更新为
 * 下一层（标签变为「抽屉 6」），新行占用第 5 层（「抽屉 5」），物品仍绑定旧 cellKey。
 *
 * 边界：校验服务端物化与标签投影（getCabinetItems、位置树、物品/收纳盒标签读取器）；
 * 不验证前端渲染、3D 画质或 location-reader 的 scale 文案（属独立的标签读取器口径）。
 *
 * 依赖方向：测试 → SpaceService/SceneService、repository 查询、标签/位置读取器与共享
 * `generateCells`/`parseCellKey`；不复制服务端迁移逻辑，不连接开发或公网数据库。
 *
 * 关键不变量：活动格位与 `generateCells` 逐项一致；坐标/容量按 DDL 的 numeric 精度比较；
 * 结构 apply 后物品位置不丢失、旧 key 不改变。
 */
import { randomUUID } from 'node:crypto';

import type {
  CabinetCell,
  CabinetStructure,
} from '@guiwei/shared';
import { CabinetStructure as CabinetStructureSchema, parseCellKey } from '@guiwei/shared';
import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createUnitOfWork, type UnitOfWork } from '../../src/db/uow';
import { createLabelItemReader } from '../../src/modules/items/label-reader';
import { createLabelContainerReader } from '../../src/modules/spaces/label-reader';
import { SceneService } from '../../src/modules/spaces/scene-service';
import { SpaceService, type SpaceScope } from '../../src/modules/spaces/space-service';
import { generateStructureCells } from '../../src/modules/spaces/domain';
import {
  closeTestPool,
  createFamilyFixture,
  prepareMigratedDatabase,
} from '../support/database-fixture';

/** 活动格位投影查询行。 */
interface ActiveCellRow {
  readonly id: string;
  readonly cell_key: string;
  readonly section_index: number;
  readonly row_index: number;
  readonly slot_index: number;
  readonly kind: string;
  readonly x: string;
  readonly y: string;
  readonly w: string;
  readonly h: string;
  readonly capacity_points: string;
  readonly structure_revision: number;
}

/** 测试用行规格。 */
interface RowSpec {
  readonly id: string;
  readonly kind: 'shelf' | 'drawer' | 'hanging';
  readonly slots: number;
}

let pool: Pool;
let uow: UnitOfWork;
let spaces: SpaceService;
let scenes: SceneService;
let scope: SpaceScope;

beforeAll(async () => {
  pool = await prepareMigratedDatabase();
  uow = createUnitOfWork({ pool });
  spaces = new SpaceService({ uow });
  scenes = new SceneService({ uow, spaces });
  const family = await createFamilyFixture(pool);
  scope = {
    familyId: family.familyId,
    userId: family.userId,
    memberId: family.memberId,
    role: 'owner',
  };
});

afterAll(async () => {
  await closeTestPool(pool);
});

/** 构造单分区结构（行高均分；测试只依赖序号与类型，不依赖物理尺寸）。 */
function singleSectionStructure(rows: readonly RowSpec[]): CabinetStructure {
  const heightRatio = 1 / rows.length;
  return CabinetStructureSchema.parse({
    schema: 'guiwei.cabinet/2',
    generatorVersion: 1,
    template: 'custom',
    dimsCm: { w: 120, h: 180, d: 55 },
    sections: [
      {
        id: 's0',
        widthRatio: 1,
        rows: rows.map((row) => ({
          id: row.id,
          heightRatio,
          kind: row.kind,
          slots: row.slots,
        })),
      },
    ],
    doors: { type: 'none', count: 1, handle: 'none' },
    material: { carcass: 'cream', front: 'cream', handle: 'none' },
    options: { showBackPanel: true, skirtingCm: 0 },
  });
}

/**
 * 构造复现用户场景的两分区抽屉柜：左区为多行抽屉，右区为单行层板。
 *
 * @param rowIds 左区抽屉行的稳定 id（顺序即行序号）。
 */
function drawerScenarioStructure(rowIds: readonly string[]): CabinetStructure {
  const heightRatio = 1 / rowIds.length;
  return CabinetStructureSchema.parse({
    schema: 'guiwei.cabinet/2',
    generatorVersion: 1,
    template: 'custom',
    dimsCm: { w: 140, h: 200, d: 55 },
    sections: [
      {
        id: 's0',
        widthRatio: 0.6,
        rows: rowIds.map((id) => ({ id, heightRatio, kind: 'drawer', slots: 1 })),
      },
      {
        id: 's1',
        widthRatio: 0.4,
        rows: [{ id: 'side', heightRatio: 1, kind: 'shelf', slots: 1 }],
      },
    ],
    doors: { type: 'none', count: 1, handle: 'none' },
    material: { carcass: 'cream', front: 'cream', handle: 'none' },
    options: { showBackPanel: true, skirtingCm: 0 },
  });
}

/**
 * 构造多分区单行结构：每个分区一个稳定 id 的行，用于验证分区增删后保留格位的
 * `section_index` 变化。分区顺序即数组顺序，行 id 在各分区内唯一。
 */
function multiSectionStructure(
  sections: ReadonlyArray<{ readonly id: string; readonly rowId: string }>,
): CabinetStructure {
  const widthRatio = 1 / sections.length;
  return CabinetStructureSchema.parse({
    schema: 'guiwei.cabinet/2',
    generatorVersion: 1,
    template: 'custom',
    dimsCm: { w: 120, h: 180, d: 55 },
    sections: sections.map(({ id, rowId }) => ({
      id,
      widthRatio,
      rows: [{ id: rowId, heightRatio: 1, kind: 'shelf', slots: 1 }],
    })),
    doors: { type: 'none', count: 1, handle: 'none' },
    material: { carcass: 'cream', front: 'cream', handle: 'none' },
    options: { showBackPanel: true, skirtingCm: 0 },
  });
}

/** 查询柜体当前活动格位。 */
async function readActiveCells(cabinetId: string): Promise<ActiveCellRow[]> {
  const result = await pool.query<ActiveCellRow>(
    `SELECT id, cell_key, section_index, row_index, slot_index, kind,
            x::text, y::text, w::text, h::text, capacity_points::text, structure_revision
       FROM cells
      WHERE cabinet_id = $1 AND deleted_at IS NULL
      ORDER BY cell_key`,
    [cabinetId],
  );
  return result.rows;
}

/** 读取柜体活动格位的完整行，用于事务回滚断言（包含更新时间等无关列）。 */
async function readFullActiveCells(cabinetId: string): Promise<Array<Record<string, unknown>>> {
  const result = await pool.query<Record<string, unknown>>(
    `SELECT * FROM cells WHERE cabinet_id = $1 AND deleted_at IS NULL ORDER BY cell_key`,
    [cabinetId],
  );
  return result.rows;
}

/** 按列精度比较数值文本：坐标 numeric(6,4) 与容量 numeric(5,1) 的半个最小单位容差。 */
function expectNumericColumn(actual: string, expected: number, decimals: number, label: string): void {
  const tolerance = 0.5 * 10 ** -decimals + 1e-9;
  const actualNumber = Number(actual);
  expect(Number.isFinite(actualNumber), `${label} 应为有限数值`).toBe(true);
  expect(Math.abs(actualNumber - expected), label).toBeLessThanOrEqual(tolerance);
}

/** 按 key 从生成结果中定位指定行/格位。 */
function generatedCell(
  cabinetId: string,
  structure: CabinetStructure,
  revision: number,
  rowId: string,
  slotIndex = 0,
): CabinetCell {
  const cell = generateStructureCells(cabinetId, structure, revision).find((candidate) => {
    const parsed = parseCellKey(candidate.key);
    return parsed?.rowId === rowId && parsed.slotIndex === slotIndex;
  });
  if (cell === undefined) throw new Error(`生成结果缺少格位：row=${rowId} slot=${slotIndex}`);
  return cell;
}

/**
 * 断言活动格位与共享 `generateCells` 逐项一致（独立于服务端不变量校验器的测试口径）。
 *
 * @param cabinetId 柜体 id。
 * @param structure 当前结构。
 * @param revision 当前结构修订号。
 */
async function expectCellsMatchGenerated(
  cabinetId: string,
  structure: CabinetStructure,
  revision: number,
): Promise<void> {
  const expected = generateStructureCells(cabinetId, structure, revision);
  const rows = await readActiveCells(cabinetId);
  expect(rows.map((row) => row.cell_key).sort(), '活动格位 key 集合').toEqual(
    expected.map((cell) => cell.key).sort(),
  );
  const byKey = new Map(rows.map((row) => [row.cell_key, row]));
  for (const cell of expected) {
    const row = byKey.get(cell.key);
    expect(row, `${cell.key} 应已物化`).toBeDefined();
    if (row === undefined) continue;
    expect(row.section_index, `${cell.key} section_index`).toBe(cell.sectionIndex);
    expect(row.row_index, `${cell.key} row_index`).toBe(cell.rowIndex);
    expect(row.slot_index, `${cell.key} slot_index`).toBe(cell.slotIndex);
    expect(row.kind, `${cell.key} kind`).toBe(cell.kind);
    expectNumericColumn(row.x, cell.x, 4, `${cell.key} x`);
    expectNumericColumn(row.y, cell.y, 4, `${cell.key} y`);
    expectNumericColumn(row.w, cell.w, 4, `${cell.key} w`);
    expectNumericColumn(row.h, cell.h, 4, `${cell.key} h`);
    expectNumericColumn(row.capacity_points, cell.capacityPoints, 1, `${cell.key} capacity_points`);
    expect(row.structure_revision, `${cell.key} structure_revision`).toBe(revision);
  }
}

/** 创建房间与柜体，返回定位所需信息。 */
async function createCabinetFixture(
  structure: CabinetStructure,
  cabinetName: string,
): Promise<{ cabinetId: string; cabinetName: string }> {
  const roomName = `${cabinetName}房间`;
  const { room } = (await spaces.createRoom(scope, { name: roomName }, { requestId: randomUUID() })) as {
    room: { id: string };
  };
  const { cabinet } = (await spaces.createCabinet(
    scope,
    { roomId: room.id, name: cabinetName, template: structure.template, structure } as never,
    { requestId: randomUUID() },
  )) as { cabinet: { id: string } };
  return { cabinetId: cabinet.id, cabinetName };
}

/** 往格位直接写入一件物品，返回物品 id。 */
async function insertItemInCell(cabinetId: string, cellId: string, name: string): Promise<string> {
  const itemId = randomUUID();
  await pool.query(
    `INSERT INTO items (id, family_id, cabinet_id, cell_id, name, quantity, unit)
     VALUES ($1, $2, $3, $4, $5, 1, '个')`,
    [itemId, scope.familyId, cabinetId, cellId, name],
  );
  return itemId;
}

/** 往格位直接写入一个收纳盒，返回收纳盒 id。 */
async function insertContainerInCell(cabinetId: string, cellId: string, name: string): Promise<string> {
  const containerId = randomUUID();
  await pool.query(
    `INSERT INTO containers (id, family_id, cabinet_id, cell_id, kind, name)
     VALUES ($1, $2, $3, $4, 'box', $5)`,
    [containerId, scope.familyId, cabinetId, cellId, name],
  );
  return containerId;
}

describe('柜体结构 apply 的格位物化', () => {
  it('在抽屉 4 后插入新抽屉行：保留格位的行号/标签更新，物品仍绑定旧 cellKey', async () => {
    const structureBefore = drawerScenarioStructure(['d1', 'd2', 'd3', 'd4', 'd5']);
    const structureAfter = drawerScenarioStructure(['d1', 'd2', 'd3', 'd4', 'dnew', 'd5']);
    const { cabinetId, cabinetName } = await createCabinetFixture(structureBefore, '场景抽屉柜');

    const oldCellBefore = generatedCell(cabinetId, structureBefore, 1, 'd5');
    const oldCellRow = (await readActiveCells(cabinetId)).find(
      (row) => row.cell_key === oldCellBefore.key,
    );
    expect(oldCellRow, '旧抽屉 5 的格位应已物化').toBeDefined();
    if (oldCellRow === undefined) return;
    const itemId = await insertItemInCell(cabinetId, oldCellRow.id, '旧抽屉物品');
    const containerId = await insertContainerInCell(cabinetId, oldCellRow.id, '旧抽屉收纳盒');

    const applied = (await spaces.applyStructure(scope, cabinetId, structureAfter, 1, {
      requestId: randomUUID(),
    })) as {
      cabinet: { structureRevision: number; version: number };
      cells: Array<{ key: string; kind: string }>;
    };
    expect(applied.cabinet.structureRevision).toBe(2);
    expect(applied.cabinet.version).toBe(2);
    expect(applied.cells.find((cell) => cell.key === oldCellBefore.key)?.kind).toBe('drawer');

    // 活动格位整体与生成器一致（含新分区序号、行序号、坐标、容量与修订号）。
    await expectCellsMatchGenerated(cabinetId, structureAfter, 2);

    const rowsAfter = await readActiveCells(cabinetId);
    const oldCellAfter = rowsAfter.find((row) => row.cell_key === oldCellBefore.key);
    expect(oldCellAfter, '旧抽屉 5 的 key 应保持不变').toBeDefined();
    expect(oldCellAfter?.row_index, '旧抽屉 5 应移到下一层').toBe(5);
    expect(oldCellAfter?.kind).toBe('drawer');
    const newCell = generatedCell(cabinetId, structureAfter, 2, 'dnew');
    const newCellRow = rowsAfter.find((row) => row.cell_key === newCell.key);
    expect(newCellRow, '新抽屉行应生成新格位').toBeDefined();
    expect(newCellRow?.row_index, '新抽屉占用第 5 层（0-based 4）').toBe(4);

    // 物品位置未变：仍绑定旧 cell 与旧 cellKey。
    const itemRow = (
      await pool.query<{ cabinet_id: string | null; cell_id: string | null; container_id: string | null }>(
        'SELECT cabinet_id, cell_id, container_id FROM items WHERE id = $1',
        [itemId],
      )
    ).rows[0];
    expect(itemRow).toEqual({ cabinet_id: cabinetId, cell_id: oldCellRow.id, container_id: null });

    // 场景（3D 数据源）：几何随新结构更新，物品的 cellKey 不变。
    const scene = (await scenes.getScene(scope, cabinetId, 'full')) as unknown as {
      body: {
        cells: Array<{ key: string; x: number; y: number; w: number; h: number; capacityPoints: number }>;
        items: Array<{ id: string; cellKey: string | null }>;
      };
    };
    const sceneOldCell = scene.body.cells.find((cell) => cell.key === oldCellBefore.key);
    expect(sceneOldCell, '场景应包含旧抽屉格位').toBeDefined();
    if (sceneOldCell !== undefined) {
      const oldCellExpected = generatedCell(cabinetId, structureAfter, 2, 'd5');
      expectNumericColumn(String(sceneOldCell.x), oldCellExpected.x, 4, '场景旧格位 x');
      expectNumericColumn(String(sceneOldCell.y), oldCellExpected.y, 4, '场景旧格位 y');
      expectNumericColumn(String(sceneOldCell.w), oldCellExpected.w, 4, '场景旧格位 w');
      expectNumericColumn(String(sceneOldCell.h), oldCellExpected.h, 4, '场景旧格位 h');
      expect(sceneOldCell.y, '场景几何应随结构更新').not.toBe(oldCellBefore.y);
    }
    expect(scene.body.items.find((item) => item.id === itemId)?.cellKey).toBe(oldCellBefore.key);

    // 柜内分组：旧抽屉 5 的格位标签成为「抽屉 6」，新抽屉为「抽屉 5」，无重复标签。
    const grouped = (await scenes.getCabinetItems(scope, cabinetId)) as unknown as {
      groups: Array<{
        cellKey: string;
        cellLabel: string;
        kind: string;
        items: Array<{ id: string }>;
      }>;
    };
    const expectedLabels = [
      '左区 · 抽屉 1',
      '左区 · 抽屉 2',
      '左区 · 抽屉 3',
      '左区 · 抽屉 4',
      '左区 · 抽屉 5',
      '左区 · 抽屉 6',
      '右区 · 第 1 层',
    ];
    expect(grouped.groups.map((group) => group.cellLabel)).toEqual(expectedLabels);
    expect(new Set(grouped.groups.map((group) => group.cellLabel)).size).toBe(expectedLabels.length);
    const oldGroup = grouped.groups.find((group) => group.cellKey === oldCellBefore.key);
    expect(oldGroup?.cellLabel).toBe('左区 · 抽屉 6');
    expect(oldGroup?.items.map((item) => item.id)).toEqual([itemId]);
    expect(grouped.groups.find((group) => group.cellKey === newCell.key)?.cellLabel).toBe(
      '左区 · 抽屉 5',
    );

    // 位置树：标签与柜内分组同源，不出现两个「左区 · 抽屉 5」。
    const tree = (await scenes.getLocationTree(scope, true)) as unknown as {
      rooms: Array<{
        cabinets: Array<{ id: string; cells: Array<{ key: string; label: string }> }>;
      }>;
    };
    const treeCabinet = tree.rooms
      .flatMap((room) => room.cabinets)
      .find((cabinet) => cabinet.id === cabinetId);
    expect(treeCabinet, '位置树应包含目标柜体').toBeDefined();
    if (treeCabinet === undefined) return;
    expect(treeCabinet.cells.map((cell) => cell.label)).toEqual(
      expectedLabels.map((label) => `${cabinetName} · ${label}`),
    );
    expect(treeCabinet.cells.find((cell) => cell.key === oldCellBefore.key)?.label).toBe(
      `${cabinetName} · 左区 · 抽屉 6`,
    );

    // 标签读取器（物品与收纳盒）沿用同一格位标签口径。
    const containerReader = createLabelContainerReader({ db: pool as never });
    const containerLabel = await containerReader.get(scope.familyId, containerId);
    expect(containerLabel?.cellKey).toBe(oldCellBefore.key);
    expect(containerLabel?.cellLabel).toBe('左区 · 抽屉 6');
    const itemReader = createLabelItemReader({ db: pool as never });
    const itemLabel = await itemReader.get(scope.familyId, itemId);
    expect(itemLabel?.cellKey).toBe(oldCellBefore.key);
    expect(itemLabel?.cellLabel).toBe('左区 · 抽屉 6');
    expect(containerLabel?.cellLabel, '标签读取器与柜内分组应一致').toBe(oldGroup?.cellLabel);
    expect(itemLabel?.cellLabel, '标签读取器与柜内分组应一致').toBe(oldGroup?.cellLabel);
  });

  it('修改行 kind（层板→抽屉）后 cell.kind、容量与标签同步更新', async () => {
    const structureBefore = singleSectionStructure([{ id: 'r0', kind: 'shelf', slots: 1 }]);
    const structureAfter = singleSectionStructure([{ id: 'r0', kind: 'drawer', slots: 1 }]);
    const { cabinetId, cabinetName } = await createCabinetFixture(structureBefore, '类型变更柜');
    const cell = generatedCell(cabinetId, structureBefore, 1, 'r0');
    const cellRow = (await readActiveCells(cabinetId)).find((row) => row.cell_key === cell.key);
    expect(cellRow).toBeDefined();
    if (cellRow === undefined) return;
    const itemId = await insertItemInCell(cabinetId, cellRow.id, '类型变更物品');

    const applied = (await spaces.applyStructure(scope, cabinetId, structureAfter, 1, {
      requestId: randomUUID(),
    })) as { cells: Array<{ key: string; kind: string }> };
    expect(applied.cells.find((entry) => entry.key === cell.key)?.kind).toBe('drawer');

    await expectCellsMatchGenerated(cabinetId, structureAfter, 2);
    const updated = (await readActiveCells(cabinetId)).find((row) => row.cell_key === cell.key);
    expect(updated?.kind).toBe('drawer');
    // 层板默认 6 件位、抽屉默认 8 件位；容量只展示，但物化值必须随 kind 更新。
    expect(Number(updated?.capacity_points)).toBe(8);

    const grouped = (await scenes.getCabinetItems(scope, cabinetId)) as unknown as {
      groups: Array<{ cellKey: string; cellLabel: string; kind: string }>;
    };
    const group = grouped.groups.find((entry) => entry.cellKey === cell.key);
    expect(group?.kind).toBe('drawer');
    expect(group?.cellLabel).toBe('抽屉 1');

    const tree = (await scenes.getLocationTree(scope, true)) as unknown as {
      rooms: Array<{ cabinets: Array<{ id: string; cells: Array<{ key: string; label: string }> }> }>;
    };
    const treeCabinet = tree.rooms
      .flatMap((room) => room.cabinets)
      .find((cabinet) => cabinet.id === cabinetId);
    expect(treeCabinet?.cells.find((entry) => entry.key === cell.key)?.label).toBe(
      `${cabinetName} · 抽屉 1`,
    );

    const itemReader = createLabelItemReader({ db: pool as never });
    const itemLabel = await itemReader.get(scope.familyId, itemId);
    expect(itemLabel?.cellLabel).toBe('抽屉 1');
  });

  it('增删分区后保留格位的 section_index 变化并仍与 generateCells 逐项一致', async () => {
    const structureBefore = multiSectionStructure([
      { id: 'sa', rowId: 'ra' },
      { id: 'sb', rowId: 'rb' },
    ]);
    const structureAdded = multiSectionStructure([
      { id: 'sx', rowId: 'rx' },
      { id: 'sa', rowId: 'ra' },
      { id: 'sb', rowId: 'rb' },
    ]);
    const { cabinetId } = await createCabinetFixture(structureBefore, '分区增减柜');
    const raBefore = generatedCell(cabinetId, structureBefore, 1, 'ra');
    const rbBefore = generatedCell(cabinetId, structureBefore, 1, 'rb');

    await spaces.applyStructure(scope, cabinetId, structureAdded, 1, {
      requestId: randomUUID(),
    });
    await expectCellsMatchGenerated(cabinetId, structureAdded, 2);
    const rowsAfterAdd = await readActiveCells(cabinetId);
    expect(rowsAfterAdd.find((row) => row.cell_key === raBefore.key)?.section_index).toBe(1);
    expect(rowsAfterAdd.find((row) => row.cell_key === rbBefore.key)?.section_index).toBe(2);
    const groupedAfterAdd = (await scenes.getCabinetItems(scope, cabinetId)) as unknown as {
      groups: Array<{ cellKey: string; cellLabel: string }>;
    };
    expect(groupedAfterAdd.groups.find((group) => group.cellKey === raBefore.key)?.cellLabel).toBe(
      '中区 · 第 1 层',
    );

    await spaces.applyStructure(scope, cabinetId, structureBefore, 2, {
      requestId: randomUUID(),
    });
    await expectCellsMatchGenerated(cabinetId, structureBefore, 3);
    const rowsAfterRemove = await readActiveCells(cabinetId);
    expect(rowsAfterRemove.find((row) => row.cell_key === raBefore.key)?.section_index).toBe(0);
    expect(rowsAfterRemove.find((row) => row.cell_key === rbBefore.key)?.section_index).toBe(1);
    const groupedAfterRemove = (await scenes.getCabinetItems(scope, cabinetId)) as unknown as {
      groups: Array<{ cellKey: string; cellLabel: string }>;
    };
    expect(groupedAfterRemove.groups.find((group) => group.cellKey === raBefore.key)?.cellLabel).toBe(
      '左区 · 第 1 层',
    );
  });

  it('生成器输出与活动格位不一致时以 MIGRATION_FAILED 整体回滚（重复行 id 故障注入）', async () => {
    const validStructure = singleSectionStructure([{ id: 'r0', kind: 'shelf', slots: 1 }]);
    const { cabinetId } = await createCabinetFixture(validStructure, '回滚柜');
    // 结构经由 API schema 校验后才进入服务；这里直接构造重复行 id，使 generateCells 为同一 key
    // 生成两个不同行序号的格位，从而触发事务内 INV-CELL-2。仅作为服务层故障注入，不改生产语义。
    const row = validStructure.sections[0]!.rows[0]!;
    const invalidStructure = {
      ...validStructure,
      sections: [
        {
          ...validStructure.sections[0]!,
          rows: [
            { ...row, heightRatio: 0.5, kind: 'shelf' as const, slots: 1 },
            { ...row, heightRatio: 0.5, kind: 'drawer' as const, slots: 1 },
          ],
        },
      ],
    } as unknown as CabinetStructure;
    const cellsBefore = await readFullActiveCells(cabinetId);
    const cabinetBefore = (
      await pool.query<{ structure: unknown; structure_revision: number; version: number }>(
        'SELECT structure, structure_revision, version FROM cabinets WHERE id = $1',
        [cabinetId],
      )
    ).rows[0];

    await expect(
      spaces.applyStructure(scope, cabinetId, invalidStructure, 1, { requestId: randomUUID() }),
    ).rejects.toMatchObject({ code: 'MIGRATION_FAILED' });

    expect(await readFullActiveCells(cabinetId)).toEqual(cellsBefore);
    expect(
      (
        await pool.query<{ structure: unknown; structure_revision: number; version: number }>(
          'SELECT structure, structure_revision, version FROM cabinets WHERE id = $1',
          [cabinetId],
        )
      ).rows[0],
    ).toEqual(cabinetBefore);
    const revisions = await pool.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM cabinet_structure_revisions WHERE cabinet_id = $1',
      [cabinetId],
    );
    expect(revisions.rows[0]?.count).toBe(0);
  });

  it('插入行、删除行与 A→B→A 往返后活动格位均与 generateCells 逐项一致', async () => {
    const structureA = singleSectionStructure([
      { id: 'a', kind: 'shelf', slots: 2 },
      { id: 'b', kind: 'shelf', slots: 1 },
      { id: 'c', kind: 'drawer', slots: 1 },
    ]);
    const structureInserted = singleSectionStructure([
      { id: 'a', kind: 'shelf', slots: 2 },
      { id: 'x', kind: 'drawer', slots: 1 },
      { id: 'b', kind: 'shelf', slots: 1 },
      { id: 'c', kind: 'drawer', slots: 1 },
    ]);
    const structureDeleted = singleSectionStructure([
      { id: 'a', kind: 'shelf', slots: 2 },
      { id: 'c', kind: 'drawer', slots: 1 },
    ]);
    const { cabinetId } = await createCabinetFixture(structureA, '往返柜');
    const keysA = generateStructureCells(cabinetId, structureA, 1).map((cell) => cell.key).sort();

    // A → B（插入行）：行序号改变，物化必须与生成器一致。
    await spaces.applyStructure(scope, cabinetId, structureInserted, 1, {
      requestId: randomUUID(),
    });
    await expectCellsMatchGenerated(cabinetId, structureInserted, 2);

    // B → A（删除插入行）：A→B→A 往返后 key 集合与物化恢复一致。
    await spaces.applyStructure(scope, cabinetId, structureA, 2, {
      requestId: randomUUID(),
    });
    await expectCellsMatchGenerated(cabinetId, structureA, 3);
    expect(
      (await readActiveCells(cabinetId)).map((row) => row.cell_key).sort(),
    ).toEqual(keysA);

    // A → C（删除行）：被删行的活动格位消失，保留下来的格位序号与生成器一致。
    await spaces.applyStructure(scope, cabinetId, structureDeleted, 3, {
      requestId: randomUUID(),
    });
    await expectCellsMatchGenerated(cabinetId, structureDeleted, 4);
    const deletedKey = generatedCell(cabinetId, structureA, 3, 'b').key;
    expect(
      (await readActiveCells(cabinetId)).some((row) => row.cell_key === deletedKey),
      '被删行不应保留活动格位',
    ).toBe(false);

    // C → A（再次插入行）：软删 key 重新物化为活动格位后仍满足不变量。
    await spaces.applyStructure(scope, cabinetId, structureA, 4, {
      requestId: randomUUID(),
    });
    await expectCellsMatchGenerated(cabinetId, structureA, 5);
    expect(
      (await readActiveCells(cabinetId)).map((row) => row.cell_key).sort(),
    ).toEqual(keysA);
  });
});
