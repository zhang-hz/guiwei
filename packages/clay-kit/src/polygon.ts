/**
 * 轮廓多边形几何谓词（Plate 参数校验的唯一实现）。
 *
 * 职责：为 Plate 的外轮廓与孔洞提供确定性、无宿主依赖的几何检查：
 * 面积与绕向、简单闭合（无自交、无连续共线/重复点）、孔洞位于外轮廓内部且互不相交/嵌套。
 *
 * 边界：不负责数值解析（调用方先读取有限数字）、不负责三角化（渲染端只消费已校验 IR）、
 * 不产生 Three.js 对象。单位统一为 cm，二维坐标位于局部 XY 平面。
 *
 * 依赖方向：只依赖 `types.ts` 的 `Vec2`；禁止依赖渲染器、编译器或 Node API。
 *
 * 关键不变量：
 * - 判定为“合法”的轮廓一定可被确定性耳切三角化，且三角形数可由
 *   `plateTriangleCount(outerCount, holeCounts)` 精确计算；
 * - 轮廓点顺序是内容身份的一部分，本模块只校验、不重排或去点（闭合重复点由调用方规范化）。
 */

import type { Vec2 } from './types.js';

/** 轮廓校验问题（路径为 `points` / `holes[0]` 等调用方给出的前缀）。 */
export interface ContourIssue {
  /** 问题路径（相对 Plate 节点）。 */
  readonly path: string;
  /** 中文说明。 */
  readonly message: string;
}

/** 几何比较容差（cm）；小于该值的边长/面积视为退化。 */
const EPSILON = 1e-9;

/** 二维叉积 `(b-a) × (c-a)`。 */
export function cross2(a: Vec2, b: Vec2, c: Vec2): number {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

/**
 * 计算多边形有符号面积（逆时针为正）。
 *
 * @param points 轮廓点列（不重复首点）。
 * @returns 有符号面积（cm²）。
 */
export function signedArea(points: readonly Vec2[]): number {
  let sum = 0;
  for (let index = 0; index < points.length; index += 1) {
    const current = points[index] as Vec2;
    const next = points[(index + 1) % points.length] as Vec2;
    sum += current[0] * next[1] - next[0] * current[1];
  }
  return sum / 2;
}

/** 点是否在闭线段上（假设三点共线）。 */
function onSegment(a: Vec2, b: Vec2, point: Vec2): boolean {
  return (
    Math.min(a[0], b[0]) - EPSILON <= point[0] &&
    point[0] <= Math.max(a[0], b[0]) + EPSILON &&
    Math.min(a[1], b[1]) - EPSILON <= point[1] &&
    point[1] <= Math.max(a[1], b[1]) + EPSILON
  );
}

/**
 * 线段是否相交（含端点接触与共线重叠）。
 *
 * @param a 线段 1 起点。
 * @param b 线段 1 终点。
 * @param c 线段 2 起点。
 * @param d 线段 2 终点。
 * @returns 相交/接触/共线重叠时为 true。
 */
export function segmentsIntersect(a: Vec2, b: Vec2, c: Vec2, d: Vec2): boolean {
  const abC = cross2(a, b, c);
  const abD = cross2(a, b, d);
  const cdA = cross2(c, d, a);
  const cdB = cross2(c, d, b);
  if (((abC > EPSILON && abD < -EPSILON) || (abC < -EPSILON && abD > EPSILON)) &&
      ((cdA > EPSILON && cdB < -EPSILON) || (cdA < -EPSILON && cdB > EPSILON))) {
    return true;
  }
  if (Math.abs(abC) <= EPSILON && onSegment(a, b, c)) return true;
  if (Math.abs(abD) <= EPSILON && onSegment(a, b, d)) return true;
  if (Math.abs(cdA) <= EPSILON && onSegment(c, d, a)) return true;
  if (Math.abs(cdB) <= EPSILON && onSegment(c, d, b)) return true;
  return false;
}

/** 射线法判断点是否严格位于多边形内部（边界返回 false）。 */
export function pointInPolygonStrict(point: Vec2, polygon: readonly Vec2[]): boolean {
  let inside = false;
  for (let index = 0, previous = polygon.length - 1; index < polygon.length; previous = index, index += 1) {
    const a = polygon[previous] as Vec2;
    const b = polygon[index] as Vec2;
    // 边界上的点不算严格内部。
    if (Math.abs(cross2(a, b, point)) <= EPSILON && onSegment(a, b, point)) {
      return false;
    }
    const intersects =
      a[1] > point[1] !== b[1] > point[1] &&
      point[0] < ((b[0] - a[0]) * (point[1] - a[1])) / (b[1] - a[1]) + a[0];
    if (intersects) {
      inside = !inside;
    }
  }
  return inside;
}

/**
 * 校验一个简单闭合轮廓：点数、非零面积、无重复点、无连续共线、无自交。
 *
 * @param points 轮廓点列（不含闭合重复点）。
 * @param path 错误路径前缀。
 * @param minPoints 最少点数（外轮廓与孔洞均为 3）。
 * @returns 问题列表；空数组表示合法。
 */
export function validateSimpleContour(
  points: readonly Vec2[],
  path: string,
  minPoints = 3,
): ContourIssue[] {
  const issues: ContourIssue[] = [];
  if (points.length < minPoints) {
    issues.push({ path, message: `轮廓至少需要 ${minPoints} 个点` });
    return issues;
  }
  if (Math.abs(signedArea(points)) <= EPSILON) {
    issues.push({ path, message: '轮廓面积必须非零' });
    return issues;
  }
  for (let index = 0; index < points.length; index += 1) {
    const current = points[index] as Vec2;
    const next = points[(index + 1) % points.length] as Vec2;
    if (Math.hypot(next[0] - current[0], next[1] - current[1]) <= EPSILON) {
      issues.push({ path: `${path}[${index}]`, message: '轮廓不允许重复点或零长边' });
      return issues;
    }
  }
  for (let index = 0; index < points.length; index += 1) {
    const previous = points[(index + points.length - 1) % points.length] as Vec2;
    const current = points[index] as Vec2;
    const next = points[(index + 1) % points.length] as Vec2;
    if (Math.abs(cross2(previous, current, next)) <= EPSILON) {
      issues.push({ path: `${path}[${index}]`, message: '轮廓不允许连续三点共线' });
      return issues;
    }
  }
  for (let left = 0; left < points.length; left += 1) {
    const a = points[left] as Vec2;
    const b = points[(left + 1) % points.length] as Vec2;
    for (let right = left + 1; right < points.length; right += 1) {
      // 相邻边共享端点，允许在共享端点处接触；跳过相邻对。
      if (right === left + 1 || (left === 0 && right === points.length - 1)) {
        continue;
      }
      const c = points[right] as Vec2;
      const d = points[(right + 1) % points.length] as Vec2;
      if (segmentsIntersect(a, b, c, d)) {
        issues.push({ path: `${path}[${left}]`, message: `轮廓自交（边 ${left} 与边 ${right}）` });
        return issues;
      }
    }
  }
  return issues;
}

/**
 * 校验 Plate 的外轮廓与孔洞关系。
 *
 * @param points 外轮廓点列（不含闭合重复点）。
 * @param holes 孔洞点列集合（各自不含闭合重复点）。
 * @param maxHoles 最大孔洞数。
 * @returns 问题列表；空数组表示可三角化。
 */
export function validatePlateContours(
  points: readonly Vec2[],
  holes: readonly (readonly Vec2[])[],
  maxHoles = 8,
): ContourIssue[] {
  const issues = validateSimpleContour(points, 'points');
  if (issues.length > 0) {
    return issues;
  }
  if (holes.length > maxHoles) {
    return [{ path: 'holes', message: `孔洞不能超过 ${maxHoles} 个` }];
  }
  for (let holeIndex = 0; holeIndex < holes.length; holeIndex += 1) {
    const hole = holes[holeIndex] as readonly Vec2[];
    const holePath = `holes[${holeIndex}]`;
    const holeIssues = validateSimpleContour(hole, holePath);
    if (holeIssues.length > 0) {
      return holeIssues;
    }
    if (!pointInPolygonStrict(hole[0] as Vec2, points)) {
      return [{ path: `${holePath}[0]`, message: '孔洞必须完全位于外轮廓内部' }];
    }
    for (let vertexIndex = 0; vertexIndex < hole.length; vertexIndex += 1) {
      const a = hole[vertexIndex] as Vec2;
      const b = hole[(vertexIndex + 1) % hole.length] as Vec2;
      for (let outerIndex = 0; outerIndex < points.length; outerIndex += 1) {
        const c = points[outerIndex] as Vec2;
        const d = points[(outerIndex + 1) % points.length] as Vec2;
        if (segmentsIntersect(a, b, c, d)) {
          return [{ path: `${holePath}[${vertexIndex}]`, message: '孔洞边与外轮廓相交或接触' }];
        }
      }
    }
    for (let otherIndex = 0; otherIndex < holeIndex; otherIndex += 1) {
      const other = holes[otherIndex] as readonly Vec2[];
      for (let vertexIndex = 0; vertexIndex < hole.length; vertexIndex += 1) {
        const a = hole[vertexIndex] as Vec2;
        const b = hole[(vertexIndex + 1) % hole.length] as Vec2;
        for (let otherVertex = 0; otherVertex < other.length; otherVertex += 1) {
          const c = other[otherVertex] as Vec2;
          const d = other[(otherVertex + 1) % other.length] as Vec2;
          if (segmentsIntersect(a, b, c, d)) {
            return [{ path: `${holePath}[${vertexIndex}]`, message: `孔洞与 holes[${otherIndex}] 相交或接触` }];
          }
        }
      }
      if (pointInPolygonStrict(hole[0] as Vec2, other) || pointInPolygonStrict(other[0] as Vec2, hole)) {
        return [{ path: holePath, message: `孔洞与 holes[${otherIndex}] 嵌套` }];
      }
    }
  }
  return [];
}
