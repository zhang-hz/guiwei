/**
 * 标签渲染常量（203dpi 物理单位、版式几何、尺寸/介质预设、字形度量档位）。
 *
 * 职责：把设计冻结的 dot 级常量集中为唯一来源，供布局/画布/PDF/校验共用；
 * 单位与换算只在这里定义一次。
 *
 * 边界：只放常量与纯换算函数；不做布局、不读文件、不注册字体。
 * 依赖方向：只依赖 `@guiwei/shared` 的尺寸/介质预设与 QR 几何；反向不依赖渲染实现。
 *
 * 关键不变量：
 * - 布局唯一单位是整数 dots；1 dot = 1/203 inch，标称 8 dots/mm（size→mm 派生用 8，不用 7.992）；
 * - 文本安全边 16 dots（2.0mm）；QR 独立边距 12 dots，QR 盒 135 dots（41 模块 × 3 dots +
 *   每边 2 模块静区），多预设不缩放；
 * - 短码槽高恒 19 dots、字号统一 5.5pt；短码贴底安全边 16 dots；
 * - `LINE_HEIGHT_DOTS` 中 7pt=24 为设计冻结 golden（公式 round(1.25×pt×203/72) 会得 25，
 *   以冻结表为准；其余档位按公式取整），版式坐标断言以本表为准。
 */
import { MEDIA_PRESETS, type LabelMediaPresetId } from '@guiwei/shared';

/** 画布 DPI（固定 203）。 */
export const LABEL_DPI = 203;

/** 1 pt 对应的 dots（203/72）。 */
export const DOTS_PER_PT = LABEL_DPI / 72;

/** 1 dot 对应的 pt（72/203）。 */
export const PT_PER_DOT = 72 / LABEL_DPI;

/** 标称每毫米 dots（203dpi 打印头按 8 dots/mm 使用；size↔mm 派生与 PDF 页面都以 8 为准）。 */
export const DOTS_PER_MM = 8;

/** 安全边（dots）：2.0mm，内容不得进入。 */
export const SAFE_MARGIN_DOTS = 16;

/** 1× PNG 的 pHYs（pixels per meter）：round(203/0.0254)=7992。 */
export const PNG_PIXELS_PER_METER_1X = 7992;

/** 2× PNG 的 pHYs：15984（406dpi）。 */
export const PNG_PIXELS_PER_METER_2X = 15984;

/** 3× PNG 的 pHYs：23976（609dpi）。 */
export const PNG_PIXELS_PER_METER_3X = 23976;

/** QR 独立边距（dots）：1.5mm；QR 盒左上角 (12,12)，不跟随文本安全边 16。 */
export const QR_EDGE_MARGIN_DOTS = 12;

/** 标准版式 QR 左上角（dots）。 */
export const QR_ORIGIN_DOTS = QR_EDGE_MARGIN_DOTS;

/** QR 盒边长（dots）：45 模块 × 3 dots = 135（16.875mm），多预设恒不缩放。 */
export const QR_BOX_DOTS = 135;

/** 单模块 dots：3（0.375mm，203dpi 下的 3 个打印点）。 */
export const QR_MODULE_DOTS = 3;

/** 静区（每边 2 模块）= 6 dots；与标签独立边距 12 dots 合计 18 dots（6 模块白边）。 */
export const QR_QUIET_ZONE_DOTS = 6;

/** QR 可见符号左上角（dots）：盒原点 + 静区 = (18,18)，也是标准版式名称顶部。 */
export const QR_SYMBOL_ORIGIN_DOTS = QR_ORIGIN_DOTS + QR_QUIET_ZONE_DOTS;

/** QR 盒下沿到位置区的额外间隔（dots）：与下静区 6 dots 合计 12 dots = 4 模块。 */
export const QR_CONTENT_GAP_DOTS = 6;

/** 标准版式右列 x：12 + 135 + 8 = 155（右侧文本安全边仍为 16）。 */
export const STANDARD_RIGHT_COLUMN_X = 155;

/** 标准版式右列宽 = widthDots − 171（左缘 155 + 右安全边 16）。 */
export const STANDARD_RIGHT_COLUMN_OFFSET = 171;

/** 标准/极简短码槽高（dots）：5.5pt 行高 19，底部安全边 16。 */
export const SHORT_CODE_HEIGHT_DOTS = 19;

/** 短码槽相对底边偏移：y = H − 16 − 19 = H − 35。 */
export const SHORT_CODE_BOTTOM_OFFSET = SAFE_MARGIN_DOTS + SHORT_CODE_HEIGHT_DOTS;

/** 短码字号（pt）：standard / minimal 统一 5.5（可读阈值下限）。 */
export const SHORT_CODE_SIZE_PT = Object.freeze({ standard: 5.5, minimal: 5.5 } as const);

/** 短码槽左右各留安全边 16 dots（槽宽 = W − 32）。 */
export const SHORT_CODE_HORIZONTAL_MARGIN = 32;

/**
 * 标准版式文本区下界：H − 36。
 * 位置两行时自然结束于 H − 37（短码上方 2 dots）；separator/footer 组合最多使用到 H − 36
 * （与短码槽之间仍留 1 dot，不重叠）。
 */
export const STANDARD_CONTENT_BOTTOM_OFFSET = SHORT_CODE_BOTTOM_OFFSET + 1;

/** 标准版式槽位最小间距（dots）。 */
export const SLOT_GAP_MIN_DOTS = 4;

/** meta 默认 5.5pt 行高参考（dots）；布局按实际字号行高与行数计算。 */
export const META_SLOT_HEIGHT_DOTS = 19;

/** footer 默认 5.5pt 行高参考（dots）；布局按实际字号行高与行数计算。 */
export const FOOTER_SLOT_HEIGHT_DOTS = 19;

/** 分隔线高度（dots）。 */
export const SEPARATOR_HEIGHT_DOTS = 1;

/** minimal 版式：QR 下方 8 dots 开始是名称区（y=12+135+8=155）。 */
export const MINIMAL_NAME_ZONE_TOP_DOTS = QR_ORIGIN_DOTS + QR_BOX_DOTS + 8;

/** minimal 版式：名称区下界距底边 37 dots（H−37，距短码槽 2 dots）。 */
export const MINIMAL_NAME_ZONE_BOTTOM_OFFSET = SHORT_CODE_BOTTOM_OFFSET + 2;

/** minimal 默认 7pt 名称行高参考（dots）；布局按实际字号行高与名称实际行数计算。 */
export const MINIMAL_NAME_MIN_LINE_HEIGHT_DOTS = 24;

/** 自定义尺寸范围（dots）：宽 212–384（打印头 48mm 上限）、高 240–800。 */
export const LABEL_SIZE_LIMITS = Object.freeze({
  widthDots: { min: 212, max: 384 },
  heightDots: { min: 240, max: 800 },
});

/** standard 版式最小尺寸（dots）：低于此右列放不下最小可读文本。 */
export const STANDARD_MIN_WIDTH_DOTS = 300;

/** standard 版式最小高度（dots）。 */
export const STANDARD_MIN_HEIGHT_DOTS = 240;

/** minimal 版式最小宽度（dots）：沿用共享尺寸下限 212；135 QR 加两侧独立边距仅需 159。 */
export const MINIMAL_MIN_WIDTH_DOTS = 212;

/**
 * 行高表（dots）：字号 pt → 行高。
 *
 * @remarks 行高按 round(1.25×pt×203/72) 计算，同时冻结 name 7pt→24 的 golden
 * 坐标（公式会得 25）；因此 7pt 采用冻结值 24，其余 0.5pt 档按公式四舍五入。
 */
export const LINE_HEIGHT_DOTS = Object.freeze({
  5: 18,
  5.5: 19,
  6: 21,
  6.5: 23,
  7: 24,
  7.5: 26,
  8: 28,
  8.5: 30,
  9: 32,
} as const);

/** 允许的字号档位（pt，0.5 步进，schema 已限制 5–9）。 */
export const FONT_SIZE_TIERS = Object.freeze([5, 5.5, 6, 6.5, 7, 7.5, 8, 8.5, 9] as const);

/**
 * 字号对应的行高（dots）。
 *
 * @param sizePt 字号（pt）；越界时按公式 round(1.25×pt×203/72) 兜底（校验层会先拦截越界）。
 * @returns 行高（整数 dots）。
 */
export function lineHeightDotsFor(sizePt: number): number {
  const tableValue = (LINE_HEIGHT_DOTS as Record<number, number | undefined>)[sizePt];
  if (tableValue !== undefined) return tableValue;
  return Math.round(1.25 * sizePt * DOTS_PER_PT);
}

/** 尺寸预设（与 shared `LABEL_SIZE_PRESETS` 一致；用于尺寸↔预设 id 校验与页脚尺寸）。 */
export const RENDER_SIZE_PRESETS = Object.freeze([
  { presetId: 'size-40x30', widthDots: 320, heightDots: 240 },
  { presetId: 'size-45x30', widthDots: 360, heightDots: 240 },
  { presetId: 'size-48x30', widthDots: 384, heightDots: 240 },
  { presetId: 'size-48x40', widthDots: 384, heightDots: 320 },
  { presetId: 'size-30x40', widthDots: 240, heightDots: 320 },
] as const);

/** 介质预设与尺寸的对应关系（预设尺寸必须使用对应介质预设）。 */
export const MEDIA_PRESET_BY_SIZE = Object.freeze(
  Object.fromEntries(MEDIA_PRESETS.map((preset) => [`${preset.widthMm}x${preset.heightMm}`, preset.presetId])) as Record<
    string,
    LabelMediaPresetId
  >,
);

/** 版式类型（与 shared `LabelLayout` 一致）。 */
export type LabelLayoutKind = 'standard' | 'minimal';

/** 输出变体（与 shared `LabelVariant` 一致）。 */
export type LabelVariantKind = 'png_1x' | 'png_2x' | 'label_pdf' | 'batch_pdf';

/** 渲染器版本（参与 renderKey；渲染行为变化必须升版）。 */
export const LABEL_RENDERER_VERSION = 'label-renderer/5';

/**
 * dots 转标称毫米（1 位小数，供 PDF 页面/文件名使用）。
 *
 * @param dots 整数 dots。
 * @returns 标称毫米（8 dots/mm）。
 */
export function dotsToNominalMillimeters(dots: number): number {
  return dots / DOTS_PER_MM;
}

/**
 * dots 转 PDF 页面 pt（页面 = 标称 mm × 72/25.4）。
 *
 * @param dots 整数 dots。
 * @returns pt。
 * @remarks 40×30 → 113.385827×85.039370pt；45×30/48×40 同公式（误差 0）。
 */
export function dotsToPagePoints(dots: number): number {
  return (dots / DOTS_PER_MM) * (72 / 25.4);
}
