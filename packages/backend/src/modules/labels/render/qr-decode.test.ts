/**
 * 1× 标签二维码可解码回归测试。
 *
 * 职责：用真实字体上下文与渲染画布按 1× 输出标签，裁出 205px QR 盒交给 jsQR 与 ZXing 解码，
 * 验证 5 dots/模块与每边 2 模块静区在实际 PNG 尺寸下仍可识别。
 *
 * 边界：只读渲染，不访问数据库/网络；不验证打印件照片或相机链路。
 */
import jsQR from 'jsqr';
import * as zx from '@zxing/library';
import { describe, expect, it } from 'vitest';

import { formatCodeQrPayload, type LabelTemplateSpec } from '@guiwei/shared';

import { buildLabelFields } from '../fields.js';
import { readCanvasPixels, renderLabelCanvas } from './canvas-render.js';
import { QR_BOX_DOTS, QR_MODULE_DOTS, QR_QUIET_ZONE_DOTS } from './constants.js';
import { createLabelFontContext } from './fonts.js';
import { buildLabelLayout } from './layout.js';
import { createLabelQrMatrix } from './qr.js';

/** 60×40 系统默认物品模板 spec（名称 8pt、位置 6.5pt、meta 关闭）。 */
function defaultSpec(): LabelTemplateSpec {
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

describe('1× QR 可解码性', () => {
  it('205px QR 盒（5 dots/模块）在 1× 输出上可被 jsQR 解出原载荷', () => {
    const code = 'GW-0123-1000123-0';
    const payload = formatCodeQrPayload('https://guiwei.test', code);
    const spec = defaultSpec();
    const fields = buildLabelFields(spec, {
      name: '咖啡豆',
      location: '书房 · 收纳橱 · 第 1 层',
      meta: null,
      footer: null,
      shortCode: code,
    });
    expect(fields.warnings).toEqual([]);

    const fonts = createLabelFontContext();
    const layout = buildLabelLayout(spec, fields.snapshot, {
      measure: (text, sizePt, family) => fonts.measureText(text, sizePt, family),
    });
    expect(layout.issues).toEqual([]);
    expect(layout.qr.x).toBe(12);
    expect(layout.qr.y).toBe(12);
    expect(layout.qr.sizeDots).toBe(QR_BOX_DOTS);
    expect(layout.qr.moduleDots).toBe(QR_MODULE_DOTS);
    expect(layout.qr.quietZoneDots).toBe(QR_QUIET_ZONE_DOTS);
    expect(layout.qr.sizeDots).toBe(205);
    expect(layout.qr.moduleDots).toBe(5);
    expect(layout.qr.quietZoneDots).toBe(10);
    expect(layout.slots.find((slot) => slot.id === 'name')).toMatchObject({ x: 225, w: 239 });
    expect(layout.slots.find((slot) => slot.id === 'location')).toMatchObject({ x: 225, y: 54, w: 239 });
    expect(layout.shortCode).toMatchObject({ y: 285, h: 19, fontPt: 5.5 });

    const canvas = renderLabelCanvas(layout, createLabelQrMatrix(payload), fonts, 1);
    const pixels = readCanvasPixels(canvas);
    const qrWidth = layout.qr.sizeDots;
    const rgba = new Uint8ClampedArray(qrWidth * qrWidth * 4);
    for (let y = 0; y < qrWidth; y += 1) {
      for (let x = 0; x < qrWidth; x += 1) {
        const source = ((layout.qr.y + y) * pixels.width + (layout.qr.x + x)) * 4;
        const target = (y * qrWidth + x) * 4;
        rgba[target] = pixels.rgba[source]!;
        rgba[target + 1] = pixels.rgba[source + 1]!;
        rgba[target + 2] = pixels.rgba[source + 2]!;
        rgba[target + 3] = 255;
      }
    }
    const decoded = jsQR(rgba, qrWidth, qrWidth);
    expect(decoded?.data).toBe(payload);

    // 端侧扫码链路使用 ZXing 风格解码器；干净 1× 样张也必须在 ZXing 上可解。
    const luminance = new Uint8ClampedArray(qrWidth * qrWidth);
    for (let index = 0; index < luminance.length; index += 1) {
      luminance[index] = rgba[index * 4]!;
    }
    const zxSource = new zx.RGBLuminanceSource(luminance, qrWidth, qrWidth);
    const zxBitmap = new zx.BinaryBitmap(new zx.HybridBinarizer(zxSource));
    const zxText = new zx.QRCodeReader().decode(zxBitmap).getText();
    expect(zxText).toBe(payload);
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
