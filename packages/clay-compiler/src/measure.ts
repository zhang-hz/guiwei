/**
 * IR 几何测量（不依赖 three）：局部/世界 AABB、包围盒、三角面估算、部件集合。
 *
 * 用途：归一化后的 recenter、硬门禁（体积/薄片/接触/遮挡/尺寸）、统计与 IR 字节预算。
 *
 * 近似与口径（实现级取舍，写入 03 文档 §5）：
 * - 世界 AABB = 变换局部 AABB 的 8 个角点后取 min/max，**旋转下为保守包络**（略大于真实 AABB，允许互插不受影响）；
 * - `lathe` 用回转包络近似：x/z 半径取 profile 最大半径，y 取 profile y 范围；不做分段采样；
 * - `torus` 用整环包络（x/y=radius+tube，z=tube）；`arc<2π` 仍按整环包络（保守）；
 * - `cable`/`coil` 用中心线点包络三轴外扩管半径；`strap` 外扩截面外接圆半径；`frame` 用外轮廓矩形；
 * - 三角面为**估算值**（与 `kit-design.md` §3 速查表对齐，用于预算门禁）；渲染器实测值由 06 章回填校准。
 */
import {
  cableTriangleCount,
  capsuleTriangleCount,
  circleTriangleCount,
  coilTriangleCount,
  frameTriangleCount,
  plateTriangleCount,
  sphereTriangleCount,
  strapTriangleCount,
  tubeTriangleCount,
  wedgeTriangleCount,
} from '@guiwei/clay-kit';

import type { ClayNode, ClayScene, ClayTransform, Vec3 } from './types.js';

/** 局部 AABB（cm，节点局部坐标）。 */
export interface LocalAabb {
  readonly min: Vec3;
  readonly max: Vec3;
}

/** 部件测量结果。 */
export interface PartMeasure {
  /** IR 路径（`root.children[0]…`）。 */
  readonly path: string;
  readonly node: ClayNode;
  readonly kind: ClayNode['kind'];
  readonly color: string;
  /** 世界 AABB（变换后角点包络）。 */
  readonly worldMin: Vec3;
  readonly worldMax: Vec3;
  /** 局部 AABB（未旋转，用于薄片/装饰判定）。 */
  readonly localDims: Vec3;
  readonly triangles: number;
}

/** 场景测量结果。 */
export interface SceneMeasurement {
  readonly nodes: number;
  readonly depth: number;
  readonly parts: readonly PartMeasure[];
  readonly triangles: number;
  readonly bbox: LocalAabb;
}

/** 4×4 矩阵（行主序）。 */
type Mat4 = readonly number[];

/** 单位矩阵。 */
function identity(): number[] {
  return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
}

/** 矩阵乘法（行主序 a·b）。 */
function multiply(a: Mat4, b: Mat4): number[] {
  const out = Array.from({ length: 16 }, () => 0);
  for (let row = 0; row < 4; row += 1) {
    for (let col = 0; col < 4; col += 1) {
      let sum = 0;
      for (let k = 0; k < 4; k += 1) {
        sum += (a[row * 4 + k] as number) * (b[k * 4 + col] as number);
      }
      out[row * 4 + col] = sum;
    }
  }
  return out;
}

/**
 * 由 T·R·S 构造矩阵；R = Rx·Ry·Rz（与 three.js Euler 'XYZ' 的矩阵语义一致，列向量约定）。
 *
 * @param transform IR 变换（可为空）。
 * @returns 4×4 行主序矩阵。
 */
export function matrixFromTransform(transform: ClayTransform | undefined): number[] {
  const position = transform?.position ?? [0, 0, 0];
  const rotation = transform?.rotation ?? [0, 0, 0];
  const scale = transform?.scale ?? [1, 1, 1];
  const [rx, ry, rz] = rotation;
  const cx = Math.cos(rx);
  const sx = Math.sin(rx);
  const cy = Math.cos(ry);
  const sy = Math.sin(ry);
  const cz = Math.cos(rz);
  const sz = Math.sin(rz);
  // Rx
  const mRx: Mat4 = [1, 0, 0, 0, 0, cx, -sx, 0, 0, sx, cx, 0, 0, 0, 0, 1];
  // Ry
  const mRy: Mat4 = [cy, 0, sy, 0, 0, 1, 0, 0, -sy, 0, cy, 0, 0, 0, 0, 1];
  // Rz
  const mRz: Mat4 = [cz, -sz, 0, 0, sz, cz, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const rotationMatrix = multiply(multiply(mRx, mRy), mRz);
  const m: number[] = rotationMatrix.slice();
  // 缩放列
  for (let row = 0; row < 3; row += 1) {
    m[row * 4 + 0] = (m[row * 4 + 0] as number) * scale[0];
    m[row * 4 + 1] = (m[row * 4 + 1] as number) * scale[1];
    m[row * 4 + 2] = (m[row * 4 + 2] as number) * scale[2];
  }
  m[3] = position[0];
  m[7] = position[1];
  m[11] = position[2];
  return m;
}

/** 变换一个点（行主序矩阵 × 列向量，w=1）。 */
function transformPoint(matrix: Mat4, point: Vec3): Vec3 {
  const [x, y, z] = point;
  return [
    (matrix[0] as number) * x + (matrix[1] as number) * y + (matrix[2] as number) * z + (matrix[3] as number),
    (matrix[4] as number) * x + (matrix[5] as number) * y + (matrix[6] as number) * z + (matrix[7] as number),
    (matrix[8] as number) * x + (matrix[9] as number) * y + (matrix[10] as number) * z + (matrix[11] as number),
  ];
}

/** 折线中心线 AABB：点包络三轴各外扩 margin（截面外接圆半径）。 */
function pathAabb(points: readonly Vec3[], margin: number): LocalAabb {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let minZ = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  let maxZ = Number.NEGATIVE_INFINITY;
  for (const [x, y, z] of points) {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    minZ = Math.min(minZ, z);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
    maxZ = Math.max(maxZ, z);
  }
  return {
    min: [minX - margin, minY - margin, minZ - margin],
    max: [maxX + margin, maxY + margin, maxZ + margin],
  };
}

/** 计算节点局部 AABB（group 返回 null）。 */
export function localAabbOf(node: ClayNode): LocalAabb | null {
  switch (node.kind) {
    case 'group':
      return null;
    case 'box': {
      const [w, h, d] = node.size;
      return { min: [-w / 2, -h / 2, -d / 2], max: [w / 2, h / 2, d / 2] };
    }
    case 'cylinder': {
      const radius = Math.max(node.radius ?? 0, node.radiusTop ?? node.radius ?? 0);
      const height = node.height;
      return { min: [-radius, -height / 2, -radius], max: [radius, height / 2, radius] };
    }
    case 'sphere': {
      const thetaStart = node.thetaStart ?? 0;
      const thetaLength = node.thetaLength ?? Math.PI;
      const thetaEnd = thetaStart + thetaLength;
      const radial =
        thetaEnd >= Math.PI / 2 - 1e-9 && thetaStart <= Math.PI / 2 + 1e-9
          ? node.radius
          : Math.max(Math.sin(thetaStart), Math.sin(thetaEnd)) * node.radius;
      return {
        min: [-radial, node.radius * Math.cos(thetaEnd), -radial],
        max: [radial, node.radius * Math.cos(thetaStart), radial],
      };
    }
    case 'lathe': {
      let maxRadius = 0;
      let minY = Number.POSITIVE_INFINITY;
      let maxY = Number.NEGATIVE_INFINITY;
      for (const [radius, y] of node.points) {
        maxRadius = Math.max(maxRadius, radius);
        minY = Math.min(minY, y);
        maxY = Math.max(maxY, y);
      }
      return { min: [-maxRadius, minY, -maxRadius], max: [maxRadius, maxY, maxRadius] };
    }
    case 'torus': {
      const radius = node.radius ?? 0;
      const tube = node.tube ?? 0;
      const outer = radius + tube;
      return { min: [-outer, -outer, -tube], max: [outer, outer, tube] };
    }
    case 'circle': {
      const r = node.radius ?? 0;
      return { min: [-r, -r, 0], max: [r, r, 0] };
    }
    case 'plate': {
      let minX = Number.POSITIVE_INFINITY;
      let maxX = Number.NEGATIVE_INFINITY;
      let minY = Number.POSITIVE_INFINITY;
      let maxY = Number.NEGATIVE_INFINITY;
      for (const [x, y] of node.points) {
        minX = Math.min(minX, x);
        maxX = Math.max(maxX, x);
        minY = Math.min(minY, y);
        maxY = Math.max(maxY, y);
      }
      return { min: [minX, minY, -node.thickness / 2], max: [maxX, maxY, node.thickness / 2] };
    }
    case 'wedge': {
      const [width, depth] = node.size;
      return {
        min: [-width / 2, -node.height / 2, -depth / 2],
        max: [width / 2, node.height / 2, depth / 2],
      };
    }
    case 'capsule': {
      const half = node.length / 2 + node.radius;
      return { min: [-node.radius, -half, -node.radius], max: [node.radius, half, node.radius] };
    }
    case 'tube': {
      const r = node.outerRadius;
      return { min: [-r, -node.height / 2, -r], max: [r, node.height / 2, r] };
    }
    case 'cable':
      return pathAabb(node.points, node.radius);
    case 'strap':
      return pathAabb(node.points, Math.hypot(node.width / 2, node.thickness / 2));
    case 'frame':
      return {
        min: [-node.width / 2, -node.height / 2, -node.depth / 2],
        max: [node.width / 2, node.height / 2, node.depth / 2],
      };
    case 'coil': {
      const halfHeight = (node.turns * node.pitch) / 2;
      const outer = node.radius + node.wireRadius;
      return {
        min: [-outer, -halfHeight - node.wireRadius, -outer],
        max: [outer, halfHeight + node.wireRadius, outer],
      };
    }
    default:
      return null;
  }
}

/** 估算节点三角面数（保守近似；用于预算门禁）。 */
export function estimateTriangles(node: ClayNode): number {
  switch (node.kind) {
    case 'group':
      return 0;
    case 'box': {
      const radius = node.radius ?? 0;
      if (radius <= 0) {
        return (node.chamfer ?? 0) > 0 ? 44 : 12;
      }
      const smoothness = Math.min(6, Math.max(1, node.smoothness ?? 3));
      // 基准：smoothness=3 → 1004（RoundedBox 等价实现实测，kit-design §3.8）。
      const factor = (2 * smoothness + 1) / 7;
      return Math.round(1004 * factor * factor);
    }
    case 'cylinder':
      return 4 * (node.segments ?? 24);
    case 'sphere': {
      const width = node.widthSegments ?? 20;
      const height = node.heightSegments ?? 16;
      return sphereTriangleCount(width, height, node.thetaStart ?? 0, node.thetaLength ?? Math.PI);
    }
    case 'lathe':
      return Math.max(2 * (node.segments ?? 28), (node.points.length - 1) * (node.segments ?? 28) * 2);
    case 'torus':
      return (node.radialSegments ?? 8) * (node.tubularSegments ?? 24) * 2;
    case 'circle':
      return circleTriangleCount(node.segments ?? 24, node.innerRadius ?? 0);
    case 'plate':
      return plateTriangleCount(node.points.length, (node.holes ?? []).map((hole) => hole.length));
    case 'wedge':
      return wedgeTriangleCount(node.frontHeight ?? 0);
    case 'capsule':
      return capsuleTriangleCount(node.radialSegments ?? 24, node.capSegments ?? 8, node.length);
    case 'tube':
      return tubeTriangleCount(node.segments ?? 24);
    case 'cable':
      return cableTriangleCount(node.points.length, node.radialSegments ?? 12, node.cap ?? 'flat', node.capSegments ?? 4);
    case 'strap':
      return strapTriangleCount(node.points.length, node.cap ?? 'flat');
    case 'frame':
      return frameTriangleCount(node.cornerSegments ?? 6);
    case 'coil':
      return coilTriangleCount(
        node.turns,
        node.segmentsPerTurn ?? 16,
        node.radialSegments ?? 12,
        node.cap ?? 'flat',
        node.capSegments ?? 4,
      );
    default:
      return 0;
  }
}

/** 世界 AABB（角点包络）。 */
function worldAabb(matrix: Mat4, local: LocalAabb): { min: Vec3; max: Vec3 } {
  const corners: Vec3[] = [];
  for (const x of [local.min[0], local.max[0]]) {
    for (const y of [local.min[1], local.max[1]]) {
      for (const z of [local.min[2], local.max[2]]) {
        corners.push(transformPoint(matrix, [x, y, z]));
      }
    }
  }
  const min: Vec3 = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY];
  const max: Vec3 = [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY];
  for (const corner of corners) {
    for (let axis = 0; axis < 3; axis += 1) {
      min[axis] = Math.min(min[axis] as number, corner[axis] as number);
      max[axis] = Math.max(max[axis] as number, corner[axis] as number);
    }
  }
  return { min, max };
}

/** 遍历测量整个场景。 */
export function measureScene(scene: ClayScene): SceneMeasurement {
  const parts: PartMeasure[] = [];
  let nodes = 0;
  let depth = 0;
  const visit = (node: ClayNode, path: string, parentMatrix: Mat4, level: number): void => {
    nodes += 1;
    depth = Math.max(depth, level);
    const matrix = multiply(parentMatrix, matrixFromTransform(node.transform));
    if (node.kind === 'group') {
      node.children.forEach((child, index) => {
        visit(child, `${path}.children[${index}]`, matrix, level + 1);
      });
      return;
    }
    const local = localAabbOf(node);
    if (local === null) {
      return;
    }
    const world = worldAabb(matrix, local);
    parts.push({
      path,
      node,
      kind: node.kind,
      color: node.material?.color ?? '#000000',
      worldMin: world.min,
      worldMax: world.max,
      localDims: [
        local.max[0] - local.min[0],
        local.max[1] - local.min[1],
        local.max[2] - local.min[2],
      ],
      triangles: estimateTriangles(node),
    });
  };
  visit(scene.root, 'root', identity(), 1);
  const bbox: { min: Vec3; max: Vec3 } = {
    min: [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY],
    max: [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY],
  };
  for (const part of parts) {
    for (let axis = 0; axis < 3; axis += 1) {
      bbox.min[axis] = Math.min(bbox.min[axis] as number, part.worldMin[axis] as number);
      bbox.max[axis] = Math.max(bbox.max[axis] as number, part.worldMax[axis] as number);
    }
  }
  if (parts.length === 0) {
    bbox.min = [0, 0, 0];
    bbox.max = [0, 0, 0];
  }
  const triangles = parts.reduce((sum, part) => sum + part.triangles, 0);
  return { nodes, depth, parts, triangles, bbox };
}

/** 两个 AABB 的最近距离（相交/包含为 0）。 */
export function aabbDistance(
  aMin: Vec3,
  aMax: Vec3,
  bMin: Vec3,
  bMax: Vec3,
): number {
  let squared = 0;
  for (let axis = 0; axis < 3; axis += 1) {
    const gap = Math.max(0, (aMin[axis] as number) - (bMax[axis] as number), (bMin[axis] as number) - (aMax[axis] as number));
    squared += gap * gap;
  }
  return Math.sqrt(squared);
}

/** 两 AABB 在指定轴的重叠长度。 */
export function axisOverlap(aMin: Vec3, aMax: Vec3, bMin: Vec3, bMax: Vec3, axis: number): number {
  return (
    Math.min(aMax[axis] as number, bMax[axis] as number) - Math.max(aMin[axis] as number, bMin[axis] as number)
  );
}

/** 判断 inner 是否被 outer 在逐轴上覆盖 ≥ratio（默认 0.98）。 */
export function isCoveredBy(
  innerMin: Vec3,
  innerMax: Vec3,
  outerMin: Vec3,
  outerMax: Vec3,
  ratio = 0.98,
): boolean {
  for (let axis = 0; axis < 3; axis += 1) {
    const span = (innerMax[axis] as number) - (innerMin[axis] as number);
    if (span <= 0) {
      continue;
    }
    const overlap = axisOverlap(innerMin, innerMax, outerMin, outerMax, axis);
    if (overlap / span < ratio) {
      return false;
    }
  }
  return true;
}

/** 点是否在 AABB 内（含边界；用于遮挡射线采样）。 */
export function pointInside(point: Vec3, min: Vec3, max: Vec3, margin = 0): boolean {
  for (let axis = 0; axis < 3; axis += 1) {
    if ((point[axis] as number) < (min[axis] as number) - margin || (point[axis] as number) > (max[axis] as number) + margin) {
      return false;
    }
  }
  return true;
}
