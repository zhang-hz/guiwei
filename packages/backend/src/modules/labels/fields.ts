/**
 * 标签字段快照与显示宽度（服务端唯一实现）。
 *
 * 职责：把实体数据（名称/位置短路径/meta/footer/短码）按模板 spec 折算为
 * `LabelFieldsSnapshot`（含逐槽位实际显示列数），供渲染/预览、「内容有更新」判定与
 * `label_prints` 历史快照共用；同时产出不阻断警告（截断/隐藏/字号/隐私）。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §7.19（标签与码）、
 * `docs/design/pages/label-template-editor.md`（默认字段与校验）。
 *
 * 边界：只做文本折算与显示宽度；不画像素、不做字体覆盖（缺字由渲染实现预检）、
 * 不计算垂直坐标与自然高（版式由渲染实现的布局函数负责）。坐标/容量常量只用于截断判定。
 *
 * 关键不变量：
 * - 单位固定 dots（203dpi = 8 dots/mm）；显示列宽：CJK=2 列、ASCII=1 列，1 列 = 1.40972×pt dots；
 * - 仅 location 槽位把位置分隔符 U+00B7 两侧空格收紧（` · ` → `·`）；name/meta/footer、
 *   实体行 `locationShort` 与扫码路径保持原有写法；
 * - 位置模式为 `off`（显式选择或 `auto` 解析为不打印）时 location 为空且不产生
 *   `LABEL_TEXT_HIDDEN` 警告；其它模式下的无有效放置仍沿用“位置为空，已隐藏该行”；
 * - 截断只发生在「最后一行的可用列」，末行以 `…` 结束；不自动缩字号、不换用其它字号；
 * - 历史快照的旧式 ` · ` 与紧凑 `·` 在内容比较中等价，分隔空格差异不产生「内容有更新」；
 * - 同一 spec + 同一实体数据 → 同快照（内容有更新判定与 renderKey 稳定的前提）。
 */
import type { LabelFieldsSnapshot, LabelTemplateSpec } from '@guiwei/shared';

import type { LabelRenderWarning } from './render-port.js';

/** 单 dot 对应的 pt（203dpi：1pt = 203/72 dots）。 */
export const DOTS_PER_PT = 203 / 72;

/** 单个显示列（ASCII 半宽）对应的 pt：CJK 字宽 2.81944×pt，故列宽取半。 */
export const COLUMN_UNIT_PT = DOTS_PER_PT / 2;

/** 省略号在显示宽度中的列数（GB2312 全角省略号）。 */
const ELLIPSIS_COLUMNS = 2;

/** 标签位置连接符（与实体短路径生成一致）。 */
const LOCATION_SEPARATOR = '·';

/** 旧式位置分隔写法（连接符两侧保留空格）；历史快照比较时按紧凑形态归一。 */
const SPACED_LOCATION_SEPARATOR = ` ${LOCATION_SEPARATOR} `;

/** 标准版式右列几何：QR 盒（12..147）→ 右列 x=155，宽 = W−171。 */
const STANDARD_RIGHT_COLUMN_OFFSET = 171;

/** minimal 名称区横向安全边（左右各 16 dots）。 */
const MINIMAL_HORIZONTAL_MARGIN = 32;

/** 短码槽宽 = W−32（底部通栏，左右各 16 dots）。 */
const SHORT_CODE_HORIZONTAL_MARGIN = 32;

/** 短码字号（pt）：standard/minimal 统一 5.5（可读阈值下限；不入 spec）。 */
export const SHORT_CODE_SIZE_PT = Object.freeze({ standard: 5.5, minimal: 5.5 } as const);

/** 展示状态槽位标识。 */
export type LabelFieldSlot = 'name' | 'location' | 'meta' | 'footer' | 'shortCode';

/** 槽位内容输入：已由实体投影得到（尚未截断）。 */
export interface LabelFieldValues {
  /** 实体名称（必填；空白由渲染前校验拦截）。 */
  readonly name: string;
  /** 位置短路径（房间 · 柜体 · 格位/收纳盒；无位置为 null）；location 槽位快照会收紧分隔符两侧空格。 */
  readonly location: string | null;
  /** meta 文本（container=颜色名；item=家庭名；未启用或 container 颜色缺失/未知为 null）。 */
  readonly meta: string | null;
  /** footer 静态文本（未启用或空为 null）。 */
  readonly footer: string | null;
  /** 17 字符 canonical 短码。 */
  readonly shortCode: string;
}

/** 字段快照生成选项。 */
export interface LabelFieldsBuildOptions {
  /**
   * 位置被选择（`off`）或按默认规则解析为不打印：空 location 不产生
   * `LABEL_TEXT_HIDDEN` 警告，其它槽位规则不变。
   */
  readonly suppressEmptyLocationWarning?: boolean;
}

/** 字段快照结果：快照 + 不阻断警告。 */
export interface LabelFieldsResult {
  /** 字段快照（唯一派生结构）。 */
  readonly snapshot: LabelFieldsSnapshot;
  /** 不阻断警告（顺序稳定：name→location→meta→footer→shortCode）。 */
  readonly warnings: readonly LabelRenderWarning[];
}

/**
 * 计算文本显示列数：CJK/全角=2 列，ASCII/半角=1 列。
 *
 * @param text 文本。
 * @returns 显示列数；空串为 0。
 * @remarks 用码点判定全角范围（CJK 统一表意、全角标点、韩文、假名、emoji 视作 2 列）；
 * 字体覆盖与不可渲染字符由渲染实现预检，本函数只做宽度折算。
 */
export function displayWidth(text: string): number {
  let columns = 0;
  for (const character of text) {
    columns += isWideCharacter(character) ? 2 : 1;
  }
  return columns;
}

/** 判断字符是否按全角（2 显示列）计宽。 */
function isWideCharacter(character: string): boolean {
  const code = character.codePointAt(0) ?? 0;
  return (
    (code >= 0x1100 && code <= 0x115f) ||
    (code >= 0x2e80 && code <= 0x303e) ||
    (code >= 0x3041 && code <= 0x33ff) ||
    (code >= 0x3400 && code <= 0x4dbf) ||
    (code >= 0x4e00 && code <= 0x9fff) ||
    (code >= 0xa000 && code <= 0xa4cf) ||
    (code >= 0xac00 && code <= 0xd7a3) ||
    (code >= 0xf900 && code <= 0xfaff) ||
    (code >= 0xfe30 && code <= 0xfe4f) ||
    (code >= 0xff00 && code <= 0xff60) ||
    (code >= 0xffe0 && code <= 0xffe6) ||
    (code >= 0x1f300 && code <= 0x1faff) ||
    (code >= 0x20000 && code <= 0x3fffd)
  );
}

/** 槽位几何：可用宽度（dots）与单行容量（显示列）。 */
export interface LabelSlotGeometry {
  /** 槽位可用宽（dots）。 */
  readonly widthDots: number;
  /** 单行可容纳的显示列数。 */
  readonly columnsPerLine: number;
}

/**
 * 计算槽位几何。
 *
 * @param spec 规范化模板 spec。
 * @param slot 槽位。
 * @returns 可用宽（dots）与逐行显示列容量。
 * @remarks 标准版式名称/meta 用右列宽 W−171，位置/页脚/短码用通栏宽 W−32；
 * minimal 名称宽 = W−32；所有槽位左/右文本安全边均为 16 dots。
 */
export function slotGeometry(spec: LabelTemplateSpec, slot: LabelFieldSlot): LabelSlotGeometry {
  const fullWidth = spec.size.widthDots - SHORT_CODE_HORIZONTAL_MARGIN;
  const widthDots =
    slot === 'shortCode' || slot === 'location' || slot === 'footer'
      ? fullWidth
      : spec.layout === 'minimal'
        ? spec.size.widthDots - MINIMAL_HORIZONTAL_MARGIN
        : spec.size.widthDots - STANDARD_RIGHT_COLUMN_OFFSET;
  const sizePt = slotSizePt(spec, slot);
  const columnsPerLine = Math.max(0, Math.floor(widthDots / (COLUMN_UNIT_PT * sizePt)));
  return { widthDots, columnsPerLine };
}

/**
 * 槽位字号（pt）。
 *
 * @param spec 模板 spec。
 * @param slot 槽位。
 * @returns 字号；短码按版式固定（standard / minimal 统一 5.5）。
 */
export function slotSizePt(spec: LabelTemplateSpec, slot: LabelFieldSlot): number {
  switch (slot) {
    case 'name':
      return spec.fields.name.sizePt;
    case 'location':
      return spec.fields.location.sizePt;
    case 'meta':
      return spec.fields.meta.sizePt;
    case 'footer':
      return spec.fields.footer.sizePt;
    case 'shortCode':
      return SHORT_CODE_SIZE_PT[spec.layout];
  }
}

/** 槽位最大行数（短码固定 1 行）。 */
function slotMaxLines(spec: LabelTemplateSpec, slot: LabelFieldSlot): number {
  switch (slot) {
    case 'name':
      return spec.fields.name.maxLines;
    case 'location':
      return spec.fields.location.maxLines;
    case 'meta':
      return 1;
    case 'footer':
      return 1;
    case 'shortCode':
      return 1;
  }
}

/** 槽位是否启用（短码恒启用）。 */
function slotEnabled(spec: LabelTemplateSpec, slot: LabelFieldSlot): boolean {
  switch (slot) {
    case 'name':
      return true;
    case 'location':
      return spec.fields.location.enabled;
    case 'meta':
      return spec.fields.meta.enabled;
    case 'footer':
      return spec.fields.footer.enabled;
    case 'shortCode':
      return true;
  }
}

/**
 * 按显示列截断文本。
 *
 * @param text 原文。
 * @param columnsPerLine 单行容量（显示列）。
 * @param maxLines 最大行数（1–4）。
 * @returns 截断后的文本与是否截断；截断时把省略号计入最后一行的可用列。
 * @remarks 仅截断不折行：返回值保持单行文本，折行由渲染实现按同一 `columnsPerLine` 处理；
 * 截断保证「按列折行后不会超过 maxLines」。
 */
export function truncateToLines(
  text: string,
  columnsPerLine: number,
  maxLines: number,
): { text: string; truncated: boolean } {
  if (columnsPerLine <= 0) {
    return { text: '', truncated: text.length > 0 };
  }
  const total = columnsPerLine * maxLines;
  if (displayWidth(text) <= total) {
    return { text, truncated: false };
  }
  const budget = total - ELLIPSIS_COLUMNS;
  let used = 0;
  let output = '';
  for (const character of text) {
    const width = isWideCharacter(character) ? 2 : 1;
    if (used + width > budget) break;
    used += width;
    output += character;
  }
  return { text: `${output}…`, truncated: true };
}

/**
 * 收紧标签位置分隔符两侧空格。
 *
 * @param location 位置文本（可含旧式 ` · ` 分隔）。
 * @returns 分隔符两侧空格收紧为 `·` 的位置文本，其它字符与空格原样保留。
 * @remarks 只用于标签 location 槽位；不改变实体行 `locationShort` 或扫码路径。
 */
function compactLocationSeparators(location: string): string {
  return location.replaceAll(SPACED_LOCATION_SEPARATOR, LOCATION_SEPARATOR);
}

/** 字号可读阈值（§8.2：name/location <6pt 警告；meta/footer <5pt 警告；短码 <5.5pt 警告）。 */
const FONT_TOO_SMALL_THRESHOLD = Object.freeze({ name: 6, location: 6, meta: 5, footer: 5, shortCode: 5.5 } as const);

/**
 * 生成字段快照与警告（服务端唯一入口）。
 *
 * @param spec 规范化模板 spec（已通过结构校验）。
 * @param values 实体字段值（未截断）。
 * @param options 空位置警告抑制选项。
 * @returns 快照与不阻断警告。
 * @remarks 名称空白不在此判定（渲染前校验返回 422 `LABEL_FIELD_MISSING`），
 * 本函数保持纯函数语义，供列表/记录/预览共用；location 槽位在截断与计宽前把
 * U+00B7 两侧空格收紧为 `·`，其它槽位保持原文。
 */
export function buildLabelFields(
  spec: LabelTemplateSpec,
  values: LabelFieldValues,
  options: LabelFieldsBuildOptions = {},
): LabelFieldsResult {
  const warnings: LabelRenderWarning[] = [];
  const widths: { name: number; location: number; meta: number; footer: number } = {
    name: 0,
    location: 0,
    meta: 0,
    footer: 0,
  };

  const fit = (slot: Exclude<LabelFieldSlot, 'shortCode'>, raw: string | null): string | null => {
    if (raw === null || raw.length === 0) {
      const containerColorMissing = slot === 'meta' && spec.kind === 'container';
      const suppressLocationHidden =
        slot === 'location' && options.suppressEmptyLocationWarning === true;
      if (slot !== 'name' && slotEnabled(spec, slot) && !containerColorMissing && !suppressLocationHidden) {
        warnings.push({
          code: 'LABEL_TEXT_HIDDEN',
          field: slot,
          message: `${slotLabel(slot)}为空，已隐藏该行`,
        });
      }
      return null;
    }
    const geometry = slotGeometry(spec, slot);
    const truncated = truncateToLines(raw, geometry.columnsPerLine, slotMaxLines(spec, slot));
    widths[slot] = Math.min(
      displayWidth(truncated.text),
      geometry.columnsPerLine * slotMaxLines(spec, slot),
    );
    if (truncated.truncated) {
      warnings.push({
        code: 'LABEL_TEXT_TRUNCATED',
        field: slot,
        message: `${slotLabel(slot)}过长，已按标签宽度截断`,
      });
    }
    return truncated.text;
  };

  const name = fit('name', values.name) ?? '';
  const location = fit('location', values.location === null ? null : compactLocationSeparators(values.location));
  const meta = fit('meta', values.meta);
  const footer = fit('footer', values.footer);

  for (const slot of ['name', 'location', 'meta', 'footer'] as const) {
    if (!slotEnabled(spec, slot) && slot !== 'name') continue;
    if (slotSizePt(spec, slot) < FONT_TOO_SMALL_THRESHOLD[slot]) {
      warnings.push({
        code: 'LABEL_FONT_TOO_SMALL',
        field: slot,
        message: `${slotLabel(slot)}字号偏小，可能不易辨认`,
      });
    }
  }
  if (slotSizePt(spec, 'shortCode') < FONT_TOO_SMALL_THRESHOLD.shortCode) {
    warnings.push({ code: 'LABEL_FONT_TOO_SMALL', field: 'shortCode', message: '短码字号偏小，可能不易辨认' });
  }
  if (spec.kind === 'item' && spec.fields.meta.enabled) {
    warnings.push({
      code: 'LABEL_FAMILY_NAME_VISIBLE',
      field: 'meta',
      message: '物品标签会显示家庭名称',
    });
  }

  return {
    snapshot: {
      name,
      location,
      meta,
      footer,
      shortCode: values.shortCode,
      displayWidths: {
        name: widths.name,
        location: widths.location,
        meta: widths.meta,
        footer: widths.footer,
      },
    },
    warnings,
  };
}

/**
 * 汇总字段快照中需要做字形覆盖预检的文本。
 *
 * @param snapshot 字段快照。
 * @returns 名称/位置/meta/footer/短码中非空文本按固定顺序拼接的字符串。
 * @remarks 空位置（`off` 或待归位）不进入缺字预检；调用方不得自行拼接槽位文本，
 * 否则“不打印位置”仍可能被位置里的生僻字阻断。
 */
export function labelGlyphTextOf(snapshot: LabelFieldsSnapshot): string {
  return [snapshot.name, snapshot.location, snapshot.meta, snapshot.footer, snapshot.shortCode]
    .filter((text): text is string => typeof text === 'string' && text.length > 0)
    .join('');
}

/** 槽位中文名（用于警告文案与字段定位）。 */
function slotLabel(slot: Exclude<LabelFieldSlot, 'shortCode'>): string {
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
 * 生成导出/分享记录需要的字段快照（渲染输入同源）。
 *
 * @param spec 生效模板 spec。
 * @param values 实体字段值。
 * @returns 快照（警告由预览/校验接口单独返回，记录不存警告）。
 */
export function fieldsSnapshotOf(spec: LabelTemplateSpec, values: LabelFieldValues): LabelFieldsSnapshot {
  return buildLabelFields(spec, values).snapshot;
}

/**
 * 判断两次字段快照内容是否一致（「内容有更新」判定）。
 *
 * @param previous 历史记录 `fields_snapshot`。
 * @param current 当前字段快照。
 * @returns 内容一致返回 true；比较名称/位置/meta/footer/短码，不比较显示宽度派生值。
 * @remarks location 比较前把旧式 ` · ` 与紧凑 `·` 归一到同一形态，历史快照不会仅因
 * 分隔符两侧空格差异被判为内容有更新；name/meta/footer/短码按字面比较。
 */
export function sameFieldContent(previous: LabelFieldsSnapshot, current: LabelFieldsSnapshot): boolean {
  const previousLocation = previous.location === null ? null : compactLocationSeparators(previous.location);
  const currentLocation = current.location === null ? null : compactLocationSeparators(current.location);
  return (
    previous.name === current.name &&
    previousLocation === currentLocation &&
    previous.meta === current.meta &&
    previous.footer === current.footer &&
    previous.shortCode === current.shortCode
  );
}
