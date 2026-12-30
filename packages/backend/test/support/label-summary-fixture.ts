import { randomUUID } from 'node:crypto';

import type { Pool } from 'pg';

import { closeTestPool, prepareMigratedDatabase } from './database-fixture';
import { createLabelTestContext, testMeta, type LabelTestContext } from './label-fixtures';

/**
 * 标签摘要 / 记录 / 渲染集成测试夹具。
 *
 * 职责：在重建并迁移后的真实测试库上装配标签域上下文（家庭、码/模板/记录/渲染服务与假渲染器），
 * 提供创建物品/格位/收纳盒、按实体取码行、按码取 renderKey 的共用操作，供
 * `label-summary-records.test.ts` 与 `label-render-templates.test.ts` 使用。
 *
 * 边界：不写断言、不判断业务结果；服务装配与假渲染器由 `./label-fixtures` 提供；
 * 测试代码可以直连数据库（种子/软删/硬删/时区设置等夹具需要走业务 service 之外的路径）。
 * 依赖方向：依赖 `./database-fixture`（重建迁移库/关闭连接池）与 `./label-fixtures`（上下文/请求元信息）；
 * 只被测试引用，禁止进入生产依赖。
 *
 * 关键不变量：
 * - 每次 `createLabelSummaryFixture` 都重建 public schema 并创建独立家庭，文件之间不共享业务数据；
 * - 家庭时区固定为 Asia/Shanghai，记录时间范围断言按该时区自然日计算；
 * - 物品/收纳盒均经业务 service 发码，渲染键经真实渲染端口取得。
 */

/** 实体码行（`codes.list` 返回项）。 */
type LabelCodeRow = Awaited<ReturnType<LabelTestContext['codes']['list']>>['items'][number];

/** 标签集成测试夹具（共享上下文与常用操作）。 */
export interface LabelSummaryFixture {
  /** 测试连接池（已执行全量迁移）。 */
  readonly pool: Pool;
  /** 标签域测试上下文。 */
  readonly context: LabelTestContext;
  /**
   * 创建物品并返回 id/名称/码。
   *
   * @param name 物品名称。
   * @returns 物品 id 与已发码信息。
   */
  createItem(name: string): Promise<{ id: string; name: string; codeId: string; code: string }>;
  /**
   * 创建房间/柜体/格位。
   *
   * @returns 首个格位 key。
   */
  createCell(): Promise<string>;
  /**
   * 创建收纳盒（创建即发码）。
   *
   * @param name 收纳盒名称。
   * @returns 收纳盒 id。
   */
  createContainer(name: string): Promise<string>;
  /**
   * 取实体口径码行。
   *
   * @param entityType 实体类型（item/container）。
   * @param entityId 实体 id。
   * @returns 该实体的首个码行。
   */
  entityRow(entityType: 'item' | 'container', entityId: string): Promise<LabelCodeRow>;
  /**
   * 通过渲染端点取得单码 renderKey。
   *
   * @param codeId 码 id。
   * @param scale 渲染倍率（1/2，默认 2）。
   * @returns renderKey 与对应变体名。
   */
  renderKeyOf(codeId: string, scale?: 1 | 2): Promise<{ renderKey: string; variant: string }>;
}

/**
 * 在已迁移测试库上创建标签集成测试夹具。
 *
 * @returns 夹具（连接池、上下文与共用操作）。
 * @throws 建库/迁移/家庭装配或时区设置失败时抛出数据库错误；调用方应在 `afterAll` 关闭连接池。
 */
export async function createLabelSummaryFixture(): Promise<LabelSummaryFixture> {
  const pool = await prepareMigratedDatabase();
  const context = await createLabelTestContext(pool);
  await pool.query(`UPDATE families SET settings = jsonb_set(settings, '{timezone}', '"Asia/Shanghai"') WHERE id = $1`, [
    context.family.familyId,
  ]);

  /** 创建物品并返回 id/名称/码。 */
  async function createItem(name: string): Promise<{ id: string; name: string; codeId: string; code: string }> {
    const created = (await context.items.create(
      context.scope,
      { name, placement: { inbox: true } } as never,
      testMeta(`item-${randomUUID().slice(0, 8)}`),
    )) as { item: { id: string } };
    const page = await context.codes.list(context.scope, { entityType: 'item', entityId: created.item.id, limit: 1 });
    const row = page.items[0];
    if (row?.code == null) throw new Error('夹具发码失败');
    return { id: row.entityId, name, codeId: row.code.id, code: row.code.code };
  }

  /** 创建房间/柜体/格位并返回格位 key。 */
  async function createCell(): Promise<string> {
    const room = (await context.spaces.createRoom(context.scope, { name: '批量错误房间' }, testMeta())) as {
      room: { id: string };
    };
    const cabinet = (await context.spaces.createCabinet(
      context.scope,
      { roomId: room.room.id, name: '批量错误柜', template: 'bookshelf' } as never,
      testMeta(),
    )) as { cabinet: { id: string } };
    const scene = (await context.scenes.getScene(context.scope, cabinet.cabinet.id, 'full')) as unknown as {
      body: { cells: { key: string }[] };
    };
    const key = scene.body.cells[0]?.key;
    if (key === undefined) throw new Error('格位夹具缺失');
    return key;
  }

  /** 创建收纳盒并返回 id。 */
  async function createContainer(name: string): Promise<string> {
    const cellKey = await createCell();
    const created = (await context.containers.createInCell(
      context.scope,
      cellKey,
      { kind: 'box', name } as never,
      testMeta(),
    )) as { container: { id: string } };
    return created.container.id;
  }

  /** 取实体口径行。 */
  async function entityRow(entityType: 'item' | 'container', entityId: string): Promise<LabelCodeRow> {
    const page = await context.codes.list(context.scope, { entityType, entityId, limit: 1 });
    const row = page.items[0];
    if (row === undefined) throw new Error('实体行缺失');
    return row;
  }

  /** 通过渲染端点取得单码 renderKey。 */
  async function renderKeyOf(codeId: string, scale: 1 | 2 = 2): Promise<{ renderKey: string; variant: string }> {
    const rendered = await context.renders.renderPng(context.scope, codeId, { scale });
    return { renderKey: rendered.renderKey, variant: scale === 2 ? 'png_2x' : 'png_1x' };
  }

  return { pool, context, createItem, createCell, createContainer, entityRow, renderKeyOf };
}

/**
 * 关闭夹具连接池。
 *
 * @param fixture 由 `createLabelSummaryFixture` 创建的夹具。
 */
export async function closeLabelSummaryFixture(fixture: LabelSummaryFixture): Promise<void> {
  await closeTestPool(fixture.pool);
}
