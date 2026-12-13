import { randomUUID } from 'node:crypto';

import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { formatLabelCode } from '@guiwei/shared';

import { closeTestPool, prepareMigratedDatabase } from '../support/database-fixture';
import {
  FAKE_FONT_SHA256,
  createLabelTestContext,
  templateSpec,
  testMeta,
  type LabelTestContext,
} from '../support/label-fixtures';
import { computeBatchRenderKey, computeRenderKey } from '../../src/modules/labels/render-key';
import { entityFieldsSnapshot } from '../../src/modules/labels/snapshot';

/**
 * 标签摘要 / 实体列表 / 打印记录 / 渲染 / 模板集成测试（真实数据库 + 假渲染器）。
 *
 * 覆盖：summary 实体口径分桶与列表一致、printState 六值筛选、contentUpdated 叠加、游标分页；
 * 记录写入口 exported/shared/stuck 矩阵、renderKey 服务端重算（stale 409）、批量键、stuck 克隆与幂等；
 * 记录列表 total/时间范围；渲染 dryRun 三态与生成；模板 CRUD/默认回退/预览。
 *
 * 依据：设计 §5.6–§5.8、§7.2 #3/#7–#18、§7.3、§10.5；AC9/AC12/AC13/AC22/AC23。
 */

let pool: Pool;
let context: LabelTestContext;

beforeAll(async () => {
  pool = await prepareMigratedDatabase();
  context = await createLabelTestContext(pool);
  await pool.query(`UPDATE families SET settings = jsonb_set(settings, '{timezone}', '"Asia/Shanghai"') WHERE id = $1`, [
    context.family.familyId,
  ]);
});

afterAll(async () => {
  await closeTestPool(pool);
});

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
async function entityRow(entityType: 'item' | 'container', entityId: string) {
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

describe('打印记录写入口', () => {
  it('导出记录：服务端重算 renderKey 一致才写入；过期键 409 且不写', async () => {
    const item = await createItem('记录导出物品');
    const before = await pool.query<{ count: string }>('SELECT count(*)::text AS count FROM label_prints');
    await expect(
      context.prints.create(
        context.scope,
        {
          action: 'exported',
          variant: 'png_2x',
          items: [{ codeId: item.codeId, renderKey: 'f'.repeat(64) }],
        },
        testMeta(),
      ),
    ).rejects.toMatchObject({ code: 'LABEL_RENDER_KEY_STALE' });
    const afterReject = await pool.query<{ count: string }>('SELECT count(*)::text AS count FROM label_prints');
    expect(afterReject.rows[0]?.count).toBe(before.rows[0]?.count);

    const { renderKey } = await renderKeyOf(item.codeId);
    const result = await context.prints.create(
      context.scope,
      { action: 'exported', variant: 'png_2x', items: [{ codeId: item.codeId, renderKey }] },
      testMeta(),
    );
    expect(result.idempotent).toBe(false);
    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({ action: 'exported', variant: 'png_2x', codeId: item.codeId });
    expect(result.items[0]?.canReprint).toBe(true);
    const row = await entityRow('item', item.id);
    expect(row.printState).toBe('exported');
  });

  it('stuck：克隆最近导出记录；重复 stuck 幂等 200；无导出 422', async () => {
    const item = await createItem('贴好物品');
    await expect(
      context.prints.create(context.scope, { action: 'stuck', items: [{ codeId: item.codeId }] }, testMeta()),
    ).rejects.toMatchObject({ code: 'LABEL_EXPORT_REQUIRED' });

    const { renderKey } = await renderKeyOf(item.codeId);
    await context.prints.create(
      context.scope,
      { action: 'exported', variant: 'png_2x', items: [{ codeId: item.codeId, renderKey }] },
      testMeta(),
    );
    const stuck = await context.prints.create(
      context.scope,
      { action: 'stuck', items: [{ codeId: item.codeId }] },
      testMeta(),
    );
    expect(stuck.idempotent).toBe(false);
    expect(stuck.items[0]).toMatchObject({ action: 'stuck', variant: 'png_2x', renderKey });
    expect((await entityRow('item', item.id)).printState).toBe('stuck');

    const repeat = await context.prints.create(
      context.scope,
      { action: 'stuck', items: [{ codeId: item.codeId }] },
      testMeta(),
    );
    expect(repeat.idempotent).toBe(true);
    expect(repeat.items[0]?.id).toBe(stuck.items[0]?.id);
  });

  it('批量 PDF：codeIds 模式用批量键（逐码 key 经服务端重算）；动作/变体矩阵不符 422', async () => {
    const first = await createItem('批量物品一');
    const second = await createItem('批量物品二');
    const template = await context.templates.resolve(context.family.familyId, 'item');
    const perCode = [] as { codeId: string; renderKey: string }[];
    for (const item of [first, second]) {
      // 批量键的逐码键与批量端点逐页键同口径（png_1x）。
      const { renderKey } = await renderKeyOf(item.codeId, 1);
      perCode.push({ codeId: item.codeId, renderKey });
    }
    const batchKey = computeBatchRenderKey({
      templateId: template.id,
      widthDots: template.spec.size.widthDots,
      heightDots: template.spec.size.heightDots,
      rendererVersion: context.renderer.version,
      fontSha256: context.renderer.fontSha256,
      items: perCode,
    });
    const result = await context.prints.create(
      context.scope,
      {
        action: 'exported',
        variant: 'batch_pdf',
        codeIds: [first.codeId, second.codeId],
        renderKey: batchKey,
      },
      testMeta(),
    );
    expect(result.items).toHaveLength(2);
    expect(result.items.every((row) => row.variant === 'batch_pdf')).toBe(true);

    await expect(
      context.prints.create(
        context.scope,
        {
          action: 'shared',
          variant: 'png_1x',
          items: [{ codeId: first.codeId, renderKey: perCode[0]!.renderKey }],
        },
        testMeta(),
      ),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('显式 templateId：按该模板重算 renderKey 写入；缺省默认模板时键不一致 409', async () => {
    const item = await createItem('显式模板物品');
    const systemItem = (await context.templates.list(context.scope)).items.find(
      (template) => template.system && template.kind === 'item',
    )!;
    const custom = await context.templates.create(
      context.scope,
      { kind: 'item', copyFromId: systemItem.id },
      testMeta(),
    );
    const patched = await context.templates.patch(
      context.scope,
      custom.id,
      {
        spec: templateSpec({
          size: { widthDots: 360, heightDots: 240 },
          media: {
            presetId: 'media-45x30-gap',
            paper: 'gap',
            material: 'thermal',
            print: { widthMm: 45, heightMm: 30, widthCorrectionPermille: 0, heightCorrectionPermille: 0 },
            offsetDots: { x: 0, y: 0 },
            calibratedAt: null,
            note: '',
          },
        }),
      },
      testMeta(),
    );
    const rendered = await context.renders.renderPng(context.scope, item.codeId, {
      scale: 2,
      templateId: patched.id,
    });
    const written = await context.prints.create(
      context.scope,
      {
        action: 'exported',
        variant: 'png_2x',
        templateId: patched.id,
        items: [{ codeId: item.codeId, renderKey: rendered.renderKey }],
      },
      testMeta(),
    );
    expect(written.items[0]?.templateId).toBe(patched.id);
    expect(written.items[0]?.widthDots).toBe(360);

    // 同一快照键在缺省模板下不匹配（服务端按默认模板重算）→ 409 且不写。
    const before = await pool.query<{ count: string }>('SELECT count(*)::text AS count FROM label_prints');
    await expect(
      context.prints.create(
        context.scope,
        {
          action: 'exported',
          variant: 'png_2x',
          items: [{ codeId: item.codeId, renderKey: rendered.renderKey }],
        },
        testMeta(),
      ),
    ).rejects.toMatchObject({ code: 'LABEL_RENDER_KEY_STALE' });
    const after = await pool.query<{ count: string }>('SELECT count(*)::text AS count FROM label_prints');
    expect(after.rows[0]?.count).toBe(before.rows[0]?.count);
  });

  it('已退役码写记录 409 CODE_RETIRED', async () => {
    const item = await createItem('退役记录物品');
    await context.codes.retire(context.scope, item.codeId, { reason: 'manual' }, testMeta());
    await expect(
      context.prints.create(
        context.scope,
        { action: 'exported', variant: 'png_1x', items: [{ codeId: item.codeId, renderKey: 'a'.repeat(64) }] },
        testMeta(),
      ),
    ).rejects.toMatchObject({ code: 'CODE_RETIRED' });
  });
});

describe('记录列表', () => {
  it('默认只列导出/分享、total 与筛选/时间范围', async () => {
    const item = await createItem('记录列表物品');
    const { renderKey } = await renderKeyOf(item.codeId);
    await context.prints.create(
      context.scope,
      { action: 'exported', variant: 'png_2x', items: [{ codeId: item.codeId, renderKey }] },
      testMeta(),
    );
    await context.prints.create(context.scope, { action: 'stuck', items: [{ codeId: item.codeId }] }, testMeta());
    const page = await context.prints.list(context.scope, { codeId: item.codeId, range: 'all', limit: 20 });
    expect(page.items).toHaveLength(1);
    expect(page.items[0]?.action).toBe('exported');
    expect(page.total).toBe(1);

    const byAction = await context.prints.list(context.scope, { codeId: item.codeId, action: 'shared', range: 'all', limit: 20 });
    expect(byAction.items).toHaveLength(0);
    expect(byAction.total).toBe(0);

    const today = await context.prints.list(context.scope, { codeId: item.codeId, range: 'today', limit: 20 });
    expect(today.total).toBe(1);

    // 家庭时区自然日：把记录时间改成 8 天前 → today/7d 不含，all 含。
    await pool.query(
      `UPDATE label_prints SET created_at = now() - interval '8 days' WHERE code_id = $1`,
      [item.codeId],
    );
    expect((await context.prints.list(context.scope, { codeId: item.codeId, range: 'today', limit: 20 })).total).toBe(0);
    expect((await context.prints.list(context.scope, { codeId: item.codeId, range: '7d', limit: 20 })).total).toBe(0);
    expect((await context.prints.list(context.scope, { codeId: item.codeId, range: 'all', limit: 20 })).total).toBe(1);
  });

  it('游标分页不丢不重（同 created_at 批量记录）', async () => {
    const items = [] as { id: string; name: string; codeId: string; code: string }[];
    for (let index = 0; index < 5; index += 1) items.push(await createItem(`分页记录物品${index}`));
    const template = await context.templates.resolve(context.family.familyId, 'item');
    const perCode = [] as { codeId: string; renderKey: string }[];
    for (const item of items) perCode.push({ codeId: item.codeId, renderKey: (await renderKeyOf(item.codeId, 1)).renderKey });
    const batchKey = computeBatchRenderKey({
      templateId: template.id,
      widthDots: template.spec.size.widthDots,
      heightDots: template.spec.size.heightDots,
      rendererVersion: context.renderer.version,
      fontSha256: context.renderer.fontSha256,
      items: perCode,
    });
    await context.prints.create(
      context.scope,
      { action: 'exported', variant: 'batch_pdf', codeIds: items.map((item) => item.codeId), renderKey: batchKey },
      testMeta(),
    );
    const seen = new Set<string>();
    let cursor: string | undefined;
    for (let pageIndex = 0; pageIndex < 10; pageIndex += 1) {
      const page = await context.prints.list(context.scope, {
        codeId: items[0]!.codeId,
        range: 'all',
        limit: 2,
        ...(cursor === undefined ? {} : { cursor }),
      });
      // 为验证跨码分页，改用实体维度列表（codeId 固定只剩 1 条）。
      for (const row of page.items) seen.add(row.id);
      if (page.nextCursor === null) break;
      cursor = page.nextCursor;
    }
    const all = await context.prints.list(context.scope, { range: 'all', limit: 100 });
    expect(all.total).toBeGreaterThanOrEqual(6);
    const seenAll = new Set<string>();
    let next: string | undefined;
    for (let pageIndex = 0; pageIndex < 20; pageIndex += 1) {
      const page = await context.prints.list(context.scope, {
        range: 'all',
        limit: 2,
        ...(next === undefined ? {} : { cursor: next }),
      });
      for (const row of page.items) seenAll.add(row.id);
      if (!page.hasMore) break;
      next = page.nextCursor ?? undefined;
    }
    expect(seenAll.size).toBe(all.total);
  }, 60_000);
});

describe('实体列表与 summary（AC22）', () => {
  it('混合 fixture：分桶与列表一致、contentUpdated 叠加、printState 筛选', async () => {
    // 独立家庭避免历史数据干扰分桶断言。
    const family = await (async () => {
      const userId = randomUUID();
      await pool.query(`INSERT INTO users (id, login_id, display_name) VALUES ($1, $2, '摘要用户')`, [
        userId,
        `summary-${userId.slice(0, 8)}`,
      ]);
      const familyId = randomUUID();
      await pool.query(`INSERT INTO families (id, name, owner_user_id) VALUES ($1, '摘要家庭', $2)`, [familyId, userId]);
      const memberId = randomUUID();
      await pool.query(
        `INSERT INTO family_members (id, family_id, user_id, role) VALUES ($1, $2, $3, 'owner')`,
        [memberId, familyId, userId],
      );
      return { familyId, userId, memberId, role: 'owner' as const };
    })();
    const scope = { familyId: family.familyId, userId: family.userId, memberId: family.memberId, role: family.role };
    const db = pool as never;
    // 该家庭命名空间与两个实体。
    await pool.query(
      `INSERT INTO code_namespaces (id, family_id, prefix) VALUES (gen_random_uuid(), $1, '7777')`,
      [family.familyId],
    );
    const createEntity = async (name: string): Promise<string> => {
      const id = randomUUID();
      await pool.query(
        `INSERT INTO items (id, family_id, name, quantity, unit) VALUES ($1, $2, $3, 1, '件')`,
        [id, family.familyId, name],
      );
      // 该家庭无物品服务路径：直接走 labels 服务发码。
      await context.codes.issue(scope, { entityType: 'item', entityId: id }, testMeta());
      return id;
    };
    const noCodeId = randomUUID();
    await pool.query(
      `INSERT INTO items (id, family_id, name, quantity, unit, deleted_at) VALUES ($1, $2, '无码物品', 1, '件', NULL)`,
      [noCodeId, family.familyId],
    );
    const unprintedId = await createEntity('未打印物品');
    const exportedId = await createEntity('已导出物品');
    const stuckId = await createEntity('已贴好物品');
    const retiredId = await createEntity('已停用物品');
    const updatedId = await createEntity('内容更新物品');

    const renderKeyFor = async (entityId: string): Promise<{ codeId: string; renderKey: string }> => {
      const page = await context.codes.list(scope, { entityType: 'item', entityId, limit: 1 });
      const codeId = page.items[0]!.code!.id;
      const rendered = await context.renders.renderPng(scope, codeId, { scale: 1 });
      return { codeId, renderKey: rendered.renderKey };
    };
    // exported / stuck / contentUpdated 记录。
    for (const entityId of [exportedId, stuckId, updatedId]) {
      const { codeId, renderKey } = await renderKeyFor(entityId);
      await context.prints.create(
        scope,
        { action: 'exported', variant: 'png_1x', items: [{ codeId, renderKey }] },
        testMeta(),
      );
    }
    {
      const page = await context.codes.list(scope, { entityType: 'item', entityId: stuckId, limit: 1 });
      await context.prints.create(scope, { action: 'stuck', items: [{ codeId: page.items[0]!.code!.id }] }, testMeta());
    }
    // 内容更新：导出后改名称。
    await pool.query(`UPDATE items SET name = '内容更新物品（改名）' WHERE id = $1`, [updatedId]);
    // 退役。
    {
      const page = await context.codes.list(scope, { entityType: 'item', entityId: retiredId, limit: 1 });
      await context.codes.retire(scope, page.items[0]!.code!.id, { reason: 'manual' }, testMeta());
    }

    const summary = await context.codes.summary(scope, {});
    // 本家庭实体：noCode 1（无码物品）、unprinted 1、exported 1、stuck 1、retired 1 → total 5；updated 1。
    // 六个实体：无码 1、未打印 1、已导出 2（含内容更新 1）、已贴好 1、已停用 1。
    expect(summary.total).toBe(6);
    expect(summary.entities).toEqual({ noCode: 1, unprinted: 1, exported: 2, stuck: 1, retired: 1 });
    expect(summary.contentUpdated).toBe(1);
    expect(summary.codes.active).toBe(4);
    expect(summary.codes.retired).toBe(1);

    const all = await context.codes.list(scope, { limit: 20 });
    expect(all.items).toHaveLength(6);
    const states = new Map(all.items.map((row) => [row.entityId, row.printState]));
    expect(states.get(noCodeId)).toBe('noCode');
    expect(states.get(unprintedId)).toBe('unprinted');
    expect(states.get(exportedId)).toBe('exported');
    expect(states.get(stuckId)).toBe('stuck');
    expect(states.get(retiredId)).toBe('retired');

    const contentFiltered = await context.codes.list(scope, { printState: 'contentUpdated', limit: 20 });
    expect(contentFiltered.items.map((row) => row.entityId)).toEqual([updatedId]);
    const stuckFiltered = await context.codes.list(scope, { printState: 'stuck', limit: 20 });
    expect(stuckFiltered.items.map((row) => row.entityId)).toEqual([stuckId]);
    const retiredFiltered = await context.codes.list(scope, { printState: 'retired', limit: 20 });
    expect(retiredFiltered.items[0]?.code?.state).toBe('retired');

    // 分页：limit=2 遍历，总数与不重不漏。
    const seen = new Set<string>();
    let cursor: string | undefined;
    for (let index = 0; index < 10; index += 1) {
      const page = await context.codes.list(scope, { limit: 2, ...(cursor === undefined ? {} : { cursor }) });
      for (const row of page.items) seen.add(row.entityId);
      if (!page.hasMore) break;
      cursor = page.nextCursor ?? undefined;
    }
    expect(seen.size).toBe(6);
    void db;
  }, 60_000);

  it('实体列表标记回收站软删实体（entityDeleted=true），码保持 active（P2-8）', async () => {
    const softDeleted = await createItem('回收站物品');
    await pool.query('UPDATE items SET deleted_at = now() WHERE id = $1', [softDeleted.id]);
    const page = await context.codes.list(context.scope, { entityType: 'item', entityId: softDeleted.id, limit: 1 });
    const row = page.items[0]!;
    expect(row.entityDeleted).toBe(true);
    expect(row.code?.state).toBe('active');
    expect(row.printState).toBe('unprinted');
    // 未软删实体标记为 false。
    const normalItem = await createItem('正常物品');
    const normal = await context.codes.list(context.scope, {
      entityType: 'item',
      entityId: normalItem.id,
      limit: 1,
    });
    expect(normal.items[0]?.entityDeleted).toBe(false);
  }, 60_000);

  it('实体列表 keyset 分页下推：跨页不丢不重、同 created_at 按 id tiebreak、单实体直取（P2-4）', async () => {
    const userId = randomUUID();
    await pool.query(`INSERT INTO users (id, login_id, display_name) VALUES ($1, $2, '分页用户')`, [
      userId,
      `keyset-${userId.slice(0, 8)}`,
    ]);
    const familyId = randomUUID();
    await pool.query(`INSERT INTO families (id, name, owner_user_id) VALUES ($1, '分页家庭', $2)`, [familyId, userId]);
    const memberId = randomUUID();
    await pool.query(
      `INSERT INTO family_members (id, family_id, user_id, role) VALUES ($1, $2, $3, 'owner')`,
      [memberId, familyId, userId],
    );
    const scope = { familyId, userId, memberId, role: 'owner' as const };
    await pool.query(`INSERT INTO code_namespaces (id, family_id, prefix) VALUES (gen_random_uuid(), $1, '7779')`, [
      familyId,
    ]);
    // 7 个实体：其中 3 个 created_at 完全相同（验证 (created_at,id) tiebreak 不丢不重）。
    const createdAt = ['2026-06-01T00:00:00Z', '2026-06-01T00:00:00Z', '2026-06-01T00:00:00Z'];
    const ids: string[] = [];
    for (let index = 0; index < 7; index += 1) {
      const id = randomUUID();
      ids.push(id);
      await pool.query(
        `INSERT INTO items (id, family_id, name, quantity, unit, created_at)
         VALUES ($1, $2, $3, 1, '件', COALESCE($4::timestamptz, now()))`,
        [id, familyId, `分页物品${index}`, createdAt[index] ?? null],
      );
    }

    const seen: string[] = [];
    let next: string | undefined;
    for (let pageIndex = 0; pageIndex < 10; pageIndex += 1) {
      const page = await context.codes.list(scope, {
        entityType: 'item',
        limit: 2,
        ...(next === undefined ? {} : { cursor: next }),
      });
            seen.push(...page.items.map((row) => row.entityId));
      if (!page.hasMore) break;
      next = page.nextCursor ?? undefined;
      expect(next).toBeDefined();
    }
    expect(seen).toHaveLength(7);
    expect(new Set(seen).size).toBe(7);
    expect([...seen].sort()).toEqual([...ids].sort());

    // 单实体标签行按主键直取：返回恰好该行。
    const single = await context.codes.list(scope, { entityType: 'item', entityId: ids[3]!, limit: 1 });
    expect(single.items.map((row) => row.entityId)).toEqual([ids[3]]);
    expect(single.hasMore).toBe(false);

    // 过滤路径（printState=noCode）仍可用：7 个无码实体全部命中。
    const noCode = await context.codes.list(scope, { entityType: 'item', printState: 'noCode', limit: 10 });
    expect(noCode.items).toHaveLength(7);
  }, 60_000);

  it('码口径按家庭码行计数：换新码历史与硬删历史码计入，且不受实体 scope 筛选影响（AC22）', async () => {
    const userId = randomUUID();
    await pool.query(`INSERT INTO users (id, login_id, display_name) VALUES ($1, $2, '码口径用户')`, [
      userId,
      `code-count-${userId.slice(0, 8)}`,
    ]);
    const familyId = randomUUID();
    await pool.query(`INSERT INTO families (id, name, owner_user_id) VALUES ($1, '码口径家庭', $2)`, [
      familyId,
      userId,
    ]);
    const memberId = randomUUID();
    await pool.query(
      `INSERT INTO family_members (id, family_id, user_id, role) VALUES ($1, $2, $3, 'owner')`,
      [memberId, familyId, userId],
    );
    const scope = { familyId, userId, memberId, role: 'owner' as const };
    await pool.query(`INSERT INTO code_namespaces (id, family_id, prefix) VALUES (gen_random_uuid(), $1, '7778')`, [
      familyId,
    ]);
    const createItemRow = async (name: string): Promise<string> => {
      const id = randomUUID();
      await pool.query(`INSERT INTO items (id, family_id, name, quantity, unit) VALUES ($1, $2, $3, 1, '件')`, [
        id,
        familyId,
        name,
      ]);
      return id;
    };
    const issue = async (entityId: string): Promise<string> =>
      (await context.codes.issue(scope, { entityType: 'item', entityId }, testMeta())).id;

    // 物品 A 换两轮码：2 条历史 retired + 1 条 active。
    const itemA = await createItemRow('换码物品A');
    const retiredOne = await issue(itemA);
    await context.codes.retire(scope, retiredOne, { reason: 'label_lost' }, testMeta());
    const retiredTwo = await issue(itemA);
    await context.codes.retire(scope, retiredTwo, { reason: 'label_damaged' }, testMeta());
    const activeA = await issue(itemA);
    // 物品 B 硬删：码 retired(entity_purged)，实体不再出现在实体列表。
    const itemB = await createItemRow('硬删物品B');
    const purgedCode = await issue(itemB);
    await pool.query('DELETE FROM items WHERE id = $1', [itemB]);
    // 物品 C 保持 active。
    const itemC = await createItemRow('未打印物品C');
    const activeC = await issue(itemC);

    const truth = await pool.query<{ state: string; count: string }>(
      'SELECT state, count(*)::text AS count FROM codes WHERE family_id = $1 GROUP BY state',
      [familyId],
    );
    const truthCounts = Object.fromEntries(truth.rows.map((row) => [row.state, Number(row.count)]));
    expect(truthCounts).toEqual({ active: 2, retired: 3 });

    const summary = await context.codes.summary(scope, {});
    // 实体口径：硬删 B 不计入 → 2 个实体（A、C）；码口径是家庭码行真值（含 A 的两条历史码与 B 的硬删码）。
    expect(summary.total).toBe(2);
    expect(summary.codes).toEqual({ active: 2, retired: 3 });
    expect(truthCounts['active']).toBe(summary.codes.active);
    expect(truthCounts['retired']).toBe(summary.codes.retired);

    // scope 筛选只影响实体分桶，不改变码口径契约。
    const containerSummary = await context.codes.summary(scope, { entityType: 'container' });
    expect(containerSummary.total).toBe(0);
    expect(containerSummary.codes).toEqual({ active: 2, retired: 3 });

    const list = await context.codes.list(scope, { limit: 20 });
    expect(list.items.map((row) => row.entityId).sort()).toEqual([itemA, itemC].sort());
    expect(list.items.find((row) => row.entityId === itemB)).toBeUndefined();
    void activeA;
    void activeC;
    void purgedCode;
  }, 60_000);
});

describe('记录实体存在性（P2-7）', () => {
  it('实体进回收站后记录 disabledReason=entity_deleted（与硬删 entity_missing 区分）', async () => {
    const item = await createItem('记录回收站物品');
    const rendered = await context.renders.renderPng(context.scope, item.codeId, { scale: 2 });
    await context.prints.create(
      context.scope,
      { action: 'exported', variant: 'png_2x', items: [{ codeId: item.codeId, renderKey: rendered.renderKey }] },
      testMeta(),
    );
    await pool.query('UPDATE items SET deleted_at = now() WHERE id = $1', [item.id]);
    const list = await context.prints.list(context.scope, { range: 'all', limit: 10 });
    const record = list.items.find((row) => row.codeId === item.codeId);
    expect(record).toMatchObject({ canReprint: false, disabledReason: 'entity_deleted' });
    // 软删恢复后记录重新可重打。
    await pool.query('UPDATE items SET deleted_at = NULL WHERE id = $1', [item.id]);
    const restored = await context.prints.list(context.scope, { range: 'all', limit: 10 });
    expect(restored.items.find((row) => row.codeId === item.codeId)).toMatchObject({
      canReprint: true,
      disabledReason: null,
    });
  }, 60_000);
});

describe('渲染与批量预检', () => {
  it('单件渲染纯读（无记录），dryRun 三态与批量生成', async () => {
    const before = await pool.query<{ count: string }>('SELECT count(*)::text AS count FROM label_prints');
    const printable = await createItem('渲染物品');
    const retired = await createItem('渲染退役物品');
    await context.codes.retire(context.scope, retired.codeId, { reason: 'manual' }, testMeta());
    const png = await context.renders.renderPng(context.scope, printable.codeId, { scale: 2 });
    expect(png.contentType).toBe('image/png');
    expect(png.widthDots).toBe(320);
    expect(png.heightDots).toBe(240);
    expect(png.variant).toBe('png_2x');
    expect(png.renderKey).toMatch(/^[0-9a-f]{64}$/u);
    const pdf = await context.renders.renderPdf(context.scope, printable.codeId, {});
    expect(pdf.contentType).toBe('application/pdf');
    const after = await pool.query<{ count: string }>('SELECT count(*)::text AS count FROM label_prints');
    expect(after.rows[0]?.count).toBe(before.rows[0]?.count);

    const dryRun = await context.renders.batchPdf(context.scope, {
      codeIds: [printable.codeId, retired.codeId, randomUUID()].slice(0, 2),
      dryRun: true,
    });
    if (dryRun.kind !== 'preflight') throw new Error('期望预检结果');
    expect(dryRun.body.counts).toEqual({ printable: 1, needsAdjust: 0, skipped: 1 });
    expect(dryRun.body.items.map((item) => item.status)).toEqual(['printable', 'skipped']);
    expect(dryRun.body.items[1]?.reason).toBe('code_retired');

    await expect(
      context.renders.batchPdf(context.scope, { codeIds: [randomUUID()], dryRun: true }),
    ).rejects.toMatchObject({ code: 'CODE_NOT_FOUND' });

    const generated = await context.renders.batchPdf(context.scope, {
      codeIds: [printable.codeId],
      dryRun: false,
    });
    expect(generated.kind).toBe('pdf');
    if (generated.kind === 'pdf') {
      expect(generated.pageCount).toBe(1);
      expect(generated.renderKey).toMatch(/^[0-9a-f]{64}$/u);
    }
  });

  it('批量生成 422 聚合逐项保留各自错误码（P2-9：errors[].code）', async () => {
    const emptyNameId = randomUUID();
    await pool.query(
      `INSERT INTO items (id, family_id, name, quantity, unit) VALUES ($1, $2, '   ', 1, '件')`,
      [emptyNameId, context.family.familyId],
    );
    const emptyName = await context.codes.issue(context.scope, { entityType: 'item', entityId: emptyNameId }, testMeta());
    const containerId = await createContainer('批量错误盒');
    const container = await context.codes.list(context.scope, {
      entityType: 'container',
      entityId: containerId,
      limit: 1,
    });
    const containerCodeId = container.items[0]!.code!.id;
    const itemTemplate = await context.templates.resolve(context.family.familyId, 'item');

    const dryRun = await context.renders.batchPdf(context.scope, {
      codeIds: [emptyName.id, containerCodeId],
      templateId: itemTemplate.id,
      dryRun: true,
    });
    if (dryRun.kind !== 'preflight') throw new Error('期望预检结果');
    expect(dryRun.body.items.map((item) => item.status)).toEqual(['needsAdjust', 'needsAdjust']);
    expect(dryRun.body.items.map((item) => item.errors[0]?.code)).toEqual([
      'LABEL_FIELD_MISSING',
      'CODE_TYPE_MISMATCH',
    ]);

    // 生成端：整单 422 聚合不产出，且 errors[] 每项携带自己的错误码（不是统一首项码）。
    await expect(
      context.renders.batchPdf(context.scope, {
        codeIds: [emptyName.id, containerCodeId],
        templateId: itemTemplate.id,
        dryRun: false,
      }),
    ).rejects.toMatchObject({
      code: 'LABEL_FIELD_MISSING',
      extension: {
        errors: [
          { path: 'codeIds[0]', code: 'LABEL_FIELD_MISSING' },
          { path: 'codeIds[1]', code: 'CODE_TYPE_MISMATCH' },
        ],
      },
    });
  });

  it('name 为空的实体 dryRun 返回 needsAdjust(LABEL_FIELD_MISSING)', async () => {
    const itemId = randomUUID();
    await pool.query(
      `INSERT INTO items (id, family_id, name, quantity, unit) VALUES ($1, $2, '   ', 1, '件')`,
      [itemId, context.family.familyId],
    );
    const view = await context.codes.issue(context.scope, { entityType: 'item', entityId: itemId }, testMeta());
    const result = await context.renders.batchPdf(context.scope, { codeIds: [view.id], dryRun: true });
    if (result.kind !== 'preflight') throw new Error('期望预检结果');
    expect(result.body.items[0]?.status).toBe('needsAdjust');
    expect(result.body.items[0]?.errors[0]?.code).toBe('LABEL_FIELD_MISSING');
  });
});

describe('模板', () => {
  it('列表含系统+家庭；复制系统模板；设默认；删除默认回退系统解析', async () => {
    const listBefore = await context.templates.list(context.scope);
    expect(listBefore.items.filter((item) => item.system)).toHaveLength(2);

    const copied = await context.templates.create(
      context.scope,
      { kind: 'item', copyFromId: listBefore.items.find((item) => item.system && item.kind === 'item')!.id },
      testMeta(),
    );
    expect(copied.name).toContain('副本');
    expect(copied.familyId).toBe(context.family.familyId);
    await context.templates.setDefault(context.scope, copied.id, testMeta());
    const withDefault = await context.templates.list(context.scope);
    expect(withDefault.items.find((item) => item.id === copied.id)?.isDefault).toBe(true);

    const patched = await context.templates.patch(
      context.scope,
      copied.id,
      { name: '我的物品模板', spec: templateSpec({ size: { widthDots: 360, heightDots: 240 }, media: {
        presetId: 'media-45x30-gap',
        paper: 'gap',
        material: 'thermal',
        print: { widthMm: 45, heightMm: 30, widthCorrectionPermille: 0, heightCorrectionPermille: 0 },
        offsetDots: { x: 0, y: 0 },
        calibratedAt: null,
        note: '',
      } }) },
      testMeta(),
    );
    expect(patched.name).toBe('我的物品模板');
    expect(patched.spec.size.widthDots).toBe(360);

    const resolved = await context.templates.resolve(context.family.familyId, 'item');
    expect(resolved.id).toBe(copied.id);

    await context.templates.remove(context.scope, copied.id, testMeta());
    const fallback = await context.templates.resolve(context.family.familyId, 'item');
    expect(fallback.family_id).toBeNull();
    await expect(context.templates.remove(context.scope, copied.id, testMeta())).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  it('校准介质档案：±10% 内校准值可保存，指引由 permille 派生，渲染尺寸/字节不受影响（AC24 后端）', async () => {
    const item = await createItem('校准校验物品');
    const calibrated = templateSpec();
    calibrated.media = {
      ...calibrated.media,
      material: 'synthetic',
      print: { widthMm: 42, heightMm: 29.4, widthCorrectionPermille: 50, heightCorrectionPermille: -20 },
      calibratedAt: '2026-01-01T00:00:00Z',
      note: '首张测量修正',
    };
    const created = await context.templates.create(
      context.scope,
      { kind: 'item', name: '校准模板', spec: calibrated },
      testMeta(),
    );
    expect(created.spec.media.print).toMatchObject({
      widthMm: 42,
      heightMm: 29.4,
      widthCorrectionPermille: 50,
      heightCorrectionPermille: -20,
    });

    const calibratedRender = await context.renders.renderPng(context.scope, item.codeId, {
      scale: 1,
      templateId: created.id,
    });
    // 校准只影响指引数值，不改变渲染尺寸/字节/ renderKey。
    expect(calibratedRender.widthDots).toBe(320);
    expect(calibratedRender.heightDots).toBe(240);
    const defaultRender = await context.renders.renderPng(context.scope, item.codeId, { scale: 1 });
    expect(calibratedRender.renderKey).toBe(defaultRender.renderKey);
    expect(calibratedRender.bytes.equals(defaultRender.bytes)).toBe(true);

    // 打印宽高与 permille 派生值不一致 → 422 聚合（UI 必须把校准写入 permille 并派生宽高）。
    const inconsistent = templateSpec();
    inconsistent.media = {
      ...inconsistent.media,
      print: { widthMm: 40.4, heightMm: 30, widthCorrectionPermille: 0, heightCorrectionPermille: 0 },
    };
    await expect(
      context.templates.create(
        context.scope,
        { kind: 'item', name: '不一致打印宽高', spec: inconsistent },
        testMeta(),
      ),
    ).rejects.toMatchObject({
      code: 'LABEL_TEMPLATE_INVALID',
      extension: { errors: [{ path: 'spec.media.print.widthMm' }] },
    });
  }, 30_000);

  it('系统模板 403、同名冲突 422、minimal 槽位规则 422、kind 不可改', async () => {
    const list = await context.templates.list(context.scope);
    const system = list.items.find((item) => item.system && item.kind === 'item')!;
    await expect(context.templates.patch(context.scope, system.id, { name: '改名' }, testMeta())).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    const created = await context.templates.create(
      context.scope,
      { kind: 'item', name: '冲突模板', spec: templateSpec() },
      testMeta(),
    );
    await expect(
      context.templates.create(context.scope, { kind: 'item', name: '冲突模板', spec: templateSpec() }, testMeta()),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });

    const minimalInvalid = templateSpec({
      layout: 'minimal',
      size: { widthDots: 320, heightDots: 320 },
      fields: {
        name: { enabled: true, sizePt: 7, maxLines: 1, align: 'left' },
        location: { enabled: true, sizePt: 6, maxLines: 2, align: 'left' },
        meta: { enabled: false, sizePt: 5.5 },
        footer: { enabled: false, text: '', sizePt: 5.5 },
        separator: false,
      },
    });
    await expect(
      context.templates.create(context.scope, { kind: 'item', spec: minimalInvalid }, testMeta()),
    ).rejects.toMatchObject({ code: 'LABEL_TEMPLATE_INVALID' });

    // kind 由请求决定；patch 不接受 kind（共享 schema strict 会在 API 层拦，服务层以模板 kind 校验 spec）。
    await expect(
      context.templates.patch(context.scope, created.id, { spec: templateSpec({ kind: 'container' }) }, testMeta()),
    ).rejects.toMatchObject({ code: 'LABEL_TEMPLATE_INVALID' });
  }, 30_000);

  it('预览：返回 dataURL/warnings/previewKey，不同实体不串名，0 写', async () => {
    const itemA = await createItem('预览物品A');
    const itemB = await createItem('预览物品B');
    const before = await pool.query<{ count: string }>('SELECT count(*)::text AS count FROM label_prints');
    const previewA = await context.templates.preview(context.scope, { kind: 'item', sampleCodeId: itemA.codeId });
    const previewB = await context.templates.preview(context.scope, { kind: 'item', sampleCodeId: itemB.codeId });
    expect(previewA.previewDataUrl.startsWith('data:image/png;base64,')).toBe(true);
    expect(previewA.qrBoxDots).toBe(180);
    expect(previewA.previewKey).not.toBe(previewB.previewKey);
    // 介质不参与 previewKey：仅改校准值 key 不变。
    const spec = templateSpec();
    const withMedia = templateSpec();
    // 校准后 print 宽高 = 标称 × (1 + permille/1000)：40mm +20‰ → 40.8mm。
    withMedia.media = {
      ...withMedia.media,
      print: { ...withMedia.media.print, widthMm: 40.8, widthCorrectionPermille: 20 },
    };
    const p1 = await context.templates.preview(context.scope, { spec });
    const p2 = await context.templates.preview(context.scope, { spec: withMedia });
    expect(p1.previewKey).toBe(p2.previewKey);
    const after = await pool.query<{ count: string }>('SELECT count(*)::text AS count FROM label_prints');
    expect(after.rows[0]?.count).toBe(before.rows[0]?.count);
    // 截图要点：示例码不因类型豁免（真实码类型不符 422）。
    await expect(
      context.templates.preview(context.scope, { kind: 'container', sampleCodeId: itemA.codeId }),
    ).rejects.toMatchObject({ code: 'CODE_TYPE_MISMATCH' });
  });
});

describe('渲染键与字段快照口径', () => {
  it('renderKey 对同一输入稳定（服务端与夹具公式一致）', async () => {
    const item = await createItem('键稳定物品');
    const template = await context.templates.resolve(context.family.familyId, 'item');
    const entity = await context.entities.get(context.family.familyId, 'item', item.id);
    if (entity === null) throw new Error('实体缺失');
    const fields = entityFieldsSnapshot(entity, '标签测试家庭', template.spec, item.code);
    const expected = computeRenderKey({
      spec: template.spec,
      fields,
      payload: `https://guiwei.test/s/${item.code}`,
      variant: 'png_1x',
      rendererVersion: context.renderer.version,
      fontSha256: FAKE_FONT_SHA256,
    });
    const rendered = await context.renders.renderPng(context.scope, item.codeId, { scale: 1 });
    expect(rendered.renderKey).toBe(expected);
    void formatLabelCode;
  });
});
