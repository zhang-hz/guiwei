/**
 * 标签字体覆盖与真实字体布局回归测试。
 *
 * 职责：用真实字体资产验证位置分隔符 U+00B7 被 CJK 子集覆盖、仅 mono 有的字符不会让缺字预检假通过，
 * 以及位置槽位在真实 CJK 度量下按紧凑分隔在右列一行放下、更长位置仍自然换行为两行。
 *
 * 边界：只读字体资产与纯函数布局；不访问数据库/网络，不渲染 PNG/PDF，不写文件。
 * 依赖方向：`fonts.ts`、`fields.ts`、`layout.ts`；渲染运行时不得依赖本测试模块。
 */
import { describe, expect, it } from 'vitest';

import type { LabelTemplateSpec } from '@guiwei/shared';

import { buildLabelFields } from '../fields.js';
import { defaultMediaProfile } from '../spec-policy.js';
import { createLabelFontContext, createLabelGlyphChecker } from './fonts.js';
import { buildLabelLayout, type LabelTextSlot } from './layout.js';

/** 60×40 系统默认物品模板 spec（名称 8pt、位置 6.5pt、meta 关闭）。 */
function defaultSpec(): LabelTemplateSpec {
  return {
    format: 1,
    dpi: 203,
    kind: 'item',
    layout: 'standard',
    size: { widthDots: 480, heightDots: 320 },
    media: defaultMediaProfile({ widthDots: 480, heightDots: 320 }),
    fields: {
      name: { enabled: true, sizePt: 8, maxLines: 4, align: 'left' },
      location: { enabled: true, sizePt: 6.5, maxLines: 2, align: 'left' },
      meta: { enabled: false, sizePt: 5.5 },
      footer: { enabled: false, text: '', sizePt: 5.5 },
      separator: false,
    },
  };
}

describe('标签字体覆盖', () => {
  it('CJK 子集覆盖位置分隔符；仅 mono 有的字符按缺字处理', () => {
    const context = createLabelFontContext();
    expect(context.assets.manifest.cjk.coverage).toMatchObject({
      gb2312: 7445,
      asciiPrintable: 95,
      locationSeparator: 1,
      totalCodePoints: 7541,
      missing: [],
    });
    expect(context.hasGlyph('·')).toBe(true);
    expect(context.missingGlyphs('书房·收纳柜')).toEqual([]);

    // 欧元符号在 mono 源字体中有字形、在 CJK 子集中没有；缺字预检不得用 mono 兜底。
    const euro = '€';
    const codePoint = euro.codePointAt(0) ?? 0;
    expect(context.cjkFont.glyphForCodePoint(codePoint).id).toBe(0);
    expect(context.monoFont.glyphForCodePoint(codePoint).id).not.toBe(0);
    expect(context.missingGlyphs(`价格${euro}`)).toEqual([euro]);
    expect(createLabelGlyphChecker().missingGlyphs(euro)).toEqual([euro]);
  });
});

describe('位置槽位真实字体布局', () => {
  it('截图路径收紧分隔后按真实 CJK 度量一行放下', () => {
    const spec = defaultSpec();
    const context = createLabelFontContext();
    const result = buildLabelFields(spec, {
      name: '咖啡豆',
      location: '书房 · 收纳柜 · 左区',
      meta: null,
      footer: null,
      shortCode: 'GW-0123-1000123-0',
    });
    expect(result.warnings).toEqual([]);
    expect(result.snapshot.location).toBe('书房·收纳柜·左区');
    expect(context.measureText('书房·收纳柜·左区', 6.5, 'cjk')).toBeLessThanOrEqual(239);

    const plan = buildLabelLayout(spec, result.snapshot, {
      measure: (text, sizePt, family) => context.measureText(text, sizePt, family),
    });
    expect(plan.issues).toEqual([]);
    const locationSlot = plan.slots.find((slot): slot is LabelTextSlot => slot.id === 'location');
    expect(locationSlot).toMatchObject({ x: 225, w: 239 });
    expect(locationSlot?.lines).toEqual(['书房·收纳柜·左区']);
    expect(locationSlot?.truncated).toBe(false);
    expect(locationSlot?.lines.join('')).toContain('·');
    expect(context.missingGlyphs(locationSlot?.lines.join('') ?? '')).toEqual([]);
  });

  it('更长位置按真实字体自然换行到两行且不截断', () => {
    const spec = defaultSpec();
    const context = createLabelFontContext();
    const result = buildLabelFields(spec, {
      name: '咖啡豆',
      location: '储物间 · 顶天立地收纳柜 · 左区 · 第 3 层 · 抽屉 2',
      meta: null,
      footer: null,
      shortCode: 'GW-0123-1000123-0',
    });
    expect(result.snapshot.location).toBe('储物间·顶天立地收纳柜·左区·第 3 层·抽屉 2');
    expect(result.warnings).toEqual([]);

    const plan = buildLabelLayout(spec, result.snapshot, {
      measure: (text, sizePt, family) => context.measureText(text, sizePt, family),
    });
    expect(plan.issues).toEqual([]);
    const locationSlot = plan.slots.find((slot): slot is LabelTextSlot => slot.id === 'location');
    expect(locationSlot?.lines).toHaveLength(2);
    expect(locationSlot?.truncated).toBe(false);
    expect(locationSlot?.lines.join('')).toContain('·');
  });

  it('40×30 右列名称与通栏位置在真实字体下均可行且不截断', () => {
    const spec: LabelTemplateSpec = {
      ...defaultSpec(),
      size: { widthDots: 320, heightDots: 240 },
      media: defaultMediaProfile({ widthDots: 320, heightDots: 240 }),
    };
    const context = createLabelFontContext();
    const result = buildLabelFields(spec, {
      name: '咖啡豆',
      location: '书房 · 收纳柜 · 左区',
      meta: null,
      footer: null,
      shortCode: 'GW-0123-1000123-0',
    });
    expect(result.warnings).toEqual([]);
    const plan = buildLabelLayout(spec, result.snapshot, {
      measure: (text, sizePt, family) => context.measureText(text, sizePt, family),
    });
    expect(plan.issues).toEqual([]);
    const nameSlot = plan.slots.find((slot): slot is LabelTextSlot => slot.id === 'name');
    const locationSlot = plan.slots.find((slot): slot is LabelTextSlot => slot.id === 'location');
    expect(nameSlot).toMatchObject({ x: 143, w: 161 });
    expect(nameSlot?.lines).toEqual(['咖啡豆']);
    expect(locationSlot).toMatchObject({ x: 16, w: 288 });
    expect(locationSlot?.truncated).toBe(false);
    expect(context.missingGlyphs(locationSlot?.lines.join('') ?? '')).toEqual([]);
  });
});
