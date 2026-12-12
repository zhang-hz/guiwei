/**
 * S7–S8：Clay IR 结构规范化 + 底部中心归一化。
 *
 * 职责：把沙箱返回的原始 IR 对象变成**规范、可复现**的 IR：
 * 严格字段白名单（与 04 章 JSON Schema 对齐）、默认值补全、数字量化 1e-4、颜色小写归一、
 * 段数/圆角范围校验（非法即 error，不静默夹取）、底部中心（y=0、XZ 居中）平移。
 *
 * 约束：规范化不改变造型语义；`kitVersion` 必须与当前 `@guiwei/clay-kit` 一致；
 * 新节点（cable/strap/frame/coil）仅在 `kitVersion ≥ clay-kit/3` 时接受；
 * 任何未知字段/非法类型都 fail-closed，防原型污染与 schema 漂移。
 */
import {
  CLAY_COIL_HANDEDNESS,
  CLAY_COMPONENT_LIMITS,
  CLAY_KIT_V3_MAJOR,
  CLAY_STRAP_CAPS,
  CLAY_TUBE_CAPS,
  clayKitMajorVersion,
  coilPointCount,
  isClayKitV3NodeKind,
  validatePlateContours,
} from '@guiwei/clay-kit';

import { normalizeHexColor, quantize4, QUANTUM, utf8Bytes } from './canonical.js';
import { CLAY_CODES, errorIssue, warningIssue } from './errors.js';
import { measureScene, matrixFromTransform, type SceneMeasurement } from './measure.js';
import type {
  ClayIssue,
  ClayMaterial,
  ClayNode,
  ClayPalette,
  ClayScene,
  ClayTransform,
  Vec2,
  Vec3,
} from './types.js';
import { CLAY_IR_FORMAT, CLAY_IR_VERSION, CLAY_LIMITS } from './types.js';

/** 规范化结果。 */
export interface NormalizeResult {
  readonly ok: boolean;
  readonly scene: ClayScene | null;
  readonly issues: readonly ClayIssue[];
}

/** 内部收集器。 */
interface Collector {
  readonly issues: ClayIssue[];
  error: (code: keyof typeof CLAY_CODES, path: string, message: string, hint?: string) => void;
  warning: (code: keyof typeof CLAY_CODES, path: string, message: string, hint?: string) => void;
}

/** 创建收集器。 */
function createCollector(): Collector {
  const issues: ClayIssue[] = [];
  return {
    issues,
    error(code, path, message, hint) {
      issues.push(errorIssue(CLAY_CODES[code], path, message, hint === undefined ? {} : { hint }));
    },
    warning(code, path, message, hint) {
      issues.push(warningIssue(CLAY_CODES[code], path, message, hint === undefined ? {} : { hint }));
    },
  };
}

/** 校验对象形态（普通对象、非数组、非 null）。 */
function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 拒绝未知字段（additionalProperties=false）。 */
function assertKeys(record: Record<string, unknown>, allowed: readonly string[], path: string, collector: Collector): void {
  for (const key of Object.keys(record)) {
    if (!allowed.includes(key)) {
      collector.error('irFieldInvalid', `${path}.${key}`, `未知字段「${key}」`, `允许字段：${allowed.join('/')}`);
    }
  }
}

/**
 * 量化到 1e-4，并把结果收紧到 schema 边界内的 1e-4 网格值。
 *
 * @remarks
 * IR schema 的上限 `π`/`2π` 不是 1e-4 的整数倍，直接四舍五入会把合法边界值推到
 * 上限之外（`2π → 6.2832 > 2π`）。这里向下钳到网格上的最大合法值，误差小于一个
 * 量化单位（0.0001），既保持“IR 数字 4 位小数”契约，也不放宽 schema 上限。
 * 下界同理：大于 0 的极小值量化后为 0 会违反 `PositiveNumber`，钳到最小网格值。
 *
 * @param value 已通过原始范围校验的有限数字。
 * @param options 与 schema 一致的边界；`exclusiveMin` 只与 `min` 同时生效。
 * @returns 1e-4 网格内、且不越界的数字。
 */
function quantizeWithinBounds(value: number, options: { min?: number; max?: number; exclusiveMin?: boolean } = {}): number {
  let quantized = quantize4(value);
  if (options.max !== undefined) {
    const upper = Math.floor(options.max * QUANTUM) / QUANTUM;
    if (quantized > upper) {
      quantized = upper;
    }
  }
  if (options.exclusiveMin === true && options.min !== undefined && quantized <= options.min) {
    quantized = options.min + 1 / QUANTUM;
  }
  return Object.is(quantized, -0) ? 0 : quantized;
}

/** 读取有限数字并量化；失败返回 null。 */
function readNumber(value: unknown, path: string, collector: Collector, options: { min?: number; max?: number; exclusiveMin?: boolean } = {}): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    collector.error('irNumberInvalid', path, '必须是有限数字');
    return null;
  }
  if (options.min !== undefined) {
    if (options.exclusiveMin === true ? value <= options.min : value < options.min) {
      collector.error('irNumberInvalid', path, `必须 ${options.exclusiveMin === true ? '>' : '≥'} ${options.min}`);
      return null;
    }
  }
  if (options.max !== undefined && value > options.max) {
    collector.error('irNumberInvalid', path, `必须 ≤ ${options.max}`);
    return null;
  }
  return quantizeWithinBounds(value, options);
}

/** 读取 vec3。 */
function readVec3(value: unknown, path: string, collector: Collector, options: { positive?: boolean } = {}): Vec3 | null {
  if (!Array.isArray(value) || value.length !== 3) {
    collector.error('irTransformInvalid', path, '必须是 [x,y,z]');
    return null;
  }
  const out: number[] = [];
  let valid = true;
  for (let index = 0; index < 3; index += 1) {
    const entry = value[index] as unknown;
    const read = readNumber(entry, `${path}[${index}]`, collector, options.positive === true ? { min: 0, exclusiveMin: true } : {});
    if (read === null) {
      valid = false;
      out.push(0);
    } else {
      out.push(read);
    }
  }
  return valid ? (out as [number, number, number]) : null;
}

/** 读取二维点。 */
function readVec2(value: unknown, path: string, collector: Collector, options: { positive?: boolean } = {}): Vec2 | null {
  if (!Array.isArray(value) || value.length !== 2) {
    collector.error('irFieldInvalid', path, '必须是 [x, y]');
    return null;
  }
  const out: number[] = [];
  let valid = true;
  for (let index = 0; index < 2; index += 1) {
    const read = readNumber(value[index], `${path}[${index}]`, collector, options.positive === true ? { min: 0, exclusiveMin: true } : {});
    if (read === null) {
      valid = false;
      out.push(0);
    } else {
      out.push(read);
    }
  }
  return valid ? (out as Vec2) : null;
}

/**
 * 读取闭合轮廓（允许显式重复首点；输出不含重复首点）。
 *
 * @param value 原始点列。
 * @param path 错误路径前缀。
 * @param collector issue 收集器。
 * @returns 规范化点列；非法时为 null。
 */
function readContour(value: unknown, path: string, collector: Collector): Vec2[] | null {
  if (!Array.isArray(value)) {
    collector.error('irFieldInvalid', path, '必须是点列');
    return null;
  }
  const points: Vec2[] = [];
  let valid = true;
  value.forEach((point, index) => {
    if (!Array.isArray(point) || point.length !== 2) {
      collector.error('irFieldInvalid', `${path}[${index}]`, '必须是 [x, y]');
      valid = false;
      return;
    }
    const x = readNumber(point[0], `${path}[${index}][0]`, collector);
    const y = readNumber(point[1], `${path}[${index}][1]`, collector);
    if (x === null || y === null) {
      valid = false;
      return;
    }
    points.push([x, y]);
  });
  if (!valid) {
    return null;
  }
  if (points.length > 1) {
    const first = points[0] as Vec2;
    const last = points[points.length - 1] as Vec2;
    if (first[0] === last[0] && first[1] === last[1]) {
      points.pop();
    }
  }
  if (points.length < CLAY_COMPONENT_LIMITS.plate.minPoints || points.length > CLAY_COMPONENT_LIMITS.plate.maxPoints) {
    collector.error(
      'irFieldInvalid',
      path,
      `点数必须在 ${CLAY_COMPONENT_LIMITS.plate.minPoints}–${CLAY_COMPONENT_LIMITS.plate.maxPoints} 内（不含闭合重复点）`,
    );
    return null;
  }
  return points;
}

/** 读取有限数字但不量化（用于需要原始值做跨字段严格比较的字段）。 */
function readRawNumber(value: unknown, path: string, collector: Collector): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    collector.error('irNumberInvalid', path, '必须是有限数字');
    return null;
  }
  return value;
}

/** 读取枚举值（缺省返回 fallback）。 */
function readEnum<T extends string>(
  value: unknown,
  path: string,
  collector: Collector,
  allowed: readonly T[],
  fallback: T,
): T {
  if (value === undefined) {
    return fallback;
  }
  if (typeof value !== 'string' || !(allowed as readonly string[]).includes(value)) {
    collector.error('irFieldInvalid', path, `必须是 ${allowed.join('/')}`);
    return fallback;
  }
  return value as T;
}

/** 校验已量化折线路径无重复点、无零长度段。 */
function assertPathGeometry(points: readonly Vec3[], path: string, collector: Collector): boolean {
  let valid = true;
  const seen = new Map<string, number>();
  points.forEach((point, index) => {
    const key = `${point[0]},${point[1]},${point[2]}`;
    const first = seen.get(key);
    if (first !== undefined) {
      collector.error('irFieldInvalid', `${path}[${index}]`, `与 ${path}[${first}] 重复（路径不允许重复点）`);
      valid = false;
    } else {
      seen.set(key, index);
    }
    if (index === 0) {
      return;
    }
    const previous = points[index - 1] as Vec3;
    if (previous[0] === point[0] && previous[1] === point[1] && previous[2] === point[2]) {
      collector.error('irFieldInvalid', `${path}[${index}]`, `与 ${path}[${index - 1}] 构成零长度段`);
      valid = false;
    }
  });
  return valid;
}

/** 读取折线点列（2–max 个有限 `[x,y,z]`；量化后拒绝重复点/零长度段）。 */
function readPath(
  value: unknown,
  path: string,
  collector: Collector,
  min: number,
  max: number,
): Vec3[] | null {
  if (!Array.isArray(value)) {
    collector.error('irFieldInvalid', path, '必须是 [x,y,z] 点列');
    return null;
  }
  if (value.length < min || value.length > max) {
    collector.error('irFieldInvalid', path, `点数必须在 ${min}–${max} 内（接收 ${value.length}）`);
    return null;
  }
  const points: Vec3[] = [];
  let valid = true;
  value.forEach((point, index) => {
    if (!Array.isArray(point) || point.length !== 3) {
      collector.error('irFieldInvalid', `${path}[${index}]`, '必须是 [x, y, z]');
      valid = false;
      return;
    }
    const x = readNumber(point[0], `${path}[${index}][0]`, collector);
    const y = readNumber(point[1], `${path}[${index}][1]`, collector);
    const z = readNumber(point[2], `${path}[${index}][2]`, collector);
    if (x === null || y === null || z === null) {
      valid = false;
      return;
    }
    points.push([x, y, z]);
  });
  if (!valid || !assertPathGeometry(points, path, collector)) {
    return null;
  }
  return points;
}

/** 校验 `strap.up` 可在每个顶点构造宽度方向。 */
function assertStrapFrames(
  points: readonly Vec3[],
  up: Vec3,
  upPath: string,
  pointsPath: string,
  collector: Collector,
): boolean {
  const upLength = Math.hypot(up[0], up[1], up[2]);
  if (upLength === 0) {
    collector.error('irFieldInvalid', upPath, '不能是零向量（无法确定带宽方向）');
    return false;
  }
  let valid = true;
  points.forEach((_, index) => {
    const before = points[Math.max(0, index - 1)] as Vec3;
    const after = points[Math.min(points.length - 1, index + 1)] as Vec3;
    const tangent: Vec3 = [after[0] - before[0], after[1] - before[1], after[2] - before[2]];
    const tangentLength = Math.hypot(tangent[0], tangent[1], tangent[2]);
    if (tangentLength === 0) {
      collector.error('irFieldInvalid', `${pointsPath}[${index}]`, '前后点重合，无法确定切线');
      valid = false;
      return;
    }
    const cross: [number, number, number] = [
      up[1] * tangent[2] - up[2] * tangent[1],
      up[2] * tangent[0] - up[0] * tangent[2],
      up[0] * tangent[1] - up[1] * tangent[0],
    ];
    const crossLength = Math.hypot(cross[0], cross[1], cross[2]);
    if (crossLength <= 1e-6 * upLength * tangentLength) {
      collector.error('irFieldInvalid', upPath, `与 ${pointsPath}[${index}] 处切线平行，无法确定带宽方向`);
      valid = false;
    }
  });
  return valid;
}

/** 向下取 1e-4 网格值。 */
function gridFloor(value: number): number {
  return Math.floor(value * QUANTUM) / QUANTUM;
}

/** 取严格小于给定值的最大 1e-4 网格值。 */
function gridBelow(value: number): number {
  let grid = Math.ceil(value * QUANTUM) / QUANTUM;
  if (grid >= value) {
    grid -= 1 / QUANTUM;
  }
  return Math.max(0, quantize4(grid));
}

/** 读取 transform。 */
function readTransform(value: unknown, path: string, collector: Collector): ClayTransform | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (!isPlainObject(value)) {
    collector.error('irTransformInvalid', path, 'transform 必须是对象');
    return undefined;
  }
  assertKeys(value, ['position', 'rotation', 'scale'], path, collector);
  const position = value['position'] === undefined ? undefined : readVec3(value['position'], `${path}.position`, collector);
  const rotation = value['rotation'] === undefined ? undefined : readVec3(value['rotation'], `${path}.rotation`, collector);
  const scale = value['scale'] === undefined ? undefined : readVec3(value['scale'], `${path}.scale`, collector, { positive: true });
  return {
    ...(position === null || position === undefined ? {} : { position }),
    ...(rotation === null || rotation === undefined ? {} : { rotation }),
    ...(scale === null || scale === undefined ? {} : { scale }),
  };
}

/** 读取材质。 */
function readMaterial(value: unknown, path: string, collector: Collector): ClayMaterial | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (!isPlainObject(value)) {
    collector.error('irFieldInvalid', path, 'material 必须是对象');
    return undefined;
  }
  assertKeys(value, ['color', 'roughness', 'metalness', 'emissive', 'emissiveIntensity', 'opacity'], path, collector);
  const color = normalizeHexColor(value['color']);
  if (color === null) {
    collector.error('irColorMissing', `${path}.color`, '部件缺少合法 #RRGGBB 颜色', '用 shade(props.color, amount) 或 palette().* 派生');
    return undefined;
  }
  const material: ClayMaterial = {
    color,
    roughness: value['roughness'] === undefined ? 0.86 : (readNumber(value['roughness'], `${path}.roughness`, collector, { min: 0, max: 1 }) ?? 0.86),
    metalness: value['metalness'] === undefined ? 0 : (readNumber(value['metalness'], `${path}.metalness`, collector, { min: 0, max: 1 }) ?? 0),
  };
  let emissiveFields: { emissive?: string; emissiveIntensity?: number } = {};
  if (value['emissive'] !== undefined) {
    const emissive = normalizeHexColor(value['emissive']);
    if (emissive === null) {
      collector.error('irColorInvalid', `${path}.emissive`, 'emissive 必须是 #RRGGBB');
    } else {
      const emissiveIntensity =
        value['emissiveIntensity'] === undefined
          ? 1
          : (readNumber(value['emissiveIntensity'], `${path}.emissiveIntensity`, collector, { min: 0, max: 2 }) ?? 1);
      emissiveFields = { emissive, emissiveIntensity };
    }
  }
  let opacityField: { opacity?: number } = {};
  if (value['opacity'] !== undefined) {
    const opacity = readNumber(value['opacity'], `${path}.opacity`, collector, { min: 0.01, max: 1 });
    if (opacity !== null) {
      opacityField = { opacity };
    }
  }
  return { ...material, ...emissiveFields, ...opacityField };
}

/** 读取段数（整数范围）。 */
function readSegment(value: unknown, path: string, collector: Collector, min: number, max: number): number | null {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    collector.error('irSegmentsInvalid', path, `段数必须是 ${min}–${max} 的整数`);
    return null;
  }
  return value;
}

/** 规范化一个节点。 */
function normalizeNode(
  raw: unknown,
  path: string,
  collector: Collector,
  depth: number,
  kitVersion: string,
): ClayNode | null {
  if (!isPlainObject(raw)) {
    collector.error('irInvalid', path, '节点必须是对象');
    return null;
  }
  if (depth > CLAY_LIMITS.maxDepth) {
    collector.error('budgetDepth', path, `IR 深度超过 ${CLAY_LIMITS.maxDepth}`);
    return null;
  }
  const kind = raw['kind'];
  if (
    typeof kind !== 'string' ||
    ![
      'group',
      'box',
      'cylinder',
      'sphere',
      'lathe',
      'torus',
      'circle',
      'plate',
      'wedge',
      'capsule',
      'tube',
      'cable',
      'strap',
      'frame',
      'coil',
    ].includes(kind)
  ) {
    collector.error('irKindInvalid', `${path}.kind`, `未知节点类型「${String(kind)}」`);
    return null;
  }
  if (isClayKitV3NodeKind(kind) && (clayKitMajorVersion(kitVersion) ?? 0) < CLAY_KIT_V3_MAJOR) {
    collector.error(
      'versionUnsupported',
      `${path}.kind`,
      `节点 ${kind} 需要 kitVersion ≥ clay-kit/${CLAY_KIT_V3_MAJOR}（当前 ${kitVersion}）`,
    );
    return null;
  }
  const transform = readTransform(raw['transform'], `${path}.transform`, collector);
  if (kind === 'group') {
    assertKeys(raw, ['kind', 'transform', 'children'], path, collector);
    const childrenRaw = raw['children'];
    if (!Array.isArray(childrenRaw) || childrenRaw.length < 1) {
      collector.error('irFieldInvalid', `${path}.children`, 'group 必须至少 1 个子节点');
      return null;
    }
    const children: ClayNode[] = [];
    childrenRaw.forEach((child, index) => {
      const normalized = normalizeNode(child, `${path}.children[${index}]`, collector, depth + 1, kitVersion);
      if (normalized !== null) {
        children.push(normalized);
      }
    });
    if (children.length === 0) {
      return null;
    }
    return { kind: 'group', ...(transform === undefined ? {} : { transform }), children };
  }
  const material = readMaterial(raw['material'], `${path}.material`, collector);
  if (material === undefined) {
    collector.error('irColorMissing', `${path}.material`, '部件缺少材质/颜色', '所有 kit 组件都会派生颜色；不要手写 IR');
    return null;
  }
  switch (kind) {
    case 'box': {
      assertKeys(raw, ['kind', 'size', 'radius', 'chamfer', 'smoothness', 'transform', 'material'], path, collector);
      const size = readVec3(raw['size'], `${path}.size`, collector, { positive: true });
      if (size === null) {
        return null;
      }
      const minSize = Math.min(...size);
      const smoothness =
        raw['smoothness'] === undefined ? 3 : (readSegment(raw['smoothness'], `${path}.smoothness`, collector, 1, 6) ?? 3);
      let chamfer = 0;
      if (raw['chamfer'] !== undefined) {
        const declared = readNumber(raw['chamfer'], `${path}.chamfer`, collector, { min: 0, max: 100 });
        if (declared === null) {
          return null;
        }
        chamfer = declared === 0 ? 0 : quantize4(Math.min(declared, minSize / CLAY_COMPONENT_LIMITS.box.maxChamferRatio));
      }
      let radius = 0;
      if (raw['radius'] !== undefined) {
        const declared = readNumber(raw['radius'], `${path}.radius`, collector, { min: 0, max: 100 });
        if (declared === null) {
          return null;
        }
        radius = declared === 0 ? 0 : quantize4(Math.min(declared, minSize / 2.2));
      } else if (chamfer === 0) {
        radius = quantize4(Math.min(CLAY_COMPONENT_LIMITS.box.defaultRadius, minSize / 2.2));
      }
      if (radius > 0 && chamfer > 0) {
        collector.error('irFieldInvalid', `${path}.chamfer`, 'chamfer 与 radius 只能二选一');
        return null;
      }
      return {
        kind: 'box',
        size,
        radius,
        chamfer,
        smoothness,
        ...(transform === undefined ? {} : { transform }),
        material,
      };
    }
    case 'cylinder': {
      assertKeys(raw, ['kind', 'radius', 'radiusTop', 'height', 'segments', 'transform', 'material'], path, collector);
      const height = readNumber(raw['height'], `${path}.height`, collector, { min: 0, exclusiveMin: true });
      const radius = raw['radius'] === undefined ? 0 : readNumber(raw['radius'], `${path}.radius`, collector, { min: 0 });
      const radiusTop =
        raw['radiusTop'] === undefined ? radius : readNumber(raw['radiusTop'], `${path}.radiusTop`, collector, { min: 0 });
      const segments =
        raw['segments'] === undefined ? 24 : (readSegment(raw['segments'], `${path}.segments`, collector, 3, 96) ?? 24);
      if (height === null || radius === null || radiusTop === null) {
        return null;
      }
      return {
        kind: 'cylinder',
        radius,
        radiusTop,
        height,
        segments,
        ...(transform === undefined ? {} : { transform }),
        material,
      };
    }
    case 'sphere': {
      assertKeys(raw, ['kind', 'radius', 'widthSegments', 'heightSegments', 'thetaStart', 'thetaLength', 'transform', 'material'], path, collector);
      const radius = readNumber(raw['radius'], `${path}.radius`, collector, { min: 0, exclusiveMin: true });
      const widthSegments =
        raw['widthSegments'] === undefined ? 20 : (readSegment(raw['widthSegments'], `${path}.widthSegments`, collector, 3, 96) ?? 20);
      const heightSegments =
        raw['heightSegments'] === undefined ? 16 : (readSegment(raw['heightSegments'], `${path}.heightSegments`, collector, 2, 96) ?? 16);
      const thetaStart =
        raw['thetaStart'] === undefined ? 0 : readNumber(raw['thetaStart'], `${path}.thetaStart`, collector, { min: 0, max: Math.PI });
      const thetaLength =
        raw['thetaLength'] === undefined
          ? quantizeWithinBounds(Math.PI, { max: Math.PI })
          : readNumber(raw['thetaLength'], `${path}.thetaLength`, collector, { min: 0, max: Math.PI, exclusiveMin: true });
      if (radius === null || thetaStart === null || thetaLength === null) {
        return null;
      }
      if (thetaStart + thetaLength > Math.PI + 0.0001) {
        collector.error('irFieldInvalid', `${path}.thetaLength`, 'thetaStart + thetaLength 不能超过 π');
        return null;
      }
      return {
        kind: 'sphere',
        radius,
        widthSegments,
        heightSegments,
        thetaStart,
        thetaLength,
        ...(transform === undefined ? {} : { transform }),
        material,
      };
    }
    case 'lathe': {
      assertKeys(raw, ['kind', 'points', 'segments', 'transform', 'material'], path, collector);
      const pointsRaw = raw['points'];
      if (!Array.isArray(pointsRaw) || pointsRaw.length < 2 || pointsRaw.length > 64) {
        collector.error('irFieldInvalid', `${path}.points`, 'points 必须是 2–64 个 [radius,y]');
        return null;
      }
      const points: [number, number][] = [];
      let valid = true;
      pointsRaw.forEach((point, index) => {
        if (!Array.isArray(point) || point.length !== 2) {
          collector.error('irFieldInvalid', `${path}.points[${index}]`, '必须是 [radius,y]');
          valid = false;
          return;
        }
        const radius = readNumber(point[0], `${path}.points[${index}][0]`, collector, { min: 0 });
        const y = readNumber(point[1], `${path}.points[${index}][1]`, collector);
        if (radius === null || y === null) {
          valid = false;
          return;
        }
        points.push([radius, y]);
      });
      if (!valid) {
        return null;
      }
      const segments =
        raw['segments'] === undefined ? 28 : (readSegment(raw['segments'], `${path}.segments`, collector, 3, 96) ?? 28);
      return { kind: 'lathe', points, segments, ...(transform === undefined ? {} : { transform }), material };
    }
    case 'torus': {
      assertKeys(raw, ['kind', 'radius', 'tube', 'radialSegments', 'tubularSegments', 'arc', 'transform', 'material'], path, collector);
      const radius = raw['radius'] === undefined ? 5 : readNumber(raw['radius'], `${path}.radius`, collector, { min: 0, exclusiveMin: true });
      const tube = raw['tube'] === undefined ? 1 : readNumber(raw['tube'], `${path}.tube`, collector, { min: 0, exclusiveMin: true });
      const radialSegments =
        raw['radialSegments'] === undefined ? 8 : (readSegment(raw['radialSegments'], `${path}.radialSegments`, collector, 3, 48) ?? 8);
      const tubularSegments =
        raw['tubularSegments'] === undefined ? 24 : (readSegment(raw['tubularSegments'], `${path}.tubularSegments`, collector, 3, 128) ?? 24);
      const arc =
        raw['arc'] === undefined
          ? quantizeWithinBounds(Math.PI * 2, { max: Math.PI * 2 })
          : readNumber(raw['arc'], `${path}.arc`, collector, { min: 0, max: Math.PI * 2, exclusiveMin: true });
      if (radius === null || tube === null || arc === null) {
        return null;
      }
      return { kind: 'torus', radius, tube, radialSegments, tubularSegments, arc, ...(transform === undefined ? {} : { transform }), material };
    }
    case 'circle': {
      assertKeys(raw, ['kind', 'radius', 'innerRadius', 'segments', 'transform', 'material'], path, collector);
      const radius = raw['radius'] === undefined ? 5 : readNumber(raw['radius'], `${path}.radius`, collector, { min: 0, exclusiveMin: true });
      const innerRadius =
        raw['innerRadius'] === undefined ? 0 : readNumber(raw['innerRadius'], `${path}.innerRadius`, collector, { min: 0 });
      const segments = raw['segments'] === undefined ? 24 : (readSegment(raw['segments'], `${path}.segments`, collector, 3, 96) ?? 24);
      if (radius === null || innerRadius === null) {
        return null;
      }
      if (innerRadius >= radius) {
        collector.error('irFieldInvalid', `${path}.innerRadius`, 'innerRadius 必须小于 radius');
        return null;
      }
      return { kind: 'circle', radius, innerRadius, segments, ...(transform === undefined ? {} : { transform }), material };
    }
    case 'plate': {
      assertKeys(raw, ['kind', 'points', 'holes', 'thickness', 'transform', 'material'], path, collector);
      const points = readContour(raw['points'], `${path}.points`, collector);
      const rawHoles = raw['holes'] === undefined ? [] : raw['holes'];
      if (!Array.isArray(rawHoles)) {
        collector.error('irFieldInvalid', `${path}.holes`, '必须是孔洞轮廓数组');
        return null;
      }
      if (rawHoles.length > CLAY_COMPONENT_LIMITS.plate.maxHoles) {
        collector.error('irFieldInvalid', `${path}.holes`, `孔洞不能超过 ${CLAY_COMPONENT_LIMITS.plate.maxHoles} 个`);
        return null;
      }
      const holes: Vec2[][] = [];
      for (let index = 0; index < rawHoles.length; index += 1) {
        const hole = readContour(rawHoles[index], `${path}.holes[${index}]`, collector);
        if (hole === null) {
          return null;
        }
        holes.push(hole);
      }
      const thickness =
        raw['thickness'] === undefined
          ? 0.6
          : readNumber(raw['thickness'], `${path}.thickness`, collector, { min: 0, exclusiveMin: true });
      if (points === null || thickness === null) {
        return null;
      }
      const contourIssues = validatePlateContours(points, holes, CLAY_COMPONENT_LIMITS.plate.maxHoles);
      const firstIssue = contourIssues[0];
      if (firstIssue !== undefined) {
        collector.error('irFieldInvalid', `${path}.${firstIssue.path}`, firstIssue.message);
        return null;
      }
      return { kind: 'plate', points, holes, thickness, ...(transform === undefined ? {} : { transform }), material };
    }
    case 'wedge': {
      assertKeys(raw, ['kind', 'size', 'height', 'frontHeight', 'transform', 'material'], path, collector);
      const size = readVec2(raw['size'], `${path}.size`, collector, { positive: true });
      const height =
        raw['height'] === undefined ? 5 : readNumber(raw['height'], `${path}.height`, collector, { min: 0, exclusiveMin: true });
      const frontHeight =
        raw['frontHeight'] === undefined ? 0 : readNumber(raw['frontHeight'], `${path}.frontHeight`, collector, { min: 0 });
      if (size === null || height === null || frontHeight === null) {
        return null;
      }
      if (frontHeight >= height) {
        collector.error('irFieldInvalid', `${path}.frontHeight`, 'frontHeight 必须小于 height');
        return null;
      }
      return { kind: 'wedge', size, height, frontHeight, ...(transform === undefined ? {} : { transform }), material };
    }
    case 'capsule': {
      assertKeys(raw, ['kind', 'radius', 'length', 'radialSegments', 'capSegments', 'transform', 'material'], path, collector);
      const radius = raw['radius'] === undefined ? 1.5 : readNumber(raw['radius'], `${path}.radius`, collector, { min: 0, exclusiveMin: true });
      const length = raw['length'] === undefined ? 4 : readNumber(raw['length'], `${path}.length`, collector, { min: 0 });
      const radialSegments =
        raw['radialSegments'] === undefined
          ? CLAY_COMPONENT_LIMITS.capsule.defaultRadialSegments
          : (readSegment(raw['radialSegments'], `${path}.radialSegments`, collector, 3, 96) ?? CLAY_COMPONENT_LIMITS.capsule.defaultRadialSegments);
      const capSegments =
        raw['capSegments'] === undefined
          ? CLAY_COMPONENT_LIMITS.capsule.defaultCapSegments
          : (readSegment(raw['capSegments'], `${path}.capSegments`, collector, 2, 32) ?? CLAY_COMPONENT_LIMITS.capsule.defaultCapSegments);
      if (radius === null || length === null) {
        return null;
      }
      return {
        kind: 'capsule',
        radius,
        length,
        radialSegments,
        capSegments,
        ...(transform === undefined ? {} : { transform }),
        material,
      };
    }
    case 'tube': {
      assertKeys(raw, ['kind', 'outerRadius', 'innerRadius', 'height', 'segments', 'transform', 'material'], path, collector);
      const outerRadius =
        raw['outerRadius'] === undefined ? 3 : readNumber(raw['outerRadius'], `${path}.outerRadius`, collector, { min: 0, exclusiveMin: true });
      const innerRadius =
        raw['innerRadius'] === undefined ? 2 : readNumber(raw['innerRadius'], `${path}.innerRadius`, collector, { min: 0, exclusiveMin: true });
      const height =
        raw['height'] === undefined ? 10 : readNumber(raw['height'], `${path}.height`, collector, { min: 0, exclusiveMin: true });
      const segments =
        raw['segments'] === undefined
          ? CLAY_COMPONENT_LIMITS.tube.defaultSegments
          : (readSegment(raw['segments'], `${path}.segments`, collector, 3, 96) ?? CLAY_COMPONENT_LIMITS.tube.defaultSegments);
      if (outerRadius === null || innerRadius === null || height === null) {
        return null;
      }
      if (innerRadius >= outerRadius) {
        collector.error('irFieldInvalid', `${path}.innerRadius`, 'innerRadius 必须小于 outerRadius');
        return null;
      }
      return {
        kind: 'tube',
        outerRadius,
        innerRadius,
        height,
        segments,
        ...(transform === undefined ? {} : { transform }),
        material,
      };
    }
    case 'cable': {
      assertKeys(raw, ['kind', 'points', 'radius', 'cap', 'radialSegments', 'capSegments', 'transform', 'material'], path, collector);
      const points = readPath(
        raw['points'],
        `${path}.points`,
        collector,
        CLAY_COMPONENT_LIMITS.cable.minPoints,
        CLAY_COMPONENT_LIMITS.cable.maxPoints,
      );
      const radius = readNumber(raw['radius'], `${path}.radius`, collector, { min: 0, exclusiveMin: true });
      const cap = readEnum(raw['cap'], `${path}.cap`, collector, CLAY_TUBE_CAPS, 'flat');
      const radialSegments =
        raw['radialSegments'] === undefined
          ? CLAY_COMPONENT_LIMITS.cable.defaultRadialSegments
          : (readSegment(
              raw['radialSegments'],
              `${path}.radialSegments`,
              collector,
              CLAY_COMPONENT_LIMITS.cable.minRadialSegments,
              CLAY_COMPONENT_LIMITS.cable.maxRadialSegments,
            ) ?? CLAY_COMPONENT_LIMITS.cable.defaultRadialSegments);
      const capSegments =
        raw['capSegments'] === undefined
          ? CLAY_COMPONENT_LIMITS.cable.defaultCapSegments
          : (readSegment(
              raw['capSegments'],
              `${path}.capSegments`,
              collector,
              CLAY_COMPONENT_LIMITS.cable.minCapSegments,
              CLAY_COMPONENT_LIMITS.cable.maxCapSegments,
            ) ?? CLAY_COMPONENT_LIMITS.cable.defaultCapSegments);
      if (points === null || radius === null) {
        return null;
      }
      return {
        kind: 'cable',
        points,
        radius,
        cap,
        radialSegments,
        capSegments,
        ...(transform === undefined ? {} : { transform }),
        material,
      };
    }
    case 'strap': {
      assertKeys(raw, ['kind', 'points', 'width', 'thickness', 'up', 'cap', 'transform', 'material'], path, collector);
      const points = readPath(
        raw['points'],
        `${path}.points`,
        collector,
        CLAY_COMPONENT_LIMITS.strap.minPoints,
        CLAY_COMPONENT_LIMITS.strap.maxPoints,
      );
      const width = readNumber(raw['width'], `${path}.width`, collector, { min: 0, exclusiveMin: true });
      const thickness = readNumber(raw['thickness'], `${path}.thickness`, collector, { min: 0, exclusiveMin: true });
      const up = raw['up'] === undefined ? ([0, 1, 0] as Vec3) : readVec3(raw['up'], `${path}.up`, collector);
      const cap = readEnum(raw['cap'], `${path}.cap`, collector, CLAY_STRAP_CAPS, 'flat');
      if (points === null || width === null || thickness === null || up === null) {
        return null;
      }
      if (!assertStrapFrames(points, up, `${path}.up`, `${path}.points`, collector)) {
        return null;
      }
      return {
        kind: 'strap',
        points,
        width,
        thickness,
        up,
        cap,
        ...(transform === undefined ? {} : { transform }),
        material,
      };
    }
    case 'frame': {
      assertKeys(
        raw,
        ['kind', 'width', 'height', 'cornerRadius', 'rimWidth', 'depth', 'cornerSegments', 'transform', 'material'],
        path,
        collector,
      );
      const widthRaw = readRawNumber(raw['width'], `${path}.width`, collector);
      const heightRaw = readRawNumber(raw['height'], `${path}.height`, collector);
      const rimWidthRaw = readRawNumber(raw['rimWidth'], `${path}.rimWidth`, collector);
      const depthRaw = readRawNumber(raw['depth'], `${path}.depth`, collector);
      const cornerRadiusRaw =
        raw['cornerRadius'] === undefined ? 0 : readRawNumber(raw['cornerRadius'], `${path}.cornerRadius`, collector);
      if (
        widthRaw === null ||
        heightRaw === null ||
        rimWidthRaw === null ||
        depthRaw === null ||
        cornerRadiusRaw === null
      ) {
        return null;
      }
      if (widthRaw <= 0 || heightRaw <= 0) {
        collector.error('irNumberInvalid', `${path}.width`, 'width/height 必须 > 0');
        return null;
      }
      if (rimWidthRaw <= 0) {
        collector.error('irNumberInvalid', `${path}.rimWidth`, 'rimWidth 必须 > 0');
        return null;
      }
      if (depthRaw <= 0) {
        collector.error('irNumberInvalid', `${path}.depth`, 'depth 必须 > 0');
        return null;
      }
      if (cornerRadiusRaw < 0) {
        collector.error('irNumberInvalid', `${path}.cornerRadius`, 'cornerRadius 必须 ≥ 0');
        return null;
      }
      const halfRaw = Math.min(widthRaw, heightRaw) / 2;
      if (cornerRadiusRaw > halfRaw) {
        collector.error('irNumberInvalid', `${path}.cornerRadius`, 'cornerRadius 必须 ≤ min(width,height)/2');
        return null;
      }
      if (rimWidthRaw >= halfRaw) {
        collector.error('irFieldInvalid', `${path}.rimWidth`, 'rimWidth 必须小于 min(width,height)/2（否则内轮廓非正）');
        return null;
      }
      const width = quantizeWithinBounds(widthRaw, { min: 0, exclusiveMin: true });
      const height = quantizeWithinBounds(heightRaw, { min: 0, exclusiveMin: true });
      const depth = quantizeWithinBounds(depthRaw, { min: 0, exclusiveMin: true });
      // 4 位量化可能把严格边界内的值顶到边界上；按一个量化单位收紧，保证内轮廓为正。
      const half = Math.min(width, height) / 2;
      const cornerRadius = Math.min(quantize4(cornerRadiusRaw), gridFloor(half));
      const rimUpper = gridBelow(half);
      let rimWidth = quantizeWithinBounds(rimWidthRaw, { min: 0, exclusiveMin: true });
      if (rimWidth > rimUpper) {
        rimWidth = rimUpper;
      }
      if (rimWidth <= 0 || width - 2 * rimWidth <= 0 || height - 2 * rimWidth <= 0) {
        collector.error('irFieldInvalid', `${path}.rimWidth`, '内轮廓必须为正（rimWidth 相对 width/height 过大）');
        return null;
      }
      const cornerSegments =
        raw['cornerSegments'] === undefined
          ? CLAY_COMPONENT_LIMITS.frame.defaultCornerSegments
          : (readSegment(
              raw['cornerSegments'],
              `${path}.cornerSegments`,
              collector,
              CLAY_COMPONENT_LIMITS.frame.minCornerSegments,
              CLAY_COMPONENT_LIMITS.frame.maxCornerSegments,
            ) ?? CLAY_COMPONENT_LIMITS.frame.defaultCornerSegments);
      return {
        kind: 'frame',
        width,
        height,
        cornerRadius,
        rimWidth,
        depth,
        cornerSegments,
        ...(transform === undefined ? {} : { transform }),
        material,
      };
    }
    case 'coil': {
      assertKeys(
        raw,
        [
          'kind',
          'radius',
          'wireRadius',
          'turns',
          'pitch',
          'segmentsPerTurn',
          'radialSegments',
          'cap',
          'capSegments',
          'handedness',
          'transform',
          'material',
        ],
        path,
        collector,
      );
      const radius = readNumber(raw['radius'], `${path}.radius`, collector, { min: 0, exclusiveMin: true });
      const wireRadius = readNumber(raw['wireRadius'], `${path}.wireRadius`, collector, { min: 0, exclusiveMin: true });
      const turns = readNumber(raw['turns'], `${path}.turns`, collector, {
        min: 0,
        max: CLAY_COMPONENT_LIMITS.coil.maxTurns,
        exclusiveMin: true,
      });
      const pitch = readNumber(raw['pitch'], `${path}.pitch`, collector, { min: 0, exclusiveMin: true });
      const segmentsPerTurn =
        raw['segmentsPerTurn'] === undefined
          ? CLAY_COMPONENT_LIMITS.coil.defaultSegmentsPerTurn
          : (readSegment(
              raw['segmentsPerTurn'],
              `${path}.segmentsPerTurn`,
              collector,
              CLAY_COMPONENT_LIMITS.coil.minSegmentsPerTurn,
              CLAY_COMPONENT_LIMITS.coil.maxSegmentsPerTurn,
            ) ?? CLAY_COMPONENT_LIMITS.coil.defaultSegmentsPerTurn);
      const radialSegments =
        raw['radialSegments'] === undefined
          ? CLAY_COMPONENT_LIMITS.coil.defaultRadialSegments
          : (readSegment(
              raw['radialSegments'],
              `${path}.radialSegments`,
              collector,
              CLAY_COMPONENT_LIMITS.coil.minRadialSegments,
              CLAY_COMPONENT_LIMITS.coil.maxRadialSegments,
            ) ?? CLAY_COMPONENT_LIMITS.coil.defaultRadialSegments);
      const cap = readEnum(raw['cap'], `${path}.cap`, collector, CLAY_TUBE_CAPS, 'flat');
      const capSegments =
        raw['capSegments'] === undefined
          ? CLAY_COMPONENT_LIMITS.coil.defaultCapSegments
          : (readSegment(
              raw['capSegments'],
              `${path}.capSegments`,
              collector,
              CLAY_COMPONENT_LIMITS.coil.minCapSegments,
              CLAY_COMPONENT_LIMITS.coil.maxCapSegments,
            ) ?? CLAY_COMPONENT_LIMITS.coil.defaultCapSegments);
      const handedness = readEnum(raw['handedness'], `${path}.handedness`, collector, CLAY_COIL_HANDEDNESS, 'right');
      if (radius === null || wireRadius === null || turns === null || pitch === null) {
        return null;
      }
      const pointCount = coilPointCount(turns, segmentsPerTurn);
      if (pointCount > CLAY_COMPONENT_LIMITS.coil.maxPoints) {
        collector.error(
          'irFieldInvalid',
          `${path}.turns`,
          `中心线 ${pointCount} 点超过上限 ${CLAY_COMPONENT_LIMITS.coil.maxPoints}`,
        );
        return null;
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
        ...(transform === undefined ? {} : { transform }),
        material,
      };
    }
    default:
      return null;
  }
}

/** 读取 palette。 */
function readPalette(raw: unknown, collector: Collector): ClayPalette | null {
  if (!isPlainObject(raw)) {
    collector.error('irPaletteInvalid', 'palette', 'palette 必须是对象');
    return null;
  }
  const keys = ['primary', 'secondary', 'accent', 'paper', 'ink', 'light', 'dark', 'rubber', 'glow'] as const;
  assertKeys(raw, keys, 'palette', collector);
  const palette: Record<string, string> = {};
  let valid = true;
  for (const key of keys) {
    const color = normalizeHexColor(raw[key]);
    if (color === null) {
      collector.error('irPaletteInvalid', `palette.${key}`, `palette.${key} 必须是 #RRGGBB`);
      valid = false;
      continue;
    }
    palette[key] = color;
  }
  return valid ? (palette as unknown as ClayPalette) : null;
}

/**
 * S7：IR 结构规范化。
 *
 * @param raw 沙箱返回并 JSON.parse 的原始对象。
 * @param expectedKitVersion 当前 kit 版本（必须一致）。
 * @returns 规范 IR（ok=false 时 scene=null）。
 */
export function normalizeScene(raw: unknown, expectedKitVersion: string): NormalizeResult {
  const collector = createCollector();
  if (!isPlainObject(raw)) {
    collector.error('irInvalid', '$', 'IR 根必须是对象');
    return { ok: false, scene: null, issues: collector.issues };
  }
  assertKeys(raw, ['format', 'version', 'kitVersion', 'units', 'palette', 'root'], '$', collector);
  if (raw['format'] !== CLAY_IR_FORMAT) {
    collector.error('irInvalid', '$.format', `format 必须是 ${CLAY_IR_FORMAT}`);
  }
  if (raw['version'] !== CLAY_IR_VERSION) {
    collector.error('versionUnsupported', '$.version', `IR version 必须是 ${CLAY_IR_VERSION}`);
  }
  if (raw['kitVersion'] !== expectedKitVersion) {
    collector.error('versionUnsupported', '$.kitVersion', `kitVersion 必须是 ${expectedKitVersion}`);
  }
  if (raw['units'] !== 'cm') {
    collector.error('irInvalid', '$.units', 'units 必须是 cm');
  }
  const palette = readPalette(raw['palette'], collector);
  const root = normalizeNode(raw['root'], 'root', collector, 1, expectedKitVersion);
  if (collector.issues.some((entry) => entry.severity === 'error') || palette === null || root === null) {
    return { ok: false, scene: null, issues: collector.issues };
  }
  const scene: ClayScene = {
    format: CLAY_IR_FORMAT,
    version: CLAY_IR_VERSION,
    kitVersion: expectedKitVersion,
    units: 'cm',
    palette,
    root,
  };
  const bytes = utf8Bytes(JSON.stringify(scene));
  if (bytes > CLAY_LIMITS.maxIrBytes * 2) {
    collector.error('irTooLarge', '$', `IR 预序列化 ${bytes} 字节异常（上限 ${CLAY_LIMITS.maxIrBytes}）`);
    return { ok: false, scene: null, issues: collector.issues };
  }
  return { ok: true, scene, issues: collector.issues };
}

/** 归一化结果（recenter 之后）。 */
export interface RecenterResult {
  readonly scene: ClayScene;
  readonly measurement: SceneMeasurement;
  readonly issues: readonly ClayIssue[];
}

/**
 * S8：把整体包围盒平移到底部中心（y=0、XZ 居中），并二次测量。
 *
 * @param scene 已结构规范化的 IR。
 * @returns 平移后的 IR 与测量结果；残差超限返回 error issue。
 */
export function recenterScene(scene: ClayScene): RecenterResult {
  const issues: ClayIssue[] = [];
  const before = measureScene(scene);
  const centerX = (before.bbox.min[0] + before.bbox.max[0]) / 2;
  const centerZ = (before.bbox.min[2] + before.bbox.max[2]) / 2;
  const shift: Vec3 = [
    quantize4(-centerX),
    quantize4(-before.bbox.min[1]),
    quantize4(-centerZ),
  ];
  const current = scene.root.transform ?? {};
  const currentPosition = current.position ?? [0, 0, 0];
  const nextPosition: Vec3 = [
    quantize4(currentPosition[0] + shift[0]),
    quantize4(currentPosition[1] + shift[1]),
    quantize4(currentPosition[2] + shift[2]),
  ];
  const nextTransform: ClayTransform = { ...current, position: nextPosition };
  const recentered: ClayScene = { ...scene, root: { ...scene.root, transform: nextTransform } };
  const after = measureScene(recentered);
  const residualY = Math.abs(after.bbox.min[1]);
  const residualX = Math.abs((after.bbox.min[0] + after.bbox.max[0]) / 2);
  const residualZ = Math.abs((after.bbox.min[2] + after.bbox.max[2]) / 2);
  if (residualY > 1e-3 || residualX > 1e-3 || residualZ > 1e-3) {
    issues.push(
      errorIssue(CLAY_CODES.geometryInvalid, 'root', `底部中心归一化残差过大（y=${residualY.toFixed(4)} x=${residualX.toFixed(4)} z=${residualZ.toFixed(4)}）`, {
        hint: '检查根部 transform 是否被配方覆盖；模型应自然落在 y=0 平面',
      }),
    );
  }
  void matrixFromTransform;
  return { scene: recentered, measurement: after, issues };
}
