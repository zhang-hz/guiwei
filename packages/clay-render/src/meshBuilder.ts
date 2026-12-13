/**
 * Clay 几何的三角形写入与非索引 BufferGeometry 组装（几何层内部工具）。
 *
 * 职责：把已算好的顶点/顶点法线按 `position`+`normal` 写入数组，并组装为
 * `THREE.BufferGeometry`；`pushSmoothTriangle` 依据顶点法线自动修正绕序，保证
 * 法线与三角形朝向一致（渲染端不依赖双面材质）。
 *
 * 边界：不做参数校验、不创建材质/场景、不缓存几何；调用方（`geometry.ts` /
 * `pathGeometry.ts` / `frameGeometry.ts`）负责确定顶点数量与拓扑。
 *
 * 依赖方向：只依赖 `three` 与 `./ir.js` 的类型；被本包几何模块依赖，不反向依赖它们。
 *
 * 关键不变量：每个三角形严格写入 3 个顶点与 3 个法线；法线必须是有限数；
 * 同一入参每次产生相同的顶点顺序与数值。
 */

import * as THREE from "three";

import type { Vec3 } from "./ir.js";

/**
 * 推入一个带指定顶点法线的三角形；绕序与法线之和相反时自动翻转。
 *
 * @param positions 位置数组（每顶点 3 个分量）。
 * @param normals 法线数组（每顶点 3 个分量，与 positions 同步）。
 * @param a 顶点 A（局部坐标，cm）。
 * @param b 顶点 B。
 * @param c 顶点 C。
 * @param na A 的顶点法线（无需调用方归一化，但应为期望朝向）。
 * @param nb B 的顶点法线。
 * @param nc C 的顶点法线。
 * @returns 无（原地追加 9 个数字）。
 */
export function pushSmoothTriangle(
  positions: number[],
  normals: number[],
  a: Vec3,
  b: Vec3,
  c: Vec3,
  na: Vec3,
  nb: Vec3,
  nc: Vec3,
): void {
  const ab: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const ac: Vec3 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const cross: Vec3 = [
    ab[1] * ac[2] - ab[2] * ac[1],
    ab[2] * ac[0] - ab[0] * ac[2],
    ab[0] * ac[1] - ab[1] * ac[0],
  ];
  const hint: Vec3 = [na[0] + nb[0] + nc[0], na[1] + nb[1] + nc[1], na[2] + nb[2] + nc[2]];
  const oriented = cross[0] * hint[0] + cross[1] * hint[1] + cross[2] * hint[2] >= 0;
  const vertices = oriented ? [a, b, c] : [a, c, b];
  const vertexNormals = oriented ? [na, nb, nc] : [na, nc, nb];
  for (let index = 0; index < 3; index += 1) {
    const vertex = vertices[index] as Vec3;
    const normal = vertexNormals[index] as Vec3;
    positions.push(vertex[0], vertex[1], vertex[2]);
    normals.push(normal[0], normal[1], normal[2]);
  }
}

/**
 * 收集位置/法线为 BufferGeometry（非索引，含包围盒与包围球）。
 *
 * @param positions 位置数组（每顶点 3 个分量，长度必须是 3 的倍数）。
 * @param normals 法线数组（与 positions 等长）。
 * @returns 新的 BufferGeometry；调用方拥有其生命周期。
 */
export function buildGeometry(positions: number[], normals: number[]): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}
