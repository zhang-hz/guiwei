/**
 * 标签摘要、实体列表与打印记录集成测试（真实数据库 + 假渲染器）。
 *
 * 覆盖：summary 实体口径分桶与列表一致、printState 六值筛选、contentUpdated 叠加、游标分页；
 * 记录写入口 exported/shared/stuck 矩阵、renderKey 服务端重算（stale 409）、批量键、stuck 克隆与幂等；
 * 记录列表 total/时间范围；记录实体存在性 disabledReason。
 *
 * 依据：设计 §5.6–§5.8、§7.2 #3/#7–#18、§7.3、§10.5；AC9/AC12/AC13/AC22/AC23（实体与记录部分）。
 *
 * 边界：渲染、批量预检与模板用例见 label-render-templates.test.ts；共享夹具来自
 * ../support/label-summary-fixture。依赖方向：测试仅依赖后端服务/夹具与共享纯函数，不反向进入生产代码。
 */

import { randomUUID } from 'node:crypto';

import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { templateSpec, testMeta, type LabelTestContext } from '../support/label-fixtures';
import {
  closeLabelSummaryFixture,
  createLabelSummaryFixture,
  type LabelSummaryFixture,
} from '../support/label-summary-fixture';
import { computeBatchRenderKey } from '../../src/modules/labels/render-key';

let pool: Pool;
let context: LabelTestContext;
let fixture: LabelSummaryFixture;

beforeAll(async () => {
  fixture = await createLabelSummaryFixture();
  pool = fixture.pool;
  context = fixture.context;
});

afterAll(async () => {
  await closeLabelSummaryFixture(fixture);
});

describe('打印记录写入口', () => {
  it('导出记录：服务端重算 renderKey 一致才写入；过期键 409 且不写', async () => {
    const item = await fixture.createItem('记录导出物品');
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

    const { renderKey } = await fixture.renderKeyOf(item.codeId);
    const result = await context.prints.create(
      context.scope,
      { action: 'exported', variant: 'png_2x', items: [{ codeId: item.codeId, renderKey }] },
      testMeta(),
    );
    expect(result.idempotent).toBe(false);
    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({ action: 'exported', variant: 'png_2x', codeId: item.codeId });
    expect(result.items[0]?.canReprint).toBe(true);
    const row = await fixture.entityRow('item', item.id);
    expect(row.printState).toBe('exported');
  });

  it('stuck：克隆最近导出记录；重复 stuck 幂等 200；无导出 422', async () => {
    const item = await fixture.createItem('贴好物品');
    await expect(
      context.prints.create(context.scope, { action: 'stuck', items: [{ codeId: item.codeId }] }, testMeta()),
    ).rejects.toMatchObject({ code: 'LABEL_EXPORT_REQUIRED' });

    const { renderKey } = await fixture.renderKeyOf(item.codeId);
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
    expect((await fixture.entityRow('item', item.id)).printState).toBe('stuck');

    const repeat = await context.prints.create(
      context.scope,
      { action: 'stuck', items: [{ codeId: item.codeId }] },
      testMeta(),
    );
    expect(repeat.idempotent).toBe(true);
    expect(repeat.items[0]?.id).toBe(stuck.items[0]?.id);
  });

  it('共享标签 PDF：shared + label_pdf 逐码写入；shared 其它 items 变体仍拒绝', async () => {
    const item = await fixture.createItem('共享标签 PDF 物品');
    const pdf = await context.renders.renderPdf(context.scope, item.codeId, {});
    const shared = await context.prints.create(
      context.scope,
      {
        action: 'shared',
        variant: 'label_pdf',
        items: [{ codeId: item.codeId, renderKey: pdf.renderKey }],
      },
      testMeta(),
    );
    expect(shared.idempotent).toBe(false);
    expect(shared.items[0]).toMatchObject({
      action: 'shared',
      variant: 'label_pdf',
      renderKey: pdf.renderKey,
    });
    expect((await fixture.entityRow('item', item.id)).printState).toBe('exported');

    // 逐码 exported + label_pdf 与 shared + label_pdf 同键，保持既有导出规则。
    const exported = await context.prints.create(
      context.scope,
      {
        action: 'exported',
        variant: 'label_pdf',
        items: [{ codeId: item.codeId, renderKey: pdf.renderKey }],
      },
      testMeta(),
    );
    expect(exported.items[0]).toMatchObject({ action: 'exported', variant: 'label_pdf' });

    // shared 逐码仍不接受 png_1x；矩阵在渲染键重算前拒绝，不落记录。
    const before = await pool.query<{ count: string }>('SELECT count(*)::text AS count FROM label_prints');
    await expect(
      context.prints.create(
        context.scope,
        {
          action: 'shared',
          variant: 'png_1x',
          items: [{ codeId: item.codeId, renderKey: pdf.renderKey }],
        },
        testMeta(),
      ),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    const after = await pool.query<{ count: string }>('SELECT count(*)::text AS count FROM label_prints');
    expect(after.rows[0]?.count).toBe(before.rows[0]?.count);
  });

  it('批量 PDF：codeIds 模式用批量键（逐码 key 经服务端重算）；动作/变体矩阵不符 422', async () => {
    const first = await fixture.createItem('批量物品一');
    const second = await fixture.createItem('批量物品二');
    const template = await context.templates.resolve(context.family.familyId, 'item');
    const perCode = [] as { codeId: string; renderKey: string }[];
    for (const item of [first, second]) {
      // 批量键的逐码键与批量端点逐页键同口径（png_1x）。
      const { renderKey } = await fixture.renderKeyOf(item.codeId, 1);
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

    // 同一批量端点显式使用保留的 60×40 系统模板：尺寸/模板快照按 60×40 写入。
    const system60 = (await context.templates.list(context.scope)).items.find(
      (entry) => entry.system && entry.name === 'item-standard-60x40',
    )!;
    const perCode60: { codeId: string; renderKey: string }[] = [];
    for (const item of [first, second]) {
      const rendered = await context.renders.renderPng(context.scope, item.codeId, {
        scale: 1,
        templateId: system60.id,
      });
      perCode60.push({ codeId: item.codeId, renderKey: rendered.renderKey });
    }
    const batchKey60 = computeBatchRenderKey({
      templateId: system60.id,
      widthDots: 480,
      heightDots: 320,
      rendererVersion: context.renderer.version,
      fontSha256: context.renderer.fontSha256,
      items: perCode60,
    });
    const result60 = await context.prints.create(
      context.scope,
      {
        action: 'exported',
        variant: 'batch_pdf',
        templateId: system60.id,
        codeIds: [first.codeId, second.codeId],
        renderKey: batchKey60,
      },
      testMeta(),
    );
    expect(result60.items).toHaveLength(2);
    expect(
      result60.items.every(
        (row) =>
          row.variant === 'batch_pdf' &&
          row.templateNameSnapshot === 'item-standard-60x40' &&
          row.widthDots === 480 &&
          row.heightDots === 320,
      ),
    ).toBe(true);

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
    const item = await fixture.createItem('显式模板物品');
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
          fields: {
            name: { enabled: true, sizePt: 8, maxLines: 3, align: 'left' },
            location: { enabled: true, sizePt: 6.5, maxLines: 2, align: 'left' },
            meta: { enabled: false, sizePt: 5.5 },
            footer: { enabled: false, text: '', sizePt: 5.5 },
            separator: false,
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
    expect(written.items[0]?.widthDots).toBe(480);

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
    const item = await fixture.createItem('退役记录物品');
    await context.codes.retire(context.scope, item.codeId, { reason: 'manual' }, testMeta());
    await expect(
      context.prints.create(
        context.scope,
        { action: 'exported', variant: 'png_1x', items: [{ codeId: item.codeId, renderKey: 'a'.repeat(64) }] },
        testMeta(),
      ),
    ).rejects.toMatchObject({ code: 'CODE_RETIRED' });
  });

  it('40×30 默认与 60×40 显式模板都可写记录、贴好并保留尺寸/模板快照', async () => {
    const templates = (await context.templates.list(context.scope)).items;
    const system60 = templates.find((template) => template.system && template.name === 'item-standard-60x40')!;
    const item40 = await fixture.createItem('默认 40×30 物品');
    const rendered40 = await context.renders.renderPng(context.scope, item40.codeId, { scale: 2 });
    expect(rendered40.widthDots).toBe(320);
    expect(rendered40.heightDots).toBe(240);
    const written40 = await context.prints.create(
      context.scope,
      {
        action: 'exported',
        variant: 'png_2x',
        items: [{ codeId: item40.codeId, renderKey: rendered40.renderKey }],
      },
      testMeta(),
    );
    expect(written40.items[0]).toMatchObject({
      templateNameSnapshot: 'item-standard-40x30',
      widthDots: 320,
      heightDots: 240,
    });
    expect(written40.items[0]?.templateSnapshot.size).toEqual({ widthDots: 320, heightDots: 240 });
    expect(written40.items[0]?.templateSnapshot.media.presetId).toBe('media-40x30-gap');
    const stuck40 = await context.prints.create(
      context.scope,
      { action: 'stuck', items: [{ codeId: item40.codeId }] },
      testMeta(),
    );
    expect(stuck40.idempotent).toBe(false);
    expect(stuck40.items[0]).toMatchObject({
      action: 'stuck',
      templateNameSnapshot: 'item-standard-40x30',
      widthDots: 320,
      heightDots: 240,
    });

    const item60 = await fixture.createItem('显式 60×40 物品');
    const rendered60 = await context.renders.renderPng(context.scope, item60.codeId, {
      scale: 2,
      templateId: system60.id,
    });
    expect(rendered60.widthDots).toBe(480);
    expect(rendered60.heightDots).toBe(320);
    const written60 = await context.prints.create(
      context.scope,
      {
        action: 'exported',
        variant: 'png_2x',
        templateId: system60.id,
        items: [{ codeId: item60.codeId, renderKey: rendered60.renderKey }],
      },
      testMeta(),
    );
    expect(written60.items[0]).toMatchObject({
      templateNameSnapshot: 'item-standard-60x40',
      widthDots: 480,
      heightDots: 320,
    });
    expect(written60.items[0]?.templateSnapshot.size).toEqual({ widthDots: 480, heightDots: 320 });
    expect(written60.items[0]?.templateSnapshot.media.presetId).toBe('media-60x40-gap');
    const stuck60 = await context.prints.create(
      context.scope,
      { action: 'stuck', items: [{ codeId: item60.codeId }] },
      testMeta(),
    );
    expect(stuck60.items[0]).toMatchObject({
      action: 'stuck',
      widthDots: 480,
      heightDots: 320,
    });
  });
});

describe('记录列表', () => {
  it('默认只列导出/分享、total 与筛选/时间范围', async () => {
    const item = await fixture.createItem('记录列表物品');
    const { renderKey } = await fixture.renderKeyOf(item.codeId);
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
    for (let index = 0; index < 5; index += 1) items.push(await fixture.createItem(`分页记录物品${index}`));
    const template = await context.templates.resolve(context.family.familyId, 'item');
    const perCode = [] as { codeId: string; renderKey: string }[];
    for (const item of items) perCode.push({ codeId: item.codeId, renderKey: (await fixture.renderKeyOf(item.codeId, 1)).renderKey });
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
    const softDeleted = await fixture.createItem('回收站物品');
    await pool.query('UPDATE items SET deleted_at = now() WHERE id = $1', [softDeleted.id]);
    const page = await context.codes.list(context.scope, { entityType: 'item', entityId: softDeleted.id, limit: 1 });
    const row = page.items[0]!;
    expect(row.entityDeleted).toBe(true);
    expect(row.code?.state).toBe('active');
    expect(row.printState).toBe('unprinted');
    // 未软删实体标记为 false。
    const normalItem = await fixture.createItem('正常物品');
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
    const item = await fixture.createItem('记录回收站物品');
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
