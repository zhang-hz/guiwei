import { describe, expect, it } from 'vitest';

import { LabelTemplateSpec } from '@guiwei/shared';
import type { LabelFieldsSnapshot } from '@guiwei/shared';

import { buildLabelFields, displayWidth, slotGeometry, truncateToLines } from './fields.js';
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
 * 覆盖：显示宽度与截断、字段快照警告、展示状态优先级、内容更新判定、summary 分桶、
 * renderKey/previewKey/batchKey 稳定性与介质剔除、spec 业务校验、家庭时区自然日边界。
 *
 * 依据：设计 §5.6、§7.3、§8.1–§8.2、§8.6–§8.8、§10.7。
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
      name: { enabled: true, sizePt: 7, maxLines: 3, align: 'left' },
      location: { enabled: true, sizePt: 6, maxLines: 2, align: 'left' },
      meta: { enabled: false, sizePt: 5.5 },
      footer: { enabled: false, text: '', sizePt: 5.5 },
      separator: false,
    },
    ...overrides,
  };
}

/** 容器标准模板 spec（meta=件数默认开）。 */
function containerSpec(): LabelTemplateSpec {
  return itemSpec({
    kind: 'container',
    fields: {
      ...itemSpec().fields,
      meta: { enabled: true, sizePt: 5.5 },
    },
  });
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

  it('40×30 标准模板槽位几何与 §8.2 容量表一致', () => {
    const spec = itemSpec();
    expect(slotGeometry(spec, 'name')).toEqual({ widthDots: 100, columnsPerLine: 10 });
    expect(slotGeometry(spec, 'location')).toEqual({ widthDots: 100, columnsPerLine: 11 });
    expect(slotGeometry(spec, 'shortCode')).toEqual({ widthDots: 288, columnsPerLine: 29 });
  });

  it('按显示列截断并加省略号；不超 maxLines 容量', () => {
    const result = truncateToLines('一二三四五六七八九十十一十二', 10, 2);
    expect(result.truncated).toBe(true);
    expect(result.text.endsWith('…')).toBe(true);
    expect(displayWidth(result.text)).toBeLessThanOrEqual(20);
    expect(truncateToLines('短名', 10, 2).truncated).toBe(false);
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
    expect(result.snapshot.displayWidths.location).toBe(20);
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

  it('容器默认 meta=件数；字号过小告警阈值', () => {
    const spec = containerSpec();
    const result = buildLabelFields(spec, {
      name: '收纳盒',
      location: '书房',
      meta: '12 件',
      footer: null,
      shortCode: 'GW-0001-2000001-3',
    });
    expect(result.snapshot.meta).toBe('12 件');
    expect(result.warnings.filter((warning) => warning.code === 'LABEL_FONT_TOO_SMALL')).toEqual([]);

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
      computeRenderKey({ spec: itemSpec(), fields, payload, variant: 'png_1x', rendererVersion: 'label-renderer/2', fontSha256: 'a'.repeat(64) }),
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
