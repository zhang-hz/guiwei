/**
 * 标签模板/介质/预览/批量/记录 DTO 结构测试（契约形状）。
 *
 * 覆盖：默认 60×40 spec 可解析且默认值补齐、唯一尺寸/介质预设常量、
 * minimal/standard 取值、模板 CRUD 请求、批量预检状态、记录视图当前格式快照。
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
} from './labels.js';

const ID = '018f0e4a-7b2c-7d10-9a11-2b3c4d5e6f70';
const TIME = '2026-11-28T09:00:00Z';

/** 默认 60×40 物品模板 spec（与迁移后的系统模板同源）。 */
const DEFAULT_SPEC = {
  format: 1 as const,
  dpi: 203 as const,
  kind: 'item' as const,
  layout: 'standard' as const,
  size: { widthDots: 480, heightDots: 320 },
  media: {
    presetId: 'media-60x40-gap' as const,
    paper: 'gap' as const,
    material: 'thermal' as const,
    print: {
      widthMm: 60,
      heightMm: 40,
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

describe('尺寸与介质预设', () => {
  it('唯一尺寸预设 size-60x40（480×320）', () => {
    expect(LABEL_SIZE_PRESETS).toEqual([
      { presetId: 'size-60x40', widthDots: 480, heightDots: 320 },
    ]);
  });

  it('唯一介质预设 media-60x40-gap（60×40 毫米缝标）', () => {
    expect(MEDIA_PRESETS).toEqual([
      { presetId: 'media-60x40-gap', widthMm: 60, heightMm: 40, paper: 'gap' },
    ]);
  });
});

describe('模板 spec', () => {
  it('默认 60×40 spec 解析成功', () => {
    expect(LabelTemplateSpec.safeParse(DEFAULT_SPEC).success).toBe(true);
  });

  it('拒绝旧尺寸、超宽与非整数 dots', () => {
    expect(
      LabelTemplateSpec.safeParse({ ...DEFAULT_SPEC, size: { widthDots: 320, heightDots: 240 } }).success,
    ).toBe(false);
    expect(
      LabelTemplateSpec.safeParse({
        ...DEFAULT_SPEC,
        media: { ...DEFAULT_SPEC.media, presetId: 'media-40x30-gap' },
      }).success,
    ).toBe(false);
    expect(LabelTemplateSpec.safeParse({ ...DEFAULT_SPEC, size: { widthDots: 477, heightDots: 320 } }).success).toBe(
      false,
    );
    const tooWide = { ...DEFAULT_SPEC, size: { widthDots: 400, heightDots: 240 } };
    expect(LabelTemplateSpec.safeParse(tooWide).success).toBe(false);
    const fractional = { ...DEFAULT_SPEC, size: { widthDots: 480.5, heightDots: 320 } };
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

  it('60×40 下 minimal 版式可解析（槽位规则由服务端校验）', () => {
    const minimal = {
      ...DEFAULT_SPEC,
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
    expect(CreateLabelTemplateRequest.safeParse({ kind: 'item' }).success).toBe(false);
  });

  it('PATCH 模板至少一个字段', () => {
    expect(PatchLabelTemplateRequest.safeParse({ name: '我的模板' }).success).toBe(true);
    expect(PatchLabelTemplateRequest.safeParse({}).success).toBe(false);
  });

  it('预览请求与模板视图', () => {
    expect(LabelPreviewRequest.safeParse({ templateId: ID, sampleCodeId: ID }).success).toBe(true);
    expect(LabelPreviewRequest.safeParse({ spec: DEFAULT_SPEC }).success).toBe(true);
    const view = {
      id: ID,
      familyId: ID,
      kind: 'item',
      name: '我的模板',
      spec: DEFAULT_SPEC,
      isDefault: true,
      system: false,
      createdAt: TIME,
      updatedAt: TIME,
    };
    expect(LabelTemplateView.safeParse(view).success).toBe(true);
    expect(LabelTemplateView.safeParse({ ...view, system: true, familyId: null }).success).toBe(true);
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

  it('记录视图含当前快照与重打门禁', () => {
    const record = {
      id: ID,
      code: 'GW-0123-1000123-0',
      codeId: ID,
      action: 'exported',
      entityType: 'item',
      entityId: ID,
      entityNameSnapshot: '示例物品',
      templateId: null,
      templateNameSnapshot: 'item-standard-60x40',
      templateSnapshot: DEFAULT_SPEC,
      fieldsSnapshot: {
        name: '示例物品',
        location: '书房 · 抽屉柜 · 左区',
        meta: null,
        footer: null,
        shortCode: 'GW-0123-1000123-0',
        displayWidths: { name: 8, location: 12, meta: 0, footer: 0 },
      },
      variant: 'png_1x',
      widthDots: 480,
      heightDots: 320,
      renderKey: 'b'.repeat(64),
      rendererVersion: 'label-renderer/1',
      createdAt: TIME,
      actorName: null,
      canReprint: true,
      disabledReason: null,
    };
    expect(LabelPrintView.safeParse(record).success).toBe(true);
  });
});

describe('介质打印指引范围（校准后宽高）', () => {
  /** 按校准后宽高构造当前 60×40 spec；只用于结构校验。 */
  function specWithGuide(options: {
    widthMm: number;
    heightMm: number;
    widthCorrectionPermille?: number;
    heightCorrectionPermille?: number;
  }): Record<string, unknown> {
    return {
      ...DEFAULT_SPEC,
      media: {
        ...DEFAULT_SPEC.media,
        print: {
          widthMm: options.widthMm,
          heightMm: options.heightMm,
          widthCorrectionPermille: options.widthCorrectionPermille ?? 0,
          heightCorrectionPermille: options.heightCorrectionPermille ?? 0,
        },
      },
    };
  }

  it('范围由 60×40 尺寸 × ±100‰ 派生：覆盖完整 ±10% 校准区间', () => {
    expect(LABEL_PRINT_GUIDE_MM_LIMITS).toEqual({
      widthMm: { min: 54, max: 66 },
      heightMm: { min: 36, max: 44 },
    });
  });

  it('60×40 的 +100‰（66mm/44mm）与 -100‰（54mm/36mm）可解析', () => {
    const widened = specWithGuide({
      widthMm: 66,
      heightMm: 44,
      widthCorrectionPermille: 100,
      heightCorrectionPermille: 100,
    });
    expect(LabelTemplateSpec.safeParse(widened).success).toBe(true);
    const narrowed = specWithGuide({
      widthMm: 54,
      heightMm: 36,
      widthCorrectionPermille: -100,
      heightCorrectionPermille: -100,
    });
    expect(LabelTemplateSpec.safeParse(narrowed).success).toBe(true);
  });

  it('超出派生范围的打印宽高仍被结构校验拒绝', () => {
    const cases = [
      specWithGuide({ widthMm: 66.1, heightMm: 40 }),
      specWithGuide({ widthMm: 53.9, heightMm: 40 }),
      specWithGuide({ widthMm: 60, heightMm: 44.1 }),
      specWithGuide({ widthMm: 60, heightMm: 35.9 }),
    ];
    for (const spec of cases) {
      expect(LabelTemplateSpec.safeParse(spec).success).toBe(false);
    }
  });
});
