/**
 * IR → three.js 场景（客户端与渲染服务共享的唯一几何/材质/取景实现）。
 *
 * 关键点（不得更换实现）：
 * - 圆角盒 = drei `RoundedBox` 等价：圆角矩形 Shape → ExtrudeGeometry（depth = d-2r、
 *   bevelSegments = 8、bevelSize = r-eps、bevelThickness = r、steps = 1、
 *   curveSegments = smoothness）→ center() → `toCreasedNormals(geometry, 0.4)`
 *   （three-stdlib）。禁止超椭球近似，否则薄件会枕头化。
 * - 材质 = MeshStandardMaterial（clay：roughness .86 / metalness 0）。
 * - hero：最大边归一化到 1.9、底部居中；正交相机 frustumHeight = 2/0.68；四灯 + 圆盘影。
 * - technical：保持 cm 世界坐标，按包围球取景的四视角透视相机，透明背景。
 *
 * 本文件不依赖 React；Node（渲染服务）与浏览器页面（esbuild bundle）共用。
 */

import * as THREE from "three";
import { toCreasedNormals } from "three-stdlib";

import type { ClayIR, ClayPalette, ClayPresetId, IRMaterial, IRNode, IRPartNode, IRTransform } from "./ir.js";
import {
  createCableGeometry,
  createCapsuleGeometry,
  createChamferedBoxGeometry,
  createCoilGeometry,
  createFrameGeometry,
  createPlateGeometry,
  createStrapGeometry,
  createTubeGeometry,
  createWedgeGeometry,
} from "./geometry.js";
import {
  CLAY_HERO_PRESET,
  CLAY_PRESET_VERSION,
  CLAY_TECHNICAL_PRESET,
  CLAY_THREE_VERSION,
  CLAY_VIEW_SET_VERSION,
  clayRendererConfigFor,
  resolveLightColor,
  technicalCameraClip,
  technicalCameraDistance,
  type ClayMoodId,
  type ClayRendererConfig,
} from "./preset.js";

const EPS = 1e-5;

/* ------------------------------------------------------------------ */
/* 几何                                                                */
/* ------------------------------------------------------------------ */

/** 几何缓存（键 = 节点几何参数串；只读复用，dispose 由持有方负责）。 */
export interface ClayGeometryCache {
  get(key: string, create: () => THREE.BufferGeometry): THREE.BufferGeometry;
  clear(): void;
}

/** 创建几何缓存。 */
export function createGeometryCache(): ClayGeometryCache {
  const entries = new Map<string, THREE.BufferGeometry>();
  return {
    get(key, create) {
      const cached = entries.get(key);
      if (cached !== undefined) return cached;
      const geometry = create();
      entries.set(key, geometry);
      return geometry;
    },
    clear() {
      for (const geometry of entries.values()) geometry.dispose();
      entries.clear();
    },
  };
}

function createRoundedShape(width: number, height: number, radius0: number): THREE.Shape {
  const shape = new THREE.Shape();
  const radius = radius0 - EPS;
  shape.absarc(EPS, EPS, EPS, -Math.PI / 2, -Math.PI, true);
  shape.absarc(EPS, height - radius * 2, EPS, Math.PI, Math.PI / 2, true);
  shape.absarc(width - radius * 2, height - radius * 2, EPS, Math.PI / 2, 0, true);
  shape.absarc(width - radius * 2, EPS, EPS, 0, -Math.PI / 2, true);
  return shape;
}

/** drei RoundedBox 等价几何（外廓严格等于 size）。 */
export function createRoundedBoxGeometry(
  width: number,
  height: number,
  depth: number,
  radius: number,
  smoothness: number,
): THREE.BufferGeometry {
  const shape = createRoundedShape(width, height, radius);
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: depth - radius * 2,
    bevelEnabled: true,
    bevelSegments: 8,
    steps: 1,
    bevelSize: radius - EPS,
    bevelThickness: radius,
    curveSegments: smoothness,
  });
  geometry.center();
  return toCreasedNormals(geometry, 0.4);
}

/** 三角数。 */
export function countTriangles(geometry: THREE.BufferGeometry): number {
  const index = geometry.index as { count: number } | null | undefined;
  if (index !== null && index !== undefined) return index.count / 3;
  const position = (geometry.attributes as Record<string, { count?: number }>).position;
  return (position?.count ?? 0) / 3;
}

function geometryKey(node: IRPartNode): string {
  switch (node.kind) {
    case "box":
      return `box|${node.size.join(",")}|${node.radius}|${node.chamfer}|${node.smoothness}`;
    case "cylinder":
      return `cyl|${node.radiusTop}|${node.radius}|${node.height}|${node.segments}`;
    case "sphere":
      return `sphere|${node.radius}|${node.widthSegments}|${node.heightSegments}|${node.thetaStart}|${node.thetaLength}`;
    case "lathe":
      return `lathe|${node.points.map(([x, y]) => `${x}:${y}`).join(";")}|${node.segments}`;
    case "torus":
      return `torus|${node.radius}|${node.tube}|${node.radialSegments}|${node.tubularSegments}|${node.arc}`;
    case "circle":
      return `circle|${node.radius}|${node.innerRadius}|${node.segments}`;
    case "plate":
      return `plate|${node.points.map(([x, y]) => `${x}:${y}`).join(";")}|${node.holes.map((hole) => hole.map(([x, y]) => `${x}:${y}`).join(";")).join("/")}|${node.thickness}`;
    case "wedge":
      return `wedge|${node.size.join(",")}|${node.height}|${node.frontHeight}`;
    case "capsule":
      return `capsule|${node.radius}|${node.length}|${node.radialSegments}|${node.capSegments}`;
    case "tube":
      return `tube|${node.outerRadius}|${node.innerRadius}|${node.height}|${node.segments}`;
    case "cable":
      return `cable|${node.points.map(([x, y, z]) => `${x}:${y}:${z}`).join(";")}|${node.radius}|${node.cap}|${node.radialSegments}|${node.capSegments}`;
    case "strap":
      return `strap|${node.points.map(([x, y, z]) => `${x}:${y}:${z}`).join(";")}|${node.width}|${node.thickness}|${node.up.join(",")}|${node.cap}`;
    case "frame":
      return `frame|${node.width}|${node.height}|${node.cornerRadius}|${node.rimWidth}|${node.depth}|${node.cornerSegments}`;
    case "coil":
      return `coil|${node.radius}|${node.wireRadius}|${node.turns}|${node.pitch}|${node.segmentsPerTurn}|${node.radialSegments}|${node.cap}|${node.capSegments}|${node.handedness}`;
  }
}

/** 节点 → BufferGeometry（含几何缓存）。 */
export function createNodeGeometry(node: IRPartNode, cache?: ClayGeometryCache): THREE.BufferGeometry {
  const create = (): THREE.BufferGeometry => {
    switch (node.kind) {
      case "box":
        if (node.radius <= 0) {
          if (node.chamfer > 0) {
            return createChamferedBoxGeometry(node.size, node.chamfer);
          }
          return new THREE.BoxGeometry(node.size[0], node.size[1], node.size[2]);
        }
        return createRoundedBoxGeometry(node.size[0], node.size[1], node.size[2], node.radius, node.smoothness);
      case "cylinder":
        return new THREE.CylinderGeometry(node.radiusTop, node.radius, node.height, node.segments);
      case "sphere": {
        // IR 将 π 量化为 3.1416；整球必须还原为精确 π，避免极区出现一圈近极点顶点。
        const thetaStart = node.thetaStart <= 1e-4 ? 0 : node.thetaStart;
        const thetaLength = Math.abs(node.thetaLength - Math.PI) <= 1e-4 ? Math.PI : node.thetaLength;
        return new THREE.SphereGeometry(
          node.radius,
          node.widthSegments,
          node.heightSegments,
          undefined,
          undefined,
          thetaStart,
          thetaLength,
        );
      }
      case "lathe":
        return new THREE.LatheGeometry(
          node.points.map(([x, y]) => new THREE.Vector2(x, y)),
          node.segments,
        );
      case "torus":
        return new THREE.TorusGeometry(node.radius, node.tube, node.radialSegments, node.tubularSegments, node.arc);
      case "circle":
        return node.innerRadius > 0
          ? new THREE.RingGeometry(node.innerRadius, node.radius, node.segments)
          : new THREE.CircleGeometry(node.radius, node.segments);
      case "plate":
        return createPlateGeometry(node.points, node.holes, node.thickness);
      case "wedge":
        return createWedgeGeometry(node.size, node.height, node.frontHeight);
      case "capsule":
        return createCapsuleGeometry(node.radius, node.length, node.radialSegments, node.capSegments);
      case "tube":
        return createTubeGeometry(node.outerRadius, node.innerRadius, node.height, node.segments);
      case "cable":
        return createCableGeometry(node.points, node.radius, node.cap, node.radialSegments, node.capSegments);
      case "strap":
        return createStrapGeometry(node.points, node.width, node.thickness, node.up, node.cap);
      case "frame":
        return createFrameGeometry(
          node.width,
          node.height,
          node.cornerRadius,
          node.rimWidth,
          node.depth,
          node.cornerSegments,
        );
      case "coil":
        return createCoilGeometry(
          node.radius,
          node.wireRadius,
          node.turns,
          node.pitch,
          node.segmentsPerTurn,
          node.radialSegments,
          node.cap,
          node.capSegments,
          node.handedness,
        );
    }
  };
  return cache === undefined ? create() : cache.get(geometryKey(node), create);
}

/** IR 材质 → MeshStandardMaterial。 */
export function createNodeMaterial(material: IRMaterial): THREE.MeshStandardMaterial {
  const result = new THREE.MeshStandardMaterial({
    color: new THREE.Color(material.color),
    roughness: material.roughness ?? CLAY_HERO_PRESET.material.roughness,
    metalness: material.metalness ?? CLAY_HERO_PRESET.material.metalness,
    flatShading: material.flat === true,
    transparent: material.opacity !== undefined && material.opacity < 1,
    opacity: material.opacity ?? 1,
  });
  if (material.emissive !== undefined) {
    result.emissive = new THREE.Color(material.emissive);
    result.emissiveIntensity = material.emissiveIntensity ?? 1;
  }
  return result;
}

function applyTransform(object: THREE.Object3D, transform: IRTransform): void {
  object.position.set(transform.position[0], transform.position[1], transform.position[2]);
  object.rotation.set(transform.rotation[0], transform.rotation[1], transform.rotation[2]);
  object.scale.set(transform.scale[0], transform.scale[1], transform.scale[2]);
}

/* ------------------------------------------------------------------ */
/* 场景构建                                                            */
/* ------------------------------------------------------------------ */

/** 构建选项。 */
export interface BuildSceneOptions {
  readonly geometryCache?: ClayGeometryCache;
  readonly castShadow?: boolean;
  readonly receiveShadow?: boolean;
}

/** 构建结果（cm 世界、未归一化）。 */
export interface BuiltClayScene {
  readonly root: THREE.Object3D;
  readonly meshes: THREE.Mesh[];
  readonly materials: THREE.Material[];
  readonly triangles: number;
  readonly bbox: THREE.Box3;
  dispose(): void;
}

/**
 * IR → 原始 three 场景树（cm 世界；不归一化）。
 *
 * @param ir 已校验 IR。
 * @param options 几何缓存/阴影开关。
 */
export function buildClayScene(ir: ClayIR, options: BuildSceneOptions = {}): BuiltClayScene {
  const meshes: THREE.Mesh[] = [];
  const materials: THREE.Material[] = [];
  const ownedGeometries: THREE.BufferGeometry[] = [];
  let triangles = 0;

  const build = (node: IRNode): THREE.Object3D => {
    if (node.kind === "group") {
      const group = new THREE.Group();
      group.name = "clay-group";
      applyTransform(group, node.transform);
      for (const child of node.children) group.add(build(child));
      return group;
    }
    const geometry = createNodeGeometry(node, options.geometryCache);
    if (options.geometryCache === undefined) ownedGeometries.push(geometry);
    const material = createNodeMaterial(node.material);
    materials.push(material);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = node.kind;
    mesh.castShadow = options.castShadow ?? false;
    mesh.receiveShadow = options.receiveShadow ?? false;
    applyTransform(mesh, node.transform);
    triangles += countTriangles(geometry);
    meshes.push(mesh);
    return mesh;
  };

  const root = new THREE.Group();
  root.name = "clay-root";
  root.add(build(ir.root));
  root.updateMatrixWorld(true);
  const bbox = new THREE.Box3().setFromObject(root);

  return {
    root,
    meshes,
    materials,
    triangles: Math.round(triangles),
    bbox,
    dispose() {
      for (const material of materials) material.dispose();
      for (const geometry of ownedGeometries) geometry.dispose();
    },
  };
}

/* ------------------------------------------------------------------ */
/* 相机 / 灯光 / 圆盘影                                                */
/* ------------------------------------------------------------------ */

/** hero 相机 rig。 */
export interface HeroCameraRig {
  readonly camera: THREE.OrthographicCamera;
  readonly target: THREE.Vector3;
  configure(width: number, height: number): void;
}

/** hero 灯光（颜色按 mood 调色板解析）。 */
export function createHeroLights(mood: ClayMoodId = "porcelain"): THREE.Object3D[] {
  const lights: THREE.Object3D[] = [];
  for (const spec of CLAY_HERO_PRESET.lights) {
    const color = resolveLightColor(mood, spec.color);
    if (spec.kind === "ambient") {
      lights.push(new THREE.AmbientLight(new THREE.Color(color), spec.intensity));
      continue;
    }
    if (spec.kind === "hemisphere") {
      lights.push(
        new THREE.HemisphereLight(
          new THREE.Color(color),
          new THREE.Color(resolveLightColor(mood, spec.groundColor ?? "palette.ground")),
          spec.intensity,
        ),
      );
      continue;
    }
    const light = new THREE.DirectionalLight(new THREE.Color(color), spec.intensity);
    const position = spec.position ?? [4, 6, 5];
    light.position.set(position[0], position[1], position[2]);
    lights.push(light, light.target);
  }
  return lights;
}

/** hero 圆盘接触阴影。 */
export function createHeroContactShadow(shadowColor: string, modelScale: number): THREE.Mesh {
  const mesh = new THREE.Mesh(
    new THREE.CircleGeometry(
      CLAY_HERO_PRESET.contactShadow.radiusNormalized * modelScale,
      CLAY_HERO_PRESET.contactShadow.segments,
    ),
    new THREE.MeshBasicMaterial({
      color: new THREE.Color(shadowColor),
      transparent: true,
      opacity: CLAY_HERO_PRESET.contactShadow.opacity,
      depthWrite: CLAY_HERO_PRESET.contactShadow.depthWrite,
    }),
  );
  mesh.rotation.x = -Math.PI / 2;
  mesh.name = "clay-contact-shadow";
  return mesh;
}

/**
 * 按容器尺寸配置正交预览相机。
 *
 * @param camera 正交相机。
 * @param width 画幅宽（px）。
 * @param height 画幅高（px）。
 * @param fitRatio 归一化最大边占画幅比例（hero/admin-card 预设提供）。
 */
export function configureHeroCamera(
  camera: THREE.OrthographicCamera,
  width: number,
  height: number,
  fitRatio: number = CLAY_HERO_PRESET.fitRatio,
): void {
  const aspect = width / Math.max(height, 1);
  const frustumHeight = CLAY_HERO_PRESET.normalizedMaxEdge / fitRatio;
  const halfHeight = frustumHeight / 2;
  camera.left = -halfHeight * aspect;
  camera.right = halfHeight * aspect;
  camera.top = halfHeight;
  camera.bottom = -halfHeight;
  camera.near = CLAY_HERO_PRESET.camera.near;
  camera.far = CLAY_HERO_PRESET.camera.far;
  camera.updateProjectionMatrix();
}

/** hero 挂载结果（归一化世界）。 */
export interface HeroMount {
  readonly scene: THREE.Group;
  readonly model: THREE.Object3D;
  readonly camera: THREE.OrthographicCamera;
  readonly target: THREE.Vector3;
  readonly bbox: THREE.Box3;
  readonly triangles: number;
  dispose(): void;
}

/**
 * 构建 hero 场景：归一化（最大边 1.9 × modelScale）、底部居中、正交相机、四灯、圆盘影。
 *
 * @param ir 已校验 IR。
 * @param options palette/mood/modelScale/rotationY/几何缓存。
 */
export function mountHeroScene(
  ir: ClayIR,
  options: {
    readonly palette?: ClayPalette;
    readonly mood?: ClayMoodId;
    readonly modelScale?: number;
    readonly rotationY?: number;
    readonly geometryCache?: ClayGeometryCache;
    /** 相机取景比例（缺省 hero）；管理台卡片可传更紧的 fitRatio。 */
    readonly fitRatio?: number;
  } = {},
): HeroMount {
  const modelScale = options.modelScale ?? 1;
  const fitRatio = options.fitRatio ?? CLAY_HERO_PRESET.fitRatio;
  const built = buildClayScene(ir, { geometryCache: options.geometryCache });
  const rawSize = built.bbox.getSize(new THREE.Vector3());
  const maxDim = Math.max(rawSize.x, rawSize.y, rawSize.z, 1e-6);
  const fitScale = (CLAY_HERO_PRESET.normalizedMaxEdge / maxDim) * modelScale;

  built.root.rotation.y = ((options.rotationY ?? 0) * Math.PI) / 180;
  built.root.scale.multiplyScalar(fitScale);
  built.root.updateMatrixWorld(true);
  const scaled = new THREE.Box3().setFromObject(built.root);
  built.root.position.set(
    -((scaled.min.x + scaled.max.x) / 2),
    -scaled.min.y,
    -((scaled.min.z + scaled.max.z) / 2),
  );
  built.root.updateMatrixWorld(true);

  const scene = new THREE.Group();
  scene.name = "clay-hero";
  scene.add(built.root);
  for (const light of createHeroLights(options.mood ?? "porcelain")) scene.add(light);

  const finalBox = new THREE.Box3().setFromObject(built.root);
  const shadowColor = options.palette?.shadow ?? ir.palette.shadow ?? "#6b5233";
  const shadow = createHeroContactShadow(shadowColor, modelScale);
  shadow.position.set(0, CLAY_HERO_PRESET.contactShadow.yOffset * fitScale, 0);
  scene.add(shadow);

  const target = new THREE.Vector3(0, (finalBox.min.y + finalBox.max.y) / 2, 0);
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, CLAY_HERO_PRESET.camera.near, CLAY_HERO_PRESET.camera.far);
  configureHeroCamera(camera, 1, 1, fitRatio);
  camera.position.copy(target).add(new THREE.Vector3(...CLAY_HERO_PRESET.camera.eyeOffset));
  camera.lookAt(target);
  camera.updateMatrixWorld(true);

  return {
    scene,
    model: built.root,
    camera,
    target,
    bbox: new THREE.Box3().setFromObject(scene),
    triangles: built.triangles,
    dispose() {
      scene.clear();
      built.dispose();
    },
  };
}

/** technical 挂载结果。 */
export interface TechnicalMount {
  readonly scene: THREE.Group;
  readonly cameras: Readonly<Record<string, THREE.PerspectiveCamera>>;
  readonly bbox: THREE.Box3;
  readonly triangles: number;
  dispose(): void;
}

/** 按包围球创建 technical 相机。 */
export function createTechnicalCamera(bbox: THREE.Box3, yawDeg: number): THREE.PerspectiveCamera {
  const center = bbox.getCenter(new THREE.Vector3());
  const size = bbox.getSize(new THREE.Vector3());
  const radius = Math.max(0.5 * Math.hypot(size.x, size.y, size.z), 1e-6);
  const distance = technicalCameraDistance(radius);
  const clip = technicalCameraClip(radius, distance);
  const elevation = (CLAY_TECHNICAL_PRESET.camera.elevationDeg * Math.PI) / 180;
  const yaw = (yawDeg * Math.PI) / 180;
  const horizontal = Math.cos(elevation);
  const outward = new THREE.Vector3(Math.sin(yaw) * horizontal, Math.sin(elevation), Math.cos(yaw) * horizontal);
  const camera = new THREE.PerspectiveCamera(CLAY_TECHNICAL_PRESET.camera.fovDeg, 1, clip.near, clip.far);
  camera.position.copy(center).addScaledVector(outward, distance);
  camera.lookAt(center);
  camera.updateProjectionMatrix();
  return camera;
}

/** 构建 technical 场景（原始 cm 世界 + 四视角相机 + hero 灯光）。 */
export function mountTechnicalScene(
  ir: ClayIR,
  options: { readonly mood?: ClayMoodId; readonly geometryCache?: ClayGeometryCache } = {},
): TechnicalMount {
  const built = buildClayScene(ir, { geometryCache: options.geometryCache });
  const scene = new THREE.Group();
  scene.name = "clay-technical";
  scene.add(built.root);
  for (const light of createHeroLights(options.mood ?? "porcelain")) scene.add(light);
  const cameras: Record<string, THREE.PerspectiveCamera> = {};
  for (const view of CLAY_TECHNICAL_PRESET.views) {
    cameras[view.id] = createTechnicalCamera(built.bbox, view.yawDeg);
  }
  return {
    scene,
    cameras,
    bbox: built.bbox,
    triangles: built.triangles,
    dispose() {
      scene.clear();
      built.dispose();
    },
  };
}

/* ------------------------------------------------------------------ */
/* 渲染器配置                                                          */
/* ------------------------------------------------------------------ */

const TONE_MAPPING: Record<string, number> = {
  ACESFilmic: THREE.ACESFilmicToneMapping,
  none: THREE.NoToneMapping,
};
const COLOR_SPACE: Record<string, string> = {
  srgb: THREE.SRGBColorSpace,
  linear: THREE.LinearSRGBColorSpace,
};

/**
 * 应用预设 renderer 配置（客户端 R3F onCreated 与渲染页必须调用同一函数）。
 *
 * @param renderer three WebGLRenderer。
 * @param preset 预设 id。
 * @param target 可选尺寸/像素比（页面运行时传 1024 + 2）。
 */
export function applyClayRendererConfig(
  renderer: THREE.WebGLRenderer,
  preset: ClayPresetId,
  target?: { readonly width: number; readonly height: number; readonly pixelRatio: number },
): void {
  const config: ClayRendererConfig = clayRendererConfigFor(preset);
  renderer.toneMapping = TONE_MAPPING[config.toneMapping] ?? THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = config.toneMappingExposure;
  renderer.outputColorSpace = COLOR_SPACE[config.outputColorSpace] ?? THREE.SRGBColorSpace;
  if (config.shadows && config.shadowMap !== undefined) {
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.autoUpdate = config.shadowMap.autoUpdate;
    renderer.shadowMap.needsUpdate = config.shadowMap.needsUpdateOnMount;
  } else {
    renderer.shadowMap.enabled = false;
  }
  renderer.setClearColor(0x000000, 0);
  if (target !== undefined) {
    renderer.setPixelRatio(target.pixelRatio);
    renderer.setSize(target.width, target.height, false);
  }
}

/* ------------------------------------------------------------------ */
/* 统计                                                                */
/* ------------------------------------------------------------------ */

/** 渲染统计（页面返回给服务，写日志/审计）。 */
export interface ClayRenderStats {
  readonly preset: string;
  readonly threeRevision: string;
  readonly triangles: number;
  readonly bbox: { readonly min: readonly number[]; readonly max: readonly number[] };
  readonly camera: {
    readonly type: "orthographic" | "perspective";
    readonly position: readonly number[];
    readonly target: readonly number[];
    readonly halfHeight?: number;
    readonly fovDeg?: number;
  };
  readonly versions: {
    readonly presetVersion: string;
    readonly viewSetVersion: string;
    readonly threeVersion: string;
  };
}

/** 组装渲染统计。 */
export function createStats(
  hero: HeroMount,
  technical: TechnicalMount,
  view: "hero" | "technical",
  camera?: THREE.Camera,
): ClayRenderStats {
  const bbox = view === "hero" ? hero.bbox : technical.bbox;
  const active = (camera ?? (view === "hero" ? hero.camera : technical.cameras["front"])) as {
    position: THREE.Vector3;
    top?: number;
    bottom?: number;
    fov?: number;
  };
  const type = view === "hero" ? ("orthographic" as const) : ("perspective" as const);
  return {
    preset: view,
    threeRevision: THREE.REVISION,
    triangles: hero.triangles,
    bbox: { min: bbox.min.toArray(), max: bbox.max.toArray() },
    camera: {
      type,
      position: active.position.toArray(),
      target:
        view === "hero"
          ? hero.target.toArray()
          : (technical.bbox.getCenter(new THREE.Vector3()) as THREE.Vector3).toArray(),
      ...(type === "orthographic" && active.top !== undefined && active.bottom !== undefined
        ? { halfHeight: Math.abs(active.top - active.bottom) / 2 }
        : {}),
      ...(type === "perspective" && active.fov !== undefined ? { fovDeg: active.fov } : {}),
    },
    versions: {
      presetVersion: CLAY_PRESET_VERSION,
      viewSetVersion: CLAY_VIEW_SET_VERSION,
      threeVersion: CLAY_THREE_VERSION,
    },
  };
}
