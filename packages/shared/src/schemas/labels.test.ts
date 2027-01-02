/**
 * 标签模板/介质/预览/批量/记录 DTO 结构测试（契约形状）。
 *
 * 覆盖：默认 40×30 spec 与保留的 60×40 spec 可解析且默认值补齐、尺寸/介质预设与成对校验、
 * minimal/standard 取值、模板 CRUD 请求、批量预检状态、记录视图两种尺寸快照。
 * 权威：`docs/architecture/implementation/data-and-api.md` §7.19；
 * `docs/design/pages/label-template-editor.md`；`docs/design/pages/label-batch.md`。
 */
import { describe, expect, it } from 'vitest';

import { LabelLocationPrint } from '../enums.js';
import {
  BatchPreflightResponse,
  BatchRenderRequest,
  CreateLabelPrintRequest,
  CreateLabelTemplateRequest,
  DEFAULT_LABEL_SIZE_DOTS,
  LABEL_DEFAULT_HEIGHT_DOTS,
  LABEL_DEFAULT_WIDTH_DOTS,
  LABEL_PRINT_GUIDE_MM_LIMITS,
  LABEL_SIZE_PRESETS,
  LabelPdfRenderQuery,
  LabelPngRenderQuery,
  LabelPreviewRequest,
  LabelPrintView,
  LabelTemplateSpec,
  LabelTemplateView,
  MEDIA_PRESETS,
  PatchLabelTemplateRequest,
  labelMediaPresetFor,
  labelSizePresetFor,
} from './labels.js';

const ID = '018f0e4a-7b2c-7d10-9a11-2b3c4d5e6f70';
const TIME = '2026-11-28T09:00:00Z';

/** 默认 40×30 物品模板 spec（与新增系统模板同源）。 */
const DEFAULT_SPEC = {
  format: 1 as const,
  dpi: 203 as const,
  kind: 'item' as const,
  layout: 'standard' as const,
  size: { widthDots: 320, heightDots: 240 },
  media: {
    presetId: 'media-40x30-gap' as const,
    paper: 'gap' as const,
    material: 'thermal' as const,
    print: {
      widthMm: 40,
      heightMm: 30,
      widthCorrectionPermille: 0,
      heightCorrectionPermille: 0,
    },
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
};

/** 保留的 60×40 物品模板 spec（既有模板/快照形状）。 */
const SPEC_60X40 = {
  ...DEFAULT_SPEC,
  size: { widthDots: 480, heightDots: 320 },
  media: {
    ...DEFAULT_SPEC.media,
    presetId: 'media-60x40-gap' as const,
    print: { ...DEFAULT_SPEC.media.print, widthMm: 60, heightMm: 40 },
  },
};

describe('尺寸与介质预设', () => {
  it('支持 40×30（默认）与 60×40 两种尺寸预设', () => {
    expect(LABEL_SIZE_PRESETS).toEqual([
      { presetId: 'size-40x30', widthDots: 320, heightDots: 240 },
      { presetId: 'size-60x40', widthDots: 480, heightDots: 320 },
    ]);
    expect(DEFAULT_LABEL_SIZE_DOTS).toEqual({ widthDots: 320, heightDots: 240 });
    expect([LABEL_DEFAULT_WIDTH_DOTS, LABEL_DEFAULT_HEIGHT_DOTS]).toEqual([320, 240]);
    expect(labelSizePresetFor(320, 240)?.presetId).toBe('size-40x30');
    expect(labelSizePresetFor(480, 320)?.presetId).toBe('size-60x40');
    expect(labelSizePresetFor(360, 240)).toBeUndefined();
  });

  it('支持 media-40x30-gap 与 media-60x40-gap 两种介质预设并按尺寸配对', () => {
    expect(MEDIA_PRESETS).toEqual([
      { presetId: 'media-40x30-gap', widthMm: 40, heightMm: 30, paper: 'gap' },
      { presetId: 'media-60x40-gap', widthMm: 60, heightMm: 40, paper: 'gap' },
    ]);
    expect(labelMediaPresetFor(320, 240)?.presetId).toBe('media-40x30-gap');
    expect(labelMediaPresetFor(480, 320)?.presetId).toBe('media-60x40-gap');
    expect(labelMediaPresetFor(360, 240)).toBeUndefined();
  });
});

describe('模板 spec', () => {
  it('默认 40×30 spec 与保留的 60×40 spec 均解析成功', () => {
    expect(LabelTemplateSpec.safeParse(DEFAULT_SPEC).success).toBe(true);
    expect(LabelTemplateSpec.safeParse(SPEC_60X40).success).toBe(true);
  });

  it('拒绝其它尺寸、不成对尺寸/介质与非法尺寸预设', () => {
    expect(
      LabelTemplateSpec.safeParse({ ...DEFAULT_SPEC, size: { widthDots: 360, heightDots: 240 } }).success,
    ).toBe(false);
    // 宽高必须成对：40×30 与 60×40 之外的组合拒绝。
    expect(
      LabelTemplateSpec.safeParse({ ...DEFAULT_SPEC, size: { widthDots: 320, heightDots: 320 } }).success,
    ).toBe(false);
    expect(
      LabelTemplateSpec.safeParse({ ...DEFAULT_SPEC, size: { widthDots: 480, heightDots: 240 } }).success,
    ).toBe(false);
    // 尺寸与介质预设必须成对。
    expect(
      LabelTemplateSpec.safeParse({
        ...DEFAULT_SPEC,
        media: { ...DEFAULT_SPEC.media, presetId: 'media-60x40-gap' },
      }).success,
    ).toBe(false);
    expect(
      LabelTemplateSpec.safeParse({
        ...SPEC_60X40,
        media: { ...SPEC_60X40.media, presetId: 'media-40x30-gap' },
      }).success,
    ).toBe(false);
    expect(
      LabelTemplateSpec.safeParse({
        ...DEFAULT_SPEC,
        media: { ...DEFAULT_SPEC.media, presetId: 'media-45x30-gap' },
      }).success,
    ).toBe(false);
    expect(LabelTemplateSpec.safeParse({ ...SPEC_60X40, size: { widthDots: 477, heightDots: 320 } }).success).toBe(
      false,
    );
    const fractional = { ...SPEC_60X40, size: { widthDots: 480.5, heightDots: 320 } };
    expect(LabelTemplateSpec.safeParse(fractional).success).toBe(false);
  });

  it('名称最多 4 行，5 行被拒绝', () => {
    const fourLines = {
      ...DEFAULT_SPEC,
      fields: { ...DEFAULT_SPEC.fields, name: { ...DEFAULT_SPEC.fields.name, maxLines: 4 } },
    };
    expect(LabelTemplateSpec.safeParse(fourLines).success).toBe(true);
    const fiveLines = {
      ...fourLines,
      fields: { ...fourLines.fields, name: { ...fourLines.fields.name, maxLines: 5 } },
    };
    expect(LabelTemplateSpec.safeParse(fiveLines).success).toBe(false);
  });

  it('40×30 与 60×40 下 minimal 版式均可解析（槽位规则由服务端校验）', () => {
    for (const base of [DEFAULT_SPEC, SPEC_60X40]) {
      const minimal = {
        ...base,
        layout: 'minimal' as const,
        fields: {
          name: { enabled: true as const, sizePt: 7, maxLines: 2, align: 'center' as const },
          location: { enabled: false, sizePt: 6, maxLines: 2, align: 'left' as const },
          meta: { enabled: false, sizePt: 5.5 },
          footer: { enabled: false, text: '', sizePt: 5.5 },
          separator: false,
        },
      };
      expect(LabelTemplateSpec.safeParse(minimal).success).toBe(true);
    }
  });

  it('拒绝名称槽位关闭与未知字段', () => {
    const nameOff = {
      ...DEFAULT_SPEC,
      fields: { ...DEFAULT_SPEC.fields, name: { enabled: false, sizePt: 7, maxLines: 3, align: 'left' } },
    };
    expect(LabelTemplateSpec.safeParse(nameOff).success).toBe(false);
    expect(LabelTemplateSpec.safeParse({ ...DEFAULT_SPEC, extra: 1 }).success).toBe(false);
  });
});

describe('模板/预览/批量/记录请求', () => {
  it('新建模板 spec 与 copyFromId 至少一个', () => {
    expect(CreateLabelTemplateRequest.safeParse({ kind: 'item', copyFromId: ID }).success).toBe(true);
    expect(CreateLabelTemplateRequest.safeParse({ kind: 'item', spec: DEFAULT_SPEC }).success).toBe(true);
    expect(CreateLabelTemplateRequest.safeParse({ kind: 'item', spec: SPEC_60X40 }).success).toBe(true);
    expect(CreateLabelTemplateRequest.safeParse({ kind: 'item' }).success).toBe(false);
  });

  it('PATCH 模板至少一个字段', () => {
    expect(PatchLabelTemplateRequest.safeParse({ name: '我的模板' }).success).toBe(true);
    expect(PatchLabelTemplateRequest.safeParse({}).success).toBe(false);
  });

  it('预览请求与模板视图（两种尺寸）', () => {
    expect(LabelPreviewRequest.safeParse({ templateId: ID, sampleCodeId: ID }).success).toBe(true);
    expect(LabelPreviewRequest.safeParse({ spec: DEFAULT_SPEC }).success).toBe(true);
    for (const spec of [DEFAULT_SPEC, SPEC_60X40]) {
      const view = {
        id: ID,
        familyId: ID,
        kind: 'item',
        name: '我的模板',
        spec,
        isDefault: true,
        system: false,
        createdAt: TIME,
        updatedAt: TIME,
      };
      expect(LabelTemplateView.safeParse(view).success).toBe(true);
      expect(LabelTemplateView.safeParse({ ...view, system: true, familyId: null }).success).toBe(true);
    }
  });

  it('位置打印模式：四种取值，缺省按 auto，非法值被拒绝', () => {
    expect(LabelLocationPrint.options).toEqual(['auto', 'off', 'full', 'relative']);
    for (const locationPrint of ['auto', 'off', 'full', 'relative'] as const) {
      expect(LabelPreviewRequest.safeParse({ kind: 'item', locationPrint }).success).toBe(true);
      expect(LabelPngRenderQuery.safeParse({ locationPrint }).success).toBe(true);
      expect(LabelPdfRenderQuery.safeParse({ locationPrint }).success).toBe(true);
      expect(BatchRenderRequest.safeParse({ codeIds: [ID], locationPrint }).success).toBe(true);
      expect(
        CreateLabelPrintRequest.safeParse({
          action: 'exported',
          variant: 'png_2x',
          locationPrint,
          items: [{ codeId: ID, renderKey: 'a'.repeat(64) }],
        }).success,
      ).toBe(true);
    }
    expect(LabelPreviewRequest.safeParse({ kind: 'item', locationPrint: 'legacy' }).success).toBe(false);
    expect(LabelPngRenderQuery.safeParse({ locationPrint: 'legacy' }).success).toBe(false);
    expect(BatchRenderRequest.safeParse({ codeIds: [ID], locationPrint: 'legacy' }).success).toBe(false);
    // 缺省不写入 locationPrint；服务端按 auto 解析。
    const preview = LabelPreviewRequest.safeParse({ kind: 'item' });
    expect(preview.success).toBe(true);
    if (preview.success) expect(preview.data.locationPrint).toBeUndefined();
    const batch = BatchRenderRequest.safeParse({ codeIds: [ID] });
    if (batch.success) expect(batch.data.locationPrint).toBeUndefined();
  });

  it('批量请求 codeIds 去重前 1..100，dryRun 默认 false', () => {
    const parsed = BatchRenderRequest.safeParse({ codeIds: [ID] });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.dryRun).toBe(false);
    }
    expect(BatchRenderRequest.safeParse({ codeIds: [] }).success).toBe(false);
  });

  it('批量预检响应三状态与计数', () => {
    const response = {
      counts: { printable: 1, needsAdjust: 1, skipped: 1 },
      items: [
        { codeId: ID, status: 'printable', errors: [], warnings: [] },
        {
          codeId: ID,
          status: 'needsAdjust',
          errors: [{ code: 'LABEL_FIELD_MISSING', message: '名称为空' }],
          warnings: [],
        },
        { codeId: ID, status: 'skipped', reason: 'code_retired', errors: [], warnings: [] },
      ],
    };
    expect(BatchPreflightResponse.safeParse(response).success).toBe(true);
  });

  it('记录视图含当前快照与重打门禁（保留 60×40 与 40×30）', () => {
    const records = [
      { spec: SPEC_60X40, name: 'item-standard-60x40', widthDots: 480, heightDots: 320 },
      { spec: DEFAULT_SPEC, name: 'item-standard-40x30', widthDots: 320, heightDots: 240 },
    ];
    for (const entry of records) {
      const record = {
        id: ID,
        code: 'GW-0123-1000123-0',
        codeId: ID,
        action: 'exported',
        entityType: 'item',
        entityId: ID,
        entityNameSnapshot: '示例物品',
        templateId: null,
        templateNameSnapshot: entry.name,
        templateSnapshot: entry.spec,
        fieldsSnapshot: {
          name: '示例物品',
          location: '书房 · 抽屉柜 · 左区',
          meta: null,
          footer: null,
          shortCode: 'GW-0123-1000123-0',
          displayWidths: { name: 8, location: 12, meta: 0, footer: 0 },
        },
        variant: 'png_1x',
        widthDots: entry.widthDots,
        heightDots: entry.heightDots,
        renderKey: 'b'.repeat(64),
        rendererVersion: 'label-renderer/7',
        createdAt: TIME,
        actorName: null,
        canReprint: true,
        disabledReason: null,
      };
      expect(LabelPrintView.safeParse(record).success).toBe(true);
    }
  });
});

describe('介质打印指引范围（校准后宽高）', () => {
  /** 按校准后宽高构造指定尺寸的 spec；只用于结构校验。 */
  function specWithGuide(
    base: typeof DEFAULT_SPEC | typeof SPEC_60X40,
    options: {
      widthMm: number;
      heightMm: number;
      widthCorrectionPermille?: number;
      heightCorrectionPermille?: number;
    },
  ): Record<string, unknown> {
    return {
      ...base,
      media: {
        ...base.media,
        print: {
          widthMm: options.widthMm,
          heightMm: options.heightMm,
          widthCorrectionPermille: options.widthCorrectionPermille ?? 0,
          heightCorrectionPermille: options.heightCorrectionPermille ?? 0,
        },
      },
    };
  }

  it('范围覆盖 40×30 与 60×40 的 ±100‰ 校准区间', () => {
    expect(LABEL_PRINT_GUIDE_MM_LIMITS).toEqual({
      widthMm: { min: 36, max: 66 },
      heightMm: { min: 27, max: 44 },
    });
  });

  it('40×30 的 +100‰（44mm/33mm）与 -100‰（36mm/27mm）可解析', () => {
    expect(
      LabelTemplateSpec.safeParse(
        specWithGuide(DEFAULT_SPEC, {
          widthMm: 44,
          heightMm: 33,
          widthCorrectionPermille: 100,
          heightCorrectionPermille: 100,
        }),
      ).success,
    ).toBe(true);
    expect(
      LabelTemplateSpec.safeParse(
        specWithGuide(DEFAULT_SPEC, {
          widthMm: 36,
          heightMm: 27,
          widthCorrectionPermille: -100,
          heightCorrectionPermille: -100,
        }),
      ).success,
    ).toBe(true);
  });

  it('60×40 的 +100‰（66mm/44mm）与 -100‰（54mm/36mm）可解析', () => {
    expect(
      LabelTemplateSpec.safeParse(
        specWithGuide(SPEC_60X40, {
          widthMm: 66,
          heightMm: 44,
          widthCorrectionPermille: 100,
          heightCorrectionPermille: 100,
        }),
      ).success,
    ).toBe(true);
    expect(
      LabelTemplateSpec.safeParse(
        specWithGuide(SPEC_60X40, {
          widthMm: 54,
          heightMm: 36,
          widthCorrectionPermille: -100,
          heightCorrectionPermille: -100,
        }),
      ).success,
    ).toBe(true);
  });

  it('超出两尺寸校准并集的打印宽高仍被结构校验拒绝', () => {
    const cases = [
      specWithGuide(SPEC_60X40, { widthMm: 66.1, heightMm: 40 }),
      specWithGuide(SPEC_60X40, { widthMm: 60, heightMm: 44.1 }),
      specWithGuide(DEFAULT_SPEC, { widthMm: 35.9, heightMm: 30 }),
      specWithGuide(DEFAULT_SPEC, { widthMm: 40, heightMm: 26.9 }),
    ];
    for (const spec of cases) {
      expect(LabelTemplateSpec.safeParse(spec).success).toBe(false);
    }
  });
});
