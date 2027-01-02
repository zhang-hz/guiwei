import { describe, expect, it } from 'vitest';

import { LabelTemplateSpec } from '@guiwei/shared';
import type { LabelFieldsSnapshot } from '@guiwei/shared';

import { buildLabelFields, displayWidth, sameFieldContent, slotGeometry, truncateToLines } from './fields.js';
import { locationShortOf, type LabelEntityRow } from './entity-port.js';
import { buildLabelLayout } from './render/layout.js';
import { entityContentMatchesAnyLocationPrint, entityFieldValues } from './snapshot.js';
import { startOfZonedDay } from './print-service.js';
import { computeBatchRenderKey, computePreviewKey, computeRenderKey } from './render-key.js';
import { defaultMediaProfile, specIssues } from './spec-policy.js';
import {
  aggregatePrintRows,
  deriveCodePrintState,
  deriveContentUpdated,
  deriveEntityLabelState,
  summarizeLabelEntities,
} from './state.js';

/**
 * 标签域纯函数单元测试（无数据库/无渲染）。
 *
 * 覆盖：显示宽度与截断、字段快照警告、位置紧凑分隔、标签几何/紧凑版式与容器颜色 meta、
 * 展示状态优先级、内容更新判定、summary 分桶、renderKey/previewKey/batchKey 稳定性与介质剔除、
 * spec 业务校验、家庭时区自然日边界。
 *
 * 依据：`docs/architecture/implementation/data-and-api.md` §4.9、§7.19；
 * `docs/architecture/backend/database-invariants.md` I7；
 * `docs/design/pages/label-template-editor.md`。
 */

/** 60×40 物品标准模板 spec（保留尺寸的系统模板口径；回归用）。 */
function itemSpec(overrides: Partial<LabelTemplateSpec> = {}): LabelTemplateSpec {
  return {
    format: 1,
    dpi: 203,
    kind: 'item',
    layout: 'standard',
    size: { widthDots: 480, heightDots: 320 },
    media: {
      presetId: 'media-60x40-gap',
      paper: 'gap',
      material: 'thermal',
      print: { widthMm: 60, heightMm: 40, widthCorrectionPermille: 0, heightCorrectionPermille: 0 },
      offsetDots: { x: 0, y: 0 },
      calibratedAt: null,
      note: '',
    },
    fields: {
      name: { enabled: true, sizePt: 8, maxLines: 4, align: 'left' },
      location: { enabled: true, sizePt: 6.5, maxLines: 2, align: 'left' },
      meta: { enabled: false, sizePt: 5.5 },
      footer: { enabled: false, text: '', sizePt: 5.5 },
      separator: false,
    },
    ...overrides,
  };
}

/** 40×30 物品标准模板 spec（默认尺寸的系统模板口径）。 */
function itemSpec40(overrides: Partial<LabelTemplateSpec> = {}): LabelTemplateSpec {
  return itemSpec({
    size: { widthDots: 320, heightDots: 240 },
    media: {
      presetId: 'media-40x30-gap',
      paper: 'gap',
      material: 'thermal',
      print: { widthMm: 40, heightMm: 30, widthCorrectionPermille: 0, heightCorrectionPermille: 0 },
      offsetDots: { x: 0, y: 0 },
      calibratedAt: null,
      note: '',
    },
    ...overrides,
  });
}

/** 60×40 容器标准模板 spec（meta 开启，用于显示颜色名）。 */
function containerSpec(metaEnabled = true): LabelTemplateSpec {
  return itemSpec({
    kind: 'container',
    fields: {
      ...itemSpec().fields,
      meta: { enabled: metaEnabled, sizePt: 5.5 },
    },
  });
}

/** 40×30 容器标准模板 spec（meta 开启，用于显示颜色名）。 */
function containerSpec40(metaEnabled = true): LabelTemplateSpec {
  return itemSpec40({
    kind: 'container',
    fields: {
      ...itemSpec40().fields,
      meta: { enabled: metaEnabled, sizePt: 5.5 },
    },
  });
}

/** 实体投影夹具（位置字段可覆盖）。 */
function entityRow(overrides: Partial<LabelEntityRow> = {}): LabelEntityRow {
  return {
    entityType: 'item',
    entityId: '00000000-0000-4000-8000-000000000001',
    name: '示例物品',
    createdAt: new Date(0),
    deletedAt: null,
    roomId: null,
    roomName: '书房',
    cabinetId: null,
    cabinetName: '收纳橱',
    cellKey: null,
    cellLabel: '第 1 层',
    containerId: null,
    containerName: null,
    containerChain: [],
    itemCount: null,
    color: null,
    ...overrides,
  };
}

/** 字段快照构造器（内容比较用）。 */
function snapshot(overrides: Partial<LabelFieldsSnapshot> = {}): LabelFieldsSnapshot {
  return {
    name: '示例物品',
    location: '书房 · 抽屉柜 · 左区',
    meta: null,
    footer: null,
    shortCode: 'GW-0123-1000123-0',
    displayWidths: { name: 8, location: 18, meta: 0, footer: 0 },
    ...overrides,
  };
}

describe('显示宽度与截断', () => {
  it('CJK=2 列、ASCII=1 列', () => {
    expect(displayWidth('收纳盒')).toBe(6);
    expect(displayWidth('Box 1')).toBe(5);
    expect(displayWidth('书房 · 抽屉')).toBe(11);
    expect(displayWidth('')).toBe(0);
  });

  it('60×40 标准模板槽位几何：全部文本右列 239、短码通栏 448', () => {
    const spec = itemSpec();
    expect(slotGeometry(spec, 'name')).toEqual({ widthDots: 239, columnsPerLine: 21 });
    expect(slotGeometry(spec, 'location')).toEqual({ widthDots: 239, columnsPerLine: 26 });
    expect(slotGeometry(spec, 'meta')).toEqual({ widthDots: 239, columnsPerLine: 30 });
    expect(slotGeometry(spec, 'footer')).toEqual({ widthDots: 239, columnsPerLine: 30 });
    expect(slotGeometry(spec, 'shortCode')).toEqual({ widthDots: 448, columnsPerLine: 57 });
  });

  it('40×30 标准模板槽位几何：名称/meta 右列 161、位置/footer/短码通栏 288', () => {
    const spec = itemSpec40();
    expect(slotGeometry(spec, 'name')).toEqual({ widthDots: 161, columnsPerLine: 14 });
    expect(slotGeometry(spec, 'meta')).toEqual({ widthDots: 161, columnsPerLine: 20 });
    expect(slotGeometry(spec, 'location')).toEqual({ widthDots: 288, columnsPerLine: 31 });
    expect(slotGeometry(spec, 'footer')).toEqual({ widthDots: 288, columnsPerLine: 37 });
    expect(slotGeometry(spec, 'shortCode')).toEqual({ widthDots: 288, columnsPerLine: 37 });
  });

  it('按显示列截断并加省略号；不超 maxLines 容量', () => {
    const result = truncateToLines('一二三四五六七八九十十一十二', 10, 2);
    expect(result.truncated).toBe(true);
    expect(result.text.endsWith('…')).toBe(true);
    expect(displayWidth(result.text)).toBeLessThanOrEqual(20);
    expect(truncateToLines('短名', 10, 2).truncated).toBe(false);
  });
});

describe('版式几何（v5 QR 与右列字段）', () => {
  it('60×40 标准版式 QR 在 (12,12) 且 205/5/10，右列 x=225 宽 239，字段纵向堆叠', () => {
    const spec = itemSpec();
    const plan = buildLabelLayout(spec, snapshot());
    expect(plan.issues).toEqual([]);
    expect(plan.qr).toMatchObject({ x: 12, y: 12, sizeDots: 205, moduleDots: 5, quietZoneDots: 10 });
    expect(plan.qr.x + plan.qr.quietZoneDots).toBe(22);
    expect(plan.qr.y + plan.qr.quietZoneDots).toBe(22);
    const nameSlot = plan.slots.find((slot) => slot.id === 'name');
    const locationSlot = plan.slots.find((slot) => slot.id === 'location');
    expect(nameSlot).toMatchObject({ x: 225, y: 22, w: 239, h: 28 });
    expect(locationSlot).toMatchObject({ x: 225, y: 54, w: 239, h: 23 });
    const symbolRight = plan.qr.x + plan.qr.sizeDots - plan.qr.quietZoneDots;
    expect(nameSlot!.x - symbolRight).toBeGreaterThanOrEqual(12);
    expect(plan.shortCode).toMatchObject({ x: 16, y: 285, w: 448, h: 19, fontPt: 5.5 });
  });

  it('名称按实际行数计高，位置与 meta 色名在右列紧随其下（不按 maxLines 预留空行）', () => {
    const spec = containerSpec();
    const plan = buildLabelLayout(spec, snapshot({ name: '大收纳箱', meta: '浅咖' }));
    expect(plan.issues).toEqual([]);
    expect(plan.slots.find((slot) => slot.id === 'name')).toMatchObject({ x: 225, y: 22, h: 28 });
    expect(plan.slots.find((slot) => slot.id === 'location')).toMatchObject({ x: 225, y: 54, h: 23 });
    expect(plan.slots.find((slot) => slot.id === 'meta')).toMatchObject({ x: 225, y: 81, h: 19 });
  });

  it('separator/footer 在右列 meta 之后堆叠，间隔 4 dots 且不越内容下界', () => {
    const spec = containerSpec();
    const fields = snapshot({ name: '大收纳箱', meta: '浅咖', footer: '归位' });
    const withExtras: LabelTemplateSpec = {
      ...spec,
      fields: {
        ...spec.fields,
        footer: { enabled: true, text: '归位', sizePt: 5.5 },
        separator: true,
      },
    };
    const plan = buildLabelLayout(withExtras, fields);
    expect(plan.issues).toEqual([]);
    expect(plan.slots.find((slot) => slot.id === 'location')).toMatchObject({ y: 54, h: 23 });
    expect(plan.slots.find((slot) => slot.id === 'separator')).toMatchObject({ x: 225, y: 104, w: 239, h: 1 });
    expect(plan.slots.find((slot) => slot.id === 'footer')).toMatchObject({ x: 225, y: 109, w: 239, h: 19 });
    expect(plan.shortCode).toMatchObject({ y: 285, h: 19, fontPt: 5.5 });
  });

  it('20 字名称在 239 dots 右列显示 2 行，两行位置紧随其后且不截断', () => {
    const spec = containerSpec();
    const name = '一二三四五六七八九十一二三四五六七八九十';
    const location = '储物间 · 顶天立地收纳柜 · 左区 · 第 3 层 · 抽屉 2';
    const code = 'GW-0001-2000001-3';
    const fields = buildLabelFields(spec, { name, location, meta: '浅咖', footer: null, shortCode: code });
    expect(fields.warnings).toEqual([]);
    const plan = buildLabelLayout(spec, fields.snapshot);
    expect(plan.issues).toEqual([]);
    const nameSlot = plan.slots.find((slot) => slot.id === 'name');
    const locationSlot = plan.slots.find((slot) => slot.id === 'location');
    expect(nameSlot).toMatchObject({ x: 225, y: 22, w: 239, h: 56 });
    expect(nameSlot?.lines).toHaveLength(2);
    expect(nameSlot?.lines.join('')).toBe(name);
    expect(locationSlot).toMatchObject({ x: 225, y: 82, w: 239, h: 46 });
    expect(locationSlot?.lines).toHaveLength(2);
    expect((locationSlot?.y ?? 0) + (locationSlot?.h ?? 0)).toBe(128);
    expect(plan.shortCode).toMatchObject({ y: 285, h: 19, fontPt: 5.5, text: code });
    expect(plan.shortCode.y - ((locationSlot?.y ?? 0) + (locationSlot?.h ?? 0))).toBe(157);
  });

  it('60×40 全槽位最大字号与最大行数仍完整排下', () => {
    const spec = itemSpec({
      fields: {
        name: { enabled: true, sizePt: 9, maxLines: 4, align: 'left' },
        location: { enabled: true, sizePt: 8, maxLines: 2, align: 'left' },
        meta: { enabled: true, sizePt: 6 },
        footer: { enabled: true, text: '归位', sizePt: 6 },
        separator: true,
      },
    });
    const plan = buildLabelLayout(
      spec,
      snapshot({
        name: '超长物品名称'.repeat(12),
        location: '超长位置描述'.repeat(16),
        meta: '浅咖',
        footer: '归位',
      }),
    );
    expect(plan.issues).toEqual([]);
    const footer = plan.slots.find((slot) => slot.id === 'footer');
    expect(footer).toBeDefined();
    expect((footer?.y ?? 0) + (footer?.h ?? 0)).toBeLessThanOrEqual(284);
  });

  it('60×40 允许的名称/位置行数与 meta/separator/footer 组合全部可排下', () => {
    const code = 'GW-0001-2000001-3';
    for (const nameLines of [1, 2, 3, 4]) {
      for (const locationLines of [1, 2]) {
        for (const meta of [false, true]) {
          for (const separator of [false, true]) {
            for (const footer of [false, true]) {
              const spec = itemSpec({
                kind: 'container',
                fields: {
                  name: { enabled: true, sizePt: 9, maxLines: nameLines, align: 'left' },
                  location: { enabled: true, sizePt: 8, maxLines: locationLines, align: 'left' },
                  meta: { enabled: meta, sizePt: 6 },
                  footer: { enabled: footer, text: '归位', sizePt: 6 },
                  separator,
                },
              });
              const fields = buildLabelFields(spec, {
                name: '一二三四五六七八九十一二三四五六七八九十',
                location: '书房 · 收纳橱 · 第 1 层 · 文件盒 · 第 2 层',
                meta: meta ? '浅咖' : null,
                footer: footer ? '归位' : null,
                shortCode: code,
              });
              const plan = buildLabelLayout(spec, fields.snapshot);
              expect(
                plan.issues,
                `name=${nameLines} location=${locationLines} meta=${meta} separator=${separator} footer=${footer}`,
              ).toEqual([]);
              const bottom = Math.max(...plan.slots.map((slot) => slot.y + slot.h));
              expect(bottom).toBeLessThanOrEqual(284);
            }
          }
        }
      }
    }
  });

  it('非支持尺寸（如 360×240）由布局校验明确阻断', () => {
    const spec = {
      ...itemSpec(),
      size: { widthDots: 360, heightDots: 240 },
    } as unknown as LabelTemplateSpec;
    const plan = buildLabelLayout(spec, snapshot());
    expect(
      plan.issues.some(
        (issue) => issue.code === 'LABEL_SIZE_UNSUPPORTED' && issue.message.includes('40×30'),
      ),
    ).toBe(true);
  });

  it('40×30 标准版式 QR 在 (12,12) 且 123/3/6，右列 x=143 宽 161，位置在 QR 下方通栏', () => {
    const spec = itemSpec40();
    const plan = buildLabelLayout(spec, snapshot());
    expect(plan.issues).toEqual([]);
    expect(plan.qr).toMatchObject({ x: 12, y: 12, sizeDots: 123, moduleDots: 3, quietZoneDots: 6 });
    expect(plan.qr.x + plan.qr.quietZoneDots).toBe(18);
    expect(plan.qr.y + plan.qr.quietZoneDots).toBe(18);
    const nameSlot = plan.slots.find((slot) => slot.id === 'name');
    const locationSlot = plan.slots.find((slot) => slot.id === 'location');
    expect(nameSlot).toMatchObject({ x: 143, y: 18, w: 161, h: 28 });
    expect(locationSlot).toMatchObject({ x: 16, y: 141, w: 288, h: 23 });
    expect(plan.shortCode).toMatchObject({ x: 16, y: 205, w: 288, h: 19, fontPt: 5.5 });
  });

  it('40×30 名称/meta 在右列紧接着，位置/分隔线/页脚在 QR 下方通栏', () => {
    const spec = containerSpec40();
    const fields = snapshot({ name: '大收纳箱', location: '书房', meta: '浅咖', footer: '归位' });
    const withExtras: LabelTemplateSpec = {
      ...spec,
      fields: {
        ...spec.fields,
        footer: { enabled: true, text: '归位', sizePt: 5.5 },
        separator: true,
      },
    };
    const plan = buildLabelLayout(withExtras, fields);
    expect(plan.issues).toEqual([]);
    expect(plan.slots.find((slot) => slot.id === 'name')).toMatchObject({ x: 143, y: 18, w: 161, h: 28 });
    expect(plan.slots.find((slot) => slot.id === 'meta')).toMatchObject({ x: 143, y: 50, w: 161, h: 19 });
    expect(plan.slots.find((slot) => slot.id === 'location')).toMatchObject({ x: 16, y: 141, w: 288, h: 23 });
    expect(plan.slots.find((slot) => slot.id === 'separator')).toMatchObject({ x: 16, y: 168, w: 288, h: 1 });
    expect(plan.slots.find((slot) => slot.id === 'footer')).toMatchObject({ x: 16, y: 173, w: 288, h: 19 });
    expect(plan.shortCode).toMatchObject({ y: 205, h: 19, fontPt: 5.5 });
  });

  it('40×30 系统可读字段（名称 4 行 + 颜色 + 两行位置）完整排下', () => {
    const spec = containerSpec40();
    const name = '一二三四五六七八九十'.repeat(2) + '一二三四五六七八';
    const location = '一'.repeat(30);
    const fields = buildLabelFields(spec, {
      name,
      location,
      meta: '浅咖',
      footer: null,
      shortCode: 'GW-0001-2000001-3',
    });
    expect(fields.warnings).toEqual([]);
    const plan = buildLabelLayout(spec, fields.snapshot);
    expect(plan.issues).toEqual([]);
    expect(plan.slots.find((slot) => slot.id === 'name')).toMatchObject({ y: 18, h: 112 });
    expect(plan.slots.find((slot) => slot.id === 'meta')).toMatchObject({ y: 134, h: 19 });
    expect(plan.slots.find((slot) => slot.id === 'location')).toMatchObject({ y: 157, h: 46 });
    expect(plan.shortCode).toMatchObject({ y: 205, h: 19, fontPt: 5.5 });
  });

  it('40×30 全槽位最大字号/最大行数越界明确阻断', () => {
    const spec = itemSpec40({
      fields: {
        name: { enabled: true, sizePt: 9, maxLines: 4, align: 'left' },
        location: { enabled: true, sizePt: 8, maxLines: 2, align: 'left' },
        meta: { enabled: true, sizePt: 6 },
        footer: { enabled: true, text: '归位', sizePt: 6 },
        separator: true,
      },
    });
    const plan = buildLabelLayout(
      spec,
      snapshot({
        name: '超长物品名称'.repeat(12),
        location: '超长位置描述'.repeat(16),
        meta: '浅咖',
        footer: '归位',
      }),
    );
    expect(plan.issues.some((issue) => issue.code === 'LABEL_SIZE_UNSUPPORTED')).toBe(true);
  });

  it('极简版式 QR 共用 (12,12)，名称在右列 22..H−37 内居中', () => {
    const spec = itemSpec({
      layout: 'minimal',
      fields: {
        ...itemSpec().fields,
        name: { enabled: true, sizePt: 7, maxLines: 1, align: 'left' },
        location: { enabled: false, sizePt: 6.5, maxLines: 2, align: 'left' },
        meta: { enabled: false, sizePt: 5.5 },
        footer: { enabled: false, text: '', sizePt: 5.5 },
        separator: false,
      },
    });
    const fields = buildLabelFields(spec, {
      name: '备用钥匙',
      location: null,
      meta: null,
      footer: null,
      shortCode: 'GW-0123-1000123-0',
    });
    const plan = buildLabelLayout(spec, fields.snapshot);
    expect(plan.issues).toEqual([]);
    expect(plan.qr).toMatchObject({ x: 12, y: 12, sizeDots: 205 });
    expect(plan.slots.find((slot) => slot.id === 'name')).toMatchObject({ x: 225, y: 140, w: 239, h: 24 });
    expect(plan.shortCode).toMatchObject({ y: 285, h: 19, fontPt: 5.5 });
  });

  it('60×40 极简四行名称在右列名称区居中，短码仍保留', () => {
    const spec = itemSpec({
      layout: 'minimal',
      fields: {
        ...itemSpec().fields,
        name: { enabled: true, sizePt: 7, maxLines: 4, align: 'left' },
        location: { ...itemSpec().fields.location, enabled: false },
        meta: { enabled: false, sizePt: 5.5 },
        footer: { enabled: false, text: '', sizePt: 5.5 },
        separator: false,
      },
    });
    const name = '一二三四五六七八九十'.repeat(4);
    const fields = buildLabelFields(spec, {
      name,
      location: null,
      meta: null,
      footer: null,
      shortCode: 'GW-0123-1000123-0',
    });
    expect(fields.warnings).toEqual([]);
    const plan = buildLabelLayout(spec, fields.snapshot);
    expect(plan.issues).toEqual([]);
    expect(plan.qr).toMatchObject({ x: 12, y: 12, sizeDots: 205 });
    const nameSlot = plan.slots.find((slot) => slot.id === 'name');
    expect(nameSlot).toMatchObject({ x: 225, y: 104, w: 239, h: 96 });
    expect(nameSlot?.lines).toHaveLength(4);
    expect(plan.shortCode).toMatchObject({ y: 285, h: 19, fontPt: 5.5 });
  });

  it('40×30 极简版式 QR 共用 (12,12)，名称在右列 18..H−37 内居中', () => {
    const spec = itemSpec40({
      layout: 'minimal',
      fields: {
        ...itemSpec40().fields,
        name: { enabled: true, sizePt: 7, maxLines: 1, align: 'left' },
        location: { ...itemSpec40().fields.location, enabled: false },
        meta: { enabled: false, sizePt: 5.5 },
        footer: { enabled: false, text: '', sizePt: 5.5 },
        separator: false,
      },
    });
    const fields = buildLabelFields(spec, {
      name: '备用钥匙',
      location: null,
      meta: null,
      footer: null,
      shortCode: 'GW-0123-1000123-0',
    });
    const plan = buildLabelLayout(spec, fields.snapshot);
    expect(plan.issues).toEqual([]);
    expect(plan.qr).toMatchObject({ x: 12, y: 12, sizeDots: 123, moduleDots: 3, quietZoneDots: 6 });
    expect(plan.slots.find((slot) => slot.id === 'name')).toMatchObject({ x: 143, y: 98, w: 161, h: 24 });
    expect(plan.shortCode).toMatchObject({ y: 205, h: 19, fontPt: 5.5 });
  });

  it('40×30 极简四行名称在右列名称区居中，短码仍保留', () => {
    const spec = itemSpec40({
      layout: 'minimal',
      fields: {
        ...itemSpec40().fields,
        name: { enabled: true, sizePt: 7, maxLines: 4, align: 'left' },
        location: { ...itemSpec40().fields.location, enabled: false },
        meta: { enabled: false, sizePt: 5.5 },
        footer: { enabled: false, text: '', sizePt: 5.5 },
        separator: false,
      },
    });
    const name = '一二三四五六七八九十'.repeat(3) + '一二';
    const fields = buildLabelFields(spec, {
      name,
      location: null,
      meta: null,
      footer: null,
      shortCode: 'GW-0123-1000123-0',
    });
    expect(fields.warnings).toEqual([]);
    const plan = buildLabelLayout(spec, fields.snapshot);
    expect(plan.issues).toEqual([]);
    expect(plan.qr).toMatchObject({ x: 12, y: 12, sizeDots: 123 });
    const nameSlot = plan.slots.find((slot) => slot.id === 'name');
    expect(nameSlot).toMatchObject({ x: 143, y: 62, w: 161, h: 96 });
    expect(nameSlot?.lines).toHaveLength(4);
    expect(plan.shortCode).toMatchObject({ y: 205, h: 19, fontPt: 5.5 });
  });

  it('40×30 系统模板默认字段样本 0 阻断/0 警告', () => {
    const cases = [
      {
        spec: itemSpec40(),
        values: {
          name: '示例物品',
          location: '书房 · 抽屉柜 · 左区',
          meta: null,
          footer: null,
          shortCode: 'GW-0123-1000123-0',
        },
      },
      {
        spec: containerSpec40(),
        values: {
          name: '示例收纳盒',
          location: '书房 · 抽屉柜 · 第 1 层',
          meta: '浅咖',
          footer: null,
          shortCode: 'GW-0001-2000001-3',
        },
      },
    ];
    for (const { spec, values } of cases) {
      expect(specIssues(spec, spec.kind)).toEqual([]);
      const built = buildLabelFields(spec, values);
      expect(built.warnings).toEqual([]);
      const plan = buildLabelLayout(spec, built.snapshot);
      expect(plan.issues).toEqual([]);
      expect(plan.warnings).toEqual([]);
    }
  });
});

describe('字段快照与警告', () => {
  it('60×40 默认物品模板短内容 0 警告；槽位显示宽度正确', () => {
    const result = buildLabelFields(itemSpec(), {
      name: '示例物品',
      location: '书房 · 抽屉柜 · 左区',
      meta: null,
      footer: null,
      shortCode: 'GW-0123-1000123-0',
    });
    expect(result.warnings).toEqual([]);
    expect(result.snapshot.name).toBe('示例物品');
    expect(result.snapshot.shortCode).toBe('GW-0123-1000123-0');
    expect(result.snapshot.displayWidths.name).toBe(8);
    expect(result.snapshot.location).toBe('书房·抽屉柜·左区');
    expect(result.snapshot.displayWidths.location).toBe(16);
  });

  it('40×30 默认物品模板短内容 0 警告；槽位显示宽度正确', () => {
    const result = buildLabelFields(itemSpec40(), {
      name: '示例物品',
      location: '书房 · 抽屉柜 · 左区',
      meta: null,
      footer: null,
      shortCode: 'GW-0123-1000123-0',
    });
    expect(result.warnings).toEqual([]);
    expect(result.snapshot.name).toBe('示例物品');
    expect(result.snapshot.shortCode).toBe('GW-0123-1000123-0');
    expect(result.snapshot.displayWidths.name).toBe(8);
    expect(result.snapshot.location).toBe('书房·抽屉柜·左区');
    expect(result.snapshot.displayWidths.location).toBe(16);
  });

  it('仅 location 收紧 U+00B7 两侧空格，名称/meta/footer 保持原文', () => {
    const result = buildLabelFields(
      itemSpec({
        fields: {
          ...itemSpec().fields,
          meta: { enabled: true, sizePt: 5.5 },
          footer: { enabled: true, text: '归位 · 标记', sizePt: 5.5 },
        },
      }),
      {
        name: '名称 · 保留',
        location: '书房 · 收纳柜 · 左区 · 第 3 层 · 右',
        meta: '家庭 · 名',
        footer: '归位 · 标记',
        shortCode: 'GW-0123-1000123-0',
      },
    );
    expect(result.snapshot.location).toBe('书房·收纳柜·左区·第 3 层·右');
    expect(result.snapshot.name).toBe('名称 · 保留');
    expect(result.snapshot.meta).toBe('家庭 · 名');
    expect(result.snapshot.footer).toBe('归位 · 标记');
  });

  it('位置快照按紧凑分隔字面比较，旧式带空格写法不再等价', () => {
    const current = buildLabelFields(itemSpec(), {
      name: '示例物品',
      location: '书房 · 抽屉柜 · 左区',
      meta: null,
      footer: null,
      shortCode: 'GW-0123-1000123-0',
    }).snapshot;
    expect(current.location).toBe('书房·抽屉柜·左区');
    expect(sameFieldContent(current, { ...current })).toBe(true);
    expect(sameFieldContent(current, { ...current, location: '书房·抽屉柜·右区' })).toBe(false);
    expect(sameFieldContent(current, { ...current, location: '书房 · 抽屉柜 · 左区' })).toBe(false);
  });

  it('长名称截断告警；minimal 槽位隐藏允许；item 家庭名隐私告警', () => {
    const longName = '这是一个非常非常非常非常长的物品名称会超过十五个显示字符'.repeat(2);
    const truncated = buildLabelFields(itemSpec(), {
      name: longName,
      location: null,
      meta: null,
      footer: null,
      shortCode: 'GW-0123-1000123-0',
    });
    expect(truncated.warnings.some((warning) => warning.code === 'LABEL_TEXT_TRUNCATED' && warning.field === 'name')).toBe(true);
    // location 启用但为空 → 隐藏提示。
    expect(truncated.warnings.some((warning) => warning.code === 'LABEL_TEXT_HIDDEN' && warning.field === 'location')).toBe(true);

    const metaVisible = buildLabelFields(itemSpec({ fields: { ...itemSpec().fields, meta: { enabled: true, sizePt: 5.5 } } }), {
      name: '物品',
      location: null,
      meta: '示例家庭',
      footer: null,
      shortCode: 'GW-0123-1000123-0',
    });
    expect(metaVisible.warnings.some((warning) => warning.code === 'LABEL_FAMILY_NAME_VISIBLE')).toBe(true);
  });

  it('容器 meta=颜色名；颜色缺失隐藏且不产生隐藏警告；字号过小告警阈值', () => {
    const spec = containerSpec();
    const result = buildLabelFields(spec, {
      name: '收纳盒',
      location: '书房',
      meta: '豆沙',
      footer: null,
      shortCode: 'GW-0001-2000001-3',
    });
    expect(result.snapshot.meta).toBe('豆沙');
    expect(result.warnings.filter((warning) => warning.code === 'LABEL_FONT_TOO_SMALL')).toEqual([]);

    const missingColor = buildLabelFields(spec, {
      name: '收纳盒',
      location: '书房',
      meta: null,
      footer: null,
      shortCode: 'GW-0001-2000001-3',
    });
    expect(missingColor.snapshot.meta).toBeNull();
    expect(
      missingColor.warnings.some((warning) => warning.code === 'LABEL_TEXT_HIDDEN' && warning.field === 'meta'),
    ).toBe(false);
    const missingColorLayout = buildLabelLayout(spec, missingColor.snapshot);
    expect(missingColorLayout.slots.some((slot) => slot.id === 'meta')).toBe(false);
    expect(
      missingColorLayout.warnings.some((warning) => warning.code === 'LABEL_TEXT_HIDDEN' && warning.field === 'meta'),
    ).toBe(false);

    const code = 'GW-0001-2000001-3';
    expect(
      entityFieldValues(entityRow({ entityType: 'container', color: '#C08479' }), '测试家庭', spec, code).meta,
    ).toBe('豆沙');
    expect(
      entityFieldValues(entityRow({ entityType: 'container', color: '#123456' }), '测试家庭', spec, code).meta,
    ).toBeNull();
    expect(
      entityFieldValues(entityRow({ entityType: 'container', color: null }), '测试家庭', spec, code).meta,
    ).toBeNull();
    for (const [color, expected] of [
      ['#D9C6A6', '米色'],
      ['#C7712F', '橙色'],
      ['#B9C3B4', '灰绿'],
      ['#D8C7A4', '米色'],
    ] as const) {
      expect(
        entityFieldValues(entityRow({ entityType: 'container', color }), '测试家庭', spec, code).meta,
        color,
      ).toBe(expected);
    }

    const itemMetaSpec = itemSpec({ fields: { ...itemSpec().fields, meta: { enabled: true, sizePt: 5.5 } } });
    expect(
      entityFieldValues(entityRow({ entityType: 'item', color: '#C08479' }), '测试家庭', itemMetaSpec, code).meta,
    ).toBe('测试家庭');

    const tiny = itemSpec({ fields: { ...itemSpec().fields, name: { enabled: true, sizePt: 5, maxLines: 3, align: 'left' } } });
    const tinyResult = buildLabelFields(tiny, { name: '名', location: null, meta: null, footer: null, shortCode: 'GW-0123-1000123-0' });
    expect(tinyResult.warnings.some((warning) => warning.code === 'LABEL_FONT_TOO_SMALL' && warning.field === 'name')).toBe(true);
  });
});

describe('展示状态派生', () => {
  it('互斥优先级 retired > stuck > exported > unprinted > noCode', () => {
    expect(deriveEntityLabelState({ hasActiveCode: false, hasCodeHistory: false, lastExportedAt: null, stuckAt: null })).toBe('noCode');
    expect(deriveEntityLabelState({ hasActiveCode: false, hasCodeHistory: true, lastExportedAt: null, stuckAt: null })).toBe('retired');
    expect(deriveEntityLabelState({ hasActiveCode: true, hasCodeHistory: true, lastExportedAt: null, stuckAt: null })).toBe('unprinted');
    const exportedAt = new Date('2026-01-01T00:00:00Z');
    const stuckAt = new Date('2026-01-02T00:00:00Z');
    expect(deriveEntityLabelState({ hasActiveCode: true, hasCodeHistory: true, lastExportedAt: exportedAt, stuckAt: null })).toBe('exported');
    expect(deriveEntityLabelState({ hasActiveCode: true, hasCodeHistory: true, lastExportedAt: exportedAt, stuckAt })).toBe('stuck');
    // stuck 早于最近导出 → 不是 stuck。
    expect(
      deriveEntityLabelState({
        hasActiveCode: true,
        hasCodeHistory: true,
        lastExportedAt: stuckAt,
        stuckAt: exportedAt,
      }),
    ).toBe('exported');
  });

  it('码口径状态与内容更新叠加', () => {
    expect(deriveCodePrintState({ retired: true, hasActiveCode: false, hasCodeHistory: true, lastExportedAt: null, stuckAt: null })).toBe('retired');
    expect(deriveCodePrintState({ retired: false, hasActiveCode: true, hasCodeHistory: true, lastExportedAt: null, stuckAt: null })).toBe('unprinted');
    const previous = snapshot();
    expect(deriveContentUpdated({ fieldsSnapshot: previous }, snapshot(), true)).toBe(false);
    expect(deriveContentUpdated({ fieldsSnapshot: previous }, snapshot({ location: '客厅' }), true)).toBe(true);
    // 无 active 码（退役）不叠加。
    expect(deriveContentUpdated({ fieldsSnapshot: previous }, snapshot({ name: '改名' }), false)).toBe(false);
  });

  it('summary 分桶互斥且和=total；contentUpdated 叠加不参与互斥', () => {
    const generatedAt = new Date('2026-01-01T00:00:00Z');
    const view = summarizeLabelEntities(
      [
        { entityType: 'item', printState: 'noCode', contentUpdated: false },
        { entityType: 'item', printState: 'unprinted', contentUpdated: false },
        { entityType: 'item', printState: 'exported', contentUpdated: true },
        { entityType: 'container', printState: 'stuck', contentUpdated: false },
        { entityType: 'container', printState: 'retired', contentUpdated: false },
      ],
      { active: 2, retired: 2 },
      {},
      generatedAt,
    );
    expect(view.total).toBe(5);
    expect(view.entities).toEqual({ noCode: 1, unprinted: 1, exported: 1, stuck: 1, retired: 1 });
    expect(view.contentUpdated).toBe(1);
    expect(view.byType.item).toMatchObject({ total: 3, noCode: 1, unprinted: 1, exported: 1, contentUpdated: 1 });
    expect(view.byType.container).toMatchObject({ total: 2, stuck: 1, retired: 1, contentUpdated: 0 });
    expect(view.generatedAt).toBe('2026-01-01T00:00:00.000Z');
  });

  it('打印摘要聚合：导出次数/最近导出/最近贴好', () => {
    const map = aggregatePrintRows([
      { codeId: 'c1', action: 'exported', createdAt: new Date('2026-01-01T00:00:00Z') },
      { codeId: 'c1', action: 'shared', createdAt: new Date('2026-01-02T00:00:00Z') },
      { codeId: 'c1', action: 'stuck', createdAt: new Date('2026-01-03T00:00:00Z') },
    ]);
    expect(map.get('c1')).toEqual({
      exportCount: 2,
      lastExportedAt: new Date('2026-01-02T00:00:00Z'),
      stuckAt: new Date('2026-01-03T00:00:00Z'),
    });
  });
});

describe('位置短路径（可读位置）', () => {
  it('物品在格位用可读格位；在盒内用盒名；不输出 raw cellKey', () => {
    expect(locationShortOf(entityRow({ cellKey: 'cab-0193a1f2-s0:r2:c1', cellLabel: '第 3 层 · 左' }))).toBe(
      '书房 · 收纳橱 · 第 3 层 · 左',
    );
    const inBox = locationShortOf(
      entityRow({
        cellKey: null,
        cellLabel: '第 1 层',
        containerId: 'container-1',
        containerName: '文件盒',
      }),
    );
    expect(inBox).toBe('书房 · 收纳橱 · 文件盒');
    expect(inBox).not.toContain('cab-');
  });

  it('容器用所在格位；待归位返回 null', () => {
    expect(
      locationShortOf(
        entityRow({
          entityType: 'container',
          cellKey: 'cab-0193a1f2-s0:r2:c1',
          cellLabel: '左区 · 第 2 层',
        }),
      ),
    ).toBe('书房 · 收纳橱 · 左区 · 第 2 层');
    expect(locationShortOf(entityRow({ cellLabel: null, roomName: '书房', cabinetName: '收纳橱' }))).toBeNull();
    // 盒内物品的收纳盒没有落位锚点时同样按待归位处理。
    expect(
      locationShortOf(
        entityRow({
          cellLabel: null,
          containerId: 'container-1',
          containerName: '文件盒',
        }),
      ),
    ).toBeNull();
  });
});

describe('renderKey 稳定性与介质剔除', () => {
  const payload = 'https://guiwei.test/s/GW-0123-1000123-0';
  const fields = snapshot();

  it('同输入稳定；键序无关；变体/载荷/版本/字体变化 → 键变化', () => {
    const base = computeRenderKey({
      spec: itemSpec(),
      fields,
      payload,
      variant: 'png_1x',
      rendererVersion: 'label-renderer/1',
      fontSha256: 'a'.repeat(64),
    });
    expect(base).toMatch(/^[0-9a-f]{64}$/u);
    const reordered = itemSpec({
      size: { heightDots: 320, widthDots: 480 },
    });
    const reorderedKey = computeRenderKey({
      spec: reordered,
      fields: snapshot({ displayWidths: { footer: 0, meta: 0, location: 18, name: 8 } }),
      payload,
      variant: 'png_1x',
      rendererVersion: 'label-renderer/1',
      fontSha256: 'a'.repeat(64),
    });
    expect(reorderedKey).toBe(base);
    expect(
      computeRenderKey({ spec: itemSpec(), fields, payload, variant: 'png_2x', rendererVersion: 'label-renderer/1', fontSha256: 'a'.repeat(64) }),
    ).not.toBe(base);
    expect(
      computeRenderKey({ spec: itemSpec(), fields: snapshot({ name: '改名' }), payload, variant: 'png_1x', rendererVersion: 'label-renderer/1', fontSha256: 'a'.repeat(64) }),
    ).not.toBe(base);
    expect(
      computeRenderKey({ spec: itemSpec(), fields, payload, variant: 'png_1x', rendererVersion: 'label-renderer/3', fontSha256: 'a'.repeat(64) }),
    ).not.toBe(base);
    expect(
      computeRenderKey({ spec: itemSpec(), fields, payload, variant: 'png_1x', rendererVersion: 'label-renderer/1', fontSha256: 'b'.repeat(64) }),
    ).not.toBe(base);
  });

  it('介质档案/校准不参与 renderKey 与 previewKey', () => {
    const baseKey = computeRenderKey({
      spec: itemSpec(),
      fields,
      payload,
      variant: 'png_1x',
      rendererVersion: 'label-renderer/1',
      fontSha256: 'a'.repeat(64),
    });
    const calibrated = itemSpec({
      media: {
        presetId: 'media-60x40-gap',
        paper: 'continuous',
        material: 'synthetic',
        print: { widthMm: 63, heightMm: 39.2, widthCorrectionPermille: 50, heightCorrectionPermille: -20 },
        offsetDots: { x: 4, y: -2 },
        calibratedAt: '2026-01-01T00:00:00Z',
        note: '校准',
      },
    });
    expect(
      computeRenderKey({ spec: calibrated, fields, payload, variant: 'png_1x', rendererVersion: 'label-renderer/1', fontSha256: 'a'.repeat(64) }),
    ).toBe(baseKey);
    const previewBase = computePreviewKey({ spec: itemSpec(), fields, rendererVersion: 'label-renderer/1', fontSha256: 'a'.repeat(64) });
    const previewCalibrated = computePreviewKey({ spec: calibrated, fields, rendererVersion: 'label-renderer/1', fontSha256: 'a'.repeat(64) });
    expect(previewCalibrated).toBe(previewBase);
    expect(
      computePreviewKey({ spec: itemSpec(), fields: snapshot({ name: '物体A' }), rendererVersion: 'label-renderer/1', fontSha256: 'a'.repeat(64) }),
    ).not.toBe(previewBase);
  });

  it('批量键按设计公式（有序逐码 + 模板/尺寸/版本/字体）', () => {
    const key = computeBatchRenderKey({
      templateId: 'template-1',
      widthDots: 480,
      heightDots: 320,
      rendererVersion: 'label-renderer/1',
      fontSha256: 'a'.repeat(64),
      items: [
        { codeId: 'code-1', renderKey: 'b'.repeat(64) },
        { codeId: 'code-2', renderKey: 'c'.repeat(64) },
      ],
    });
    expect(key).toMatch(/^[0-9a-f]{64}$/u);
    const reordered = computeBatchRenderKey({
      templateId: 'template-1',
      widthDots: 480,
      heightDots: 320,
      rendererVersion: 'label-renderer/1',
      fontSha256: 'a'.repeat(64),
      items: [
        { codeId: 'code-2', renderKey: 'c'.repeat(64) },
        { codeId: 'code-1', renderKey: 'b'.repeat(64) },
      ],
    });
    expect(reordered).not.toBe(key);
  });
});

describe('spec 业务校验', () => {
  it('40×30 与 60×40 标准模板均通过；默认介质档案为 40×30；介质预设与尺寸成对', () => {
    expect(specIssues(itemSpec40())).toEqual([]);
    expect(specIssues(containerSpec40(), 'container')).toEqual([]);
    expect(specIssues(itemSpec())).toEqual([]);
    expect(specIssues(containerSpec(), 'container')).toEqual([]);
    expect(itemSpec().fields.name.sizePt).toBe(8);
    expect(itemSpec().fields.location.sizePt).toBe(6.5);
    expect(itemSpec().fields.name.maxLines).toBe(4);
    expect(itemSpec().fields.location.maxLines).toBe(2);
    expect(itemSpec().fields.meta.enabled).toBe(false);
    expect(containerSpec().fields.meta.enabled).toBe(true);
    expect(defaultMediaProfile()).toMatchObject({
      presetId: 'media-40x30-gap',
      paper: 'gap',
      print: { widthMm: 40, heightMm: 30 },
    });
    expect(defaultMediaProfile({ widthDots: 480, heightDots: 320 })).toMatchObject({
      presetId: 'media-60x40-gap',
      paper: 'gap',
      print: { widthMm: 60, heightMm: 40 },
    });
  });

  it('当前 60×40 快照按位置模式重算匹配', () => {
    const code = 'GW-0123-1000123-0';
    const current = buildLabelFields(itemSpec(), {
      name: '示例物品',
      location: '书房 · 收纳橱 · 第 1 层',
      meta: null,
      footer: null,
      shortCode: code,
    }).snapshot;
    expect(
      entityContentMatchesAnyLocationPrint(entityRow(), '测试家庭', itemSpec(), code, current),
    ).toBe(true);
  });

  it('kind 不符 / minimal 槽位 / 非支持尺寸 / 介质不配对 / 打印值不符 / footer 超长 均阻断', () => {
    expect(specIssues(itemSpec(), 'container').some((issue) => issue.code === 'LABEL_TEMPLATE_INVALID')).toBe(true);
    const minimal = itemSpec({
      layout: 'minimal',
      fields: { ...itemSpec().fields, meta: { enabled: true, sizePt: 5.5 } },
    });
    expect(specIssues(minimal).some((issue) => issue.code === 'LABEL_TEMPLATE_INVALID' && issue.field === 'spec.fields.meta')).toBe(true);
    const unsupportedSize = {
      ...itemSpec(),
      size: { widthDots: 360, heightDots: 240 },
    } as unknown as LabelTemplateSpec;
    expect(
      specIssues(unsupportedSize).some(
        (issue) => issue.code === 'LABEL_SIZE_UNSUPPORTED' && issue.field === 'spec.size',
      ),
    ).toBe(true);
    const mismatchedMedia = itemSpec40({
      media: {
        ...itemSpec40().media,
        presetId: 'media-60x40-gap',
        print: { ...itemSpec40().media.print, widthMm: 60, heightMm: 40 },
      },
    });
    expect(
      specIssues(mismatchedMedia).some(
        (issue) => issue.code === 'LABEL_SIZE_UNSUPPORTED' && issue.field === 'spec.media.presetId',
      ),
    ).toBe(true);
    const badPrint = itemSpec({
      media: {
        ...itemSpec().media,
        print: { ...itemSpec().media.print, widthMm: 61 },
      },
    });
    expect(specIssues(badPrint).some((issue) => issue.code === 'LABEL_TEMPLATE_INVALID')).toBe(true);
    const longFooter = itemSpec({ fields: { ...itemSpec().fields, footer: { enabled: true, text: '一二三四五六七八九十一二三四五六七八九十一二三四五', sizePt: 5.5 } } });
    expect(specIssues(longFooter).some((issue) => issue.code === 'LABEL_TEMPLATE_INVALID' && issue.field === 'spec.fields.footer.text')).toBe(true);
  });

  it('极简版式在 40×30 与 60×40 尺寸内均允许名称 1–4 行', () => {
    for (const base of [itemSpec40(), itemSpec()]) {
      for (const maxLines of [1, 2, 3, 4]) {
        const minimal = {
          ...base,
          layout: 'minimal' as const,
          fields: {
            ...base.fields,
            name: { enabled: true, sizePt: 9, maxLines, align: 'left' as const },
            location: { ...base.fields.location, enabled: false },
          },
        };
        expect(specIssues(minimal)).toEqual([]);
      }
    }
  });

  it('校准后打印宽高可保存（±10%），与 permille 派生值不一致仍阻断', () => {
    // 60×40 标称 60/40；宽 +50‰ → 指引 63.0；高 -20‰ → 39.2。
    const calibrated = itemSpec({
      media: {
        ...itemSpec().media,
        print: { widthMm: 63, heightMm: 39.2, widthCorrectionPermille: 50, heightCorrectionPermille: -20 },
      },
    });
    expect(specIssues(calibrated)).toEqual([]);
    // ±10% 边界仍可通过。
    const boundary = itemSpec({
      media: {
        ...itemSpec().media,
        print: { widthMm: 66, heightMm: 36, widthCorrectionPermille: 100, heightCorrectionPermille: -100 },
      },
    });
    expect(specIssues(boundary)).toEqual([]);
    // 打印宽高必须等于「标称 × 校准修正」派生值：仅写实测值、不写对应 permille 视为不一致。
    const inconsistent = itemSpec({
      media: {
        ...itemSpec().media,
        print: { widthMm: 60.4, heightMm: 40, widthCorrectionPermille: 0, heightCorrectionPermille: 0 },
      },
    });
    expect(
      specIssues(inconsistent).some(
        (issue) => issue.code === 'LABEL_TEMPLATE_INVALID' && issue.field === 'spec.media.print.widthMm',
      ),
    ).toBe(true);
    // 修正越界同样阻断。
    const outOfRange = itemSpec({
      media: {
        ...itemSpec().media,
        print: { widthMm: 66.1, heightMm: 40, widthCorrectionPermille: 101, heightCorrectionPermille: 0 },
      },
    });
    expect(
      specIssues(outOfRange).some(
        (issue) => issue.code === 'LABEL_TEMPLATE_INVALID' && issue.field === 'spec.media.print',
      ),
    ).toBe(true);
  });

  it('60×40 的 +100‰ 校准（66mm/44mm）通过共享结构与业务校验', () => {
    const spec = itemSpec({
      media: {
        presetId: 'media-60x40-gap',
        paper: 'gap',
        material: 'thermal',
        print: { widthMm: 66, heightMm: 44, widthCorrectionPermille: 100, heightCorrectionPermille: 100 },
        offsetDots: { x: 0, y: 0 },
        calibratedAt: null,
        note: '',
      },
    });
    expect(specIssues(spec)).toEqual([]);
    // 共享 schema 边界与业务校验同口径：合法校准值不得在结构层被拒。
    expect(LabelTemplateSpec.safeParse(spec).success).toBe(true);
  });

  it('40×30 校准后打印宽高可保存（±10%），与 permille 派生值不一致仍阻断', () => {
    // 40×30 标称 40/30；宽 +50‰ → 指引 42.0；高 -20‰ → 29.4。
    const calibrated = itemSpec40({
      media: {
        ...itemSpec40().media,
        print: { widthMm: 42, heightMm: 29.4, widthCorrectionPermille: 50, heightCorrectionPermille: -20 },
      },
    });
    expect(specIssues(calibrated)).toEqual([]);
    const boundary = itemSpec40({
      media: {
        ...itemSpec40().media,
        print: { widthMm: 44, heightMm: 27, widthCorrectionPermille: 100, heightCorrectionPermille: -100 },
      },
    });
    expect(specIssues(boundary)).toEqual([]);
    expect(LabelTemplateSpec.safeParse(boundary).success).toBe(true);
    const inconsistent = itemSpec40({
      media: {
        ...itemSpec40().media,
        print: { widthMm: 40.4, heightMm: 30, widthCorrectionPermille: 0, heightCorrectionPermille: 0 },
      },
    });
    expect(
      specIssues(inconsistent).some(
        (issue) => issue.code === 'LABEL_TEMPLATE_INVALID' && issue.field === 'spec.media.print.widthMm',
      ),
    ).toBe(true);
    const outOfRange = itemSpec40({
      media: {
        ...itemSpec40().media,
        print: { widthMm: 44.1, heightMm: 30, widthCorrectionPermille: 101, heightCorrectionPermille: 0 },
      },
    });
    expect(
      specIssues(outOfRange).some(
        (issue) => issue.code === 'LABEL_TEMPLATE_INVALID' && issue.field === 'spec.media.print',
      ),
    ).toBe(true);
  });
});

describe('家庭时区自然日', () => {
  it('Asia/Shanghai 的「今天零点」按 UTC+8 计算', () => {
    const now = new Date('2026-11-28T02:00:00Z'); // 上海 2026-11-28 10:00
    const todayStart = startOfZonedDay(now, 'Asia/Shanghai', 0);
    expect(todayStart.toISOString()).toBe('2026-11-27T16:00:00.000Z');
    const sevenDayStart = startOfZonedDay(now, 'Asia/Shanghai', 6);
    expect(sevenDayStart.toISOString()).toBe('2026-11-21T16:00:00.000Z');
    // 无效时区回退 UTC。
    expect(startOfZonedDay(now, 'Not/AZone', 0).toISOString()).toBe('2026-11-28T00:00:00.000Z');
  });
});
