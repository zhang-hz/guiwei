/**
 * 15 类形状几何构造与 IR v2 解析测试。
 *
 * 覆盖：倒角盒/楔形/胶囊/空心管/轮廓板（含孔洞）、折线圆管/矩形带/圆角框/螺旋管的
 * 三角形数（与 `nodeTriangleCount` 对齐）、包围盒、开口、确定性、退化参数拒绝；
 * IR v2 解析接受 15 类节点、拒绝旧 Kit 版本下的新节点与非法参数；场景构建的网格数与三角面统计。
 *
 * 隔离：node 环境、纯 CPU 几何构造，不启动 WebGL/浏览器。
 */

import { describe, expect, it } from "vitest";
import * as THREE from "three";

import {
  CLAY_KIT_VERSION,
  Cable,
  Capsule,
  Circle,
  Coil,
  Frame,
  Plate,
  Sphere,
  Strap,
  Tube,
  Wedge,
  Box,
  nodeTriangleCount,
  plateTriangleCount,
} from "@guiwei/clay-kit";

import { buildClayScene, countTriangles, createGeometryCache, createNodeGeometry } from "./buildScene.js";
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
import { CLAY_IR_VERSION, parseClayIR, type ClayIR, type IRCableNode, type IRPartNode } from "./ir.js";
import { triangulatePlate } from "./triangulate.js";

/** 断言 BufferGeometry 没有 NaN 且三角形数符合预期。 */
function expectGeometry(geometry: THREE.BufferGeometry, triangles: number): void {
  const positions = geometry.getAttribute("position") as THREE.BufferAttribute;
  const normals = geometry.getAttribute("normal") as THREE.BufferAttribute;
  expect(positions.count).toBe(triangles * 3);
  expect(normals.count).toBe(positions.count);
  for (let index = 0; index < positions.count; index += 1) {
    expect(Number.isFinite(positions.getX(index))).toBe(true);
    expect(Number.isFinite(positions.getY(index))).toBe(true);
    expect(Number.isFinite(positions.getZ(index))).toBe(true);
    expect(Number.isFinite(normals.getX(index))).toBe(true);
    expect(Number.isFinite(normals.getY(index))).toBe(true);
    expect(Number.isFinite(normals.getZ(index))).toBe(true);
  }
  const box = new THREE.Box3().setFromBufferAttribute(positions);
  expect(box.isEmpty()).toBe(false);
}

/** 读取局部包围盒尺寸（四位小数）。 */
function boundsSize(geometry: THREE.BufferGeometry): [number, number, number] {
  geometry.computeBoundingBox();
  const box = geometry.boundingBox as THREE.Box3;
  const size = new THREE.Vector3();
  box.getSize(size);
  return [Number(size.x.toFixed(4)), Number(size.y.toFixed(4)), Number(size.z.toFixed(4))];
}

/** 断言同一构造连续两次得到完全相同的顶点/法线顺序。 */
function expectDeterministic(create: () => THREE.BufferGeometry): void {
  const first = create();
  const second = create();
  const firstPositions = Array.from(first.getAttribute("position").array as Float32Array);
  const secondPositions = Array.from(second.getAttribute("position").array as Float32Array);
  const firstNormals = Array.from(first.getAttribute("normal").array as Float32Array);
  const secondNormals = Array.from(second.getAttribute("normal").array as Float32Array);
  expect(secondPositions).toEqual(firstPositions);
  expect(secondNormals).toEqual(firstNormals);
  first.dispose();
  second.dispose();
}

/** 读取非索引几何的三角形顶点列表。 */
function readTriangles(geometry: THREE.BufferGeometry): [number, number, number][][] {
  const positions = geometry.getAttribute("position") as THREE.BufferAttribute;
  const triangles: [number, number, number][][] = [];
  for (let index = 0; index < positions.count; index += 3) {
    triangles.push([
      [positions.getX(index), positions.getY(index), positions.getZ(index)],
      [positions.getX(index + 1), positions.getY(index + 1), positions.getZ(index + 1)],
      [positions.getX(index + 2), positions.getY(index + 2), positions.getZ(index + 2)],
    ]);
  }
  return triangles;
}

/** 判断 XY 平面点是否落在三角形内（含边界）。 */
function pointInTriangle(triangle: [number, number, number][], x: number, y: number): boolean {
  const [a, b, c] = triangle as [[number, number, number], [number, number, number], [number, number, number]];
  const d1 = (x - b[0]) * (a[1] - b[1]) - (a[0] - b[0]) * (y - b[1]);
  const d2 = (x - c[0]) * (b[1] - c[1]) - (b[0] - c[0]) * (y - c[1]);
  const d3 = (x - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (y - a[1]);
  const hasNegative = d1 < 0 || d2 < 0 || d3 < 0;
  const hasPositive = d1 > 0 || d2 > 0 || d3 > 0;
  return !(hasNegative && hasPositive);
}

/** 固定 11 形状 IR（用于解析/场景构建）。 */
function sampleIR(): ClayIR {
  return parseClayIR({
    format: "guiwei.clay.scene",
    version: 2,
    kitVersion: CLAY_KIT_VERSION,
    units: "cm",
    palette: {
      primary: "#d8c7b2",
      secondary: "#c0b09c",
      accent: "#e0d1be",
      paper: "#f2ecdf",
      ink: "#2d3138",
      light: "#fffaf0",
      dark: "#2a2118",
      rubber: "#3b3732",
      glow: "#ffcf70",
    },
    root: {
      kind: "group",
      transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
      children: [
        {
          kind: "box",
          transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
          size: [4, 4, 4],
          radius: 0,
          chamfer: 0.5,
          smoothness: 3,
          material: { color: "#d8c7b2", roughness: 0.86, metalness: 0 },
        },
        {
          kind: "cylinder",
          transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
          radius: 2,
          radiusTop: 1,
          height: 4,
          segments: 12,
          material: { color: "#d8c7b2", roughness: 0.86, metalness: 0 },
        },
        {
          kind: "sphere",
          transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
          radius: 2,
          widthSegments: 12,
          heightSegments: 8,
          thetaStart: 0,
          thetaLength: 1.5708,
          material: { color: "#d8c7b2", roughness: 0.86, metalness: 0 },
        },
        {
          kind: "lathe",
          transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
          points: [[0, 0], [2, 1], [0, 3]],
          segments: 12,
          material: { color: "#d8c7b2", roughness: 0.86, metalness: 0 },
        },
        {
          kind: "torus",
          transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
          radius: 2,
          tube: 0.5,
          radialSegments: 8,
          tubularSegments: 16,
          arc: 3.1416,
          material: { color: "#d8c7b2", roughness: 0.86, metalness: 0 },
        },
        {
          kind: "circle",
          transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
          radius: 2,
          innerRadius: 1,
          segments: 16,
          material: { color: "#d8c7b2", roughness: 0.86, metalness: 0 },
        },
        {
          kind: "plate",
          transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
          points: [[-2, -2], [2, -2], [2, 2], [-2, 2]],
          holes: [[[-1, -1], [1, -1], [1, 1], [-1, 1]]],
          thickness: 0.8,
          material: { color: "#d8c7b2", roughness: 0.86, metalness: 0 },
        },
        {
          kind: "wedge",
          transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
          size: [4, 3],
          height: 2,
          frontHeight: 0.5,
          material: { color: "#d8c7b2", roughness: 0.86, metalness: 0 },
        },
        {
          kind: "capsule",
          transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
          radius: 1,
          length: 2,
          radialSegments: 16,
          capSegments: 6,
          material: { color: "#d8c7b2", roughness: 0.86, metalness: 0 },
        },
        {
          kind: "tube",
          transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
          outerRadius: 2,
          innerRadius: 1.2,
          height: 3,
          segments: 16,
          material: { color: "#d8c7b2", roughness: 0.86, metalness: 0 },
        },
      ],
    },
  });
}

/** 固定 kit 3+ 四类新节点 IR（用于解析/场景构建；材质与 sampleIR 一致）。 */
function pathNodeIR(): ClayIR {
  const material = { color: "#d8c7b2", roughness: 0.86, metalness: 0 };
  return parseClayIR({
    format: "guiwei.clay.scene",
    version: 2,
    kitVersion: "clay-kit/3",
    units: "cm",
    palette: {
      primary: "#d8c7b2",
      secondary: "#c0b09c",
      accent: "#e0d1be",
      paper: "#f2ecdf",
      ink: "#2d3138",
      light: "#fffaf0",
      dark: "#2a2118",
      rubber: "#3b3732",
      glow: "#ffcf70",
    },
    root: {
      kind: "group",
      transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
      children: [
        {
          kind: "cable",
          transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
          points: [[0, 0, 0], [6, 0, 0]],
          radius: 0.5,
          cap: "round",
          radialSegments: 8,
          capSegments: 4,
          material,
        },
        {
          kind: "strap",
          transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
          points: [[0, 0, 0], [0, 0, 6]],
          width: 2,
          thickness: 0.4,
          up: [0, 1, 0],
          cap: "flat",
          material,
        },
        {
          kind: "frame",
          transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
          width: 10,
          height: 6,
          cornerRadius: 2,
          rimWidth: 1,
          depth: 0.6,
          cornerSegments: 4,
          material,
        },
        {
          kind: "coil",
          transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
          radius: 2,
          wireRadius: 0.3,
          turns: 2,
          pitch: 0.8,
          segmentsPerTurn: 8,
          radialSegments: 6,
          cap: "flat",
          capSegments: 3,
          handedness: "right",
          material,
        },
      ],
    },
  });
}

describe("chamfered box", () => {
  it("外廓精确、44 个三角形、法线有限", () => {
    const geometry = createChamferedBoxGeometry([4, 2, 6], 0.4);
    expectGeometry(geometry, 44);
    expect(boundsSize(geometry)).toEqual([4, 2, 6]);
    expect(nodeTriangleCount(Box({ size: [4, 2, 6], color: "#d8c7b2", chamfer: 0.4 }) as never)).toBe(44);
  });
});

describe("wedge", () => {
  it("三角楔 8 面 / 梯形楔 12 面，包围盒等于参数", () => {
    const sharp = createWedgeGeometry([8, 4], 5, 0);
    expectGeometry(sharp, 8);
    expect(boundsSize(sharp)).toEqual([8, 5, 4]);
    const truncated = createWedgeGeometry([8, 4], 5, 1);
    expectGeometry(truncated, 12);
    expect(boundsSize(truncated)).toEqual([8, 5, 4]);
    expect(nodeTriangleCount(Wedge({ color: "#d8c7b2", size: [8, 4], height: 5, frontHeight: 1 }) as never)).toBe(12);
  });
});

describe("capsule", () => {
  it("三角面与 Kit 公式一致；length=0 时退化为球", () => {
    const capsule = createCapsuleGeometry(1, 2, 16, 6);
    expectGeometry(capsule, 4 * 16 * 6);
    expect(boundsSize(capsule)).toEqual([2, 4, 2]);
    const sphere = createCapsuleGeometry(1, 0, 16, 6);
    expectGeometry(sphere, 2 * 16 * (2 * 6 - 1));
    expect(boundsSize(sphere)).toEqual([2, 2, 2]);
    expect(nodeTriangleCount(Capsule({ color: "#d8c7b2", radius: 1, length: 2, radialSegments: 16, capSegments: 6 }) as never)).toBe(384);
  });
});

describe("tube", () => {
  it("内外壁 + 环形端面，8×segments 个三角形", () => {
    const geometry = createTubeGeometry(2, 1.2, 3, 16);
    expectGeometry(geometry, 8 * 16);
    expect(boundsSize(geometry)).toEqual([4, 3, 4]);
    expect(nodeTriangleCount(Tube({ color: "#d8c7b2", outerRadius: 2, innerRadius: 1.2, height: 3, segments: 16 }) as never)).toBe(128);
  });
});

describe("plate", () => {
  it("带孔方板三角形数符合 V+2H-2 公式且厚度居中", () => {
    const points = [[-2, -2], [2, -2], [2, 2], [-2, 2]] as const;
    const holes = [[[-1, -1], [1, -1], [1, 1], [-1, 1]]] as const;
    const expected = plateTriangleCount(4, [4]);
    expect(expected).toBe(32);
    const capTriangles = 4 + 4 + 2 - 2;
    const triangles = triangulatePlate(points, holes);
    expect(triangles).toHaveLength(capTriangles * 3);
    const geometry = createPlateGeometry(points, holes, 0.8);
    expectGeometry(geometry, expected);
    expect(boundsSize(geometry)).toEqual([4, 4, 0.8]);
    expect(nodeTriangleCount(Plate({ color: "#d8c7b2", points, holes, thickness: 0.8 }) as never)).toBe(expected);
  });

  it("凹多边形（L 形）无孔也可三角化", () => {
    const points = [
      [0, 0],
      [4, 0],
      [4, 2],
      [2, 2],
      [2, 4],
      [0, 4],
    ] as const;
    const geometry = createPlateGeometry(points, [], 0.6);
    expectGeometry(geometry, plateTriangleCount(6, []));
    expect(boundsSize(geometry)).toEqual([4, 4, 0.6]);
  });
});

describe("cable", () => {
  const points = [[0, 0, 0], [10, 0, 0]] as const;

  it("直管：三角形数 = spans×R×2 + 端帽，AABB 与端帽语义一致", () => {
    const flat = createCableGeometry(points, 1, "flat", 8, 4);
    expectGeometry(flat, 1 * 8 * 2 + 2 * 8);
    expect(boundsSize(flat)).toEqual([10, 2, 2]);
    expect(nodeTriangleCount(Cable({ points, radius: 1, cap: "flat", radialSegments: 8, capSegments: 4, color: "#d8c7b2" }) as never)).toBe(32);

    const round = createCableGeometry(points, 1, "round", 8, 4);
    expectGeometry(round, 1 * 8 * 2 + 2 * 8 * (2 * 4 - 1));
    expect(boundsSize(round)).toEqual([12, 2, 2]);
    expect(nodeTriangleCount(Cable({ points, radius: 1, cap: "round", radialSegments: 8, capSegments: 4, color: "#d8c7b2" }) as never)).toBe(128);

    const open = createCableGeometry(points, 1, "none", 8, 4);
    expectGeometry(open, 1 * 8 * 2);
    expect(boundsSize(open)).toEqual([10, 2, 2]);
    expect(nodeTriangleCount(Cable({ points, radius: 1, cap: "none", radialSegments: 8, capSegments: 4, color: "#d8c7b2" }) as never)).toBe(16);
  });

  it("多段折线：平行传输帧无 NaN，包围盒落在路径 AABB + 半径包络内", () => {
    const bent = [[0, 0, 0], [5, 0, 0], [5, 5, 0]] as const;
    const geometry = createCableGeometry(bent, 0.5, "round", 12, 4);
    expectGeometry(geometry, 2 * 12 * 2 + 2 * 12 * (2 * 4 - 1));
    const box = new THREE.Box3().setFromBufferAttribute(
      geometry.getAttribute("position") as THREE.BufferAttribute,
    );
    // Kit 的保守包络：路径点 AABB 三轴各外扩 radius。
    expect(box.min.x).toBeGreaterThanOrEqual(-0.5 - 1e-6);
    expect(box.min.y).toBeGreaterThanOrEqual(-0.5 - 1e-6);
    expect(box.max.x).toBeLessThanOrEqual(5.5 + 1e-6);
    expect(box.max.y).toBeLessThanOrEqual(5.5 + 1e-6);
    expect(box.max.z).toBeLessThanOrEqual(0.5 + 1e-6);
    expect(box.min.z).toBeGreaterThanOrEqual(-0.5 - 1e-6);
  });

  it("同参数顶点/法线顺序确定", () => {
    expectDeterministic(() => createCableGeometry(points, 0.8, "round", 12, 4));
  });

  it("拒绝重复点、零半径与非法分段", () => {
    expect(() => createCableGeometry([[0, 0, 0], [0, 0, 0]], 1, "flat", 8, 4)).toThrow(/重复|零长度/u);
    expect(() => createCableGeometry(points, 0, "flat", 8, 4)).toThrow(/radius/u);
    expect(() => createCableGeometry(points, 1, "flat", 2, 4)).toThrow(/radialSegments/u);
    expect(() => createCableGeometry(points, 1, "flat", 8, 1)).toThrow(/capSegments/u);
  });
});

describe("strap", () => {
  const points = [[0, 0, 0], [10, 0, 0]] as const;

  it("矩形截面：8×spans + flat 端帽，AABB 等于带宽/带厚", () => {
    const flat = createStrapGeometry(points, 4, 1, [0, 1, 0], "flat");
    expectGeometry(flat, 8 * 1 + 4);
    expect(boundsSize(flat)).toEqual([10, 4, 1]);
    expect(nodeTriangleCount(Strap({ points, width: 4, thickness: 1, cap: "flat", color: "#d8c7b2" }) as never)).toBe(12);

    const open = createStrapGeometry(points, 4, 1, [0, 1, 0], "none");
    expectGeometry(open, 8);
    expect(boundsSize(open)).toEqual([10, 4, 1]);
    expect(nodeTriangleCount(Strap({ points, width: 4, thickness: 1, cap: "none", color: "#d8c7b2" }) as never)).toBe(8);
  });

  it("宽度轴由 up 投影决定；换 up 不静默保持原轴", () => {
    const withUpY = createStrapGeometry(points, 4, 1, [0, 1, 0], "flat");
    expect(boundsSize(withUpY)).toEqual([10, 4, 1]);
    const withUpZ = createStrapGeometry(points, 4, 1, [0, 0, 1], "flat");
    expect(boundsSize(withUpZ)).toEqual([10, 1, 4]);
  });

  it("同参数顶点/法线顺序确定", () => {
    expectDeterministic(() => createStrapGeometry(points, 2, 0.4, [0, 1, 0], "flat"));
  });

  it("拒绝 up 与切线平行、零宽厚与重复点", () => {
    expect(() => createStrapGeometry(points, 4, 1, [1, 0, 0], "flat")).toThrow(/up/u);
    expect(() => createStrapGeometry(points, 0, 1, [0, 1, 0], "flat")).toThrow(/width/u);
    expect(() => createStrapGeometry(points, 4, 0, [0, 1, 0], "flat")).toThrow(/thickness/u);
    expect(() => createStrapGeometry([[0, 0, 0], [0, 0, 0]], 4, 1, [0, 1, 0], "flat")).toThrow(/重复|零长度/u);
  });
});

describe("frame", () => {
  it("三角形数 = 8×N（N=8×cornerSegments），AABB 等于外宽/外高/厚度", () => {
    const geometry = createFrameGeometry(40, 20, 8, 3, 2, 6);
    expectGeometry(geometry, 8 * 48);
    expect(boundsSize(geometry)).toEqual([40, 20, 2]);
    expect(nodeTriangleCount(Frame({ width: 40, height: 20, cornerRadius: 8, rimWidth: 3, depth: 2, cornerSegments: 6, color: "#d8c7b2" }) as never)).toBe(384);

    const sharp = createFrameGeometry(40, 20, 0, 3, 2, 6);
    expectGeometry(sharp, 8 * 48);
    expect(boundsSize(sharp)).toEqual([40, 20, 2]);

    const circleLike = createFrameGeometry(20, 20, 10, 2, 1, 4);
    expectGeometry(circleLike, 8 * 32);
    expect(boundsSize(circleLike)).toEqual([20, 20, 1]);
    expect(nodeTriangleCount(Frame({ width: 20, height: 20, cornerRadius: 10, rimWidth: 2, depth: 1, cornerSegments: 4, color: "#d8c7b2" }) as never)).toBe(256);
  });

  it("真实开口：上环面 2×N 个三角形且不覆盖中心", () => {
    const geometry = createFrameGeometry(40, 20, 8, 3, 2, 6);
    const triangles = readTriangles(geometry);
    const top = triangles.filter((triangle) => triangle.every((vertex) => Math.abs(vertex[2] - 1) < 1e-6));
    expect(top).toHaveLength(2 * 48);
    expect(top.some((triangle) => pointInTriangle(triangle, 0, 0))).toBe(false);
    // 外轮廓 48 点 + 内轮廓 48 点（同一轮廓参数化），上环面顶点去重后为 96。
    const uniqueTop = new Set(top.flatMap((triangle) => triangle.map((vertex) => `${vertex[0].toFixed(5)},${vertex[1].toFixed(5)}`)));
    expect(uniqueTop.size).toBe(96);
  });

  it("同参数顶点/法线顺序确定", () => {
    expectDeterministic(() => createFrameGeometry(40, 20, 8, 3, 2, 6));
  });

  it("拒绝非正内轮廓与非法分段", () => {
    expect(() => createFrameGeometry(40, 20, 8, 10, 2, 6)).toThrow(/rimWidth/u);
    expect(() => createFrameGeometry(40, 20, 21, 3, 2, 6)).toThrow(/cornerRadius/u);
    expect(() => createFrameGeometry(40, 20, 8, 3, 2, 1)).toThrow(/cornerSegments/u);
    expect(() => createFrameGeometry(0, 20, 8, 3, 2, 6)).toThrow(/width/u);
  });
});

describe("coil", () => {
  it("螺旋管：中心线点数与三角形数对齐 coilTriangleCount，包围盒居中", () => {
    const geometry = createCoilGeometry(4, 0.4, 2, 1, 8, 6, "flat", 3, "right");
    expectGeometry(geometry, 16 * 6 * 2 + 2 * 6);
    expect(nodeTriangleCount(Coil({ radius: 4, wireRadius: 0.4, turns: 2, pitch: 1, segmentsPerTurn: 8, radialSegments: 6, cap: "flat", capSegments: 3, color: "#d8c7b2" }) as never)).toBe(204);

    const box = new THREE.Box3().setFromBufferAttribute(
      geometry.getAttribute("position") as THREE.BufferAttribute,
    );
    expect(box.min.x).toBeGreaterThanOrEqual(-(4 + 0.4) - 1e-4);
    expect(box.max.x).toBeLessThanOrEqual(4 + 0.4 + 1e-4);
    expect(box.min.z).toBeGreaterThanOrEqual(-(4 + 0.4) - 1e-4);
    expect(box.max.z).toBeLessThanOrEqual(4 + 0.4 + 1e-4);
    // y 居中：总高 2，端帽/截面最多伸长 wireRadius。
    expect(box.min.y).toBeGreaterThanOrEqual(-1 - 0.4 - 1e-4);
    expect(box.max.y).toBeLessThanOrEqual(1 + 0.4 + 1e-4);
    expect(Math.abs((box.min.y + box.max.y) / 2)).toBeLessThan(0.05);
  });

  it("非整数圈数使用 ceil(turns×segmentsPerTurn)+1 个中心线点", () => {
    const geometry = createCoilGeometry(4, 0.4, 2.25, 1, 8, 6, "flat", 3, "right");
    expectGeometry(geometry, 18 * 6 * 2 + 2 * 6);
    expect(nodeTriangleCount(Coil({ radius: 4, wireRadius: 0.4, turns: 2.25, pitch: 1, segmentsPerTurn: 8, radialSegments: 6, cap: "flat", capSegments: 3, color: "#d8c7b2" }) as never)).toBe(228);
  });

  it("handedness 镜像螺旋方向（同顶点数、不同朝向）", () => {
    const right = createCoilGeometry(4, 0.4, 2.25, 1, 8, 6, "round", 3, "right");
    const left = createCoilGeometry(4, 0.4, 2.25, 1, 8, 6, "round", 3, "left");
    expect(countTriangles(left)).toBe(countTriangles(right));
    const topZ = (geometry: THREE.BufferGeometry): number => {
      const positions = geometry.getAttribute("position") as THREE.BufferAttribute;
      let bestY = Number.NEGATIVE_INFINITY;
      let z = 0;
      for (let index = 0; index < positions.count; index += 1) {
        const y = positions.getY(index);
        if (y > bestY) {
          bestY = y;
          z = positions.getZ(index);
        }
      }
      return z;
    };
    // 最后一圈在 y 最高处的截面中心 z = ±radius（turns=2.25 落在 sin(4.5π)=±1）。
    expect(topZ(right)).toBeGreaterThan(3);
    expect(topZ(left)).toBeLessThan(-3);
  });

  it("同参数顶点/法线顺序确定", () => {
    expectDeterministic(() => createCoilGeometry(3, 0.3, 1.5, 0.8, 12, 8, "round", 3, "left"));
  });

  it("拒绝点数超限、非正参数与非法旋向", () => {
    expect(() => createCoilGeometry(4, 0.4, 20, 1, 64, 6, "flat", 3, "right")).toThrow(/512/u);
    expect(() => createCoilGeometry(0, 0.4, 2, 1, 8, 6, "flat", 3, "right")).toThrow(/radius/u);
    expect(() => createCoilGeometry(4, 0, 2, 1, 8, 6, "flat", 3, "right")).toThrow(/wireRadius/u);
    expect(() => createCoilGeometry(4, 0.4, 2, 1, 8, 6, "flat", 3, "both" as never)).toThrow(/handedness/u);
  });
});

describe("IR v2 解析与场景构建", () => {
  it("接受 11 类节点；version=2", () => {
    const ir = sampleIR();
    expect(ir.version).toBe(CLAY_IR_VERSION);
    const built = buildClayScene(ir);
    expect(built.meshes).toHaveLength(10);
    expect(built.triangles).toBeGreaterThan(0);
    for (const mesh of built.meshes) {
      expect(countTriangles(mesh.geometry as THREE.BufferGeometry)).toBeGreaterThan(0);
      expect(Number.isFinite(mesh.geometry.getAttribute("position").count)).toBe(true);
    }
    built.dispose();
  });

  it("拒绝 IR v1 与非法 Plate 轮廓", () => {
    expect(() => parseClayIR({ ...sampleIR(), version: 1 })).toThrow(/IR v1 已退役/u);
    const broken = sampleIR() as unknown as Record<string, unknown>;
    const root = (broken["root"] as { children: unknown[] }).children[6] as Record<string, unknown>;
    root["points"] = [
      [0, 0],
      [2, 2],
      [2, 0],
      [0, 2],
    ];
    expect(() => parseClayIR(broken)).toThrow(/轮廓/u);
  });

  it("半球与圆环片几何参数进入场景", () => {
    const ir = sampleIR();
    const built = buildClayScene(ir);
    const sphere = built.meshes.find((mesh) => mesh.name === "sphere");
    const circle = built.meshes.find((mesh) => mesh.name === "circle");
    expect(sphere).toBeDefined();
    expect(circle).toBeDefined();
    expect(nodeTriangleCount(Sphere({ color: "#d8c7b2", radius: 2, widthSegments: 12, heightSegments: 8, thetaLength: 1.5708 }) as never)).toBe(180);
    expect(nodeTriangleCount(Circle({ color: "#d8c7b2", radius: 2, innerRadius: 1, segments: 16 }) as never)).toBe(32);
    built.dispose();
  });

  it("接受 kit 3+ 四类新节点；几何三角面逐节点等于 nodeTriangleCount", () => {
    const ir = pathNodeIR();
    expect(ir.kitVersion).toBe("clay-kit/3");
    const built = buildClayScene(ir);
    expect(built.meshes.map((mesh) => mesh.name)).toEqual(["cable", "strap", "frame", "coil"]);
    const parts = ir.root.children;
    built.meshes.forEach((mesh, index) => {
      expect(countTriangles(mesh.geometry as THREE.BufferGeometry)).toBe(nodeTriangleCount(parts[index] as never));
    });
    expect(built.triangles).toBe(parts.reduce((sum, node) => sum + nodeTriangleCount(node as never), 0));
    expect(built.triangles).toBe(600);
    built.dispose();
  });

  it("几何缓存按新节点参数区分（cap 不同不复用）", () => {
    const cache = createGeometryCache();
    try {
      const ir = pathNodeIR();
      const parts = ir.root.children as readonly IRPartNode[];
      for (const node of parts) {
        const first = createNodeGeometry(node, cache);
        expect(createNodeGeometry(node, cache)).toBe(first);
      }
      const cable = parts[0] as IRCableNode;
      const roundGeometry = createNodeGeometry(cable, cache);
      expect(countTriangles(roundGeometry)).toBe(128);
      const flatGeometry = createNodeGeometry({ ...cable, cap: "flat" } as IRCableNode, cache);
      expect(flatGeometry).not.toBe(roundGeometry);
      expect(countTriangles(flatGeometry)).toBe(32);
    } finally {
      cache.clear();
    }
  });

  it("拒绝旧 kitVersion 下的新节点与非法新节点参数", () => {
    const cloneIR = (): Record<string, unknown> => JSON.parse(JSON.stringify(pathNodeIR())) as Record<string, unknown>;
    const childrenOf = (ir: Record<string, unknown>): Record<string, unknown>[] =>
      (ir["root"] as { children: Record<string, unknown>[] }).children;

    const olderKit = cloneIR();
    olderKit["kitVersion"] = "clay-kit/2";
    expect(() => parseClayIR(olderKit)).toThrow(/clay-kit\/3/u);

    const duplicateCable = cloneIR();
    childrenOf(duplicateCable)[0]!["points"] = [[0, 0, 0], [0, 0, 0]];
    expect(() => parseClayIR(duplicateCable)).toThrow(/重复|零长度/u);

    const badUp = cloneIR();
    childrenOf(badUp)[1]!["up"] = [0, 0, 1];
    expect(() => parseClayIR(badUp)).toThrow(/up/u);

    const badFrame = cloneIR();
    childrenOf(badFrame)[2]!["rimWidth"] = 3;
    expect(() => parseClayIR(badFrame)).toThrow(/rimWidth/u);

    const badCoil = cloneIR();
    childrenOf(badCoil)[3]!["turns"] = 20;
    childrenOf(badCoil)[3]!["segmentsPerTurn"] = 64;
    expect(() => parseClayIR(badCoil)).toThrow(/512/u);
  });
});
