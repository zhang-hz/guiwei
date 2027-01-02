/**
 * 1× 标签二维码可解码回归测试。
 *
 * 职责：用真实字体上下文与渲染画布按 1× 输出标签，裁出 60×40（205px，5 dots/模块）与
 * 40×30（123px，3 dots/模块）QR 盒交给 jsQR 与 ZXing 解码，验证同一 v5-Q/37 模块 profile
 * 在不同模块点径下仍可识别；40×30 另以 60 字节满载荷解码验证容量未被裁减。
 *
 * 边界：只读渲染，不访问数据库/网络；不验证打印件照片或相机链路。
 */
import jsQR from 'jsqr';
import * as zx from '@zxing/library';
import { describe, expect, it } from 'vitest';

import { formatCodeQrPayload, type LabelTemplateSpec } from '@guiwei/shared';

import { buildLabelFields } from '../fields.js';
import { readCanvasPixels, renderLabelCanvas } from './canvas-render.js';
import { createLabelFontContext, type LabelFontContext } from './fonts.js';
import { buildLabelLayout, type LabelLayoutPlan } from './layout.js';
import { createLabelQrMatrix } from './qr.js';

/** 40×30 系统默认物品模板 spec（名称 8pt、位置 6.5pt、meta 关闭）。 */
function defaultSpec40(): LabelTemplateSpec {
  return {
    format: 1,
    dpi: 203,
    kind: 'item',
    layout: 'standard',
    size: { widthDots: 320, heightDots: 240 },
    media: {
      presetId: 'media-40x30-gap',
      paper: 'gap',
      material: 'thermal',
      print: { widthMm: 40, heightMm: 30, widthCorrectionPermille: 0, heightCorrectionPermille: 0 },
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
}

/** 60×40 系统默认物品模板 spec（名称 8pt、位置 6.5pt、meta 关闭）。 */
function defaultSpec60(): LabelTemplateSpec {
  return {
    format: 1,
    dpi: 203,
    kind: 'item',
    layout: 'standard',
    size: { widthDots: 480, heightDots: 320 },
    media: {
      presetId: 'media-60x40-gap',
      paper: 'gap',
      material: 'thermal',
      print: { widthMm: 60, heightMm: 40, widthCorrectionPermille: 0, heightCorrectionPermille: 0 },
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
}

/** 渲染 1× 画布并裁出 QR 盒（含静区）的 RGBA 像素。 */
function cropQrRgba(
  plan: LabelLayoutPlan,
  fonts: LabelFontContext,
  payload: string,
): { width: number; rgba: Uint8ClampedArray } {
  const canvas = renderLabelCanvas(plan, createLabelQrMatrix(payload), fonts, 1);
  const pixels = readCanvasPixels(canvas);
  const qrWidth = plan.qr.sizeDots;
  const rgba = new Uint8ClampedArray(qrWidth * qrWidth * 4);
  for (let y = 0; y < qrWidth; y += 1) {
    for (let x = 0; x < qrWidth; x += 1) {
      const source = ((plan.qr.y + y) * pixels.width + (plan.qr.x + x)) * 4;
      const target = (y * qrWidth + x) * 4;
      rgba[target] = pixels.rgba[source]!;
      rgba[target + 1] = pixels.rgba[source + 1]!;
      rgba[target + 2] = pixels.rgba[source + 2]!;
      rgba[target + 3] = 255;
    }
  }
  return { width: qrWidth, rgba };
}

/** 用 jsQR 与 ZXing 双解码器读取裁出的 QR 像素。 */
function decodeWithBoth(width: number, rgba: Uint8ClampedArray): { jsqr: string | undefined; zxing: string } {
  const decoded = jsQR(rgba, width, width);
  const luminance = new Uint8ClampedArray(width * width);
  for (let index = 0; index < luminance.length; index += 1) {
    luminance[index] = rgba[index * 4]!;
  }
  const zxSource = new zx.RGBLuminanceSource(luminance, width, width);
  const zxBitmap = new zx.BinaryBitmap(new zx.HybridBinarizer(zxSource));
  return {
    jsqr: decoded?.data,
    zxing: new zx.QRCodeReader().decode(zxBitmap).getText(),
  };
}

/** 构造 1× 版式（真实字体度量）。 */
function planFor(spec: LabelTemplateSpec, fonts: LabelFontContext): LabelLayoutPlan {
  const code = 'GW-0123-1000123-0';
  const fields = buildLabelFields(spec, {
    name: '咖啡豆',
    location: '书房 · 收纳橱 · 第 1 层',
    meta: null,
    footer: null,
    shortCode: code,
  });
  expect(fields.warnings).toEqual([]);
  const plan = buildLabelLayout(spec, fields.snapshot, {
    measure: (text, sizePt, family) => fonts.measureText(text, sizePt, family),
  });
  expect(plan.issues).toEqual([]);
  return plan;
}

describe('1× QR 可解码性', () => {
  it('60×40：205px QR 盒（5 dots/模块）可被 jsQR 与 ZXing 解出原载荷', () => {
    const fonts = createLabelFontContext();
    const payload = formatCodeQrPayload('https://guiwei.test', 'GW-0123-1000123-0');
    const plan = planFor(defaultSpec60(), fonts);
    expect(plan.qr.x).toBe(12);
    expect(plan.qr.y).toBe(12);
    expect(plan.qr.sizeDots).toBe(205);
    expect(plan.qr.moduleDots).toBe(5);
    expect(plan.qr.quietZoneDots).toBe(10);
    expect(plan.slots.find((slot) => slot.id === 'name')).toMatchObject({ x: 225, w: 239 });
    expect(plan.slots.find((slot) => slot.id === 'location')).toMatchObject({ x: 225, y: 54, w: 239 });
    expect(plan.shortCode).toMatchObject({ y: 285, h: 19, fontPt: 5.5 });

    const { width, rgba } = cropQrRgba(plan, fonts, payload);
    const decoded = decodeWithBoth(width, rgba);
    expect(decoded.jsqr).toBe(payload);
    expect(decoded.zxing).toBe(payload);
  });

  it('40×30：123px QR 盒（3 dots/模块，同一 v5-Q profile）可被 jsQR 与 ZXing 解出原载荷', () => {
    const fonts = createLabelFontContext();
    const payload = formatCodeQrPayload('https://guiwei.test', 'GW-0123-1000123-0');
    const plan = planFor(defaultSpec40(), fonts);
    expect(plan.qr.x).toBe(12);
    expect(plan.qr.y).toBe(12);
    expect(plan.qr.sizeDots).toBe(123);
    expect(plan.qr.moduleDots).toBe(3);
    expect(plan.qr.quietZoneDots).toBe(6);
    expect(plan.slots.find((slot) => slot.id === 'name')).toMatchObject({ x: 143, w: 161 });
    expect(plan.slots.find((slot) => slot.id === 'location')).toMatchObject({ x: 16, y: 141, w: 288 });
    expect(plan.shortCode).toMatchObject({ y: 205, h: 19, fontPt: 5.5 });

    const { width, rgba } = cropQrRgba(plan, fonts, payload);
    const decoded = decodeWithBoth(width, rgba);
    expect(decoded.jsqr).toBe(payload);
    expect(decoded.zxing).toBe(payload);
  });

  it('40×30：60 字节满载荷仍为 v5-Q/37 模块，可被两种解码器解出', () => {
    const fonts = createLabelFontContext();
    const payload = 'Ab1!'.repeat(15);
    expect(Buffer.byteLength(payload, 'utf8')).toBe(60);
    const matrix = createLabelQrMatrix(payload);
    expect(matrix.version).toBe(5);
    expect(matrix.moduleCount).toBe(37);
    const plan = planFor(defaultSpec40(), fonts);
    const { width, rgba } = cropQrRgba(plan, fonts, payload);
    const decoded = decodeWithBoth(width, rgba);
    expect(decoded.jsqr).toBe(payload);
    expect(decoded.zxing).toBe(payload);
  });
});

describe('v5-Q 载荷容量', () => {
  it('60 字节可生成 37×37 矩阵，61 字节明确拒绝', () => {
    const payload60 = 'Ab1!'.repeat(15);
    expect(Buffer.byteLength(payload60, 'utf8')).toBe(60);
    const matrix = createLabelQrMatrix(payload60);
    expect(matrix.version).toBe(5);
    expect(matrix.moduleCount).toBe(37);
    expect(matrix.payloadBytes).toBe(60);
    expect(() => createLabelQrMatrix(`${payload60}x`)).toThrow('二维码载荷超限');
  });
});
