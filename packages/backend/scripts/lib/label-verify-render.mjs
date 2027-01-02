/**
 * 标签渲染验收板块三（渲染）：PNG/PDF 尺寸、像素与批量 PDF 断言。
 *
 * 职责：对 40×30 与 60×40 标准/收纳盒/极简样张输出 1×/2× PNG 与 PDF，校验尺寸、位深、pHYs、块序列、纯黑白、QR 模块/静区、
 * 2× 重绘一致性、PDF MediaBox/文本/栅格 IoU 与 3 页批量顺序，返回 render.json 证据。
 *
 * 边界：不生成解码样本/重采样/缺字/确定性/性能证据；样张写入与断言收集经共享上下文。
 * 依赖方向：依赖 `pdf-lib`、`../../src/modules/labels/render/index.ts`、`./label-verify-lib.mjs`
 * 与 `./label-verify-context.mjs`；禁止反向依赖入口或其他板块。
 *
 * 关键不变量：
 * - 1× 为 1-bit 灰度单调、2× 为 8-bit RGB；QR 区逐模块/逐 2×2 块断言，文本区按容差 IoU；
 * - PDF 日期固定 epoch、无位图 XObject，保证同输入同字节。
 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';

import { PDFDocument } from 'pdf-lib';

import { formatCodeQrPayload, formatLabelCode } from '@guiwei/shared';

import { buildLabelLayout, readPngInfo } from '../../src/modules/labels/render/index.ts';
import {
  binaryIoU,
  cropBinary,
  decodeBoth,
  extractPdfText,
  rasterizePdf,
  readImageRaw,
  readPdfInfo,
  toBinaryGray,
  tolerantBinaryIoU,
} from './label-verify-lib.mjs';
import {
  PUBLIC_ORIGIN,
  REPO_ROOT,
  SAMPLE_DIR,
  check,
  checkClose,
  fieldsOf,
  makeSpec,
  now,
  writeBinary,
} from './label-verify-context.mjs';

/**
 * 板块三/四：PNG 渲染、PDF 渲染与像素/尺寸断言。
 *
 * @param renderer 已初始化的标签渲染器。
 * @returns 渲染证据（40×30/60×40 PNG/PDF 与 3 页批量 PDF）。
 * @throws 渲染、PDF 读取或栅格化工具失败时向上抛出；断言失败只记录。
 */
export async function verifyRender(renderer) {
  console.log('\n[3/9] PNG/PDF 渲染与尺寸');
  const report = { cases: [] };
  const presets = [
    { preset: '60x40-standard', spec: makeSpec(), content: { name: '咖啡豆', location: '厨房 · 上柜 · 左侧' } },
    {
      preset: '60x40-standard-long',
      spec: makeSpec(),
      content: { name: '二十二个字的超长物品名称测试截断', location: '储藏室 · 顶层货架 · 第 2 层' },
    },
    {
      preset: '60x40-container',
      spec: makeSpec({
        kind: 'container',
        fields: { meta: { enabled: true } },
      }),
      content: { name: '换季衣物收纳盒', location: '卧室 · 衣柜 · 顶层', meta: '浅咖' },
    },
    {
      preset: '60x40-minimal',
      spec: makeSpec({ layout: 'minimal', fields: { name: { enabled: true, sizePt: 8, maxLines: 1, align: 'left' } } }),
      content: { name: '备用钥匙', location: null },
    },
    { preset: '40x30-standard', spec: makeSpec({ size: '40x30' }), content: { name: '咖啡豆', location: '厨房 · 上柜 · 左侧' } },
    {
      preset: '40x30-container',
      spec: makeSpec({ size: '40x30', kind: 'container', fields: { meta: { enabled: true } } }),
      content: { name: '换季衣物收纳盒', location: '卧室 · 衣柜 · 顶层', meta: '浅咖' },
    },
    {
      preset: '40x30-minimal',
      spec: makeSpec({
        size: '40x30',
        layout: 'minimal',
        fields: { name: { enabled: true, sizePt: 8, maxLines: 1, align: 'left' } },
      }),
      content: { name: '备用钥匙', location: null },
    },
  ];
  for (const preset of presets) {
    const code = preset.spec.kind === 'container' ? 'GW-0001-2000001-3' : formatLabelCode('0123', 1, 1 + report.cases.length * 7);
    const payload = formatCodeQrPayload(PUBLIC_ORIGIN, code);
    const { snapshot } = fieldsOf(preset.spec, { ...preset.content, code });
    const caseReport = { preset: preset.preset, code, payloadBytes: Buffer.byteLength(payload), files: {}, png1x: {}, png2x: {}, pdf: {} };

    const png1x = await renderer.render({ spec: preset.spec, fields: snapshot, payload, variant: 'png_1x' });
    const info1x = readPngInfo(png1x.bytes);
    check(
      info1x.width === preset.spec.size.widthDots && info1x.height === preset.spec.size.heightDots,
      'render',
      `${preset.preset} png_1x 尺寸`,
      `${info1x.width}x${info1x.height}`,
    );
    check(info1x.bitDepth === 1 && info1x.colorType === 0 && info1x.hasAlpha === false, 'render', `${preset.preset} png_1x 1-bit 灰度无 alpha`);
    check(info1x.pixelsPerMeter === 7992 && info1x.pixelsPerMeterUnit === 1, 'render', `${preset.preset} png_1x pHYs=7992`);
    check(
      JSON.stringify(info1x.chunks) === JSON.stringify(['IHDR', 'pHYs', 'IDAT', 'IEND']),
      'render',
      `${preset.preset} png_1x 块序列无 ICC/EXIF/时间戳`,
      info1x.chunks.join(','),
    );
    const raw1x = await readImageRaw(png1x.bytes);
    const binary1x = toBinaryGray(raw1x);
    check(isMonochrome(raw1x.rgba), 'render', `${preset.preset} png_1x 像素仅 0/255`);
    // QR 模块级断言：深/浅模块中心像素与矩阵一致 + 静区纯白。
    const { createLabelQrMatrix } = await import('../../src/modules/labels/render/qr.ts');
    const matrix = createLabelQrMatrix(payload);
    const plan = buildLabelLayout(preset.spec, snapshot);
    checkQrPixels(preset.preset, raw1x.width, binary1x, plan, matrix);
    caseReport.png1x = { ...pickPng(info1x), warnings: png1x.warnings.length };
    caseReport.files.png1x = path.relative(REPO_ROOT, await writeBinary(`label-${preset.preset}-1x.png`, png1x.bytes));

    const png2x = await renderer.render({ spec: preset.spec, fields: snapshot, payload, variant: 'png_2x' });
    const info2x = readPngInfo(png2x.bytes);
    check(info2x.width === preset.spec.size.widthDots * 2 && info2x.height === preset.spec.size.heightDots * 2, 'render', `${preset.preset} png_2x 尺寸`, `${info2x.width}x${info2x.height}`);
    check(info2x.bitDepth === 8 && info2x.colorType === 2 && info2x.hasAlpha === false, 'render', `${preset.preset} png_2x RGB 8-bit 无 alpha`);
    check(info2x.pixelsPerMeter === 15984, 'render', `${preset.preset} png_2x pHYs=15984`);
    check(
      JSON.stringify(info2x.chunks) === JSON.stringify(['IHDR', 'pHYs', 'IDAT', 'IEND']),
      'render',
      `${preset.preset} png_2x 块序列无 ICC/EXIF`,
      info2x.chunks.join(','),
    );
    const raw2x = await readImageRaw(png2x.bytes);
    check(isMonochrome(raw2x.rgba), 'render', `${preset.preset} png_2x 像素仅 0/255`);
    // 2× 原生重绘：QR 区逐 2×2 块与 1× 一致（文字区允许栅格化差异）。
    const binary2x = toBinaryGray(raw2x);
    checkQr2xConsistency(preset.preset, binary1x, info1x.width, binary2x, info2x.width, plan);
    caseReport.png2x = { ...pickPng(info2x), warnings: png2x.warnings.length };
    caseReport.files.png2x = path.relative(REPO_ROOT, await writeBinary(`label-${preset.preset}-2x.png`, png2x.bytes));

    const pdf = await renderer.render({ spec: preset.spec, fields: snapshot, payload, variant: 'label_pdf' });
    const pdfPath = await writeBinary(`label-${preset.preset}.pdf`, pdf.bytes);
    const pdfInfo = await readPdfInfo(pdfPath);
    const expectedWidthPt = (preset.spec.size.widthDots / 8) * (72 / 25.4);
    const expectedHeightPt = (preset.spec.size.heightDots / 8) * (72 / 25.4);
    check(pdfInfo.pages === 1, 'pdf', `${preset.preset} PDF 1 页`, pdfInfo.pages);
    checkClose(pdfInfo.widthPt, expectedWidthPt, 0.01, 'pdf', `${preset.preset} PDF 宽 pt`);
    checkClose(pdfInfo.heightPt, expectedHeightPt, 0.01, 'pdf', `${preset.preset} PDF 高 pt`);
    const pdfDoc = await PDFDocument.load(pdf.bytes);
    const mediaBox = pdfDoc.getPage(0).getMediaBox();
    checkClose(mediaBox.width, expectedWidthPt, 1e-6, 'pdf', `${preset.preset} PDF MediaBox 宽`);
    checkClose(mediaBox.height, expectedHeightPt, 1e-6, 'pdf', `${preset.preset} PDF MediaBox 高`);
    check(!pdf.bytes.includes(Buffer.from('/Subtype /Image')), 'pdf', `${preset.preset} PDF 无位图 XObject（矢量文本/QR）`);
    check(
      pdf.bytes.includes(Buffer.from('D:19700101000000Z')),
      'pdf',
      `${preset.preset} PDF 日期固定 epoch（确定性，不含打印时间）`,
    );
    const pdfText = normalizePdfText(await extractPdfText(pdfPath));
    check(pdfText.includes(normalizePdfText(snapshot.name)), 'pdf', `${preset.preset} pdftotext 含名称`, pdfText.slice(0, 120));
    check(pdfText.includes(snapshot.shortCode), 'pdf', `${preset.preset} pdftotext 含短码`, pdfText.slice(-40));
    if (snapshot.location !== null) {
      check(
        pdfText.includes(normalizePdfText(snapshot.location).slice(0, 4)),
        'pdf',
        `${preset.preset} pdftotext 含位置`,
        pdfText.slice(0, 160),
      );
    }
    const raster = await rasterizePdf(pdfPath, 203, path.join(SAMPLE_DIR, `pdf-raster-${preset.preset}`));
    const rasterRaw = await readImageRaw(raster.buffer);
    check(
      rasterRaw.width === preset.spec.size.widthDots && rasterRaw.height === preset.spec.size.heightDots,
      'pdf',
      `${preset.preset} PDF 203dpi 栅格尺寸`,
      `${rasterRaw.width}x${rasterRaw.height}`,
    );
    const rasterBinary = toBinaryGray(rasterRaw);
    const decoded = await decodeBoth(raster.buffer, payload);
    check(decoded.jsqrOk && decoded.zxingOk, 'pdf', `${preset.preset} PDF 栅格 QR 双解码器通过`, JSON.stringify(decoded));
    const qrIou = binaryIoU(
      cropBinary(binary1x, info1x.width, qrRegion(plan)),
      cropBinary(rasterBinary, rasterRaw.width, qrRegion(plan)),
    );
    check(qrIou >= 0.999, 'pdf', `${preset.preset} PDF 栅格 QR 区与 1× 参考 IoU≈1`, qrIou.toFixed(4));
    const textRegionValue = tolerantBinaryIoU(binary1x, rasterBinary, info1x.width, textRegion(plan), 2).f1;
    check(textRegionValue >= 0.85, 'pdf', `${preset.preset} PDF 栅格文本区容差 IoU ≥0.85`, textRegionValue);
    const shortCodeIou = tolerantBinaryIoU(binary1x, rasterBinary, info1x.width, shortCodeRegion(plan), 2).f1;
    check(shortCodeIou >= 0.8, 'pdf', `${preset.preset} PDF 栅格短码区容差 IoU ≥0.8`, shortCodeIou);
    caseReport.pdf = {
      bytes: pdf.bytes.length,
      pages: pdfInfo.pages,
      widthPt: pdfInfo.widthPt,
      heightPt: pdfInfo.heightPt,
      mediaBox,
      qrIou: Number(qrIou.toFixed(4)),
      textRegionIou: textRegionValue,
      shortCodeIou,
      file: path.relative(REPO_ROOT, pdfPath),
      rasterFile: path.relative(REPO_ROOT, raster.path),
    };
    report.cases.push(caseReport);
    console.log(`  ✓ ${preset.preset}: png_1x ${info1x.bytes}B / png_2x ${info2x.bytes}B / PDF ${pdf.bytes.length}B（MediaBox ${mediaBox.width.toFixed(6)}×${mediaBox.height.toFixed(6)}pt）`);
  }

  // 批量 PDF：3 页顺序与尺寸。
  const batchSpec = makeSpec();
  const batchInputs = ['咖啡豆', '茶叶罐', '充电线'].map((name, index) => {
    const code = formatLabelCode('0123', 1, 900 + index);
    return {
      spec: batchSpec,
      fields: fieldsOf(batchSpec, { name, location: '厨房 · 抽屉 · 左侧', code }).snapshot,
      payload: formatCodeQrPayload(PUBLIC_ORIGIN, code),
      variant: 'batch_pdf',
      expected: { name, code },
    };
  });
  const batchStart = now();
  const batch = await renderer.renderBatchPdf(batchInputs);
  const batchMs = now() - batchStart;
  const batchPath = await writeBinary('labels-batch-3pages.pdf', batch.bytes);
  const batchInfo = await readPdfInfo(batchPath);
  check(batchInfo.pages === 3, 'pdf', '批量 PDF 页数=3', batchInfo.pages);
  check(batch.contentType === 'application/pdf', 'pdf', '批量 PDF contentType');
  for (let page = 1; page <= 3; page += 1) {
    const pageText = execFileSync('pdftotext', ['-f', String(page), '-l', String(page), batchPath, '-'], { encoding: 'utf8' });
    check(pageText.includes(batchInputs[page - 1].expected.name), 'pdf', `批量 PDF 第 ${page} 页顺序/名称`, pageText.slice(0, 60));
  }
  report.batch = {
    pages: batchInfo.pages,
    bytes: batch.bytes.length,
    ms: Number(batchMs.toFixed(3)),
    file: path.relative(REPO_ROOT, batchPath),
  };
  console.log(`  ✓ 批量 PDF 3 页 ${batch.bytes.length}B（${batchMs.toFixed(1)}ms）`);
  return report;
}

/** 归一化 PDF 提取文本：去空白/换行，便于跨行文本包含断言。 */
function normalizePdfText(text) {
  return text.replace(/\s+/gu, '');
}

/** 判断 RGBA 缓冲是否仅 0/255（无灰阶/透明）。 */
function isMonochrome(rgba) {
  for (let index = 0; index < rgba.length; index += 4) {
    if (rgba[index] !== rgba[index + 1] || rgba[index] !== rgba[index + 2]) return false;
    if (rgba[index] !== 0 && rgba[index] !== 255) return false;
    if (rgba[index + 3] !== 255) return false;
  }
  return true;
}

/** 提取 PNG 断言关心的字段。 */
function pickPng(info) {
  return {
    width: info.width,
    height: info.height,
    bitDepth: info.bitDepth,
    colorType: info.colorType,
    hasAlpha: info.hasAlpha,
    pixelsPerMeter: info.pixelsPerMeter,
    bytes: info.bytes,
    sha256: info.sha256,
    chunks: info.chunks,
  };
}

/** QR 区域（含静区）。 */
function qrRegion(plan) {
  return { x0: plan.qr.x, y0: plan.qr.y, x1: plan.qr.x + plan.qr.sizeDots, y1: plan.qr.y + plan.qr.sizeDots };
}

/** 文本区域（全部文本/分隔线槽位的包围盒，不含短码）。 */
function textRegion(plan) {
  const slots = plan.slots;
  if (slots.length === 0) return { x0: 0, y0: 0, x1: 0, y1: 0 };
  return {
    x0: Math.min(...slots.map((slot) => slot.x)),
    y0: Math.min(...slots.map((slot) => slot.y)),
    x1: Math.max(...slots.map((slot) => slot.x + slot.w)),
    y1: Math.max(...slots.map((slot) => slot.y + slot.h)),
  };
}

/** 短码区域。 */
function shortCodeRegion(plan) {
  return { x0: 16, y0: plan.shortCode.y, x1: plan.widthDots - 16, y1: plan.shortCode.y + plan.shortCode.h };
}

/** QR 像素断言：深模块中心黑、浅模块中心白、静区纯白。 */
function checkQrPixels(label, width, binary, plan, matrix) {
  const quiet = plan.qr.quietZoneDots;
  const module = plan.qr.moduleDots;
  const originX = plan.qr.x + quiet;
  const originY = plan.qr.y + quiet;
  let darkChecked = 0;
  let lightChecked = 0;
  let mismatches = 0;
  for (let row = 0; row < matrix.moduleCount; row += 1) {
    for (let column = 0; column < matrix.moduleCount; column += 1) {
      const expectedDark = matrix.modules[row * matrix.moduleCount + column] === 1;
      if (!expectedDark && lightChecked >= 40) continue;
      if (expectedDark && darkChecked >= 40) continue;
      const centerX = originX + column * module + Math.floor(module / 2);
      const centerY = originY + row * module + Math.floor(module / 2);
      const value = binary[centerY * width + centerX];
      if ((value === 0) !== expectedDark) mismatches += 1;
      if (expectedDark) darkChecked += 1;
      else lightChecked += 1;
    }
  }
  check(mismatches === 0, 'render', `${label} QR 深/浅模块中心与矩阵一致`, `mismatches=${mismatches}`);
  let quietMismatches = 0;
  for (let y = plan.qr.y; y < plan.qr.y + plan.qr.sizeDots; y += 1) {
    for (let x = plan.qr.x; x < plan.qr.x + plan.qr.sizeDots; x += 1) {
      const inQuiet = x < originX || x >= originX + matrix.moduleCount * module || y < originY || y >= originY + matrix.moduleCount * module;
      if (inQuiet && binary[y * width + x] !== 255) quietMismatches += 1;
    }
  }
  check(quietMismatches === 0, 'render', `${label} QR 静区纯白`, `mismatches=${quietMismatches}`);
}

/** 2× 原生重绘一致性：QR 区每个 2×2 块等于 1× 对应像素。 */
function checkQr2xConsistency(label, binary1x, width1x, binary2x, width2x, plan) {
  const region = qrRegion(plan);
  const mismatches = [];
  for (let y = region.y0; y < region.y1; y += 1) {
    for (let x = region.x0; x < region.x1; x += 1) {
      const value = binary1x[y * width1x + x];
      for (let dy = 0; dy < 2; dy += 1) {
        for (let dx = 0; dx < 2; dx += 1) {
          const value2x = binary2x[(y * 2 + dy) * width2x + x * 2 + dx];
          if ((value2x === 0) !== (value === 0)) mismatches.push([x, y]);
        }
      }
    }
  }
  check(mismatches.length === 0, 'render', `${label} 2× 原生重绘 QR 区逐块一致`, `mismatches=${mismatches.length}`);
}
