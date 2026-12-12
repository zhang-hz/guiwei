/**
 * Clay Kit 组件工厂：15 个参数化组件的 IR 产出实现。
 *
 * 职责：把 JSX 组件调用转换为 Clay Scene IR 节点（纯 JSON），不产生任何三角形/网格；
 * 工厂在求值期做参数断言（类型错误 → 抛 {@link ClayKitError}，编译器映射为 `CLAY_EVAL_FAILED`），
 * 并把 `rotationDeg` 折算为弧度、按 `min(size)/2.2` 钳制 box 倒角半径。
 *
 * 权威文档：`docs/progress/ai-clay-codegen/implementation/02-data-and-api.md`、
 * `docs/progress/ai-clay-codegen/full-design/04-data-contracts.md` §3、`full-design/05-*` §2.3。
 *
 * 约束：组件语义与 `apps/web/src/three/parametricItems.tsx` 的内置 clay 风格一致；
 * 颜色只能来自 `props.color`/`shade()`/`palette()`（本文件不做颜色派生）。
 */
import { validatePlateContours } from './polygon.js';
import {
  CLAY_COIL_HANDEDNESS,
  CLAY_COMPONENT_LIMITS,
  CLAY_STRAP_CAPS,
  CLAY_TUBE_CAPS,
} from './types.js';
import type {
  ClayBoxNode,
  ClayCableNode,
  ClayCapsuleNode,
  ClayCircleNode,
  ClayCoilHandedness,
  ClayCoilNode,
  ClayCylinderNode,
  ClayFrameNode,
  ClayGroupNode,
  ClayLatheNode,
  ClayMaterial,
  ClayNode,
  ClayPlateNode,
  ClaySphereNode,
  ClayStrapCap,
  ClayStrapNode,
  ClayTorusNode,
  ClayTransform,
  ClayTubeCap,
  ClayTubeNode,
  ClayWedgeNode,
  HexColor,
  Vec2,
  Vec3,
} from './types.js';

/** 组件参数错误（编译器包装为求值 issue）。 */
export class ClayKitError extends Error {
  /** 出错参数名（如 `Box.size`）。 */
  public readonly prop: string;

  public constructor(prop: string, message: string) {
    super(`[clay-kit] ${prop}: ${message}`);
    this.name = 'ClayKitError';
    this.prop = prop;
  }
}

/** 子节点类型（允许嵌套数组；文本/数字一律拒绝）。 */
export type ClayChild = ClayNode | readonly ClayChild[] | null | undefined | false;

/** 公共变换 props。 */
export interface TransformProps {
  /** 平移 cm，默认 [0,0,0]。 */
  readonly position?: Vec3;
  /** 旋转弧度 XYZ，默认 [0,0,0]；与 rotationDeg 二选一。 */
  readonly rotation?: Vec3;
  /** 旋转角度 XYZ；与 rotation 二选一。 */
  readonly rotationDeg?: Vec3;
  /** 缩放（数字为等比），默认 1。 */
  readonly scale?: Vec3 | number;
}

/** 公共材质 props。 */
export interface MaterialProps {
  /** 颜色 `#rrggbb`（必填；来自 props.color/shade/palette）。 */
  readonly color: string;
  /** 粗糙度 0–1，默认 0.86。 */
  readonly roughness?: number;
  /** 金属度 0–1，默认 0。 */
  readonly metalness?: number;
  /** 不透明度 0.01–1（默认 1）。 */
  readonly opacity?: number;
  /** 自发光颜色（仅功能灯）。 */
  readonly emissive?: string;
  /** 自发光强度 0–2，默认 1。 */
  readonly emissiveIntensity?: number;
}

/** Group props。 */
export interface GroupProps extends TransformProps {
  /** 子节点（可嵌套数组，自动展平；至少 1 个）。 */
  readonly children?: ClayChild | readonly ClayChild[];
}

/** Box props。 */
export interface BoxProps extends TransformProps, MaterialProps {
  /** 外廓尺寸 cm `[w, h, d]`（必填，正数）。 */
  readonly size: Vec3;
  /** 期望圆角半径 cm，默认 0.6；0 表直角盒；按 `min(size)/2.2` 钳制。 */
  readonly radius?: number;
  /** 期望直倒角宽度 cm，默认 0；与 `radius` 互斥，按 `min(size)/4` 钳制。 */
  readonly chamfer?: number;
  /** 圆角轮廓分段数 1–6，默认 3。 */
  readonly smoothness?: number;
}

/** Cyl props。 */
export interface CylProps extends TransformProps, MaterialProps {
  /** 底半径 cm，默认 3。 */
  readonly radius?: number;
  /** 顶半径 cm，默认同 radius（圆台）。 */
  readonly radiusTop?: number;
  /** 高度 cm，默认 10。 */
  readonly height?: number;
  /** 径向分段 3–96，默认 24。 */
  readonly segments?: number;
}

/** Sphere props。 */
export interface SphereProps extends TransformProps, MaterialProps {
  /** 半径 cm，默认 4。 */
  readonly radius?: number;
  /** 经度分段 3–96，默认 20。 */
  readonly widthSegments?: number;
  /** 纬度分段 2–96，默认 16。 */
  readonly heightSegments?: number;
  /** 极角起点（弧度，0 ≤ thetaStart ≤ π），默认 0。 */
  readonly thetaStart?: number;
  /** 极角跨度（弧度，0 < thetaLength ≤ π），默认 π（整球）。 */
  readonly thetaLength?: number;
}

/** Lathe props。 */
export interface LatheProps extends TransformProps, MaterialProps {
  /** profile `[radius, y]` 点列（≥2；首尾 radius=0 时封闭）。 */
  readonly points: ReadonlyArray<readonly [number, number]>;
  /** 回转分段 3–96，默认 28。 */
  readonly segments?: number;
}

/** Torus props。 */
export interface TorusProps extends TransformProps, MaterialProps {
  /** 环半径 cm，默认 5。 */
  readonly radius?: number;
  /** 管半径 cm，默认 1。 */
  readonly tube?: number;
  /** 径向分段 3–48，默认 8。 */
  readonly radialSegments?: number;
  /** 管向分段 3–128，默认 24。 */
  readonly tubularSegments?: number;
  /** 弧度 0–2π，默认 2π；半环用 `Math.PI`。 */
  readonly arc?: number;
}

/** Circle props。 */
export interface CircleProps extends TransformProps, MaterialProps {
  /** 外半径 cm，默认 5。 */
  readonly radius?: number;
  /** 内半径 cm，默认 0（实心圆片）；>0 时为圆环片。 */
  readonly innerRadius?: number;
  /** 分段 3–96，默认 24。 */
  readonly segments?: number;
}

/** Plate props。 */
export interface PlateProps extends TransformProps, MaterialProps {
  /** 外轮廓点列（≥3 个 `[x, y]`；简单闭合，不重复首点）。 */
  readonly points: ReadonlyArray<readonly [number, number]>;
  /** 孔洞轮廓（0–8 个；各自简单闭合、完全位于外轮廓内且互不相交）。 */
  readonly holes?: ReadonlyArray<ReadonlyArray<readonly [number, number]>>;
  /** 厚度 cm（默认 0.6；>0，沿局部 Z 居中）。 */
  readonly thickness?: number;
}

/** Wedge props。 */
export interface WedgeProps extends TransformProps, MaterialProps {
  /** 底面尺寸 cm `[width, depth]`（必填，均 >0）。 */
  readonly size: Vec2;
  /** 高侧（-Z）高度 cm，默认 5。 */
  readonly height?: number;
  /** 低侧（+Z）高度 cm，默认 0；0 ≤ frontHeight < height。 */
  readonly frontHeight?: number;
}

/** Capsule props。 */
export interface CapsuleProps extends TransformProps, MaterialProps {
  /** 半径 cm，默认 1.5。 */
  readonly radius?: number;
  /** 圆柱段长度 cm，默认 4；0 时退化为球。 */
  readonly length?: number;
  /** 圆周分段 3–96，默认 24。 */
  readonly radialSegments?: number;
  /** 单侧半球纬度分段 2–32，默认 8。 */
  readonly capSegments?: number;
}

/** Tube props。 */
export interface TubeProps extends TransformProps, MaterialProps {
  /** 外半径 cm，默认 3。 */
  readonly outerRadius?: number;
  /** 内半径 cm，默认 2；必须小于外半径。 */
  readonly innerRadius?: number;
  /** 高度 cm，默认 10。 */
  readonly height?: number;
  /** 圆周分段 3–96，默认 24。 */
  readonly segments?: number;
}

/** Cable props。 */
export interface CableProps extends TransformProps, MaterialProps {
  /** 中心线点列 `[x, y, z]`（2–32 个；连续、无重复点、无零长度段）。 */
  readonly points: ReadonlyArray<readonly [number, number, number]>;
  /** 管半径 cm（必填，>0）。 */
  readonly radius: number;
  /** 端帽模式，默认 flat。 */
  readonly cap?: ClayTubeCap;
  /** 圆周分段 3–24，默认 12。 */
  readonly radialSegments?: number;
  /** 圆帽半球分段 2–8，默认 4（仅 round 使用）。 */
  readonly capSegments?: number;
}

/** Strap props。 */
export interface StrapProps extends TransformProps, MaterialProps {
  /** 中心线点列 `[x, y, z]`（2–32 个；连续、无重复点、无零长度段）。 */
  readonly points: ReadonlyArray<readonly [number, number, number]>;
  /** 带宽 cm（必填，>0）。 */
  readonly width: number;
  /** 带厚 cm（必填，>0）。 */
  readonly thickness: number;
  /** 宽度方向参考向量，默认 `[0,1,0]`（不得为 0 或与路径切线平行）。 */
  readonly up?: Vec3;
  /** 端帽模式，默认 flat。 */
  readonly cap?: ClayStrapCap;
}

/** Frame props。 */
export interface FrameProps extends TransformProps, MaterialProps {
  /** 外宽 cm（必填，>0）。 */
  readonly width: number;
  /** 外高 cm（必填，>0）。 */
  readonly height: number;
  /** 外轮廓圆角半径 cm（必填，0 ≤ cornerRadius ≤ min(width,height)/2）。 */
  readonly cornerRadius: number;
  /** 框边宽 cm（必填，>0 且 < min(width,height)/2）。 */
  readonly rimWidth: number;
  /** 沿 Z 厚度 cm（必填，>0）。 */
  readonly depth: number;
  /** 每角圆弧分段 2–16，默认 6。 */
  readonly cornerSegments?: number;
}

/** Coil props。 */
export interface CoilProps extends TransformProps, MaterialProps {
  /** 螺旋中心半径 cm（必填，>0）。 */
  readonly radius: number;
  /** 线径/管半径 cm（必填，>0）。 */
  readonly wireRadius: number;
  /** 圈数（必填，>0 且 ≤20，可为小数）。 */
  readonly turns: number;
  /** 每圈高度 cm（必填，>0）。 */
  readonly pitch: number;
  /** 每圈分段 4–64，默认 16。 */
  readonly segmentsPerTurn?: number;
  /** 圆周分段 3–24，默认 12。 */
  readonly radialSegments?: number;
  /** 端帽模式，默认 flat。 */
  readonly cap?: ClayTubeCap;
  /** 圆帽半球分段 2–8，默认 4。 */
  readonly capSegments?: number;
  /** 旋向，默认 right。 */
  readonly handedness?: ClayCoilHandedness;
}

/** 组件函数类型。 */
export type ClayComponent<P> = (props: P) => ClayNode;

/** 读取有限数字。 */
function readNumber(value: unknown, prop: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new ClayKitError(prop, `必须是有限数字：${String(value)}`);
  }
  return value;
}

/** 读取正数。 */
function readPositive(value: unknown, prop: string): number {
  const numeric = readNumber(value, prop);
  if (numeric <= 0) {
    throw new ClayKitError(prop, `必须 > 0：${String(numeric)}`);
  }
  return numeric;
}

/** 读取非负数。 */
function readNonNegative(value: unknown, prop: string): number {
  const numeric = readNumber(value, prop);
  if (numeric < 0) {
    throw new ClayKitError(prop, `必须 ≥ 0：${String(numeric)}`);
  }
  return numeric;
}

/** 读取范围内数字。 */
function readInRange(value: unknown, prop: string, min: number, max: number): number {
  const numeric = readNumber(value, prop);
  if (numeric < min || numeric > max) {
    throw new ClayKitError(prop, `必须在 ${min}–${max} 内：${String(numeric)}`);
  }
  return numeric;
}

/** 读取范围内整数。 */
function readIntegerInRange(value: unknown, prop: string, min: number, max: number): number {
  const numeric = readInRange(value, prop, min, max);
  if (!Number.isInteger(numeric)) {
    throw new ClayKitError(prop, `必须是整数：${String(numeric)}`);
  }
  return numeric;
}

/** 读取 `[x, y]`。 */
function readVec2(value: unknown, prop: string, options: { readonly positive?: boolean } = {}): Vec2 {
  if (!Array.isArray(value) || value.length !== 2) {
    throw new ClayKitError(prop, '必须是 [x, y]');
  }
  const components = value.map((entry, index) => readNumber(entry, `${prop}[${index}]`));
  if (options.positive === true && components.some((entry) => entry <= 0)) {
    throw new ClayKitError(prop, '必须为正数向量');
  }
  return [components[0] as number, components[1] as number];
}

/**
 * 读取闭合轮廓点列（允许显式重复首点；输出不含重复首点）。
 *
 * @param value 原始点列。
 * @param prop 参数名（错误路径前缀）。
 * @param maxPoints 点数上限。
 * @returns 规范化点列。
 */
function readContour(value: unknown, prop: string, maxPoints: number): Vec2[] {
  if (!Array.isArray(value)) {
    throw new ClayKitError(prop, '必须是点列');
  }
  const points = value.map((point, index) => {
    if (!Array.isArray(point) || point.length !== 2) {
      throw new ClayKitError(`${prop}[${index}]`, '必须是 [x, y]');
    }
    return [readNumber(point[0], `${prop}[${index}][0]`), readNumber(point[1], `${prop}[${index}][1]`)] as Vec2;
  });
  if (points.length > 1) {
    const first = points[0] as Vec2;
    const last = points[points.length - 1] as Vec2;
    if (first[0] === last[0] && first[1] === last[1]) {
      points.pop();
    }
  }
  if (points.length < CLAY_COMPONENT_LIMITS.plate.minPoints || points.length > maxPoints) {
    throw new ClayKitError(
      prop,
      `点数必须在 ${CLAY_COMPONENT_LIMITS.plate.minPoints}–${maxPoints} 内（不含闭合重复点）`,
    );
  }
  return points;
}

/** 校验 Plate 轮廓并抛出首个问题。 */
function assertPlateContours(points: readonly Vec2[], holes: readonly (readonly Vec2[])[]): void {
  const issues = validatePlateContours(points, holes, CLAY_COMPONENT_LIMITS.plate.maxHoles);
  const first = issues[0];
  if (first !== undefined) {
    throw new ClayKitError(first.path, first.message);
  }
}

/** 读取 `[x, y, z]`。 */
function readVec3(value: unknown, prop: string, options: { readonly positive?: boolean } = {}): Vec3 {
  if (!Array.isArray(value) || value.length !== 3) {
    throw new ClayKitError(prop, '必须是 [x, y, z]');
  }
  const components = value.map((entry, index) => readNumber(entry, `${prop}[${index}]`));
  if (options.positive === true && components.some((entry) => entry <= 0)) {
    throw new ClayKitError(prop, '必须为正数向量');
  }
  return [components[0] as number, components[1] as number, components[2] as number];
}

/** 读取十六进制颜色（输出小写）。 */
function readHex(value: unknown, prop: string): HexColor {
  if (typeof value !== 'string' || !/^#[0-9a-fA-F]{6}$/u.test(value)) {
    throw new ClayKitError(prop, `颜色必须是 #RRGGBB：${String(value)}`);
  }
  return value.toLowerCase() as HexColor;
}

/** 量化到 1e-4（仅用于检查路径在 IR 规范化后是否退化，不修改输出）。 */
function snap4(value: number): number {
  const rounded = Math.round(value * 10_000) / 10_000;
  return Object.is(rounded, -0) ? 0 : rounded;
}

/** 量化向量（仅用于退化校验）。 */
function snapVec3(value: Vec3): Vec3 {
  return [snap4(value[0]), snap4(value[1]), snap4(value[2])];
}

/**
 * 校验折线路径的重复点与零长度段。
 *
 * @param points 中心线点列。
 * @param prop 参数名（错误路径前缀）。
 * @param snapped 是否按 4 位量化后的坐标比较（IR 规范化会量化）。
 * @throws {@link ClayKitError} 路径退化时抛出。
 */
function assertPathGeometry(points: readonly Vec3[], prop: string, snapped: boolean): void {
  const seen = new Map<string, number>();
  points.forEach((point, index) => {
    const current = snapped ? snapVec3(point) : point;
    const previous = index === 0 ? null : snapped ? snapVec3(points[index - 1] as Vec3) : (points[index - 1] as Vec3);
    const key = `${current[0]},${current[1]},${current[2]}`;
    const first = seen.get(key);
    if (first !== undefined) {
      throw new ClayKitError(`${prop}[${index}]`, `与 ${prop}[${first}] 重复（路径不允许重复点）`);
    }
    seen.set(key, index);
    if (previous !== null && previous[0] === current[0] && previous[1] === current[1] && previous[2] === current[2]) {
      throw new ClayKitError(`${prop}[${index}]`, `与 ${prop}[${index - 1}] 构成零长度段`);
    }
  });
}

/**
 * 校验 `strap.up` 可在每个顶点构造宽度方向。
 *
 * @remarks `up` 为零向量，或与任一顶点切线平行时，宽度轴退化；必须显式换一个 up，
 * 不做“默认换轴”的静默修正。
 *
 * @param points 中心线点列。
 * @param up 宽度方向参考向量。
 * @param pointsProp `points` 参数名。
 * @param upProp `up` 参数名。
 * @throws {@link ClayKitError} 退化时抛出。
 */
function assertStrapFrames(points: readonly Vec3[], up: Vec3, pointsProp: string, upProp: string): void {
  const upLength = Math.hypot(up[0], up[1], up[2]);
  if (upLength === 0) {
    throw new ClayKitError(upProp, '不能是零向量（无法确定带宽方向）');
  }
  points.forEach((_, index) => {
    const before = points[Math.max(0, index - 1)] as Vec3;
    const after = points[Math.min(points.length - 1, index + 1)] as Vec3;
    const tangent: Vec3 = [after[0] - before[0], after[1] - before[1], after[2] - before[2]];
    const tangentLength = Math.hypot(tangent[0], tangent[1], tangent[2]);
    if (tangentLength === 0) {
      throw new ClayKitError(`${pointsProp}[${index}]`, '前后点重合，无法确定切线');
    }
    const cross: [number, number, number] = [
      up[1] * tangent[2] - up[2] * tangent[1],
      up[2] * tangent[0] - up[0] * tangent[2],
      up[0] * tangent[1] - up[1] * tangent[0],
    ];
    const crossLength = Math.hypot(cross[0], cross[1], cross[2]);
    if (crossLength <= 1e-6 * upLength * tangentLength) {
      throw new ClayKitError(upProp, `与 ${pointsProp}[${index}] 处切线平行，无法确定带宽方向`);
    }
  });
}

/** 读取折线点列（2–max 个有限 `[x,y,z]`，拒绝重复点/零长度段）。 */
function readPathPoints(value: unknown, prop: string, min: number, max: number): Vec3[] {
  if (!Array.isArray(value)) {
    throw new ClayKitError(prop, '必须是 [x,y,z] 点列');
  }
  if (value.length < min || value.length > max) {
    throw new ClayKitError(prop, `点数必须在 ${min}–${max} 内：${value.length}`);
  }
  const points = value.map((point, index) => readVec3(point, `${prop}[${index}]`));
  // 先查原始值（明确写错），再查 4 位量化后的值（IR 规范化后不能退化成零长度段）。
  assertPathGeometry(points, prop, false);
  assertPathGeometry(points, prop, true);
  return points;
}

/** 读取枚举值（缺省返回 fallback）。 */
function readEnum<T extends string>(value: unknown, prop: string, allowed: readonly T[], fallback: T): T {
  if (value === undefined) {
    return fallback;
  }
  if (typeof value !== 'string' || !(allowed as readonly string[]).includes(value)) {
    throw new ClayKitError(prop, `必须是 ${allowed.join('/')}：${String(value)}`);
  }
  return value as T;
}

/** 展平 children（递归数组；拒绝文本/数字/非法对象）。 */
export function flattenChildren(children: ClayChild | readonly ClayChild[] | undefined): ClayNode[] {
  const flattened: ClayNode[] = [];
  const visit = (value: unknown): void => {
    if (value === null || value === undefined || value === false || value === true) {
      return;
    }
    if (Array.isArray(value)) {
      for (const item of value) {
        visit(item);
      }
      return;
    }
    if (typeof value !== 'object') {
      throw new ClayKitError('children', `只允许 Clay Kit 组件；收到 ${typeof value}`);
    }
    flattened.push(value as ClayNode);
  };
  visit(children);
  return flattened;
}

/** 归一化 transform props。 */
function buildTransform(props: TransformProps): ClayTransform {
  const hasRotation = props.rotation !== undefined;
  const hasRotationDeg = props.rotationDeg !== undefined;
  if (hasRotation && hasRotationDeg) {
    throw new ClayKitError('rotation', 'rotation 与 rotationDeg 只能二选一');
  }
  const position = props.position === undefined ? ([0, 0, 0] as const) : readVec3(props.position, 'position');
  if (hasRotation) {
    return {
      position,
      rotation: readVec3(props.rotation, 'rotation'),
      scale: props.scale === undefined ? [1, 1, 1] : readScale(props.scale),
    };
  }
  if (hasRotationDeg) {
    const degrees = readVec3(props.rotationDeg, 'rotationDeg');
    const radians: Vec3 = [
      (degrees[0] * Math.PI) / 180,
      (degrees[1] * Math.PI) / 180,
      (degrees[2] * Math.PI) / 180,
    ];
    return {
      position,
      rotation: radians,
      scale: props.scale === undefined ? [1, 1, 1] : readScale(props.scale),
    };
  }
  return {
    position,
    rotation: [0, 0, 0],
    scale: props.scale === undefined ? [1, 1, 1] : readScale(props.scale),
  };
}

/** 归一化 scale。 */
function readScale(value: Vec3 | number): Vec3 {
  if (typeof value === 'number') {
    const numeric = readPositive(value, 'scale');
    return [numeric, numeric, numeric];
  }
  return readVec3(value, 'scale', { positive: true });
}

/** 归一化材质 props。 */
function buildMaterial(props: MaterialProps): ClayMaterial {
  const color = readHex(props.color, 'color');
  const roughness =
    props.roughness === undefined ? 0.86 : readInRange(props.roughness, 'roughness', 0, 1);
  const metalness =
    props.metalness === undefined ? 0 : readInRange(props.metalness, 'metalness', 0, 1);
  const material: ClayMaterial = { color, roughness, metalness };
  if (props.emissive !== undefined) {
    const emissive = readHex(props.emissive, 'emissive');
    const emissiveIntensity =
      props.emissiveIntensity === undefined
        ? 1
        : readInRange(props.emissiveIntensity, 'emissiveIntensity', 0, 2);
    return { ...material, emissive, emissiveIntensity };
  }
  if (props.opacity !== undefined) {
    return { ...material, opacity: readInRange(props.opacity, 'opacity', 0.01, 1) };
  }
  return material;
}

/** 分组（root 也用它）。 */
export const Group: ClayComponent<GroupProps> = (props) => {
  const children = flattenChildren(props.children);
  if (children.length === 0) {
    throw new ClayKitError('children', 'group 至少需要 1 个子节点');
  }
  const node: ClayGroupNode = {
    kind: 'group',
    transform: buildTransform(props),
    children,
  };
  return node;
};

/** 圆角盒/倒角盒（平表面 + 倒角；`radius` 按 `min(size)/2.2` 钳制，0 表直角盒）。 */
export const Box: ClayComponent<BoxProps> = (props) => {
  const size = readVec3(props.size, 'size', { positive: true });
  const minDim = Math.min(...size);
  const requestedChamfer = props.chamfer === undefined ? 0 : readNonNegative(props.chamfer, 'chamfer');
  const requestedRadius =
    props.radius === undefined
      ? requestedChamfer > 0
        ? 0
        : CLAY_COMPONENT_LIMITS.box.defaultRadius
      : readNonNegative(props.radius, 'radius');
  if (requestedRadius > 0 && requestedChamfer > 0) {
    throw new ClayKitError('chamfer', 'chamfer 与 radius 只能二选一');
  }
  const radius = requestedRadius === 0 ? 0 : Math.min(requestedRadius, minDim / 2.2);
  const chamfer = requestedChamfer === 0 ? 0 : Math.min(requestedChamfer, minDim / 4);
  const smoothness =
    props.smoothness === undefined
      ? 3
      : readIntegerInRange(
          props.smoothness,
          'smoothness',
          CLAY_COMPONENT_LIMITS.box.minSmoothness,
          CLAY_COMPONENT_LIMITS.box.maxSmoothness,
        );
  const node: ClayBoxNode = {
    kind: 'box',
    size,
    radius,
    chamfer,
    smoothness,
    transform: buildTransform(props),
    material: buildMaterial(props),
  };
  return node;
};

/** 圆柱/圆台（轴 = 局部 Y，中心在原点）。 */
export const Cyl: ClayComponent<CylProps> = (props) => {
  const radiusTop =
    props.radiusTop === undefined
      ? props.radius === undefined
        ? 3
        : readNonNegative(props.radius, 'radius')
      : readNonNegative(props.radiusTop, 'radiusTop');
  const radius = props.radius === undefined ? radiusTop : readNonNegative(props.radius, 'radius');
  const height = props.height === undefined ? 10 : readPositive(props.height, 'height');
  const segments =
    props.segments === undefined
      ? 24
      : readIntegerInRange(
          props.segments,
          'segments',
          CLAY_COMPONENT_LIMITS.cylinder.minSegments,
          CLAY_COMPONENT_LIMITS.cylinder.maxSegments,
        );
  const node: ClayCylinderNode = {
    kind: 'cylinder',
    radius,
    radiusTop,
    height,
    segments,
    transform: buildTransform(props),
    material: buildMaterial(props),
  };
  return node;
};

/** 球/椭球（椭球用 `scale`）。 */
export const Sphere: ClayComponent<SphereProps> = (props) => {
  const radius = props.radius === undefined ? 4 : readPositive(props.radius, 'radius');
  const widthSegments =
    props.widthSegments === undefined
      ? 20
      : readIntegerInRange(
          props.widthSegments,
          'widthSegments',
          CLAY_COMPONENT_LIMITS.sphere.minWidthSegments,
          CLAY_COMPONENT_LIMITS.sphere.maxWidthSegments,
        );
  const heightSegments =
    props.heightSegments === undefined
      ? 16
      : readIntegerInRange(
          props.heightSegments,
          'heightSegments',
          CLAY_COMPONENT_LIMITS.sphere.minHeightSegments,
          CLAY_COMPONENT_LIMITS.sphere.maxHeightSegments,
        );
  const thetaStart = props.thetaStart === undefined ? 0 : readInRange(props.thetaStart, 'thetaStart', 0, Math.PI);
  const thetaLength =
    props.thetaLength === undefined ? Math.PI : readInRange(props.thetaLength, 'thetaLength', Number.EPSILON, Math.PI);
  if (thetaStart + thetaLength > Math.PI + 1e-4) {
    throw new ClayKitError('thetaLength', 'thetaStart + thetaLength 不能超过 π');
  }
  const node: ClaySphereNode = {
    kind: 'sphere',
    radius,
    widthSegments,
    heightSegments,
    thetaStart,
    thetaLength,
    transform: buildTransform(props),
    material: buildMaterial(props),
  };
  return node;
};

/** 回转体（profile 绕局部 Y 轴回转；y 为局部坐标，不自动居中）。 */
export const Lathe: ClayComponent<LatheProps> = (props) => {
  if (!Array.isArray(props.points) || props.points.length < 2) {
    throw new ClayKitError('points', '至少需要 2 个 [radius, y] 点');
  }
  if (props.points.length > CLAY_COMPONENT_LIMITS.lathe.maxPoints) {
    throw new ClayKitError('points', `点数不能超过 ${CLAY_COMPONENT_LIMITS.lathe.maxPoints}`);
  }
  const points = props.points.map((point, index) => {
    if (!Array.isArray(point) || point.length !== 2) {
      throw new ClayKitError(`points[${index}]`, '必须是 [radius, y]');
    }
    return [readNonNegative(point[0], `points[${index}][0]`), readNumber(point[1], `points[${index}][1]`)] as const;
  });
  const segments =
    props.segments === undefined
      ? 28
      : readIntegerInRange(
          props.segments,
          'segments',
          CLAY_COMPONENT_LIMITS.lathe.minSegments,
          CLAY_COMPONENT_LIMITS.lathe.maxSegments,
        );
  const node: ClayLatheNode = {
    kind: 'lathe',
    points,
    segments,
    transform: buildTransform(props),
    material: buildMaterial(props),
  };
  return node;
};

/** 圆环/圆环弧（局部 XY 平面、孔轴 = 局部 Z）。 */
export const Torus: ClayComponent<TorusProps> = (props) => {
  const radius = props.radius === undefined ? 5 : readPositive(props.radius, 'radius');
  const tube = props.tube === undefined ? 1 : readPositive(props.tube, 'tube');
  const radialSegments =
    props.radialSegments === undefined
      ? 8
      : readIntegerInRange(
          props.radialSegments,
          'radialSegments',
          CLAY_COMPONENT_LIMITS.torus.minRadialSegments,
          CLAY_COMPONENT_LIMITS.torus.maxRadialSegments,
        );
  const tubularSegments =
    props.tubularSegments === undefined
      ? 24
      : readIntegerInRange(
          props.tubularSegments,
          'tubularSegments',
          CLAY_COMPONENT_LIMITS.torus.minTubularSegments,
          CLAY_COMPONENT_LIMITS.torus.maxTubularSegments,
        );
  const arc =
    props.arc === undefined ? Math.PI * 2 : readInRange(props.arc, 'arc', Number.EPSILON, Math.PI * 2);
  const node: ClayTorusNode = {
    kind: 'torus',
    radius,
    tube,
    radialSegments,
    tubularSegments,
    arc,
    transform: buildTransform(props),
    material: buildMaterial(props),
  };
  return node;
};

/** 圆片/圆环片（局部 XY 平面、法线 +Z、单面）。 */
export const Circle: ClayComponent<CircleProps> = (props) => {
  const radius = props.radius === undefined ? 5 : readPositive(props.radius, 'radius');
  const innerRadius = props.innerRadius === undefined ? 0 : readNonNegative(props.innerRadius, 'innerRadius');
  if (innerRadius >= radius) {
    throw new ClayKitError('innerRadius', 'innerRadius 必须小于 radius');
  }
  const segments =
    props.segments === undefined
      ? 24
      : readIntegerInRange(
          props.segments,
          'segments',
          CLAY_COMPONENT_LIMITS.circle.minSegments,
          CLAY_COMPONENT_LIMITS.circle.maxSegments,
        );
  const node: ClayCircleNode = {
    kind: 'circle',
    radius,
    innerRadius,
    segments,
    transform: buildTransform(props),
    material: buildMaterial(props),
  };
  return node;
};

/** 轮廓板（局部 XY 平面轮廓 + 孔洞，沿 +Z 居中成体）。 */
export const Plate: ClayComponent<PlateProps> = (props) => {
  const points = readContour(props.points, 'points', CLAY_COMPONENT_LIMITS.plate.maxPoints);
  const holesRaw = props.holes ?? [];
  if (!Array.isArray(holesRaw)) {
    throw new ClayKitError('holes', '必须是孔洞轮廓数组');
  }
  if (holesRaw.length > CLAY_COMPONENT_LIMITS.plate.maxHoles) {
    throw new ClayKitError('holes', `孔洞不能超过 ${CLAY_COMPONENT_LIMITS.plate.maxHoles} 个`);
  }
  const holes = holesRaw.map((hole, index) =>
    readContour(hole, `holes[${index}]`, CLAY_COMPONENT_LIMITS.plate.maxPoints),
  );
  assertPlateContours(points, holes);
  const thickness = props.thickness === undefined ? 0.6 : readPositive(props.thickness, 'thickness');
  const node: ClayPlateNode = {
    kind: 'plate',
    points,
    holes,
    thickness,
    transform: buildTransform(props),
    material: buildMaterial(props),
  };
  return node;
};

/** 单斜面楔形块（底面位于局部 XZ 平面；-Z 为高侧，+Z 为低侧）。 */
export const Wedge: ClayComponent<WedgeProps> = (props) => {
  const size = readVec2(props.size, 'size', { positive: true });
  const height = props.height === undefined ? 5 : readPositive(props.height, 'height');
  const frontHeight = props.frontHeight === undefined ? 0 : readNonNegative(props.frontHeight, 'frontHeight');
  if (frontHeight >= height) {
    throw new ClayKitError('frontHeight', 'frontHeight 必须小于 height');
  }
  const node: ClayWedgeNode = {
    kind: 'wedge',
    size,
    height,
    frontHeight,
    transform: buildTransform(props),
    material: buildMaterial(props),
  };
  return node;
};

/** 胶囊体（轴 = 局部 Y，两端半球；length=0 时为球）。 */
export const Capsule: ClayComponent<CapsuleProps> = (props) => {
  const radius = props.radius === undefined ? 1.5 : readPositive(props.radius, 'radius');
  const length = props.length === undefined ? 4 : readNonNegative(props.length, 'length');
  const radialSegments =
    props.radialSegments === undefined
      ? 24
      : readIntegerInRange(
          props.radialSegments,
          'radialSegments',
          CLAY_COMPONENT_LIMITS.capsule.minRadialSegments,
          CLAY_COMPONENT_LIMITS.capsule.maxRadialSegments,
        );
  const capSegments =
    props.capSegments === undefined
      ? 8
      : readIntegerInRange(
          props.capSegments,
          'capSegments',
          CLAY_COMPONENT_LIMITS.capsule.minCapSegments,
          CLAY_COMPONENT_LIMITS.capsule.maxCapSegments,
        );
  const node: ClayCapsuleNode = {
    kind: 'capsule',
    radius,
    length,
    radialSegments,
    capSegments,
    transform: buildTransform(props),
    material: buildMaterial(props),
  };
  return node;
};

/** 空心管（轴 = 局部 Y，内外壁 + 环形端面；壁厚 = outerRadius - innerRadius）。 */
export const Tube: ClayComponent<TubeProps> = (props) => {
  const outerRadius = props.outerRadius === undefined ? 3 : readPositive(props.outerRadius, 'outerRadius');
  const innerRadius = props.innerRadius === undefined ? 2 : readPositive(props.innerRadius, 'innerRadius');
  if (innerRadius >= outerRadius) {
    throw new ClayKitError('innerRadius', 'innerRadius 必须小于 outerRadius');
  }
  const height = props.height === undefined ? 10 : readPositive(props.height, 'height');
  const segments =
    props.segments === undefined
      ? 24
      : readIntegerInRange(
          props.segments,
          'segments',
          CLAY_COMPONENT_LIMITS.tube.minSegments,
          CLAY_COMPONENT_LIMITS.tube.maxSegments,
        );
  const node: ClayTubeNode = {
    kind: 'tube',
    outerRadius,
    innerRadius,
    height,
    segments,
    transform: buildTransform(props),
    material: buildMaterial(props),
  };
  return node;
};

/** 折线圆管（数据线/软管/圆提手；平行传输帧 + flat/round/none 端帽）。 */
export const Cable: ClayComponent<CableProps> = (props) => {
  const points = readPathPoints(
    props.points,
    'points',
    CLAY_COMPONENT_LIMITS.cable.minPoints,
    CLAY_COMPONENT_LIMITS.cable.maxPoints,
  );
  const radius = readPositive(props.radius, 'radius');
  const cap = readEnum(props.cap, 'cap', CLAY_TUBE_CAPS, 'flat');
  const radialSegments =
    props.radialSegments === undefined
      ? CLAY_COMPONENT_LIMITS.cable.defaultRadialSegments
      : readIntegerInRange(
          props.radialSegments,
          'radialSegments',
          CLAY_COMPONENT_LIMITS.cable.minRadialSegments,
          CLAY_COMPONENT_LIMITS.cable.maxRadialSegments,
        );
  const capSegments =
    props.capSegments === undefined
      ? CLAY_COMPONENT_LIMITS.cable.defaultCapSegments
      : readIntegerInRange(
          props.capSegments,
          'capSegments',
          CLAY_COMPONENT_LIMITS.cable.minCapSegments,
          CLAY_COMPONENT_LIMITS.cable.maxCapSegments,
        );
  const node: ClayCableNode = {
    kind: 'cable',
    points,
    radius,
    cap,
    radialSegments,
    capSegments,
    transform: buildTransform(props),
    material: buildMaterial(props),
  };
  return node;
};

/** 折线矩形截面带（包带/表带/扁提手；up 投影确定宽度轴，防扭转）。 */
export const Strap: ClayComponent<StrapProps> = (props) => {
  const points = readPathPoints(
    props.points,
    'points',
    CLAY_COMPONENT_LIMITS.strap.minPoints,
    CLAY_COMPONENT_LIMITS.strap.maxPoints,
  );
  const width = readPositive(props.width, 'width');
  const thickness = readPositive(props.thickness, 'thickness');
  const up = props.up === undefined ? ([0, 1, 0] as Vec3) : readVec3(props.up, 'up');
  const cap = readEnum(props.cap, 'cap', CLAY_STRAP_CAPS, 'flat');
  // 原始值与量化后的值都必须能构造宽度轴：IR 会量化到 4 位小数，量化不能把 up/切线变成平行。
  assertStrapFrames(points, up, 'points', 'up');
  assertStrapFrames(points.map(snapVec3), snapVec3(up), 'points', 'up');
  const node: ClayStrapNode = {
    kind: 'strap',
    points,
    width,
    thickness,
    up,
    cap,
    transform: buildTransform(props),
    material: buildMaterial(props),
  };
  return node;
};

/** 圆角矩形开口框（眼镜框/包口/提手环；与 Torus 的圆环语义不同）。 */
export const Frame: ClayComponent<FrameProps> = (props) => {
  const width = readPositive(props.width, 'width');
  const height = readPositive(props.height, 'height');
  const cornerRadius = readNonNegative(props.cornerRadius, 'cornerRadius');
  const rimWidth = readPositive(props.rimWidth, 'rimWidth');
  const depth = readPositive(props.depth, 'depth');
  const half = Math.min(width, height) / 2;
  if (cornerRadius > half) {
    throw new ClayKitError('cornerRadius', `必须 ≤ min(width,height)/2 = ${half}`);
  }
  if (rimWidth >= half) {
    throw new ClayKitError('rimWidth', '必须小于 min(width,height)/2（否则内轮廓非正）');
  }
  const cornerSegments =
    props.cornerSegments === undefined
      ? CLAY_COMPONENT_LIMITS.frame.defaultCornerSegments
      : readIntegerInRange(
          props.cornerSegments,
          'cornerSegments',
          CLAY_COMPONENT_LIMITS.frame.minCornerSegments,
          CLAY_COMPONENT_LIMITS.frame.maxCornerSegments,
        );
  const node: ClayFrameNode = {
    kind: 'frame',
    width,
    height,
    cornerRadius,
    rimWidth,
    depth,
    cornerSegments,
    transform: buildTransform(props),
    material: buildMaterial(props),
  };
  return node;
};

/** 螺旋圆管（盘绕线缆/弹簧；中心线沿 Y、y 居中，总高 = turns × pitch）。 */
export const Coil: ClayComponent<CoilProps> = (props) => {
  const radius = readPositive(props.radius, 'radius');
  const wireRadius = readPositive(props.wireRadius, 'wireRadius');
  const turns = readPositive(props.turns, 'turns');
  if (turns > CLAY_COMPONENT_LIMITS.coil.maxTurns) {
    throw new ClayKitError('turns', `不能超过 ${CLAY_COMPONENT_LIMITS.coil.maxTurns}`);
  }
  const pitch = readPositive(props.pitch, 'pitch');
  const segmentsPerTurn =
    props.segmentsPerTurn === undefined
      ? CLAY_COMPONENT_LIMITS.coil.defaultSegmentsPerTurn
      : readIntegerInRange(
          props.segmentsPerTurn,
          'segmentsPerTurn',
          CLAY_COMPONENT_LIMITS.coil.minSegmentsPerTurn,
          CLAY_COMPONENT_LIMITS.coil.maxSegmentsPerTurn,
        );
  const radialSegments =
    props.radialSegments === undefined
      ? CLAY_COMPONENT_LIMITS.coil.defaultRadialSegments
      : readIntegerInRange(
          props.radialSegments,
          'radialSegments',
          CLAY_COMPONENT_LIMITS.coil.minRadialSegments,
          CLAY_COMPONENT_LIMITS.coil.maxRadialSegments,
        );
  const cap = readEnum(props.cap, 'cap', CLAY_TUBE_CAPS, 'flat');
  const capSegments =
    props.capSegments === undefined
      ? CLAY_COMPONENT_LIMITS.coil.defaultCapSegments
      : readIntegerInRange(
          props.capSegments,
          'capSegments',
          CLAY_COMPONENT_LIMITS.coil.minCapSegments,
          CLAY_COMPONENT_LIMITS.coil.maxCapSegments,
        );
  const handedness = readEnum(props.handedness, 'handedness', CLAY_COIL_HANDEDNESS, 'right');
  const pointCount = Math.ceil(turns * segmentsPerTurn) + 1;
  if (pointCount > CLAY_COMPONENT_LIMITS.coil.maxPoints) {
    throw new ClayKitError(
      'turns',
      `中心线 ${pointCount} 点超过上限 ${CLAY_COMPONENT_LIMITS.coil.maxPoints}（turns × segmentsPerTurn 过大）`,
    );
  }
  const node: ClayCoilNode = {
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
    transform: buildTransform(props),
    material: buildMaterial(props),
  };
  return node;
};
