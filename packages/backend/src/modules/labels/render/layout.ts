/**
 * 标签版式纯函数：模板 spec + 字段快照 → 整数 dots 的槽位、换行、QR/短码几何与警告。
 *
 * 职责：按 `docs/architecture/implementation/backend.md` §4.9 的渲染几何生成 standard/minimal
 * 版式的全部元素坐标（槽位高、间距、对齐、
 * 截断后的行文本）、显示容量与不阻断警告；渲染（canvas/PDF）只消费本结果，不再自行排版。
 *
 * 边界：不做字体覆盖预检（`fonts.ts`）、不画像素、不生成二维码矩阵、不做 spec/介质校验
 * （`validate.ts` 聚合 422；本模块只产出与几何可行性相关的 issues）。不依赖 @napi-rs/canvas：
 * 文本测量通过注入的 `measure` 实现，默认使用设计给的显示列模型（CJK=2 列、ASCII=1 列），
 * 渲染器注入真实字体度量以保证 ASCII 超宽文本也不会越过安全边。
 *
 * 依赖方向：`constants.ts`（几何/行高）、`@guiwei/shared` 类型、`../fields.js`（显示列模型）；
 * 渲染层依赖本模块，本模块不得反向依赖 canvas/PDF。
 *
 * 关键不变量：
 * - 全部坐标为整数 dots，原点左上；槽位数组按 name→location→meta→separator→footer 输出；
 * - QR 盒固定在 (12,12)，始终是 v5-Q/37 模块、每边 2 模块静区；模块点径按尺寸：40×30 为 3 dots
 *   （盒 123）、60×40 为 5 dots（盒 205）；可见符号自盒原点 + 静区起；文本安全边保持 16 dots；
 * - 60×40 standard：右列 x=225、w=W−241，名称顶部 22，其后 location/meta/separator/footer 在右列内
 *   紧凑纵向排列（间隔 4 dots）；QR 下方不再摆文本；
 * - 40×30 standard：右列 x=143、w=W−159，名称/meta 在右列，位置/分隔线/页脚在 QR 下方通栏
 *   （起点 max(QR 盒下沿 + 6, 右列底 + 4)，通栏 x=16、w=W−32）；两策略输出顺序一致；
 * - 短码 y=H−35、h=19、字号 5.5pt；文本区下界 H−36，shortCode 与文本不重叠，越界报
 *   `LABEL_SIZE_UNSUPPORTED`；
 * - minimal 两尺寸均用 QR 左 + 右列名称；名称在 QR 可见符号顶..H−37 的右列内垂直居中；短码同上；
 * - 文本只按显示列换行/截断，不自动缩字号、不越出 maxLines；不使用空余高度均分行距。
 */
import type { LabelFieldsSnapshot, LabelTemplateSpec } from '@guiwei/shared';

import type { LabelFieldIssue } from '../errors.js';
import { displayWidth } from '../fields.js';
import type { LabelRenderWarning } from '../render-port.js';
import {
  CONTENT_BOTTOM_OFFSET,
  DEFAULT_LABEL_LAYOUT_METRICS,
  DOTS_PER_PT,
  MINIMAL_NAME_ZONE_BOTTOM_OFFSET,
  QR_CONTENT_GAP_DOTS,
  QR_EDGE_MARGIN_DOTS,
  SAFE_MARGIN_DOTS,
  SEPARATOR_HEIGHT_DOTS,
  SHORT_CODE_BOTTOM_OFFSET,
  SHORT_CODE_HEIGHT_DOTS,
  SHORT_CODE_HORIZONTAL_MARGIN,
  SHORT_CODE_SIZE_PT,
  SLOT_GAP_MIN_DOTS,
  labelLayoutMetricsFor,
  lineHeightDotsFor,
  type LabelLayoutMetrics,
} from './constants.js';

/** 单显示列对应的 pt（CJK 字宽 = 2 列 = 1em，故 1 列 = 0.5em）。 */
const COLUMN_UNIT_PT = DOTS_PER_PT / 2;

/** 文本测量函数：返回文本在指定字号下占用的宽度（dots）。 */
export type LabelTextMeasure = (text: string, sizePt: number, family: 'cjk' | 'mono') => number;

/** 默认测量：设计显示列模型（CJK=2 列、ASCII=1 列；1 列 = 0.5em×pt）。 */
export function columnModelMeasure(text: string, sizePt: number, _family: 'cjk' | 'mono'): number {
  return displayWidth(text) * COLUMN_UNIT_PT * sizePt;
}

/** 文本槽位 id（分隔线单独类型）。 */
export type LabelTextSlotId = 'name' | 'location' | 'meta' | 'footer';

/** 文本槽位：坐标/尺寸为整数 dots，`lines` 为换行后的可见文本。 */
export interface LabelTextSlot {
  /** 槽位标识。 */
  readonly id: LabelTextSlotId;
  /** 左（dots）。 */
  readonly x: number;
  /** 顶（dots）。 */
  y: number;
  /** 宽（dots）。 */
  readonly w: number;
  /** 高（dots）。 */
  h: number;
  /** 字号（pt）。 */
  readonly fontPt: number;
  /** 行高（dots）。 */
  readonly lineHeightDots: number;
  /** 最大行数。 */
  readonly maxLines: number;
  /** 对齐（居中时渲染层按实测宽度居中）。 */
  readonly align: 'left' | 'center';
  /** 换行后的行文本（可能因宽度截断而以 `…` 结束）。 */
  readonly lines: readonly string[];
  /** 是否发生截断。 */
  readonly truncated: boolean;
  /** 文本实际显示宽度（显示列，=displayWidth(原文截断后文本)）。 */
  readonly displayColumns: number;
}

/** 分隔线槽位（1 dot 高）。 */
export interface LabelSeparatorSlot {
  /** 槽位标识。 */
  readonly id: 'separator';
  /** 左（dots）。 */
  readonly x: number;
  /** 顶（dots）。 */
  y: number;
  /** 宽（dots）。 */
  readonly w: number;
  /** 高（dots，固定 1）。 */
  readonly h: number;
}

/** 版式中的文本/分隔线槽位。 */
export type LabelLayoutSlot = LabelTextSlot | LabelSeparatorSlot;

/** QR 几何（v5-Q profile 按标签尺寸适配模块点径）。 */
export interface LabelQrGeometry {
  /** 含静区的盒左上 x（dots）。 */
  readonly x: number;
  /** 含静区的盒左上 y（dots）。 */
  readonly y: number;
  /** 含静区盒边长（dots，40×30=123，60×40=205）。 */
  readonly sizeDots: number;
  /** 单模块 dots（40×30=3，60×40=5）。 */
  readonly moduleDots: number;
  /** 每边静区（dots，2 模块）。 */
  readonly quietZoneDots: number;
}

/** 短码槽几何与文本。 */
export interface LabelShortCodeGeometry {
  /** 左（dots）。 */
  readonly x: number;
  /** 顶（dots）。 */
  readonly y: number;
  /** 宽（dots，= W−32）。 */
  readonly w: number;
  /** 高（dots，19）。 */
  readonly h: number;
  /** 字号（pt）：standard / minimal 统一 5.5。 */
  readonly fontPt: number;
  /** 17 字符 canonical 短码。 */
  readonly text: string;
}

/** 版式规划结果（渲染唯一消费结构）。 */
export interface LabelLayoutPlan {
  /** 版式类型。 */
  readonly layout: 'standard' | 'minimal';
  /** 画布宽（dots）。 */
  readonly widthDots: number;
  /** 画布高（dots）。 */
  readonly heightDots: number;
  /** QR 几何。 */
  readonly qr: LabelQrGeometry;
  /** 短码几何与文本。 */
  readonly shortCode: LabelShortCodeGeometry;
  /** 槽位（固定语义顺序；y 由各区域独立计算）。 */
  readonly slots: readonly LabelLayoutSlot[];
  /** 字段快照（原样回显，供渲染与记录一致）。 */
  readonly fields: LabelFieldsSnapshot;
  /** 不阻断警告（顺序：name→location→meta→footer→shortCode）。 */
  readonly warnings: readonly LabelRenderWarning[];
  /** 几何/字段可行性阻断项（渲染器在渲染前拒绝；S2 的 spec 校验仍是权威 422 入口）。 */
  readonly issues: readonly LabelFieldIssue[];
}

/** 版式规划选项。 */
export interface LabelLayoutOptions {
  /** 文本测量实现；默认设计显示列模型（渲染器注入真实字体度量）。 */
  readonly measure?: LabelTextMeasure;
}

/** 槽位中文名（与 fields.ts 警告文案一致）。 */
function slotLabel(slot: LabelTextSlotId): string {
  switch (slot) {
    case 'name':
      return '名称';
    case 'location':
      return '位置';
    case 'meta':
      return '附加信息';
    case 'footer':
      return '页脚';
  }
}

/**
 * 按可用宽度换行，并在超过最大行数时截断最后一行补 `…`。
 *
 * @param text 文本（可能为空）。
 * @param maxWidthDots 单行可用宽（dots）。
 * @param maxLines 最大行数（≥1）。
 * @param sizePt 字号（pt）。
 * @param family 字体族：cjk / mono。
 * @param measure 文本测量。
 * @returns 行文本、是否截断。
 * @remarks 逐字符贪心；显式 `\n` 视为强制换行；截断按测量宽度回退字符直到能放下 `…`；
 * 单个字符宽于整行时不渲染该字符（行留空）以避免越界，由调用方按空文本处理。
 */
export function wrapTextToLines(
  text: string,
  maxWidthDots: number,
  maxLines: number,
  sizePt: number,
  family: 'cjk' | 'mono',
  measure: LabelTextMeasure,
): { lines: string[]; truncated: boolean } {
  if (text.length === 0 || maxWidthDots <= 0 || maxLines <= 0) return { lines: [], truncated: text.length > 0 };
  const lines: string[] = [];
  let current = '';
  const flush = (): void => {
    lines.push(current.trimEnd());
    current = '';
  };
  for (const character of text) {
    if (character === '\n') {
      flush();
      continue;
    }
    const candidate = current + character;
    if (current === '' || measure(candidate, sizePt, family) <= maxWidthDots) {
      current = candidate;
    } else {
      flush();
      current = character;
    }
  }
  if (current !== '') flush();
  if (lines.length === 0) return { lines: [], truncated: false };

  if (lines.length <= maxLines) return { lines, truncated: false };

  const kept = lines.slice(0, maxLines);
  const overflow = lines.slice(maxLines - 1).join('');
  let last = overflow;
  while (last.length > 0 && measure(`${last}…`, sizePt, family) > maxWidthDots) {
    last = Array.from(last).slice(0, -1).join('');
  }
  kept[maxLines - 1] = last.length > 0 ? `${last}…` : '…';
  return { lines: kept, truncated: true };
}

/** 校验槽位字号是否在允许区间内（0.5pt 档位由共享 schema 保证，这里防御运行时 JSONB 数据）。 */
function validateTextSlotConfig(
  spec: LabelTemplateSpec,
  issues: LabelFieldIssue[],
): void {
  const fields = spec.fields;
  const sizeIssue = (field: string, pt: number, min: number, max: number): void => {
    if (!Number.isFinite(pt) || pt < min || pt > max) {
      issues.push({
        code: 'LABEL_TEMPLATE_INVALID',
        field,
        message: `${slotLabel(field as LabelTextSlotId)}字号超出允许范围（${min}–${max}pt）`,
      });
    }
  };
  const linesIssue = (field: string, value: number, min: number, max: number): void => {
    if (!Number.isInteger(value) || value < min || value > max) {
      issues.push({
        code: 'LABEL_TEMPLATE_INVALID',
        field,
        message: `${slotLabel(field as LabelTextSlotId)}行数超出允许范围（${min}–${max}）`,
      });
    }
  };
  if (fields.name.enabled !== true) {
    issues.push({ code: 'LABEL_TEMPLATE_INVALID', field: 'name', message: '名称槽位必须开启' });
  }
  sizeIssue('name', fields.name.sizePt, 6, 9);
  linesIssue('name', fields.name.maxLines, 1, 4);
  sizeIssue('location', fields.location.sizePt, 5, 8);
  linesIssue('location', fields.location.maxLines, 1, 2);
  sizeIssue('meta', fields.meta.sizePt, 5, 6);
  sizeIssue('footer', fields.footer.sizePt, 5, 6);
  if (displayWidth(fields.footer.text) > 24) {
    issues.push({ code: 'LABEL_TEMPLATE_INVALID', field: 'footer', message: '页脚文本超过 24 显示列' });
  }
  if (fields.name.align !== 'left' && fields.name.align !== 'center') {
    issues.push({ code: 'LABEL_TEMPLATE_INVALID', field: 'name', message: '名称对齐方式非法' });
  }
  if (fields.location.align !== 'left' && fields.location.align !== 'center') {
    issues.push({ code: 'LABEL_TEMPLATE_INVALID', field: 'location', message: '位置对齐方式非法' });
  }
}

/** 校验尺寸：仅 40×30（320×240）与 60×40（480×320）。 */
function validateSize(spec: LabelTemplateSpec, issues: LabelFieldIssue[]): void {
  const { widthDots, heightDots } = spec.size;
  if (!Number.isInteger(widthDots) || !Number.isInteger(heightDots)) {
    issues.push({ code: 'LABEL_SIZE_UNSUPPORTED', field: 'size', message: '标签尺寸必须是整数 dots' });
    return;
  }
  if (labelLayoutMetricsFor(widthDots, heightDots) === null) {
    issues.push({
      code: 'LABEL_SIZE_UNSUPPORTED',
      field: 'size',
      message: '标签尺寸仅支持 40×30 毫米（320×240 dots）或 60×40 毫米（480×320 dots）',
    });
  }
}

/**
 * 构造一个按实际行数计高的文本槽位。
 *
 * @returns 槽位；空文本且无需保留名称槽时返回 `null`。container 颜色为空时静默隐藏（不告警）。
 */
function createTextSlot(options: {
  id: LabelTextSlotId;
  text: string | null;
  maxLines: number;
  sizePt: number;
  x: number;
  width: number;
  align: 'left' | 'center';
  measure: LabelTextMeasure;
  warnings: LabelRenderWarning[];
  suppressEmptyWarning?: boolean;
}): LabelTextSlot | null {
  const { id, text, maxLines, sizePt, x, width, align, measure, warnings } = options;
  const raw = text ?? '';
  const lineHeight = lineHeightDotsFor(sizePt);
  if (raw.length === 0) {
    if (id === 'name') {
      return {
        id,
        x,
        y: 0,
        w: width,
        h: lineHeight,
        fontPt: sizePt,
        lineHeightDots: lineHeight,
        maxLines,
        align,
        lines: [],
        truncated: false,
        displayColumns: 0,
      };
    }
    if (options.suppressEmptyWarning !== true) {
      warnings.push({ code: 'LABEL_TEXT_HIDDEN', field: id, message: `${slotLabel(id)}为空，已隐藏该行` });
    }
    return null;
  }
  const wrapped = wrapTextToLines(raw, width, maxLines, sizePt, 'cjk', measure);
  if (wrapped.truncated) {
    warnings.push({ code: 'LABEL_TEXT_TRUNCATED', field: id, message: `${slotLabel(id)}过长，已按标签宽度截断` });
  }
  return {
    id,
    x,
    y: 0,
    w: width,
    h: lineHeight * Math.max(1, wrapped.lines.length),
    fontPt: sizePt,
    lineHeightDots: lineHeight,
    maxLines,
    align,
    lines: wrapped.lines,
    truncated: wrapped.truncated,
    displayColumns: displayWidth(wrapped.lines.join('')),
  };
}

/**
 * 把 standard 版式文本槽位按尺寸策略落位。
 *
 * @remarks 60×40：名称从 QR 可见符号顶部开始，其后全部槽位在右列内按实际行数紧凑堆叠
 * 4 dots；40×30：名称/meta 在右列，位置/分隔线/页脚在 QR 下方通栏（起点取 QR 盒下沿+6
 * 与右列底+4 的较大值），以便 4 行名称 + meta + 2 行位置仍落在文本区下界内。
 */
function layoutStandardSlots(
  spec: LabelTemplateSpec,
  fields: LabelFieldsSnapshot,
  measure: LabelTextMeasure,
  warnings: LabelRenderWarning[],
  metrics: LabelLayoutMetrics,
): LabelLayoutSlot[] {
  const widthDots = spec.size.widthDots;
  const columnWidth = widthDots - metrics.rightColumnOffset;
  const fullWidth = widthDots - SAFE_MARGIN_DOTS * 2;
  const create = (
    id: LabelTextSlotId,
    text: string | null,
    maxLines: number,
    sizePt: number,
    x: number,
    width: number,
    align: 'left' | 'center',
    suppressEmptyWarning = false,
  ): LabelTextSlot | null =>
    createTextSlot({
      id,
      text,
      maxLines,
      sizePt,
      x,
      width,
      align,
      measure,
      warnings,
      suppressEmptyWarning,
    });

  if (metrics.standardLayout === 'split-below') {
    const nameSlot = create(
      'name',
      fields.name,
      spec.fields.name.maxLines,
      spec.fields.name.sizePt,
      metrics.rightColumnX,
      columnWidth,
      spec.fields.name.align,
    );
    const locationSlot = spec.fields.location.enabled
      ? create(
          'location',
          fields.location,
          spec.fields.location.maxLines,
          spec.fields.location.sizePt,
          SAFE_MARGIN_DOTS,
          fullWidth,
          spec.fields.location.align,
        )
      : null;
    const metaSlot = spec.fields.meta.enabled
      ? create(
          'meta',
          fields.meta,
          1,
          spec.fields.meta.sizePt,
          metrics.rightColumnX,
          columnWidth,
          'left',
          spec.kind === 'container',
        )
      : null;
    // 名称槽位恒存在（空名称也保留行高）；createTextSlot 仅在名称缺省时返回槽位。
    if (nameSlot === null) return [];
    nameSlot.y = metrics.qrSymbolOriginDots;
    let rightColumnBottom = nameSlot.y + nameSlot.h;
    if (metaSlot !== null) {
      metaSlot.y = rightColumnBottom + SLOT_GAP_MIN_DOTS;
      rightColumnBottom = metaSlot.y + metaSlot.h;
    }
    let cursor = Math.max(
      metrics.qrOriginDots + metrics.qrBoxDots + QR_CONTENT_GAP_DOTS,
      rightColumnBottom + SLOT_GAP_MIN_DOTS,
    );
    if (locationSlot !== null) {
      locationSlot.y = cursor;
      cursor = locationSlot.y + locationSlot.h + SLOT_GAP_MIN_DOTS;
    }
    const separatorSlot: LabelSeparatorSlot | null = spec.fields.separator
      ? { id: 'separator', x: SAFE_MARGIN_DOTS, y: cursor, w: fullWidth, h: SEPARATOR_HEIGHT_DOTS }
      : null;
    if (separatorSlot !== null) cursor = separatorSlot.y + separatorSlot.h + SLOT_GAP_MIN_DOTS;
    const footerSlot = spec.fields.footer.enabled
      ? create(
          'footer',
          fields.footer,
          1,
          spec.fields.footer.sizePt,
          SAFE_MARGIN_DOTS,
          fullWidth,
          'left',
        )
      : null;
    if (footerSlot !== null) footerSlot.y = cursor;
    const slots: LabelLayoutSlot[] = [nameSlot];
    if (locationSlot !== null) slots.push(locationSlot);
    if (metaSlot !== null) slots.push(metaSlot);
    if (separatorSlot !== null) slots.push(separatorSlot);
    if (footerSlot !== null) slots.push(footerSlot);
    return slots;
  }

  let cursor = metrics.qrSymbolOriginDots;
  const slots: LabelLayoutSlot[] = [];
  const push = (slot: LabelLayoutSlot | null): void => {
    if (slot === null) return;
    slot.y = cursor;
    slots.push(slot);
    cursor += slot.h + SLOT_GAP_MIN_DOTS;
  };

  push(
    create(
      'name',
      fields.name,
      spec.fields.name.maxLines,
      spec.fields.name.sizePt,
      metrics.rightColumnX,
      columnWidth,
      spec.fields.name.align,
    ),
  );
  if (spec.fields.location.enabled) {
    push(
      create(
        'location',
        fields.location,
        spec.fields.location.maxLines,
        spec.fields.location.sizePt,
        metrics.rightColumnX,
        columnWidth,
        spec.fields.location.align,
      ),
    );
  }
  if (spec.fields.meta.enabled) {
    push(
      create(
        'meta',
        fields.meta,
        1,
        spec.fields.meta.sizePt,
        metrics.rightColumnX,
        columnWidth,
        'left',
        spec.kind === 'container',
      ),
    );
  }
  if (spec.fields.separator) {
    push({ id: 'separator', x: metrics.rightColumnX, y: 0, w: columnWidth, h: SEPARATOR_HEIGHT_DOTS });
  }
  if (spec.fields.footer.enabled) {
    push(
      create(
        'footer',
        fields.footer,
        1,
        spec.fields.footer.sizePt,
        metrics.rightColumnX,
        columnWidth,
        'left',
      ),
    );
  }
  return slots;
}

/** 构造短码槽（standard/minimal 共用）。 */
function layoutShortCode(
  spec: LabelTemplateSpec,
  fields: LabelFieldsSnapshot,
  issues: LabelFieldIssue[],
): LabelShortCodeGeometry {
  if (typeof fields.shortCode !== 'string' || fields.shortCode.length !== 17) {
    issues.push({ code: 'LABEL_RENDER_FAILED', field: 'shortCode', message: '短码必须是 17 字符 canonical 形态' });
  }
  const widthDots = spec.size.widthDots;
  return {
    x: SAFE_MARGIN_DOTS,
    y: spec.size.heightDots - SHORT_CODE_BOTTOM_OFFSET,
    w: widthDots - SHORT_CODE_HORIZONTAL_MARGIN,
    h: SHORT_CODE_HEIGHT_DOTS,
    fontPt: SHORT_CODE_SIZE_PT[spec.layout],
    text: fields.shortCode,
  };
}

/** 构造 minimal 版式（QR 左 + 右列名称 + 短码；仅 name 槽位）。 */
function layoutMinimal(
  spec: LabelTemplateSpec,
  fields: LabelFieldsSnapshot,
  measure: LabelTextMeasure,
  issues: LabelFieldIssue[],
  warnings: LabelRenderWarning[],
  metrics: LabelLayoutMetrics,
): LabelTextSlot[] {
  if (spec.fields.location.enabled || spec.fields.meta.enabled || spec.fields.footer.enabled || spec.fields.separator) {
    issues.push({
      code: 'LABEL_TEMPLATE_INVALID',
      field: 'layout',
      message: '极简版式只允许名称、二维码与短码，其他槽位必须关闭',
    });
    return [];
  }
  const heightDots = spec.size.heightDots;
  const sizePt = spec.fields.name.sizePt;
  const nameWidth = spec.size.widthDots - metrics.rightColumnOffset;
  const nameSlot = createTextSlot({
    id: 'name',
    text: fields.name,
    maxLines: spec.fields.name.maxLines,
    sizePt,
    x: metrics.rightColumnX,
    width: nameWidth,
    align: spec.fields.name.align,
    measure,
    warnings,
  });
  if (nameSlot === null) return [];
  if (fields.name.length === 0) {
    warnings.push({ code: 'LABEL_TEXT_HIDDEN', field: 'name', message: '名称为空，已隐藏该行' });
  }
  const zoneTop = metrics.qrSymbolOriginDots;
  const zoneBottom = heightDots - MINIMAL_NAME_ZONE_BOTTOM_OFFSET;
  if (zoneBottom - zoneTop < nameSlot.h) {
    issues.push({
      code: 'LABEL_SIZE_UNSUPPORTED',
      field: 'size',
      message: '极简版式高度不足，名称区放不下当前实际行数',
    });
    return [];
  }
  nameSlot.y = zoneTop + Math.floor((zoneBottom - zoneTop - nameSlot.h) / 2);
  return [nameSlot];
}

/** 字号可读阈值（与 fields.ts 一致；低于阈值只告警不阻断）。 */
const FONT_TOO_SMALL_THRESHOLD = Object.freeze({ name: 6, location: 6, meta: 5, footer: 5, shortCode: 5.5 } as const);

/** 追加字号/隐私警告（与 fields.ts 同一口径，S2 合并时按 code+field 去重）。 */
function appendReadabilityWarnings(spec: LabelTemplateSpec, warnings: LabelRenderWarning[]): void {
  const enabledSlots: { id: LabelTextSlotId; pt: number }[] = [{ id: 'name', pt: spec.fields.name.sizePt }];
  if (spec.fields.location.enabled) enabledSlots.push({ id: 'location', pt: spec.fields.location.sizePt });
  if (spec.fields.meta.enabled) enabledSlots.push({ id: 'meta', pt: spec.fields.meta.sizePt });
  if (spec.fields.footer.enabled) enabledSlots.push({ id: 'footer', pt: spec.fields.footer.sizePt });
  for (const slot of enabledSlots) {
    if (slot.pt < FONT_TOO_SMALL_THRESHOLD[slot.id]) {
      warnings.push({ code: 'LABEL_FONT_TOO_SMALL', field: slot.id, message: `${slotLabel(slot.id)}字号偏小，可能不易辨认` });
    }
  }
  if (SHORT_CODE_SIZE_PT[spec.layout] < FONT_TOO_SMALL_THRESHOLD.shortCode) {
    warnings.push({ code: 'LABEL_FONT_TOO_SMALL', field: 'shortCode', message: '短码字号偏小，可能不易辨认' });
  }
  if (spec.kind === 'item' && spec.fields.meta.enabled) {
    warnings.push({ code: 'LABEL_FAMILY_NAME_VISIBLE', field: 'meta', message: '物品标签会显示家庭名称' });
  }
}

/**
 * 规划一张标签的版式（纯函数；渲染唯一排版入口）。
 *
 * @param spec 模板 spec（调用方应已通过 spec/尺寸/介质校验；本函数仍防御几何与字段可行性）。
 * @param fields 字段快照（由 `buildLabelFields` 生成；文本可能已按显示列截断）。
 * @param options 文本测量实现（渲染器传真实字体度量；默认显示列模型）。
 * @returns 版式计划：QR/短码/槽位坐标、行文本、警告与阻断项。
 * @remarks 阻断项非空时坐标仍可能是部分结果；渲染器必须先拒绝非空 `issues`，不得输出占位图。
 */
export function buildLabelLayout(
  spec: LabelTemplateSpec,
  fields: LabelFieldsSnapshot,
  options: LabelLayoutOptions = {},
): LabelLayoutPlan {
  const measure = options.measure ?? columnModelMeasure;
  const issues: LabelFieldIssue[] = [];
  const warnings: LabelRenderWarning[] = [];

  validateSize(spec, issues);
  validateTextSlotConfig(spec, issues);
  const widthDots = spec.size.widthDots;
  const heightDots = spec.size.heightDots;
  const metrics = labelLayoutMetricsFor(widthDots, heightDots) ?? DEFAULT_LABEL_LAYOUT_METRICS;

  const qrX = metrics.qrOriginDots;
  const qr: LabelQrGeometry = {
    x: qrX,
    y: metrics.qrOriginDots,
    sizeDots: metrics.qrBoxDots,
    moduleDots: metrics.qrModuleDots,
    quietZoneDots: metrics.qrQuietZoneDots,
  };
  if (
    qr.x < QR_EDGE_MARGIN_DOTS ||
    qr.x + qr.sizeDots > widthDots - QR_EDGE_MARGIN_DOTS ||
    qr.y < QR_EDGE_MARGIN_DOTS ||
    qr.y + qr.sizeDots > heightDots - QR_EDGE_MARGIN_DOTS
  ) {
    issues.push({ code: 'LABEL_SIZE_UNSUPPORTED', field: 'size', message: '二维码无法放入独立边距内' });
  }

  const shortCode = layoutShortCode(spec, fields, issues);
  let slots: LabelLayoutSlot[] = [];
  if (spec.layout === 'standard') {
    slots = layoutStandardSlots(spec, fields, measure, warnings, metrics);
  } else {
    slots = layoutMinimal(spec, fields, measure, issues, warnings, metrics);
  }
  if (fields.name.trim().length === 0) {
    issues.push({ code: 'LABEL_FIELD_MISSING', field: 'name', message: '名称为空' });
  }

  appendReadabilityWarnings(spec, warnings);
  // 几何不变量：文本保留 16 dots 安全边且不越过 H−36；QR 不得与内容重叠。
  const contentBottom = heightDots - CONTENT_BOTTOM_OFFSET;
  for (const slot of slots) {
    if (
      slot.x < SAFE_MARGIN_DOTS ||
      slot.y < SAFE_MARGIN_DOTS ||
      slot.x + slot.w > widthDots - SAFE_MARGIN_DOTS ||
      slot.y + slot.h > contentBottom
    ) {
      issues.push({ code: 'LABEL_SIZE_UNSUPPORTED', field: 'size', message: '文本区超出安全边或与短码槽重叠' });
      break;
    }
  }
  const qrRight = qr.x + qr.sizeDots;
  const qrBottom = qr.y + qr.sizeDots;
  for (const slot of slots) {
    if (slot.x < qrRight && qr.x < slot.x + slot.w && slot.y < qrBottom && qr.y < slot.y + slot.h) {
      issues.push({ code: 'LABEL_SIZE_UNSUPPORTED', field: 'size', message: '二维码与文本区重叠' });
      break;
    }
  }
  if (qrBottom > shortCode.y - SLOT_GAP_MIN_DOTS) {
    issues.push({ code: 'LABEL_SIZE_UNSUPPORTED', field: 'size', message: '二维码与短码槽间距不足' });
  }

  return {
    layout: spec.layout,
    widthDots,
    heightDots,
    qr,
    shortCode,
    slots,
    fields,
    warnings,
    issues,
  };
}
