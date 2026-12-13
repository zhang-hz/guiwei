/**
 * 标签 PDF：精确物理页尺寸 + 矢量二维码 + 嵌入字体（预子集 + `subset:false`）的单页/多页文档。
 *
 * 职责：把版式计划输出为可直接打印/分享的 PDF：页面 = 标称毫米（dots/8 × 72/25.4 pt），
 * QR 逐模块矢量矩形、文本用嵌入字体绘制、短码用 mono；批量时按顺序 `addPage` 成一份多页 PDF。
 *
 * 边界：不做位图 PNG 内嵌（设计 §8.5 的位图页方案被 spike 的矢量方案取代：栅格化后文本区
 * IoU 0.895–0.972、QR 区 IoU=1.000，且 `pdftotext` 可提取，故本实现采用矢量页）；不渲染画布、
 * 不写文件、不做解码验收（验收脚本负责）。
 *
 * 依赖方向：`pdf-lib` + `@pdf-lib/fontkit` + `subset-font`、`layout.ts`、`fonts.ts`、`constants.ts`；
 * 渲染器依赖本模块，本模块不反向依赖 canvas/PNG。
 *
 * 关键不变量：
 * - 页面尺寸误差 0：40×30→113.385827×85.039370pt；45×30→127.559055×85.039370；48×40→136.062992×113.385827；
 * - 字体按「本文档实际字符集」预子集后 `embedFont(bytes,{subset:false})`（绕过 pdf-lib 1.17.1
 *   `subset:true` 对本字体族的字形映射缺陷）；字体字节按字符集 SHA-256 缓存（LRU ≤16）；
 * - 文档不含运行时间戳：CreationDate/ModDate 固定 epoch，元数据固定，保证同输入同字节；
 * - QR 模块 = 0.5mm 精确（4 dots × 页面 pt/dot），静区不绘制（保持页白）。
 */
import { createHash } from 'node:crypto';

import fontkit from '@pdf-lib/fontkit';
import { PDFDocument, rgb } from 'pdf-lib';
import subsetFont from 'subset-font';

import type { LabelFontContext } from './fonts.js';
import type { LabelLayoutPlan, LabelTextSlot } from './layout.js';
import { DOTS_PER_PT, PT_PER_DOT, LABEL_RENDERER_VERSION } from './constants.js';
import { LabelRenderError } from '../render-port.js';

/** 页面坐标下的 1 dot 对应 pt：页面 pt / dots = (dots/8 × 72/25.4) / dots。 */
const PT_PER_DOT_PAGE = (72 / 25.4) / 8;

/** PDF 创建/修改时间固定值（epoch；保证确定性、不写入打印时间）。 */
const FIXED_PDF_DATE = new Date(0);

/** 字体子集缓存容量（按字符集 + 字体 SHA 命中；单条目约 60–200KB）。 */
const SUBSET_CACHE_LIMIT = 16;

/** 字体子集缓存条目。 */
interface SubsetCacheEntry {
  /** 预子集后的 CJK 字体字节。 */
  readonly cjk: Buffer;
  /** 预子集后的 mono 字体字节。 */
  readonly mono: Buffer;
}

/** 进程内字体子集缓存（字符集 → 子集字节；纯函数输入，重启失效）。 */
const subsetCache = new Map<string, SubsetCacheEntry>();

/** 计算 SHA-256。 */
function sha256Hex(data: string | Buffer): string {
  return createHash('sha256').update(data).digest('hex');
}

/** 收集一页中需要渲染的 CJK / mono 字符集（去重排序，稳定子集键）。 */
function collectPageCharacters(plan: LabelLayoutPlan): { cjk: string; mono: string } {
  const cjk = new Set<string>();
  for (const slot of plan.slots) {
    if (slot.id === 'separator') continue;
    for (const line of slot.lines) {
      for (const character of line) cjk.add(character);
    }
  }
  const mono = new Set<string>();
  for (const character of plan.shortCode.text) mono.add(character);
  return {
    cjk: [...cjk].sort().join(''),
    mono: [...mono].sort().join(''),
  };
}

/**
 * 按文档字符集预子集 CJK/mono 字体（缓存）。
 *
 * @param fonts 字体上下文。
 * @param cjkCharacters 文档用到的 CJK 字符集（排序去重）。
 * @param monoCharacters 文档用到的 mono 字符集。
 * @returns 预子集后的字体字节。
 * @remarks 字体子集只保留文档实际用到的字形；同一字符集多次渲染命中缓存（约 15–60ms 省一次）。
 */
async function subsetFontsForDocument(
  fonts: LabelFontContext,
  cjkCharacters: string,
  monoCharacters: string,
): Promise<SubsetCacheEntry> {
  const cacheKey = sha256Hex(`${fonts.fontSha256}|${cjkCharacters}|${monoCharacters}`);
  const cached = subsetCache.get(cacheKey);
  if (cached !== undefined) return cached;
  const cjkTarget = cjkCharacters.length > 0 ? cjkCharacters : ' ';
  const monoTarget = monoCharacters.length > 0 ? monoCharacters : '0';
  const [cjk, mono] = await Promise.all([
    subsetFont(fonts.cjkBytes, cjkTarget, { targetFormat: 'sfnt', noHinting: true }),
    subsetFont(fonts.monoBytes, monoTarget, { targetFormat: 'sfnt', noHinting: true }),
  ]);
  const entry: SubsetCacheEntry = { cjk: Buffer.from(cjk), mono: Buffer.from(mono) };
  if (subsetCache.size >= SUBSET_CACHE_LIMIT) {
    const oldestKey = subsetCache.keys().next().value;
    if (oldestKey !== undefined) subsetCache.delete(oldestKey);
  }
  subsetCache.set(cacheKey, entry);
  return entry;
}

/** PDF 单页输入：版式计划 + 该页 QR 矩阵（PNG/PDF 共用同一矩阵，保证几何一致）。 */
export interface LabelPdfPage {
  /** 版式计划（坐标 1× dots）。 */
  readonly plan: LabelLayoutPlan;
  /** QR 矩阵（v5-M 37×37；与 PNG 渲染使用同一矩阵）。 */
  readonly matrix: { readonly modules: Uint8Array; readonly moduleCount: number };
}

/** PDF 文本绘制依赖的字体对（pdf-lib 嵌入字体实例）。 */
interface EmbeddedPdfFonts {
  /** CJK 字体（名称/位置/meta/footer）。 */
  readonly cjk: Awaited<ReturnType<PDFDocument['embedFont']>>;
  /** mono 字体（短码）。 */
  readonly mono: Awaited<ReturnType<PDFDocument['embedFont']>>;
}

/** PDF 绘制坐标换算：dots → pt。 */
function toPt(dots: number): number {
  return dots * PT_PER_DOT_PAGE;
}

/** 绘制一个文本槽位（逐行 alphabetic 基线；居中按嵌入字体实测宽度）。 */
function drawTextSlot(
  page: Awaited<ReturnType<PDFDocument['addPage']>>,
  slot: LabelTextSlot,
  fonts: EmbeddedPdfFonts,
  fontContext: LabelFontContext,
  pageHeightPt: number,
): void {
  if (slot.lines.length === 0) return;
  // 字号先按 203dpi dots 换算（pt×203/72），再按页面 pt/dot 转成 PDF 字号：
  // 1 em 在页面上的物理大小 ≈ 标称 pt（避免把点阵 px 当成页面 pt 导致文字缩小约 2.8 倍）。
  const fontSizePt = slot.fontPt * DOTS_PER_PT * PT_PER_DOT_PAGE;
  const baselineOffsetDots = fontContext.baselineOffsetDots('cjk', slot.fontPt);
  for (let index = 0; index < slot.lines.length; index += 1) {
    const line = slot.lines[index]!;
    if (line.length === 0) continue;
    const baselineDots = slot.y + index * slot.lineHeightDots + slot.lineHeightDots / 2 + baselineOffsetDots;
    const textWidthPt = fonts.cjk.widthOfTextAtSize(line, fontSizePt);
    const xPt =
      slot.align === 'center'
        ? toPt(slot.x) + Math.max(0, (toPt(slot.w) - textWidthPt) / 2)
        : toPt(slot.x);
    page.drawText(line, {
      x: xPt,
      y: pageHeightPt - toPt(baselineDots),
      size: fontSizePt,
      font: fonts.cjk,
      color: rgb(0, 0, 0),
    });
  }
}

/** 绘制底部短码（mono，居中）。 */
function drawShortCode(
  page: Awaited<ReturnType<PDFDocument['addPage']>>,
  plan: LabelLayoutPlan,
  fonts: EmbeddedPdfFonts,
  fontContext: LabelFontContext,
  pageHeightPt: number,
): void {
  const shortCode = plan.shortCode;
  const fontSizePt = shortCode.fontPt * DOTS_PER_PT * PT_PER_DOT_PAGE;
  const textWidthPt = fonts.mono.widthOfTextAtSize(shortCode.text, fontSizePt);
  const xPt = toPt(shortCode.x) + Math.max(0, (toPt(shortCode.w) - textWidthPt) / 2);
  const baselineDots =
    shortCode.y + shortCode.h / 2 + fontContext.baselineOffsetDots('mono', shortCode.fontPt);
  page.drawText(shortCode.text, {
    x: xPt,
    y: pageHeightPt - toPt(baselineDots),
    size: fontSizePt,
    font: fonts.mono,
    color: rgb(0, 0, 0),
  });
}

/** 绘制矢量 QR（逐深色模块 4×4 dots 矩形；静区保持页白）。 */
function drawQrVector(
  page: Awaited<ReturnType<PDFDocument['addPage']>>,
  plan: LabelLayoutPlan,
  modules: Uint8Array,
  moduleCount: number,
  pageHeightPt: number,
): void {
  const { qr } = plan;
  const module = qr.moduleDots;
  const quiet = qr.quietZoneDots;
  const sizePt = toPt(module);
  for (let row = 0; row < moduleCount; row += 1) {
    const rowOffset = row * moduleCount;
    for (let column = 0; column < moduleCount; column += 1) {
      if (modules[rowOffset + column] !== 1) continue;
      page.drawRectangle({
        x: toPt(qr.x + quiet + column * module),
        y: pageHeightPt - toPt(qr.y + quiet + (row + 1) * module),
        width: sizePt,
        height: sizePt,
        color: rgb(0, 0, 0),
      });
    }
  }
}

/**
 * 生成标签 PDF（单页或多页）。
 *
 * @param pages 按输出顺序排列的页面（1..100 页；每页尺寸取自各自 plan）。
 * @param fonts 字体上下文（含字体字节与度量）。
 * @returns PDF 字节与页数；空输入/超 100 页抛 `LabelRenderError('render')`。
 * @throws LabelRenderError('render') 字体嵌入/PDF 保存失败、页数为 0 或超过 100。
 * @remarks 输出确定性：固定元数据与 epoch 日期、`useObjectStreams:false`、字体按字符集缓存；
 * 同一 plans+字体资产 → 同字节（自测断言）。
 */
export async function createLabelPdf(
  pages: readonly LabelPdfPage[],
  fonts: LabelFontContext,
): Promise<{ bytes: Buffer; pageCount: number; widthDots: number; heightDots: number }> {
  if (pages.length === 0) {
    throw new LabelRenderError('render', 'PDF 至少需要 1 页标签');
  }
  if (pages.length > 100) {
    throw new LabelRenderError('render', 'PDF 最多 100 页标签');
  }
  const firstPlan = pages[0]!.plan;
  const cjkCharacters = new Set<string>();
  const monoCharacters = new Set<string>();
  for (const { plan } of pages) {
    const pageCharacters = collectPageCharacters(plan);
    for (const character of pageCharacters.cjk) cjkCharacters.add(character);
    for (const character of pageCharacters.mono) monoCharacters.add(character);
  }
  const subset = await subsetFontsForDocument(
    fonts,
    [...cjkCharacters].sort().join(''),
    [...monoCharacters].sort().join(''),
  );

  let document: PDFDocument;
  let embedded: EmbeddedPdfFonts;
  try {
    document = await PDFDocument.create({ updateMetadata: false });
    document.registerFontkit(fontkit);
    document.setTitle('GUIWEI label');
    document.setAuthor('');
    document.setSubject('');
    document.setKeywords([]);
    document.setCreator('guiwei');
    document.setProducer(LABEL_RENDERER_VERSION);
    document.setCreationDate(FIXED_PDF_DATE);
    document.setModificationDate(FIXED_PDF_DATE);
    const cjk = await document.embedFont(subset.cjk, { subset: false });
    const mono = await document.embedFont(subset.mono, { subset: false, customName: 'GuiweiLabelMono' });
    embedded = { cjk, mono };
  } catch (error) {
    throw new LabelRenderError('render', `PDF 字体嵌入失败：${error instanceof Error ? error.message : '未知原因'}`);
  }

  try {
    for (const { plan, matrix } of pages) {
      const widthPt = toPt(plan.widthDots);
      const heightPt = toPt(plan.heightDots);
      const page = document.addPage([widthPt, heightPt]);
      // 页面白底由 PDF 页面隐含；QR 静区不绘制即为白。
      for (const slot of plan.slots) {
        if (slot.id === 'separator') {
          page.drawRectangle({
            x: toPt(slot.x),
            y: heightPt - toPt(slot.y + slot.h),
            width: toPt(slot.w),
            height: Math.max(toPt(slot.h), 0.35),
            color: rgb(0, 0, 0),
          });
        } else {
          drawTextSlot(page, slot, embedded, fonts, heightPt);
        }
      }
      drawShortCode(page, plan, embedded, fonts, heightPt);
      drawQrVector(page, plan, matrix.modules, matrix.moduleCount, heightPt);
    }
    const bytes = Buffer.from(await document.save({ useObjectStreams: false }));
    return {
      bytes,
      pageCount: pages.length,
      widthDots: firstPlan.widthDots,
      heightDots: firstPlan.heightDots,
    };
  } catch (error) {
    if (error instanceof LabelRenderError) throw error;
    throw new LabelRenderError('render', `PDF 生成失败：${error instanceof Error ? error.message : '未知原因'}`);
  }
}

/** 清空 PDF 字体子集缓存（仅测试用）。 */
export function resetPdfCachesForTests(): void {
  subsetCache.clear();
}

/** 页面 pt/dot 换算常量（测试校验页面尺寸）。 */
export { PT_PER_DOT, PT_PER_DOT_PAGE };
