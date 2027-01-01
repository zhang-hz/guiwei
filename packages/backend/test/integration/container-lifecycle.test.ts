import { randomUUID } from 'node:crypto';

import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  ContainerDeleteResponse,
  ContainerDetailResponse,
  ContainerListResponse,
  ContainerMoveResponse,
  ContainerResponse,
  CreateContainerResponse,
  LocationTreeResponse,
} from '@guiwei/shared';

import { createUnitOfWork } from '../../src/db/uow.js';
import { ItemService } from '../../src/modules/items/service.js';
import { ContainerService } from '../../src/modules/spaces/container-service.js';
import { SceneService } from '../../src/modules/spaces/scene-service.js';
import { SpaceService, type SpaceScope } from '../../src/modules/spaces/space-service.js';
import {
  closeTestPool,
  createFamilyFixture,
  prepareMigratedDatabase,
} from '../support/database-fixture.js';

/**
 * 容器生命周期集成测试（真实数据库）。
 *
 * 覆盖：位置树子盒摘要（顶层容器集合语义不变）、容器整体移动时子盒与内部物品的位置同步、
 * 移动到待归位、删除顶层盒/子盒的 `move_to_parent` 与 `inbox` 策略、提升子盒的叠放槽位分配。
 *
 * 只验证空间域/物品位置列与位置树；不验证标签、码与 UI 渲染。
 */

let pool: Pool;
let spaces: SpaceService;
let containers: ContainerService;
let scenes: SceneService;
let items: ItemService;
let scope: SpaceScope;

beforeAll(async () => {
  pool = await prepareMigratedDatabase();
  const uow = createUnitOfWork({ pool });
  spaces = new SpaceService({ uow });
  containers = new ContainerService({ uow });
  scenes = new SceneService({ uow, spaces });
  items = new ItemService({
    uow,
    placement: { resolve: (familyId, target) => containers.resolveItemPlacement({ familyId }, target) },
  });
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

/** 请求元信息。 */
function meta(): { requestId: string } {
  return { requestId: randomUUID() };
}

/** 柜体格位夹具。 */
interface CabinetCells {
  readonly cabinetId: string;
  readonly cellIds: readonly string[];
  readonly cellKeys: readonly string[];
}

/**
 * 创建房间、柜体并读取全部活动格位。
 *
 * @param name 柜体名称前缀。
 * @returns 柜体 id 与按 cell_key 排序的格位 id/key。
 */
async function createCabinetCells(name: string): Promise<CabinetCells> {
  const { room } = (await spaces.createRoom(
    scope,
    { name: `${name}-${randomUUID().slice(0, 8)}` },
    meta(),
  )) as { room: { id: string } };
  const { cabinet } = (await spaces.createCabinet(
    scope,
    { roomId: room.id, name: `${name}-${randomUUID().slice(0, 8)}`, template: 'bookshelf' } as never,
    meta(),
  )) as { cabinet: { id: string } };
  const cells = await pool.query<{ id: string; cell_key: string }>(
    `SELECT id, cell_key FROM cells
      WHERE cabinet_id = $1 AND deleted_at IS NULL
      ORDER BY cell_key`,
    [cabinet.id],
  );
  return {
    cabinetId: cabinet.id,
    cellIds: cells.rows.map((row) => row.id),
    cellKeys: cells.rows.map((row) => row.cell_key),
  };
}

/** 创建容器（顶层盒或指定父盒的子盒）。 */
async function createContainer(
  cellKey: string,
  name: string,
  parentContainerId?: string,
): Promise<CreateContainerResponse['container']> {
  const response = CreateContainerResponse.parse(
    await containers.createInCell(
      scope,
      cellKey,
      {
        kind: parentContainerId === undefined ? 'box' : 'divider',
        name,
        ...(parentContainerId === undefined ? {} : { parentContainerId }),
      } as never,
      meta(),
    ),
  );
  return response.container;
}

/** 在指定容器内创建一件物品。 */
async function createItemIn(containerId: string, name: string): Promise<string> {
  const response = (await items.create(
    scope,
    { name, quantity: 1, placement: { containerId } } as never,
    meta(),
  )) as { item: { id: string } };
  return response.item.id;
}

/** 容器行位置字段。 */
interface ContainerRowFixture {
  readonly cabinet_id: string;
  readonly cell_id: string | null;
  readonly parent_container_id: string | null;
  readonly depth: number;
  readonly placement_layer: number;
  readonly placement_column: number;
  readonly version: number;
  readonly deleted_at: Date | null;
}

/** 读取容器行（含软删）。 */
async function containerRow(containerId: string): Promise<ContainerRowFixture> {
  const result = await pool.query<ContainerRowFixture>(
    `SELECT cabinet_id, cell_id, parent_container_id, depth,
            placement_layer, placement_column, version, deleted_at
       FROM containers WHERE id = $1`,
    [containerId],
  );
  const row = result.rows[0];
  if (row === undefined) throw new Error(`容器不存在：${containerId}`);
  return row;
}

/** 物品行位置字段。 */
interface ItemRowFixture {
  readonly cabinet_id: string | null;
  readonly cell_id: string | null;
  readonly container_id: string | null;
  readonly version: number;
  readonly deleted_at: Date | null;
}

/** 读取物品行（含软删）。 */
async function itemRow(itemId: string): Promise<ItemRowFixture> {
  const result = await pool.query<ItemRowFixture>(
    `SELECT cabinet_id, cell_id, container_id, version, deleted_at
       FROM items WHERE id = $1`,
    [itemId],
  );
  const row = result.rows[0];
  if (row === undefined) throw new Error(`物品不存在：${itemId}`);
  return row;
}

/** 位置树中的格位 DTO。 */
type TreeCell = LocationTreeResponse['rooms'][number]['cabinets'][number]['cells'][number];

/** 按格位 key 从位置树中读取格位；找不到时抛错。 */
async function treeCell(
  cellKey: string,
  withContainers = true,
): Promise<{ tree: LocationTreeResponse; cell: TreeCell }> {
  const tree = LocationTreeResponse.parse(await scenes.getLocationTree(scope, withContainers));
  for (const room of tree.rooms) {
    for (const cabinet of room.cabinets) {
      const cell = cabinet.cells.find((entry) => entry.key === cellKey);
      if (cell !== undefined) return { tree, cell };
    }
  }
  throw new Error(`位置树缺少格位：${cellKey}`);
}

describe('容器位置树', () => {
  it('格位 containers 只含顶层盒，子盒在顶层摘要的 children 中', async () => {
    const fixture = await createCabinetCells('位置树柜');
    const cellKey = fixture.cellKeys[0]!;
    const parent = await createContainer(cellKey, '位置树父盒');
    const child = await createContainer(cellKey, '位置树子盒', parent.id);
    await createItemIn(parent.id, '位置树父盒物品');
    await createItemIn(child.id, '位置树子盒物品');

    const { cell } = await treeCell(cellKey);
    expect(cell.containerCount).toBe(1);
    expect(cell.containers).toHaveLength(1);
    expect(cell.containers[0]).toMatchObject({
      id: parent.id,
      name: '位置树父盒',
      depth: 0,
      itemCount: 1,
    });
    expect(cell.containers[0]?.children).toEqual([
      { id: child.id, name: '位置树子盒', depth: 1, itemCount: 1 },
    ]);

    const withoutContainers = await treeCell(cellKey, false);
    expect(withoutContainers.cell.containers).toEqual([]);
  });
});

describe('容器整体移动', () => {
  it('移动顶层盒：子盒与两处内部物品同步到目标柜', async () => {
    const source = await createCabinetCells('移动源柜');
    const target = await createCabinetCells('移动目标柜');
    const cellKey = source.cellKeys[0]!;
    const parent = await createContainer(cellKey, '移动父盒');
    const child = await createContainer(cellKey, '移动子盒', parent.id);
    const parentItem = await createItemIn(parent.id, '父盒物品');
    const childItem = await createItemIn(child.id, '子盒物品');

    const moved = ContainerMoveResponse.parse(
      await containers.move(
        scope,
        parent.id,
        { to: { cellKey: target.cellKeys[0]! } } as never,
        parent.version,
        meta(),
      ),
    );
    expect(moved.movedItems).toBe(2);
    expect(moved.movedContainers).toBe(1);
    expect(moved.cell?.key).toBe(target.cellKeys[0]);
    expect(moved.container).toMatchObject({
      id: parent.id,
      cabinetId: target.cabinetId,
      cellKey: target.cellKeys[0],
      parentContainerId: null,
      depth: 0,
    });
    expect(await containerRow(parent.id)).toMatchObject({
      cabinet_id: target.cabinetId,
      cell_id: target.cellIds[0],
      parent_container_id: null,
      depth: 0,
    });
    expect(await containerRow(child.id)).toMatchObject({
      cabinet_id: target.cabinetId,
      cell_id: null,
      parent_container_id: parent.id,
      depth: 1,
    });
    expect(await itemRow(parentItem)).toMatchObject({
      cabinet_id: target.cabinetId,
      cell_id: null,
      container_id: parent.id,
    });
    expect(await itemRow(childItem)).toMatchObject({
      cabinet_id: target.cabinetId,
      cell_id: null,
      container_id: child.id,
    });

    const targetCell = (await treeCell(target.cellKeys[0]!)).cell;
    expect(targetCell.containers.map((entry) => entry.id)).toEqual([parent.id]);
    expect(targetCell.containers[0]?.children.map((entry) => entry.id)).toEqual([child.id]);
  });

  it('移动子盒到格位：脱离父盒并同步内部物品到目标柜', async () => {
    const source = await createCabinetCells('子盒移动源柜');
    const target = await createCabinetCells('子盒移动目标柜');
    const cellKey = source.cellKeys[0]!;
    const parent = await createContainer(cellKey, '子盒移动父盒');
    const child = await createContainer(cellKey, '待移动子盒', parent.id);
    const childItem = await createItemIn(child.id, '子盒移动物品');

    const moved = ContainerMoveResponse.parse(
      await containers.move(
        scope,
        child.id,
        { to: { cellKey: target.cellKeys[0]! } } as never,
        child.version,
        meta(),
      ),
    );
    expect(moved.movedItems).toBe(1);
    expect(moved.movedContainers).toBe(0);
    expect(moved.container).toMatchObject({
      id: child.id,
      cabinetId: target.cabinetId,
      cellKey: target.cellKeys[0],
      parentContainerId: null,
      depth: 0,
    });
    expect(await containerRow(child.id)).toMatchObject({
      cabinet_id: target.cabinetId,
      cell_id: target.cellIds[0],
      parent_container_id: null,
      depth: 0,
    });
    expect(await itemRow(childItem)).toMatchObject({
      cabinet_id: target.cabinetId,
      cell_id: null,
      container_id: child.id,
    });

    const sourceCell = (await treeCell(cellKey)).cell;
    expect(sourceCell.containers.map((entry) => entry.id)).toEqual([parent.id]);
    expect(sourceCell.containers[0]?.children).toEqual([]);
    const targetCell = (await treeCell(target.cellKeys[0]!)).cell;
    expect(targetCell.containers.map((entry) => entry.id)).toEqual([child.id]);
  });

  it('移动到待归位：整盒保留子盒与物品嵌套并清空格位引用', async () => {
    const source = await createCabinetCells('待归位源柜');
    const cellKey = source.cellKeys[0]!;
    const parent = await createContainer(cellKey, '待归位父盒');
    const child = await createContainer(cellKey, '待归位子盒', parent.id);
    const parentItem = await createItemIn(parent.id, '待归位父盒物品');
    const childItem = await createItemIn(child.id, '待归位子盒物品');

    const moved = ContainerMoveResponse.parse(
      await containers.move(scope, parent.id, { to: { inbox: true } } as never, parent.version, meta()),
    );
    expect(moved.movedItems).toBe(2);
    expect(moved.movedContainers).toBe(1);
    expect(moved.cell).toBeNull();
    expect(moved.container).toMatchObject({
      id: parent.id,
      cabinetId: source.cabinetId,
      cellKey: null,
      parentContainerId: null,
      depth: 0,
    });
    expect(await containerRow(parent.id)).toMatchObject({
      cabinet_id: source.cabinetId,
      cell_id: null,
      parent_container_id: null,
      depth: 0,
    });
    expect(await containerRow(child.id)).toMatchObject({
      cabinet_id: source.cabinetId,
      cell_id: null,
      parent_container_id: parent.id,
      depth: 1,
    });
    expect(await itemRow(parentItem)).toMatchObject({
      cabinet_id: source.cabinetId,
      cell_id: null,
      container_id: parent.id,
    });
    expect(await itemRow(childItem)).toMatchObject({
      cabinet_id: source.cabinetId,
      cell_id: null,
      container_id: child.id,
    });
    const inbox = ContainerListResponse.parse(await containers.list(scope, { inbox: true }));
    expect(inbox.items.map((entry) => entry.id)).toContain(parent.id);
    expect(inbox.items.map((entry) => entry.id)).not.toContain(child.id);
    const cell = (await treeCell(cellKey)).cell;
    expect(cell.containers.map((entry) => entry.id)).not.toContain(parent.id);
  });

  it('移动子盒到待归位：子盒脱离父盒并保留内部物品', async () => {
    const source = await createCabinetCells('子盒待归位源柜');
    const cellKey = source.cellKeys[0]!;
    const parent = await createContainer(cellKey, '子盒待归位父盒');
    const child = await createContainer(cellKey, '子盒待归位子盒', parent.id);
    const childItem = await createItemIn(child.id, '子盒待归位物品');

    const moved = ContainerMoveResponse.parse(
      await containers.move(scope, child.id, { to: { inbox: true } } as never, child.version, meta()),
    );
    expect(moved.movedItems).toBe(1);
    expect(moved.movedContainers).toBe(0);
    expect(moved.cell).toBeNull();
    expect(await containerRow(child.id)).toMatchObject({
      cabinet_id: source.cabinetId,
      cell_id: null,
      parent_container_id: null,
      depth: 0,
    });
    expect(await itemRow(childItem)).toMatchObject({
      cabinet_id: source.cabinetId,
      cell_id: null,
      container_id: child.id,
    });
    const sourceCell = (await treeCell(cellKey)).cell;
    expect(sourceCell.containers.map((entry) => entry.id)).toEqual([parent.id]);
    expect(sourceCell.containers[0]?.children).toEqual([]);
  });
});

describe('容器删除策略', () => {
  it('删除顶层盒（上移）：物品回当前格位，子盒提升且槽位不与其它顶层盒冲突', async () => {
    const fixture = await createCabinetCells('删除提升柜');
    const cellKey = fixture.cellKeys[0]!;
    const other = await createContainer(cellKey, '保留顶层盒');
    const parent = await createContainer(cellKey, '待删父盒');
    const childA = await createContainer(cellKey, '待提升子盒甲', parent.id);
    const childB = await createContainer(cellKey, '待提升子盒乙', parent.id);
    const directItem = await createItemIn(parent.id, '待删盒直达物品');
    await createItemIn(childA.id, '子盒甲物品');

    const removed = ContainerDeleteResponse.parse(
      await containers.remove(scope, parent.id, { strategy: 'move_to_parent' }, parent.version, meta()),
    );
    expect(removed).toEqual({
      deletedContainerId: parent.id,
      movedItems: 1,
      movedContainers: 2,
    });
    expect((await containerRow(parent.id)).deleted_at).not.toBeNull();
    expect(await itemRow(directItem)).toMatchObject({
      container_id: null,
      cell_id: fixture.cellIds[0],
      cabinet_id: fixture.cabinetId,
    });
    expect(await containerRow(childA.id)).toMatchObject({
      parent_container_id: null,
      depth: 0,
      cell_id: fixture.cellIds[0],
      cabinet_id: fixture.cabinetId,
      placement_layer: 0,
      // other 占第 1 列；被删父盒原槽位（第 2 列）保留给回收站恢复。
      placement_column: 2,
    });
    expect(await containerRow(childB.id)).toMatchObject({
      parent_container_id: null,
      depth: 0,
      cell_id: fixture.cellIds[0],
      cabinet_id: fixture.cabinetId,
      placement_layer: 0,
      placement_column: 3,
    });
    expect(await containerRow(other.id)).toMatchObject({
      parent_container_id: null,
      cell_id: fixture.cellIds[0],
      placement_layer: 0,
      placement_column: 0,
    });
    const cell = (await treeCell(cellKey)).cell;
    expect(cell.containerCount).toBe(3);
    expect(cell.containers.map((entry) => entry.id).sort()).toEqual(
      [other.id, childA.id, childB.id].sort(),
    );

    // 被删盒原槽位为恢复保留：从回收站恢复时仍可回到原格位而不与提升后的子盒冲突。
    const restored = ContainerResponse.parse(await containers.restore(scope, parent.id, meta()));
    expect(restored.container.id).toBe(parent.id);
    expect(await containerRow(parent.id)).toMatchObject({
      deleted_at: null,
      parent_container_id: null,
      cell_id: fixture.cellIds[0],
      placement_layer: 0,
      placement_column: 1,
    });
  });

  it('删除顶层盒（待归位）：物品与子盒进入待归位，子盒内物品随子盒保留', async () => {
    const fixture = await createCabinetCells('删除待归位柜');
    const cellKey = fixture.cellKeys[0]!;
    const parent = await createContainer(cellKey, '待删待归位父盒');
    const child = await createContainer(cellKey, '待删待归位子盒', parent.id);
    const directItem = await createItemIn(parent.id, '待归位直达物品');
    const childItem = await createItemIn(child.id, '待归位子盒物品');

    const removed = ContainerDeleteResponse.parse(
      await containers.remove(scope, parent.id, { strategy: 'inbox' }, parent.version, meta()),
    );
    expect(removed).toEqual({
      deletedContainerId: parent.id,
      movedItems: 1,
      movedContainers: 1,
    });
    expect((await containerRow(parent.id)).deleted_at).not.toBeNull();
    expect(await itemRow(directItem)).toMatchObject({
      container_id: null,
      cell_id: null,
      cabinet_id: null,
    });
    expect(await containerRow(child.id)).toMatchObject({
      parent_container_id: null,
      depth: 0,
      cell_id: null,
      cabinet_id: fixture.cabinetId,
    });
    expect(await itemRow(childItem)).toMatchObject({
      container_id: child.id,
      cell_id: null,
      cabinet_id: fixture.cabinetId,
    });
    const inbox = ContainerListResponse.parse(await containers.list(scope, { inbox: true }));
    expect(inbox.items.map((entry) => entry.id)).toContain(child.id);
  });

  it('删除子盒（上移）：物品回到父盒且子盒无更深嵌套', async () => {
    const fixture = await createCabinetCells('删除子盒上移柜');
    const cellKey = fixture.cellKeys[0]!;
    const parent = await createContainer(cellKey, '删除子盒父盒');
    const child = await createContainer(cellKey, '删除子盒子盒', parent.id);
    const childItem = await createItemIn(child.id, '删除子盒物品');

    const removed = ContainerDeleteResponse.parse(
      await containers.remove(scope, child.id, { strategy: 'move_to_parent' }, child.version, meta()),
    );
    expect(removed).toEqual({
      deletedContainerId: child.id,
      movedItems: 1,
      movedContainers: 0,
    });
    expect((await containerRow(child.id)).deleted_at).not.toBeNull();
    expect(await itemRow(childItem)).toMatchObject({
      container_id: parent.id,
      cell_id: null,
      cabinet_id: fixture.cabinetId,
    });
    const parentDetail = ContainerDetailResponse.parse(await containers.getDetail(scope, parent.id));
    expect(parentDetail.children).toEqual([]);
  });

  it('删除子盒（待归位）：物品清空位置进入待归位', async () => {
    const fixture = await createCabinetCells('删除子盒待归位柜');
    const cellKey = fixture.cellKeys[0]!;
    const parent = await createContainer(cellKey, '删除子盒待归位父盒');
    const child = await createContainer(cellKey, '删除子盒待归位子盒', parent.id);
    const childItem = await createItemIn(child.id, '删除子盒待归位物品');

    const removed = ContainerDeleteResponse.parse(
      await containers.remove(scope, child.id, { strategy: 'inbox' }, child.version, meta()),
    );
    expect(removed).toEqual({
      deletedContainerId: child.id,
      movedItems: 1,
      movedContainers: 0,
    });
    expect((await containerRow(child.id)).deleted_at).not.toBeNull();
    expect(await itemRow(childItem)).toMatchObject({
      container_id: null,
      cell_id: null,
      cabinet_id: null,
    });
    const parentDetail = ContainerDetailResponse.parse(await containers.getDetail(scope, parent.id));
    expect(parentDetail.children).toEqual([]);
    expect(parentDetail.items.map((item) => item.id)).not.toContain(childItem);
  });
});
