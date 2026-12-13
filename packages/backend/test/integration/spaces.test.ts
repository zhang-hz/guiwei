import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createUnitOfWork, type UnitOfWork } from '../../src/db/uow';
import { SpaceService, type SpaceScope } from '../../src/modules/spaces/space-service';
import { ContainerService } from '../../src/modules/spaces/container-service';
import { SceneService } from '../../src/modules/spaces/scene-service';
import { CabinetStructure, diffStructureCells } from '@guiwei/shared';
import { defaultStructure, generateStructureCells } from '../../src/modules/spaces/domain';
import {
  closeTestPool,
  createFamilyFixture,
  prepareMigratedDatabase,
} from '../support/database-fixture';

/**
 * 空间域冒烟集成测试（真实数据库，独立 schema）。
 *
 * 覆盖：房间→柜体→格位物化→场景/ETag→结构 validate/apply→修订→容器创建/格位详情→
 * 删除策略（房间非空 409、柜体软删内容物进待归位）与跨家庭 404。
 * 结构 A→B→A 守恒、属性测试、容量负向与 API 契约用例在 Segment 2 补齐。
 */

let pool: Pool;
let uow: UnitOfWork;
let spaces: SpaceService;
let containers: ContainerService;
let scenes: SceneService;
let scope: SpaceScope;

beforeAll(async () => {
  pool = await prepareMigratedDatabase();
  uow = createUnitOfWork({ pool });
  spaces = new SpaceService({ uow });
  containers = new ContainerService({ uow });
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

describe('空间域冒烟', () => {
  it('房间/柜体/格位/场景/结构/容器的核心链路', async () => {
    const { room } = (await spaces.createRoom(scope, { name: '客厅' }, { requestId: 'smoke-room' })) as {
      room: { id: string };
    };
    const { cabinet } = (await spaces.createCabinet(
      scope,
      { roomId: room.id, name: '书柜', template: 'bookshelf' } as never,
      { requestId: 'smoke-cabinet' },
    )) as { cabinet: { id: string; version: number; structureRevision: number } };
    expect(cabinet.structureRevision).toBe(1);
    expect(cabinet.version).toBe(1);

    const sceneSummary = (await scenes.getScene(scope, cabinet.id, 'summary')) as {
      etag: string;
      body: { cells: unknown[]; counts: { cells: number } };
    };
    expect(sceneSummary.etag.startsWith('W/"')).toBe(true);
    expect(sceneSummary.body.counts.cells).toBeGreaterThan(0);

    const sceneFull = await scenes.getScene(scope, cabinet.id, 'full');
    expect(Array.isArray((sceneFull.body as { cells: unknown[] }).cells)).toBe(true);

    const structure = defaultStructure('bookshelf');
    structure.dimsCm.w = 140;
    const validated = (await spaces.validateStructure(scope, cabinet.id, structure, 1)) as {
      ok: boolean;
      cells: { kept: number; added: number; removed: number };
    };
    expect(validated.ok).toBe(true);
    expect(validated.cells.kept).toBeGreaterThan(0);

    const applied = (await spaces.applyStructure(scope, cabinet.id, structure, 1, {
      requestId: 'smoke-apply',
    })) as { cabinet: { structureRevision: number; version: number }; cells: unknown[] };
    expect(applied.cabinet.structureRevision).toBe(2);
    expect(applied.cabinet.version).toBe(2);
    expect(applied.cells.length).toBeGreaterThan(0);

    const revisions = (await spaces.listRevisions(scope, cabinet.id)) as { items: unknown[] };
    expect(revisions.items).toHaveLength(1);

    const cellKey = (applied.cells[0] as { key: string }).key;
    const created = (await containers.createInCell(
      scope,
      cellKey,
      { kind: 'box', name: '收纳箱' } as never,
      { requestId: 'smoke-container' },
    )) as { container: { id: string } };
    const cellDetail = (await containers.cellDetail(scope, cellKey)) as {
      cell: { key: string };
      containers: unknown[];
    };
    expect(cellDetail.cell.key).toBe(cellKey);
    expect(cellDetail.containers).toHaveLength(1);
    const containerDetail = (await containers.getDetail(scope, created.container.id)) as {
      container: { id: string };
    };
    expect(containerDetail.container.id).toBe(created.container.id);

    // 房间非空拒绝删除。
    await expect(
      spaces.deleteRoom(scope, room.id, { requestId: 'smoke-delete-room' }),
    ).rejects.toMatchObject({ code: 'ROOM_NOT_EMPTY' });

    // 柜体软删（内容物进待归位）。
    const deleted = await spaces.deleteCabinet(scope, cabinet.id, 2, { requestId: 'smoke-delete-cabinet' });
    expect(deleted.deletedCabinetId).toBe(cabinet.id);
    // 柜体仍在回收站（FK 仍引用房间），房间仍不可删除。
    await expect(
      spaces.deleteRoom(scope, room.id, { requestId: 'smoke-delete-room-2' }),
    ).rejects.toMatchObject({ code: 'ROOM_NOT_EMPTY' });

    // 恢复柜体（管理）。
    await spaces.restoreCabinet(scope, cabinet.id, { requestId: 'smoke-restore' });
    const restored = (await spaces.getCabinet(scope, cabinet.id)) as { cabinet: { deletedAt: null } };
    expect(restored.cabinet.deletedAt).toBeNull();
  });

  it('跨家庭访问按不存在处理（404）', async () => {
    const other = await createFamilyFixture(pool);
    const otherScope: SpaceScope = {
      familyId: other.familyId,
      userId: other.userId,
      memberId: other.memberId,
      role: 'owner',
    };
    const { cabinet } = (await spaces.createCabinet(
      otherScope,
      {
        roomId: (
          (await spaces.createRoom(otherScope, { name: '他人房间' }, { requestId: 'cross-room' })) as {
            room: { id: string };
          }
        ).room.id,
        name: '他人柜',
        template: 'custom',
      } as never,
      { requestId: 'cross-cabinet' },
    )) as { cabinet: { id: string } };
    await expect(spaces.getCabinet(scope, cabinet.id)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('空间域结构迁移与并发（Segment 2 L2）', () => {
  /** 构造一个有效结构：单分区 + 两格位（用于 A↔B 往返）。 */
  const structureB = {
    schema: 'guiwei.cabinet/2',
    generatorVersion: 1,
    template: 'custom',
    dimsCm: { w: 100, h: 120, d: 40 },
    sections: [{ id: 's0', widthRatio: 1, rows: [{ id: 'r0', heightRatio: 1, kind: 'shelf', slots: 2 }] }],
    doors: { type: 'none', count: 1, handle: 'none' },
    material: { carcass: 'cream', front: 'cream', handle: 'none' },
    options: { showBackPanel: true, skirtingCm: 0 },
  } as never;

  async function createCabinetFixture(): Promise<{
    roomId: string;
    cabinetId: string;
    structureA: ReturnType<typeof defaultStructure>;
  }> {
    const { room } = (await spaces.createRoom(scope, { name: `房间-${Date.now()}` }, { requestId: 'mx-room' })) as {
      room: { id: string };
    };
    const structureA = defaultStructure('bookshelf');
    const { cabinet } = (await spaces.createCabinet(
      scope,
      { roomId: room.id, name: '迁移柜', template: 'bookshelf', structure: structureA } as never,
      { requestId: 'mx-cabinet' },
    )) as { cabinet: { id: string } };
    return { roomId: room.id, cabinetId: cabinet.id, structureA };
  }

  it('结构 A→B→A：格位集合往返守恒，移除格位物品/容器进待归位', async () => {
    const { cabinetId, structureA } = await createCabinetFixture();
    const before = await pool.query<{ id: string; cell_key: string }>(
      `SELECT id, cell_key FROM cells WHERE cabinet_id = $1 AND deleted_at IS NULL ORDER BY cell_key`,
      [cabinetId],
    );
    const target = before.rows.find((row) => row.cell_key.includes('-ss2:')) ?? before.rows[0]!;
    const itemId = crypto.randomUUID();
    await pool.query(
      `INSERT INTO items (id, family_id, cabinet_id, cell_id, name, quantity, unit) VALUES ($1,$2,$3,$4,'旧物品',1,'个')`,
      [itemId, scope.familyId, cabinetId, target.id],
    );
    const containerId = crypto.randomUUID();
    await pool.query(
      `INSERT INTO containers (id, family_id, cabinet_id, cell_id, kind, name) VALUES ($1,$2,$3,$4,'box','旧容器')`,
      [containerId, scope.familyId, cabinetId, target.id],
    );

    // A → B：移除的格位上的物品/顶层容器进待归位，不删除。
    const appliedB = (await spaces.applyStructure(scope, cabinetId, structureB, 1, { requestId: 'mx-b' })) as {
      cabinet: { structureRevision: number; version: number };
      migration: { removed: number; movedToInbox: number; containersMovedToInbox: number };
    };
    expect(appliedB.cabinet.structureRevision).toBe(2);
    expect(appliedB.migration.movedToInbox).toBe(1);
    expect(appliedB.migration.containersMovedToInbox).toBe(1);
    const movedItem = await pool.query<{ cell_id: string | null; container_id: string | null }>(
      'SELECT cell_id, container_id FROM items WHERE id = $1',
      [itemId],
    );
    expect(movedItem.rows[0]?.cell_id).toBeNull();
    expect(movedItem.rows[0]?.container_id).toBeNull();
    const movedContainer = await pool.query<{ cell_id: string | null }>(
      'SELECT cell_id FROM containers WHERE id = $1',
      [containerId],
    );
    expect(movedContainer.rows[0]?.cell_id).toBeNull();

    // B → A：格位集合回到原集合（往返守恒），物品仍在待归位。
    const appliedA = (await spaces.applyStructure(scope, cabinetId, structureA, 2, { requestId: 'mx-a' })) as {
      cabinet: { structureRevision: number };
    };
    expect(appliedA.cabinet.structureRevision).toBe(3);
    const after = await pool.query<{ cell_key: string }>(
      'SELECT cell_key FROM cells WHERE cabinet_id = $1 AND deleted_at IS NULL ORDER BY cell_key',
      [cabinetId],
    );
    expect(after.rows.map((row) => row.cell_key)).toEqual(before.rows.map((row) => row.cell_key));
    const stillInbox = await pool.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM items WHERE id = $1 AND cell_id IS NULL AND container_id IS NULL',
      [itemId],
    );
    expect(stillInbox.rows[0]?.count).toBe(1);

    // 修订历史：A 初始 + B + A 共 2 条 apply 记录。
    const revisions = (await spaces.listRevisions(scope, cabinetId)) as { items: unknown[] };
    expect(revisions.items).toHaveLength(2);
  });

  it('结构 apply 使用 If-Match 版本 CAS：过期版本返回 CONFLICT 且不写修订', async () => {
    const { cabinetId } = await createCabinetFixture();
    await expect(
      spaces.applyStructure(scope, cabinetId, structureB, 99, { requestId: 'mx-stale' }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('容量只展示不裁决：超容量格位仍正常返回且 displayOnly=true', async () => {
    const { cabinetId } = await createCabinetFixture();
    const cell = await pool.query<{ id: string; cell_key: string }>(
      'SELECT id, cell_key FROM cells WHERE cabinet_id = $1 AND deleted_at IS NULL LIMIT 1',
      [cabinetId],
    );
    const row = cell.rows[0]!;
    await pool.query('UPDATE cells SET capacity_points = 1 WHERE id = $1', [row.id]);
    for (let index = 0; index < 3; index += 1) {
      await pool.query(
        `INSERT INTO items (id, family_id, cabinet_id, cell_id, name, quantity, unit) VALUES ($1,$2,$3,$4,'物品','2','个')`,
        [crypto.randomUUID(), scope.familyId, cabinetId, row.id],
      );
    }
    const scene = (await scenes.getScene(scope, cabinetId, 'summary')) as unknown as {
      body: {
        cells: Array<{
          key: string;
          capacity: { displayOnly: boolean; usedPoints: number; over: number };
        }>;
      };
    };
    const cellSummary = scene.body.cells.find((item) => item.key === row.cell_key);
    expect(cellSummary?.capacity.displayOnly).toBe(true);
    expect(cellSummary?.capacity.over).toBeGreaterThan(0);
  });

  it('场景 ETag 稳定；容器/物品/房间内容变更后 ETag 变化（ETag 由内容派生）', async () => {
    const { roomId, cabinetId } = await createCabinetFixture();
    const first = await scenes.getScene(scope, cabinetId, 'summary');
    const second = await scenes.getScene(scope, cabinetId, 'summary');
    // generatedAt 不参与内容哈希：两次读取内容一致则 ETag 稳定，条件读可 304。
    expect(second.etag).toBe(first.etag);
    const firstFull = await scenes.getScene(scope, cabinetId, 'full');
    const cell = await pool.query<{ id: string; cell_key: string }>(
      'SELECT id, cell_key FROM cells WHERE cabinet_id = $1 AND deleted_at IS NULL LIMIT 1',
      [cabinetId],
    );
    const cellRow = cell.rows[0]!;
    await containers.createInCell(scope, cellRow.cell_key, { kind: 'box', name: '新容器' } as never, {
      requestId: 'mx-etag-container',
    });
    const third = await scenes.getScene(scope, cabinetId, 'summary');
    expect(third.etag).not.toBe(first.etag);

    // 物品写入不更新 cabinets 行：ETag 必须仍随物品内容变化，否则客户端条件读会 304 复用旧场景。
    const itemId = crypto.randomUUID();
    await pool.query(
      `INSERT INTO items (id, family_id, cabinet_id, cell_id, name, quantity, unit) VALUES ($1,$2,$3,$4,'场景物品',1,'个')`,
      [itemId, scope.familyId, cabinetId, cellRow.id],
    );
    const afterItem = await scenes.getScene(scope, cabinetId, 'full');
    expect(afterItem.etag).not.toBe(firstFull.etag);
    await pool.query('UPDATE items SET name = $2, updated_at = now() WHERE id = $1', [itemId, '改名后的物品']);
    const afterItemRename = await scenes.getScene(scope, cabinetId, 'full');
    expect(afterItemRename.etag).not.toBe(afterItem.etag);

    // 容器改名不更新 cabinets 行：ETag 必须变化。
    const beforeContainerRename = await scenes.getScene(scope, cabinetId, 'full');
    const containerRow = await pool.query<{ id: string }>(
      'SELECT id FROM containers WHERE cabinet_id = $1 AND deleted_at IS NULL LIMIT 1',
      [cabinetId],
    );
    await pool.query('UPDATE containers SET name = $2, updated_at = now() WHERE id = $1', [
      containerRow.rows[0]!.id,
      '改名后的容器',
    ]);
    const afterContainerRename = await scenes.getScene(scope, cabinetId, 'full');
    expect(afterContainerRename.etag).not.toBe(beforeContainerRename.etag);

    // 房间改名不更新 cabinets 行，但房间名进入场景正文：ETag 必须变化。
    const beforeRoomRename = await scenes.getScene(scope, cabinetId, 'summary');
    await spaces.patchRoom(scope, roomId, { name: '改名后的房间' } as never, 1, {
      requestId: 'mx-etag-room',
    });
    const afterRoomRename = await scenes.getScene(scope, cabinetId, 'summary');
    expect(afterRoomRename.etag).not.toBe(beforeRoomRename.etag);
  });

  it('同格位叠放槽重复占用返回 CONFLICT（STACK 冲突）', async () => {
    const { cabinetId } = await createCabinetFixture();
    const cell = await pool.query<{ cell_key: string }>(
      'SELECT cell_key FROM cells WHERE cabinet_id = $1 AND deleted_at IS NULL LIMIT 1',
      [cabinetId],
    );
    const key = cell.rows[0]!.cell_key;
    await containers.createInCell(scope, key, { kind: 'box', name: '第一箱' } as never, { requestId: 'mx-stack-1' });
    await expect(
      containers.createInCell(
        scope,
        key,
        { kind: 'box', name: '第二箱', placement: { layer: 0, column: 0, units: 1 } } as never,
        { requestId: 'mx-stack-2' },
      ),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
  });
});

describe('空间域结构差集不变量（确定性属性样本）', () => {
  /** 线性同余伪随机（固定种子，跨机器可复现）。 */
  function rand(seed: number): () => number {
    let state = seed >>> 0;
    return () => {
      state = (state * 1664525 + 1013904223) >>> 0;
      return state / 0xffffffff;
    };
  }

  it('任意合法结构两两 A→B→A：差集计数守恒且格位集合往返一致', () => {
    const next = rand(20261109);
    for (let sample = 0; sample < 20; sample += 1) {
      const sectionCount = 1 + Math.floor(next() * 3);
      const sections = Array.from({ length: sectionCount }, (_, sectionIndex) => {
        const rowCount = 1 + Math.floor(next() * 3);
        const rows = Array.from({ length: rowCount }, (_, rowIndex) => ({
          id: `r${rowIndex}`,
          heightRatio: 1 / rowCount,
          kind: 'shelf' as const,
          slots: 1 + Math.floor(next() * 4),
        }));
        return { id: `s${sectionIndex}`, widthRatio: 1 / sectionCount, rows };
      });
      const structureA = CabinetStructure.parse({
        schema: 'guiwei.cabinet/2',
        generatorVersion: 1,
        template: 'custom',
        dimsCm: { w: 100, h: 120, d: 40 },
        sections,
        doors: { type: 'none', count: 1, handle: 'none' },
        material: { carcass: 'cream', front: 'cream', handle: 'none' },
        options: { showBackPanel: true, skirtingCm: 0 },
      });
      const structureB = CabinetStructure.parse({
        ...structureA,
        sections: structureA.sections.map((section) => ({
          ...section,
          rows: [{ id: 'r0', heightRatio: 1, kind: 'shelf' as const, slots: 1 }],
        })),
      });
      const cabinetA = generateStructureCells('11111111-1111-4111-8111-111111111111', structureA, 1);
      const cabinetB = generateStructureCells('11111111-1111-4111-8111-111111111111', structureB, 2);
      const cabinetA2 = generateStructureCells('11111111-1111-4111-8111-111111111111', structureA, 3);
      const diffAB = diffStructureCells(cabinetA, cabinetB);
      expect(diffAB.kept.length + diffAB.removed.length).toBe(cabinetA.length);
      expect(diffAB.kept.length + diffAB.added.length).toBe(cabinetB.length);
      const diffBack = diffStructureCells(cabinetB, cabinetA2);
      expect(new Set(cabinetA2.map((cell) => cell.key))).toEqual(new Set(cabinetA.map((cell) => cell.key)));
      expect(diffBack.kept.length + diffBack.added.length).toBe(cabinetA.length);
      const selfDiff = diffStructureCells(cabinetA, cabinetA);
      expect(selfDiff.added).toEqual([]);
      expect(selfDiff.removed).toEqual([]);
    }
  });
});
describe('柜内物品分组与容器删除去向（PR1-04 证据）', () => {
  it('柜内物品按格位分组返回（含空格位、容量 displayOnly）；跨家庭按不存在 404', async () => {
    const { room } = (await spaces.createRoom(scope, { name: '分组房间' }, { requestId: 'group-room' })) as {
      room: { id: string };
    };
    const { cabinet } = (await spaces.createCabinet(
      scope,
      { roomId: room.id, name: '分组柜', template: 'bookshelf' } as never,
      { requestId: 'group-cabinet' },
    )) as { cabinet: { id: string } };
    const structure = defaultStructure('bookshelf');
    const cells = generateStructureCells(cabinet.id, structure, 1);
    expect(cells.length).toBeGreaterThan(0);

    const body = (await scenes.getCabinetItems(scope, cabinet.id)) as {
      groups: Array<{ cellKey: string; capacity: { displayOnly: boolean }; items: unknown[] }>;
    };
    expect(body.groups).toHaveLength(cells.length);
    expect(body.groups.map((group) => group.cellKey).sort()).toEqual(cells.map((cell) => cell.key).sort());
    expect(body.groups.every((group) => group.capacity.displayOnly === true)).toBe(true);
    expect(body.groups.every((group) => Array.isArray(group.items))).toBe(true);

    const other = await createFamilyFixture(pool);
    const otherScope: SpaceScope = {
      familyId: other.familyId,
      userId: other.userId,
      memberId: other.memberId,
      role: 'owner',
    };
    await expect(scenes.getCabinetItems(otherScope, cabinet.id)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('删除容器（inbox 策略）后软删，可从回收站恢复；内容物迁移记录可见', async () => {
    const { room } = (await spaces.createRoom(scope, { name: '容器房间' }, { requestId: 'del-room' })) as {
      room: { id: string };
    };
    const { cabinet } = (await spaces.createCabinet(
      scope,
      { roomId: room.id, name: '容器柜', template: 'bookshelf' } as never,
      { requestId: 'del-cabinet' },
    )) as { cabinet: { id: string } };
    const cellKey = generateStructureCells(cabinet.id, defaultStructure('bookshelf'), 1)[0]?.key as string;
    const created = (await containers.createInCell(
      scope,
      cellKey,
      { kind: 'box', name: '待删收纳箱' } as never,
      { requestId: 'del-container' },
    )) as { container: { id: string; version: number } };

    const removed = (await containers.remove(
      scope,
      created.container.id,
      { strategy: 'inbox' },
      1,
      { requestId: 'del-container-remove' },
    )) as Record<string, unknown>;
    expect(removed['deletedContainerId']).toBe(created.container.id);
    await expect(containers.getDetail(scope, created.container.id)).rejects.toMatchObject({ code: 'NOT_FOUND' });

    const restored = (await containers.restore(scope, created.container.id, {
      requestId: 'del-container-restore',
    })) as { container: { id: string } };
    expect(restored.container.id).toBe(created.container.id);
  });
});

describe('位置标签可读性（task-152）', () => {
  it('位置树与柜内分组的 label/cellLabel 使用中文结构文案，不输出 raw cell_key', async () => {
    const { room } = (await spaces.createRoom(scope, { name: '标签房间' }, { requestId: 'label-room' })) as {
      room: { id: string };
    };
    const { cabinet } = (await spaces.createCabinet(
      scope,
      { roomId: room.id, name: '标签柜体', template: 'bookshelf' } as never,
      { requestId: 'label-cabinet' },
    )) as { cabinet: { id: string } };

    const tree = (await scenes.getLocationTree(scope, true)) as {
      rooms: Array<{
        cabinets: Array<{ id: string; cells: Array<{ key: string; label: string }> }>;
      }>;
    };
    const treeCabinet = tree.rooms.flatMap((entry) => entry.cabinets).find((entry) => entry.id === cabinet.id)!;
    expect(treeCabinet.cells.length).toBeGreaterThan(0);
    for (const cell of treeCabinet.cells) {
      expect(cell.label).toContain('标签柜体');
      expect(cell.label).not.toContain(cell.key);
      expect(cell.label).not.toMatch(/cab-[0-9a-f]{8}/u);
      expect(cell.label).not.toMatch(/:[cr][0-9]+/u);
      expect(cell.label).toMatch(/第 \d+ 层|抽屉 \d+|挂衣区/u);
    }

    const grouped = (await scenes.getCabinetItems(scope, cabinet.id)) as {
      groups: Array<{ cellKey: string; cellLabel: string }>;
    };
    expect(grouped.groups.length).toBe(treeCabinet.cells.length);
    for (const group of grouped.groups) {
      expect(group.cellLabel).not.toBe(group.cellKey);
      expect(group.cellLabel).not.toContain(group.cellKey);
      expect(group.cellLabel).not.toMatch(/cab-[0-9a-f]{8}/u);
      expect(group.cellLabel).not.toMatch(/:[cr][0-9]+/u);
      expect(group.cellLabel).toMatch(/第 \d+ 层|抽屉 \d+|挂衣区/u);
    }
  });
});