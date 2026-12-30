/**
 * 1× 标签二维码可解码回归测试。
 *
 * 职责：用真实字体上下文与渲染画布按 1× 输出标签，裁出 135px QR 盒交给 jsQR 解码，
 * 验证 3 dots/模块与每边 2 模块静区在实际 PNG 尺寸下仍可识别。
 *
 * 边界：只读渲染，不访问数据库/网络；不验证打印件照片或相机链路。
 */
import jsQR from 'jsqr';
import { describe, expect, it } from 'vitest';

import { formatCodeQrPayload, type LabelTemplateSpec } from '@guiwei/shared';

import { buildLabelFields } from '../fields.js';
import { readCanvasPixels, renderLabelCanvas } from './canvas-render.js';
import { QR_BOX_DOTS, QR_MODULE_DOTS, QR_QUIET_ZONE_DOTS } from './constants.js';
import { createLabelFontContext } from './fonts.js';
import { buildLabelLayout } from './layout.js';
import { createLabelQrMatrix } from './qr.js';

/** 40×30 系统默认物品模板 spec（名称 8pt、位置 6.5pt、meta 关闭）。 */
function defaultSpec(): LabelTemplateSpec {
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

describe('1× QR 可解码性', () => {
  it('135px QR 盒（3 dots/模块）在 1× 输出上可被 jsQR 解出原载荷', () => {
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
    expect(layout.qr.sizeDots).toBe(135);
    expect(layout.qr.moduleDots).toBe(3);
    expect(layout.qr.quietZoneDots).toBe(6);
    expect(layout.slots.find((slot) => slot.id === 'name')).toMatchObject({ x: 155, w: 149 });
    expect(layout.slots.find((slot) => slot.id === 'location')).toMatchObject({ x: 16, y: 153, w: 288 });
    expect(layout.shortCode).toMatchObject({ y: 205, h: 19, fontPt: 5.5 });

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
  });
});
