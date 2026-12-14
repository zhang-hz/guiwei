/**
 * Web Clay 预览适配层单元测试（node 环境；只测 three 几何/相机/统计，不建 WebGL）。
 *
 * 覆盖：11 类基础节点共享几何接入、hero/admin-card/technical 相机与预设来自 `@guiwei/clay-render`、
 * 材质/尺寸/颜色重映射不变量、共享渲染确定性。
 */
import { CLAY_KIT_VERSION } from "@guiwei/shared";
import { describe, expect, it } from "vitest";

import {
  CLAY_NORMALIZED_MAX_EDGE,
  CLAY_PRESETS,
  buildClayObject,
  clayHeroBackgroundCss,
  createRoundedBoxGeometry,
  estimateClayStats,
  mountClayPreview,
} from "./clay-scene-mount";
import type { ClayIR } from "./types";

const PALETTE = {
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

const IDENTITY = { position: [0, 0, 0] as [number, number, number], rotation: [0, 0, 0] as [number, number, number], scale: [1, 1, 1] as [number, number, number] };

/** 11 类基础节点的规范化 IR（与编译器产物同形）。 */
function makeIr(): ClayIR {
  return {
    format: "guiwei.clay.scene",
    version: 2,
    kitVersion: CLAY_KIT_VERSION,
    units: "cm",
    palette: { ...PALETTE },
    root: {
      kind: "group",
      transform: IDENTITY,
      children: [
        { kind: "box", transform: { ...IDENTITY, position: [0, 2, 0] }, size: [6, 4, 6], radius: 0.6, chamfer: 0, smoothness: 3, material: { color: PALETTE.primary, roughness: 0.86, metalness: 0 } },
        { kind: "cylinder", transform: { ...IDENTITY, position: [8, 2, 0] }, radius: 2, radiusTop: 1.2, height: 4, segments: 24, material: { color: PALETTE.secondary, roughness: 0.86, metalness: 0 } },
        { kind: "sphere", transform: { ...IDENTITY, position: [-8, 2, 0] }, radius: 2, widthSegments: 20, heightSegments: 16, thetaStart: 0, thetaLength: 3.1416, material: { color: PALETTE.accent, roughness: 0.86, metalness: 0 } },
        { kind: "lathe", transform: { ...IDENTITY, position: [0, 6, 0] }, points: [[0, 0], [2, 0], [2, 3], [0, 3]], segments: 24, material: { color: PALETTE.paper, roughness: 0.86, metalness: 0 } },
        { kind: "torus", transform: { ...IDENTITY, position: [0, 4, 6] }, radius: 2, tube: 0.5, radialSegments: 8, tubularSegments: 24, arc: 6.2832, material: { color: PALETTE.ink, roughness: 0.86, metalness: 0 } },
        { kind: "circle", transform: { ...IDENTITY, position: [0, 4, -6] }, radius: 2, innerRadius: 1, segments: 24, material: { color: PALETTE.glow, roughness: 0.86, metalness: 0 } },
        { kind: "plate", transform: { ...IDENTITY, position: [0, 8, 0] }, points: [[-2, -2], [2, -2], [2, 2], [-2, 2]], holes: [[[-1, -1], [1, -1], [1, 1], [-1, 1]]], thickness: 0.8, material: { color: PALETTE.light, roughness: 0.86, metalness: 0 } },
        { kind: "wedge", transform: { ...IDENTITY, position: [0, 1, 9] }, size: [4, 3], height: 2, frontHeight: 0.5, material: { color: PALETTE.dark, roughness: 0.86, metalness: 0 } },
        { kind: "capsule", transform: { ...IDENTITY, position: [6, 8, 0] }, radius: 1, length: 2, radialSegments: 24, capSegments: 8, material: { color: PALETTE.rubber, roughness: 0.86, metalness: 0 } },
        { kind: "tube", transform: { ...IDENTITY, position: [-6, 8, 0] }, outerRadius: 2, innerRadius: 1.2, height: 3, segments: 24, material: { color: PALETTE.primary, roughness: 0.86, metalness: 0 } },
      ],
    },
  } as unknown as ClayIR;
}

describe("共享渲染接入", () => {
  it("构建 11 类节点对象树并统计三角数/包围盒/材质", () => {
    const built = buildClayObject(makeIr());
    try {
      expect(built.triangles).toBeGreaterThan(1000);
      expect(Number.isFinite(built.bbox.min.x)).toBe(true);
      expect(built.bbox.max.y).toBeGreaterThan(built.bbox.min.y);
      expect(built.materials.length).toBe(10);
    } finally {
      built.dispose();
    }
  });

  it("hero 正交相机来自共享预设（归一化最大边 1.9）", () => {
    const mounted = mountClayPreview(makeIr(), { preset: "hero" });
    try {
      expect(mounted.camera.type).toBe("orthographic");
      if (mounted.camera.type === "orthographic") {
        expect(mounted.camera.halfHeight).toBeCloseTo(CLAY_NORMALIZED_MAX_EDGE / CLAY_PRESETS.hero.fitRatio / 2, 6);
      }
      expect(mounted.primaryColor).toBe("#c9805c");
    } finally {
      mounted.dispose();
    }
  });

  it("admin-card 取景收紧且底色来自共享预设", () => {
    const mounted = mountClayPreview(makeIr(), { preset: "admin-card" });
    try {
      if (mounted.camera.type === "orthographic") {
        expect(mounted.camera.halfHeight).toBeCloseTo(CLAY_NORMALIZED_MAX_EDGE / 0.82 / 2, 6);
      }
      expect(CLAY_PRESETS["admin-card"].background).toEqual({ kind: "color", color: "#f4efe6" });
    } finally {
      mounted.dispose();
    }
  });

  it("technical 透视相机使用共享 technical 预设（fov 32 / front 视角）", () => {
    const mounted = mountClayPreview(makeIr(), { preset: "technical" });
    try {
      expect(mounted.camera.type).toBe("perspective");
      if (mounted.camera.type === "perspective") {
        expect(mounted.camera.fov).toBe(32);
        expect(mounted.camera.far).toBeGreaterThan(mounted.camera.near);
      }
      expect(CLAY_PRESETS.technical.background.kind).toBe("transparent");
    } finally {
      mounted.dispose();
    }
  });

  it("paletteRemap/overrides 生效且不改原 IR", () => {
    const ir = makeIr();
    const mounted = mountClayPreview(ir, { preset: "hero", overrides: { primaryColor: "#7D8F72" } });
    try {
      expect(mounted.primaryColor).toBe("#7d8f72");
      expect(clayHeroBackgroundCss(mounted.primaryColor)).toContain("#7d8f72");
    } finally {
      mounted.dispose();
    }
    expect(ir.palette.primary).toBe("#c9805c");
  });

  it("颜色名覆盖不导致挂载抛错，主色回落到 IR palette", () => {
    const ir = makeIr();
    const mounted = mountClayPreview(ir, { preset: "hero", overrides: { primaryColor: "黑色" } });
    try {
      expect(mounted.primaryColor).toBe("#c9805c");
      expect(mounted.triangles).toBeGreaterThan(0);
    } finally {
      mounted.dispose();
    }
  });

  it("同输入两次挂载相机/材质/包围盒一致（确定性）", () => {
    const first = mountClayPreview(makeIr(), { preset: "hero" });
    const second = mountClayPreview(makeIr(), { preset: "hero" });
    try {
      expect(second.camera).toEqual(first.camera);
      expect(second.triangles).toBe(first.triangles);
      expect(second.bbox.min.toArray()).toEqual(first.bbox.min.toArray());
      expect(second.bbox.max.toArray()).toEqual(first.bbox.max.toArray());
    } finally {
      first.dispose();
      second.dispose();
    }
  });

  it("圆角盒几何外廓严格等于 size（共享构造器）", () => {
    const geometry = createRoundedBoxGeometry(20, 10, 16, 1.2, 3);
    geometry.computeBoundingBox();
    const box = geometry.boundingBox;
    expect(box).not.toBeNull();
    if (box === null) return;
    expect(box.max.x - box.min.x).toBeCloseTo(20, 3);
    expect(box.max.y - box.min.y).toBeCloseTo(10, 3);
    geometry.dispose();
  });

  it("estimateClayStats 返回节点/部件/三角面", () => {
    const stats = estimateClayStats(makeIr());
    expect(stats.nodes).toBe(11);
    expect(stats.parts).toBe(10);
    expect(stats.triangles).toBeGreaterThan(1000);
  });
});
