/**
 * 物品/模型绑定 → 渲染 IR 的统一来源（features/clay）。
 *
 * 优先级（BR-905 回退链的客户端侧）：
 * 1. 已绑定模型：`useClayIr(manifestUrl)` 从精确 revision manifest 取 Clay IR（内容寻址、不可变）；
 * 2. 未绑定：使用**内置库 IR**（本文件内置 3 个 canonical 形状 IR，完整形状库接入后替换）；
 * 3. 绑定加载失败：返回 `status='error'`，由组件显示显式中性态（不伪造模型）。
 *
 * 颜色/缩放/朝向覆盖：颜色由 `applyPaletteRemap`（paletteRemap 精确回代 + 反解兜底）处理，
 * 组件把 `paletteRemap` 与 `overrides` 传给 `<ClayScene>`；本模块不生成第二份 IR。
 *
 * 权威文档：implementation/04-render-and-client.md §6.1–§6.3、08-frontend-and-ui.md §4–§5。
 */

import { useMemo } from "react";

import { CLAY_KIT_VERSION } from "@guiwei/clay-kit";
import type { ClayColorRemapEntry, ClayIR } from "@guiwei/shared";

import { useClayIr } from "./use-clay-ir";
import type { ClayIrError } from "./types";

/** 内置库 IR 可提供的形状（临时子集；完整 21 形状由 @guiwei/clay-library 构建期注入）。 */
export type BuiltinShapeId = "box" | "jar" | "plant";

/** 完整 IR palette（shared `ClayIRPalette` 必填 9 色；与 clay-kit palette 语义一致）。 */
const BUILTIN_PALETTE = {
  primary: "#c9805c",
  secondary: "#b87856",
  accent: "#d49a74",
  paper: "#f2ecdf",
  ink: "#2d3138",
  light: "#fffaf0",
  dark: "#2a2118",
  rubber: "#3b3732",
  glow: "#ffcf70",
} as const;

const IDENTITY = {
  position: [0, 0, 0] as [number, number, number],
  rotation: [0, 0, 0] as [number, number, number],
  scale: [1, 1, 1] as [number, number, number],
};

/** 内置 box IR（收纳盒；与 canonical box 同构图、cm 单位）。 */
function boxIr(): ClayIR {
  return {
    format: "guiwei.clay.scene",
    version: 2,
    kitVersion: CLAY_KIT_VERSION,
    units: "cm",
    palette: { ...BUILTIN_PALETTE },
    root: {
      kind: "group",
      transform: IDENTITY,
      children: [
        {
          kind: "box",
          transform: { position: [0, 8.6, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
          size: [30.08, 17.2, 22.56],
          radius: 1.2,
          chamfer: 0,
          smoothness: 3,
          material: { color: "#c9805c", roughness: 0.86, metalness: 0 },
        },
        {
          kind: "box",
          transform: { position: [0, 17.8, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
          size: [32, 3.2, 24],
          radius: 1,
          chamfer: 0,
          smoothness: 3,
          material: { color: "#d49a74", roughness: 0.86, metalness: 0 },
        },
        {
          kind: "box",
          transform: { position: [0, 8.944, 11.52], rotation: [0, 0, 0], scale: [1, 1, 1] },
          size: [8.96, 3.6, 0.3],
          radius: 0.13,
          chamfer: 0,
          smoothness: 3,
          material: { color: "#b87856", roughness: 0.86, metalness: 0 },
        },
        {
          kind: "box",
          transform: { position: [0, 19, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
          size: [9.6, 0.5, 0.5],
          radius: 0.2,
          chamfer: 0,
          smoothness: 3,
          material: { color: "#b87856", roughness: 0.86, metalness: 0 },
        },
      ],
    },
  };
}

/** 内置 jar IR（圆罐；覆盖瓶/罐/保温杯等回转体回退）。 */
function jarIr(): ClayIR {
  return {
    format: "guiwei.clay.scene",
    version: 2,
    kitVersion: CLAY_KIT_VERSION,
    units: "cm",
    palette: { ...BUILTIN_PALETTE },
    root: {
      kind: "group",
      transform: IDENTITY,
      children: [
        {
          kind: "cylinder",
          transform: { position: [0, 6.2, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
          radius: 5.2,
          radiusTop: 4.9,
          height: 12.4,
          segments: 28,
          material: { color: "#d49a74", roughness: 0.86, metalness: 0 },
        },
        {
          kind: "cylinder",
          transform: { position: [0, 13.4, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
          radius: 5.4,
          radiusTop: 5.4,
          height: 2.4,
          segments: 28,
          material: { color: "#b87856", roughness: 0.86, metalness: 0 },
        },
        {
          kind: "torus",
          transform: { position: [0, 14.7, 0], rotation: [Math.PI / 2, 0, 0], scale: [1, 1, 1] },
          radius: 4.3,
          tube: 0.18,
          radialSegments: 8,
          tubularSegments: 24,
          arc: Math.PI * 2,
          material: { color: "#fffaf0", roughness: 0.86, metalness: 0 },
        },
      ],
    },
  };
}

/** 内置 plant IR（高柜顶部装饰绿植；保留现网 SceneContent 的装饰能力）。 */
function plantIr(): ClayIR {
  const leaf = (angle: number, height: number) => ({
    kind: "sphere" as const,
    transform: {
      position: [Math.cos(angle) * 0.9, height, Math.sin(angle) * 0.9] as [number, number, number],
      rotation: [0, angle, 0.35] as [number, number, number],
      scale: [0.7, 2.2, 0.35] as [number, number, number],
    },
    radius: 1.5,
    widthSegments: 14,
    heightSegments: 10,
    thetaStart: 0,
    thetaLength: Math.PI,
    material: { color: "#6f8a68", roughness: 0.86, metalness: 0 },
  });
  return {
    format: "guiwei.clay.scene",
    version: 2,
    kitVersion: CLAY_KIT_VERSION,
    units: "cm",
    palette: { ...BUILTIN_PALETTE },
    root: {
      kind: "group",
      transform: IDENTITY,
      children: [
        {
          kind: "cylinder",
          transform: { position: [0, 5, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
          radius: 4.4,
          radiusTop: 5.4,
          height: 10,
          segments: 24,
          material: { color: "#8c5a3c", roughness: 0.86, metalness: 0 },
        },
        leaf(0, 15),
        leaf(Math.PI * 0.66, 16.5),
        leaf(Math.PI * 1.33, 14.2),
      ],
    },
  };
}

/** 内置库 fallback IR 表（临时子集；I3 替换为 clay-library 21 形状）。 */
export const LIBRARY_FALLBACK_IR: Readonly<Record<BuiltinShapeId, ClayIR>> = Object.freeze({
  box: boxIr(),
  jar: jarIr(),
  plant: plantIr(),
});

/**
 * 库形状 key（`shape.box` 等）→ 内置 fallback IR。
 *
 * @param shapeKey Clay 库形状 key（如 `shape.box`、`shape.jar`）；null/空串用默认盒子。
 * @returns 内置 IR（共享常量，调用方不得修改）。
 */
export function builtinIrForShape(shapeKey: string | null | undefined): ClayIR {
  const normalized = (shapeKey ?? "").replace(/^shape\./u, "");
  if (normalized === "plant") return LIBRARY_FALLBACK_IR.plant;
  if (normalized === "bottle" || normalized === "jar" || normalized === "can" || normalized === "thermos" || normalized === "dish") {
    return LIBRARY_FALLBACK_IR.jar;
  }
  return LIBRARY_FALLBACK_IR.box;
}

/** 模型绑定输入（来自 `Item.model` 的精确 revision manifest）。 */
export interface ClayModelBinding {
  readonly modelId: string;
  /** 绑定 revision 内容摘要（`sha256:`；旧绑定无法解析时缺省）。 */
  readonly revisionDigest?: string | null;
  /** 精确 revision 的不可变 manifest 地址；缺省表示不可渲染。 */
  readonly manifestUrl?: string | null;
  /** 服务端 paletteRemap（可空；当前 revision manifest 不单独下发）。 */
  readonly paletteRemap?: readonly ClayColorRemapEntry[] | null;
  /** 物品主色覆盖（items.overrides.primaryColor）。 */
  readonly color?: string | null;
}

/** IR 来源类型。 */
export type ClayIrSourceKind = "model" | "library";

/** `useClayModelSource` 返回值。 */
export interface ClayModelSource {
  readonly status: "idle" | "loading" | "ready" | "error";
  /** 渲染 IR（ready 时非空；library 回退时同步可用）。 */
  readonly ir: ClayIR | null;
  readonly irHash: string | null;
  readonly paletteRemap: readonly ClayColorRemapEntry[];
  readonly error: ClayIrError | null;
  readonly source: ClayIrSourceKind;
  readonly retry: () => void;
}

/**
 * 物品/模型绑定 → 渲染 IR（hook）。
 *
 * @param binding 模型绑定（manifestUrl 存在则拉取精确 revision IR；否则用库 fallback）。
 * @param enabled 额外开关（离屏/不可见时可传 false）。
 */
export function useClayModelSource(binding: ClayModelBinding | null, enabled = true): ClayModelSource {
  const bound =
    binding !== null &&
    binding.modelId.length > 0 &&
    typeof binding.manifestUrl === "string" &&
    binding.manifestUrl.length > 0;
  const query = useClayIr(bound ? (binding?.manifestUrl ?? null) : null, enabled);
  const fallbackIr = useMemo(() => builtinIrForShape("box"), []);
  const mergedRemap = useMemo<readonly ClayColorRemapEntry[]>(() => {
    const fromBinding = binding?.paletteRemap ?? [];
    if (fromBinding.length > 0) return fromBinding;
    return query.data?.paletteRemap ?? [];
  }, [binding?.paletteRemap, query.data?.paletteRemap]);

  if (!bound) {
    return {
      status: enabled ? "ready" : "idle",
      ir: fallbackIr,
      irHash: null,
      paletteRemap: [],
      error: null,
      source: "library",
      retry: () => undefined,
    };
  }
  if (query.status === "ready" && query.data !== null) {
    return {
      status: "ready",
      ir: query.data.ir,
      irHash: query.data.irHash,
      paletteRemap: mergedRemap,
      error: null,
      source: "model",
      retry: query.retry,
    };
  }
  return {
    status: query.status === "idle" ? "idle" : query.status,
    ir: null,
    irHash: query.data?.irHash ?? null,
    paletteRemap: mergedRemap,
    error: query.error,
    source: "model",
    retry: query.retry,
  };
}
