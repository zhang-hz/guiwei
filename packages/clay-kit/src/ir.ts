/**
 * Clay IR canonical JSON、几何统计与预算检查。
 *
 * 职责：
 * - `canonicalJson()` / `quantize4()`：确定性 JSON（键排序、数字量化 4 位小数、无空白）；
 * - `computeStats()` / `nodeTriangleCount()`：遍历统计节点/部件/三角面/深度/AABB/颜色；
 * - `checkBudgets()`：节点/部件/深度/三角面/序列化体积硬预算。
 *
 * 规范化、默认值与 `hashIR` 在 `normalize.ts`；本文件不依赖它，避免循环依赖。
 *
 * 权威文档：`docs/progress/ai-clay-codegen/implementation/02-data-and-api.md`、
 * `docs/progress/ai-clay-codegen/full-design/04-data-contracts.md` §3–§4。
 *
 * 约束：纯 TypeScript，无 Node API/无随机/无时间；数字量化规则与 IR schema 一致，
 * 三角面公式与渲染端实现同源（见 `types.ts#boxTriangleCount` 及 README 速查表）。
 */
import { isPlainObject } from './json.js';
import {
  boxTriangleCount,
  cableTriangleCount,
  capsuleTriangleCount,
  circleTriangleCount,
  CLAY_LIMITS,
  coilTriangleCount,
  frameTriangleCount,
  plateTriangleCount,
  sphereTriangleCount,
  strapTriangleCount,
  tubeTriangleCount,
  wedgeTriangleCount,
} from './types.js';
import type {
  ClayIR,
  ClayNode,
  ClayTransform,
  HexColor,
  Vec3,
} from './types.js';

/** IR 规范化/校验错误（`path` 供编译器映射 issue）。 */
export class ClayIRInvalidError extends Error {
  /** 出错字段路径（如 `root.children[0].size`）。 */
  public readonly path: string;

  public constructor(path: string, message: string) {
    super(message);
    this.name = 'ClayIRInvalidError';
    this.path = path;
  }
}

/** IR 数字量化位数（1e-4）。 */
const QUANT = 10_000;

/**
 * 量化到 4 位小数；`-0` 归零。
 *
 * @param value 有限数字。
 * @returns 量化后的数字。
 */
export function quantize4(value: number): number {
  const rounded = Math.round(value * QUANT) / QUANT;
  return Object.is(rounded, -0) ? 0 : rounded;
}

/**
 * 确定性 JSON 序列化（canonical JSON）。
 *
 * 规则：对象键按 UTF-16 code unit 升序；数组保持顺序；数字量化 4 位小数（`-0`→`0`）；
 * 字符串按 JSON.stringify；拒绝 `undefined`/函数/Symbol/BigInt/非有限数。
 *
 * @param value 任意 JSON 兼容值。
 * @returns 无空白的 canonical JSON 文本。
 */
export function canonicalJson(value: unknown): string {
  const visit = (node: unknown, path: string): string => {
    if (node === null || typeof node === 'boolean' || typeof node === 'string') {
      return JSON.stringify(node);
    }
    if (typeof node === 'number') {
      if (!Number.isFinite(node)) {
        throw new ClayIRInvalidError(path, `数字必须有限：${String(node)}`);
      }
      const quantized = quantize4(node);
      return quantized === 0 ? '0' : JSON.stringify(quantized);
    }
    if (Array.isArray(node)) {
      return `[${node.map((item, index) => visit(item, `${path}[${index}]`)).join(',')}]`;
    }
    if (isPlainObject(node)) {
      const keys = Object.keys(node).sort();
      const entries: string[] = [];
      for (const key of keys) {
        const item = node[key];
        if (item === undefined) {
          throw new ClayIRInvalidError(`${path}.${key}`, 'canonical JSON 不允许 undefined');
        }
        entries.push(`${JSON.stringify(key)}:${visit(item, `${path}.${key}`)}`);
      }
      return `{${entries.join(',')}}`;
    }
    throw new ClayIRInvalidError(path, `不可序列化的值：${typeof node}`);
  };
  return visit(value, '$');
}

/** 轴对齐包围盒。 */
export interface ClayBounds {
  readonly min: Vec3;
  readonly max: Vec3;
  readonly size: Vec3;
}

/** 遍历统计结果。 */
export interface ClayStats {
  /** 节点数（含 group）。 */
  readonly nodes: number;
  /** 部件数（非 group）。 */
  readonly parts: number;
  /** 三角面数（按组件分段公式）。 */
  readonly triangles: number;
  /** 最大装配深度（root = 0）。 */
  readonly maxDepth: number;
  /** 世界坐标 AABB。 */
  readonly bounds: ClayBounds;
  /** 去重后的材质颜色（小写 hex，升序）。 */
  readonly colors: readonly HexColor[];
}

/** 3x4 仿射矩阵（行主序：r00 r01 r02 tx / r10 r11 r12 ty / r20 r21 r22 tz）。 */
type Mat3x4 = readonly [
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
];

/** 单位矩阵。 */
const IDENTITY: Mat3x4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];

/** 由旋转矩阵列乘缩放入 3x4。 */
function composeTransform(transform: ClayTransform): Mat3x4 {
  const [rx, ry, rz] = transform.rotation;
  const [sx, sy, sz] = transform.scale;
  const cx = Math.cos(rx);
  const sxr = Math.sin(rx);
  const cy = Math.cos(ry);
  const syr = Math.sin(ry);
  const cz = Math.cos(rz);
  const szr = Math.sin(rz);
  // R = Rz · Ry · Rx（three Euler 'XYZ' 语义）。
  const rx00 = cy * cz;
  const rx01 = -cy * szr;
  const rx02 = syr;
  const rx10 = cx * szr + cz * sxr * syr;
  const rx11 = cx * cz - sxr * syr * szr;
  const rx12 = -cy * sxr;
  const rx20 = sxr * szr - cx * cz * syr;
  const rx21 = cz * sxr + cx * syr * szr;
  const rx22 = cx * cy;
  return [
    rx00 * sx,
    rx01 * sy,
    rx02 * sz,
    transform.position[0],
    rx10 * sx,
    rx11 * sy,
    rx12 * sz,
    transform.position[1],
    rx20 * sx,
    rx21 * sy,
    rx22 * sz,
    transform.position[2],
  ];
}

/** parent · local。 */
function multiply(parent: Mat3x4, local: Mat3x4): Mat3x4 {
  const out: number[] = [];
  for (let row = 0; row < 3; row += 1) {
    const a = parent[row * 4] as number;
    const b = parent[row * 4 + 1] as number;
    const c = parent[row * 4 + 2] as number;
    const d = parent[row * 4 + 3] as number;
    for (let column = 0; column < 3; column += 1) {
      out.push(a * (local[column] as number) + b * (local[4 + column] as number) + c * (local[8 + column] as number));
    }
    out.push(
      a * (local[3] as number) + b * (local[7] as number) + c * (local[11] as number) + d,
    );
  }
  return out as unknown as Mat3x4;
}

/** 应用矩阵到点。 */
function applyMatrix(matrix: Mat3x4, point: Vec3): Vec3 {
  const [x, y, z] = point;
  return [
    (matrix[0] as number) * x + (matrix[1] as number) * y + (matrix[2] as number) * z + (matrix[3] as number),
    (matrix[4] as number) * x + (matrix[5] as number) * y + (matrix[6] as number) * z + (matrix[7] as number),
    (matrix[8] as number) * x + (matrix[9] as number) * y + (matrix[10] as number) * z + (matrix[11] as number),
  ];
}

/**
 * 折线中心线包络：点 AABB 三轴各外扩 margin。
 *
 * @remarks 截面（圆/矩形）在任意朝向下都落在以中心线为轴、半径等于截面外接圆半径的
 * 包络内；用作保守 AABB，避免逐段构造几何。
 *
 * @param points 中心线点列。
 * @param margin 截面外接圆半径（cm）。
 * @returns 局部 AABB。
 */
function pathBounds(points: readonly Vec3[], margin: number): { readonly min: Vec3; readonly max: Vec3 } {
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

/** 组件的局部轴对齐包围盒（组件的 transform 之外）。 */
function localBounds(node: ClayNode): { readonly min: Vec3; readonly max: Vec3 } {
  switch (node.kind) {
    case 'group':
      return { min: [0, 0, 0], max: [0, 0, 0] };
    case 'box': {
      const [w, h, d] = node.size;
      return { min: [-w / 2, -h / 2, -d / 2], max: [w / 2, h / 2, d / 2] };
    }
    case 'cylinder': {
      const radius = Math.max(node.radius, node.radiusTop);
      return { min: [-radius, -node.height / 2, -radius], max: [radius, node.height / 2, radius] };
    }
    case 'sphere': {
      const thetaEnd = node.thetaStart + node.thetaLength;
      const radial = thetaEnd >= Math.PI / 2 - 1e-9 && node.thetaStart <= Math.PI / 2 + 1e-9
        ? node.radius
        : Math.max(Math.sin(node.thetaStart), Math.sin(thetaEnd)) * node.radius;
      return {
        min: [-radial, node.radius * Math.cos(thetaEnd), -radial],
        max: [radial, node.radius * Math.cos(node.thetaStart), radial],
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
      const steps = 32;
      let minX = Number.POSITIVE_INFINITY;
      let maxX = Number.NEGATIVE_INFINITY;
      let minY = Number.POSITIVE_INFINITY;
      let maxY = Number.NEGATIVE_INFINITY;
      for (let index = 0; index <= steps; index += 1) {
        const angle = (node.arc * index) / steps;
        const centerX = node.radius * Math.cos(angle);
        const centerY = node.radius * Math.sin(angle);
        minX = Math.min(minX, centerX - node.tube);
        maxX = Math.max(maxX, centerX + node.tube);
        minY = Math.min(minY, centerY - node.tube);
        maxY = Math.max(maxY, centerY + node.tube);
      }
      return { min: [minX, minY, -node.tube], max: [maxX, maxY, node.tube] };
    }
    case 'circle':
      return { min: [-node.radius, -node.radius, 0], max: [node.radius, node.radius, 0] };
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
      return {
        min: [minX, minY, -node.thickness / 2],
        max: [maxX, maxY, node.thickness / 2],
      };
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
    case 'tube':
      return {
        min: [-node.outerRadius, -node.height / 2, -node.outerRadius],
        max: [node.outerRadius, node.height / 2, node.outerRadius],
      };
    case 'cable':
      return pathBounds(node.points, node.radius);
    case 'strap':
      return pathBounds(node.points, Math.hypot(node.width / 2, node.thickness / 2));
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
  }
}

/** 单节点三角面数（与渲染端几何一致）。 */
export function nodeTriangleCount(node: ClayNode): number {
  switch (node.kind) {
    case 'group':
      return 0;
    case 'box':
      return boxTriangleCount(node.smoothness, node.radius, node.chamfer);
    case 'cylinder':
      return 4 * node.segments;
    case 'sphere':
      return sphereTriangleCount(node.widthSegments, node.heightSegments, node.thetaStart, node.thetaLength);
    case 'lathe':
      return (node.points.length - 1) * node.segments * 2;
    case 'torus':
      return node.radialSegments * node.tubularSegments * 2;
    case 'circle':
      return circleTriangleCount(node.segments, node.innerRadius);
    case 'plate':
      return plateTriangleCount(node.points.length, node.holes.map((hole) => hole.length));
    case 'wedge':
      return wedgeTriangleCount(node.frontHeight);
    case 'capsule':
      return capsuleTriangleCount(node.radialSegments, node.capSegments, node.length);
    case 'tube':
      return tubeTriangleCount(node.segments);
    case 'cable':
      return cableTriangleCount(node.points.length, node.radialSegments, node.cap, node.capSegments);
    case 'strap':
      return strapTriangleCount(node.points.length, node.cap);
    case 'frame':
      return frameTriangleCount(node.cornerSegments);
    case 'coil':
      return coilTriangleCount(
        node.turns,
        node.segmentsPerTurn,
        node.radialSegments,
        node.cap,
        node.capSegments,
      );
  }
}

/**
 * 遍历 IR/节点树，统计预算与几何指标。
 *
 * @param input 完整 IR 或根节点。
 * @returns {@link ClayStats}。
 */
export function computeStats(input: ClayIR | ClayNode): ClayStats {
  const root = 'root' in input ? input.root : input;
  let nodes = 0;
  let parts = 0;
  let triangles = 0;
  let maxDepth = 0;
  const colors = new Set<HexColor>();
  const min: [number, number, number] = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY];
  const max: [number, number, number] = [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY];

  const expand = (point: Vec3): void => {
    for (let axis = 0; axis < 3; axis += 1) {
      min[axis] = Math.min(min[axis] as number, point[axis] as number);
      max[axis] = Math.max(max[axis] as number, point[axis] as number);
    }
  };

  const visit = (node: ClayNode, parentMatrix: Mat3x4, depth: number): void => {
    nodes += 1;
    maxDepth = Math.max(maxDepth, depth);
    const world = multiply(parentMatrix, composeTransform(node.transform));
    if (node.kind === 'group') {
      for (const child of node.children) {
        visit(child, world, depth + 1);
      }
      return;
    }
    parts += 1;
    triangles += nodeTriangleCount(node);
    colors.add(node.material.color);
    const bounds = localBounds(node);
    for (const x of [bounds.min[0], bounds.max[0]]) {
      for (const y of [bounds.min[1], bounds.max[1]]) {
        for (const z of [bounds.min[2], bounds.max[2]]) {
          expand(applyMatrix(world, [x, y, z]));
        }
      }
    }
  };

  visit(root, IDENTITY, 0);
  const size: Vec3 = [max[0] - min[0], max[1] - min[1], max[2] - min[2]];
  return {
    nodes,
    parts,
    triangles,
    maxDepth,
    bounds: {
      min: [quantize4(min[0]), quantize4(min[1]), quantize4(min[2])],
      max: [quantize4(max[0]), quantize4(max[1]), quantize4(max[2])],
      size: [quantize4(size[0]), quantize4(size[1]), quantize4(size[2])],
    },
    colors: [...colors].sort(),
  };
}

/** 预算检查结果。 */
export interface ClayBudgetIssue {
  /** issue code（编译器映射到 05 章 error code）。 */
  readonly code: string;
  /** 字段路径。 */
  readonly path: string;
  /** 中文说明。 */
  readonly message: string;
}

/**
 * 检查硬预算（节点/部件/深度/三角面/IR 体积）。
 *
 * @param ir 完整 IR。
 * @returns 违规列表；空数组表示通过。
 */
export function checkBudgets(ir: ClayIR): ClayBudgetIssue[] {
  const stats = computeStats(ir);
  const issues: ClayBudgetIssue[] = [];
  if (stats.nodes > CLAY_LIMITS.maxNodes) {
    issues.push({
      code: 'CLAY_BUDGET_NODES',
      path: 'root',
      message: `节点数 ${stats.nodes} 超过 ${CLAY_LIMITS.maxNodes}`,
    });
  }
  if (stats.parts > CLAY_LIMITS.maxParts) {
    issues.push({
      code: 'CLAY_BUDGET_PARTS',
      path: 'root',
      message: `部件数 ${stats.parts} 超过 ${CLAY_LIMITS.maxParts}`,
    });
  }
  if (stats.maxDepth > CLAY_LIMITS.maxDepth) {
    issues.push({
      code: 'CLAY_BUDGET_DEPTH',
      path: 'root',
      message: `装配深度 ${stats.maxDepth} 超过 ${CLAY_LIMITS.maxDepth}`,
    });
  }
  if (stats.triangles > CLAY_LIMITS.maxTriangles) {
    issues.push({
      code: 'CLAY_BUDGET_TRIANGLES',
      path: 'root',
      message: `三角面 ${stats.triangles} 超过 ${CLAY_LIMITS.maxTriangles}`,
    });
  }
  const bytes = utf8ByteLength(canonicalJson(ir));
  if (bytes > CLAY_LIMITS.irBytes) {
    issues.push({
      code: 'CLAY_IR_TOO_LARGE',
      path: 'root',
      message: `IR canonical JSON ${bytes} 字节超过 ${CLAY_LIMITS.irBytes}`,
    });
  }
  return issues;
}

/** UTF-8 字节长度（不分配大数组）。 */
function utf8ByteLength(text: string): number {
  let bytes = 0;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.codePointAt(index);
    if (code === undefined) {
      continue;
    }
    if (code > 0xffff) {
      index += 1;
      bytes += 4;
    } else if (code <= 0x7f) {
      bytes += 1;
    } else if (code <= 0x7ff) {
      bytes += 2;
    } else {
      bytes += 3;
    }
  }
  return bytes;
}
