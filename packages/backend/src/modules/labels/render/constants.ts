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
 * - 文本安全边 16 dots（2.0mm）；QR 独立边距 12 dots，QR 始终是 v5-Q/37 模块、每边 2 模块静区，
 *   仅按画布适配模块点径（40×30 为 3 dots、盒 123；60×40 为 5 dots、盒 205），不缩放矩阵；
 * - standard 版式的字段落位随尺寸：60×40 全部字段在 QR 右侧文本列；40×30 名称/meta 在右列，
 *   位置/分隔线/页脚在 QR 下方通栏；minimal 两尺寸都用 QR 左 + 右列名称；
 * - 短码槽高恒 19 dots、字号统一 5.5pt；短码贴底安全边 16 dots；
 * - `LINE_HEIGHT_DOTS` 中 7pt=24 为设计冻结 golden（公式 round(1.25×pt×203/72) 会得 25，
 *   以冻结表为准；其余档位按公式取整），版式坐标断言以本表为准。
 */
import {
  DEFAULT_LABEL_SIZE_DOTS,
  LABEL_SIZE_PRESETS,
  MEDIA_PRESETS,
  labelQrGeometryForSize,
  labelSizePresetFor,
  type LabelMediaPresetId,
  type LabelSizePreset,
} from '@guiwei/shared';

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

/** QR 盒左上角（dots）；standard 与 minimal 共用 (12,12)。 */
const QR_ORIGIN_DOTS = QR_EDGE_MARGIN_DOTS;

/** QR 盒右沿到右侧文本列的间距（dots）：盒右沿 + 8 = 文本列 x。 */
const QR_COLUMN_GAP_DOTS = 8;

/** 40×30 split-below 版式：位置区与 QR 盒下沿的间距（dots）；与下静区 6 dots 合计 12 dots。 */
export const QR_CONTENT_GAP_DOTS = 6;

/** 标准/极简短码槽高（dots）：5.5pt 行高 19，底部安全边 16。 */
export const SHORT_CODE_HEIGHT_DOTS = 19;

/** 短码槽相对底边偏移：y = H − 16 − 19 = H − 35。 */
export const SHORT_CODE_BOTTOM_OFFSET = SAFE_MARGIN_DOTS + SHORT_CODE_HEIGHT_DOTS;

/** 短码字号（pt）：standard / minimal 统一 5.5（可读阈值下限）。 */
export const SHORT_CODE_SIZE_PT = Object.freeze({ standard: 5.5, minimal: 5.5 } as const);

/** 短码槽左右各留安全边 16 dots（槽宽 = W − 32）。 */
export const SHORT_CODE_HORIZONTAL_MARGIN = 32;

/**
 * 文本区下界：H − 36（短码槽自 H−35 开始，仍留 1 dot，不重叠）。
 * standard 右列全部字段与 minimal 名称都以该下界为硬边界；minimal 名称区另留到 H−37。
 */
export const CONTENT_BOTTOM_OFFSET = SHORT_CODE_BOTTOM_OFFSET + 1;

/** 文本槽位最小间距（dots）。 */
export const SLOT_GAP_MIN_DOTS = 4;

/** meta 默认 5.5pt 行高参考（dots）；布局按实际字号行高与行数计算。 */
export const META_SLOT_HEIGHT_DOTS = 19;

/** footer 默认 5.5pt 行高参考（dots）；布局按实际字号行高与行数计算。 */
export const FOOTER_SLOT_HEIGHT_DOTS = 19;

/** 分隔线高度（dots）。 */
export const SEPARATOR_HEIGHT_DOTS = 1;

/** minimal 版式：名称区下界距底边 37 dots（H−37，距短码槽 2 dots）。 */
export const MINIMAL_NAME_ZONE_BOTTOM_OFFSET = SHORT_CODE_BOTTOM_OFFSET + 2;

/** standard 版式的字段落位策略：right-column=全部字段在 QR 右列；split-below=位置/分隔线/页脚在 QR 下方通栏。 */
export type LabelStandardLayoutStrategy = 'right-column' | 'split-below';

/**
 * 按标签尺寸解析的版式几何。
 *
 * @remarks 由共享尺寸/介质预设与 QR profile 派生；未支持尺寸解析为 `null`，由调用方阻断。
 */
export interface LabelLayoutMetrics {
  /** 尺寸预设 id（`size-40x30` / `size-60x40`）。 */
  readonly presetId: LabelSizePreset['presetId'];
  /** 画布宽（dots）。 */
  readonly widthDots: number;
  /** 画布高（dots）。 */
  readonly heightDots: number;
  /** QR 盒左上 x/y（dots，恒为 12）。 */
  readonly qrOriginDots: number;
  /** QR 单模块 dots（40×30=3，60×40=5）。 */
  readonly qrModuleDots: number;
  /** QR 每边静区 dots（2 模块）。 */
  readonly qrQuietZoneDots: number;
  /** QR 含静区盒边长 dots（40×30=123，60×40=205）。 */
  readonly qrBoxDots: number;
  /** QR 可见符号左上偏移（盒原点 + 静区）；standard 名称顶部与 minimal 名称区顶部。 */
  readonly qrSymbolOriginDots: number;
  /** 右侧文本列 x（QR 盒右沿 + 8）。 */
  readonly rightColumnX: number;
  /** 右列宽 = 宽 − rightColumnOffset（x + 16 右安全边）。 */
  readonly rightColumnOffset: number;
  /** standard 字段落位策略。 */
  readonly standardLayout: LabelStandardLayoutStrategy;
}

/**
 * 解析指定标签尺寸的版式几何。
 *
 * @param widthDots 画布宽（dots）。
 * @param heightDots 画布高（dots）。
 * @returns 版式几何；非支持尺寸返回 `null`。
 */
export function labelLayoutMetricsFor(widthDots: number, heightDots: number): LabelLayoutMetrics | null {
  const preset = labelSizePresetFor(widthDots, heightDots);
  if (preset === undefined) return null;
  const qr = labelQrGeometryForSize(widthDots, heightDots);
  if (qr === null) return null;
  const rightColumnX = QR_ORIGIN_DOTS + qr.boxDots + QR_COLUMN_GAP_DOTS;
  return {
    presetId: preset.presetId,
    widthDots,
    heightDots,
    qrOriginDots: QR_ORIGIN_DOTS,
    qrModuleDots: qr.moduleDots,
    qrQuietZoneDots: qr.quietZoneDots,
    qrBoxDots: qr.boxDots,
    qrSymbolOriginDots: QR_ORIGIN_DOTS + qr.quietZoneDots,
    rightColumnX,
    rightColumnOffset: rightColumnX + SAFE_MARGIN_DOTS,
    standardLayout: preset.presetId === 'size-40x30' ? 'split-below' : 'right-column',
  };
}

/** 默认尺寸（40×30）的版式几何；仅用于非法尺寸的防御性回退。 */
export const DEFAULT_LABEL_LAYOUT_METRICS: LabelLayoutMetrics = Object.freeze(
  labelLayoutMetricsFor(DEFAULT_LABEL_SIZE_DOTS.widthDots, DEFAULT_LABEL_SIZE_DOTS.heightDots)!,
);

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

/** 尺寸预设（与 shared `LABEL_SIZE_PRESETS` 一致；40×30 与 60×40）。 */
export const RENDER_SIZE_PRESETS = LABEL_SIZE_PRESETS;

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
export const LABEL_RENDERER_VERSION = 'label-renderer/7';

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
 * @remarks 40×30 → 113.385827×85.039370pt；60×40 → 170.078740×113.385827pt（误差 0）。
 */
export function dotsToPagePoints(dots: number): number {
  return (dots / DOTS_PER_MM) * (72 / 25.4);
}
