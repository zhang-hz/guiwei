/**
 * Clay IR v2 规范化、默认值与身份哈希。
 *
 * 职责：
 * - `normalizeNode()` / `createIR()` / `normalizeIR()`：把组件或外部输入规范化为唯一 IR v2 形状
 *   （补默认值、钳制盒半径/倒角、小写颜色、4 位量化、字段范围与 Plate 轮廓校验）；
 * - 新节点（cable/strap/frame/coil）只在 `kitVersion >= clay-kit/3` 时接受；
 * - `hashIR()` / `hashPalette()`：`sha256(canonicalJson(...))`，运行面内容身份。
 *
 * 边界：不负责 JSX/沙箱/门禁；不渲染；IR v1 明确拒绝（运行面不做旧版本兼容）。
 * 依赖方向：依赖 `ir.ts` 的 canonical JSON/量化与 `polygon.ts` 的轮廓谓词；禁止依赖渲染器。
 */

import { isPlainObject } from './json.js';
import { ClayIRInvalidError, canonicalJson, quantize4 } from './ir.js';
import { validatePlateContours } from './polygon.js';
import { sha256Hex } from './sha256.js';
import {
  CLAY_COIL_HANDEDNESS,
  CLAY_COMPONENT_LIMITS,
  CLAY_IR_FORMAT,
  CLAY_IR_VERSION,
  CLAY_KIT_V3_MAJOR,
  CLAY_KIT_VERSION,
  CLAY_STRAP_CAPS,
  CLAY_TUBE_CAPS,
  CLAY_UNITS,
  clayKitMajorVersion,
  coilPointCount,
  isClayKitV3NodeKind,
} from './types.js';
import type {
  ClayIR,
  ClayMaterial,
  ClayNode,
  ClayPalette,
  ClayTransform,
  HexColor,
  Vec2,
  Vec3,
} from './types.js';

/** 已退役的 IR 版本（v1 数据只做重新编译，不在运行面兼容）。 */
export const CLAY_IR_LEGACY_VERSION = 1 as const;

/**
 * 计算 IR 哈希。
 *
 * @param ir Clay IR（会被规范化后再序列化）。
 * @returns 64 位小写十六进制 `irHash`。
 */
export function hashIR(ir: ClayIR): string {
  return sha256Hex(canonicalJson(normalizeIR(ir)));
}

/**
 * 计算 palette 哈希（`renderKey` 的输入之一）。
 *
 * @param palette 九色 palette。
 * @returns 64 位小写十六进制。
 */
export function hashPalette(palette: ClayPalette): string {
  return sha256Hex(canonicalJson(normalizePalette(palette, 'palette')));
}

/** 读取数字并校验有限性。 */
function readNumber(value: unknown, path: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new ClayIRInvalidError(path, `必须是有限数字：${String(value)}`);
  }
  return value;
}

/** 读取带范围的数字。 */
function readBounded(
  value: unknown,
  path: string,
  bounds: { readonly min?: number; readonly max?: number; readonly exclusiveMin?: boolean },
): number {
  const numeric = readNumber(value, path);
  if (bounds.exclusiveMin === true ? numeric <= (bounds.min as number) : bounds.min !== undefined && numeric < bounds.min) {
    throw new ClayIRInvalidError(path, `必须 > ${String(bounds.min)}：${String(numeric)}`);
  }
  // canonical JSON 只保留 4 位小数：2π 等边界值量化后会略大于理论上界（6.2832 > 2π）。
  // 输入允许半个量化单位的容差，避免已量化 IR 在二次规范化时被自身拒绝；输出统一
  // 收紧到网格内的最大合法值，保证规范化产物不会被共享 schema 判为超限。
  if (bounds.max !== undefined && numeric > bounds.max + 0.00005) {
    throw new ClayIRInvalidError(path, `必须 ≤ ${String(bounds.max)}：${String(numeric)}`);
  }
  return quantizeWithinBounds(numeric, bounds);
}

/**
 * 量化到 1e-4，并把结果收紧到边界内的网格值。
 *
 * @remarks
 * `π`/`2π` 不是 1e-4 的整数倍，四舍五入会把合法边界推到上限之外（2π→6.2832）。
 * 上限向下、排他下界向上各钳一个量化单位以内，保证 IR 数字仍是 4 位小数且满足
 * `FiniteNumber`/`PositiveNumber` 契约；误差不超过 0.0001，不改变造型语义。
 *
 * @param numeric 已通过原始范围校验的有限数字。
 * @param bounds 与 schema 一致的边界。
 * @returns 网格内且不越界的数字。
 */
function quantizeWithinBounds(
  numeric: number,
  bounds: { readonly min?: number; readonly max?: number; readonly exclusiveMin?: boolean },
): number {
  let quantized = quantize4(numeric);
  if (bounds.max !== undefined) {
    const upper = Math.floor(bounds.max * 10_000) / 10_000;
    if (quantized > upper) {
      quantized = upper;
    }
  }
  if (bounds.exclusiveMin === true && bounds.min !== undefined && quantized <= bounds.min) {
    quantized = bounds.min + 0.0001;
  }
  return quantized;
}

/** 读取整数并做范围校验。 */
function readInteger(
  value: unknown,
  path: string,
  bounds: { readonly min: number; readonly max: number },
): number {
  const numeric = readNumber(value, path);
  if (!Number.isInteger(numeric)) {
    throw new ClayIRInvalidError(path, `必须是整数：${String(numeric)}`);
  }
  if (numeric < bounds.min || numeric > bounds.max) {
    throw new ClayIRInvalidError(path, `必须在 ${bounds.min}–${bounds.max} 内：${String(numeric)}`);
  }
  return numeric;
}

/** 读取 `[x, y, z]`。 */
function readVec3(value: unknown, path: string, options: { readonly positive?: boolean } = {}): Vec3 {
  if (!Array.isArray(value) || value.length !== 3) {
    throw new ClayIRInvalidError(path, '必须是 [x, y, z]');
  }
  const components = value.map((entry, index) => readNumber(entry, `${path}[${index}]`));
  if (options.positive === true && components.some((entry) => entry <= 0)) {
    throw new ClayIRInvalidError(path, '必须为正数向量');
  }
  const quantize = (entry: number): number =>
    quantizeWithinBounds(entry, options.positive === true ? { min: 0, exclusiveMin: true } : {});
  return [quantize(components[0] as number), quantize(components[1] as number), quantize(components[2] as number)];
}

/** 读取 `[x, y]`。 */
function readVec2(value: unknown, path: string, options: { readonly positive?: boolean } = {}): Vec2 {
  if (!Array.isArray(value) || value.length !== 2) {
    throw new ClayIRInvalidError(path, '必须是 [x, y]');
  }
  const components = value.map((entry, index) => readNumber(entry, `${path}[${index}]`));
  if (options.positive === true && components.some((entry) => entry <= 0)) {
    throw new ClayIRInvalidError(path, '必须为正数向量');
  }
  const quantize = (entry: number): number =>
    quantizeWithinBounds(entry, options.positive === true ? { min: 0, exclusiveMin: true } : {});
  return [quantize(components[0] as number), quantize(components[1] as number)];
}

/** 读取闭合轮廓（允许显式重复首点；输出不含重复首点）。 */
function readContour(value: unknown, path: string, maxPoints: number): Vec2[] {
  if (!Array.isArray(value)) {
    throw new ClayIRInvalidError(path, '必须是点列');
  }
  const points: Vec2[] = value.map((point, index) => {
    if (!Array.isArray(point) || point.length !== 2) {
      throw new ClayIRInvalidError(`${path}[${index}]`, '必须是 [x, y]');
    }
    return [
      quantize4(readNumber(point[0], `${path}[${index}][0]`)),
      quantize4(readNumber(point[1], `${path}[${index}][1]`)),
    ];
  });
  if (points.length > 1) {
    const first = points[0] as Vec2;
    const last = points[points.length - 1] as Vec2;
    if (first[0] === last[0] && first[1] === last[1]) {
      points.pop();
    }
  }
  if (points.length < CLAY_COMPONENT_LIMITS.plate.minPoints || points.length > maxPoints) {
    throw new ClayIRInvalidError(
      path,
      `点数必须在 ${CLAY_COMPONENT_LIMITS.plate.minPoints}–${maxPoints} 内（不含闭合重复点）`,
    );
  }
  return points;
}

/**
 * 校验已量化的折线路径无重复点、无零长度段。
 *
 * @param points 已量化点列。
 * @param path 错误路径前缀（`root.points`）。
 * @throws {@link ClayIRInvalidError} 路径退化时抛出。
 */
function assertPathGeometry(points: readonly Vec3[], path: string): void {
  const seen = new Map<string, number>();
  points.forEach((point, index) => {
    const key = `${point[0]},${point[1]},${point[2]}`;
    const first = seen.get(key);
    if (first !== undefined) {
      throw new ClayIRInvalidError(`${path}[${index}]`, `与 ${path}[${first}] 重复（路径不允许重复点）`);
    }
    seen.set(key, index);
    if (index === 0) {
      return;
    }
    const previous = points[index - 1] as Vec3;
    if (previous[0] === point[0] && previous[1] === point[1] && previous[2] === point[2]) {
      throw new ClayIRInvalidError(`${path}[${index}]`, `与 ${path}[${index - 1}] 构成零长度段`);
    }
  });
}

/** 读取折线点列（2–max 个有限 `[x,y,z]`；量化后拒绝重复点/零长度段）。 */
function readPath(value: unknown, path: string, min: number, max: number): Vec3[] {
  if (!Array.isArray(value)) {
    throw new ClayIRInvalidError(path, '必须是 [x,y,z] 点列');
  }
  if (value.length < min || value.length > max) {
    throw new ClayIRInvalidError(path, `点数必须在 ${min}–${max} 内：${value.length}`);
  }
  const points = value.map((point, index) => readVec3(point, `${path}[${index}]`));
  assertPathGeometry(points, path);
  return points;
}

/**
 * 校验 `strap.up` 可在每个顶点构造宽度方向（非零且不与切线平行）。
 *
 * @param points 已量化点列。
 * @param up 已量化 up 向量。
 * @param path `up` 字段路径。
 * @param pointsPath `points` 字段路径。
 * @throws {@link ClayIRInvalidError} 退化时抛出。
 */
function assertStrapFrames(points: readonly Vec3[], up: Vec3, path: string, pointsPath: string): void {
  const upLength = Math.hypot(up[0], up[1], up[2]);
  if (upLength === 0) {
    throw new ClayIRInvalidError(path, '不能是零向量（无法确定带宽方向）');
  }
  points.forEach((_, index) => {
    const before = points[Math.max(0, index - 1)] as Vec3;
    const after = points[Math.min(points.length - 1, index + 1)] as Vec3;
    const tangent: Vec3 = [after[0] - before[0], after[1] - before[1], after[2] - before[2]];
    const tangentLength = Math.hypot(tangent[0], tangent[1], tangent[2]);
    if (tangentLength === 0) {
      throw new ClayIRInvalidError(`${pointsPath}[${index}]`, '前后点重合，无法确定切线');
    }
    const cross: [number, number, number] = [
      up[1] * tangent[2] - up[2] * tangent[1],
      up[2] * tangent[0] - up[0] * tangent[2],
      up[0] * tangent[1] - up[1] * tangent[0],
    ];
    const crossLength = Math.hypot(cross[0], cross[1], cross[2]);
    if (crossLength <= 1e-6 * upLength * tangentLength) {
      throw new ClayIRInvalidError(path, `与 ${pointsPath}[${index}] 处切线平行，无法确定带宽方向`);
    }
  });
}

/** 读取枚举值（缺省返回 fallback）。 */
function readEnum<T extends string>(value: unknown, path: string, allowed: readonly T[], fallback: T): T {
  if (value === undefined) {
    return fallback;
  }
  if (typeof value !== 'string' || !(allowed as readonly string[]).includes(value)) {
    throw new ClayIRInvalidError(path, `必须是 ${allowed.join('/')}：${String(value)}`);
  }
  return value as T;
}

/** 向下取 1e-4 网格值（用于把圆角钳到边界内）。 */
function gridFloor(value: number): number {
  return Math.floor(value * 10_000) / 10_000;
}

/** 取严格小于给定值的最大 1e-4 网格值（用于保证内轮廓为正）。 */
function gridBelow(value: number): number {
  let grid = Math.ceil(value * 10_000) / 10_000;
  if (grid >= value) {
    grid -= 0.0001;
  }
  return Math.max(0, quantize4(grid));
}

/** 读取十六进制颜色（输出小写）。 */
function readHex(value: unknown, path: string): HexColor {
  if (typeof value !== 'string' || !/^#[0-9a-fA-F]{6}$/u.test(value)) {
    throw new ClayIRInvalidError(path, `颜色必须是 #RRGGBB：${String(value)}`);
  }
  return value.toLowerCase() as HexColor;
}

/** 规范化 transform（rotationDeg 在组件层已折算；IR 只保留弧度）。 */
function normalizeTransform(value: unknown, path: string): ClayTransform {
  const raw = isPlainObject(value) ? value : {};
  const position: Vec3 = raw['position'] === undefined ? [0, 0, 0] : readVec3(raw['position'], `${path}.position`);
  const rotation: Vec3 = raw['rotation'] === undefined ? [0, 0, 0] : readVec3(raw['rotation'], `${path}.rotation`);
  const scale: Vec3 = raw['scale'] === undefined ? [1, 1, 1] : readVec3(raw['scale'], `${path}.scale`, { positive: true });
  return { position, rotation, scale };
}

/** 规范化材质（缺省 roughness 0.86 / metalness 0）。 */
function normalizeMaterial(value: unknown, path: string): ClayMaterial {
  if (!isPlainObject(value)) {
    throw new ClayIRInvalidError(path, '缺少 material');
  }
  const color = readHex(value['color'], `${path}.color`);
  const roughness =
    value['roughness'] === undefined
      ? 0.86
      : readBounded(value['roughness'], `${path}.roughness`, { min: 0, max: 1 });
  const metalness =
    value['metalness'] === undefined
      ? 0
      : readBounded(value['metalness'], `${path}.metalness`, { min: 0, max: 1 });
  const material: ClayMaterial = { color, roughness, metalness };
  if (value['emissive'] !== undefined) {
    const emissive = readHex(value['emissive'], `${path}.emissive`);
    const emissiveIntensity =
      value['emissiveIntensity'] === undefined
        ? 1
        : readBounded(value['emissiveIntensity'], `${path}.emissiveIntensity`, { min: 0, max: 2 });
    return { ...material, emissive, emissiveIntensity };
  }
  if (value['opacity'] !== undefined) {
    const opacity = readBounded(value['opacity'], `${path}.opacity`, { min: 0.01, max: 1 });
    return { ...material, opacity };
  }
  return material;
}

/** 读取 children（数组可嵌套；自动展平）。 */
function readChildren(value: unknown, path: string, kitVersion: string): ClayNode[] {
  const flattened: unknown[] = [];
  const visit = (entry: unknown): void => {
    if (Array.isArray(entry)) {
      for (const item of entry) {
        visit(item);
      }
      return;
    }
    flattened.push(entry);
  };
  visit(value);
  if (flattened.length === 0) {
    throw new ClayIRInvalidError(path, 'group 至少需要 1 个子节点');
  }
  return flattened.map((child, index) => normalizeNode(child, `${path}[${index}]`, { kitVersion }));
}

/** {@link normalizeNode} 的选项。 */
export interface NormalizeNodeOptions {
  /** 目标 Kit 版本（默认当前 {@link CLAY_KIT_VERSION}）；新节点要求主版本 ≥3。 */
  readonly kitVersion?: string;
}

/**
 * 规范化单个节点（递归；补默认值、钳制 box 半径、量化数字、小写颜色）。
 *
 * @param value 原始节点（配方求值产物）。
 * @param path 错误路径前缀。
 * @param options Kit 版本门禁（新节点仅在 `clay-kit/3+` 可用）。
 * @returns 规范化后的节点。
 * @throws {@link ClayIRInvalidError} 结构/范围非法，或旧 kitVersion 出现新节点。
 */
export function normalizeNode(value: unknown, path = 'root', options: NormalizeNodeOptions = {}): ClayNode {
  if (!isPlainObject(value)) {
    throw new ClayIRInvalidError(path, '节点必须是对象');
  }
  const kitVersion = options.kitVersion ?? CLAY_KIT_VERSION;
  const kind = value['kind'];
  if (
    typeof kind === 'string' &&
    isClayKitV3NodeKind(kind) &&
    (clayKitMajorVersion(kitVersion) ?? 0) < CLAY_KIT_V3_MAJOR
  ) {
    throw new ClayIRInvalidError(
      `${path}.kind`,
      `节点 ${kind} 需要 kitVersion ≥ clay-kit/${CLAY_KIT_V3_MAJOR}（当前 ${kitVersion}）`,
    );
  }
  const transform = normalizeTransform(value['transform'], `${path}.transform`);
  switch (kind) {
    case 'group': {
      return {
        kind: 'group',
        transform,
        children: readChildren(value['children'], `${path}.children`, kitVersion),
      };
    }
    case 'box': {
      const size = readVec3(value['size'], `${path}.size`, { positive: true });
      const minDim = Math.min(...size);
      const requestedChamfer =
        value['chamfer'] === undefined ? 0 : readBounded(value['chamfer'], `${path}.chamfer`, { min: 0 });
      const requestedRadius =
        value['radius'] === undefined
          ? requestedChamfer > 0
            ? 0
            : CLAY_COMPONENT_LIMITS.box.defaultRadius
          : readBounded(value['radius'], `${path}.radius`, { min: 0 });
      if (requestedRadius > 0 && requestedChamfer > 0) {
        throw new ClayIRInvalidError(`${path}.chamfer`, 'chamfer 与 radius 只能二选一');
      }
      // 先按未量化值钳制再量化，避免 `min(size)/2.2` 边界被 4 位小数量化顶破。
      const radiusRaw = Math.min(requestedRadius, minDim / 2.2);
      const chamferRaw = Math.min(requestedChamfer, minDim / CLAY_COMPONENT_LIMITS.box.maxChamferRatio);
      const smoothness =
        value['smoothness'] === undefined
          ? 3
          : readInteger(value['smoothness'], `${path}.smoothness`, {
              min: CLAY_COMPONENT_LIMITS.box.minSmoothness,
              max: CLAY_COMPONENT_LIMITS.box.maxSmoothness,
            });
      return {
        kind: 'box',
        size,
        radius: quantize4(radiusRaw),
        chamfer: quantize4(chamferRaw),
        smoothness,
        transform,
        material: normalizeMaterial(value['material'], `${path}.material`),
      };
    }
    case 'cylinder': {
      const radiusTopRaw = value['radiusTop'];
      const radiusRaw = value['radius'];
      const radiusTop =
        radiusTopRaw === undefined
          ? radiusRaw === undefined
            ? 3
            : readBounded(radiusRaw, `${path}.radius`, { min: 0 })
          : readBounded(radiusTopRaw, `${path}.radiusTop`, { min: 0 });
      const radius =
        radiusRaw === undefined ? radiusTop : readBounded(radiusRaw, `${path}.radius`, { min: 0 });
      const height =
        value['height'] === undefined
          ? 10
          : readBounded(value['height'], `${path}.height`, { min: 0, exclusiveMin: true });
      const segments =
        value['segments'] === undefined
          ? CLAY_COMPONENT_LIMITS.cylinder.defaultSegments
          : readInteger(value['segments'], `${path}.segments`, {
              min: CLAY_COMPONENT_LIMITS.cylinder.minSegments,
              max: CLAY_COMPONENT_LIMITS.cylinder.maxSegments,
            });
      return {
        kind: 'cylinder',
        radius,
        radiusTop,
        height,
        segments,
        transform,
        material: normalizeMaterial(value['material'], `${path}.material`),
      };
    }
    case 'sphere': {
      const radius =
        value['radius'] === undefined
          ? 4
          : readBounded(value['radius'], `${path}.radius`, { min: 0, exclusiveMin: true });
      const thetaStart =
        value['thetaStart'] === undefined
          ? 0
          : readBounded(value['thetaStart'], `${path}.thetaStart`, { min: 0, max: Math.PI });
      const thetaLength =
        value['thetaLength'] === undefined
          ? quantizeWithinBounds(Math.PI, { max: Math.PI })
          : readBounded(value['thetaLength'], `${path}.thetaLength`, { min: 0, max: Math.PI, exclusiveMin: true });
      if (thetaStart + thetaLength > Math.PI + 0.0001) {
        throw new ClayIRInvalidError(`${path}.thetaLength`, 'thetaStart + thetaLength 不能超过 π');
      }
      const widthSegments =
        value['widthSegments'] === undefined
          ? 20
          : readInteger(value['widthSegments'], `${path}.widthSegments`, {
              min: CLAY_COMPONENT_LIMITS.sphere.minWidthSegments,
              max: CLAY_COMPONENT_LIMITS.sphere.maxWidthSegments,
            });
      const heightSegments =
        value['heightSegments'] === undefined
          ? 16
          : readInteger(value['heightSegments'], `${path}.heightSegments`, {
              min: CLAY_COMPONENT_LIMITS.sphere.minHeightSegments,
              max: CLAY_COMPONENT_LIMITS.sphere.maxHeightSegments,
            });
      return {
        kind: 'sphere',
        radius,
        widthSegments,
        heightSegments,
        thetaStart,
        thetaLength,
        transform,
        material: normalizeMaterial(value['material'], `${path}.material`),
      };
    }
    case 'lathe': {
      const rawPoints = value['points'];
      if (!Array.isArray(rawPoints)) {
        throw new ClayIRInvalidError(`${path}.points`, '必须是 [radius, y] 点列');
      }
      if (
        rawPoints.length < CLAY_COMPONENT_LIMITS.lathe.minPoints ||
        rawPoints.length > CLAY_COMPONENT_LIMITS.lathe.maxPoints
      ) {
        throw new ClayIRInvalidError(
          `${path}.points`,
          `点数必须在 ${CLAY_COMPONENT_LIMITS.lathe.minPoints}–${CLAY_COMPONENT_LIMITS.lathe.maxPoints} 内`,
        );
      }
      const points = rawPoints.map((point, index) => {
        if (!Array.isArray(point) || point.length !== 2) {
          throw new ClayIRInvalidError(`${path}.points[${index}]`, '必须是 [radius, y]');
        }
        const radius = readBounded(point[0], `${path}.points[${index}][0]`, { min: 0 });
        const y = readNumber(point[1], `${path}.points[${index}][1]`);
        return [radius, quantize4(y)] as const;
      });
      const segments =
        value['segments'] === undefined
          ? 28
          : readInteger(value['segments'], `${path}.segments`, {
              min: CLAY_COMPONENT_LIMITS.lathe.minSegments,
              max: CLAY_COMPONENT_LIMITS.lathe.maxSegments,
            });
      return {
        kind: 'lathe',
        points,
        segments,
        transform,
        material: normalizeMaterial(value['material'], `${path}.material`),
      };
    }
    case 'torus': {
      const radius =
        value['radius'] === undefined
          ? 5
          : readBounded(value['radius'], `${path}.radius`, { min: 0, exclusiveMin: true });
      const tube =
        value['tube'] === undefined
          ? 1
          : readBounded(value['tube'], `${path}.tube`, { min: 0, exclusiveMin: true });
      const radialSegments =
        value['radialSegments'] === undefined
          ? 8
          : readInteger(value['radialSegments'], `${path}.radialSegments`, {
              min: CLAY_COMPONENT_LIMITS.torus.minRadialSegments,
              max: CLAY_COMPONENT_LIMITS.torus.maxRadialSegments,
            });
      const tubularSegments =
        value['tubularSegments'] === undefined
          ? 24
          : readInteger(value['tubularSegments'], `${path}.tubularSegments`, {
              min: CLAY_COMPONENT_LIMITS.torus.minTubularSegments,
              max: CLAY_COMPONENT_LIMITS.torus.maxTubularSegments,
            });
      const arc =
        value['arc'] === undefined
          ? quantizeWithinBounds(Math.PI * 2, { max: Math.PI * 2 })
          : readBounded(value['arc'], `${path}.arc`, { min: 0, max: Math.PI * 2, exclusiveMin: true });
      return {
        kind: 'torus',
        radius,
        tube,
        radialSegments,
        tubularSegments,
        arc: quantizeWithinBounds(arc, { max: Math.PI * 2 }),
        transform,
        material: normalizeMaterial(value['material'], `${path}.material`),
      };
    }
    case 'circle': {
      const radius =
        value['radius'] === undefined
          ? 5
          : readBounded(value['radius'], `${path}.radius`, { min: 0, exclusiveMin: true });
      const innerRadius =
        value['innerRadius'] === undefined
          ? 0
          : readBounded(value['innerRadius'], `${path}.innerRadius`, { min: 0 });
      if (innerRadius >= radius) {
        throw new ClayIRInvalidError(`${path}.innerRadius`, 'innerRadius 必须小于 radius');
      }
      const segments =
        value['segments'] === undefined
          ? 24
          : readInteger(value['segments'], `${path}.segments`, {
              min: CLAY_COMPONENT_LIMITS.circle.minSegments,
              max: CLAY_COMPONENT_LIMITS.circle.maxSegments,
            });
      return {
        kind: 'circle',
        radius,
        innerRadius,
        segments,
        transform,
        material: normalizeMaterial(value['material'], `${path}.material`),
      };
    }
    case 'plate': {
      const points = readContour(value['points'], `${path}.points`, CLAY_COMPONENT_LIMITS.plate.maxPoints);
      const rawHoles = value['holes'] === undefined ? [] : value['holes'];
      if (!Array.isArray(rawHoles)) {
        throw new ClayIRInvalidError(`${path}.holes`, '必须是孔洞轮廓数组');
      }
      if (rawHoles.length > CLAY_COMPONENT_LIMITS.plate.maxHoles) {
        throw new ClayIRInvalidError(`${path}.holes`, `孔洞不能超过 ${CLAY_COMPONENT_LIMITS.plate.maxHoles} 个`);
      }
      const holes = rawHoles.map((hole, index) =>
        readContour(hole, `${path}.holes[${index}]`, CLAY_COMPONENT_LIMITS.plate.maxPoints),
      );
      const contourIssues = validatePlateContours(points, holes, CLAY_COMPONENT_LIMITS.plate.maxHoles);
      const firstIssue = contourIssues[0];
      if (firstIssue !== undefined) {
        throw new ClayIRInvalidError(`${path}.${firstIssue.path}`, firstIssue.message);
      }
      const thickness =
        value['thickness'] === undefined
          ? 0.6
          : readBounded(value['thickness'], `${path}.thickness`, { min: 0, exclusiveMin: true });
      return {
        kind: 'plate',
        points,
        holes,
        thickness,
        transform,
        material: normalizeMaterial(value['material'], `${path}.material`),
      };
    }
    case 'wedge': {
      const size = readVec2(value['size'], `${path}.size`, { positive: true });
      const height =
        value['height'] === undefined
          ? 5
          : readBounded(value['height'], `${path}.height`, { min: 0, exclusiveMin: true });
      const frontHeight =
        value['frontHeight'] === undefined
          ? 0
          : readBounded(value['frontHeight'], `${path}.frontHeight`, { min: 0 });
      if (frontHeight >= height) {
        throw new ClayIRInvalidError(`${path}.frontHeight`, 'frontHeight 必须小于 height');
      }
      return {
        kind: 'wedge',
        size,
        height,
        frontHeight,
        transform,
        material: normalizeMaterial(value['material'], `${path}.material`),
      };
    }
    case 'capsule': {
      const radius =
        value['radius'] === undefined
          ? 1.5
          : readBounded(value['radius'], `${path}.radius`, { min: 0, exclusiveMin: true });
      const length =
        value['length'] === undefined
          ? 4
          : readBounded(value['length'], `${path}.length`, { min: 0 });
      const radialSegments =
        value['radialSegments'] === undefined
          ? CLAY_COMPONENT_LIMITS.capsule.defaultRadialSegments
          : readInteger(value['radialSegments'], `${path}.radialSegments`, {
              min: CLAY_COMPONENT_LIMITS.capsule.minRadialSegments,
              max: CLAY_COMPONENT_LIMITS.capsule.maxRadialSegments,
            });
      const capSegments =
        value['capSegments'] === undefined
          ? CLAY_COMPONENT_LIMITS.capsule.defaultCapSegments
          : readInteger(value['capSegments'], `${path}.capSegments`, {
              min: CLAY_COMPONENT_LIMITS.capsule.minCapSegments,
              max: CLAY_COMPONENT_LIMITS.capsule.maxCapSegments,
            });
      return {
        kind: 'capsule',
        radius,
        length,
        radialSegments,
        capSegments,
        transform,
        material: normalizeMaterial(value['material'], `${path}.material`),
      };
    }
    case 'tube': {
      const outerRadius =
        value['outerRadius'] === undefined
          ? 3
          : readBounded(value['outerRadius'], `${path}.outerRadius`, { min: 0, exclusiveMin: true });
      const innerRadius =
        value['innerRadius'] === undefined
          ? 2
          : readBounded(value['innerRadius'], `${path}.innerRadius`, { min: 0, exclusiveMin: true });
      if (innerRadius >= outerRadius) {
        throw new ClayIRInvalidError(`${path}.innerRadius`, 'innerRadius 必须小于 outerRadius');
      }
      const height =
        value['height'] === undefined
          ? 10
          : readBounded(value['height'], `${path}.height`, { min: 0, exclusiveMin: true });
      const segments =
        value['segments'] === undefined
          ? CLAY_COMPONENT_LIMITS.tube.defaultSegments
          : readInteger(value['segments'], `${path}.segments`, {
              min: CLAY_COMPONENT_LIMITS.tube.minSegments,
              max: CLAY_COMPONENT_LIMITS.tube.maxSegments,
            });
      return {
        kind: 'tube',
        outerRadius,
        innerRadius,
        height,
        segments,
        transform,
        material: normalizeMaterial(value['material'], `${path}.material`),
      };
    }
    case 'cable': {
      const points = readPath(
        value['points'],
        `${path}.points`,
        CLAY_COMPONENT_LIMITS.cable.minPoints,
        CLAY_COMPONENT_LIMITS.cable.maxPoints,
      );
      if (value['radius'] === undefined) {
        throw new ClayIRInvalidError(`${path}.radius`, '缺少 radius（cable 必须 > 0）');
      }
      const radius = readBounded(value['radius'], `${path}.radius`, { min: 0, exclusiveMin: true });
      const cap = readEnum(value['cap'], `${path}.cap`, CLAY_TUBE_CAPS, 'flat');
      const radialSegments =
        value['radialSegments'] === undefined
          ? CLAY_COMPONENT_LIMITS.cable.defaultRadialSegments
          : readInteger(value['radialSegments'], `${path}.radialSegments`, {
              min: CLAY_COMPONENT_LIMITS.cable.minRadialSegments,
              max: CLAY_COMPONENT_LIMITS.cable.maxRadialSegments,
            });
      const capSegments =
        value['capSegments'] === undefined
          ? CLAY_COMPONENT_LIMITS.cable.defaultCapSegments
          : readInteger(value['capSegments'], `${path}.capSegments`, {
              min: CLAY_COMPONENT_LIMITS.cable.minCapSegments,
              max: CLAY_COMPONENT_LIMITS.cable.maxCapSegments,
            });
      return {
        kind: 'cable',
        points,
        radius,
        cap,
        radialSegments,
        capSegments,
        transform,
        material: normalizeMaterial(value['material'], `${path}.material`),
      };
    }
    case 'strap': {
      const points = readPath(
        value['points'],
        `${path}.points`,
        CLAY_COMPONENT_LIMITS.strap.minPoints,
        CLAY_COMPONENT_LIMITS.strap.maxPoints,
      );
      if (value['width'] === undefined) {
        throw new ClayIRInvalidError(`${path}.width`, '缺少 width（strap 必须 > 0）');
      }
      if (value['thickness'] === undefined) {
        throw new ClayIRInvalidError(`${path}.thickness`, '缺少 thickness（strap 必须 > 0）');
      }
      const width = readBounded(value['width'], `${path}.width`, { min: 0, exclusiveMin: true });
      const thickness = readBounded(value['thickness'], `${path}.thickness`, { min: 0, exclusiveMin: true });
      const up = value['up'] === undefined ? ([0, 1, 0] as Vec3) : readVec3(value['up'], `${path}.up`);
      assertStrapFrames(points, up, `${path}.up`, `${path}.points`);
      const cap = readEnum(value['cap'], `${path}.cap`, CLAY_STRAP_CAPS, 'flat');
      return {
        kind: 'strap',
        points,
        width,
        thickness,
        up,
        cap,
        transform,
        material: normalizeMaterial(value['material'], `${path}.material`),
      };
    }
    case 'frame': {
      if (value['width'] === undefined || value['height'] === undefined) {
        throw new ClayIRInvalidError(`${path}.width`, '缺少 width/height（frame 外轮廓必须为正）');
      }
      if (value['rimWidth'] === undefined) {
        throw new ClayIRInvalidError(`${path}.rimWidth`, '缺少 rimWidth（frame 框边宽必须 > 0）');
      }
      if (value['depth'] === undefined) {
        throw new ClayIRInvalidError(`${path}.depth`, '缺少 depth（frame 厚度必须 > 0）');
      }
      const widthRaw = readNumber(value['width'], `${path}.width`);
      const heightRaw = readNumber(value['height'], `${path}.height`);
      if (widthRaw <= 0) {
        throw new ClayIRInvalidError(`${path}.width`, `必须 > 0：${String(widthRaw)}`);
      }
      if (heightRaw <= 0) {
        throw new ClayIRInvalidError(`${path}.height`, `必须 > 0：${String(heightRaw)}`);
      }
      const cornerRadiusRaw =
        value['cornerRadius'] === undefined ? 0 : readNumber(value['cornerRadius'], `${path}.cornerRadius`);
      if (cornerRadiusRaw < 0) {
        throw new ClayIRInvalidError(`${path}.cornerRadius`, `必须 ≥ 0：${String(cornerRadiusRaw)}`);
      }
      const rimWidthRaw = readNumber(value['rimWidth'], `${path}.rimWidth`);
      if (rimWidthRaw <= 0) {
        throw new ClayIRInvalidError(`${path}.rimWidth`, `必须 > 0：${String(rimWidthRaw)}`);
      }
      const halfRaw = Math.min(widthRaw, heightRaw) / 2;
      if (cornerRadiusRaw > halfRaw) {
        throw new ClayIRInvalidError(
          `${path}.cornerRadius`,
          `cornerRadius 必须 ≤ min(width,height)/2 = ${halfRaw}：${String(cornerRadiusRaw)}`,
        );
      }
      if (rimWidthRaw >= halfRaw) {
        throw new ClayIRInvalidError(
          `${path}.rimWidth`,
          `rimWidth 必须小于 min(width,height)/2 = ${halfRaw}（否则内轮廓非正）：${String(rimWidthRaw)}`,
        );
      }
      const width = quantizeWithinBounds(widthRaw, { min: 0, exclusiveMin: true });
      const height = quantizeWithinBounds(heightRaw, { min: 0, exclusiveMin: true });
      const depth = readBounded(value['depth'], `${path}.depth`, { min: 0, exclusiveMin: true });
      // 4 位量化可能把严格边界内的值顶到边界上；按一个量化单位收紧，保证内外轮廓仍为正/对应。
      const half = Math.min(width, height) / 2;
      const cornerRadius = Math.min(quantize4(cornerRadiusRaw), gridFloor(half));
      const rimUpper = gridBelow(half);
      let rimWidth = quantizeWithinBounds(rimWidthRaw, { min: 0, exclusiveMin: true });
      if (rimWidth > rimUpper) {
        rimWidth = rimUpper;
      }
      if (rimWidth <= 0 || width - 2 * rimWidth <= 0 || height - 2 * rimWidth <= 0) {
        throw new ClayIRInvalidError(`${path}.rimWidth`, '内轮廓必须为正（rimWidth 相对 width/height 过大）');
      }
      const cornerSegments =
        value['cornerSegments'] === undefined
          ? CLAY_COMPONENT_LIMITS.frame.defaultCornerSegments
          : readInteger(value['cornerSegments'], `${path}.cornerSegments`, {
              min: CLAY_COMPONENT_LIMITS.frame.minCornerSegments,
              max: CLAY_COMPONENT_LIMITS.frame.maxCornerSegments,
            });
      return {
        kind: 'frame',
        width,
        height,
        cornerRadius,
        rimWidth,
        depth,
        cornerSegments,
        transform,
        material: normalizeMaterial(value['material'], `${path}.material`),
      };
    }
    case 'coil': {
      if (value['radius'] === undefined || value['wireRadius'] === undefined) {
        throw new ClayIRInvalidError(`${path}.radius`, '缺少 radius/wireRadius（coil 必须 > 0）');
      }
      if (value['turns'] === undefined || value['pitch'] === undefined) {
        throw new ClayIRInvalidError(`${path}.turns`, '缺少 turns/pitch（coil 螺旋参数必须 > 0）');
      }
      const radius = readBounded(value['radius'], `${path}.radius`, { min: 0, exclusiveMin: true });
      const wireRadius = readBounded(value['wireRadius'], `${path}.wireRadius`, { min: 0, exclusiveMin: true });
      const turns = readBounded(value['turns'], `${path}.turns`, {
        min: 0,
        max: CLAY_COMPONENT_LIMITS.coil.maxTurns,
        exclusiveMin: true,
      });
      const pitch = readBounded(value['pitch'], `${path}.pitch`, { min: 0, exclusiveMin: true });
      const segmentsPerTurn =
        value['segmentsPerTurn'] === undefined
          ? CLAY_COMPONENT_LIMITS.coil.defaultSegmentsPerTurn
          : readInteger(value['segmentsPerTurn'], `${path}.segmentsPerTurn`, {
              min: CLAY_COMPONENT_LIMITS.coil.minSegmentsPerTurn,
              max: CLAY_COMPONENT_LIMITS.coil.maxSegmentsPerTurn,
            });
      const radialSegments =
        value['radialSegments'] === undefined
          ? CLAY_COMPONENT_LIMITS.coil.defaultRadialSegments
          : readInteger(value['radialSegments'], `${path}.radialSegments`, {
              min: CLAY_COMPONENT_LIMITS.coil.minRadialSegments,
              max: CLAY_COMPONENT_LIMITS.coil.maxRadialSegments,
            });
      const cap = readEnum(value['cap'], `${path}.cap`, CLAY_TUBE_CAPS, 'flat');
      const capSegments =
        value['capSegments'] === undefined
          ? CLAY_COMPONENT_LIMITS.coil.defaultCapSegments
          : readInteger(value['capSegments'], `${path}.capSegments`, {
              min: CLAY_COMPONENT_LIMITS.coil.minCapSegments,
              max: CLAY_COMPONENT_LIMITS.coil.maxCapSegments,
            });
      const handedness = readEnum(value['handedness'], `${path}.handedness`, CLAY_COIL_HANDEDNESS, 'right');
      const pointCount = coilPointCount(turns, segmentsPerTurn);
      if (pointCount > CLAY_COMPONENT_LIMITS.coil.maxPoints) {
        throw new ClayIRInvalidError(
          `${path}.turns`,
          `中心线 ${pointCount} 点超过上限 ${CLAY_COMPONENT_LIMITS.coil.maxPoints}`,
        );
      }
      return {
        kind: 'coil',
        radius,
        wireRadius,
        turns,
        pitch,
        segmentsPerTurn,
        radialSegments,
        cap,
        capSegments,
        handedness,
        transform,
        material: normalizeMaterial(value['material'], `${path}.material`),
      };
    }
    default:
      throw new ClayIRInvalidError(`${path}.kind`, `未知节点类型：${String(kind)}`);
  }
}

/** 规范化 palette（九色、小写、固定语义色可选覆盖但必须是合法 hex）。 */
export function normalizePalette(value: unknown, path = 'palette'): ClayPalette {
  if (!isPlainObject(value)) {
    throw new ClayIRInvalidError(path, 'palette 必须是对象');
  }
  const keys = ['primary', 'secondary', 'accent', 'paper', 'ink', 'light', 'dark', 'rubber', 'glow'] as const;
  const result = {} as Record<(typeof keys)[number], HexColor>;
  for (const key of keys) {
    result[key] = readHex(value[key], `${path}.${key}`);
  }
  return result as unknown as ClayPalette;
}

/**
 * 组装并规范化完整 IR。
 *
 * @param root 根节点（配方返回值）。
 * @param palette 九色 palette（通常为 `palette(props.color)`）。
 * @param kitVersion 覆盖 kit 版本（默认当前 {@link CLAY_KIT_VERSION}；重编译历史 IR 时使用）。
 * @returns 规范化后的 {@link ClayIR}。
 */
export function createIR(root: unknown, palette: unknown, kitVersion: string = CLAY_KIT_VERSION): ClayIR {
  return {
    format: CLAY_IR_FORMAT,
    version: CLAY_IR_VERSION,
    kitVersion,
    units: CLAY_UNITS,
    palette: normalizePalette(palette, 'palette'),
    root: normalizeNode(root, 'root', { kitVersion }),
  };
}

/**
 * 规范化已有 IR（校验 format/version/units 与 palette）。
 *
 * @param value 原始 IR。
 * @returns 规范化后的 IR。
 * @throws {@link ClayIRInvalidError} 结构非法。
 */
export function normalizeIR(value: unknown): ClayIR {
  if (!isPlainObject(value)) {
    throw new ClayIRInvalidError('$', 'IR 必须是对象');
  }
  if (value['format'] !== CLAY_IR_FORMAT) {
    throw new ClayIRInvalidError('format', `format 必须是 ${CLAY_IR_FORMAT}`);
  }
  if (value['version'] === CLAY_IR_LEGACY_VERSION) {
    throw new ClayIRInvalidError(
      'version',
      'IR v1 已退役：运行面只接受 IR v2；v1 数据需重新编译，不提供运行期兼容/只读回退',
    );
  }
  if (value['version'] !== CLAY_IR_VERSION) {
    throw new ClayIRInvalidError('version', `version 必须是 ${CLAY_IR_VERSION}`);
  }
  if (value['units'] !== CLAY_UNITS) {
    throw new ClayIRInvalidError('units', `units 必须是 ${CLAY_UNITS}`);
  }
  const kitVersion = value['kitVersion'];
  if (typeof kitVersion !== 'string' || !/^clay-kit\/[0-9]+$/u.test(kitVersion)) {
    throw new ClayIRInvalidError('kitVersion', `kitVersion 非法：${String(kitVersion)}`);
  }
  return {
    format: CLAY_IR_FORMAT,
    version: CLAY_IR_VERSION,
    kitVersion,
    units: CLAY_UNITS,
    palette: normalizePalette(value['palette'], 'palette'),
    root: normalizeNode(value['root'], 'root', { kitVersion }),
  };
}
