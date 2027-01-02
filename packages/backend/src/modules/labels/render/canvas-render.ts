/**
 * 标签画布栅格化：把版式计划 + QR 矩阵按 1×/2×/3× 原生绘制到 @napi-rs/canvas。
 *
 * 职责：纯白底 + 纯黑内容的整数 dots 绘制（QR 逐模块矩形、文本按行盒基线、分隔线/短码），
 * 2×/3× 通过画布变换按目标倍数**原生重绘**（不是放大 1× 位图），保证模块边缘不产生灰带。
 *
 * 边界：不编码 PNG（`png.ts`）、不生成 PDF（`pdf.ts`）、不做布局/字形预检（由调用方完成）。
 * 依赖方向：`@napi-rs/canvas`、`layout.ts`、`qr.ts`、`fonts.ts`、`constants.ts`；
 * 本模块被 `renderer.ts` 调用，不反向依赖 PDF/PNG 编码实现。
 *
 * 关键不变量：
 * - 所有几何坐标先按 1× dots 计算，再用 `setTransform(scale)` 等比放大；整数 dots × 整数 scale
 *   保证 QR 模块/分隔线落在整像素上（1×=5px 模块、2×=10px、3×=15px）；
 * - 文本字号/行高/基线都来自 1× dots 度量；2×/3× 由 Skia 按设备像素重新光栅化；
 * - 输出画布只含 0/255 二值像素（阈值化由 PNG 编码完成；本层不输出灰阶以外内容）。
 */
import { createCanvas, type Canvas, type CanvasRenderingContext2D } from '@napi-rs/canvas';

import type { LabelFontContext } from './fonts.js';
import { LABEL_FONT_FAMILY_CJK, LABEL_FONT_FAMILY_MONO } from './fonts.js';
import type { LabelLayoutPlan, LabelTextSlot } from './layout.js';
import type { LabelQrMatrix } from './qr.js';

/** 允许的栅格化倍数（PNG 变体 1×/2×；3× 供高清样张与测试）。 */
export type LabelScale = 1 | 2 | 3;

/** 栅格化结果。 */
export interface LabelCanvasResult {
  /** canvas 实例（尺寸 = 逻辑 dots × scale）。 */
  readonly canvas: Canvas;
  /** 输出像素宽。 */
  readonly widthPx: number;
  /** 输出像素高。 */
  readonly heightPx: number;
  /** 栅格化倍数。 */
  readonly scale: LabelScale;
}

/** 颜色常量：热敏打印只允许纯黑白。 */
const BLACK = '#000000';
const WHITE = '#ffffff';

/** 设置绘制上下文文本字体（只用注册字体 alias，禁止系统字体族名）。 */
function applyFont(context: CanvasRenderingContext2D, fontPt: number, family: 'cjk' | 'mono'): void {
  const familyName = family === 'cjk' ? LABEL_FONT_FAMILY_CJK : LABEL_FONT_FAMILY_MONO;
  context.font = `${fontPt * (203 / 72)}px "${familyName}"`;
}

/** 绘制 QR：静区保持纯白（不绘制），深色模块逐个整数矩形填充。 */
function drawQr(context: CanvasRenderingContext2D, plan: LabelLayoutPlan, matrix: LabelQrMatrix): void {
  const { qr } = plan;
  const quiet = qr.quietZoneDots;
  const module = qr.moduleDots;
  context.fillStyle = BLACK;
  for (let row = 0; row < matrix.moduleCount; row += 1) {
    const rowOffset = row * matrix.moduleCount;
    for (let column = 0; column < matrix.moduleCount; column += 1) {
      if (matrix.modules[rowOffset + column] !== 1) continue;
      context.fillRect(qr.x + quiet + column * module, qr.y + quiet + row * module, module, module);
    }
  }
}

/** 绘制文本槽位：逐行 alphabetic 基线，居中按实测宽度计算（不依赖行盒中心近似）。 */
function drawTextSlot(
  context: CanvasRenderingContext2D,
  slot: LabelTextSlot,
  fonts: LabelFontContext,
): void {
  if (slot.lines.length === 0) return;
  applyFont(context, slot.fontPt, 'cjk');
  context.fillStyle = BLACK;
  const baselineOffset = fonts.baselineOffsetDots('cjk', slot.fontPt);
  for (let index = 0; index < slot.lines.length; index += 1) {
    const line = slot.lines[index]!;
    const baselineY = slot.y + index * slot.lineHeightDots + slot.lineHeightDots / 2 + baselineOffset;
    const x =
      slot.align === 'center'
        ? slot.x + Math.max(0, Math.floor((slot.w - fonts.measureText(line, slot.fontPt, 'cjk')) / 2))
        : slot.x;
    context.fillText(line, x, baselineY);
  }
}

/** 绘制底部短码（mono，单行居中）。 */
function drawShortCode(context: CanvasRenderingContext2D, plan: LabelLayoutPlan, fonts: LabelFontContext): void {
  const shortCode = plan.shortCode;
  applyFont(context, shortCode.fontPt, 'mono');
  context.fillStyle = BLACK;
  const width = fonts.measureText(shortCode.text, shortCode.fontPt, 'mono');
  const x = shortCode.x + Math.max(0, Math.floor((shortCode.w - width) / 2));
  const baselineY = shortCode.y + shortCode.h / 2 + fonts.baselineOffsetDots('mono', shortCode.fontPt);
  context.fillText(shortCode.text, x, baselineY);
}

/**
 * 把版式计划渲染到 canvas。
 *
 * @param plan 版式计划（坐标均为 1× dots）。
 * @param matrix QR 矩阵（v5-Q 37×37）。
 * @param fonts 字体上下文（必须已注册 canvas 字体）。
 * @param scale 栅格化倍数：1/2/3（默认 1）。
 * @returns canvas 与像素尺寸。
 * @remarks 2×/3× 是原生重绘：`setTransform(scale)` 后按同一逻辑坐标绘制，由 Skia 在目标分辨率
 * 重新光栅化文字与矩形（禁止把 1× 位图放大）。
 */
export function renderLabelCanvas(
  plan: LabelLayoutPlan,
  matrix: LabelQrMatrix,
  fonts: LabelFontContext,
  scale: LabelScale = 1,
): LabelCanvasResult {
  if (scale !== 1 && scale !== 2 && scale !== 3) {
    throw new RangeError(`不支持的栅格化倍数：${String(scale)}`);
  }
  const widthPx = plan.widthDots * scale;
  const heightPx = plan.heightDots * scale;
  const canvas = createCanvas(widthPx, heightPx);
  const context = canvas.getContext('2d');
  context.lang = 'zh-Hans';
  context.setTransform(scale, 0, 0, scale, 0, 0);
  context.fillStyle = WHITE;
  context.fillRect(0, 0, plan.widthDots, plan.heightDots);

  drawQr(context, plan, matrix);
  for (const slot of plan.slots) {
    if (slot.id === 'separator') {
      context.fillStyle = BLACK;
      context.fillRect(slot.x, slot.y, slot.w, slot.h);
    } else {
      drawTextSlot(context, slot, fonts);
    }
  }
  drawShortCode(context, plan, fonts);
  context.setTransform(1, 0, 0, 1, 0, 0);
  return { canvas, widthPx, heightPx, scale };
}

/** 画布二值像素（供 PNG 编码/测试；RGBA 原始缓冲）。 */
export interface BinaryCanvasPixels {
  /** 宽（px）。 */
  readonly width: number;
  /** 高（px）。 */
  readonly height: number;
  /** RGBA（4 字节/像素）；后续编码按亮度阈值 128 转 0/255。 */
  readonly rgba: Uint8ClampedArray;
}

/**
 * 读取画布像素（RGBA）。
 *
 * @param result 栅格化结果。
 * @returns 宽/高与 RGBA 缓冲。
 */
export function readCanvasPixels(result: LabelCanvasResult): BinaryCanvasPixels {
  const context = result.canvas.getContext('2d');
  const image = context.getImageData(0, 0, result.widthPx, result.heightPx);
  return { width: result.widthPx, height: result.heightPx, rgba: image.data };
}

/**
 * 二值化 RGBA 像素为 0/255 黑白（阈值 128，不抖动）。
 *
 * @param pixels RGBA 像素。
 * @returns 每像素灰度值 0 或 255（行优先，长度 = width×height）。
 */
export function binarizePixels(pixels: BinaryCanvasPixels): Uint8Array {
  const { width, height, rgba } = pixels;
  const output = new Uint8Array(width * height);
  for (let index = 0; index < output.length; index += 1) {
    const offset = index * 4;
    const luminance = (rgba[offset]! * 299 + rgba[offset + 1]! * 587 + rgba[offset + 2]! * 114) / 1000;
    output[index] = luminance >= 128 ? 255 : 0;
  }
  return output;
}
