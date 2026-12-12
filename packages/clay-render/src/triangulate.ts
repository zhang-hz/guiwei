/**
 * Plate 轮廓三角化（确定性 ear-clipping + 孔洞桥接）。
 *
 * 职责：把已校验的外轮廓与孔洞（局部 XY 平面、cm）三角化为索引三角形；孔洞按输入顺序
 * 逐个通过“可见桥”并入外轮廓，再对合并后的简单多边形做耳切。
 *
 * 边界：不做参数/轮廓合法性校验（Kit 的 `validatePlateContours` 是唯一规则源）；不生成
 * Three.js 对象；不改变轮廓点顺序与内容身份（只按绕向反转遍历方向）。
 *
 * 依赖方向：只依赖 `@guiwei/clay-kit` 的二维几何谓词与类型；不依赖 Node API。
 *
 * 关键不变量：
 * - 输出三角形数恒为 `outerCount + holeCounts + 2*holes - 2`，与 `plateTriangleCount` 一致；
 * - 外轮廓按逆时针、孔洞按顺时针参与耳切，输出索引按“外轮廓 + 孔洞输入顺序”展平；
 * - 完全确定性：同一输入总得到同一索引序列；无法桥接/耳切时显式抛错，不静默产出破面。
 */

import { pointInPolygonStrict, segmentsIntersect, signedArea, type Vec2 } from '@guiwei/clay-kit';

/** 二维容差（cm）。 */
const EPSILON = 1e-9;

/** 三角化顶点（`index` 指向展平后的原始点列索引）。 */
interface PlateVertex {
  readonly index: number;
  readonly x: number;
  readonly y: number;
}

/** 是否同一坐标（用于桥接时允许共享端点）。 */
function samePoint(a: PlateVertex, b: PlateVertex): boolean {
  return Math.abs(a.x - b.x) <= EPSILON && Math.abs(a.y - b.y) <= EPSILON;
}

/** 二维叉积（向量 ab × ac）。 */
function cross(a: PlateVertex, b: PlateVertex, c: PlateVertex): number {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

/** 点是否位于逆时针三角形内（含边界）。 */
function pointInTriangle(p: PlateVertex, a: PlateVertex, b: PlateVertex, c: PlateVertex): boolean {
  return cross(a, b, p) >= -EPSILON && cross(b, c, p) >= -EPSILON && cross(c, a, p) >= -EPSILON;
}

/**
 * 构造顶点序列并按目标绕向反转遍历顺序（保留原始索引）。
 *
 * @param points 原始轮廓点列（不含闭合重复点）。
 * @param startIndex 展平点列中的起始索引。
 * @param counterClockwise 是否要求逆时针（外轮廓 true、孔洞 false）。
 * @returns 顶点序列。
 */
function orientVertices(
  points: readonly Vec2[],
  startIndex: number,
  counterClockwise: boolean,
): PlateVertex[] {
  const vertices = points.map((point, index) => ({ index: startIndex + index, x: point[0], y: point[1] }));
  const isCounterClockwise = signedArea(points) >= 0;
  return isCounterClockwise === counterClockwise ? vertices : vertices.reverse();
}

/** 连接两个顶点的边是否被任何原始轮廓边阻挡（共享端点允许）。 */
function bridgeBlocked(
  holeVertex: PlateVertex,
  target: PlateVertex,
  contours: readonly (readonly PlateVertex[])[],
): boolean {
  const a: Vec2 = [holeVertex.x, holeVertex.y];
  const b: Vec2 = [target.x, target.y];
  for (const contour of contours) {
    for (let index = 0; index < contour.length; index += 1) {
      const start = contour[index] as PlateVertex;
      const end = contour[(index + 1) % contour.length] as PlateVertex;
      if (samePoint(start, holeVertex) || samePoint(end, holeVertex) || samePoint(start, target) || samePoint(end, target)) {
        continue;
      }
      if (segmentsIntersect(a, b, [start.x, start.y], [end.x, end.y])) {
        return true;
      }
    }
  }
  return false;
}

/**
 * 把孔洞并入当前多边形（keyhole 桥接）。
 *
 * @param polygon 当前逆时针多边形。
 * @param holeVertices 当前孔洞（顺时针）。
 * @param contours 原始外轮廓 + 所有孔洞（可见性判定）。
 * @param outer 外轮廓多边形（内部判定）。
 * @param holes 所有孔洞（外部判定）。
 * @returns 合并后的多边形；找不到可见桥时返回 null。
 */
function mergeHole(
  polygon: readonly PlateVertex[],
  holeVertices: readonly PlateVertex[],
  contours: readonly (readonly PlateVertex[])[],
  outer: readonly Vec2[],
  holes: readonly (readonly Vec2[])[],
): PlateVertex[] | null {
  // 选孔洞最右点作为桥起点（右向射线，确定性）。
  let holeIndex = 0;
  for (let index = 1; index < holeVertices.length; index += 1) {
    const candidate = holeVertices[index] as PlateVertex;
    const current = holeVertices[holeIndex] as PlateVertex;
    if (candidate.x > current.x + EPSILON || (Math.abs(candidate.x - current.x) <= EPSILON && candidate.y < current.y)) {
      holeIndex = index;
    }
  }
  const holeVertex = holeVertices[holeIndex] as PlateVertex;
  const ordered = polygon
    .map((vertex) => ({ vertex, distance: (vertex.x - holeVertex.x) ** 2 + (vertex.y - holeVertex.y) ** 2 }))
    .sort((left, right) => left.distance - right.distance || left.vertex.index - right.vertex.index);
  for (const { vertex: target } of ordered) {
    if (samePoint(target, holeVertex)) {
      continue;
    }
    if (bridgeBlocked(holeVertex, target, contours)) {
      continue;
    }
    const midX = (holeVertex.x + target.x) / 2;
    const midY = (holeVertex.y + target.y) / 2;
    if (!pointInPolygonStrict([midX, midY], outer)) {
      continue;
    }
    if (holes.some((hole) => pointInPolygonStrict([midX, midY], hole))) {
      continue;
    }
    const targetIndex = polygon.indexOf(target);
    const holeSequence = [
      ...holeVertices.slice(holeIndex),
      ...holeVertices.slice(0, holeIndex),
      holeVertex,
    ];
    return [
      ...polygon.slice(0, targetIndex + 1),
      ...holeSequence,
      target,
      ...polygon.slice(targetIndex + 1),
    ];
  }
  return null;
}

/**
 * 对合并后的简单多边形做耳切。
 *
 * @param polygon 逆时针（含桥接重复点）多边形。
 * @returns 展平后的三角形索引（每 3 个一组，指向原始点列）。
 * @throws Error 无法找到耳朵（输入轮廓退化或桥接异常）时抛出。
 */
function earClip(polygon: readonly PlateVertex[]): number[] {
  const active: number[] = polygon.map((_, index) => index);
  const triangles: number[] = [];
  let guard = 0;
  while (active.length > 3) {
    guard += 1;
    if (guard > polygon.length * polygon.length + 64) {
      throw new Error('plate 三角化失败：耳切未收敛');
    }
    let ear: number | null = null;
    for (let cursor = 0; cursor < active.length; cursor += 1) {
      const previous = active[(cursor + active.length - 1) % active.length] as number;
      const current = active[cursor] as number;
      const next = active[(cursor + 1) % active.length] as number;
      const a = polygon[previous] as PlateVertex;
      const b = polygon[current] as PlateVertex;
      const c = polygon[next] as PlateVertex;
      if (cross(a, b, c) <= EPSILON) {
        continue;
      }
      let blocked = false;
      for (const candidateIndex of active) {
        if (candidateIndex === previous || candidateIndex === current || candidateIndex === next) {
          continue;
        }
        const candidate = polygon[candidateIndex] as PlateVertex;
        if (samePoint(candidate, a) || samePoint(candidate, b) || samePoint(candidate, c)) {
          continue;
        }
        if (pointInTriangle(candidate, a, b, c)) {
          blocked = true;
          break;
        }
      }
      if (!blocked) {
        ear = cursor;
        break;
      }
    }
    if (ear === null) {
      throw new Error('plate 三角化失败：找不到可切耳朵');
    }
    const previous = active[(ear + active.length - 1) % active.length] as number;
    const current = active[ear] as number;
    const next = active[(ear + 1) % active.length] as number;
    triangles.push(
      (polygon[previous] as PlateVertex).index,
      (polygon[current] as PlateVertex).index,
      (polygon[next] as PlateVertex).index,
    );
    active.splice(ear, 1);
  }
  triangles.push(
    (polygon[active[0] as number] as PlateVertex).index,
    (polygon[active[1] as number] as PlateVertex).index,
    (polygon[active[2] as number] as PlateVertex).index,
  );
  return triangles;
}

/**
 * 三角化 Plate 轮廓。
 *
 * @param outer 外轮廓点列（不含闭合重复点）。
 * @param holes 孔洞点列集合（不含闭合重复点）。
 * @returns 展平三角形索引；索引按 `[outer..., ...holes]` 顺序。
 * @throws Error 无法稳定三角化时抛出（调用方应已通过 Kit 校验）。
 */
export function triangulatePlate(
  outer: readonly Vec2[],
  holes: readonly (readonly Vec2[])[],
): number[] {
  let polygon = orientVertices(outer, 0, true);
  const holeOffsets: number[] = [];
  let offset = outer.length;
  for (const hole of holes) {
    holeOffsets.push(offset);
    offset += hole.length;
  }
  const holeVertices = holes.map((hole, index) =>
    orientVertices(hole, holeOffsets[index] as number, false),
  );
  const allContourVertices = [orientVertices(outer, 0, true), ...holeVertices];
  for (let index = 0; index < holes.length; index += 1) {
    const merged = mergeHole(
      polygon,
      holeVertices[index] as PlateVertex[],
      allContourVertices,
      outer,
      holes,
    );
    if (merged === null) {
      throw new Error(`plate 三角化失败：holes[${index}] 找不到可见桥`);
    }
    polygon = merged;
  }
  return earClip(polygon);
}
