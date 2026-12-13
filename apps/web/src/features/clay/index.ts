/**
 * `features/clay` 公共入口：Clay IR 客户端运行时。
 *
 * 使用方（客户端 ItemPreview、物品详情模型展示、共享 3D 场景）从这里导入：
 * - `<ClayScene>`：R3F 渲染组件（hero/admin-card/technical 预设）；
 * - `useClayIr`：精确 revision manifest 的 IR 数据 hook（TanStack Query）；
 * - `captureClayPng` 等 PNG 导出；
 * - `createIrCache` / `applyPaletteRemap` 纯逻辑（测试与高级用法）。
 */

export {
  CLAY_PRESETS,
  CLAY_NORMALIZED_MAX_EDGE,
  CLAY_PREVIEW_SIZE,
  applyClayRendererConfig,
  buildClayObject,
  clayHeroBackgroundCss,
  clearClayGeometryCache,
  createRoundedBoxGeometry,
  estimateClayStats,
  mountClayPreview,
} from "./clay-scene-mount";
export type { BuiltClayObject, ClayCameraSpec, ClayPresetSpec, MountedClayPreview } from "./clay-scene-mount";
export { ClayScene } from "./ClayScene";
export type { ClaySceneCaptureHandle, ClaySceneProps } from "./ClayScene";

export { ClayObject } from "./ClayObject";
export type { ClayObjectProps } from "./ClayObject";
export {
  LIBRARY_FALLBACK_IR,
  builtinIrForShape,
  useClayModelSource,
} from "./clay-model-source";
export type { BuiltinShapeId, ClayIrSourceKind, ClayModelBinding, ClayModelSource } from "./clay-model-source";

export {
  CLAY_PNG_MAX_DPR,
  CLAY_PNG_MIN_HEIGHT,
  CLAY_PNG_MIN_WIDTH,
  captureClayPng,
  captureClayPngDataUrl,
  clayPngFileName,
  downloadClayPng,
  resolveCaptureTarget,
} from "./export-png";

export {
  CLAY_SHADE_DEEP,
  CLAY_SHADE_WHITE,
  SHADE_AMOUNT_STEP,
  applyPaletteRemap,
  buildColorRemapIndex,
  cloneClayIr,
  inferShadeAmount,
  mapColor,
  shade,
} from "./color-remap";
export type { ColorRemapIndex, RemappedIr } from "./color-remap";

export {
  IR_CACHE_MAX_ENTRIES,
  IR_CACHE_PERSIST_VERSION,
  IR_CACHE_STORAGE_KEY,
  clearSharedIrCache,
  createIrCache,
  createLocalStorageIrPersistence,
  getSharedIrCache,
  irCacheKey,
  irRevisionKey,
} from "./ir-cache";
export type { IrCache, IrCacheEntry, IrCachePersistence, IrCacheStats } from "./ir-cache";

export {
  CLAY_QUERY_ROOT,
  ClayIrFetchError,
  fetchClayIr,
  useClayIr,
} from "./use-clay-ir";

export type {
  CaptureClayPngOptions,
  ClayColorRemapEntry,
  ClayIrData,
  ClayIrError,
  ClayIrQueryResult,
  ClayIrStatus,
  ClayIR,
  ClayIRStats,
  ClayMoodId,
  ClayOverrides,
  ClayPresetId,
  ClayRenderStats,
  ClayRevisionDocument,
  ClayVersionVector,
  ResolvedCaptureTarget,
} from "./types";
