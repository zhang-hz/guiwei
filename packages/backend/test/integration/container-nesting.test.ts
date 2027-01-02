import { randomUUID } from 'node:crypto';

import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  CellDetailResponse,
  ContainerDetailResponse,
  ContainerListResponse,
  ContainerResponse,
  CreateContainerResponse,
  SceneResponse,
} from '@guiwei/shared';

import { createItemLocationReader } from '../../src/modules/spaces/location-reader';
import { entityLocationText, resolveLabelLocationPrint } from '../../src/modules/labels/snapshot';
import { closeTestPool, prepareMigratedDatabase } from '../support/database-fixture';
import { createLabelTestContext, testMeta, type LabelTestContext } from '../support/label-fixtures';

/**
 * 容器一层嵌套创建（真实数据库）。
 *
 * 覆盖：顶层盒下创建子盒、子盒不写格位但通过父盒派生位置、容器详情/场景可见性、
 * 创建响应与格位计数的顶层口径、父盒边界（同一格位的顶层盒）以及标签与位置读取。
 *
 * 只验证空间域与标签只读投影；不覆盖 UI 交互，也不依赖构建产物。
 */

let pool: Pool;
let context: LabelTestContext;

beforeAll(async () => {
  pool = await prepareMigratedDatabase();
  context = await createLabelTestContext(pool);
});

afterAll(async () => {
  await closeTestPool(pool);
});

/** 生成唯一请求元信息。 */
function meta(): { requestId: string } {
  return testMeta(`container-nesting-${randomUUID()}`);
}

/** 测试格位夹具。 */
interface CellFixture {
  readonly cabinetId: string;
  readonly roomId: string;
  readonly cellId: string;
  readonly cellKey: string;
  readonly cellKeys: string[];
}

/**
 * 创建房间、柜体并读取第一个格位。
 *
 * @returns 柜体、格位 id/key 与全部格位 key。
 */
async function createCellFixture(): Promise<CellFixture> {
  const room = (await context.spaces.createRoom(
    context.scope,
    { name: `容器嵌套房间-${randomUUID()}` },
    meta(),
  )) as { room: { id: string } };
  const cabinet = (await context.spaces.createCabinet(
    context.scope,
    { roomId: room.room.id, name: '容器嵌套柜', template: 'bookshelf' } as never,
    meta(),
  )) as { cabinet: { id: string } };
  const scene = (await context.scenes.getScene(context.scope, cabinet.cabinet.id, 'full')) as unknown as {
    body: { cells: Array<{ key: string }> };
  };
  const cellKeys = scene.body.cells.map((cell) => cell.key);
  const cellKey = cellKeys[0]!;
  const cell = await pool.query<{ id: string }>(
    'SELECT id FROM cells WHERE family_id = $1 AND cell_key = $2',
    [context.family.familyId, cellKey],
  );
  return {
    cabinetId: cabinet.cabinet.id,
    roomId: room.room.id,
    cellId: cell.rows[0]!.id,
    cellKey,
    cellKeys,
  };
}

describe('容器一层嵌套', () => {
  it('顶层盒下创建子盒：子盒不写格位，DTO 按父盒派生位置且详情/场景可见', async () => {
    const fixture = await createCellFixture();

    const parent = CreateContainerResponse.parse(
      await context.containers.createInCell(
        context.scope,
        fixture.cellKey,
        { kind: 'box', name: '父盒' } as never,
        meta(),
      ),
    );
    expect(parent.container).toMatchObject({
      cabinetId: fixture.cabinetId,
      cellKey: fixture.cellKey,
      parentContainerId: null,
      depth: 0,
    });
    expect(parent.cell.containerCount).toBe(1);

    const parentRow = await pool.query<{
      cell_id: string | null;
      parent_container_id: string | null;
      depth: number;
    }>('SELECT cell_id, parent_container_id, depth FROM containers WHERE id = $1', [parent.container.id]);
    expect(parentRow.rows[0]).toEqual({
      cell_id: fixture.cellId,
      parent_container_id: null,
      depth: 0,
    });

    const child = CreateContainerResponse.parse(
      await context.containers.createInCell(
        context.scope,
        fixture.cellKey,
        { kind: 'divider', name: '子盒', parentContainerId: parent.container.id } as never,
        meta(),
      ),
    );
    expect(child.container).toMatchObject({
      cabinetId: fixture.cabinetId,
      cellKey: fixture.cellKey,
      parentContainerId: parent.container.id,
      depth: 1,
    });
    // 子盒创建不增加格位的顶层容器计数，格位仍指向父盒所在格位。
    expect(child.cell.key).toBe(fixture.cellKey);
    expect(child.cell.containerCount).toBe(1);

    const childRow = await pool.query<{
      cabinet_id: string;
      cell_id: string | null;
      parent_container_id: string | null;
      depth: number;
    }>('SELECT cabinet_id, cell_id, parent_container_id, depth FROM containers WHERE id = $1', [
      child.container.id,
    ]);
    expect(childRow.rows[0]).toEqual({
      cabinet_id: fixture.cabinetId,
      cell_id: null,
      parent_container_id: parent.container.id,
      depth: 1,
    });

    const parentDetail = ContainerDetailResponse.parse(
      await context.containers.getDetail(context.scope, parent.container.id),
    );
    expect(parentDetail.container.childCount).toBe(1);
    expect(parentDetail.children).toHaveLength(1);
    expect(parentDetail.children[0]).toMatchObject({
      id: child.container.id,
      cellKey: fixture.cellKey,
      parentContainerId: parent.container.id,
      depth: 1,
    });

    const childDetail = ContainerDetailResponse.parse(
      await context.containers.getDetail(context.scope, child.container.id),
    );
    expect(childDetail.container).toMatchObject({
      id: child.container.id,
      cellKey: fixture.cellKey,
      parentContainerId: parent.container.id,
      depth: 1,
    });

    // 按格位读取只返回顶层容器；格位详情与场景的格位计数同样只含顶层容器。
    const inCell = ContainerListResponse.parse(
      await context.containers.listInCell(context.scope, fixture.cellKey),
    );
    expect(inCell.items.map((item) => item.id)).toEqual([parent.container.id]);

    const cellDetail = CellDetailResponse.parse(
      await context.containers.cellDetail(context.scope, fixture.cellKey),
    );
    expect(cellDetail.cell.containerCount).toBe(1);
    expect(cellDetail.containers.map((item) => item.id)).toEqual([parent.container.id]);

    const scene = SceneResponse.parse(
      (await context.scenes.getScene(context.scope, fixture.cabinetId, 'full')).body,
    );
    const sceneChild = scene.containers.find((item) => item.id === child.container.id);
    expect(sceneChild).toMatchObject({
      cellKey: fixture.cellKey,
      parentContainerId: parent.container.id,
      depth: 1,
    });
    expect(scene.containers.map((item) => item.id).sort()).toEqual(
      [parent.container.id, child.container.id].sort(),
    );
    expect(scene.counts.containers).toBe(2);
    expect(scene.cells.find((cell) => cell.key === fixture.cellKey)?.containerCount).toBe(1);

    // 子盒不得落入待归位筛选。
    const inbox = ContainerListResponse.parse(await context.containers.list(context.scope, { inbox: true }));
    expect(inbox.items.some((item) => item.id === child.container.id)).toBe(false);
  });

  it('子盒创建同事务发码，标签与位置读取包含父盒/格位', async () => {
    const fixture = await createCellFixture();
    const parent = CreateContainerResponse.parse(
      await context.containers.createInCell(
        context.scope,
        fixture.cellKey,
        { kind: 'box', name: '标签父盒' } as never,
        meta(),
      ),
    );
    const child = CreateContainerResponse.parse(
      await context.containers.createInCell(
        context.scope,
        fixture.cellKey,
        { kind: 'divider', name: '标签子盒', parentContainerId: parent.container.id } as never,
        meta(),
      ),
    );

    const codePage = await context.codes.list(context.scope, {
      entityType: 'container',
      entityId: child.container.id,
      limit: 1,
    });
    const codeRow = codePage.items[0];
    expect(codeRow?.code?.code).toMatch(/^GW-\d{4}-2\d{6}-\d$/u);
    expect(codeRow?.locationShort).toContain('容器嵌套柜');
    expect(codeRow?.locationShort).not.toContain(fixture.cellKey);

    const labelEntity = await context.entities.get(
      context.family.familyId,
      'container',
      child.container.id,
    );
    expect(labelEntity?.cellKey).toBe(fixture.cellKey);
    expect(labelEntity?.cellLabel).not.toBeNull();

    const item = (await context.items.create(
      context.scope,
      { name: '子盒里的物品', quantity: 1, placement: { containerId: child.container.id } } as never,
      meta(),
    )) as { item: { id: string } };
    const itemRow = await pool.query<{ cell_id: string | null; container_id: string | null }>(
      'SELECT cell_id, container_id FROM items WHERE id = $1',
      [item.item.id],
    );
    expect(itemRow.rows[0]).toEqual({ cell_id: null, container_id: child.container.id });
    const location = await createItemLocationReader({ uow: context.uow }).describeLocation(
      context.family.familyId,
      {
        cabinetId: fixture.cabinetId,
        cellId: null,
        containerId: child.container.id,
      },
    );
    expect(location.cellKey).toBe(fixture.cellKey);
    expect(location.containerId).toBe(child.container.id);
    expect(location.pathText).toContain('标签父盒');
    expect(location.pathText).toContain('标签子盒');
    expect(location.pathText).toContain('容器嵌套柜');

    const itemCodePage = await context.codes.list(context.scope, {
      entityType: 'item',
      entityId: item.item.id,
      limit: 1,
    });
    expect(itemCodePage.items[0]?.locationShort).toContain('标签子盒');
  });

  it('物品创建并移动到子盒：只写 container_id、cell_id 为空，列表/位置/标签包含父盒与子盒', async () => {
    const fixture = await createCellFixture();
    const parent = CreateContainerResponse.parse(
      await context.containers.createInCell(
        context.scope,
        fixture.cellKey,
        { kind: 'box', name: '移动父盒' } as never,
        meta(),
      ),
    );
    const child = CreateContainerResponse.parse(
      await context.containers.createInCell(
        context.scope,
        fixture.cellKey,
        { kind: 'divider', name: '移动子盒', parentContainerId: parent.container.id } as never,
        meta(),
      ),
    );

    // 创建即落入子盒：格位由父盒派生，物品行不写 cell_id。
    const created = (await context.items.create(
      context.scope,
      { name: '子盒直达物品', quantity: 1, placement: { containerId: child.container.id } } as never,
      meta(),
    )) as { item: { id: string; version: number; cellKey: string | null; containerId: string | null } };
    expect(created.item.containerId).toBe(child.container.id);
    expect(created.item.cellKey).toBe(fixture.cellKey);

    // 从格位移动到子盒：同样只落容器引用，不写格位。
    const atCell = (await context.items.create(
      context.scope,
      { name: '待移入子盒物品', quantity: 1, placement: { cellKey: fixture.cellKey } } as never,
      meta(),
    )) as { item: { id: string; version: number } };
    const moved = (await context.items.move(
      context.scope,
      atCell.item.id,
      { to: { containerId: child.container.id } } as never,
      atCell.item.version,
      meta(),
    )) as { item: { id: string; cellKey: string | null; containerId: string | null } };
    expect(moved.item.containerId).toBe(child.container.id);
    expect(moved.item.cellKey).toBe(fixture.cellKey);

    const rows = await pool.query<{
      id: string;
      cell_id: string | null;
      container_id: string | null;
      cabinet_id: string | null;
    }>(
      'SELECT id, cell_id, container_id, cabinet_id FROM items WHERE id = ANY($1) ORDER BY id',
      [[created.item.id, moved.item.id]],
    );
    expect(rows.rows).toHaveLength(2);
    for (const row of rows.rows) {
      expect(row).toMatchObject({
        cell_id: null,
        container_id: child.container.id,
        cabinet_id: fixture.cabinetId,
      });
    }

    const detail = (await context.items.get(context.scope, moved.item.id)) as {
      item: { cellKey: string | null; containerId: string | null };
    };
    expect(detail.item.containerId).toBe(child.container.id);
    expect(detail.item.cellKey).toBe(fixture.cellKey);

    const location = await createItemLocationReader({ uow: context.uow }).describeLocation(
      context.family.familyId,
      { cabinetId: fixture.cabinetId, cellId: null, containerId: child.container.id },
    );
    expect(location.pathText).toContain('移动父盒');
    expect(location.pathText).toContain('移动子盒');
    expect(location.containerId).toBe(child.container.id);

    const codePage = await context.codes.list(context.scope, {
      entityType: 'item',
      entityId: moved.item.id,
      limit: 1,
    });
    expect(codePage.items[0]?.locationShort).toContain('移动子盒');
    const labelEntity = await context.entities.get(
      context.family.familyId,
      'item',
      moved.item.id,
    );
    expect(labelEntity?.containerChain).toEqual(['移动父盒', '移动子盒']);
    expect(
      labelEntity === null
        ? null
        : entityLocationText(labelEntity, resolveLabelLocationPrint(labelEntity)),
    ).toBe('移动父盒 · 移动子盒');
  });

  it('标签实体列表与批量打印筛选都能查到子盒', async () => {
    const fixture = await createCellFixture();
    const parent = CreateContainerResponse.parse(
      await context.containers.createInCell(
        context.scope,
        fixture.cellKey,
        { kind: 'box', name: '筛选父盒' } as never,
        meta(),
      ),
    );
    const child = CreateContainerResponse.parse(
      await context.containers.createInCell(
        context.scope,
        fixture.cellKey,
        { kind: 'divider', name: '批量筛选子盒', parentContainerId: parent.container.id } as never,
        meta(),
      ),
    );

    // 批量打印页以实体类型 + 展示状态 + 房间/柜体 + 关键词组合筛选实体列表。
    const page = await context.codes.list(context.scope, {
      entityType: 'container',
      printState: 'unprinted',
      roomId: fixture.roomId,
      cabinetId: fixture.cabinetId,
      q: '批量筛选子盒',
      limit: 20,
    });
    const row = page.items.find((item) => item.entityId === child.container.id);
    expect(row).toMatchObject({
      entityType: 'container',
      entityId: child.container.id,
      printState: 'unprinted',
    });
    expect(row?.locationShort).toContain('容器嵌套柜');
    expect(row?.code?.code).toMatch(/^GW-\d{4}-2\d{6}-\d$/u);

    const preflight = await context.renders.batchPdf(context.scope, {
      codeIds: [row!.code!.id],
      dryRun: true,
    });
    if (preflight.kind !== 'preflight') throw new Error('期望批量预检结果');
    expect(preflight.body.items).toHaveLength(1);
    expect(preflight.body.items[0]).toMatchObject({ codeId: row!.code!.id });
    expect(preflight.body.counts.skipped).toBe(0);
    expect(preflight.body.counts.printable).toBe(1);
  });

  it('子盒修改类型/名称/颜色后，标签仍按 container 实体读取并反映新属性', async () => {
    const fixture = await createCellFixture();
    const parent = CreateContainerResponse.parse(
      await context.containers.createInCell(
        context.scope,
        fixture.cellKey,
        { kind: 'box', name: '改名父盒' } as never,
        meta(),
      ),
    );
    const child = CreateContainerResponse.parse(
      await context.containers.createInCell(
        context.scope,
        fixture.cellKey,
        { kind: 'divider', name: '改名前子盒', parentContainerId: parent.container.id } as never,
        meta(),
      ),
    );

    const patched = ContainerResponse.parse(
      await context.containers.patch(
        context.scope,
        child.container.id,
        {
          kind: 'stack',
          name: '改名后子盒',
          color: '#8FA2B8',
          capacityPoints: 9,
          compartments: {
            columns: [
              { id: 'col-a', widthRatio: 1, rows: [{ id: 'row-a', heightRatio: 1 }] },
            ],
          },
        } as never,
        child.container.version,
        meta(),
      ),
    );
    expect(patched.container).toMatchObject({
      id: child.container.id,
      kind: 'stack',
      name: '改名后子盒',
      color: '#8FA2B8',
      parentContainerId: parent.container.id,
      cellKey: fixture.cellKey,
      depth: 1,
    });
    expect(patched.container.capacity?.capacityPoints).toBe(9);

    const codePage = await context.codes.list(context.scope, {
      entityType: 'container',
      entityId: child.container.id,
      limit: 1,
    });
    expect(codePage.items).toHaveLength(1);
    expect(codePage.items[0]).toMatchObject({
      entityType: 'container',
      entityId: child.container.id,
    });
    expect(codePage.items[0]?.code?.code).toMatch(/^GW-\d{4}-2\d{6}-\d$/u);
    expect(codePage.items[0]?.locationShort).toContain('容器嵌套柜');

    const labelEntity = await context.entities.get(
      context.family.familyId,
      'container',
      child.container.id,
    );
    expect(labelEntity).toMatchObject({
      entityType: 'container',
      entityId: child.container.id,
      name: '改名后子盒',
      color: '#8FA2B8',
      cellKey: fixture.cellKey,
    });

    const filtered = await context.codes.list(context.scope, {
      entityType: 'container',
      q: '改名后子盒',
      limit: 20,
    });
    expect(filtered.items.some((row) => row.entityId === child.container.id)).toBe(true);
  });

  it('子盒与跨格位容器都不能作为父盒，拒绝时不写入任何行', async () => {
    const fixture = await createCellFixture();
    const parent = (await context.containers.createInCell(
      context.scope,
      fixture.cellKey,
      { kind: 'box', name: '父盒' } as never,
      meta(),
    )) as { container: { id: string } };
    const child = (await context.containers.createInCell(
      context.scope,
      fixture.cellKey,
      { kind: 'divider', name: '子盒', parentContainerId: parent.container.id } as never,
      meta(),
    )) as { container: { id: string } };
    const otherCellKey = fixture.cellKeys[1]!;
    const otherParent = (await context.containers.createInCell(
      context.scope,
      otherCellKey,
      { kind: 'box', name: '另一格位的父盒' } as never,
      meta(),
    )) as { container: { id: string } };

    const countRows = async (): Promise<number> => {
      const result = await pool.query<{ count: string }>(
        'SELECT count(*)::text AS count FROM containers WHERE family_id = $1 AND cabinet_id = $2',
        [context.family.familyId, fixture.cabinetId],
      );
      return Number(result.rows[0]?.count ?? '0');
    };
    const before = await countRows();

    // 子盒不能继续嵌套。
    await expect(
      context.containers.createInCell(
        context.scope,
        fixture.cellKey,
        { kind: 'divider', name: '孙盒', parentContainerId: child.container.id } as never,
        meta(),
      ),
    ).rejects.toMatchObject({ code: 'NOT_FOUND', statusCode: 404 });

    // 父盒必须位于创建请求指定的格位。
    await expect(
      context.containers.createInCell(
        context.scope,
        fixture.cellKey,
        { kind: 'divider', name: '跨格位子盒', parentContainerId: otherParent.container.id } as never,
        meta(),
      ),
    ).rejects.toMatchObject({ code: 'NOT_FOUND', statusCode: 404 });

    expect(await countRows()).toBe(before);
    const rejected = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM containers
        WHERE family_id = $1 AND cabinet_id = $2 AND name IN ('孙盒', '跨格位子盒')`,
      [context.family.familyId, fixture.cabinetId],
    );
    expect(rejected.rows[0]?.count).toBe('0');
  });
});
