/**
 * 标签渲染字体运行时：字体资产校验、canvas 注册一次、fontkit 字形覆盖与文本度量。
 *
 * 职责：加载并校验 `render/assets/` 下的 GB2312 CJK 静态子集（含位置分隔符 U+00B7）与 mono TTF，
 * 按进程注册一次（显式 `{weight:400}`，可变字体已在构建期钉到 400），提供：
 * - fontkit cmap 缺字预检（只按 CJK 子集判定；canvas 缺字会静默回退系统字体，绝不能用像素判断）；
 * - 真实字体度量（文本宽度、CJK/mono 基线偏移）供布局换行与 canvas/PDF 绘制共用；
 * - PDF 需要的字体源字节（按文档字符集预子集）。
 *
 * 边界：不布局、不画像素、不编码 PNG/PDF；不联网、不写文件、不改字体资产。
 * 依赖方向：`@napi-rs/canvas`（注册与测量）、`fontkit`（cmap/度量）、
 * `constants.ts`（单位）、node 标准库；渲染层依赖本模块，本模块不反向依赖渲染/PDF。
 *
 * 关键不变量：
 * - 资产 SHA-256 必须与 `fonts.manifest.json` 一致（含组合 `fontSha256`），否则构造失败；
 * - 同一进程同一 alias 只注册一次；字体缺失/注册失败是启动错误，不回退系统字体；
 * - 注册显式 400 字重（源可变字体默认命名实例是 Thin）；渲染文本字体串只写本模块 alias；
 * - 字形判定只用 fontkit cmap（`glyphForCodePoint().id !== 0`），结果按码位缓存；
 * - 缺字预检只认 CJK 子集，不以 mono 或系统字体兜底；短码 ASCII 亦由 CJK 子集覆盖；
 * - 度量基于固定字体资产与 `setTextRenderer('portable')`，同输入跨平台像素稳定。
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { GlobalFonts, createCanvas, setTextRenderer, type CanvasRenderingContext2D } from '@napi-rs/canvas';
import * as fontkit from 'fontkit';

import type { LabelGlyphCheckerPort } from '../render-port.js';
import { DOTS_PER_PT } from './constants.js';

/** CJK 字体族 alias（canvas font 串与 PDF 预子集共用来源；不与系统字体族重名）。 */
export const LABEL_FONT_FAMILY_CJK = 'Guiwei Label CJK';

/** mono 字体族 alias（短码专用）。 */
export const LABEL_FONT_FAMILY_MONO = 'Guiwei Label Mono';

/** 字体资产目录相对模块的位置（dev=src、构建产物=dist，构建脚本会同步复制 assets）。 */
const DEFAULT_ASSET_DIR = fileURLToPath(new URL('./assets/', import.meta.url));

/** 进程级已注册字体族（alias → 注册后的 family）；避免重复注册。 */
const registeredFamilies = new Set<string>();

/** 进程级文本渲染模式初始化标记（portable=跨平台像素一致，需在创建 canvas 前设置一次）。 */
let textRendererInitialized = false;

/** 字体 manifest 结构（`fonts.manifest.json`；不含时间戳，逐字节可复现）。 */
export interface LabelFontManifest {
  /** manifest 格式版本。 */
  readonly format: number;
  /** 生成器路径。 */
  readonly generator: string;
  /** 固定 DPI。 */
  readonly dpi: number;
  /** CJK 子集条目。 */
  readonly cjk: LabelFontAssetEntry;
  /** mono 条目。 */
  readonly mono: LabelFontAssetEntry;
  /** 许可信息。 */
  readonly license: { readonly spdx: string; readonly files: { readonly file: string; readonly sha256: string }[] };
  /** 字体组合 SHA-256（参与 renderKey）。 */
  readonly fontSha256: string;
}

/** 单个字体资产条目。 */
export interface LabelFontAssetEntry {
  /** 文件名。 */
  readonly file: string;
  /** canvas 注册与 PDF 使用的字体族 alias。 */
  readonly family: string;
  /** 字节数。 */
  readonly bytes: number;
  /** SHA-256（小写十六进制）。 */
  readonly sha256: string;
  /** 覆盖统计。 */
  readonly coverage: {
    /** GB2312 字符数（仅 CJK 子集声明）。 */
    readonly gb2312?: number;
    /** 可打印 ASCII 字符数。 */
    readonly asciiPrintable?: number;
    /** 标签位置分隔符 U+00B7 的字符数（仅 CJK 子集声明）。 */
    readonly locationSeparator?: number;
    /** 目标字符集码位总数。 */
    readonly totalCodePoints?: number;
    /** 缺失字符（构建期必须为空）。 */
    readonly missing?: readonly string[];
  };
}

/** 字体上下文选项。 */
export interface LabelFontContextOptions {
  /** 字体资产目录（缺省 `LABEL_FONT_DIR` 或模块同目录 assets）。 */
  readonly fontDir?: string;
  /** CJK 字体文件显式覆盖（缺省 `LABEL_FONT_PATH` 或 manifest 声明）。 */
  readonly cjkFontPath?: string;
  /** mono 字体文件显式覆盖（缺省 `LABEL_FONT_MONO_PATH` 或 manifest 声明）。 */
  readonly monoFontPath?: string;
  /** 是否跳过 canvas 注册（仅 PDF 预子集/字形检查场景；默认 false）。 */
  readonly skipCanvasRegistration?: boolean;
}

/** 已校验字体资产（路径、字节、SHA、manifest）。 */
export interface VerifiedLabelFontAssets {
  /** 资产目录绝对路径。 */
  readonly assetDir: string;
  /** manifest。 */
  readonly manifest: LabelFontManifest;
  /** CJK 字体绝对路径。 */
  readonly cjkPath: string;
  /** mono 字体绝对路径。 */
  readonly monoPath: string;
  /** 字体组合 SHA-256（= manifest.fontSha256）。 */
  readonly fontSha256: string;
}

/** 计算 SHA-256（小写十六进制）。 */
function sha256Hex(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** 解析字体资产目录：显式参数 > `LABEL_FONT_DIR` > 模块同目录 assets。 */
export function resolveLabelFontDir(fontDir?: string): string {
  if (fontDir !== undefined && fontDir.length > 0) return path.resolve(fontDir);
  const fromEnv = process.env.LABEL_FONT_DIR;
  if (fromEnv !== undefined && fromEnv.length > 0) return path.resolve(fromEnv);
  return DEFAULT_ASSET_DIR;
}

/**
 * 读取并校验字体资产（manifest 与字体文件 SHA-256 一致、组合哈希一致）。
 *
 * @param options 目录/显式文件覆盖。
 * @returns 已校验资产；`fontSha256` 参与 renderKey。
 * @throws Error 资产缺失、字节/SHA-256 不匹配、组合哈希不一致（启动失败，不回退系统字体）。
 */
export function loadVerifiedLabelFontAssets(options: LabelFontContextOptions = {}): VerifiedLabelFontAssets {
  const assetDir = resolveLabelFontDir(options.fontDir);
  const manifestPath = path.join(assetDir, 'fonts.manifest.json');
  if (!existsSync(manifestPath)) {
    throw new Error(`标签字体 manifest 缺失：${manifestPath}（运行 node tools/labels/build-font.mjs）`);
  }
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as LabelFontManifest;
  const cjkPath = path.resolve(options.cjkFontPath ?? process.env.LABEL_FONT_PATH ?? path.join(assetDir, manifest.cjk.file));
  const monoPath = path.resolve(
    options.monoFontPath ?? process.env.LABEL_FONT_MONO_PATH ?? path.join(assetDir, manifest.mono.file),
  );
  const verify = (entry: LabelFontAssetEntry, filePath: string): void => {
    if (!existsSync(filePath)) throw new Error(`标签字体文件缺失：${filePath}`);
    const bytes = readFileSync(filePath);
    const actual = sha256Hex(bytes);
    if (bytes.length !== entry.bytes || actual !== entry.sha256) {
      throw new Error(`标签字体资产与 manifest 不一致：${path.basename(filePath)} bytes=${bytes.length} sha256=${actual}`);
    }
  };
  verify(manifest.cjk, cjkPath);
  verify(manifest.mono, monoPath);
  const combined = sha256Hex(Buffer.from(`cjk:${manifest.cjk.sha256}|mono:${manifest.mono.sha256}`, 'utf8'));
  if (combined !== manifest.fontSha256) {
    throw new Error('标签字体组合 SHA-256 与 manifest 不一致');
  }
  for (const license of manifest.license.files) {
    const licensePath = path.join(assetDir, license.file);
    if (!existsSync(licensePath)) throw new Error(`标签字体许可文件缺失：${licensePath}`);
    if (sha256Hex(readFileSync(licensePath)) !== license.sha256) {
      throw new Error(`标签字体许可文件 SHA-256 不一致：${license.file}`);
    }
  }
  return { assetDir, manifest, cjkPath, monoPath, fontSha256: combined };
}

/** 字体 em 盒中心相对基线的比例（由真实字形 bbox 计算，用于行盒内垂直居中）。 */
interface EmBoxCenter {
  /** 字形盒中心相对基线的比例（em，y 向下为正；约 0.38）。 */
  readonly centerEm: number;
  /** 字形盒高度（em）。 */
  readonly heightEm: number;
}

/** 打开单字体文件（拒绝 ttc/collection；标签资产只允许单字面 TTF）。 */
function openSingleFont(bytes: Buffer, label: string): fontkit.Font {
  const font = fontkit.create(bytes);
  if (!('glyphForCodePoint' in font)) {
    throw new Error(`标签字体必须是单字面 TTF（不支持字体集合）：${label}`);
  }
  return font;
}

/** 计算代表性字符并集的字形盒中心（em）。 */
function emBoxCenterOf(font: fontkit.Font, sampleCharacters: readonly string[]): EmBoxCenter {
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const character of sampleCharacters) {
    const glyph = font.glyphForCodePoint(character.codePointAt(0) ?? 0);
    if (glyph.id === 0) continue;
    minY = Math.min(minY, glyph.bbox.minY);
    maxY = Math.max(maxY, glyph.bbox.maxY);
  }
  if (!Number.isFinite(minY) || !Number.isFinite(maxY)) {
    return { centerEm: 0.38, heightEm: 1 };
  }
  const upem = font.unitsPerEm;
  return { centerEm: (maxY + minY) / 2 / upem, heightEm: (maxY - minY) / upem };
}

/** 标签字体运行时上下文（进程内共享；构造后只读）。 */
export interface LabelFontContext {
  /** 已校验资产。 */
  readonly assets: VerifiedLabelFontAssets;
  /** 组合 SHA-256（参与 renderKey）。 */
  readonly fontSha256: string;
  /** CJK fontkit 字体对象（cmap/度量）。 */
  readonly cjkFont: fontkit.Font;
  /** mono fontkit 字体对象（短码度量；不参与缺字预检）。 */
  readonly monoFont: fontkit.Font;
  /** CJK 字体字节（PDF 按文档字符集预子集用；只读）。 */
  readonly cjkBytes: Buffer;
  /** mono 字体字节（短码绘制与 PDF 预子集）。 */
  readonly monoBytes: Buffer;
  /** 测量文本宽度（dots）。 */
  measureText(text: string, sizePt: number, family: 'cjk' | 'mono'): number;
  /** 行盒内基线偏移（dots）：baseline = lineTop + lineHeight/2 + 本偏移。 */
  baselineOffsetDots(family: 'cjk' | 'mono', sizePt: number): number;
  /** CJK 子集字形覆盖检查（码位级缓存；不含 mono/系统字体兜底）。 */
  hasGlyph(character: string): boolean;
  /** CJK 子集缺失字符列表（去重、按出现顺序；不回退 mono/系统字体）。 */
  missingGlyphs(text: string): readonly string[];
  /** 已注册的 canvas 字体族名（未注册时返回 null）。 */
  readonly canvasFamilies: { readonly cjk: string; readonly mono: string } | null;
}

/** 进程级字体上下文缓存（键=资产目录+显式路径；同进程只注册/解析一次）。 */
const contextCache = new Map<string, LabelFontContext>();

/** 初始化一次文本渲染模式（portable：跨平台同像素）。 */
function ensureTextRenderer(): void {
  if (textRendererInitialized) return;
  setTextRenderer('portable');
  textRendererInitialized = true;
}

/**
 * 创建/复用字体上下文（同一进程同一资产组合只构造一次）。
 *
 * @param options 字体目录/显式路径。
 * @returns 字体上下文（含 canvas 注册与 fontkit 解析）。
 * @throws Error 资产校验失败或 canvas 注册失败。
 */
export function createLabelFontContext(options: LabelFontContextOptions = {}): LabelFontContext {
  const verified = loadVerifiedLabelFontAssets(options);
  const cacheKey = `${verified.cjkPath}|${verified.monoPath}|${options.skipCanvasRegistration === true ? 'noreg' : 'reg'}`;
  const cached = contextCache.get(cacheKey);
  if (cached !== undefined) return cached;

  ensureTextRenderer();
  const cjkBytes = readFileSync(verified.cjkPath);
  const monoBytes = readFileSync(verified.monoPath);
  const cjkFont = openSingleFont(cjkBytes, path.basename(verified.cjkPath));
  const monoFont = openSingleFont(monoBytes, path.basename(verified.monoPath));

  let canvasFamilies: { cjk: string; mono: string } | null = null;
  if (options.skipCanvasRegistration !== true) {
    registerFamily(LABEL_FONT_FAMILY_CJK, verified.cjkPath);
    registerFamily(LABEL_FONT_FAMILY_MONO, verified.monoPath);
    canvasFamilies = { cjk: LABEL_FONT_FAMILY_CJK, mono: LABEL_FONT_FAMILY_MONO };
  }

  const measureCanvas = createCanvas(8, 8);
  const measureContext = measureCanvas.getContext('2d');
  measureContext.lang = 'zh-Hans';
  const measurementCache = new Map<string, number>();
  const glyphCache = new Map<number, boolean>();
  const cjkEmBox = emBoxCenterOf(cjkFont, ['国', '物', '一', '名']);
  const monoEmBox = emBoxCenterOf(monoFont, ['0', 'M', 'A', '—']);

  /** 设置测量上下文字体串（同一字体族 alias + px；不依赖系统字体）。 */
  const applyFont = (context: CanvasRenderingContext2D, family: 'cjk' | 'mono', sizePt: number): number => {
    const px = sizePt * DOTS_PER_PT;
    const familyName = family === 'cjk' ? LABEL_FONT_FAMILY_CJK : LABEL_FONT_FAMILY_MONO;
    context.font = `${px}px "${familyName}"`;
    return px;
  };

  const context: LabelFontContext = {
    assets: verified,
    fontSha256: verified.fontSha256,
    cjkFont,
    monoFont,
    cjkBytes,
    monoBytes,
    canvasFamilies,
    measureText(text: string, sizePt: number, family: 'cjk' | 'mono'): number {
      const key = `${family}|${sizePt}|${text}`;
      const cachedWidth = measurementCache.get(key);
      if (cachedWidth !== undefined) return cachedWidth;
      applyFont(measureContext, family, sizePt);
      const width = measureContext.measureText(text).width;
      if (measurementCache.size > 16_384) measurementCache.clear();
      measurementCache.set(key, width);
      return width;
    },
    baselineOffsetDots(family: 'cjk' | 'mono', sizePt: number): number {
      const emBox = family === 'cjk' ? cjkEmBox : monoEmBox;
      return emBox.centerEm * sizePt * DOTS_PER_PT;
    },
    hasGlyph(character: string): boolean {
      const codePoint = character.codePointAt(0) ?? 0;
      const cachedGlyph = glyphCache.get(codePoint);
      if (cachedGlyph !== undefined) return cachedGlyph;
      let exists = false;
      try {
        exists = cjkFont.glyphForCodePoint(codePoint).id !== 0;
      } catch {
        exists = false;
      }
      glyphCache.set(codePoint, exists);
      return exists;
    },
    missingGlyphs(text: string): readonly string[] {
      const missing: string[] = [];
      const seen = new Set<number>();
      for (const character of text) {
        const codePoint = character.codePointAt(0) ?? 0;
        if (codePoint === 0x0a || codePoint === 0x0d) continue;
        if (seen.has(codePoint)) continue;
        seen.add(codePoint);
        if (!context.hasGlyph(character)) missing.push(character);
      }
      return missing;
    },
  };
  contextCache.set(cacheKey, context);
  return context;
}

/** 注册单个字体族（进程内一次；显式 weight:400）。 */
function registerFamily(alias: string, filePath: string): void {
  if (registeredFamilies.has(alias) || GlobalFonts.has(alias)) {
    registeredFamilies.add(alias);
    return;
  }
  const key = GlobalFonts.registerFromPath(filePath, alias, { weight: 400 });
  if (key === null) {
    throw new Error(`canvas 字体注册失败：${alias} (${filePath})`);
  }
  registeredFamilies.add(alias);
}

/**
 * 创建字体覆盖检查端口（`LabelGlyphCheckerPort`）。
 *
 * @param options 字体目录/显式路径；缺省使用环境变量与模块资产目录。
 * @returns 端口实现：`missingGlyphs(text)` 按 CJK 子集返回缺失字符（空数组=全覆盖，不回退 mono/系统字体）。
 * @throws Error 字体资产校验失败（启动期失败，不渲染缺字标签）。
 */
export function createLabelGlyphChecker(options: LabelFontContextOptions = {}): LabelGlyphCheckerPort {
  const context = createLabelFontContext(options);
  return {
    missingGlyphs: (text: string): readonly string[] => context.missingGlyphs(text),
  };
}

/** 清理进程级字体上下文缓存（仅测试用；生产进程不调用，避免 canvas 字体注册表漂移）。 */
export function resetLabelFontContextCacheForTests(): void {
  contextCache.clear();
}

/**
 * 诊断信息：字体资产与 canvas 注册状态（不打印字体字节/路径以外敏感内容）。
 *
 * @returns 版本/SHA/覆盖/注册状态。
 */
export function getLabelFontDiagnostics(options: LabelFontContextOptions = {}): {
  readonly fontSha256: string;
  readonly cjkBytes: number;
  readonly monoBytes: number;
  readonly families: readonly string[];
} {
  const context = createLabelFontContext({ ...options, skipCanvasRegistration: true });
  return {
    fontSha256: context.fontSha256,
    cjkBytes: context.cjkBytes.length,
    monoBytes: context.monoBytes.length,
    families: GlobalFonts.families.map((entry) => entry.family),
  };
}
