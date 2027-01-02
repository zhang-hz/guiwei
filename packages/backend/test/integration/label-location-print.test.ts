/**
 * 位置打印选项集成测试（真实数据库 + 假渲染器）。
 *
 * 覆盖：items/spaces label-reader 的容器祖先链读取、四模式完整/相对路径、locationShort 不变、
 * 模板真实样本预览与示例预览的模式差异、PNG/PDF/批量预检/批量 PDF/打印记录的 renderKey 与模式一致性、
 * 覆盖模式打印后的 contentUpdated 不误报、off 模式不把位置纳入缺字预检。
 *
 * 边界：不覆盖 UI；渲染像素与字体覆盖由标签渲染域自测，本例只验证服务层把同一模式贯穿
 * 字段快照、字形输入、键与记录重算。
 */

import { randomUUID } from 'node:crypto';

import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { formatCodeQrPayload } from '@guiwei/shared';

import { createLabelFamilyReader } from '../../src/modules/authFamily/family-label-reader';
import { locationShortOf, type LabelEntityRow } from '../../src/modules/labels/entity-port';
import { computeRenderKey } from '../../src/modules/labels/render-key';
import { RenderService } from '../../src/modules/labels/render-service';
import { entityFieldsSnapshot } from '../../src/modules/labels/snapshot';
import { TemplateService } from '../../src/modules/labels/template-service';
import type { TemplateRow } from '../../src/modules/labels/template-repository';
import { TEST_PUBLIC_ORIGIN, testMeta } from '../support/label-fixtures';
import {
  closeLabelSummaryFixture,
  createLabelSummaryFixture,
  type LabelSummaryFixture,
} from '../support/label-summary-fixture';

const FAMILY_NAME = '测试家庭';

let pool: Pool;
let fixture: LabelSummaryFixture;

beforeAll(async () => {
  fixture = await createLabelSummaryFixture();
  pool = fixture.pool;
});

afterAll(async () => {
  await closeLabelSummaryFixture(fixture);
});

/** 生成唯一请求元信息。 */
function meta(): { requestId: string } {
  return testMeta(`label-location-${randomUUID()}`);
}

/** 创建短名房间/柜体并返回首个格位 key。 */
async function createCell(roomName: string, cabinetName: string): Promise<string> {
  const room = (await fixture.context.spaces.createRoom(
    fixture.context.scope,
    { name: roomName },
    meta(),
  )) as { room: { id: string } };
  const cabinet = (await fixture.context.spaces.createCabinet(
    fixture.context.scope,
    { roomId: room.room.id, name: cabinetName, template: 'bookshelf' } as never,
    meta(),
  )) as { cabinet: { id: string } };
  const scene = (await fixture.context.scenes.getScene(
    fixture.context.scope,
    cabinet.cabinet.id,
    'full',
  )) as unknown as { body: { cells: Array<{ key: string }> } };
  const key = scene.body.cells[0]?.key;
  if (key === undefined) throw new Error('格位夹具缺失');
  return key;
}

/** 在格位创建顶层盒或子盒。 */
async function createBox(
  cellKey: string,
  name: string,
  parentContainerId?: string,
): Promise<{ id: string; version: number }> {
  const created = (await fixture.context.containers.createInCell(
    fixture.context.scope,
    cellKey,
    {
      kind: parentContainerId === undefined ? 'box' : 'divider',
      name,
      ...(parentContainerId === undefined ? {} : { parentContainerId }),
    } as never,
    meta(),
  )) as { container: { id: string; version: number } };
  return created.container;
}

/** 创建物品并返回 id。 */
async function createItem(placement: Record<string, unknown>, name: string): Promise<string> {
  const created = (await fixture.context.items.create(
    fixture.context.scope,
    { name, quantity: 1, placement } as never,
    meta(),
  )) as { item: { id: string } };
  return created.item.id;
}

/** 读取实体投影。 */
async function entityOf(entityType: 'item' | 'container', entityId: string): Promise<LabelEntityRow> {
  const entity = await fixture.context.entities.get(fixture.context.family.familyId, entityType, entityId);
  if (entity === null) throw new Error('实体投影缺失');
  return entity;
}

/** 读取实体当前码（id 与码串）。 */
async function codeOf(
  entityType: 'item' | 'container',
  entityId: string,
): Promise<{ codeId: string; code: string }> {
  const row = await fixture.entityRow(entityType, entityId);
  if (row.code === null) throw new Error('夹具发码失败');
  return { codeId: row.code.id, code: row.code.code };
}

/** 标签快照内分隔符收紧后的位置前缀。 */
function locationPrefix(entity: LabelEntityRow): string {
  return [entity.roomName, entity.cabinetName, entity.cellLabel]
    .filter((part): part is string => part !== null && part.length > 0)
    .map((part) => part.replaceAll(' · ', '·'))
    .join('·');
}

/** 物品在格位、顶层盒、子盒的实体投影与四模式路径。 */
async function createPlacementScenario(): Promise<{
  itemTemplate: TemplateRow;
  topBoxId: string;
  childBoxId: string;
  itemCellId: string;
  itemTopId: string;
  itemChildId: string;
  pendingItemId: string;
  pendingContainerId: string;
}> {
  const cellKey = await createCell('书房', '柜子');
  const topBox = await createBox(cellKey, '收纳盒');
  const childBox = await createBox(cellKey, '子盒', topBox.id);
  const itemCellId = await createItem({ cellKey }, '格位物品');
  const itemTopId = await createItem({ containerId: topBox.id }, '顶层盒物品');
  const itemChildId = await createItem({ containerId: childBox.id }, '子盒物品');
  const pendingItemId = await createItem({ inbox: true }, '待归位物品');
  const pendingContainer = await createBox(cellKey, '待归位盒');
  await fixture.context.containers.move(
    fixture.context.scope,
    pendingContainer.id,
    { to: { inbox: true } },
    pendingContainer.version,
    meta(),
  );
  const itemTemplate = await fixture.context.templates.resolve(fixture.context.family.familyId, 'item');
  return {
    itemTemplate,
    topBoxId: topBox.id,
    childBoxId: childBox.id,
    itemCellId,
    itemTopId,
    itemChildId,
    pendingItemId,
    pendingContainerId: pendingContainer.id,
  };
}

describe('标签位置投影与四模式路径（真实数据库）', () => {
  it('物品/收纳盒读取完整祖先链；locationShort 保持原写法', async () => {
    const scenario = await createPlacementScenario();
    const { itemTemplate } = scenario;
    const childItem = await entityOf('item', scenario.itemChildId);
    const childItemCode = await codeOf('item', scenario.itemChildId);

    expect(childItem.containerChain).toEqual(['收纳盒', '子盒']);
    expect(childItem.containerName).toBe('子盒');
    expect(locationShortOf(childItem)).toBe(`书房 · 柜子 · 子盒`);

    const childPrefix = locationPrefix(childItem);
    expect(
      entityFieldsSnapshot(childItem, FAMILY_NAME, itemTemplate.spec, childItemCode.code, 'auto').location,
    ).toBe('收纳盒·子盒');
    expect(
      entityFieldsSnapshot(childItem, FAMILY_NAME, itemTemplate.spec, childItemCode.code, 'relative').location,
    ).toBe('收纳盒·子盒');
    expect(
      entityFieldsSnapshot(childItem, FAMILY_NAME, itemTemplate.spec, childItemCode.code, 'full').location,
    ).toBe(`${childPrefix}·收纳盒·子盒`);
    expect(
      entityFieldsSnapshot(childItem, FAMILY_NAME, itemTemplate.spec, childItemCode.code, 'off').location,
    ).toBeNull();

    const topItem = await entityOf('item', scenario.itemTopId);
    const topItemCode = await codeOf('item', scenario.itemTopId);
    expect(topItem.containerChain).toEqual(['收纳盒']);
    expect(
      entityFieldsSnapshot(topItem, FAMILY_NAME, itemTemplate.spec, topItemCode.code, 'auto').location,
    ).toBe('收纳盒');
    expect(
      entityFieldsSnapshot(topItem, FAMILY_NAME, itemTemplate.spec, topItemCode.code, 'full').location,
    ).toBe(`${locationPrefix(topItem)}·收纳盒`);

    const cellItem = await entityOf('item', scenario.itemCellId);
    const cellItemCode = await codeOf('item', scenario.itemCellId);
    expect(cellItem.containerChain).toEqual([]);
    expect(
      entityFieldsSnapshot(cellItem, FAMILY_NAME, itemTemplate.spec, cellItemCode.code, 'auto').location,
    ).toBeNull();
    expect(
      entityFieldsSnapshot(cellItem, FAMILY_NAME, itemTemplate.spec, cellItemCode.code, 'full').location,
    ).toBe(locationPrefix(cellItem));
    expect(locationShortOf(cellItem)).toBe(`书房 · 柜子 · ${cellItem.cellLabel}`);

    const childContainer = await entityOf('container', scenario.childBoxId);
    const childContainerCode = await codeOf('container', scenario.childBoxId);
    const containerTemplate = await fixture.context.templates.resolve(
      fixture.context.family.familyId,
      'container',
    );
    expect(childContainer.containerChain).toEqual(['收纳盒']);
    expect(
      entityFieldsSnapshot(childContainer, FAMILY_NAME, containerTemplate.spec, childContainerCode.code, 'auto')
        .location,
    ).toBe('收纳盒');
    expect(
      entityFieldsSnapshot(childContainer, FAMILY_NAME, containerTemplate.spec, childContainerCode.code, 'full')
        .location,
    ).toBe(`${locationPrefix(childContainer)}·收纳盒`);
    expect(locationShortOf(childContainer)).toBe(`书房 · 柜子 · ${childContainer.cellLabel}`);

    const topContainer = await entityOf('container', scenario.topBoxId);
    const topContainerCode = await codeOf('container', scenario.topBoxId);
    expect(topContainer.containerChain).toEqual([]);
    expect(
      entityFieldsSnapshot(topContainer, FAMILY_NAME, containerTemplate.spec, topContainerCode.code, 'auto')
        .location,
    ).toBe(locationPrefix(topContainer));

    const pendingItem = await entityOf('item', scenario.pendingItemId);
    const pendingItemCode = await codeOf('item', scenario.pendingItemId);
    expect(pendingItem.cellLabel).toBeNull();
    expect(
      entityFieldsSnapshot(pendingItem, FAMILY_NAME, itemTemplate.spec, pendingItemCode.code, 'auto').location,
    ).toBeNull();
    expect(
      entityFieldsSnapshot(pendingItem, FAMILY_NAME, itemTemplate.spec, pendingItemCode.code, 'full').location,
    ).toBeNull();
    expect(locationShortOf(pendingItem)).toBeNull();

    const pendingContainer = await entityOf('container', scenario.pendingContainerId);
    const pendingContainerCode = await codeOf('container', scenario.pendingContainerId);
    expect(pendingContainer.cellLabel).toBeNull();
    expect(
      entityFieldsSnapshot(
        pendingContainer,
        FAMILY_NAME,
        containerTemplate.spec,
        pendingContainerCode.code,
        'auto',
      ).location,
    ).toBeNull();
    expect(locationShortOf(pendingContainer)).toBeNull();
  });
});

describe('模板预览与位置模式', () => {
  it('真实样本按模式生成；无样本示例预览忽略位置模式', async () => {
    const cellKey = await createCell('书房', '柜子');
    const box = await createBox(cellKey, '预览盒');
    const boxedItemId = await createItem({ containerId: box.id }, '预览物品');
    const boxedCode = await codeOf('item', boxedItemId);
    const pendingItemId = await createItem({ inbox: true }, '预览待归位');
    const pendingCode = await codeOf('item', pendingItemId);
    const hiddenLocation = (warnings: readonly { code: string; field?: string }[]): boolean =>
      warnings.some((warning) => warning.code === 'LABEL_TEXT_HIDDEN' && warning.field === 'location');

    const boxedAuto = await fixture.context.templates.preview(fixture.context.scope, {
      kind: 'item',
      sampleCodeId: boxedCode.codeId,
    });
    const boxedRelative = await fixture.context.templates.preview(fixture.context.scope, {
      kind: 'item',
      sampleCodeId: boxedCode.codeId,
      locationPrint: 'relative',
    });
    const boxedFull = await fixture.context.templates.preview(fixture.context.scope, {
      kind: 'item',
      sampleCodeId: boxedCode.codeId,
      locationPrint: 'full',
    });
    const boxedOff = await fixture.context.templates.preview(fixture.context.scope, {
      kind: 'item',
      sampleCodeId: boxedCode.codeId,
      locationPrint: 'off',
    });
    expect(boxedAuto.previewKey).toBe(boxedRelative.previewKey);
    expect(boxedAuto.previewKey).not.toBe(boxedFull.previewKey);
    expect(boxedOff.previewKey).not.toBe(boxedAuto.previewKey);
    expect(hiddenLocation(boxedOff.warnings)).toBe(false);

    const pendingAuto = await fixture.context.templates.preview(fixture.context.scope, {
      kind: 'item',
      sampleCodeId: pendingCode.codeId,
    });
    const pendingOff = await fixture.context.templates.preview(fixture.context.scope, {
      kind: 'item',
      sampleCodeId: pendingCode.codeId,
      locationPrint: 'off',
    });
    const pendingFull = await fixture.context.templates.preview(fixture.context.scope, {
      kind: 'item',
      sampleCodeId: pendingCode.codeId,
      locationPrint: 'full',
    });
    expect(pendingAuto.previewKey).toBe(pendingOff.previewKey);
    expect(hiddenLocation(pendingAuto.warnings)).toBe(false);
    expect(hiddenLocation(pendingOff.warnings)).toBe(false);
    expect(hiddenLocation(pendingFull.warnings)).toBe(true);

    const exampleAuto = await fixture.context.templates.preview(fixture.context.scope, { kind: 'item' });
    const exampleOff = await fixture.context.templates.preview(fixture.context.scope, {
      kind: 'item',
      locationPrint: 'off',
    });
    const exampleFull = await fixture.context.templates.preview(fixture.context.scope, {
      kind: 'item',
      locationPrint: 'full',
    });
    expect(exampleOff.previewKey).toBe(exampleAuto.previewKey);
    expect(exampleFull.previewKey).toBe(exampleAuto.previewKey);
  });
});

describe('渲染键与打印记录的模式一致性', () => {
  it('PNG/PDF/批量键随位置模式变化；记录按同一模式重算校验', async () => {
    const cellKey = await createCell('书房', '柜子');
    const box = await createBox(cellKey, '记录盒');
    const itemId = await createItem({ containerId: box.id }, '记录物品');
    const { codeId, code } = await codeOf('item', itemId);
    const entity = await entityOf('item', itemId);
    const itemTemplate = await fixture.context.templates.resolve(fixture.context.family.familyId, 'item');

    const expectedKey = (
      mode: 'auto' | 'off' | 'full' | 'relative',
      variant: 'png_2x' | 'label_pdf',
    ): string => {
      const fields = entityFieldsSnapshot(entity, FAMILY_NAME, itemTemplate.spec, code, mode);
      return computeRenderKey({
        spec: itemTemplate.spec,
        fields,
        payload: formatCodeQrPayload(TEST_PUBLIC_ORIGIN, code),
        variant,
        rendererVersion: fixture.context.renderer.version,
        fontSha256: fixture.context.renderer.fontSha256,
      });
    };

    const pngOff = await fixture.context.renders.renderPng(fixture.context.scope, codeId, {
      scale: 2,
      locationPrint: 'off',
    });
    const pngAuto = await fixture.context.renders.renderPng(fixture.context.scope, codeId, { scale: 2 });
    const pngRelative = await fixture.context.renders.renderPng(fixture.context.scope, codeId, {
      scale: 2,
      locationPrint: 'relative',
    });
    const pngFull = await fixture.context.renders.renderPng(fixture.context.scope, codeId, {
      scale: 2,
      locationPrint: 'full',
    });
    expect(pngAuto.renderKey).toBe(pngRelative.renderKey);
    expect(pngOff.renderKey).not.toBe(pngAuto.renderKey);
    expect(pngFull.renderKey).not.toBe(pngAuto.renderKey);
    expect(pngOff.renderKey).toBe(expectedKey('off', 'png_2x'));
    expect(pngRelative.renderKey).toBe(expectedKey('relative', 'png_2x'));
    expect(pngFull.renderKey).toBe(expectedKey('full', 'png_2x'));

    const pdfFull = await fixture.context.renders.renderPdf(fixture.context.scope, codeId, {
      locationPrint: 'full',
    });
    expect(pdfFull.renderKey).toBe(expectedKey('full', 'label_pdf'));

    const offRecord = await fixture.context.prints.create(
      fixture.context.scope,
      {
        action: 'exported',
        variant: 'png_2x',
        locationPrint: 'off',
        items: [{ codeId, renderKey: pngOff.renderKey }],
      },
      meta(),
    );
    expect(offRecord.items[0]?.fieldsSnapshot.location).toBeNull();
    await expect(
      fixture.context.prints.create(
        fixture.context.scope,
        {
          action: 'exported',
          variant: 'png_2x',
          items: [{ codeId, renderKey: pngOff.renderKey }],
        },
        meta(),
      ),
    ).rejects.toMatchObject({ code: 'LABEL_RENDER_KEY_STALE' });

    const fullRecord = await fixture.context.prints.create(
      fixture.context.scope,
      {
        action: 'exported',
        variant: 'png_2x',
        locationPrint: 'full',
        items: [{ codeId, renderKey: pngFull.renderKey }],
      },
      meta(),
    );
    expect(fullRecord.items[0]?.fieldsSnapshot.location).not.toBeNull();

    const pendingItemId = await createItem({ inbox: true }, '预检待归位');
    const pendingCode = await codeOf('item', pendingItemId);
    const dryFull = await fixture.context.renders.batchPdf(fixture.context.scope, {
      codeIds: [pendingCode.codeId],
      dryRun: true,
      locationPrint: 'full',
    });
    if (dryFull.kind !== 'preflight') throw new Error('期望预检结果');
    expect(
      dryFull.body.items[0]?.warnings.some(
        (warning) => warning.code === 'LABEL_TEXT_HIDDEN' && warning.field === 'location',
      ),
    ).toBe(true);
    const dryOff = await fixture.context.renders.batchPdf(fixture.context.scope, {
      codeIds: [pendingCode.codeId],
      dryRun: true,
      locationPrint: 'off',
    });
    if (dryOff.kind !== 'preflight') throw new Error('期望预检结果');
    expect(
      dryOff.body.items[0]?.warnings.some(
        (warning) => warning.code === 'LABEL_TEXT_HIDDEN' && warning.field === 'location',
      ),
    ).toBe(false);

    const generatedOff = await fixture.context.renders.batchPdf(fixture.context.scope, {
      codeIds: [codeId],
      dryRun: false,
      locationPrint: 'off',
    });
    const generatedAuto = await fixture.context.renders.batchPdf(fixture.context.scope, {
      codeIds: [codeId],
      dryRun: false,
    });
    if (generatedOff.kind !== 'pdf' || generatedAuto.kind !== 'pdf') throw new Error('期望批量 PDF');
    expect(generatedOff.renderKey).not.toBe(generatedAuto.renderKey);
    await fixture.context.prints.create(
      fixture.context.scope,
      {
        action: 'exported',
        variant: 'batch_pdf',
        codeIds: [codeId],
        renderKey: generatedOff.renderKey,
        locationPrint: 'off',
      },
      meta(),
    );
    await expect(
      fixture.context.prints.create(
        fixture.context.scope,
        {
          action: 'exported',
          variant: 'batch_pdf',
          codeIds: [codeId],
          renderKey: generatedOff.renderKey,
        },
        meta(),
      ),
    ).rejects.toMatchObject({ code: 'LABEL_RENDER_KEY_STALE' });
  });
});

describe('内容有更新判定', () => {
  it('覆盖模式打印后不误报；名称变化后恢复提示', async () => {
    const cellKey = await createCell('书房', '柜子');
    const box = await createBox(cellKey, '内容盒');
    const itemId = await createItem({ containerId: box.id }, '内容物品');
    const { codeId } = await codeOf('item', itemId);
    const png = await fixture.context.renders.renderPng(fixture.context.scope, codeId, {
      scale: 1,
      locationPrint: 'off',
    });
    await fixture.context.prints.create(
      fixture.context.scope,
      {
        action: 'exported',
        variant: 'png_1x',
        locationPrint: 'off',
        items: [{ codeId, renderKey: png.renderKey }],
      },
      meta(),
    );

    const row = await fixture.entityRow('item', itemId);
    expect(row.contentUpdated).toBe(false);
    const detail = await fixture.context.codes.detail(fixture.context.scope, codeId);
    expect(detail.printSummary.contentUpdated).toBe(false);

    await pool.query('UPDATE items SET name = $1 WHERE id = $2', ['内容物品（改名）', itemId]);
    const renamed = await fixture.entityRow('item', itemId);
    expect(renamed.contentUpdated).toBe(true);
    const renamedDetail = await fixture.context.codes.detail(fixture.context.scope, codeId);
    expect(renamedDetail.printSummary.contentUpdated).toBe(true);
  });
});

describe('缺字预检与位置模式', () => {
  it('off 模式不把位置文本纳入缺字预检；full 模式仍按位置文本阻断', async () => {
    const cellKey = await createCell('书房', '柜子');
    const itemId = await createItem({ cellKey }, '物品');
    const { codeId } = await codeOf('item', itemId);
    const glyphs = {
      missingGlyphs: (text: string): readonly string[] => (text.includes('层') ? ['层'] : []),
    };
    const family = createLabelFamilyReader({ db: pool as never });
    const templates = new TemplateService({
      uow: fixture.context.uow,
      entities: fixture.context.entities,
      family,
      renderer: fixture.context.renderer,
      glyphs,
      publicOrigin: TEST_PUBLIC_ORIGIN,
    });
    const renders = new RenderService({
      executor: pool as never,
      entities: fixture.context.entities,
      family,
      templates,
      renderer: fixture.context.renderer,
      glyphs,
      publicOrigin: TEST_PUBLIC_ORIGIN,
    });

    await expect(
      templates.preview(fixture.context.scope, {
        kind: 'item',
        sampleCodeId: codeId,
        locationPrint: 'off',
      }),
    ).resolves.toMatchObject({ qrBoxDots: 123 });
    await expect(
      templates.preview(fixture.context.scope, {
        kind: 'item',
        sampleCodeId: codeId,
        locationPrint: 'full',
      }),
    ).rejects.toMatchObject({ code: 'LABEL_FONT_MISSING_GLYPH' });

    await expect(
      renders.renderPng(fixture.context.scope, codeId, { scale: 2, locationPrint: 'off' }),
    ).resolves.toMatchObject({ contentType: 'image/png' });
    await expect(
      renders.renderPng(fixture.context.scope, codeId, { scale: 2, locationPrint: 'full' }),
    ).rejects.toMatchObject({ code: 'LABEL_FONT_MISSING_GLYPH' });
  });
});
