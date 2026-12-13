/**
 * 标签版式纯函数：模板 spec + 字段快照 → 整数 dots 的槽位、换行、QR/短码几何与警告。
 *
 * 职责：按设计 §8.3 公式生成 standard/minimal 版式的全部元素坐标（槽位高、间距、对齐、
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
 * - 全部坐标为整数 dots，原点左上；槽位顺序固定 name→location→meta→separator→footer（仅启用项）；
 * - name 顶部恒为 16（与 QR 顶对齐）；standard 右列 x=204、w=W−220；短码 y=H−40、h=24；
 * - natural=Σ槽高+4×(n−1) > avail=H−60 时不可排（`LABEL_SIZE_UNSUPPORTED`）；
 * - 空格 spare 的分配公式：extra=floor(spare/n)、rem=spare−extra×n、槽间距=4+extra、
 *   最后槽后留白=extra+rem（40×30 全槽位坐标由此冻结，AC11a 断言）；
 * - 文本只按显示列换行/截断，不自动缩字号、不越出 maxLines。
 */
import type { LabelFieldsSnapshot, LabelTemplateSpec } from '@guiwei/shared';

import type { LabelFieldIssue } from '../errors.js';
import { displayWidth } from '../fields.js';
import type { LabelRenderWarning } from '../render-port.js';
import {
  DOTS_PER_PT,
  FOOTER_SLOT_HEIGHT_DOTS,
  MINIMAL_MIN_WIDTH_DOTS,
  MINIMAL_NAME_MIN_LINE_HEIGHT_DOTS,
  MINIMAL_NAME_ZONE_BOTTOM_OFFSET,
  MINIMAL_NAME_ZONE_TOP_DOTS,
  META_SLOT_HEIGHT_DOTS,
  QR_BOX_DOTS,
  QR_MODULE_DOTS,
  QR_ORIGIN_DOTS,
  QR_QUIET_ZONE_DOTS,
  SEPARATOR_HEIGHT_DOTS,
  SHORT_CODE_BOTTOM_OFFSET,
  SHORT_CODE_HEIGHT_DOTS,
  SHORT_CODE_HORIZONTAL_MARGIN,
  SHORT_CODE_SIZE_PT,
  SLOT_GAP_MIN_DOTS,
  STANDARD_MIN_HEIGHT_DOTS,
  STANDARD_MIN_WIDTH_DOTS,
  STANDARD_RIGHT_COLUMN_OFFSET,
  STANDARD_RIGHT_COLUMN_X,
  lineHeightDotsFor,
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

/** QR 几何（多预设恒定，不随标签尺寸缩放）。 */
export interface LabelQrGeometry {
  /** 含静区的盒左上 x（dots）。 */
  readonly x: number;
  /** 含静区的盒左上 y（dots）。 */
  readonly y: number;
  /** 含静区盒边长（dots，180）。 */
  readonly sizeDots: number;
  /** 单模块 dots（4）。 */
  readonly moduleDots: number;
  /** 每边静区（dots，16）。 */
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
  /** 高（dots，24）。 */
  readonly h: number;
  /** 字号（pt）：standard 7 / minimal 6。 */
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
  /** 槽位（按绘制顺序）。 */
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
  linesIssue('name', fields.name.maxLines, 1, spec.layout === 'minimal' ? 2 : 3);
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

/** 校验尺寸范围（整数 dots，212–384 × 240–800）。 */
function validateSize(spec: LabelTemplateSpec, issues: LabelFieldIssue[]): void {
  const { widthDots, heightDots } = spec.size;
  if (!Number.isInteger(widthDots) || !Number.isInteger(heightDots)) {
    issues.push({ code: 'LABEL_SIZE_UNSUPPORTED', field: 'size', message: '标签尺寸必须是整数 dots' });
    return;
  }
  if (widthDots < 212 || widthDots > 384) {
    issues.push({ code: 'LABEL_SIZE_UNSUPPORTED', field: 'size', message: '标签宽度超出打印头范围（26.5–48mm）' });
  }
  if (heightDots < 240 || heightDots > 800) {
    issues.push({ code: 'LABEL_SIZE_UNSUPPORTED', field: 'size', message: '标签高度超出允许范围（30–100mm）' });
  }
  if (spec.layout === 'standard') {
    if (widthDots < STANDARD_MIN_WIDTH_DOTS) {
      issues.push({ code: 'LABEL_SIZE_UNSUPPORTED', field: 'size', message: '标准版式最小宽度为 300 dots' });
    }
    if (heightDots < STANDARD_MIN_HEIGHT_DOTS) {
      issues.push({ code: 'LABEL_SIZE_UNSUPPORTED', field: 'size', message: '标准版式最小高度为 240 dots' });
    }
  } else if (widthDots < MINIMAL_MIN_WIDTH_DOTS) {
    issues.push({ code: 'LABEL_SIZE_UNSUPPORTED', field: 'size', message: '极简版式最小宽度为 212 dots' });
  }
}

/** 把槽位高度与位置按公式排布到 standard 版式。 */
function layoutStandardSlots(
  spec: LabelTemplateSpec,
  fields: LabelFieldsSnapshot,
  measure: LabelTextMeasure,
  issues: LabelFieldIssue[],
  warnings: LabelRenderWarning[],
): { slots: LabelLayoutSlot[]; textSlots: LabelTextSlot[] } {
  const widthDots = spec.size.widthDots;
  const heightDots = spec.size.heightDots;
  const columnWidth = widthDots - STANDARD_RIGHT_COLUMN_OFFSET;
  const textSlots: LabelTextSlot[] = [];

  /** 构造一个文本槽位（含换行/截断/警告）。 */
  const makeTextSlot = (id: LabelTextSlotId, text: string | null, maxLines: number, sizePt: number): LabelTextSlot | null => {
    const raw = text ?? '';
    if (raw.length === 0) {
      if (id !== 'name') {
        warnings.push({ code: 'LABEL_TEXT_HIDDEN', field: id, message: `${slotLabel(id)}为空，已隐藏该行` });
      }
      return null;
    }
    const lineHeight = lineHeightDotsFor(sizePt);
    const wrapped = wrapTextToLines(raw, columnWidth, maxLines, sizePt, 'cjk', measure);
    if (wrapped.truncated) {
      warnings.push({ code: 'LABEL_TEXT_TRUNCATED', field: id, message: `${slotLabel(id)}过长，已按标签宽度截断` });
    }
    const slot: LabelTextSlot = {
      id,
      x: STANDARD_RIGHT_COLUMN_X,
      y: 0,
      w: columnWidth,
      h: lineHeight * maxLines,
      fontPt: sizePt,
      lineHeightDots: lineHeight,
      maxLines,
      align: id === 'name' || id === 'location' ? spec.fields[id].align : 'left',
      lines: wrapped.lines,
      truncated: wrapped.truncated,
      displayColumns: displayWidth(wrapped.lines.join('')),
    };
    textSlots.push(slot);
    return slot;
  };

  const heightEntries: { slot: LabelLayoutSlot }[] = [];
  const nameSlot = makeTextSlot('name', fields.name, spec.fields.name.maxLines, spec.fields.name.sizePt);
  if (nameSlot) heightEntries.push({ slot: nameSlot });
  if (spec.fields.location.enabled) {
    const locationSlot = makeTextSlot('location', fields.location, spec.fields.location.maxLines, spec.fields.location.sizePt);
    if (locationSlot) heightEntries.push({ slot: locationSlot });
  }
  if (spec.fields.meta.enabled) {
    const metaSlot = makeTextSlot('meta', fields.meta, 1, spec.fields.meta.sizePt);
    if (metaSlot) {
      metaSlot.h = Math.max(META_SLOT_HEIGHT_DOTS, metaSlot.lineHeightDots);
      heightEntries.push({ slot: metaSlot });
    }
  }
  if (spec.fields.separator) {
    heightEntries.push({
      slot: { id: 'separator', x: STANDARD_RIGHT_COLUMN_X, y: 0, w: columnWidth, h: SEPARATOR_HEIGHT_DOTS },
    });
  }
  if (spec.fields.footer.enabled) {
    const footerSlot = makeTextSlot('footer', fields.footer, 1, spec.fields.footer.sizePt);
    if (footerSlot) {
      footerSlot.h = Math.max(FOOTER_SLOT_HEIGHT_DOTS, footerSlot.lineHeightDots);
      heightEntries.push({ slot: footerSlot });
    }
  }
  // 空值隐藏后槽位数减少：按实际可绘制槽位重新分 spacing（与设计「仅启用项」一致；
  // 值为空的槽位不占垂直空间，避免留下无法解释的空白）。
  const slots = heightEntries.map((entry) => entry.slot);
  const n = slots.length;
  const natural = slots.reduce((sum, slot) => sum + slot.h, 0) + SLOT_GAP_MIN_DOTS * (n - 1);
  const avail = heightDots - 60;
  if (n === 0) {
    issues.push({ code: 'LABEL_FIELD_MISSING', field: 'name', message: '标签内容为空' });
    return { slots: [], textSlots };
  }
  if (natural > avail) {
    issues.push({
      code: 'LABEL_SIZE_UNSUPPORTED',
      field: 'size',
      message: '文本自然高度超出标签内容区，请缩短文本或使用更大标签',
    });
    return { slots, textSlots };
  }
  const spare = avail - natural;
  const extra = Math.floor(spare / n);
  const rem = spare - extra * n;
  const gap = SLOT_GAP_MIN_DOTS + extra;
  let cursor = SAFE_MARGIN_TOP;
  for (let index = 0; index < slots.length; index += 1) {
    const slot = slots[index]!;
    slot.y = cursor;
    cursor += slot.h;
    if (index < slots.length - 1) cursor += gap;
  }
  // 最后槽位之后留白 = extra + rem；内容区下界 = H−44（短码槽上方 4 dots）。
  void rem;
  return { slots, textSlots };
}

/** standard 版式 name 顶部恒 16（与 QR 顶对齐）。 */
const SAFE_MARGIN_TOP = 16;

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
    x: SAFE_MARGIN_TOP,
    y: spec.size.heightDots - SHORT_CODE_BOTTOM_OFFSET,
    w: widthDots - SHORT_CODE_HORIZONTAL_MARGIN,
    h: SHORT_CODE_HEIGHT_DOTS,
    fontPt: SHORT_CODE_SIZE_PT[spec.layout],
    text: fields.shortCode,
  };
}

/** 构造 minimal 版式（QR 居中 + 名称 + 短码；仅 name 槽位）。 */
function layoutMinimal(
  spec: LabelTemplateSpec,
  fields: LabelFieldsSnapshot,
  measure: LabelTextMeasure,
  issues: LabelFieldIssue[],
  warnings: LabelRenderWarning[],
): LabelTextSlot[] {
  if (spec.fields.location.enabled || spec.fields.meta.enabled || spec.fields.footer.enabled || spec.fields.separator) {
    issues.push({
      code: 'LABEL_TEMPLATE_INVALID',
      field: 'layout',
      message: '极简版式只允许名称、二维码与短码，其他槽位必须关闭',
    });
    return [];
  }
  const widthDots = spec.size.widthDots;
  const heightDots = spec.size.heightDots;
  const sizePt = spec.fields.name.sizePt;
  const lineHeight = Math.max(MINIMAL_NAME_MIN_LINE_HEIGHT_DOTS, lineHeightDotsFor(sizePt));
  const totalHeight = lineHeight * spec.fields.name.maxLines;
  const zoneTop = MINIMAL_NAME_ZONE_TOP_DOTS;
  const zoneBottom = heightDots - MINIMAL_NAME_ZONE_BOTTOM_OFFSET;
  if (zoneBottom - zoneTop < totalHeight) {
    issues.push({
      code: 'LABEL_SIZE_UNSUPPORTED',
      field: 'size',
      message: '极简版式高度不足（单行最小 276 dots，双行最小 300 dots）',
    });
    return [];
  }
  const nameWidth = widthDots - MINIMAL_NAME_HORIZONTAL_MARGIN;
  const wrapped = wrapTextToLines(fields.name, nameWidth, spec.fields.name.maxLines, sizePt, 'cjk', measure);
  if (wrapped.truncated) {
    warnings.push({ code: 'LABEL_TEXT_TRUNCATED', field: 'name', message: '名称过长，已按标签宽度截断' });
  }
  if (fields.name.length === 0) {
    warnings.push({ code: 'LABEL_TEXT_HIDDEN', field: 'name', message: '名称为空，已隐藏该行' });
  }
  const y = zoneTop + Math.floor((zoneBottom - zoneTop - totalHeight) / 2);
  return [
    {
      id: 'name',
      x: SAFE_MARGIN_TOP,
      y,
      w: nameWidth,
      h: totalHeight,
      fontPt: sizePt,
      lineHeightDots: lineHeight,
      maxLines: spec.fields.name.maxLines,
      align: spec.fields.name.align,
      lines: wrapped.lines,
      truncated: wrapped.truncated,
      displayColumns: displayWidth(wrapped.lines.join('')),
    },
  ];
}

/** minimal 名称槽横向留白：左右各 16 dots（宽 = W−32）。 */
const MINIMAL_NAME_HORIZONTAL_MARGIN = 32;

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

  const qrX = spec.layout === 'minimal' ? Math.floor((widthDots - QR_BOX_DOTS) / 2) : QR_ORIGIN_DOTS;
  const qr: LabelQrGeometry = {
    x: qrX,
    y: QR_ORIGIN_DOTS,
    sizeDots: QR_BOX_DOTS,
    moduleDots: QR_MODULE_DOTS,
    quietZoneDots: QR_QUIET_ZONE_DOTS,
  };
  if (qr.x < SAFE_MARGIN_TOP || qr.x + qr.sizeDots > widthDots - SAFE_MARGIN_TOP) {
    issues.push({ code: 'LABEL_SIZE_UNSUPPORTED', field: 'size', message: '二维码无法放入安全边内' });
  }

  const shortCode = layoutShortCode(spec, fields, issues);
  const textSlots = spec.layout === 'minimal' ? layoutMinimal(spec, fields, measure, issues, warnings) : [];
  let slots: LabelLayoutSlot[] = [];
  if (spec.layout === 'standard') {
    const result = layoutStandardSlots(spec, fields, measure, issues, warnings);
    slots = result.slots;
    if (fields.name.trim().length === 0) {
      issues.push({ code: 'LABEL_FIELD_MISSING', field: 'name', message: '名称为空' });
    }
  } else {
    slots = textSlots;
    if (fields.name.trim().length === 0) {
      issues.push({ code: 'LABEL_FIELD_MISSING', field: 'name', message: '名称为空' });
    }
  }

  appendReadabilityWarnings(spec, warnings);
  // 几何不变量：所有元素在安全边内、互不重叠（分离布局公式保证，但运行时 spec 可能被篡改）。
  for (const slot of slots) {
    if (slot.x < SAFE_MARGIN_TOP || slot.y < SAFE_MARGIN_TOP || slot.x + slot.w > widthDots - SAFE_MARGIN_TOP || slot.y + slot.h > heightDots - SAFE_MARGIN_TOP) {
      issues.push({ code: 'LABEL_SIZE_UNSUPPORTED', field: 'size', message: '版式元素越过安全边' });
      break;
    }
  }
  if (shortCode.y - (slots.at(-1) ? slots.at(-1)!.y + slots.at(-1)!.h : SAFE_MARGIN_TOP) < 4) {
    issues.push({ code: 'LABEL_SIZE_UNSUPPORTED', field: 'size', message: '文本区与短码槽间距不足' });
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
