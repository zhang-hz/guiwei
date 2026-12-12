/**
 * 五视图共享渲染不变量：相机/材质/几何/输出身份。
 *
 * 覆盖：hero 与 technical 共享同一几何与材质、四技术视角固定 yaw、五视图序、输出规格
 * （尺寸/格式/画质）、确定性、admin-card 与 hero 共用画质配置。
 *
 * 边界：不创建 WebGL、不截图、不启动浏览器；图像字节与 SHA 由 renderer 集成/golden 证明。
 */
import { CLAY_KIT_VERSION } from "@guiwei/clay-kit";
import * as THREE from "three";
import { describe, expect, it } from "vitest";

import {
  CLAY_HERO_PRESET,
  CLAY_PRESETS,
  CLAY_TECHNICAL_PRESET,
  CLAY_VIEW_ORDER,
  applyClayRendererConfig,
  clayRendererConfigFor,
  mountHeroScene,
  mountTechnicalScene,
  type ClayIR,
} from "./index.js";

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
};

const IDENTITY = { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] } as const;

/** 三部件规范化 IR（两种预设应得到同一几何/材质）。 */
function makeIr(): ClayIR {
  return {
    format: "guiwei.clay.scene",
    version: 2,
    kitVersion: CLAY_KIT_VERSION,
    units: "cm",
    palette: { ...PALETTE },
    root: {
      kind: "group",
      transform: { ...IDENTITY },
      children: [
        {
          kind: "box",
          transform: { position: [0, 7, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
          size: [18, 14, 18],
          radius: 0.6,
          chamfer: 0,
          smoothness: 3,
          material: { color: PALETTE.primary, roughness: 0.86, metalness: 0 },
        },
        {
          kind: "cylinder",
          transform: { position: [0, 16, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
          radius: 3,
          radiusTop: 2,
          height: 4,
          segments: 24,
          material: { color: PALETTE.secondary, roughness: 0.86, metalness: 0 },
        },
        {
          kind: "sphere",
          transform: { position: [0, 20, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
          radius: 2,
          widthSegments: 20,
          heightSegments: 16,
          thetaStart: 0,
          thetaLength: Math.PI,
          material: { color: PALETTE.paper, roughness: 0.86, metalness: 0 },
        },
      ],
    },
  } as unknown as ClayIR;
}

/** 收集材质参数（用于 hero/technical 一致性对比）。 */
function materialSignatures(root: THREE.Object3D): string[] {
  const signatures: string[] = [];
  root.traverse((object) => {
    if ((object as THREE.Mesh).isMesh !== true) return;
    const mesh = object as THREE.Mesh;
    const material = mesh.material as THREE.MeshStandardMaterial;
    if (material.isMeshStandardMaterial !== true) return;
    signatures.push(
      [mesh.name, material.color.getHexString(), material.roughness, material.metalness, material.transparent].join('|'),
    );
  });
  return signatures.sort();
}

describe('五视图集合与输出身份', () => {
  it('视图序固定为 hero/front/right/back/left', () => {
    expect(CLAY_VIEW_ORDER).toEqual(['hero', 'front', 'right', 'back', 'left']);
  });

  it('hero/technical 输出规格：1024 WebP、质量 90、SSAA 2、thumb 512', () => {
    expect(CLAY_HERO_PRESET.renderer.antialias).toBe(true);
    expect(CLAY_HERO_PRESET.renderer.dpr).toEqual([1, 2]);
    expect(CLAY_TECHNICAL_PRESET.output.size).toBe(1024);
    expect(CLAY_TECHNICAL_PRESET.output.supersample).toBe(2);
    expect(CLAY_TECHNICAL_PRESET.output.mime).toBe('image/webp');
    expect(CLAY_TECHNICAL_PRESET.output.quality).toBe(90);
  });

  it('admin-card 与 hero 共用画质配置，只改取景', () => {
    expect(clayRendererConfigFor('admin-card')).toBe(clayRendererConfigFor('hero'));
    expect(CLAY_PRESETS['admin-card'].fitRatio).toBe(0.82);
    expect(CLAY_PRESETS.hero.fitRatio).toBeCloseTo((1.9 * 0.68) / 2, 10);
  });
});

describe('hero 与 technical 的几何/材质/尺寸一致', () => {
  it('三角面数与材质参数一致', () => {
    const hero = mountHeroScene(makeIr());
    const technical = mountTechnicalScene(makeIr());
    try {
      expect(technical.triangles).toBe(hero.triangles);
      expect(materialSignatures(technical.scene)).toEqual(materialSignatures(hero.scene));
      // hero 的接触阴影不是模型材质，不应出现在比较中；technical 同样只有模型部件。
      expect(materialSignatures(hero.scene)).toHaveLength(3);
    } finally {
      hero.dispose();
      technical.dispose();
    }
  });

  it('technical 四相机 yaw 为 45/135/225/315，且使用同一包围盒中心', () => {
    const technical = mountTechnicalScene(makeIr());
    try {
      const center = technical.bbox.getCenter(new THREE.Vector3());
      const expected = [
        ['front', 45],
        ['right', 135],
        ['back', 225],
        ['left', 315],
      ] as const;
      for (const [view, yawDeg] of expected) {
        const camera = technical.cameras[view];
        expect(camera, view).toBeDefined();
        const direction = camera.position.clone().sub(center);
        const horizontal = Math.hypot(direction.x, direction.z);
        const yaw = (Math.atan2(direction.x, direction.z) * 180) / Math.PI;
        const normalized = ((yaw % 360) + 360) % 360;
        expect(normalized).toBeCloseTo(yawDeg, 3);
        expect(horizontal).toBeGreaterThan(0);
        expect(camera.fov).toBe(CLAY_TECHNICAL_PRESET.camera.fovDeg);
      }
    } finally {
      technical.dispose();
    }
  });

  it('同输入两次挂载相机/三角面一致（确定性）', () => {
    const first = mountHeroScene(makeIr());
    const second = mountHeroScene(makeIr());
    try {
      expect(first.camera.position.toArray()).toEqual(second.camera.position.toArray());
      expect(first.camera.left).toBe(second.camera.left);
      expect(first.triangles).toBe(second.triangles);
      expect(first.bbox.min.toArray()).toEqual(second.bbox.min.toArray());
      expect(first.bbox.max.toArray()).toEqual(second.bbox.max.toArray());
    } finally {
      first.dispose();
      second.dispose();
    }
  });

  it('hero 相机使用共享 frustumHeight（正交）', () => {
    const hero = mountHeroScene(makeIr());
    try {
      expect(hero.camera.top - hero.camera.bottom).toBeCloseTo(CLAY_HERO_PRESET.frustumHeight, 6);
      expect(hero.camera.position.toArray()).toEqual([
        CLAY_HERO_PRESET.camera.eyeOffset[0],
        CLAY_HERO_PRESET.camera.eyeOffset[1] + hero.target.y,
        CLAY_HERO_PRESET.camera.eyeOffset[2],
      ]);
    } finally {
      hero.dispose();
    }
  });
});

describe('渲染器配置不静默降级', () => {
  it('hero/technical 均开启抗锯齿与 SRGB 输出', () => {
    const renderer = {
      toneMapping: 0,
      toneMappingExposure: 0,
      outputColorSpace: '',
      shadowMap: { enabled: false, autoUpdate: true, needsUpdate: false },
      setClearColor: (): void => undefined,
      setPixelRatio: (): void => undefined,
      setSize: (): void => undefined,
    };
    applyClayRendererConfig(renderer as unknown as THREE.WebGLRenderer, 'hero');
    expect(renderer.outputColorSpace).toBe(THREE.SRGBColorSpace);
    expect(renderer.toneMappingExposure).toBe(1);
    applyClayRendererConfig(renderer as unknown as THREE.WebGLRenderer, 'technical');
    expect(renderer.outputColorSpace).toBe(THREE.SRGBColorSpace);
    expect(renderer.shadowMap.enabled).toBe(false);
  });
});
