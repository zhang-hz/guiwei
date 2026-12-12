/**
 * 折线/螺旋类 Clay 几何：圆管（cable/coil）与矩形截面带（strap）。
 *
 * 职责：
 * - `createCableGeometry`：任意折线中心线 + 圆截面，平行传输帧避免扭转，flat/round/none 端帽；
 * - `createCoilGeometry`：沿 Y 轴的螺旋中心线 + 同口径圆管，y 居中、左右旋向；
 * - `createStrapGeometry`：折线中心线 + 矩形截面，宽度轴由切线与 `up` 投影确定。
 *
 * 边界：不做 IR 外壳/材质/变换处理（`ir.ts` 与 `buildScene.ts` 负责）；不创建材质/场景；
 * 不引入 CSG、外部几何库或随机数。低分段是显式风格参数，不是降级。
 *
 * 依赖方向：依赖 `three`（仅类型与几何容器）、`./ir.js` 类型与 `./meshBuilder.js`；
 * 不被 IR 解析层依赖。
 *
 * 关键不变量：
 * - 三角形数量与 `@guiwei/clay-kit` 的 `nodeTriangleCount` 完全一致：
 *   cable/coil = `spans × radialSegments × 2 + capTriangles`；strap = `8 × spans + (flat ? 4 : 0)`；
 * - 同一参数每次生成相同的顶点/索引顺序；
 * - 退化参数（重复点、零长度段、非正截面、up 与切线平行）显式抛错，不静默换轴。
 */

import * as THREE from "three";

import type { ClayCoilHandedness, ClayStrapCap, ClayTubeCap, Vec3 } from "./ir.js";
import { buildGeometry, pushSmoothTriangle } from "./meshBuilder.js";

/** 归一化/平行判定容差（cm 或无量纲）。 */
const EPS = 1e-9;
/** cable/strap 中心线点数上限（与 IR 契约一致）。 */
const MAX_PATH_POINTS = 32;
/** coil 中心线点数上限（含首尾；与 IR 契约一致）。 */
const MAX_COIL_POINTS = 512;
/** 圆管端帽枚举。 */
const TUBE_CAPS: readonly ClayTubeCap[] = ["flat", "round", "none"];
/** 矩形截面带端帽枚举。 */
const STRAP_CAPS: readonly ClayStrapCap[] = ["flat", "none"];
/** 螺旋旋向枚举。 */
const COIL_HANDEDNESS: readonly ClayCoilHandedness[] = ["right", "left"];

/** 三维可变向量（内部计算用）。 */
type MutableVec3 = [number, number, number];

/** 向量差。 */
function subtract(a: Vec3, b: Vec3): MutableVec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

/** 向量缩放。 */
function scaleVector(vector: Vec3, factor: number): MutableVec3 {
  return [vector[0] * factor, vector[1] * factor, vector[2] * factor];
}

/** `a + b × factor`。 */
function addScaled(a: Vec3, b: Vec3, factor: number): MutableVec3 {
  return [a[0] + b[0] * factor, a[1] + b[1] * factor, a[2] + b[2] * factor];
}

/** 点积。 */
function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

/** 叉积。 */
function cross(a: Vec3, b: Vec3): MutableVec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

/** 向量长度。 */
function lengthOf(vector: Vec3): number {
  return Math.hypot(vector[0], vector[1], vector[2]);
}

/** 单位化；零向量显式抛错（几何不允许退化方向）。 */
function normalize(vector: Vec3): Vec3 {
  const magnitude = lengthOf(vector);
  if (magnitude <= EPS) {
    throw new Error("几何参数退化：无法归一化零向量");
  }
  return [vector[0] / magnitude, vector[1] / magnitude, vector[2] / magnitude];
}

/** 读取有限数字。 */
function requireFinite(value: unknown, path: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`${path}: 必须是有限数字`);
  }
  return value;
}

/** 读取正数。 */
function requirePositive(value: unknown, path: string): number {
  const numeric = requireFinite(value, path);
  if (numeric <= 0) {
    throw new Error(`${path}: 必须是正数`);
  }
  return numeric;
}

/** 读取闭区间整数。 */
function requireIntegerInRange(value: unknown, path: string, min: number, max: number): number {
  const numeric = requireFinite(value, path);
  if (!Number.isInteger(numeric) || numeric < min || numeric > max) {
    throw new Error(`${path}: 必须是 ${min}–${max} 的整数`);
  }
  return numeric;
}

/** 读取字符串枚举。 */
function requireEnum<T extends string>(value: unknown, path: string, allowed: readonly T[]): T {
  if (typeof value !== "string" || !(allowed as readonly string[]).includes(value)) {
    throw new Error(`${path}: 必须是 ${allowed.join("/")}`);
  }
  return value as T;
}

/** 读取三维有限向量。 */
function requireVec3(value: unknown, path: string): Vec3 {
  if (
    !Array.isArray(value) ||
    value.length !== 3 ||
    !value.every((entry) => typeof entry === "number" && Number.isFinite(entry))
  ) {
    throw new Error(`${path}: 必须是有限 [x,y,z]`);
  }
  return [value[0] as number, value[1] as number, value[2] as number];
}

/**
 * 读取折线中心线（2–`maxPoints` 个有限 `[x,y,z]`；拒绝重复点/零长度段）。
 *
 * @param value 未信任字段。
 * @param path 字段路径。
 * @param maxPoints 点数上限。
 * @returns 拷贝后的点列。
 */
function requirePath(value: unknown, path: string, maxPoints: number): Vec3[] {
  if (!Array.isArray(value) || value.length < 2 || value.length > maxPoints) {
    throw new Error(`${path}: 必须是 2–${maxPoints} 个 [x,y,z]`);
  }
  const seen = new Set<string>();
  const points: Vec3[] = [];
  value.forEach((entry, index) => {
    const point = requireVec3(entry, `${path}[${index}]`);
    const key = `${point[0]},${point[1]},${point[2]}`;
    if (seen.has(key)) {
      throw new Error(`${path}[${index}]: 与前面的点重复（路径不允许重复点）`);
    }
    seen.add(key);
    const previous = points[index - 1];
    if (previous !== undefined && previous[0] === point[0] && previous[1] === point[1] && previous[2] === point[2]) {
      throw new Error(`${path}[${index - 1}] 到 ${path}[${index}]: 零长度段`);
    }
    points.push(point);
  });
  return points;
}

/**
 * 平滑折线切线：内点取相邻单位方向之和，端点取相邻段方向。
 *
 * @param points 已校验中心线。
 * @returns 每个点一个单位切线。
 */
function smoothTangents(points: readonly Vec3[]): Vec3[] {
  const count = points.length;
  const tangents: Vec3[] = [];
  for (let index = 0; index < count; index += 1) {
    let direction: MutableVec3;
    if (index === 0) {
      direction = subtract(points[1] as Vec3, points[0] as Vec3);
    } else if (index === count - 1) {
      direction = subtract(points[count - 1] as Vec3, points[count - 2] as Vec3);
    } else {
      const incoming = normalize(subtract(points[index] as Vec3, points[index - 1] as Vec3));
      const outgoing = normalize(subtract(points[index + 1] as Vec3, points[index] as Vec3));
      direction = [incoming[0] + outgoing[0], incoming[1] + outgoing[1], incoming[2] + outgoing[2]];
      if (lengthOf(direction) <= EPS) {
        // 180° 折返时相邻单位方向相消；改用跨点弦长方向，保持确定性。
        direction = subtract(points[index + 1] as Vec3, points[index - 1] as Vec3);
      }
    }
    tangents.push(normalize(direction));
  }
  return tangents;
}

/**
 * 弦切线：与 Kit/shared 的 strap.up 校验同名同源（内点取前后点弦，端点取相邻段）。
 *
 * @param points 已校验中心线。
 * @returns 每个点一个单位切线。
 */
function chordTangents(points: readonly Vec3[]): Vec3[] {
  const count = points.length;
  const tangents: Vec3[] = [];
  for (let index = 0; index < count; index += 1) {
    const before = points[Math.max(0, index - 1)] as Vec3;
    const after = points[Math.min(count - 1, index + 1)] as Vec3;
    tangents.push(normalize(subtract(after, before)));
  }
  return tangents;
}

/** 选与切线最不平行的坐标轴，构造确定性的首个法线。 */
function initialNormal(tangent: Vec3): Vec3 {
  const ax = Math.abs(tangent[0]);
  const ay = Math.abs(tangent[1]);
  const az = Math.abs(tangent[2]);
  let axis: Vec3;
  if (ay <= ax && ay <= az) {
    axis = [0, 1, 0];
  } else if (az <= ax && az <= ay) {
    axis = [0, 0, 1];
  } else {
    axis = [1, 0, 0];
  }
  return normalize(subtract(axis, scaleVector(tangent, dot(axis, tangent))));
}

/** 从 `vector` 中去除切线分量并单位化（退化时回退到确定性参考轴）。 */
function orthogonalize(vector: Vec3, tangent: Vec3): Vec3 {
  const projected = subtract(vector, scaleVector(tangent, dot(vector, tangent)));
  if (lengthOf(projected) <= EPS) {
    return initialNormal(tangent);
  }
  return normalize(projected);
}

/**
 * 平行传输法线：按相邻切线的旋转（Rodrigues）搬运上一环法线。
 *
 * @param previousNormal 上一环法线（单位、垂直上一切线）。
 * @param previousTangent 上一环切线（单位）。
 * @param tangent 当前切线（单位）。
 * @returns 当前环法线（单位、垂直当前切线）。
 */
function transportNormal(previousNormal: Vec3, previousTangent: Vec3, tangent: Vec3): Vec3 {
  const axis = cross(previousTangent, tangent);
  const sine = lengthOf(axis);
  const cosine = Math.max(-1, Math.min(1, dot(previousTangent, tangent)));
  if (sine <= EPS) {
    // 平行：保持法线；180° 折返时平行传输无定义，改用确定性参考轴。
    return cosine >= 0 ? previousNormal : initialNormal(tangent);
  }
  const unitAxis: Vec3 = [axis[0] / sine, axis[1] / sine, axis[2] / sine];
  const axisCrossNormal = cross(unitAxis, previousNormal);
  const axisProjection = dot(unitAxis, previousNormal);
  const rotated: MutableVec3 = [
    previousNormal[0] * cosine + axisCrossNormal[0] * sine + unitAxis[0] * axisProjection * (1 - cosine),
    previousNormal[1] * cosine + axisCrossNormal[1] * sine + unitAxis[1] * axisProjection * (1 - cosine),
    previousNormal[2] * cosine + axisCrossNormal[2] * sine + unitAxis[2] * axisProjection * (1 - cosine),
  ];
  return orthogonalize(rotated, tangent);
}

/** 圆周环（点 + 顶点法线，一一对应）。 */
interface TubeRing {
  readonly points: Vec3[];
  readonly normals: Vec3[];
}

/** 以中心、法线/副法线轴构造一圈圆截面顶点。 */
function createTubeRing(center: Vec3, radius: number, normal: Vec3, binormal: Vec3, radialSegments: number): TubeRing {
  const points: Vec3[] = [];
  const normals: Vec3[] = [];
  for (let index = 0; index < radialSegments; index += 1) {
    const theta = (2 * Math.PI * index) / radialSegments;
    const cos = Math.cos(theta);
    const sin = Math.sin(theta);
    const direction: Vec3 = [
      normal[0] * cos + binormal[0] * sin,
      normal[1] * cos + binormal[1] * sin,
      normal[2] * cos + binormal[2] * sin,
    ];
    points.push([
      center[0] + direction[0] * radius,
      center[1] + direction[1] * radius,
      center[2] + direction[2] * radius,
    ]);
    normals.push(direction);
  }
  return { points, normals };
}

/** 连接两圈圆环（每个圆周段 2 个三角形）。 */
function stitchTubeRings(
  positions: number[],
  normals: number[],
  lower: TubeRing,
  upper: TubeRing,
  radialSegments: number,
): void {
  for (let index = 0; index < radialSegments; index += 1) {
    const next = (index + 1) % radialSegments;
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

/** 连接一圈与极点（每个圆周段 1 个三角形）。 */
function stitchTubeRingToPole(
  positions: number[],
  normals: number[],
  ring: TubeRing,
  pole: Vec3,
  poleNormal: Vec3,
  radialSegments: number,
): void {
  for (let index = 0; index < radialSegments; index += 1) {
    const next = (index + 1) % radialSegments;
    pushSmoothTriangle(
      positions,
      normals,
      ring.points[index] as Vec3,
      pole,
      ring.points[next] as Vec3,
      ring.normals[index] as Vec3,
      poleNormal,
      ring.normals[next] as Vec3,
    );
  }
}

/** 平端帽：中心扇形，`radialSegments` 个三角形。 */
function addFlatTubeCap(
  positions: number[],
  normals: number[],
  ring: TubeRing,
  center: Vec3,
  capNormal: Vec3,
  radialSegments: number,
): void {
  for (let index = 0; index < radialSegments; index += 1) {
    const next = (index + 1) % radialSegments;
    pushSmoothTriangle(
      positions,
      normals,
      center,
      ring.points[index] as Vec3,
      ring.points[next] as Vec3,
      capNormal,
      capNormal,
      capNormal,
    );
  }
}

/**
 * 半圆端帽：从端环向 `outward` 方向补 `capSegments − 1` 圈 + 极点。
 *
 * @remarks 每端三角形数 = `radialSegments × (2 × capSegments − 1)`；与 Kit 公式一致。
 */
function addRoundTubeCap(
  positions: number[],
  normals: number[],
  baseRing: TubeRing,
  center: Vec3,
  normalAxis: Vec3,
  binormalAxis: Vec3,
  outward: Vec3,
  radius: number,
  capSegments: number,
  radialSegments: number,
): void {
  let previous = baseRing;
  for (let step = 1; step <= capSegments - 1; step += 1) {
    const phi = (step * Math.PI) / (2 * capSegments);
    const ringRadius = radius * Math.cos(phi);
    const offset = radius * Math.sin(phi);
    const ringCenter = addScaled(center, outward, offset);
    const ringPoints: Vec3[] = [];
    const ringNormals: Vec3[] = [];
    for (let index = 0; index < radialSegments; index += 1) {
      const theta = (2 * Math.PI * index) / radialSegments;
      const cos = Math.cos(theta);
      const sin = Math.sin(theta);
      const direction: Vec3 = [
        normalAxis[0] * cos + binormalAxis[0] * sin,
        normalAxis[1] * cos + binormalAxis[1] * sin,
        normalAxis[2] * cos + binormalAxis[2] * sin,
      ];
      ringPoints.push([
        ringCenter[0] + direction[0] * ringRadius,
        ringCenter[1] + direction[1] * ringRadius,
        ringCenter[2] + direction[2] * ringRadius,
      ]);
      const ringNormal: MutableVec3 = [
        direction[0] * Math.cos(phi) + outward[0] * Math.sin(phi),
        direction[1] * Math.cos(phi) + outward[1] * Math.sin(phi),
        direction[2] * Math.cos(phi) + outward[2] * Math.sin(phi),
      ];
      ringNormals.push(normalize(ringNormal));
    }
    stitchTubeRings(positions, normals, previous, { points: ringPoints, normals: ringNormals }, radialSegments);
    previous = { points: ringPoints, normals: ringNormals };
  }
  const pole = addScaled(center, outward, radius);
  stitchTubeRingToPole(positions, normals, previous, pole, outward, radialSegments);
}

/**
 * 折线圆管几何（cable/coil 共用）：平行传输帧 + 圆截面 + 端帽。
 *
 * @param points 已校验中心线（≥2）。
 * @param radius 管半径（cm，>0）。
 * @param cap 端帽模式。
 * @param radialSegments 圆周分段（3–24）。
 * @param capSegments 圆帽半球分段（2–8；非 round 时忽略）。
 * @returns 非索引 BufferGeometry，三角形数与 `cableTriangleCount` 一致。
 */
function buildTubeGeometry(
  points: readonly Vec3[],
  radius: number,
  cap: ClayTubeCap,
  radialSegments: number,
  capSegments: number,
): THREE.BufferGeometry {
  const tangents = smoothTangents(points);
  const ringNormals: Vec3[] = [initialNormal(tangents[0] as Vec3)];
  for (let index = 1; index < tangents.length; index += 1) {
    ringNormals.push(
      transportNormal(
        ringNormals[index - 1] as Vec3,
        tangents[index - 1] as Vec3,
        tangents[index] as Vec3,
      ),
    );
  }
  const rings: TubeRing[] = points.map((point, index) => {
    const tangent = tangents[index] as Vec3;
    const normal = ringNormals[index] as Vec3;
    return createTubeRing(point, radius, normal, cross(tangent, normal), radialSegments);
  });

  const positions: number[] = [];
  const normals: number[] = [];
  for (let index = 0; index < rings.length - 1; index += 1) {
    stitchTubeRings(positions, normals, rings[index] as TubeRing, rings[index + 1] as TubeRing, radialSegments);
  }

  const last = points.length - 1;
  if (cap === "flat") {
    addFlatTubeCap(
      positions,
      normals,
      rings[0] as TubeRing,
      points[0] as Vec3,
      scaleVector(tangents[0] as Vec3, -1),
      radialSegments,
    );
    addFlatTubeCap(
      positions,
      normals,
      rings[last] as TubeRing,
      points[last] as Vec3,
      tangents[last] as Vec3,
      radialSegments,
    );
  } else if (cap === "round") {
    const startTangent = tangents[0] as Vec3;
    addRoundTubeCap(
      positions,
      normals,
      rings[0] as TubeRing,
      points[0] as Vec3,
      ringNormals[0] as Vec3,
      cross(startTangent, ringNormals[0] as Vec3),
      scaleVector(startTangent, -1),
      radius,
      capSegments,
      radialSegments,
    );
    const endTangent = tangents[last] as Vec3;
    addRoundTubeCap(
      positions,
      normals,
      rings[last] as TubeRing,
      points[last] as Vec3,
      ringNormals[last] as Vec3,
      cross(endTangent, ringNormals[last] as Vec3),
      endTangent,
      radius,
      capSegments,
      radialSegments,
    );
  }

  return buildGeometry(positions, normals);
}

/**
 * 构造折线圆管几何（数据线/充电线/软管/圆提手）。
 *
 * @param points 中心线点列（2–32 个有限 `[x,y,z]`，连续、无重复点）。
 * @param radius 管半径（cm，>0）。
 * @param cap 端帽模式（flat/round/none）。
 * @param radialSegments 圆周分段（3–24）。
 * @param capSegments 圆帽半球分段（2–8；仅 round 使用）。
 * @returns 非索引 BufferGeometry；三角形数 = `spans × radialSegments × 2 + capTriangles`。
 * @throws Error 退化参数（点数越界、重复点、非正半径、分段越界）。
 */
export function createCableGeometry(
  points: readonly Vec3[],
  radius: number,
  cap: ClayTubeCap,
  radialSegments: number,
  capSegments: number,
): THREE.BufferGeometry {
  const path = requirePath(points, "cable.points", MAX_PATH_POINTS);
  const tubeRadius = requirePositive(radius, "cable.radius");
  const capMode = requireEnum(cap, "cable.cap", TUBE_CAPS);
  const segments = requireIntegerInRange(radialSegments, "cable.radialSegments", 3, 24);
  const capSteps = requireIntegerInRange(capSegments, "cable.capSegments", 2, 8);
  return buildTubeGeometry(path, tubeRadius, capMode, segments, capSteps);
}

/**
 * 构造螺旋圆管几何（盘绕线缆/弹簧；端部直线/接头由配方另加 Cable/Cyl/Box）。
 *
 * @param radius 螺旋中心半径（cm，>0）。
 * @param wireRadius 线径/管半径（cm，>0）。
 * @param turns 圈数（>0 且 ≤20，可为小数）。
 * @param pitch 每圈高度（cm，>0；总高 = turns × pitch，沿 Y 居中）。
 * @param segmentsPerTurn 每圈分段（4–64；中心线点数 = `ceil(turns × segmentsPerTurn) + 1`，≤512）。
 * @param radialSegments 圆周分段（3–24）。
 * @param cap 端帽模式。
 * @param capSegments 圆帽半球分段（2–8）。
 * @param handedness 旋向（right = 沿 +Y 逆时针，left 镜像）。
 * @returns 非索引 BufferGeometry；三角形数与 `coilTriangleCount` 一致。
 * @throws Error 退化参数（非正半径/圈距、点数超限、分段越界）。
 */
export function createCoilGeometry(
  radius: number,
  wireRadius: number,
  turns: number,
  pitch: number,
  segmentsPerTurn: number,
  radialSegments: number,
  cap: ClayTubeCap,
  capSegments: number,
  handedness: ClayCoilHandedness,
): THREE.BufferGeometry {
  const helixRadius = requirePositive(radius, "coil.radius");
  const tubeRadius = requirePositive(wireRadius, "coil.wireRadius");
  const turnCount = requirePositive(turns, "coil.turns");
  if (turnCount > 20) {
    throw new Error("coil.turns: 不能超过 20");
  }
  const pitchValue = requirePositive(pitch, "coil.pitch");
  const perTurn = requireIntegerInRange(segmentsPerTurn, "coil.segmentsPerTurn", 4, 64);
  const segments = requireIntegerInRange(radialSegments, "coil.radialSegments", 3, 24);
  const capMode = requireEnum(cap, "coil.cap", TUBE_CAPS);
  const capSteps = requireIntegerInRange(capSegments, "coil.capSegments", 2, 8);
  const handed = requireEnum(handedness, "coil.handedness", COIL_HANDEDNESS);

  const spans = Math.ceil(turnCount * perTurn);
  const pointCount = spans + 1;
  if (pointCount > MAX_COIL_POINTS) {
    throw new Error(`coil: 中心线 ${pointCount} 点超过上限 ${MAX_COIL_POINTS}`);
  }
  const totalHeight = turnCount * pitchValue;
  const halfHeight = totalHeight / 2;
  const direction = handed === "right" ? 1 : -1;
  const points: Vec3[] = [];
  for (let index = 0; index < pointCount; index += 1) {
    const progress = index / spans;
    const angle = direction * 2 * Math.PI * turnCount * progress;
    points.push([
      helixRadius * Math.cos(angle),
      -halfHeight + progress * totalHeight,
      helixRadius * Math.sin(angle),
    ]);
  }
  return buildTubeGeometry(points, tubeRadius, capMode, segments, capSteps);
}

/**
 * 构造折线矩形截面带几何（包带/表带/腰带/扁提手）。
 *
 * @param points 中心线点列（2–32 个有限 `[x,y,z]`，连续、无重复点）。
 * @param width 带宽（cm，>0；沿切线与 `up` 投影确定的宽度轴）。
 * @param thickness 带厚（cm，>0；沿宽度轴与切线的叉积方向）。
 * @param up 宽度方向参考向量（有限、非零；不得与任一顶点切线平行）。
 * @param cap 端帽模式（flat/none）。
 * @returns 非索引 BufferGeometry；三角形数 = `8 × spans + (flat ? 4 : 0)`。
 * @throws Error 退化参数（重复点、非正宽厚、up 为零或与切线平行）。
 */
export function createStrapGeometry(
  points: readonly Vec3[],
  width: number,
  thickness: number,
  up: Vec3,
  cap: ClayStrapCap,
): THREE.BufferGeometry {
  const path = requirePath(points, "strap.points", MAX_PATH_POINTS);
  const bandWidth = requirePositive(width, "strap.width");
  const bandThickness = requirePositive(thickness, "strap.thickness");
  const upVector = requireVec3(up, "strap.up");
  const upLength = lengthOf(upVector);
  if (upLength === 0) {
    throw new Error("strap.up: 不能是零向量");
  }
  const capMode = requireEnum(cap, "strap.cap", STRAP_CAPS);
  const tangents = chordTangents(path);
  const halfWidth = bandWidth / 2;
  const halfThickness = bandThickness / 2;

  interface StrapFrame {
    readonly corners: readonly [Vec3, Vec3, Vec3, Vec3];
    readonly widthAxis: Vec3;
    readonly thicknessAxis: Vec3;
    readonly tangent: Vec3;
  }

  const frames: StrapFrame[] = path.map((center, index) => {
    const tangent = tangents[index] as Vec3;
    const perpendicular = cross(upVector, tangent);
    if (lengthOf(perpendicular) <= 1e-6 * upLength) {
      throw new Error(`strap.up: 与 points[${index}] 处切线平行，无法确定带宽方向`);
    }
    const widthAxis = normalize(subtract(upVector, scaleVector(tangent, dot(upVector, tangent))));
    const thicknessAxis = normalize(cross(tangent, widthAxis));
    const corners: [Vec3, Vec3, Vec3, Vec3] = [
      addScaled(addScaled(center, widthAxis, halfWidth), thicknessAxis, halfThickness),
      addScaled(addScaled(center, widthAxis, -halfWidth), thicknessAxis, halfThickness),
      addScaled(addScaled(center, widthAxis, -halfWidth), thicknessAxis, -halfThickness),
      addScaled(addScaled(center, widthAxis, halfWidth), thicknessAxis, -halfThickness),
    ];
    return { corners, widthAxis, thicknessAxis, tangent };
  });

  const positions: number[] = [];
  const normals: number[] = [];
  for (let span = 0; span < frames.length - 1; span += 1) {
    const lower = frames[span] as StrapFrame;
    const upper = frames[span + 1] as StrapFrame;
    const sideFallbacks: readonly Vec3[] = [
      lower.thicknessAxis,
      scaleVector(lower.widthAxis, -1),
      scaleVector(lower.thicknessAxis, -1),
      lower.widthAxis,
    ];
    for (let side = 0; side < 4; side += 1) {
      const next = (side + 1) % 4;
      const a = lower.corners[side] as Vec3;
      const b = lower.corners[next] as Vec3;
      const c = upper.corners[next] as Vec3;
      const d = upper.corners[side] as Vec3;
      // 侧面是平面四边形；用真实面法线着色（跨环扭转时比复用下层轴更准确）。
      const face = cross(subtract(b, a), subtract(d, a));
      const normal = lengthOf(face) > EPS ? normalize(face) : (sideFallbacks[side] as Vec3);
      pushSmoothTriangle(positions, normals, a, b, c, normal, normal, normal);
      pushSmoothTriangle(positions, normals, a, c, d, normal, normal, normal);
    }
  }

  if (capMode === "flat") {
    const first = frames[0] as StrapFrame;
    const startNormal = scaleVector(first.tangent, -1);
    const [a0, b0, c0, d0] = first.corners;
    pushSmoothTriangle(positions, normals, a0, b0, c0, startNormal, startNormal, startNormal);
    pushSmoothTriangle(positions, normals, a0, c0, d0, startNormal, startNormal, startNormal);
    const lastFrame = frames[frames.length - 1] as StrapFrame;
    const endNormal = lastFrame.tangent;
    const [a1, b1, c1, d1] = lastFrame.corners;
    pushSmoothTriangle(positions, normals, a1, b1, c1, endNormal, endNormal, endNormal);
    pushSmoothTriangle(positions, normals, a1, c1, d1, endNormal, endNormal, endNormal);
  }

  return buildGeometry(positions, normals);
}
