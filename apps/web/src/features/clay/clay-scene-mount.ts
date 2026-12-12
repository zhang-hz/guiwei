/**
 * Web 端 Clay 预览适配层（`@guiwei/clay-render` 唯一渲染实现）。
 *
 * 职责：把服务端/内置 Clay IR 校验并转换为渲染层 IR，调用共享 `mountHeroScene` /
 * `mountTechnicalScene` / `applyClayRendererConfig`，返回 R3F 可挂载对象、相机声明与统计。
 *
 * 边界：不实现几何、材质、灯光、相机、预设或着色逻辑——这些只在 `@guiwei/clay-render`；
 * 本文件只做 IR 校验、调色重映射（实例颜色）、UI 预设映射与 R3F 形态适配。
 *
 * 依赖方向：只依赖 `@guiwei/clay-render`、three 与同目录的 `color-remap`；禁止在 Web 内复制
 * 几何构造/预设常量。渲染失败抛错，由组件错误边界显示显式中性态。
 *
 * 关键不变量：五视图（hero/front/right/back/left）与渲染服务使用同一 `buildClayScene`/预设；
 * Web 只消费共享相机，不自行环绕推导视角。
 */
import * as THREE from "three";

import {
  CLAY_ADMIN_CARD_PRESET,
  CLAY_HERO_CANVAS_BACKGROUND,
  CLAY_HERO_PRESET,
  CLAY_PAGE_SIZE,
  CLAY_TECHNICAL_PRESET,
  applyClayRendererConfig as applySharedRendererConfig,
  buildClayScene,
  clayHeroBackgroundCss,
  configureHeroCamera,
  createGeometryCache,
  createRoundedBoxGeometry,
  mountHeroScene,
  mountTechnicalScene,
  parseClayIR,
  type ClayIR as RenderClayIR,
  type ClayMoodId,
  type ClayTechnicalViewId,
} from "@guiwei/clay-render";

import { applyPaletteRemap, cloneClayIr } from "./color-remap";
import type { ClayColorRemapEntry, ClayIR, ClayIRStats, ClayOverrides } from "./types";

/** 归一化最大边（与共享 hero 预设一致）。 */
export const CLAY_NORMALIZED_MAX_EDGE = CLAY_HERO_PRESET.normalizedMaxEdge;
/** 渲染页/预览基准尺寸。 */
export const CLAY_PREVIEW_SIZE = CLAY_PAGE_SIZE;
/** hero 画布兜底色（客户端 canvas 截帧用；页面截图由共享 CSS 暖底覆盖）。 */
export { CLAY_HERO_CANVAS_BACKGROUND, CLAY_TECHNICAL_PRESET, createRoundedBoxGeometry, clayHeroBackgroundCss };
export type { ClayTechnicalViewId };

/** Web 预览预设 id（ClayScene 只消费 hero/admin-card/technical）。 */
export type ClayPreviewPresetId = "hero" | "admin-card" | "technical";

/** 相机声明（R3F 组件按此配置激活相机）。 */
export type ClayCameraSpec =
  | {
      readonly type: "orthographic";
      readonly halfHeight: number;
      readonly target: readonly [number, number, number];
      readonly position: readonly [number, number, number];
    }
  | {
      readonly type: "perspective";
      readonly fov: number;
      readonly near: number;
      readonly far: number;
      readonly target: readonly [number, number, number];
      readonly position: readonly [number, number, number];
    };

/** 预览预设（UI 语义；相机/画质数值来自共享预设）。 */
export interface ClayPresetSpec {
  readonly id: ClayPreviewPresetId;
  readonly camera: "orthographic" | "perspective";
  readonly background:
    | { readonly kind: "gradient" }
    | { readonly kind: "color"; readonly color: string }
    | { readonly kind: "transparent" };
  readonly interactive: { readonly minDistance: number; readonly maxDistance: number };
  /** 归一化最大边占画幅比例（与共享预设同值）。 */
  readonly fitRatio: number;
}

/** 预览交互距离（OrbitControls；与既有 UI 行为一致）。 */
const PREVIEW_INTERACTIVE = Object.freeze({ minDistance: 1.6, maxDistance: 8 });

/** Web 预览预设映射：hero/admin-card 共用共享 hero 场景与渲染配置，只改取景/底色。 */
export const CLAY_PRESETS: Readonly<Record<ClayPreviewPresetId, ClayPresetSpec>> = Object.freeze({
  hero: {
    id: "hero",
    camera: "orthographic",
    background: { kind: "gradient" },
    interactive: PREVIEW_INTERACTIVE,
    fitRatio: CLAY_HERO_PRESET.fitRatio,
  },
  "admin-card": {
    id: "admin-card",
    camera: "orthographic",
    background: { kind: "color", color: CLAY_ADMIN_CARD_PRESET.background.color },
    interactive: CLAY_ADMIN_CARD_PRESET.interactive,
    fitRatio: CLAY_ADMIN_CARD_PRESET.fitRatio,
  },
  technical: {
    id: "technical",
    camera: "perspective",
    background: { kind: "transparent" },
    interactive: PREVIEW_INTERACTIVE,
    fitRatio: CLAY_TECHNICAL_PRESET.camera.fitRatio,
  },
});

/** 模块级几何缓存（同参数几何跨挂载复用；dispose 由持有方统一清理）。 */
const geometryCache = createGeometryCache();

/** 清空几何缓存（页面卸载/内存回收时调用）。 */
export function clearClayGeometryCache(): void {
  geometryCache.clear();
}

/** 构建产物（cm 世界、未归一化）。 */
export interface BuiltClayObject {
  readonly object: THREE.Object3D;
  readonly triangles: number;
  readonly bbox: THREE.Box3;
  readonly materials: THREE.Material[];
  dispose(): void;
}

/**
 * IR → three 对象树（共享 `buildClayScene` 薄适配；不含相机/灯光/归一化）。
 *
 * @param ir Web 侧 Clay IR（先经共享 `parseClayIR` 校验）。
 * @param options 阴影开关。
 */
export function buildClayObject(
  ir: ClayIR,
  options: { readonly castShadow?: boolean; readonly receiveShadow?: boolean } = {},
): BuiltClayObject {
  const parsed = parseRenderIR(ir);
  const built = buildClayScene(parsed, {
    geometryCache,
    ...(options.castShadow === undefined ? {} : { castShadow: options.castShadow }),
    ...(options.receiveShadow === undefined ? {} : { receiveShadow: options.receiveShadow }),
  });
  return {
    object: built.root,
    triangles: built.triangles,
    bbox: built.bbox,
    materials: built.materials,
    dispose: built.dispose,
  };
}

/** 预览挂载结果。 */
export interface MountedClayPreview {
  readonly object: THREE.Object3D;
  readonly camera: ClayCameraSpec;
  readonly triangles: number;
  readonly bbox: THREE.Box3;
  readonly primaryColor: string;
  dispose(): void;
}

/**
 * 按预设挂载 IR 预览（hero/admin-card 正交取景；technical 共享四相机中的 front）。
 *
 * @param ir Web 侧 Clay IR。
 * @param options preset/overrides/paletteRemap/mood。
 */
export function mountClayPreview(
  ir: ClayIR,
  options: {
    readonly preset?: ClayPreviewPresetId;
    readonly overrides?: ClayOverrides | null;
    readonly paletteRemap?: readonly ClayColorRemapEntry[] | null;
    readonly mood?: ClayMoodId;
  } = {},
): MountedClayPreview {
  const preset = options.preset ?? "hero";
  const remapped = applyPaletteRemap(ir, {
    paletteRemap: options.paletteRemap,
    primaryColor: options.overrides?.primaryColor,
  });
  const parsed = parseRenderIR(remapped.ir);
  if (preset === "technical") {
    const mounted = mountTechnicalScene(parsed, {
      ...(options.mood === undefined ? {} : { mood: options.mood }),
      geometryCache,
    });
    const camera = mounted.cameras["front"] as THREE.PerspectiveCamera;
    const center = mounted.bbox.getCenter(new THREE.Vector3());
    return {
      object: mounted.scene,
      camera: {
        type: "perspective",
        fov: camera.fov,
        near: camera.near,
        far: camera.far,
        target: [center.x, center.y, center.z],
        position: [camera.position.x, camera.position.y, camera.position.z],
      },
      triangles: mounted.triangles,
      bbox: mounted.bbox,
      primaryColor: remapped.primaryColor,
      dispose: mounted.dispose,
    };
  }
  const fitRatio = preset === "admin-card" ? CLAY_ADMIN_CARD_PRESET.fitRatio : CLAY_HERO_PRESET.fitRatio;
  const mounted = mountHeroScene(parsed, {
    ...(options.mood === undefined ? {} : { mood: options.mood }),
    modelScale: options.overrides?.scale ?? 1,
    rotationY: options.overrides?.rotationY ?? 0,
    fitRatio,
    geometryCache,
  });
  configureHeroCamera(mounted.camera, 1, 1, fitRatio);
  const halfHeight = Math.abs(mounted.camera.top - mounted.camera.bottom) / 2;
  return {
    object: mounted.scene,
    camera: {
      type: "orthographic",
      halfHeight,
      target: [mounted.target.x, mounted.target.y, mounted.target.z],
      position: [mounted.camera.position.x, mounted.camera.position.y, mounted.camera.position.z],
    },
    triangles: mounted.triangles,
    bbox: mounted.bbox,
    primaryColor: remapped.primaryColor,
    dispose: mounted.dispose,
  };
}

/** 应用共享渲染器配置（admin-card 与 hero 共用画质配置）。 */
export function applyClayRendererConfig(renderer: THREE.WebGLRenderer, preset: ClayPreviewPresetId = "hero"): void {
  applySharedRendererConfig(renderer, preset);
}

/** 估算统计（节点/部件/三角面；draw call 以部件数近似）。 */
export function estimateClayStats(ir: ClayIR): ClayIRStats {
  const built = buildClayObject(ir);
  try {
    let nodes = 0;
    let parts = 0;
    const visit = (node: { readonly kind: string; readonly children?: readonly unknown[] }): void => {
      nodes += 1;
      if (node.kind === "group") {
        for (const child of node.children ?? []) visit(child as { readonly kind: string });
      } else {
        parts += 1;
      }
    };
    const parsed = parseRenderIR(ir);
    visit(parsed.root as unknown as { readonly kind: string; readonly children?: readonly unknown[] });
    return {
      nodes,
      parts,
      triangles: built.triangles,
      drawCalls: parts,
      vertices: built.triangles * 3,
    } as unknown as ClayIRStats;
  } finally {
    built.dispose();
  }
}

/** 共享 IR 校验：克隆后交给渲染层，避免校验默认值回写查询缓存。 */
function parseRenderIR(ir: ClayIR): RenderClayIR {
  return parseClayIR(cloneClayIr(ir)) as unknown as RenderClayIR;
}
