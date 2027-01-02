/**
 * 标签渲染器实现（`LabelRendererPort`）：校验 → 布局 → QR → canvas/PDF → 缓存/限流。
 *
 * 职责：把 labels 模块解析出的「模板 spec + 字段快照 + 二维码载荷 + 变体」渲染为 PNG/PDF 字节，
 * 返回响应头需要的尺寸/警告；提供渲染键、预览 data URL、字形预检与容量受限缓存；对单件/批量
 * 渲染统一做并发上限、排队上限、超时与取消。
 *
 * 边界：不读数据库、不写 `label_prints`、不拼 HTTP 响应头、不解析模板/实体（由 labels 服务层
 * 完成）；不自行改写字段快照；失败只抛 `LabelRenderError`（缺字 kind='glyph'、其余 kind='render'），
 * 绝不返回占位图。预览与正式输出共用同一布局/渲染实现。
 *
 * 依赖方向：`@guiwei/shared`（类型）、`../render-port.js`（端口/错误）、`../render-key.js`
 * （renderKey/previewKey 唯一算法）、`layout.ts`、`validate.ts`、`qr.ts`、`canvas-render.ts`、
 * `png.ts`、`pdf.ts`、`fonts.ts`、`cache.ts`、`executor.ts`。不反向依赖 labels 服务/路由。
 *
 * 关键不变量：
 * - 缓存键 = `computeRenderKey`（与 X-Label-Render-Key 同键），同键同字节；缓存对命中返回副本；
 * - 同键并发单飞（inflight 去重）：同一 renderKey 的并发渲染只执行一次；
 * - 批量先全量校验/排版再产出一份多页 PDF：任一页阻断则整批失败、不产出半成品；
 * - 批量每 10 页让出事件循环（`/readyz` 不被长批次饿死）；批量 1..100 页；
 * - 缺字在渲染前由 fontkit cmap 预检并报错（detail 字符 ≤3），不渲染 tofu/系统回退。
 */
import { createHash } from 'node:crypto';

import { labelQrGeometryForSize, type LabelPreviewResponse, type LabelVariant } from '@guiwei/shared';

import { computePreviewKey, computeRenderKey } from '../render-key.js';
import { LabelRenderError, type LabelGlyphCheckerPort, type LabelRenderInput, type LabelRenderResult, type LabelRendererPort, type LabelRenderWarning } from '../render-port.js';
import { LabelRenderCache, DEFAULT_CACHE_MAX_BYTES, DEFAULT_CACHE_MAX_ENTRIES, type LabelCacheStats } from './cache.js';
import { renderLabelCanvas } from './canvas-render.js';
import { LABEL_RENDERER_VERSION, SHORT_CODE_SIZE_PT } from './constants.js';
import {
  LabelRenderCanceledError,
  LabelRenderScheduler,
  DEFAULT_MAX_CONCURRENCY,
  DEFAULT_QUEUE_LIMIT,
  DEFAULT_TASK_TIMEOUT_MS,
  yieldEventLoop,
  type LabelRenderSchedulerStats,
  type LabelRenderTaskOptions,
} from './executor.js';
import { createLabelFontContext, type LabelFontContext, type LabelFontContextOptions } from './fonts.js';
import { buildLabelLayout, type LabelLayoutPlan } from './layout.js';
import { createLabelPdf, resetPdfCachesForTests, type LabelPdfPage } from './pdf.js';
import { encodeMono1BitPng, encodeRgbPng } from './png.js';
import { createLabelQrMatrix } from './qr.js';
import { validateLabelRenderInput, type LabelRenderPrecheckInput } from './validate.js';

/** 单件渲染默认超时（ms，从入队开始；设计单张 p95 ≤1s，超时取 5s 容忍负载）。 */
export const DEFAULT_SINGLE_RENDER_TIMEOUT_MS = DEFAULT_TASK_TIMEOUT_MS;

/** 批量渲染默认超时（ms；设计 100 页 p95 ≤8s，超时取 15s）。 */
export const DEFAULT_BATCH_RENDER_TIMEOUT_MS = 15_000;

/** 批量单页排版让出事件循环的间隔。 */
const BATCH_YIELD_INTERVAL = 10;

/** 渲染器配置。 */
export interface LabelRendererOptions extends LabelFontContextOptions {
  /** 缓存配置；`false` 关闭缓存（自测对照用）。 */
  readonly cache?: { readonly maxEntries?: number; readonly maxBytes?: number } | false;
  /** 并发上限（默认 2）。 */
  readonly maxConcurrency?: number;
  /** 排队上限（默认 64）。 */
  readonly queueLimit?: number;
  /** 单件默认超时（ms）。 */
  readonly timeoutMs?: number;
  /** 批量默认超时（ms）。 */
  readonly batchTimeoutMs?: number;
}

/** 预览渲染结果（与共享 `LabelPreviewResponse` 同形）。 */
export type LabelPreviewRenderResult = LabelPreviewResponse;

/** 渲染器诊断统计。 */
export interface LabelRendererStats {
  /** 渲染器版本。 */
  readonly version: string;
  /** 字体组合 SHA-256。 */
  readonly fontSha256: string;
  /** 字体资产字节数。 */
  readonly cjkFontBytes: number;
  /** mono 字体字节数。 */
  readonly monoFontBytes: number;
  /** 缓存统计。 */
  readonly cache: LabelCacheStats;
  /** 执行器统计。 */
  readonly scheduler: LabelRenderSchedulerStats;
}

/** 标签渲染器（实现端口 + 预览/键派生/诊断扩展）。 */
export interface LabelRenderer extends LabelRendererPort {
  /** 字形覆盖检查端口（与渲染器同一字体资产）。 */
  readonly glyphChecker: LabelGlyphCheckerPort;
  /**
   * 预热（字体上下文已在构造期校验/注册；本方法保留给组合根显式初始化）。
   *
   * @returns 完成信号（当前实现同步完成）。
   */
  initialize(): Promise<void>;
  /**
   * 渲染单件标签。
   *
   * @param input spec/fields/payload/variant。
   * @param options 取消信号与超时覆盖（端口只要求 1 个参数，扩展参数可选）。
   * @returns 字节与元数据。
   * @throws LabelRenderError 缺字（kind='glyph'）/其余渲染失败（kind='render'）；取消抛 AbortError。
   */
  render(input: LabelRenderInput, options?: LabelRenderTaskOptions): Promise<LabelRenderResult>;
  /**
   * 逐页排版并封装为多页 PDF。
   *
   * @param inputs 按请求顺序的渲染输入（1..100）。
   * @param options 取消信号与超时覆盖。
   * @returns 多页 PDF 结果（每页尺寸取自各自 spec）。
   */
  renderBatchPdf(inputs: readonly LabelRenderInput[], options?: LabelRenderTaskOptions): Promise<LabelRenderResult>;
  /**
   * 渲染预览（`png_2x` + data URL；与正式输出同一渲染器/布局）。
   *
   * @param input spec/fields/payload（variant 由实现固定为 png_2x，供浏览器平滑缩放）。
   * @param options 取消信号与超时覆盖。
   * @returns 预览响应（data URL/warnings/尺寸/qrBoxDots/previewKey）。
   */
  renderPreview(
    input: Omit<LabelRenderInput, 'variant'>,
    options?: LabelRenderTaskOptions,
  ): Promise<LabelPreviewRenderResult>;
  /**
   * 计算单件 renderKey（与响应头/记录校验共用同一算法）。
   *
   * @param input spec/fields/payload/variant。
   * @returns 64 位小写十六进制 renderKey。
   */
  computeRenderKey(input: LabelRenderInput): string;
  /**
   * 计算预览缓存键（不含 media）。
   *
   * @param input spec/fields（variant 不参与）。
   * @returns 64 位小写十六进制 previewKey。
   */
  computePreviewKey(input: Omit<LabelRenderInput, 'variant'>): string;
  /** 读取诊断统计。 */
  stats(): LabelRendererStats;
  /** 清空结果缓存与 PDF 子集缓存（测试/内存回收用；不影响字体注册）。 */
  clearCaches(): void;
}

/** 合并警告并去重（code+field；保留首次出现顺序）。 */
function mergeWarnings(warningsList: readonly (readonly LabelRenderWarning[])[]): LabelRenderWarning[] {
  const seen = new Set<string>();
  const merged: LabelRenderWarning[] = [];
  for (const warnings of warningsList) {
    for (const warning of warnings) {
      const key = `${warning.code}|${warning.field ?? ''}`;
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(warning);
    }
  }
  return merged;
}

/** 计算内部批量缓存键（按有序逐码 renderKey + 字体/版本，不暴露给 API 契约）。 */
function internalBatchCacheKey(perCodeKeys: readonly string[], fontSha256: string, version: string): string {
  return createHash('sha256')
    .update(['label-batch-cache/1', version, fontSha256, ...perCodeKeys].join('|'))
    .digest('hex');
}

/** 从渲染输入中提取全部需渲染文本（字形预检/字体子集共用）。 */
function collectRenderTexts(input: LabelRenderPrecheckInput): string[] {
  return [input.fields.name, input.fields.location, input.fields.meta, input.fields.footer, input.fields.shortCode].filter(
    (text): text is string => typeof text === 'string' && text.length > 0,
  );
}

/** 抛出取消错误（阶段间检查）。 */
function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted === true) throw new LabelRenderCanceledError();
}

/** 标签渲染器实现。 */
class LabelRendererImpl implements LabelRenderer {
  /** 渲染器版本（参与 renderKey）。 */
  readonly version: string;
  /** 字体组合 SHA-256（参与 renderKey）。 */
  readonly fontSha256: string;
  /** 字形检查端口。 */
  readonly glyphChecker: LabelGlyphCheckerPort;
  /** 字体上下文。 */
  private readonly fonts: LabelFontContext;
  /** 结果缓存（null=关闭）。 */
  private readonly cache: LabelRenderCache | null;
  /** 调度器。 */
  private readonly scheduler: LabelRenderScheduler;
  /** 单件超时。 */
  private readonly singleTimeoutMs: number;
  /** 批量超时。 */
  private readonly batchTimeoutMs: number;
  /** 单飞映射：renderKey → 进行中的渲染。 */
  private readonly inflight = new Map<string, Promise<LabelRenderResult>>();

  /**
   * @param options 字体/缓存/并发配置；构造期校验字体资产（失败即启动失败）。
   * @param version 渲染器版本（默认取 {@link LABEL_RENDERER_VERSION}）。
   */
  constructor(options: LabelRendererOptions = {}, version = LABEL_RENDERER_VERSION) {
    this.fonts = createLabelFontContext(options);
    this.version = version;
    this.fontSha256 = this.fonts.fontSha256;
    this.glyphChecker = {
      missingGlyphs: (text: string): readonly string[] => this.fonts.missingGlyphs(text),
    };
    this.cache =
      options.cache === false
        ? null
        : new LabelRenderCache({
            maxEntries: options.cache?.maxEntries ?? DEFAULT_CACHE_MAX_ENTRIES,
            maxBytes: options.cache?.maxBytes ?? DEFAULT_CACHE_MAX_BYTES,
          });
    this.scheduler = new LabelRenderScheduler({
      maxConcurrency: options.maxConcurrency ?? DEFAULT_MAX_CONCURRENCY,
      queueLimit: options.queueLimit ?? DEFAULT_QUEUE_LIMIT,
      timeoutMs: options.timeoutMs ?? DEFAULT_SINGLE_RENDER_TIMEOUT_MS,
    });
    this.singleTimeoutMs = options.timeoutMs ?? DEFAULT_SINGLE_RENDER_TIMEOUT_MS;
    this.batchTimeoutMs = options.batchTimeoutMs ?? DEFAULT_BATCH_RENDER_TIMEOUT_MS;
  }

  /** 预热（字体上下文构造期已加载；返回已完成 Promise 便于组合根 await）。 */
  initialize(): Promise<void> {
    return Promise.resolve();
  }

  /**
   * 计算单件 renderKey。
   *
   * @param input spec/fields/payload/variant。
   * @returns 64 位小写十六进制。
   */
  computeRenderKey(input: LabelRenderInput): string {
    return computeRenderKey({
      spec: input.spec,
      fields: input.fields,
      payload: input.payload,
      variant: input.variant,
      rendererVersion: this.version,
      fontSha256: this.fontSha256,
    });
  }

  /**
   * 计算预览缓存键（不含 media）。
   *
   * @param input spec/fields。
   * @returns 64 位小写十六进制。
   */
  computePreviewKey(input: Omit<LabelRenderInput, 'variant'>): string {
    return computePreviewKey({
      spec: input.spec,
      fields: input.fields,
      rendererVersion: this.version,
      fontSha256: this.fontSha256,
    });
  }

  /** 读取诊断统计。 */
  stats(): LabelRendererStats {
    return {
      version: this.version,
      fontSha256: this.fontSha256,
      cjkFontBytes: this.fonts.cjkBytes.length,
      monoFontBytes: this.fonts.monoBytes.length,
      cache: this.cache?.stats() ?? { entries: 0, bytes: 0, hits: 0, misses: 0, evictions: 0 },
      scheduler: this.scheduler.stats(),
    };
  }

  /** 清空结果缓存与 PDF 字体子集缓存。 */
  clearCaches(): void {
    this.cache?.clear();
    resetPdfCachesForTests();
  }

  /** 单件渲染（带缓存/单飞/调度）。 */
  async render(input: LabelRenderInput, options: LabelRenderTaskOptions = {}): Promise<LabelRenderResult> {
    this.assertVariant(input.variant);
    const renderKey = this.computeRenderKey(input);
    const cached = this.cache?.get(renderKey);
    if (cached !== undefined) return cached;
    const existing = this.inflight.get(renderKey);
    if (existing !== undefined) return existing;
    const promise = this.scheduler
      .run(() => this.renderUncached(input, renderKey, options.signal), {
        signal: options.signal,
        timeoutMs: options.timeoutMs ?? this.singleTimeoutMs,
      })
      .then((result) => {
        this.cache?.set(renderKey, result);
        return result;
      })
      .finally(() => {
        this.inflight.delete(renderKey);
      });
    this.inflight.set(renderKey, promise);
    return promise;
  }

  /** 批量渲染（带缓存/单飞/调度）。 */
  async renderBatchPdf(
    inputs: readonly LabelRenderInput[],
    options: LabelRenderTaskOptions = {},
  ): Promise<LabelRenderResult> {
    if (inputs.length === 0) throw new LabelRenderError('render', '批量渲染至少需要 1 个标签');
    if (inputs.length > 100) throw new LabelRenderError('render', '批量渲染最多 100 个标签');
    const perCodeKeys = inputs.map((input) => this.computeRenderKey({ ...input, variant: 'batch_pdf' }));
    const internalKey = internalBatchCacheKey(perCodeKeys, this.fontSha256, this.version);
    const cached = this.cache?.get(internalKey);
    if (cached !== undefined) return cached;
    const existing = this.inflight.get(internalKey);
    if (existing !== undefined) return existing;
    const promise = this.scheduler
      .run(() => this.renderBatchUncached(inputs, options.signal), {
        signal: options.signal,
        timeoutMs: options.timeoutMs ?? this.batchTimeoutMs,
      })
      .then((result) => {
        this.cache?.set(internalKey, result);
        return result;
      })
      .finally(() => {
        this.inflight.delete(internalKey);
      });
    this.inflight.set(internalKey, promise);
    return promise;
  }

  /** 预览渲染（固定 png_2x + data URL，避免 1× 位图被放大成像素块）。 */
  async renderPreview(
    input: Omit<LabelRenderInput, 'variant'>,
    options: LabelRenderTaskOptions = {},
  ): Promise<LabelPreviewRenderResult> {
    const result = await this.render({ ...input, variant: 'png_2x' }, options);
    const previewKey = this.computePreviewKey(input);
    const qrGeometry = labelQrGeometryForSize(input.spec.size.widthDots, input.spec.size.heightDots);
    if (qrGeometry === null) throw new LabelRenderError('render', '标签尺寸不受支持');
    return {
      previewDataUrl: `data:image/png;base64,${result.bytes.toString('base64')}`,
      warnings: result.warnings.map((warning) => ({ code: warning.code, message: warning.message, field: warning.field })),
      widthDots: result.widthDots,
      heightDots: result.heightDots,
      qrBoxDots: qrGeometry.boxDots,
      previewKey,
    } satisfies LabelPreviewResponse;
  }

  /** 拒绝单件渲染不支持的变体。 */
  private assertVariant(variant: LabelVariant): void {
    if (variant !== 'png_1x' && variant !== 'png_2x' && variant !== 'label_pdf') {
      throw new LabelRenderError('render', `单件渲染不支持变体：${variant}`);
    }
  }

  /**
   * 未缓存单件渲染：字形预检 → 校验 → 布局 → QR → 变体输出。
   *
   * @param input 渲染输入。
   * @param renderKey 已计算的缓存键（诊断用）。
   * @param signal 取消信号（阶段间检查）。
   * @returns 渲染结果（未写缓存）。
   */
  private async renderUncached(
    input: LabelRenderInput,
    renderKey: string,
    signal: AbortSignal | undefined,
  ): Promise<LabelRenderResult> {
    void renderKey;
    throwIfAborted(signal);
    this.assertGlyphs([input]);
    const issues = validateLabelRenderInput(input, { measure: (text, sizePt, family) => this.fonts.measureText(text, sizePt, family) });
    if (issues.length > 0) throw new LabelRenderError('render', issues[0]!.message);
    const plan = buildLabelLayout(input.spec, input.fields, {
      measure: (text, sizePt, family) => this.fonts.measureText(text, sizePt, family),
    });
    if (plan.issues.length > 0) throw new LabelRenderError('render', plan.issues[0]!.message);
    throwIfAborted(signal);
    const matrix = createLabelQrMatrix(input.payload);
    throwIfAborted(signal);
    if (input.variant === 'png_1x') {
      const canvas = renderLabelCanvas(plan, matrix, this.fonts, 1);
      return this.pngResult(encodeMono1BitPng(canvas), plan, input.variant);
    }
    if (input.variant === 'png_2x') {
      const canvas = renderLabelCanvas(plan, matrix, this.fonts, 2);
      const bytes = await encodeRgbPng(canvas);
      return this.pngResult(bytes, plan, input.variant);
    }
    const pdf = await createLabelPdf([{ plan, matrix }], this.fonts);
    return {
      bytes: pdf.bytes,
      contentType: 'application/pdf',
      widthDots: plan.widthDots,
      heightDots: plan.heightDots,
      warnings: plan.warnings,
    };
  }

  /** 组装 PNG 结果。 */
  private pngResult(bytes: Buffer, plan: LabelLayoutPlan, variant: LabelVariant): LabelRenderResult {
    void variant;
    return {
      bytes,
      contentType: 'image/png',
      widthDots: plan.widthDots,
      heightDots: plan.heightDots,
      warnings: plan.warnings,
    };
  }

  /**
   * 未缓存批量渲染：先全量校验/排版/QR，再一次生成多页 PDF（任一页失败整批失败）。
   *
   * @param inputs 按顺序的渲染输入。
   * @param signal 取消信号。
   * @returns 多页 PDF 结果。
   */
  private async renderBatchUncached(
    inputs: readonly LabelRenderInput[],
    signal: AbortSignal | undefined,
  ): Promise<LabelRenderResult> {
    throwIfAborted(signal);
    this.assertGlyphs(inputs);
    const pages: LabelPdfPage[] = [];
    const warningsList: LabelRenderWarning[][] = [];
    for (let index = 0; index < inputs.length; index += 1) {
      throwIfAborted(signal);
      const input = inputs[index]!;
      const issues = validateLabelRenderInput(input, {
        measure: (text, sizePt, family) => this.fonts.measureText(text, sizePt, family),
      });
      if (issues.length > 0) {
        throw new LabelRenderError('render', `第 ${index + 1} 个标签不可打印：${issues[0]!.message}`);
      }
      const plan = buildLabelLayout(input.spec, input.fields, {
        measure: (text, sizePt, family) => this.fonts.measureText(text, sizePt, family),
      });
      if (plan.issues.length > 0) {
        throw new LabelRenderError('render', `第 ${index + 1} 个标签不可打印：${plan.issues[0]!.message}`);
      }
      const matrix = createLabelQrMatrix(input.payload);
      pages.push({ plan, matrix });
      warningsList.push([...plan.warnings]);
      if ((index + 1) % BATCH_YIELD_INTERVAL === 0) await yieldEventLoop();
    }
    throwIfAborted(signal);
    const pdf = await createLabelPdf(pages, this.fonts);
    return {
      bytes: pdf.bytes,
      contentType: 'application/pdf',
      widthDots: pages[0]!.plan.widthDots,
      heightDots: pages[0]!.plan.heightDots,
      warnings: mergeWarnings(warningsList),
    };
  }

  /** 字形预检：任一输入文本缺字 → `LabelRenderError('glyph')`（detail 字符 ≤3）。 */
  private assertGlyphs(inputs: readonly LabelRenderPrecheckInput[]): void {
    const missing: string[] = [];
    const seen = new Set<string>();
    for (const input of inputs) {
      for (const text of collectRenderTexts(input)) {
        for (const character of this.fonts.missingGlyphs(text)) {
          if (seen.has(character)) continue;
          seen.add(character);
          missing.push(character);
        }
      }
    }
    if (missing.length === 0) return;
    const shown = missing.slice(0, 3).join('');
    throw new LabelRenderError(
      'glyph',
      `字体缺少字符：${shown}${missing.length > 3 ? '…' : ''}，请改名或替换字体资产`,
      shown,
    );
  }
}

/**
 * 创建标签渲染器（组合根注入入口）。
 *
 * @param options 字体/缓存/并发/超时配置；字体资产校验失败立即抛错（启动失败）。
 * @returns 渲染器实例（线程内可重入、无请求上下文、不写 DB）。
 */
export function createLabelRenderer(options: LabelRendererOptions = {}): LabelRenderer {
  return new LabelRendererImpl(options);
}

/** 进程级默认渲染器（懒创建；S2 简单注入或脚本使用）。 */
let defaultRenderer: LabelRenderer | undefined;

/**
 * 获取进程级默认渲染器（共享字体注册与缓存）。
 *
 * @param options 仅在首次创建时生效。
 * @returns 默认渲染器。
 * @throws Error 字体资产校验失败。
 */
export function getDefaultLabelRenderer(options: LabelRendererOptions = {}): LabelRenderer {
  defaultRenderer ??= createLabelRenderer(options);
  return defaultRenderer;
}

/**
 * 单件渲染（默认渲染器）。
 *
 * @param input spec/fields/payload/variant。
 * @param options 取消/超时覆盖。
 * @returns 渲染结果。
 */
export function renderLabel(input: LabelRenderInput, options?: LabelRenderTaskOptions): Promise<LabelRenderResult> {
  return getDefaultLabelRenderer().render(input, options);
}

/**
 * 批量渲染为多页 PDF（默认渲染器）。
 *
 * @param inputs 按顺序的输入（1..100）。
 * @param options 取消/超时覆盖。
 * @returns 多页 PDF 结果。
 */
export function renderBatchPdf(
  inputs: readonly LabelRenderInput[],
  options?: LabelRenderTaskOptions,
): Promise<LabelRenderResult> {
  return getDefaultLabelRenderer().renderBatchPdf(inputs, options);
}

/**
 * 批量渲染别名（与 `renderBatchPdf` 等价，供任务卡接口清单使用）。
 *
 * @param inputs 按顺序的输入。
 * @param options 取消/超时覆盖。
 * @returns 多页 PDF 结果。
 */
export function renderBatch(
  inputs: readonly LabelRenderInput[],
  options?: LabelRenderTaskOptions,
): Promise<LabelRenderResult> {
  return renderBatchPdf(inputs, options);
}

/**
 * 预览渲染（默认渲染器；png_2x + data URL）。
 *
 * @param input spec/fields/payload。
 * @param options 取消/超时覆盖。
 * @returns 预览响应。
 */
export function renderPreview(
  input: Omit<LabelRenderInput, 'variant'>,
  options?: LabelRenderTaskOptions,
): Promise<LabelPreviewRenderResult> {
  return getDefaultLabelRenderer().renderPreview(input, options);
}

/** 重置默认渲染器（仅测试用；不清理 canvas 已注册字体，避免字体注册表漂移）。 */
export function resetDefaultLabelRendererForTests(): void {
  defaultRenderer = undefined;
}

/** 常量再导出：短码字号（S2/测试构造 spec 时使用）。 */
export { SHORT_CODE_SIZE_PT };
