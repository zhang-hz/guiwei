/**
 * Clay 基础形状的纯 TS 几何构造（渲染端唯一实现入口）。
 *
 * 职责：把已校验 IR 节点参数转换为 `THREE.BufferGeometry`：
 * 圆角盒/倒角盒、楔形块、胶囊体、空心管、轮廓板，以及折线圆管（cable）、
 * 矩形截面带（strap）、螺旋管（coil）与圆角开口框（frame）；
 * 后四类实现在 `pathGeometry.ts` / `frameGeometry.ts`，本文件统一再导出。
 * 所有构造只依赖参数与确定性算法，不使用 CSG、扫掠库、外部几何库或 WASM。
 *
 * 边界：不做 IR 参数校验（`ir.ts#parseClayIR` 与 Kit 负责）；不创建材质/场景/相机；
 * 不改变节点语义，低分段是显式风格参数而非降级。
 *
 * 依赖方向：依赖 `three`、Kit 的二维几何谓词、本包 `triangulate.ts` 与 `meshBuilder.ts`；
 * 不被 IR 解析层依赖。
 *
 * 关键不变量：
 * - 三角形数量与 `@guiwei/clay-kit` 的 `nodeTriangleCount` 公式一致；
 * - 包围盒严格等于参数声明的局部尺寸（不额外放大/缩小）；
 * - 同一参数每次生成相同的顶点/索引顺序；退化参数显式抛错或由调用方提前拒绝。
 */

import * as THREE from "three";

import type { Vec2, Vec3 } from "./ir.js";
import { buildGeometry, pushSmoothTriangle } from "./meshBuilder.js";
import { triangulatePlate } from "./triangulate.js";

export {
  createCableGeometry,
  createCoilGeometry,
  createStrapGeometry,
} from "./pathGeometry.js";
export { createFrameGeometry } from "./frameGeometry.js";

/** 归一化并推入一个平面三角形（法线为面法线，依据参考点定向）。 */
function pushOrientedTriangle(
  positions: number[],
  normals: number[],
  a: Vec3,
  b: Vec3,
  c: Vec3,
  reference: Vec3,
): void {
  const ab: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const ac: Vec3 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const normal: Vec3 = [
    ab[1] * ac[2] - ab[2] * ac[1],
    ab[2] * ac[0] - ab[0] * ac[2],
    ab[0] * ac[1] - ab[1] * ac[0],
  ];
  const length = Math.hypot(normal[0], normal[1], normal[2]);
  if (length <= 1e-12) {
    return;
  }
  const faceCenter: Vec3 = [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3];
  const outward: Vec3 = [faceCenter[0] - reference[0], faceCenter[1] - reference[1], faceCenter[2] - reference[2]];
  const oriented = normal[0] * outward[0] + normal[1] * outward[1] + normal[2] * outward[2] >= 0;
  const second = oriented ? b : c;
  const third = oriented ? c : b;
  const unit: Vec3 = [normal[0] / length, normal[1] / length, normal[2] / length];
  for (const vertex of [a, second, third]) {
    positions.push(vertex[0], vertex[1], vertex[2]);
    normals.push(unit[0], unit[1], unit[2]);
  }
}

/** 推入一个四边形（两个三角形，按参考点定向）。 */
function pushOrientedQuad(
  positions: number[],
  normals: number[],
  a: Vec3,
  b: Vec3,
  c: Vec3,
  d: Vec3,
  reference: Vec3,
): void {
  pushOrientedTriangle(positions, normals, a, b, c, reference);
  pushOrientedTriangle(positions, normals, a, c, d, reference);
}

/**
 * 构造直倒角盒（12 条棱等宽倒角，6 个矩形面 + 12 个边棱面 + 8 个角三角面）。
 *
 * @param size 外廓尺寸 `[w,h,d]`（cm，>0）。
 * @param chamfer 倒角宽度（cm，>0 且不超过最短边/4）。
 * @returns 非索引 BufferGeometry（44 个三角形；面法线平直）。
 */
export function createChamferedBoxGeometry(size: Vec3, chamfer: number): THREE.BufferGeometry {
  const [width, height, depth] = size;
  const c = Math.min(chamfer, Math.min(width, height, depth) / 4);
  const hx = width / 2;
  const hy = height / 2;
  const hz = depth / 2;
  const ix = hx - c;
  const iy = hy - c;
  const iz = hz - c;
  const faces: Vec3[][] = [
    [[hx, -iy, -iz], [hx, iy, -iz], [hx, iy, iz], [hx, -iy, iz]],
    [[-hx, -iy, -iz], [-hx, iy, -iz], [-hx, iy, iz], [-hx, -iy, iz]],
    [[-ix, hy, -iz], [ix, hy, -iz], [ix, hy, iz], [-ix, hy, iz]],
    [[-ix, -hy, -iz], [ix, -hy, -iz], [ix, -hy, iz], [-ix, -hy, iz]],
    [[-ix, -iy, hz], [ix, -iy, hz], [ix, iy, hz], [-ix, iy, hz]],
    [[-ix, -iy, -hz], [ix, -iy, -hz], [ix, iy, -hz], [-ix, iy, -hz]],
  ];
  const edges: Vec3[][] = [];
  for (const sy of [-1, 1]) {
    for (const sz of [-1, 1]) {
      edges.push([
        [-ix, sy * hy, sz * iz],
        [ix, sy * hy, sz * iz],
        [ix, sy * iy, sz * hz],
        [-ix, sy * iy, sz * hz],
      ]);
    }
  }
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      edges.push([
        [sx * hx, -iy, sz * iz],
        [sx * hx, iy, sz * iz],
        [sx * ix, iy, sz * hz],
        [sx * ix, -iy, sz * hz],
      ]);
    }
  }
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      edges.push([
        [sx * hx, sy * iy, -iz],
        [sx * hx, sy * iy, iz],
        [sx * ix, sy * hy, iz],
        [sx * ix, sy * hy, -iz],
      ]);
    }
  }
  const corners: Vec3[][] = [];
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      for (const sz of [-1, 1]) {
        corners.push([
          [sx * hx, sy * iy, sz * iz],
          [sx * ix, sy * hy, sz * iz],
          [sx * ix, sy * iy, sz * hz],
        ]);
      }
    }
  }
  const positions: number[] = [];
  const normals: number[] = [];
  const reference: Vec3 = [0, 0, 0];
  for (const face of faces) {
    pushOrientedQuad(positions, normals, face[0] as Vec3, face[1] as Vec3, face[2] as Vec3, face[3] as Vec3, reference);
  }
  for (const edge of edges) {
    pushOrientedQuad(positions, normals, edge[0] as Vec3, edge[1] as Vec3, edge[2] as Vec3, edge[3] as Vec3, reference);
  }
  for (const corner of corners) {
    pushOrientedTriangle(positions, normals, corner[0] as Vec3, corner[1] as Vec3, corner[2] as Vec3, reference);
  }
  return buildGeometry(positions, normals);
}

/**
 * 构造单斜面楔形块（底面 XZ 居中；-Z 为高侧、+Z 为低侧）。
 *
 * @param size 底面 `[width, depth]`（cm，>0）。
 * @param height 高侧高度（cm，>0）。
 * @param frontHeight 低侧高度（cm，0 ≤ frontHeight < height）。
 * @returns 非索引 BufferGeometry（三角楔 8 面、梯形楔 12 面）。
 */
export function createWedgeGeometry(
  size: readonly [number, number],
  height: number,
  frontHeight: number,
): THREE.BufferGeometry {
  const hw = size[0] / 2;
  const hd = size[1] / 2;
  const hh = height / 2;
  const lowY = -hh + frontHeight;
  const b0: Vec3 = [-hw, -hh, hd];
  const b1: Vec3 = [hw, -hh, hd];
  const b2: Vec3 = [hw, -hh, -hd];
  const b3: Vec3 = [-hw, -hh, -hd];
  const t0: Vec3 = [-hw, lowY, hd];
  const t1: Vec3 = [hw, lowY, hd];
  const t2: Vec3 = [-hw, hh, -hd];
  const t3: Vec3 = [hw, hh, -hd];
  const reference: Vec3 = [
    (b0[0] + b1[0] + b2[0] + b3[0] + t0[0] + t1[0] + t2[0] + t3[0]) / 8,
    (b0[1] + b1[1] + b2[1] + b3[1] + t0[1] + t1[1] + t2[1] + t3[1]) / 8,
    (b0[2] + b1[2] + b2[2] + b3[2] + t0[2] + t1[2] + t2[2] + t3[2]) / 8,
  ];
  const faces: Vec3[][] = [
    [b0, b1, b2, b3],
    [b3, b2, t3, t2],
    [t0, t1, t3, t2],
    [b3, b0, t0, t2],
    [b1, b2, t3, t1],
  ];
  if (frontHeight > 0) {
    faces.push([b0, b1, t1, t0]);
  }
  const positions: number[] = [];
  const normals: number[] = [];
  for (const face of faces) {
    pushOrientedQuad(
      positions,
      normals,
      face[0] as Vec3,
      face[1] as Vec3,
      face[2] as Vec3,
      face[3] as Vec3,
      reference,
    );
  }
  return buildGeometry(positions, normals);
}

/** 胶囊体环（一个或多个同法线顶点；极点为单顶点）。 */
interface CapsuleRing {
  readonly points: readonly Vec3[];
  readonly normals: readonly Vec3[];
}

/** 连接两圈（或极点与圈）并推入三角形。 */
function stitchCapsuleRing(
  positions: number[],
  normals: number[],
  lower: CapsuleRing,
  upper: CapsuleRing,
  radialSegments: number,
): void {
  const lowerSingle = lower.points.length === 1;
  const upperSingle = upper.points.length === 1;
  for (let index = 0; index < radialSegments; index += 1) {
    const next = (index + 1) % radialSegments;
    if (lowerSingle && !upperSingle) {
      pushSmoothTriangle(
        positions,
        normals,
        lower.points[0] as Vec3,
        upper.points[index] as Vec3,
        upper.points[next] as Vec3,
        lower.normals[0] as Vec3,
        upper.normals[index] as Vec3,
        upper.normals[next] as Vec3,
      );
    } else if (!lowerSingle && upperSingle) {
      pushSmoothTriangle(
        positions,
        normals,
        lower.points[index] as Vec3,
        upper.points[0] as Vec3,
        lower.points[next] as Vec3,
        lower.normals[index] as Vec3,
        upper.normals[0] as Vec3,
        lower.normals[next] as Vec3,
      );
    } else if (!lowerSingle && !upperSingle) {
      pushSmoothTriangle(
        positions,
        normals,
        lower.points[index] as Vec3,
        upper.points[index] as Vec3,
        lower.points[next] as Vec3,
        lower.normals[index] as Vec3,
        upper.normals[index] as Vec3,
        lower.normals[next] as Vec3,
      );
      pushSmoothTriangle(
        positions,
        normals,
        lower.points[next] as Vec3,
        upper.points[index] as Vec3,
        upper.points[next] as Vec3,
        lower.normals[next] as Vec3,
        upper.normals[index] as Vec3,
        upper.normals[next] as Vec3,
      );
    }
  }
}

/** 构造圆环顶点与法线。 */
function capsuleRing(radius: number, y: number, theta: number, normal: Vec3): CapsuleRing {
  const point: Vec3 = [radius * Math.cos(theta), y, radius * Math.sin(theta)];
  return { points: [point], normals: [normal] };
}

/** 构造胶囊体一圈顶点。 */
function capsuleCircle(
  radius: number,
  y: number,
  thetaOffset: (theta: number) => Vec3,
  radialSegments: number,
): CapsuleRing {
  const points: Vec3[] = [];
  const normals: Vec3[] = [];
  for (let index = 0; index < radialSegments; index += 1) {
    const theta = (2 * Math.PI * index) / radialSegments;
    points.push([radius * Math.cos(theta), y, radius * Math.sin(theta)]);
    normals.push(thetaOffset(theta));
  }
  return { points, normals };
}

/**
 * 构造胶囊体几何（轴 = 局部 Y，中心在原点；length=0 时为球）。
 *
 * @param radius 半径（cm，>0）。
 * @param length 圆柱段长度（cm，≥0）。
 * @param radialSegments 圆周分段（3–96）。
 * @param capSegments 单侧半球纬度分段（2–32）。
 * @returns 索引化前的光滑法线 BufferGeometry。
 */
export function createCapsuleGeometry(
  radius: number,
  length: number,
  radialSegments: number,
  capSegments: number,
): THREE.BufferGeometry {
  const halfLength = length / 2;
  const rings: CapsuleRing[] = [];
  // 底极点（y 最低）。
  rings.push(capsuleRing(0, -halfLength - radius, 0, [0, -1, 0]));
  // 下半球：从极点附近向赤道逐个升环。
  for (let step = 1; step <= capSegments - 1; step += 1) {
    const phi = Math.PI - (step * Math.PI) / (2 * capSegments);
    const y = -halfLength + radius * Math.cos(phi);
    const ringRadius = radius * Math.sin(phi);
    rings.push(
      capsuleCircle(ringRadius, y, (theta) => [
        Math.sin(phi) * Math.cos(theta),
        Math.cos(phi),
        Math.sin(phi) * Math.sin(theta),
      ], radialSegments),
    );
  }
  // 下赤道（与圆柱段相接）。
  rings.push(
    capsuleCircle(radius, -halfLength, (theta) => [Math.cos(theta), 0, Math.sin(theta)], radialSegments),
  );
  if (length > 0) {
    rings.push(
      capsuleCircle(radius, halfLength, (theta) => [Math.cos(theta), 0, Math.sin(theta)], radialSegments),
    );
  }
  // 上半球。
  for (let step = 1; step <= capSegments - 1; step += 1) {
    const phi = (step * Math.PI) / (2 * capSegments);
    const y = halfLength + radius * Math.cos(phi);
    const ringRadius = radius * Math.sin(phi);
    rings.push(
      capsuleCircle(ringRadius, y, (theta) => [
        Math.sin(phi) * Math.cos(theta),
        Math.cos(phi),
        Math.sin(phi) * Math.sin(theta),
      ], radialSegments),
    );
  }
  // 顶极点。
  rings.push(capsuleRing(0, halfLength + radius, 0, [0, 1, 0]));
  const positions: number[] = [];
  const normals: number[] = [];
  for (let index = 0; index < rings.length - 1; index += 1) {
    stitchCapsuleRing(
      positions,
      normals,
      rings[index] as CapsuleRing,
      rings[index + 1] as CapsuleRing,
      radialSegments,
    );
  }
  return buildGeometry(positions, normals);
}

/**
 * 构造空心管几何（轴 = 局部 Y；内外壁 + 上下环形端面）。
 *
 * @param outerRadius 外半径（cm，>0）。
 * @param innerRadius 内半径（cm，>0 且 < outerRadius）。
 * @param height 高度（cm，>0）。
 * @param segments 圆周分段（3–96）。
 * @returns 非索引 BufferGeometry（8×segments 个三角形）。
 */
export function createTubeGeometry(
  outerRadius: number,
  innerRadius: number,
  height: number,
  segments: number,
): THREE.BufferGeometry {
  const half = height / 2;
  const positions: number[] = [];
  const normals: number[] = [];
  for (let index = 0; index < segments; index += 1) {
    const next = (index + 1) % segments;
    const theta = (2 * Math.PI * index) / segments;
    const thetaNext = (2 * Math.PI * next) / segments;
    const cos = Math.cos(theta);
    const sin = Math.sin(theta);
    const cosNext = Math.cos(thetaNext);
    const sinNext = Math.sin(thetaNext);
    const ob: Vec3 = [outerRadius * cos, -half, outerRadius * sin];
    const ot: Vec3 = [outerRadius * cos, half, outerRadius * sin];
    const obNext: Vec3 = [outerRadius * cosNext, -half, outerRadius * sinNext];
    const otNext: Vec3 = [outerRadius * cosNext, half, outerRadius * sinNext];
    const ib: Vec3 = [innerRadius * cos, -half, innerRadius * sin];
    const it: Vec3 = [innerRadius * cos, half, innerRadius * sin];
    const ibNext: Vec3 = [innerRadius * cosNext, -half, innerRadius * sinNext];
    const itNext: Vec3 = [innerRadius * cosNext, half, innerRadius * sinNext];
    const outward: Vec3 = [cos, 0, sin];
    const outwardNext: Vec3 = [cosNext, 0, sinNext];
    const inward: Vec3 = [-cos, 0, -sin];
    const inwardNext: Vec3 = [-cosNext, 0, -sinNext];
    // 外壁。
    pushSmoothTriangle(positions, normals, ob, ot, obNext, outward, outward, outwardNext);
    pushSmoothTriangle(positions, normals, obNext, ot, otNext, outwardNext, outward, outwardNext);
    // 内壁。
    pushSmoothTriangle(positions, normals, ib, ibNext, it, inward, inwardNext, inward);
    pushSmoothTriangle(positions, normals, ibNext, itNext, it, inwardNext, inwardNext, inward);
    // 顶环（+Y）。
    const up: Vec3 = [0, 1, 0];
    pushSmoothTriangle(positions, normals, ot, it, otNext, up, up, up);
    pushSmoothTriangle(positions, normals, otNext, it, itNext, up, up, up);
    // 底环（-Y）。
    const down: Vec3 = [0, -1, 0];
    pushSmoothTriangle(positions, normals, ob, obNext, ib, down, down, down);
    pushSmoothTriangle(positions, normals, obNext, ibNext, ib, down, down, down);
  }
  return buildGeometry(positions, normals);
}

/**
 * 构造轮廓板几何（局部 XY 轮廓 + 孔洞，沿 +Z 居中成体）。
 *
 * @param points 外轮廓点列（已校验，不含闭合重复点）。
 * @param holes 孔洞点列（已校验）。
 * @param thickness 厚度（cm，>0）。
 * @returns 非索引 BufferGeometry；上下盖平面耳切，侧壁按轮廓边逐段生成。
 */
export function createPlateGeometry(
  points: readonly Vec2[],
  holes: readonly (readonly Vec2[])[],
  thickness: number,
): THREE.BufferGeometry {
  const triangles = triangulatePlate(points, holes);
  const flat: Vec2[] = [...points, ...holes.flatMap((hole) => hole)];
  const half = thickness / 2;
  const positions: number[] = [];
  const normals: number[] = [];
  const front: Vec3 = [0, 0, 1];
  const back: Vec3 = [0, 0, -1];
  const topAt = (index: number): Vec3 => {
    const point = flat[index] as Vec2;
    return [point[0], point[1], half];
  };
  const bottomAt = (index: number): Vec3 => {
    const point = flat[index] as Vec2;
    return [point[0], point[1], -half];
  };
  for (let index = 0; index < triangles.length; index += 3) {
    const a = triangles[index] as number;
    const b = triangles[index + 1] as number;
    const c = triangles[index + 2] as number;
    pushSmoothTriangle(positions, normals, topAt(a), topAt(b), topAt(c), front, front, front);
    pushSmoothTriangle(positions, normals, bottomAt(a), bottomAt(c), bottomAt(b), back, back, back);
  }
  const contours: readonly (readonly Vec2[])[] = [points, ...holes];
  for (let contourIndex = 0; contourIndex < contours.length; contourIndex += 1) {
    const contour = contours[contourIndex] as readonly Vec2[];
    const isHole = contourIndex > 0;
    let area = 0;
    for (let index = 0; index < contour.length; index += 1) {
      const a = contour[index] as Vec2;
      const b = contour[(index + 1) % contour.length] as Vec2;
      area += a[0] * b[1] - b[0] * a[1];
    }
    const orientation = area >= 0 ? 1 : -1;
    for (let index = 0; index < contour.length; index += 1) {
      const a = contour[index] as Vec2;
      const b = contour[(index + 1) % contour.length] as Vec2;
      const dx = b[0] - a[0];
      const dy = b[1] - a[1];
      const length = Math.hypot(dx, dy);
      const sign = isHole ? -orientation : orientation;
      const normal: Vec3 = [(sign * dy) / length, (-sign * dx) / length, 0];
      const aTop: Vec3 = [a[0], a[1], half];
      const bTop: Vec3 = [b[0], b[1], half];
      const aBottom: Vec3 = [a[0], a[1], -half];
      const bBottom: Vec3 = [b[0], b[1], -half];
      pushSmoothTriangle(positions, normals, aTop, bTop, bBottom, normal, normal, normal);
      pushSmoothTriangle(positions, normals, aTop, bBottom, aBottom, normal, normal, normal);
    }
  }
  return buildGeometry(positions, normals);
}
