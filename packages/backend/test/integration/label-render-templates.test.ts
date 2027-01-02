/**
 * 标签渲染、批量预检与模板集成测试（真实数据库 + 假渲染器）。
 *
 * 覆盖：渲染 dryRun 三态与生成、批量错误聚合（errors[].code）、空名称预检；模板系统默认、
 * 复制/设默认/删除回退、校准介质档案、权限与校验、预览与键；renderKey 与字段快照口径一致。
 *
 * 依据：设计 §5.6–§5.8、§7.2 #3/#7–#18、§7.3、§10.5；AC9/AC12/AC13/AC22/AC23（渲染与模板部分）。
 *
 * 边界：摘要、实体列表与打印记录用例见 label-summary-records.test.ts；共享夹具来自
 * ../support/label-summary-fixture。依赖方向：测试仅依赖后端服务/夹具与共享纯函数，不反向进入生产代码。
 */

import { randomUUID } from 'node:crypto';

import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { formatLabelCode } from '@guiwei/shared';

import {
  FAKE_FONT_SHA256,
  templateSpec,
  templateSpec40,
  testMeta,
  type LabelTestContext,
} from '../support/label-fixtures';
import {
  closeLabelSummaryFixture,
  createLabelSummaryFixture,
  type LabelSummaryFixture,
} from '../support/label-summary-fixture';
import { computeRenderKey } from '../../src/modules/labels/render-key';
import { entityFieldsSnapshot } from '../../src/modules/labels/snapshot';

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

describe('渲染与批量预检', () => {
  it('单件渲染纯读（无记录），dryRun 三态与批量生成', async () => {
    const before = await pool.query<{ count: string }>('SELECT count(*)::text AS count FROM label_prints');
    const printable = await fixture.createItem('渲染物品');
    const retired = await fixture.createItem('渲染退役物品');
    await context.codes.retire(context.scope, retired.codeId, { reason: 'manual' }, testMeta());
    const png = await context.renders.renderPng(context.scope, printable.codeId, { scale: 2 });
    expect(png.contentType).toBe('image/png');
    expect(png.widthDots).toBe(320);
    expect(png.heightDots).toBe(240);
    expect(png.variant).toBe('png_2x');
    expect(png.renderKey).toMatch(/^[0-9a-f]{64}$/u);
    // 显式选择保留的 60×40 系统模板：输出仍为 480×320 dots。
    const system60 = (await context.templates.list(context.scope)).items.find(
      (item) => item.system && item.name === 'item-standard-60x40',
    )!;
    const png60 = await context.renders.renderPng(context.scope, printable.codeId, {
      scale: 2,
      templateId: system60.id,
    });
    expect(png60.widthDots).toBe(480);
    expect(png60.heightDots).toBe(320);
    const pdf = await context.renders.renderPdf(context.scope, printable.codeId, {});
    expect(pdf.contentType).toBe('application/pdf');
    expect(pdf.widthDots).toBe(320);
    expect(pdf.heightDots).toBe(240);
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
      expect(generated.widthDots).toBe(320);
      expect(generated.heightDots).toBe(240);
      expect(generated.renderKey).toMatch(/^[0-9a-f]{64}$/u);
    }
    const generated60 = await context.renders.batchPdf(context.scope, {
      codeIds: [printable.codeId],
      templateId: system60.id,
      dryRun: false,
    });
    expect(generated60.kind).toBe('pdf');
    if (generated60.kind === 'pdf') {
      expect(generated60.pageCount).toBe(1);
      expect(generated60.widthDots).toBe(480);
      expect(generated60.heightDots).toBe(320);
    }
  });

  it('批量生成 422 聚合逐项保留各自错误码（P2-9：errors[].code）', async () => {
    const emptyNameId = randomUUID();
    await pool.query(
      `INSERT INTO items (id, family_id, name, quantity, unit) VALUES ($1, $2, '   ', 1, '件')`,
      [emptyNameId, context.family.familyId],
    );
    const emptyName = await context.codes.issue(context.scope, { entityType: 'item', entityId: emptyNameId }, testMeta());
    const containerId = await fixture.createContainer('批量错误盒');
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
  it('系统模板 4 套：每 kind 的 40×30 与 60×40；名称 8pt/4 行、位置 6.5pt、container meta 开启(item 关闭)', async () => {
    const list = await context.templates.list(context.scope);
    const systemTemplates = list.items.filter((item) => item.system);
    expect(systemTemplates).toHaveLength(4);
    expect(systemTemplates.map((item) => item.name).sort()).toEqual([
      'container-standard-40x30',
      'container-standard-60x40',
      'item-standard-40x30',
      'item-standard-60x40',
    ]);
    for (const template of systemTemplates) {
      const is40 = template.name.endsWith('-40x30');
      expect(template.spec.size).toEqual(
        is40 ? { widthDots: 320, heightDots: 240 } : { widthDots: 480, heightDots: 320 },
      );
      expect(template.spec.media.presetId).toBe(is40 ? 'media-40x30-gap' : 'media-60x40-gap');
      expect(template.spec.media.print).toMatchObject(
        is40 ? { widthMm: 40, heightMm: 30 } : { widthMm: 60, heightMm: 40 },
      );
      expect(template.spec.fields.name).toMatchObject({ sizePt: 8, maxLines: 4 });
      expect(template.spec.fields.location).toMatchObject({ sizePt: 6.5, maxLines: 2 });
      expect(template.spec.fields.meta.enabled).toBe(template.kind === 'container');
      expect(template.isDefault).toBe(false);
      expect(template.system).toBe(true);
    }
  });

  it('列表含系统+家庭；复制系统模板；设默认；删除默认回退系统解析', async () => {
    const listBefore = await context.templates.list(context.scope);
    expect(listBefore.items.filter((item) => item.system)).toHaveLength(4);

    const copied = await context.templates.create(
      context.scope,
      {
        kind: 'item',
        copyFromId: listBefore.items.find((item) => item.system && item.name === 'item-standard-40x30')!.id,
      },
      testMeta(),
    );
    expect(copied.name).toContain('副本');
    expect(copied.familyId).toBe(context.family.familyId);
    expect(copied.spec.size).toEqual({ widthDots: 320, heightDots: 240 });
    expect(copied.spec.media.presetId).toBe('media-40x30-gap');
    await context.templates.setDefault(context.scope, copied.id, testMeta());
    const withDefault = await context.templates.list(context.scope);
    expect(withDefault.items.find((item) => item.id === copied.id)?.isDefault).toBe(true);

    const patched = await context.templates.patch(
      context.scope,
      copied.id,
      {
        name: '我的物品模板',
        spec: templateSpec40({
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
    expect(patched.name).toBe('我的物品模板');
    expect(patched.spec.fields.name.maxLines).toBe(3);

    const resolved = await context.templates.resolve(context.family.familyId, 'item');
    expect(resolved.id).toBe(copied.id);

    await context.templates.remove(context.scope, copied.id, testMeta());
    const fallback = await context.templates.resolve(context.family.familyId, 'item');
    expect(fallback.family_id).toBeNull();
    expect(fallback.name).toBe('item-standard-40x30');
    expect(fallback.spec.size).toEqual({ widthDots: 320, heightDots: 240 });
    await expect(context.templates.remove(context.scope, copied.id, testMeta())).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  it('复制 60×40 系统模板保留 60×40；家庭 60×40 默认优先于 40×30 系统默认', async () => {
    const list = await context.templates.list(context.scope);
    const system60 = list.items.find((item) => item.system && item.name === 'item-standard-60x40')!;
    const copied = await context.templates.create(
      context.scope,
      { kind: 'item', name: '我的 60×40 模板', copyFromId: system60.id },
      testMeta(),
    );
    expect(copied.spec.size).toEqual({ widthDots: 480, heightDots: 320 });
    expect(copied.spec.media.presetId).toBe('media-60x40-gap');
    await context.templates.setDefault(context.scope, copied.id, testMeta());

    const resolved = await context.templates.resolve(context.family.familyId, 'item');
    expect(resolved.id).toBe(copied.id);
    expect(resolved.spec.size).toEqual({ widthDots: 480, heightDots: 320 });
    const preview = await context.templates.preview(context.scope, { kind: 'item' });
    expect(preview.widthDots).toBe(480);
    expect(preview.heightDots).toBe(320);
    expect(preview.qrBoxDots).toBe(205);

    await context.templates.remove(context.scope, copied.id, testMeta());
    const fallback = await context.templates.resolve(context.family.familyId, 'item');
    expect(fallback.name).toBe('item-standard-40x30');
    expect(fallback.spec.size).toEqual({ widthDots: 320, heightDots: 240 });
  });

  it('校准介质档案：±10% 内校准值可保存，指引由 permille 派生，渲染尺寸/字节不受影响（AC24 后端）', async () => {
    const item = await fixture.createItem('校准校验物品');
    const calibrated = templateSpec();
    calibrated.media = {
      ...calibrated.media,
      material: 'synthetic',
      print: { widthMm: 63, heightMm: 39.2, widthCorrectionPermille: 50, heightCorrectionPermille: -20 },
      calibratedAt: '2026-01-01T00:00:00Z',
      note: '首张测量修正',
    };
    const created = await context.templates.create(
      context.scope,
      { kind: 'item', name: '校准模板', spec: calibrated },
      testMeta(),
    );
    expect(created.spec.media.print).toMatchObject({
      widthMm: 63,
      heightMm: 39.2,
      widthCorrectionPermille: 50,
      heightCorrectionPermille: -20,
    });

    const calibratedRender = await context.renders.renderPng(context.scope, item.codeId, {
      scale: 1,
      templateId: created.id,
    });
    // 校准只影响指引数值，不改变渲染尺寸/字节/ renderKey。
    expect(calibratedRender.widthDots).toBe(480);
    expect(calibratedRender.heightDots).toBe(320);
    const system60 = (await context.templates.list(context.scope)).items.find(
      (template) => template.system && template.name === 'item-standard-60x40',
    )!;
    const defaultRender = await context.renders.renderPng(context.scope, item.codeId, {
      scale: 1,
      templateId: system60.id,
    });
    expect(calibratedRender.renderKey).toBe(defaultRender.renderKey);
    expect(calibratedRender.bytes.equals(defaultRender.bytes)).toBe(true);

    // 打印宽高与 permille 派生值不一致 → 422 聚合（UI 必须把校准写入 permille 并派生宽高）。
    const inconsistent = templateSpec();
    inconsistent.media = {
      ...inconsistent.media,
      print: { widthMm: 60.4, heightMm: 40, widthCorrectionPermille: 0, heightCorrectionPermille: 0 },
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
    const itemA = await fixture.createItem('预览物品A');
    const itemB = await fixture.createItem('预览物品B');
    const before = await pool.query<{ count: string }>('SELECT count(*)::text AS count FROM label_prints');
    const previewA = await context.templates.preview(context.scope, { kind: 'item', sampleCodeId: itemA.codeId });
    expect(context.renderer.renderCalls.at(-1)?.variant).toBe('png_2x');
    const previewB = await context.templates.preview(context.scope, { kind: 'item', sampleCodeId: itemB.codeId });
    expect(previewA.previewDataUrl.startsWith('data:image/png;base64,')).toBe(true);
    // 无家庭默认时系统默认为 40×30（QR 盒 123）。
    expect(previewA.qrBoxDots).toBe(123);
    expect(context.renderer.renderCalls.at(-1)?.spec.size).toEqual({ widthDots: 320, heightDots: 240 });
    expect(previewA.previewKey).not.toBe(previewB.previewKey);
    // 介质不参与 previewKey：仅改校准值 key 不变。
    const spec = templateSpec();
    const withMedia = templateSpec();
    // 校准后 print 宽高 = 标称 × (1 + permille/1000)：60mm +20‰ → 61.2mm。
    withMedia.media = {
      ...withMedia.media,
      print: { ...withMedia.media.print, widthMm: 61.2, widthCorrectionPermille: 20 },
    };
    const p1 = await context.templates.preview(context.scope, { spec });
    const p2 = await context.templates.preview(context.scope, { spec: withMedia });
    expect(p1.previewKey).toBe(p2.previewKey);
    // 显式 60×40 模板预览仍是 60×40 画布与 205dots QR 盒。
    expect(p1.qrBoxDots).toBe(205);
    const after = await pool.query<{ count: string }>('SELECT count(*)::text AS count FROM label_prints');
    expect(after.rows[0]?.count).toBe(before.rows[0]?.count);
    // 截图要点：示例码不因类型豁免（真实码类型不符 422）。
    await expect(
      context.templates.preview(context.scope, { kind: 'container', sampleCodeId: itemA.codeId }),
    ).rejects.toMatchObject({ code: 'CODE_TYPE_MISMATCH' });
  });

  it('容器预览样例带已知颜色：meta 显示中文色名', async () => {
    const preview = await context.templates.preview(context.scope, { kind: 'container' });
    expect(preview.qrBoxDots).toBe(123);
    expect(preview.widthDots).toBe(320);
    expect(preview.heightDots).toBe(240);
    expect(context.renderer.renderCalls.at(-1)?.fields.meta).toBe('浅咖');
  });
});

describe('渲染键与字段快照口径', () => {
  it('renderKey 对同一输入稳定（服务端与夹具公式一致）', async () => {
    const item = await fixture.createItem('键稳定物品');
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
