/**
 * 标签渲染前校验：模板 spec / 尺寸 / 介质档案 / 字段 / 短码类型 / 字体覆盖的聚合阻断项。
 *
 * 职责：在真正渲染前把所有可判定的阻断原因一次性聚合为 `LabelFieldIssue[]`（设计 §8.7
 * 「422 聚合全部阻断」的渲染侧防线），供渲染器拒绝请求与自测断言使用；权威 422 入口仍由
 * labels 模块的 spec 校验负责（本函数是渲染端口内的防御，不改变 S2 的校验口径）。
 *
 * 边界：不修改 spec、不读 DB、不渲染；字体覆盖通过注入的 `LabelGlyphCheckerPort` 完成，
 * 未注入时跳过字形检查（渲染器始终注入）。不判断实体归属/码状态（由 labels 服务层判定）。
 *
 * 依赖方向：`@guiwei/shared`（schema 常量/纯函数）、`../errors.js`（问题类型）、
 * `../render-port.js`（字形检查端口）、`constants.ts`（尺寸/介质对应表）、`../fields.js`（显示列）。
 *
 * 关键不变量：
 * - 阻断项顺序稳定（spec→尺寸→介质→字段→短码类型→字形），同输入同顺序；
 * - 介质档案不参与像素，但「预设尺寸↔presetId 对应」「print mm=标称 mm × 校准修正（±0.05）」
 *   「修正/偏移范围」属保存/预览阻断项，必须在渲染前拒绝；
 * - 缺字只报告字符，不渲染 tofu；detail 字符数在渲染错误里截到 ≤3。
 */
import {
  calibratedMmFromDots,
  parseLabelCode,
  type LabelFieldsSnapshot,
  type LabelTemplateSpec,
} from '@guiwei/shared';

import type { LabelFieldIssue } from '../errors.js';
import { displayWidth } from '../fields.js';
import type { LabelGlyphCheckerPort } from '../render-port.js';
import { LABEL_SIZE_LIMITS, MEDIA_PRESET_BY_SIZE, RENDER_SIZE_PRESETS, lineHeightDotsFor } from './constants.js';
import { buildLabelLayout, type LabelTextMeasure } from './layout.js';

/** 渲染前校验输入。 */
export interface LabelRenderPrecheckInput {
  /** 模板 spec（含 media）。 */
  readonly spec: LabelTemplateSpec;
  /** 字段快照。 */
  readonly fields: LabelFieldsSnapshot;
  /** 二维码载荷（`https://{origin}/s/{CODE}`）。 */
  readonly payload: string;
}

/** 校验选项。 */
export interface LabelRenderPrecheckOptions {
  /** 字体覆盖检查端口；缺省跳过字形检查（仅测试用，生产渲染器必须注入）。 */
  readonly glyphChecker?: LabelGlyphCheckerPort;
  /** 文本测量实现（传入真实字体度量时布局阻断项与渲染一致；默认显示列模型）。 */
  readonly measure?: LabelTextMeasure;
}

/** 介质档案运行时形状（防御 JSONB 数据；类型层由 shared schema 保证）。 */
interface MediaProfileShape {
  readonly presetId?: unknown;
  readonly paper?: unknown;
  readonly material?: unknown;
  readonly print?: {
    readonly widthMm?: unknown;
    readonly heightMm?: unknown;
    readonly widthCorrectionPermille?: unknown;
    readonly heightCorrectionPermille?: unknown;
  };
  readonly offsetDots?: { readonly x?: unknown; readonly y?: unknown };
  readonly calibratedAt?: unknown;
  readonly note?: unknown;
}

/** 判断有限数字。 */
function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/** 判断整数。 */
function isInteger(value: unknown): value is number {
  return isFiniteNumber(value) && Number.isInteger(value);
}

/** 校验模板 spec 的固定字段与枚举。 */
function validateSpecShape(spec: LabelTemplateSpec, issues: LabelFieldIssue[]): void {
  if (spec.format !== 1) {
    issues.push({ code: 'LABEL_TEMPLATE_INVALID', field: 'format', message: '模板格式版本不受支持' });
  }
  if (spec.dpi !== 203) {
    issues.push({ code: 'LABEL_TEMPLATE_INVALID', field: 'dpi', message: '标签 DPI 必须为 203' });
  }
  if (spec.kind !== 'item' && spec.kind !== 'container') {
    issues.push({ code: 'LABEL_TEMPLATE_INVALID', field: 'kind', message: '模板类型非法' });
  }
  if (spec.layout !== 'standard' && spec.layout !== 'minimal') {
    issues.push({ code: 'LABEL_TEMPLATE_INVALID', field: 'layout', message: '版式类型非法' });
  }
  if (spec.fields === undefined || spec.fields === null || typeof spec.fields !== 'object') {
    issues.push({ code: 'LABEL_TEMPLATE_INVALID', field: 'fields', message: '模板字段配置缺失' });
  }
}

/** 校验尺寸范围（与布局的几何下限互补）。 */
function validateSize(spec: LabelTemplateSpec, issues: LabelFieldIssue[]): void {
  const { widthDots, heightDots } = spec.size ?? ({} as LabelTemplateSpec['size']);
  if (!isInteger(widthDots) || !isInteger(heightDots)) {
    issues.push({ code: 'LABEL_SIZE_UNSUPPORTED', field: 'size', message: '标签尺寸必须是整数 dots' });
    return;
  }
  if (widthDots < LABEL_SIZE_LIMITS.widthDots.min || widthDots > LABEL_SIZE_LIMITS.widthDots.max) {
    issues.push({ code: 'LABEL_SIZE_UNSUPPORTED', field: 'size', message: '标签宽度超出打印头范围（26.5–48mm）' });
  }
  if (heightDots < LABEL_SIZE_LIMITS.heightDots.min || heightDots > LABEL_SIZE_LIMITS.heightDots.max) {
    issues.push({ code: 'LABEL_SIZE_UNSUPPORTED', field: 'size', message: '标签高度超出允许范围（30–100mm）' });
  }
}

/**
 * 校验介质档案：预设↔尺寸对应 + print 校准后 mm + 校准/偏移范围 + 枚举。
 *
 * @param spec 模板 spec。
 * @param issues 追加阻断项。
 * @remarks `print.widthMm/heightMm` 存打印指引实际输入值 = 标称 mm × (1 + permille/1000)
 * （1 位小数，±0.05）；校准值只影响指引数值，不参与 renderKey 与渲染字节。
 */
function validateMedia(spec: LabelTemplateSpec, issues: LabelFieldIssue[]): void {
  const media = spec.media as unknown as MediaProfileShape | undefined;
  if (media === undefined || media === null || typeof media !== 'object') {
    issues.push({ code: 'LABEL_TEMPLATE_INVALID', field: 'media', message: '介质档案缺失' });
    return;
  }
  const widthDots = spec.size.widthDots;
  const heightDots = spec.size.heightDots;
  const widthMm = widthDots / 8;
  const heightMm = heightDots / 8;
  const presetKey = `${widthMm}x${heightMm}`;
  const expectedPreset = MEDIA_PRESET_BY_SIZE[presetKey];
  const presetId = media.presetId;
  if (expectedPreset === undefined) {
    if (presetId !== 'custom') {
      issues.push({
        code: 'LABEL_SIZE_UNSUPPORTED',
        field: 'media.presetId',
        message: '自定义尺寸必须使用自定义介质预设',
      });
    }
  } else if (presetId !== expectedPreset) {
    issues.push({
      code: 'LABEL_SIZE_UNSUPPORTED',
      field: 'media.presetId',
      message: `该尺寸必须使用介质预设 ${expectedPreset}`,
    });
  }
  if (media.paper !== 'gap' && media.paper !== 'continuous') {
    issues.push({ code: 'LABEL_TEMPLATE_INVALID', field: 'media.paper', message: '纸张形态非法' });
  }
  if (media.material !== 'thermal' && media.material !== 'synthetic') {
    issues.push({ code: 'LABEL_TEMPLATE_INVALID', field: 'media.material', message: '介质材质非法' });
  }
  const print = media.print;
  if (print === null || print === undefined || typeof print !== 'object') {
    issues.push({ code: 'LABEL_TEMPLATE_INVALID', field: 'media.print', message: '打印指引数值缺失' });
    return;
  }
  const expectedWidthMm = calibratedMmFromDots(
    widthDots,
    isFiniteNumber(print.widthCorrectionPermille) ? print.widthCorrectionPermille : 0,
  );
  const expectedHeightMm = calibratedMmFromDots(
    heightDots,
    isFiniteNumber(print.heightCorrectionPermille) ? print.heightCorrectionPermille : 0,
  );
  if (!isFiniteNumber(print.widthMm) || Math.abs(print.widthMm - expectedWidthMm) > 0.05) {
    issues.push({
      code: 'LABEL_TEMPLATE_INVALID',
      field: 'media.print.widthMm',
      message: '打印宽度与校准后宽度不一致',
    });
  }
  if (!isFiniteNumber(print.heightMm) || Math.abs(print.heightMm - expectedHeightMm) > 0.05) {
    issues.push({
      code: 'LABEL_TEMPLATE_INVALID',
      field: 'media.print.heightMm',
      message: '打印高度与校准后高度不一致',
    });
  }
  for (const [field, value] of [
    ['media.print.widthCorrectionPermille', print.widthCorrectionPermille],
    ['media.print.heightCorrectionPermille', print.heightCorrectionPermille],
  ] as const) {
    if (!isInteger(value) || value < -100 || value > 100) {
      issues.push({ code: 'LABEL_TEMPLATE_INVALID', field, message: '打印校准修正必须在 ±10% 内' });
    }
  }
  const offset = media.offsetDots;
  if (offset === null || offset === undefined || typeof offset !== 'object') {
    issues.push({ code: 'LABEL_TEMPLATE_INVALID', field: 'media.offsetDots', message: '走纸偏移记录缺失' });
  } else {
    for (const [field, value] of [
      ['media.offsetDots.x', offset.x],
      ['media.offsetDots.y', offset.y],
    ] as const) {
      if (!isInteger(value) || value < -24 || value > 24) {
        issues.push({ code: 'LABEL_TEMPLATE_INVALID', field, message: '走纸偏移必须在 ±24 dots 内' });
      }
    }
  }
  if (media.calibratedAt !== null && media.calibratedAt !== undefined) {
    if (typeof media.calibratedAt !== 'string' || Number.isNaN(Date.parse(media.calibratedAt))) {
      issues.push({ code: 'LABEL_TEMPLATE_INVALID', field: 'media.calibratedAt', message: '校准时间格式非法' });
    }
  }
  if (typeof media.note !== 'string' || media.note.length > 120) {
    issues.push({ code: 'LABEL_TEMPLATE_INVALID', field: 'media.note', message: '介质备注最多 120 字符' });
  }
}

/** 校验短码与模板类型一致（kind=item ↔ 类型位 1；container ↔ 2）。 */
function validateShortCode(spec: LabelTemplateSpec, fields: LabelFieldsSnapshot, issues: LabelFieldIssue[]): void {
  const parsed = parseLabelCode(fields.shortCode);
  if (!parsed.ok) {
    issues.push({ code: parsed.code, field: 'shortCode', message: '短码格式或校验位非法' });
    return;
  }
  const codeKind = parsed.type === 1 ? 'item' : 'container';
  if (codeKind !== spec.kind) {
    issues.push({ code: 'CODE_TYPE_MISMATCH', field: 'shortCode', message: '模板类型与短码类型不一致' });
  }
}

/**
 * 聚合渲染前阻断项。
 *
 * @param input spec/fields/payload。
 * @param options 字形检查端口（生产必传）与文本测量。
 * @returns 阻断项列表（空数组=可渲染）；字体缺字以 `LABEL_FONT_MISSING_GLYPH` 返回（字符去重）。
 * @remarks 载荷长度/QR 容量在渲染阶段由 `qr.ts` 断言（`LABEL_RENDER_FAILED`）；
 * 本函数只做可静态判定的字段/模板校验，避免为校验生成二维码矩阵。
 */
export function validateLabelRenderInput(
  input: LabelRenderPrecheckInput,
  options: LabelRenderPrecheckOptions = {},
): LabelFieldIssue[] {
  const { spec, fields } = input;
  const issues: LabelFieldIssue[] = [];
  validateSpecShape(spec, issues);
  validateSize(spec, issues);
  validateMedia(spec, issues);
  if (fields.name.trim().length === 0) {
    issues.push({ code: 'LABEL_FIELD_MISSING', field: 'name', message: '名称为空' });
  }
  validateShortCode(spec, fields, issues);
  if (typeof fields.shortCode !== 'string' || fields.shortCode.length !== 17) {
    issues.push({ code: 'LABEL_RENDER_FAILED', field: 'shortCode', message: '短码必须是 17 字符 canonical 形态' });
  }
  if (typeof fields.name !== 'string') {
    issues.push({ code: 'LABEL_FIELD_MISSING', field: 'name', message: '名称字段缺失' });
  }
  for (const [field, value] of [
    ['location', fields.location],
    ['meta', fields.meta],
    ['footer', fields.footer],
  ] as const) {
    if (value !== null && typeof value !== 'string') {
      issues.push({ code: 'LABEL_TEMPLATE_INVALID', field, message: '字段快照类型非法' });
    }
  }
  if (displayWidth(fields.name ?? '') > 0 && spec.fields.name.maxLines < 1) {
    issues.push({ code: 'LABEL_TEMPLATE_INVALID', field: 'name', message: '名称行数配置非法' });
  }
  if (lineHeightDotsFor(spec.fields?.name?.sizePt ?? 0) <= 0) {
    issues.push({ code: 'LABEL_TEMPLATE_INVALID', field: 'name', message: '名称字号配置非法' });
  }
  // 布局几何阻断（自然高/安全边/minimal 高度等）：仅在结构已合法时计算，避免用坏 spec 推导坐标。
  if (!issues.some((issue) => issue.code === 'LABEL_TEMPLATE_INVALID' || issue.code === 'LABEL_SIZE_UNSUPPORTED')) {
    const layout = buildLabelLayout(spec, fields, { measure: options.measure });
    issues.push(...layout.issues);
  }
  const glyphChecker = options.glyphChecker;
  const texts = [fields.name, fields.location, fields.meta, fields.footer, fields.shortCode].filter(
    (text): text is string => typeof text === 'string' && text.length > 0,
  );
  if (glyphChecker !== undefined && texts.length > 0) {
    const missing = glyphChecker.missingGlyphs(texts.join(''));
    if (missing.length > 0) {
      issues.push({
        code: 'LABEL_FONT_MISSING_GLYPH',
        field: 'text',
        message: `字体缺少字符：${missing.slice(0, 3).join('')}${missing.length > 3 ? '…' : ''}`,
      });
    }
  }
  return issues;
}

/** 模板尺寸是否命中内置预设（供测试/诊断使用）。 */
export function isPresetSize(widthDots: number, heightDots: number): boolean {
  return RENDER_SIZE_PRESETS.some((preset) => preset.widthDots === widthDots && preset.heightDots === heightDots);
}
