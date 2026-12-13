/**
 * 标签渲染模块公开出口（S2 labels 服务与自测脚本唯一消费入口）。
 *
 * 职责：稳定导出渲染端口实现、字形预检、布局/校验纯函数、键派生辅助与验收断言所需常量；
 * `@guiwei/backend` 的 labels/index.ts 只做 `export *` 转发，禁止在别处重复定义渲染入口。
 *
 * 边界：本文件不写实现、不读数据库/环境（除字体目录环境变量由 fonts.ts 读取）、不拼 HTTP 头。
 * 依赖方向：render/ 内部模块；外部（labels 服务/API/工具脚本）只依赖本文件导出的稳定符号。
 *
 * 关键不变量：
 * - 渲染端口 `LabelRendererPort` 的实现由 `createLabelRenderer` 提供（字体/缓存/并发可注入）；
 * - 预览与正式输出共用同一 `render` 实现（预览固定 png_1x）；
 * - 模块函数 `renderLabel`/`renderBatch`/`renderPreview` 使用进程级默认渲染器（懒创建）。
 */
export { LabelRenderError } from '../render-port.js';
export type {
  LabelGlyphCheckerPort,
  LabelRenderInput,
  LabelRenderResult,
  LabelRendererPort,
  LabelRenderWarning,
} from '../render-port.js';

export {
  createLabelRenderer,
  getDefaultLabelRenderer,
  renderBatch,
  renderBatchPdf,
  renderLabel,
  renderPreview,
  resetDefaultLabelRendererForTests,
  DEFAULT_BATCH_RENDER_TIMEOUT_MS,
  DEFAULT_SINGLE_RENDER_TIMEOUT_MS,
} from './renderer.js';
export type {
  LabelPreviewRenderResult,
  LabelRenderer,
  LabelRendererOptions,
  LabelRendererStats,
} from './renderer.js';

export {
  createLabelFontContext,
  createLabelGlyphChecker,
  getLabelFontDiagnostics,
  loadVerifiedLabelFontAssets,
  resolveLabelFontDir,
  resetLabelFontContextCacheForTests,
  LABEL_FONT_FAMILY_CJK,
  LABEL_FONT_FAMILY_MONO,
} from './fonts.js';
export type {
  LabelFontAssetEntry,
  LabelFontContext,
  LabelFontContextOptions,
  LabelFontManifest,
  VerifiedLabelFontAssets,
} from './fonts.js';

export { buildLabelLayout, columnModelMeasure, wrapTextToLines } from './layout.js';
export type {
  LabelLayoutOptions,
  LabelLayoutPlan,
  LabelLayoutSlot,
  LabelQrGeometry,
  LabelSeparatorSlot,
  LabelShortCodeGeometry,
  LabelTextMeasure,
  LabelTextSlot,
  LabelTextSlotId,
} from './layout.js';

export { isPresetSize, validateLabelRenderInput } from './validate.js';
export type { LabelRenderPrecheckInput, LabelRenderPrecheckOptions } from './validate.js';

export {
  DOTS_PER_MM,
  DOTS_PER_PT,
  FONT_SIZE_TIERS,
  LABEL_DPI,
  LABEL_RENDERER_VERSION,
  LABEL_SIZE_LIMITS,
  LINE_HEIGHT_DOTS,
  MEDIA_PRESET_BY_SIZE,
  MINIMAL_MIN_WIDTH_DOTS,
  PNG_PIXELS_PER_METER_1X,
  PNG_PIXELS_PER_METER_2X,
  PNG_PIXELS_PER_METER_3X,
  PT_PER_DOT,
  QR_BOX_DOTS,
  QR_MODULE_DOTS,
  QR_QUIET_ZONE_DOTS,
  RENDER_SIZE_PRESETS,
  SAFE_MARGIN_DOTS,
  SHORT_CODE_SIZE_PT,
  STANDARD_RIGHT_COLUMN_X,
  STANDARD_MIN_WIDTH_DOTS,
  dotsToNominalMillimeters,
  dotsToPagePoints,
  lineHeightDotsFor,
} from './constants.js';
export type { LabelLayoutKind, LabelVariantKind } from './constants.js';

export { QR_PROFILE, createLabelQrMatrix, isDarkModule, resetQrMatrixCacheForTests } from './qr.js';
export type { LabelQrMatrix } from './qr.js';

export { readPngInfo } from './png.js';
export type { PngInfo } from './png.js';
export type { LabelCanvasResult, LabelScale } from './canvas-render.js';
export { renderLabelCanvas } from './canvas-render.js';
export { createLabelPdf, resetPdfCachesForTests } from './pdf.js';
export type { LabelPdfPage } from './pdf.js';
export { LabelRenderCache } from './cache.js';
export type { LabelCacheEntry, LabelCacheOptions, LabelCacheStats } from './cache.js';
export { LabelRenderCanceledError, LabelRenderScheduler, yieldEventLoop } from './executor.js';
export type {
  LabelRenderSchedulerOptions,
  LabelRenderSchedulerStats,
  LabelRenderTaskOptions,
} from './executor.js';
