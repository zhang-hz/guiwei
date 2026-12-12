/**
 * `@guiwei/clay-render` 呈现预设（客户端与渲染服务共享的唯一权威常量）。
 *
 * 数值全部从现有产品呈现推导，来源：`apps/web/src/components/ItemPreview.tsx`（hero）、
 * `apps/web/src/three/Scene.tsx` + `scene/SceneContent.tsx`（scene）、
 * `packages/backend/src/modules/models/render/render-preset.ts`（technical 历史契约）。
 * 版本语义：任何数值变更提升 `CLAY_PRESET_VERSION`；three/浏览器/平台/编码器变更进
 * `rendererVersion`（见 `clayRendererVersion()`）。
 *
 * 本文件不 import three：可被 Node、客户端与页面运行时共同引用。
 */

import type { ClayIR, ClayPresetId, ClayTechnicalViewId, ClayViewId, Vec3 } from "./ir.js";

/** 预设语义版本。 */
export const CLAY_PRESET_VERSION = "clay-preset/1";
/** three 版本（与仓库 web 依赖一致）。 */
export const CLAY_THREE_VERSION = "0.187.0";
/** `THREE.REVISION` 字符串（0.187.0 → 187）。 */
export const CLAY_THREE_REVISION = "187";
/** 渲染实现语义版本。 */
export const CLAY_RENDERER_IMPL_VERSION = "clay-three/2";
/** 视图集版本（hero + 4 technical）。 */
export const CLAY_VIEW_SET_VERSION = "viewset/3";

/** 渲染页基准边长（CSS px）。 */
export const CLAY_PAGE_SIZE = 1024;
/** hero 画布兜底色（页面截图由 CSS 暖底覆盖；客户端 canvas 截帧使用同色）。 */
export const CLAY_HERO_CANVAS_BACKGROUND = "#f3ead9";
/** SSAA 倍数（绘制缓冲 = 1024×2 = 2048）。 */
export const CLAY_SUPERSAMPLE = 2;

/** 灯光规格（颜色 token 由 mood 调色板解析）。 */
export interface ClayLightSpec {
  readonly kind: "ambient" | "hemisphere" | "directional";
  readonly color: string;
  readonly groundColor?: string;
  readonly intensity: number;
  readonly position?: Vec3;
}

/** 渲染器配置（字符串枚举，three 常量映射在 buildScene）。 */
export interface ClayRendererConfig {
  readonly toneMapping: "ACESFilmic" | "none";
  readonly toneMappingExposure: number;
  readonly outputColorSpace: "srgb" | "linear";
  readonly antialias: boolean;
  readonly dpr: readonly [number, number];
  readonly alpha: boolean;
  readonly powerPreference: "default" | "high-performance";
  readonly shadows: boolean;
  readonly shadowMap?: {
    readonly autoUpdate: boolean;
    readonly needsUpdateOnMount: boolean;
    readonly size: number;
    readonly lightPosition: Vec3;
    readonly shadowCamera: { readonly left: number; readonly right: number; readonly top: number; readonly bottom: number };
    readonly bias: number;
  };
}

/** hero 输出规格。 */
export const CLAY_HERO_OUTPUT = Object.freeze({
  heroSize: 1024,
  thumbSize: 512,
  supersample: 2,
  mime: "image/webp" as const,
  quality: 90,
  alphaQuality: 100,
  effort: 6,
  thumbKernel: "lanczos3" as const,
  thumbMaxBytes: 200 * 1024,
});

/**
 * hero：物品预览 = 用户所见。
 *
 * 推导：
 * - ItemPreview `zoom=(sizePx*0.68)/2`，R3F 正交可见高度 = sizePx/zoom ⇒ `2/0.68=2.9411765`；
 * - 归一化最大边 1.9 ⇒ 占画幅 64.6%（`fitRatio=1.9*0.68/2`）；
 * - 相机眼位相对 target `(3.6,2.4,6)`，目标为归一化包围盒高度中心；
 * - 圆盘影半径 `maxDim*0.36*fitScale` ⇒ 归一化世界 `0.36*1.9=0.684`。
 */
export const CLAY_HERO_PRESET = Object.freeze({
  id: "hero" as const,
  normalizedMaxEdge: 1.9,
  fitRatio: (1.9 * 0.68) / 2,
  frustumHeight: 2 / 0.68,
  camera: Object.freeze({
    eyeOffset: [3.6, 2.4, 6] as Vec3,
    near: 0.1,
    far: 100,
    yawDeg: (Math.atan2(3.6, 6) * 180) / Math.PI,
    elevationDeg: (Math.asin(2.4 / Math.hypot(3.6, 2.4, 6)) * 180) / Math.PI,
  }),
  lights: Object.freeze([
    { kind: "ambient" as const, color: "palette.ambient", intensity: 0.85 },
    { kind: "hemisphere" as const, color: "palette.sky", groundColor: "palette.ground", intensity: 0.95 },
    { kind: "directional" as const, color: "palette.key", intensity: 2.3, position: [4, 6, 5] as Vec3 },
    { kind: "directional" as const, color: "palette.fill", intensity: 0.5, position: [-4, 3, -3] as Vec3 },
  ]),
  material: Object.freeze({ roughness: 0.86, metalness: 0 }),
  contactShadow: Object.freeze({
    radiusNormalized: 0.36 * 1.9,
    segments: 36,
    yOffset: 0.002,
    opacity: 0.16,
    depthWrite: false,
  }),
  renderer: Object.freeze({
    toneMapping: "ACESFilmic" as const,
    toneMappingExposure: 1,
    outputColorSpace: "srgb" as const,
    antialias: true,
    dpr: [1, 2] as const,
    alpha: true,
    powerPreference: "default" as const,
    shadows: false,
  } satisfies ClayRendererConfig),
});

/**
 * 管理台卡片：与 hero 共享几何/材质/灯光，只收紧取景并改用暖色纯底。
 *
 * 用途：管理台模型卡片/详情缩略图；不是第五视图，也不进入渲染服务的五视图集合。
 */
export const CLAY_ADMIN_CARD_PRESET = Object.freeze({
  id: "admin-card" as const,
  fitRatio: 0.82,
  background: Object.freeze({ kind: "color" as const, color: "#f4efe6" }),
  interactive: Object.freeze({ minDistance: 1.6, maxDistance: 8 }),
});

/** 场景 mood 调色板（与 `apps/web/src/three/palettes.ts` 同值）。 */
export const CLAY_MOOD_PALETTES = Object.freeze({
  porcelain: Object.freeze({ ambient: "#fff3e0", sky: "#fff8ec", ground: "#8a7b64", key: "#fff1dc", fill: "#dbe6ff", glow: "#ffcf8f", shadow: "#6b5233" }),
  studio: Object.freeze({ ambient: "#eef4ff", sky: "#f4f8ff", ground: "#6a7b90", key: "#ffffff", fill: "#cfe2ff", glow: "#bfe0ff", shadow: "#38506e" }),
  dusk: Object.freeze({ ambient: "#8a6640", sky: "#4a3826", ground: "#1c150d", key: "#ffe0b0", fill: "#8fa9d8", glow: "#ffb060", shadow: "#000000" }),
});

/** 主题 id。 */
export type ClayMoodId = keyof typeof CLAY_MOOD_PALETTES;

/** 外观 surface token（`apps/web/src/styles/tokens.css:352-353,448-449,496-497`）。 */
export const CLAY_SURFACE_TOKENS = Object.freeze({
  porcelain: Object.freeze({ surface: "#fffdf8", surface2: "#f5efe4" }),
  studio: Object.freeze({ surface: "#ffffff", surface2: "#f0f3f8" }),
  dusk: Object.freeze({ surface: "#221d17", surface2: "#2b251d" }),
});
export type ClayThemeId = keyof typeof CLAY_SURFACE_TOKENS;

/**
 * hero 暖底 CSS（与 `ItemPreview.tsx:52` 完全同式；客户端与渲染页共用）。
 *
 * @param itemColor 模型主色。
 * @param theme 外观主题。
 * @returns CSS background 字符串。
 */
export function clayHeroBackgroundCss(itemColor: string, theme: ClayThemeId = "porcelain"): string {
  const tokens = CLAY_SURFACE_TOKENS[theme];
  return (
    `radial-gradient(72% 62% at 50% 24%, ` +
    `color-mix(in oklab, ${itemColor} 17%, ${tokens.surface}), ` +
    `color-mix(in oklab, ${itemColor} 4%, ${tokens.surface2}) 74%)`
  );
}

/**
 * scene：柜体场景内物品（相机/背景/接触阴影由 CabinetScene 提供，本预设只定义 rig 常量）。
 */
export const CLAY_SCENE_PRESET = Object.freeze({
  id: "scene" as const,
  renderer: Object.freeze({
    toneMapping: "ACESFilmic" as const,
    toneMappingExposure: 1.02,
    outputColorSpace: "srgb" as const,
    antialias: true,
    dpr: [1, 2] as const,
    alpha: true,
    powerPreference: "default" as const,
    shadows: true,
    shadowMap: Object.freeze({
      autoUpdate: false,
      needsUpdateOnMount: true,
      size: 512,
      lightPosition: [14, 26, 18] as Vec3,
      shadowCamera: Object.freeze({ left: -26, right: 26, top: 30, bottom: -12 }),
      bias: -0.0006,
    }),
  } satisfies ClayRendererConfig),
  lights: Object.freeze({
    moodBoost: (shadowColor: string): number => (shadowColor === "#000000" ? 1.4 : 1),
    ambient: 0.72,
    hemisphere: 0.82,
    key: Object.freeze({ intensity: 2.05, position: [14, 26, 18] as Vec3 }),
    fill: Object.freeze({ intensity: 0.62, position: [-18, 10, -8] as Vec3 }),
  }),
  environment: Object.freeze({ resolution: 64, frames: 1 }),
  contactShadows: Object.freeze({
    position: [0, 0.015, 0] as Vec3,
    opacity: 0.34,
    blur: 2.2,
    far: 12,
    resolution: 256,
    frames: 1,
  }),
  camera: Object.freeze({
    position: [26, 22, 60] as Vec3,
    zoom: 17,
    near: 0.1,
    far: 400,
  }),
  units: Object.freeze({ sceneUnitsPerCm: 0.1 }),
  material: Object.freeze({ roughness: 0.86, metalness: 0 }),
});

/** technical 相机/输出规格。 */
export const CLAY_TECHNICAL_PRESET = Object.freeze({
  id: "technical" as const,
  camera: Object.freeze({
    fovDeg: 32,
    elevationDeg: 38,
    fitRatio: 0.9,
  }),
  views: Object.freeze([
    Object.freeze({ id: "front" as ClayTechnicalViewId, yawDeg: 45 }),
    Object.freeze({ id: "right" as ClayTechnicalViewId, yawDeg: 135 }),
    Object.freeze({ id: "back" as ClayTechnicalViewId, yawDeg: 225 }),
    Object.freeze({ id: "left" as ClayTechnicalViewId, yawDeg: 315 }),
  ]),
  renderer: Object.freeze({
    toneMapping: "ACESFilmic" as const,
    toneMappingExposure: 1,
    outputColorSpace: "srgb" as const,
    antialias: true,
    dpr: [1, 2] as const,
    alpha: true,
    powerPreference: "default" as const,
    shadows: false,
  } satisfies ClayRendererConfig),
  output: Object.freeze({
    size: 1024,
    supersample: 2,
    mime: "image/webp" as const,
    quality: 90,
    alphaQuality: 100,
    effort: 6,
    background: "transparent" as const,
  }),
});

/** 全部预设。 */
export const CLAY_PRESETS = Object.freeze({
  hero: CLAY_HERO_PRESET,
  "admin-card": CLAY_ADMIN_CARD_PRESET,
  scene: CLAY_SCENE_PRESET,
  technical: CLAY_TECHNICAL_PRESET,
});

/** 取预设的 renderer 配置。 */
export function clayRendererConfigFor(preset: ClayPresetId): ClayRendererConfig {
  if (preset === "scene") return CLAY_SCENE_PRESET.renderer;
  if (preset === "technical") return CLAY_TECHNICAL_PRESET.renderer;
  // hero 与 admin-card 共享渲染配置（取景差异只在相机，不在画质）。
  return CLAY_HERO_PRESET.renderer;
}

/** technical 相机距离（cm）。 */
export function technicalCameraDistance(radius: number): number {
  const fovRad = (CLAY_TECHNICAL_PRESET.camera.fovDeg * Math.PI) / 180;
  return radius / (Math.tan(fovRad / 2) * CLAY_TECHNICAL_PRESET.camera.fitRatio);
}

/** technical 相机 near/far（cm）。 */
export function technicalCameraClip(radius: number, distance: number): { near: number; far: number } {
  return {
    near: Math.max(0.1, distance - radius * 1.25),
    far: distance + radius * 2.5,
  };
}

/** 解析灯光颜色 token。 */
export function resolveLightColor(mood: ClayMoodId, token: string, fallback?: string): string {
  const palette = CLAY_MOOD_PALETTES[mood] as Record<string, string>;
  const key = token.replace(/^palette\./u, "");
  return palette[key] ?? fallback ?? "#ffffff";
}

/** 解析物品主色（覆盖优先）。 */
export function resolvePrimaryColor(ir: ClayIR, overridesPrimary?: string): string {
  if (overridesPrimary !== undefined) return overridesPrimary;
  return ir.palette.primary;
}

/** 兼容 `ClayPalette` 参数（未来可扩展为其它色槽）。 */
export function resolvePaletteShadow(ir: ClayIR): string {
  return ir.palette.shadow ?? "#6b5233";
}

/**
 * 渲染器完整版本字符串（模板统一格式；webKit/sharp 由调用方注入）。
 *
 * @param params webkit/sharp/platform 版本。
 */
export function clayRendererVersion(params: {
  readonly playwrightVersion: string;
  readonly webkitRevision: string;
  readonly sharpVersion: string;
  readonly platform: string;
}): string {
  return (
    `${CLAY_RENDERER_IMPL_VERSION}+three/${CLAY_THREE_VERSION}` +
    `+webkit/${params.playwrightVersion}-${params.webkitRevision}` +
    `+plat/${params.platform}+sharp/${params.sharpVersion}`
  );
}

/** 所有视角（不重复导出类型，供页面/服务共享）。 */
export const CLAY_ALL_VIEWS: readonly ClayViewId[] = Object.freeze([
  "hero",
  "front",
  "right",
  "back",
  "left",
]);
