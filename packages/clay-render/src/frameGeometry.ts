/**
 * 圆角矩形开口框（frame）几何。
 *
 * 职责：把 `frame` 参数转换为局部 XY 平面的闭合框体：外轮廓 = 圆角矩形，内轮廓 =
 * 内缩 `rimWidth`（内圆角 `max(0, cornerRadius − rimWidth)`），沿 Z 居中；上下环面、
 * 外壁与内壁共同形成真实开口，不做实心板。
 *
 * 边界：不做 IR 外壳/材质/变换处理；不创建材质/场景；不使用 CSG/耳切三角化。
 *
 * 依赖方向：依赖 `three`（仅类型与几何容器）、`./ir.js` 类型与 `./meshBuilder.js`。
 *
 * 关键不变量：
 * - 外/内轮廓点数均为 `N = 8 × cornerSegments`，逐点一一对应；
 * - 每段 8 个三角形（上环面 2 + 下环面 2 + 外壁 2 + 内壁 2），总计 `8 × N`；
 * - 每角圆弧按 `cornerSegments` 段离散；直边/整圆弧退化时按同一参数化补齐点数，
 *   不改变外轮廓形状与包围盒；
 * - 同一参数每次生成相同的顶点/索引顺序。
 */

import * as THREE from "three";

import type { Vec2 } from "./ir.js";
import { buildGeometry, pushSmoothTriangle } from "./meshBuilder.js";

/** 数值容差（cm）。 */
const EPS = 1e-9;
/** 每角圆弧段数范围（与 IR 契约一致）。 */
const MIN_CORNER_SEGMENTS = 2;
const MAX_CORNER_SEGMENTS = 16;

/**
 * 轮廓采样参数：
 * - `arc`：第 `corner` 个角的圆弧上、绝对角度 `angle` 处；
 * - `edge`：第 `corner` 个角之后直边上、参数 `t ∈ [0,1)` 处。
 */
type FrameSpoke =
  | { readonly kind: "arc"; readonly corner: number; readonly angle: number }
  | { readonly kind: "edge"; readonly corner: number; readonly t: number };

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

/** 读取非负数。 */
function requireNonNegative(value: unknown, path: string): number {
  const numeric = requireFinite(value, path);
  if (numeric < 0) {
    throw new Error(`${path}: 必须是非负数`);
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

/** 第 `corner` 个角的圆心（0=右下、1=右上、2=左上、3=左下）。 */
function cornerCenter(corner: number, halfWidth: number, halfHeight: number, radius: number): Vec2 {
  const x = halfWidth - radius;
  const y = halfHeight - radius;
  if (corner === 0) return [x, -y];
  if (corner === 1) return [x, y];
  if (corner === 2) return [-x, y];
  return [-x, -y];
}

/** 第 `corner` 个角圆弧的起始角（0=右下为 -π/2，逆时针递增）。 */
function cornerStartAngle(corner: number): number {
  return (corner * Math.PI) / 2 - Math.PI / 2;
}

/** 圆弧上一点。 */
function arcPoint(
  corner: number,
  halfWidth: number,
  halfHeight: number,
  radius: number,
  angle: number,
): Vec2 {
  const center = cornerCenter(corner, halfWidth, halfHeight, radius);
  return [
    center[0] + radius * Math.cos(angle),
    center[1] + radius * Math.sin(angle),
  ];
}

/** 第 `corner` 个角圆弧的起点。 */
function arcStart(corner: number, halfWidth: number, halfHeight: number, radius: number): Vec2 {
  return arcPoint(corner, halfWidth, halfHeight, radius, cornerStartAngle(corner));
}

/** 第 `corner` 个角圆弧的终点（等于该角之后直边的起点）。 */
function arcEnd(corner: number, halfWidth: number, halfHeight: number, radius: number): Vec2 {
  return arcPoint(corner, halfWidth, halfHeight, radius, cornerStartAngle(corner) + Math.PI / 2);
}

/** 第 `corner` 个角之后直边上参数 `t` 处的点（`t=0` 为弧终点，`t=1` 为下个弧起点）。 */
function edgePoint(
  corner: number,
  halfWidth: number,
  halfHeight: number,
  radius: number,
  t: number,
): Vec2 {
  const from = arcEnd(corner, halfWidth, halfHeight, radius);
  const to = arcStart((corner + 1) % 4, halfWidth, halfHeight, radius);
  return [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t];
}

/** 按采样参数求轮廓点。 */
function evaluateSpoke(
  spoke: FrameSpoke,
  halfWidth: number,
  halfHeight: number,
  radius: number,
): Vec2 {
  if (spoke.kind === "arc") {
    return arcPoint(spoke.corner, halfWidth, halfHeight, radius, spoke.angle);
  }
  return edgePoint(spoke.corner, halfWidth, halfHeight, radius, spoke.t);
}

/**
 * 构造 `8 × cornerSegments` 个轮廓采样参数（外/内轮廓共用）。
 *
 * @remarks 每角贡献 `2 × cornerSegments` 个采样点：正常情况 = `cornerSegments` 个圆弧点
 * （含起点、不含终点）+ `cornerSegments` 个直边点（含弧终点、不含下个弧起点）；
 * 直边长度为零时整块取圆弧；`cornerRadius` 为零时整块取直边。两种退化都保持点数与
 * 外轮廓形状不变（退化处允许零面积三角形，但不改变轮廓与包围盒）。
 *
 * @param cornerSegments 每角圆弧段数（2–16）。
 * @param width 外宽（cm，>0）。
 * @param height 外高（cm，>0）。
 * @param radius 外圆角半径（cm，0 ≤ radius ≤ min(width,height)/2）。
 * @returns 长度 `8 × cornerSegments` 的采样参数数组。
 */
function frameSpokes(cornerSegments: number, width: number, height: number, radius: number): FrameSpoke[] {
  const perCorner = 2 * cornerSegments;
  const spokes: FrameSpoke[] = [];
  for (let corner = 0; corner < 4; corner += 1) {
    const startAngle = cornerStartAngle(corner);
    // 偶数角之后是竖直直边（长度取决于 height），奇数角之后是水平直边。
    const edgeLength = corner % 2 === 0 ? height - 2 * radius : width - 2 * radius;
    if (radius <= EPS) {
      for (let index = 0; index < perCorner; index += 1) {
        spokes.push({ kind: "edge", corner, t: index / perCorner });
      }
    } else if (edgeLength <= EPS) {
      for (let index = 0; index < perCorner; index += 1) {
        spokes.push({
          kind: "arc",
          corner,
          angle: startAngle + (index / perCorner) * (Math.PI / 2),
        });
      }
    } else {
      for (let index = 0; index < cornerSegments; index += 1) {
        spokes.push({
          kind: "arc",
          corner,
          angle: startAngle + (index / cornerSegments) * (Math.PI / 2),
        });
      }
      for (let index = 0; index < cornerSegments; index += 1) {
        spokes.push({ kind: "edge", corner, t: index / cornerSegments });
      }
    }
  }
  return spokes;
}

/** 三维点。 */
type Vec3Like = readonly [number, number, number];

/** 推入一个平面四边形（两个三角形，法线由调用方给定）。 */
function pushQuad(
  positions: number[],
  normals: number[],
  a: Vec3Like,
  b: Vec3Like,
  c: Vec3Like,
  d: Vec3Like,
  normal: Vec3Like,
): void {
  pushSmoothTriangle(positions, normals, a, b, c, normal, normal, normal);
  pushSmoothTriangle(positions, normals, a, c, d, normal, normal, normal);
}

/** 二维边 `a→b` 的右侧法线（CCW 轮廓的外法线）；退化时回退到径向法线。 */
function edgeNormal(a: Vec2, b: Vec2, fallback: Vec2): Vec3Like {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const length = Math.hypot(dx, dy);
  if (length > EPS) {
    return [dy / length, -dx / length, 0];
  }
  const radialLength = Math.hypot(fallback[0], fallback[1]);
  return [fallback[0] / radialLength, fallback[1] / radialLength, 0];
}

/**
 * 构造圆角矩形开口框几何（眼镜框/包口/矩形提手环）。
 *
 * @param width 外宽（cm，>0）。
 * @param height 外高（cm，>0）。
 * @param cornerRadius 外轮廓圆角半径（cm，0 ≤ cornerRadius ≤ min(width,height)/2）。
 * @param rimWidth 框边宽（cm，>0 且 < min(width,height)/2；保证内轮廓为正）。
 * @param depth 沿 Z 的厚度（cm，>0；几何沿 Z 居中）。
 * @param cornerSegments 每角圆弧段数（2–16）。
 * @returns 非索引 BufferGeometry；三角形数 = `8 × N`，`N = 8 × cornerSegments`。
 * @throws Error 退化参数（非正宽/高/边宽/厚度、圆角越界、内轮廓非正、分段越界）。
 */
export function createFrameGeometry(
  width: number,
  height: number,
  cornerRadius: number,
  rimWidth: number,
  depth: number,
  cornerSegments: number,
): THREE.BufferGeometry {
  const frameWidth = requirePositive(width, "frame.width");
  const frameHeight = requirePositive(height, "frame.height");
  const outerRadius = requireNonNegative(cornerRadius, "frame.cornerRadius");
  const borderWidth = requirePositive(rimWidth, "frame.rimWidth");
  const frameDepth = requirePositive(depth, "frame.depth");
  const segments = requireIntegerInRange(
    cornerSegments,
    "frame.cornerSegments",
    MIN_CORNER_SEGMENTS,
    MAX_CORNER_SEGMENTS,
  );

  const half = Math.min(frameWidth, frameHeight) / 2;
  if (outerRadius > half) {
    throw new Error("frame.cornerRadius: 必须 ≤ min(width,height)/2");
  }
  if (!(borderWidth < half)) {
    throw new Error("frame.rimWidth: 必须小于 min(width,height)/2（否则内轮廓非正）");
  }

  const spokes = frameSpokes(segments, frameWidth, frameHeight, outerRadius);
  const outerHalfWidth = frameWidth / 2;
  const outerHalfHeight = frameHeight / 2;
  const innerHalfWidth = outerHalfWidth - borderWidth;
  const innerHalfHeight = outerHalfHeight - borderWidth;
  const innerRadius = Math.max(0, outerRadius - borderWidth);
  const outer = spokes.map((spoke) => evaluateSpoke(spoke, outerHalfWidth, outerHalfHeight, outerRadius));
  const inner = spokes.map((spoke) => evaluateSpoke(spoke, innerHalfWidth, innerHalfHeight, innerRadius));

  const halfDepth = frameDepth / 2;
  const top = halfDepth;
  const bottom = -halfDepth;
  const positions: number[] = [];
  const normals: number[] = [];
  const upNormal: Vec3Like = [0, 0, 1];
  const downNormal: Vec3Like = [0, 0, -1];
  const count = outer.length;

  for (let index = 0; index < count; index += 1) {
    const next = (index + 1) % count;
    const outerA = outer[index] as Vec2;
    const outerB = outer[next] as Vec2;
    const innerA = inner[index] as Vec2;
    const innerB = inner[next] as Vec2;
    const outerWallNormal = edgeNormal(outerA, outerB, outerA);
    // 内轮廓与外观同向（CCW）；孔壁法线朝向开口内部，即外法线取反。
    const innerWallNormal = edgeNormal(innerB, innerA, [-innerA[0], -innerA[1]]);

    // 上环面（+Z）与下环面（−Z）。
    pushQuad(
      positions,
      normals,
      [outerA[0], outerA[1], top],
      [outerB[0], outerB[1], top],
      [innerB[0], innerB[1], top],
      [innerA[0], innerA[1], top],
      upNormal,
    );
    pushQuad(
      positions,
      normals,
      [outerA[0], outerA[1], bottom],
      [outerB[0], outerB[1], bottom],
      [innerB[0], innerB[1], bottom],
      [innerA[0], innerA[1], bottom],
      downNormal,
    );
    // 外侧壁与内侧壁。
    pushQuad(
      positions,
      normals,
      [outerA[0], outerA[1], top],
      [outerB[0], outerB[1], top],
      [outerB[0], outerB[1], bottom],
      [outerA[0], outerA[1], bottom],
      outerWallNormal,
    );
    pushQuad(
      positions,
      normals,
      [innerA[0], innerA[1], top],
      [innerB[0], innerB[1], top],
      [innerB[0], innerB[1], bottom],
      [innerA[0], innerA[1], bottom],
      innerWallNormal,
    );
  }

  return buildGeometry(positions, normals);
}
