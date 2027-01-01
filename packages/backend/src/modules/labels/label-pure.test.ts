import { describe, expect, it } from 'vitest';

import { LabelTemplateSpec } from '@guiwei/shared';
import type { LabelFieldsSnapshot } from '@guiwei/shared';

import { buildLabelFields, displayWidth, sameFieldContent, slotGeometry, truncateToLines } from './fields.js';
import { locationShortOf, type LabelEntityRow } from './entity-port.js';
import { buildLabelLayout } from './render/layout.js';
import { entityFieldValues } from './snapshot.js';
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
 * 覆盖：显示宽度与截断、字段快照警告、位置紧凑分隔与历史比较兼容、标签几何/紧凑版式与容器颜色 meta、
 * 展示状态优先级、内容更新判定、summary 分桶、renderKey/previewKey/batchKey 稳定性与介质剔除、
 * spec 业务校验、家庭时区自然日边界。
 *
 * 依据：`docs/architecture/implementation/data-and-api.md` §4.9、§7.19；
 * `docs/architecture/backend/database-invariants.md` I7；
 * `docs/design/pages/label-template-editor.md`。
 */

/** 默认物品标准模板 spec（与系统模板一致）。 */
function itemSpec(overrides: Partial<LabelTemplateSpec> = {}): LabelTemplateSpec {
  return {
    format: 1,
    dpi: 203,
    kind: 'item',
    layout: 'standard',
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

/** 容器标准模板 spec（系统默认 meta 开启，用于显示颜色名）。 */
function containerSpec(metaEnabled = true): LabelTemplateSpec {
  return itemSpec({
    kind: 'container',
    fields: {
      ...itemSpec().fields,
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

  it('40×30 标准模板槽位几何与当前容量一致（5.5pt 短码、通栏位置）', () => {
    const spec = itemSpec();
    expect(slotGeometry(spec, 'name')).toEqual({ widthDots: 149, columnsPerLine: 13 });
    expect(slotGeometry(spec, 'location')).toEqual({ widthDots: 288, columnsPerLine: 31 });
    expect(slotGeometry(spec, 'meta')).toEqual({ widthDots: 149, columnsPerLine: 19 });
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

describe('版式几何（v6 QR 与位置通栏）', () => {
  it('40×30 标准版式 QR 在 (12,12) 且 135/3/6，右列 x=155 宽 149，位置在 QR 下方通栏', () => {
    const spec = itemSpec();
    const plan = buildLabelLayout(spec, snapshot());
    expect(plan.issues).toEqual([]);
    expect(plan.qr).toMatchObject({ x: 12, y: 12, sizeDots: 135, moduleDots: 3, quietZoneDots: 6 });
    expect(plan.qr.x + plan.qr.quietZoneDots).toBe(18);
    expect(plan.qr.y + plan.qr.quietZoneDots).toBe(18);
    const nameSlot = plan.slots.find((slot) => slot.id === 'name');
    const locationSlot = plan.slots.find((slot) => slot.id === 'location');
    expect(nameSlot).toMatchObject({ x: 155, y: 18, w: 149, h: 28 });
    expect(locationSlot).toMatchObject({ x: 16, y: 153, w: 288, h: 23 });
    const symbolRight = plan.qr.x + plan.qr.sizeDots - plan.qr.quietZoneDots;
    const symbolBottom = plan.qr.y + plan.qr.sizeDots - plan.qr.quietZoneDots;
    expect(plan.qr.x + plan.qr.quietZoneDots).toBeGreaterThanOrEqual(12);
    expect(plan.qr.y + plan.qr.quietZoneDots).toBeGreaterThanOrEqual(12);
    expect(nameSlot!.x - symbolRight).toBeGreaterThanOrEqual(12);
    expect(locationSlot!.y - symbolBottom).toBeGreaterThanOrEqual(12);
  });

  it('名称按实际行数计高，meta 色名紧随其下（不按 maxLines 预留空行）', () => {
    const spec = containerSpec();
    const plan = buildLabelLayout(spec, snapshot({ name: '大收纳箱', meta: '浅咖' }));
    expect(plan.issues).toEqual([]);
    expect(plan.slots.find((slot) => slot.id === 'name')).toMatchObject({ x: 155, y: 18, h: 28 });
    expect(plan.slots.find((slot) => slot.id === 'meta')).toMatchObject({ x: 155, y: 50, h: 19 });
  });

  it('separator/footer 在位置之后通栏堆叠，间隔 4 dots 且不越内容下界', () => {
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
    expect(plan.slots.find((slot) => slot.id === 'location')).toMatchObject({ y: 153, h: 23 });
    expect(plan.slots.find((slot) => slot.id === 'separator')).toMatchObject({ x: 16, y: 180, w: 288, h: 1 });
    expect(plan.slots.find((slot) => slot.id === 'footer')).toMatchObject({ x: 16, y: 185, w: 288, h: 19 });
    expect(plan.shortCode).toMatchObject({ y: 205, h: 19, fontPt: 5.5 });
  });

  it('20 字名称在 149 dots 右列显示 4 行，两行位置与颜色 meta 排到 H−37', () => {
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
    expect(nameSlot).toMatchObject({ x: 155, y: 18, w: 149, h: 112 });
    expect(nameSlot?.lines).toHaveLength(4);
    expect(nameSlot?.lines.join('')).toBe(name);
    expect(locationSlot).toMatchObject({ x: 16, y: 157, w: 288, h: 46 });
    expect(locationSlot?.lines).toHaveLength(2);
    expect((locationSlot?.y ?? 0) + (locationSlot?.h ?? 0)).toBe(203);
    expect(plan.shortCode).toMatchObject({ y: 205, h: 19, fontPt: 5.5, text: code });
    expect(plan.shortCode.y - ((locationSlot?.y ?? 0) + (locationSlot?.h ?? 0))).toBe(2);
  });

  it('20 字长名称在 45×30/48×30/48×40 预设也不截断且布局可行', () => {
    const code = 'GW-0123-1000123-0';
    for (const [widthDots, heightDots] of [
      [360, 240],
      [384, 240],
      [384, 320],
    ] as const) {
      const spec = itemSpec({
        size: { widthDots, heightDots },
        media: defaultMediaProfile(widthDots, heightDots),
      });
      const fields = buildLabelFields(spec, {
        name: '一二三四五六七八九十一二三四五六七八九十',
        location: '书房 · 收纳橱 · 第 1 层',
        meta: null,
        footer: null,
        shortCode: code,
      });
      expect(fields.warnings.some((warning) => warning.code === 'LABEL_TEXT_TRUNCATED')).toBe(false);
      const plan = buildLabelLayout(spec, fields.snapshot);
      expect(plan.issues).toEqual([]);
      expect(plan.shortCode.text).toBe(code);
    }
  });

  it('自然高度越界报 LABEL_SIZE_UNSUPPORTED', () => {
    const spec = itemSpec({
      fields: {
        name: { enabled: true, sizePt: 9, maxLines: 3, align: 'left' },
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

  it('极简版式 QR 居中，名称区自 QR 下方 8 dots 开始', () => {
    const spec = itemSpec({
      layout: 'minimal',
      size: { widthDots: 240, heightDots: 320 },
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
    expect(plan.qr).toMatchObject({ x: 52, y: 12, sizeDots: 135 });
    expect(plan.slots.find((slot) => slot.id === 'name')).toMatchObject({ y: 207, h: 24 });
  });

  it('30×40 极简四行名称在名称区居中，短码仍保留', () => {
    const spec = itemSpec({
      layout: 'minimal',
      size: { widthDots: 240, heightDots: 320 },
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
    expect(plan.qr).toMatchObject({ x: 52, y: 12, sizeDots: 135 });
    const nameSlot = plan.slots.find((slot) => slot.id === 'name');
    expect(nameSlot).toMatchObject({ y: 171, h: 96 });
    expect(nameSlot?.lines).toHaveLength(4);
    expect(plan.shortCode).toMatchObject({ y: 285, h: 19, fontPt: 5.5 });
  });
});

describe('字段快照与警告', () => {
  it('40×30 默认物品模板短内容 0 警告；槽位显示宽度正确', () => {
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

  it('历史位置快照的旧式分隔与紧凑分隔内容比较等价', () => {
    const legacy = snapshot();
    const current = buildLabelFields(itemSpec(), {
      name: legacy.name,
      location: legacy.location,
      meta: legacy.meta,
      footer: legacy.footer,
      shortCode: legacy.shortCode,
    }).snapshot;
    expect(current.location).toBe('书房·抽屉柜·左区');
    expect(sameFieldContent(legacy, current)).toBe(true);
    expect(sameFieldContent(legacy, { ...current, location: '书房·抽屉柜·右区' })).toBe(false);
  });

  it('长名称截断告警；minimal 槽位隐藏允许；item 家庭名隐私告警', () => {
    const longName = '这是一个非常非常非常非常长的物品名称会超过十五个显示字符';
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
      size: { heightDots: 240, widthDots: 320 },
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
        presetId: 'media-40x30-gap',
        paper: 'continuous',
        material: 'synthetic',
        print: { widthMm: 40.4, heightMm: 30.3, widthCorrectionPermille: 50, heightCorrectionPermille: -20 },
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
      widthDots: 320,
      heightDots: 240,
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
      widthDots: 320,
      heightDots: 240,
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
  it('默认 40×30 标准模板通过；介质预设与尺寸对应', () => {
    expect(specIssues(itemSpec())).toEqual([]);
    expect(specIssues(containerSpec(), 'container')).toEqual([]);
    expect(itemSpec().fields.name.sizePt).toBe(8);
    expect(itemSpec().fields.location.sizePt).toBe(6.5);
    expect(itemSpec().fields.name.maxLines).toBe(4);
    expect(itemSpec().fields.location.maxLines).toBe(2);
    expect(itemSpec().fields.meta.enabled).toBe(false);
    expect(containerSpec().fields.meta.enabled).toBe(true);
    expect(defaultMediaProfile(320, 240).presetId).toBe('media-40x30-gap');
    expect(defaultMediaProfile(360, 240).presetId).toBe('media-45x30-gap');
    expect(defaultMediaProfile(320, 320).presetId).toBe('custom');
  });

  it('kind 不符 / minimal 槽位 / 尺寸下限 / 介质不符 / footer 超长 均阻断', () => {
    expect(specIssues(itemSpec(), 'container').some((issue) => issue.code === 'LABEL_TEMPLATE_INVALID')).toBe(true);
    const minimal = itemSpec({
      layout: 'minimal',
      size: { widthDots: 320, heightDots: 320 },
      fields: { ...itemSpec().fields, meta: { enabled: true, sizePt: 5.5 } },
    });
    expect(specIssues(minimal).some((issue) => issue.code === 'LABEL_TEMPLATE_INVALID' && issue.field === 'spec.fields.meta')).toBe(true);
    const tooNarrow = itemSpec({ size: { widthDots: 212, heightDots: 240 } });
    expect(specIssues(tooNarrow).some((issue) => issue.code === 'LABEL_SIZE_UNSUPPORTED')).toBe(true);
    const presetMismatch = itemSpec({ size: { widthDots: 360, heightDots: 240 } });
    expect(specIssues(presetMismatch).some((issue) => issue.code === 'LABEL_SIZE_UNSUPPORTED' && issue.field === 'spec.media.presetId')).toBe(true);
    const badPrint = itemSpec({
      media: {
        ...itemSpec().media,
        print: { ...itemSpec().media.print, widthMm: 45 },
      },
    });
    expect(specIssues(badPrint).some((issue) => issue.code === 'LABEL_TEMPLATE_INVALID')).toBe(true);
    const longFooter = itemSpec({ fields: { ...itemSpec().fields, footer: { enabled: true, text: '一二三四五六七八九十一二三四五六七八九十一二三四五', sizePt: 5.5 } } });
    expect(specIssues(longFooter).some((issue) => issue.code === 'LABEL_TEMPLATE_INVALID' && issue.field === 'spec.fields.footer.text')).toBe(true);
  });

  it('极简版式最小高度随名称行数变化：7pt 四行需要 288 dots', () => {
    const minimalFour = (heightDots: number): LabelTemplateSpec =>
      itemSpec({
        layout: 'minimal',
        size: { widthDots: 240, heightDots },
        media: {
          ...itemSpec().media,
          presetId: 'custom',
          print: {
            widthMm: 30,
            heightMm: Math.round((heightDots / 8) * 10) / 10,
            widthCorrectionPermille: 0,
            heightCorrectionPermille: 0,
          },
        },
        fields: {
          ...itemSpec().fields,
          name: { enabled: true, sizePt: 7, maxLines: 4, align: 'left' },
          location: { ...itemSpec().fields.location, enabled: false },
        },
      });
    expect(specIssues(minimalFour(288))).toEqual([]);
    expect(
      specIssues(minimalFour(287)).some(
        (issue) => issue.code === 'LABEL_SIZE_UNSUPPORTED' && issue.field === 'spec.size.heightDots',
      ),
    ).toBe(true);
  });

  it('校准后打印宽高可保存（±10%），与 permille 派生值不一致仍阻断', () => {
    // 40×30 标称 40/30；宽 +50‰ → 指引 42.0；高 -20‰ → 29.4。
    const calibrated = itemSpec({
      media: {
        ...itemSpec().media,
        print: { widthMm: 42, heightMm: 29.4, widthCorrectionPermille: 50, heightCorrectionPermille: -20 },
      },
    });
    expect(specIssues(calibrated)).toEqual([]);
    // ±10% 边界仍可通过。
    const boundary = itemSpec({
      media: {
        ...itemSpec().media,
        print: { widthMm: 44, heightMm: 27, widthCorrectionPermille: 100, heightCorrectionPermille: -100 },
      },
    });
    expect(specIssues(boundary)).toEqual([]);
    // 打印宽高必须等于「标称 × 校准修正」派生值：仅写实测值、不写对应 permille 视为不一致。
    const inconsistent = itemSpec({
      media: {
        ...itemSpec().media,
        print: { widthMm: 40.4, heightMm: 30, widthCorrectionPermille: 0, heightCorrectionPermille: 0 },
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
        print: { widthMm: 44, heightMm: 30, widthCorrectionPermille: 101, heightCorrectionPermille: 0 },
      },
    });
    expect(
      specIssues(outOfRange).some(
        (issue) => issue.code === 'LABEL_TEMPLATE_INVALID' && issue.field === 'spec.media.print',
      ),
    ).toBe(true);
  });

  it('48mm 打印头上限 +100‰ 校准（52.8mm）通过共享结构与业务校验', () => {
    const spec = itemSpec({
      size: { widthDots: 384, heightDots: 320 },
      media: {
        presetId: 'media-48x40-gap',
        paper: 'gap',
        material: 'thermal',
        print: { widthMm: 52.8, heightMm: 44, widthCorrectionPermille: 100, heightCorrectionPermille: 100 },
        offsetDots: { x: 0, y: 0 },
        calibratedAt: null,
        note: '',
      },
    });
    expect(specIssues(spec)).toEqual([]);
    // 共享 schema 边界与业务校验同口径：合法校准值不得在结构层被拒。
    expect(LabelTemplateSpec.safeParse(spec).success).toBe(true);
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
