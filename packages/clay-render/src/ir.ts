/**
 * Clay Scene IR 运行面类型（渲染层最小契约）。
 *
 * 说明：IR 的规范定义与 canonical 哈希由 `@guiwei/clay-kit` 拥有；本文件只声明渲染消费所需的
 * 结构类型与 fail-closed 入参校验（渲染服务在进入页面之前调用）。轮廓合法性复用 Kit 的
 * `validatePlateContours`，避免第二套几何规则；cable/strap/frame/coil 仅在 kitVersion ≥ 3
 * 时接受（与 shared schema / Kit 契约一致），旧 clay-kit/2 的 11 类节点继续可渲染。
 *
 * 约定（与 full-design 05/06 一致）：单位 cm、Y-up、原点在底部中心、+Z 正面；
 * 节点 transform = T·R·S；叶子几何以局部原点为中心（lathe 不自动居中）。
 */

import { validatePlateContours } from "@guiwei/clay-kit";

/** IR 格式标识。 */
export const CLAY_IR_FORMAT = "guiwei.clay.scene" as const;
/** IR 版本（运行面只接受 2）。 */
export const CLAY_IR_VERSION = 2 as const;

/** 已退役的 IR 版本（v1 不做运行期兼容）。 */
export const CLAY_IR_LEGACY_VERSION = 1 as const;
/** 单位（固定 cm）。 */
export const CLAY_UNITS = "cm" as const;

/** 三维向量。 */
export type Vec3 = readonly [number, number, number];

/** 二维点（cm；用于轮廓与底面尺寸）。 */
export type Vec2 = readonly [number, number];

/** 规范化变换。 */
export interface IRTransform {
  readonly position: Vec3;
  readonly rotation: Vec3;
  readonly scale: Vec3;
}

/** 圆管端帽模式（cable/coil）。 */
export type ClayTubeCap = "flat" | "round" | "none";

/** 矩形截面带端帽模式（strap）。 */
export type ClayStrapCap = "flat" | "none";

/** 螺旋旋向（coil）。 */
export type ClayCoilHandedness = "right" | "left";

/** 材质（color 必填；roughness/metalness 缺省 .86/0）。 */
export interface IRMaterial {
  readonly color: string;
  readonly roughness?: number;
  readonly metalness?: number;
  readonly opacity?: number;
  readonly emissive?: string;
  readonly emissiveIntensity?: number;
  readonly flat?: boolean;
}

/** 节点类别白名单。 */
export type ClayNodeKind =
  | "group"
  | "box"
  | "cylinder"
  | "sphere"
  | "lathe"
  | "torus"
  | "circle"
  | "plate"
  | "wedge"
  | "capsule"
  | "tube"
  | "cable"
  | "strap"
  | "frame"
  | "coil";

/** 节点公共字段。 */
export interface IRNodeBase {
  readonly kind: ClayNodeKind;
  readonly transform: IRTransform;
}

/** 变换分组。 */
export interface IRGroupNode extends IRNodeBase {
  readonly kind: "group";
  readonly children: readonly IRNode[];
}

/** 圆角盒（radius 已在编译期钳制）。 */
export interface IRBoxNode extends IRNodeBase {
  readonly kind: "box";
  readonly size: Vec3;
  readonly radius: number;
  readonly chamfer: number;
  readonly smoothness: number;
  readonly material: IRMaterial;
}

/** 圆柱/圆台。 */
export interface IRCylinderNode extends IRNodeBase {
  readonly kind: "cylinder";
  readonly radius: number;
  readonly radiusTop: number;
  readonly height: number;
  readonly segments: number;
  readonly material: IRMaterial;
}

/** 球体。 */
export interface IRSphereNode extends IRNodeBase {
  readonly kind: "sphere";
  readonly radius: number;
  readonly widthSegments: number;
  readonly heightSegments: number;
  readonly thetaStart: number;
  readonly thetaLength: number;
  readonly material: IRMaterial;
}

/** 回转体（[radius, y] 轮廓绕 Y 轴）。 */
export interface IRLatheNode extends IRNodeBase {
  readonly kind: "lathe";
  readonly points: readonly (readonly [number, number])[];
  readonly segments: number;
  readonly material: IRMaterial;
}

/** 圆环（局部 XY 平面，孔轴 Z）。 */
export interface IRTorusNode extends IRNodeBase {
  readonly kind: "torus";
  readonly radius: number;
  readonly tube: number;
  readonly radialSegments: number;
  readonly tubularSegments: number;
  readonly arc: number;
  readonly material: IRMaterial;
}

/** 单面圆片（法线 +Z）。 */
export interface IRCircleNode extends IRNodeBase {
  readonly kind: "circle";
  readonly radius: number;
  readonly innerRadius: number;
  readonly segments: number;
  readonly material: IRMaterial;
}

/** 轮廓板（局部 XY 平面轮廓 + 孔洞，沿 +Z 居中）。 */
export interface IRPlateNode extends IRNodeBase {
  readonly kind: "plate";
  readonly points: readonly (readonly [number, number])[];
  readonly holes: readonly (readonly (readonly [number, number])[])[];
  readonly thickness: number;
  readonly material: IRMaterial;
}

/** 单斜面楔形块（底面 XZ，-Z 为高侧）。 */
export interface IRWedgeNode extends IRNodeBase {
  readonly kind: "wedge";
  readonly size: readonly [number, number];
  readonly height: number;
  readonly frontHeight: number;
  readonly material: IRMaterial;
}

/** 胶囊体（轴 = 局部 Y）。 */
export interface IRCapsuleNode extends IRNodeBase {
  readonly kind: "capsule";
  readonly radius: number;
  readonly length: number;
  readonly radialSegments: number;
  readonly capSegments: number;
  readonly material: IRMaterial;
}

/** 空心管（轴 = 局部 Y，带环形端面）。 */
export interface IRTubeNode extends IRNodeBase {
  readonly kind: "tube";
  readonly outerRadius: number;
  readonly innerRadius: number;
  readonly height: number;
  readonly segments: number;
  readonly material: IRMaterial;
}

/** 折线圆管（中心线 + 圆截面；局部坐标即世界坐标，不再居中）。 */
export interface IRCableNode extends IRNodeBase {
  readonly kind: "cable";
  readonly points: readonly Vec3[];
  readonly radius: number;
  readonly cap: ClayTubeCap;
  readonly radialSegments: number;
  readonly capSegments: number;
  readonly material: IRMaterial;
}

/** 折线矩形截面带（宽度轴由切线与 up 投影决定）。 */
export interface IRStrapNode extends IRNodeBase {
  readonly kind: "strap";
  readonly points: readonly Vec3[];
  readonly width: number;
  readonly thickness: number;
  readonly up: Vec3;
  readonly cap: ClayStrapCap;
  readonly material: IRMaterial;
}

/** 圆角矩形开口框（局部 XY 平面、沿 Z 居中）。 */
export interface IRFrameNode extends IRNodeBase {
  readonly kind: "frame";
  readonly width: number;
  readonly height: number;
  readonly cornerRadius: number;
  readonly rimWidth: number;
  readonly depth: number;
  readonly cornerSegments: number;
  readonly material: IRMaterial;
}

/** 螺旋圆管（沿局部 Y 轴、y 居中；总高 = turns × pitch）。 */
export interface IRCoilNode extends IRNodeBase {
  readonly kind: "coil";
  readonly radius: number;
  readonly wireRadius: number;
  readonly turns: number;
  readonly pitch: number;
  readonly segmentsPerTurn: number;
  readonly radialSegments: number;
  readonly cap: ClayTubeCap;
  readonly capSegments: number;
  readonly handedness: ClayCoilHandedness;
  readonly material: IRMaterial;
}

/** 节点联合。 */
export type IRNode =
  | IRGroupNode
  | IRBoxNode
  | IRCylinderNode
  | IRSphereNode
  | IRLatheNode
  | IRTorusNode
  | IRCircleNode
  | IRPlateNode
  | IRWedgeNode
  | IRCapsuleNode
  | IRTubeNode
  | IRCableNode
  | IRStrapNode
  | IRFrameNode
  | IRCoilNode;

/** 叶子节点（有几何/材质）。 */
export type IRPartNode = Exclude<IRNode, IRGroupNode>;

/** 调色板（primary 必有；其余语义色可缺省）。 */
export interface ClayPalette {
  readonly primary: string;
  readonly shadow?: string;
  readonly [key: string]: string | undefined;
}

/** Clay Scene IR 顶层。 */
export interface ClayIR {
  readonly format: string;
  readonly version: number;
  readonly kitVersion: string;
  readonly units: string;
  readonly palette: ClayPalette;
  readonly root: IRGroupNode;
}

/** 物品实例覆盖（items.overrides 语义）。 */
export interface ClayOverrides {
  readonly primaryColor?: string;
  readonly scale?: number;
  readonly rotationY?: number;
}

/** 预设 id。 */
export type ClayPresetId = "hero" | "admin-card" | "scene" | "technical";

/** technical 视角 id。 */
export type ClayTechnicalViewId = "front" | "right" | "back" | "left";

/** 所有渲染视角。 */
export type ClayViewId = "hero" | ClayTechnicalViewId;

/** 渲染页请求的视图序（hero 固定第一位）。 */
export const CLAY_VIEW_ORDER: readonly ClayViewId[] = Object.freeze([
  "hero",
  "front",
  "right",
  "back",
  "left",
]);

const VIEWS = new Set<ClayViewId>(["hero", "front", "right", "back", "left"]);

function isVec3(value: unknown): value is Vec3 {
  return (
    Array.isArray(value) &&
    value.length === 3 &&
    value.every((entry) => typeof entry === "number" && Number.isFinite(entry))
  );
}

function assertTransform(raw: unknown, path: string): IRTransform {
  const transform = (raw ?? {}) as Partial<IRTransform>;
  const position = transform.position ?? [0, 0, 0];
  const rotation = transform.rotation ?? [0, 0, 0];
  const scale = transform.scale ?? [1, 1, 1];
  if (!isVec3(position) || !isVec3(rotation) || !isVec3(scale)) {
    throw new Error(`${path}: transform 必须是 {position,rotation,scale} 三个有限数向量`);
  }
  return { position, rotation, scale };
}

function readPoint(value: unknown, path: string): [number, number] {
  if (!Array.isArray(value) || value.length !== 2 || !value.every((entry) => typeof entry === "number" && Number.isFinite(entry))) {
    throw new Error(`${path}: 必须是有限 [x,y]`);
  }
  return [value[0] as number, value[1] as number];
}

function readContour(value: unknown, path: string): [number, number][] {
  if (!Array.isArray(value) || value.length < 3 || value.length > 64) {
    throw new Error(`${path}: 轮廓必须是 3–64 个 [x,y]`);
  }
  return value.map((point, index) => readPoint(point, `${path}[${index}]`));
}

/** 读取有限数字。 */
function readFinite(value: unknown, path: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`${path}: 必须是有限数字`);
  }
  return value;
}

/** 读取正数（半径/宽度/厚度等）。 */
function readPositive(value: unknown, path: string): number {
  const numeric = readFinite(value, path);
  if (numeric <= 0) {
    throw new Error(`${path}: 必须是正数`);
  }
  return numeric;
}

/** 读取非负数（圆角半径等）。 */
function readNonNegative(value: unknown, path: string): number {
  const numeric = readFinite(value, path);
  if (numeric < 0) {
    throw new Error(`${path}: 必须是非负数`);
  }
  return numeric;
}

/** 读取闭区间整数（分段数）。 */
function readIntegerInRange(value: unknown, path: string, min: number, max: number): number {
  const numeric = readFinite(value, path);
  if (!Number.isInteger(numeric) || numeric < min || numeric > max) {
    throw new Error(`${path}: 必须是 ${min}–${max} 的整数`);
  }
  return numeric;
}

/** 读取字符串枚举。 */
function readEnum<T extends string>(value: unknown, path: string, allowed: readonly T[]): T {
  if (typeof value !== "string" || !(allowed as readonly string[]).includes(value)) {
    throw new Error(`${path}: 必须是 ${allowed.join("/")}`);
  }
  return value as T;
}

/** 读取折线中心线（2–32 个有限 `[x,y,z]`；拒绝重复点与零长度段）。 */
function readPathPoints(value: unknown, path: string): [number, number, number][] {
  if (!Array.isArray(value) || value.length < 2 || value.length > 32) {
    throw new Error(`${path}: 必须是 2–32 个 [x,y,z]`);
  }
  const seen = new Set<string>();
  const points: [number, number, number][] = [];
  value.forEach((entry, index) => {
    if (!isVec3(entry)) {
      throw new Error(`${path}[${index}]: 必须是有限 [x,y,z]`);
    }
    const key = `${entry[0]},${entry[1]},${entry[2]}`;
    if (seen.has(key)) {
      throw new Error(`${path}[${index}]: 与前面的点重复（路径不允许重复点）`);
    }
    seen.add(key);
    const point: [number, number, number] = [entry[0], entry[1], entry[2]];
    if (index > 0) {
      const previous = points[index - 1] as [number, number, number];
      if (previous[0] === point[0] && previous[1] === point[1] && previous[2] === point[2]) {
        throw new Error(`${path}[${index - 1}] 到 ${path}[${index}]: 零长度段`);
      }
    }
    points.push(point);
  });
  return points;
}

/** 读取 strap.up（有限、非零向量）。 */
function readUp(value: unknown, path: string): Vec3 {
  if (!isVec3(value)) {
    throw new Error(`${path}: 必须是有限 [x,y,z]`);
  }
  if (Math.hypot(value[0], value[1], value[2]) === 0) {
    throw new Error(`${path}: 不能是零向量`);
  }
  return value;
}

/**
 * 校验 strap.up 可在每个顶点构造宽度方向（与 `@guiwei/clay-kit#Strap` 同一弦切线阈值）；
 * 平行时显式拒绝，不做静默换轴。
 */
function assertStrapUp(points: readonly [number, number, number][], up: Vec3, path: string): void {
  const upLength = Math.hypot(up[0], up[1], up[2]);
  points.forEach((_, index) => {
    const before = points[Math.max(0, index - 1)] as [number, number, number];
    const after = points[Math.min(points.length - 1, index + 1)] as [number, number, number];
    const tangent: [number, number, number] = [after[0] - before[0], after[1] - before[1], after[2] - before[2]];
    const tangentLength = Math.hypot(tangent[0], tangent[1], tangent[2]);
    if (tangentLength === 0) {
      throw new Error(`${path}.points[${index}]: 前后点重合，无法确定切线`);
    }
    const cross: [number, number, number] = [
      up[1] * tangent[2] - up[2] * tangent[1],
      up[2] * tangent[0] - up[0] * tangent[2],
      up[0] * tangent[1] - up[1] * tangent[0],
    ];
    if (Math.hypot(cross[0], cross[1], cross[2]) <= 1e-6 * upLength * tangentLength) {
      throw new Error(`${path}.up: 与 ${path}.points[${index}] 处切线平行，无法确定带宽方向`);
    }
  });
}

/** 解析 `clay-kit/<n>`；格式不匹配返回 null。 */
function kitMajorVersion(value: string): number | null {
  const match = /^clay-kit\/([0-9]+)$/u.exec(value);
  return match === null ? null : Number.parseInt(match[1] as string, 10);
}

/** 折线/螺旋类节点首次可用的 Kit 主版本。 */
const MIN_PATH_NODE_KIT_MAJOR = 3;

/** 仅在 kit 3+ 可用的节点类型。 */
const KIT_V3_NODE_KINDS: ReadonlySet<string> = new Set(["cable", "strap", "frame", "coil"]);

/** 圆管端帽枚举。 */
const TUBE_CAPS: readonly ClayTubeCap[] = ["flat", "round", "none"];

/** 矩形截面带端帽枚举。 */
const STRAP_CAPS: readonly ClayStrapCap[] = ["flat", "none"];

/** 螺旋旋向枚举。 */
const COIL_HANDEDNESS: readonly ClayCoilHandedness[] = ["right", "left"];

/** 节点校验上下文（Kit 版本约束）。 */
interface NodeValidationContext {
  readonly kitVersion: string;
  readonly allowPathNodes: boolean;
}

function assertNode(raw: unknown, path: string, context: NodeValidationContext): IRNode {
  if (raw === null || typeof raw !== "object") {
    throw new Error(`${path}: 节点必须是对象`);
  }
  const node = raw as { kind?: unknown };
  const kind = node.kind;
  if (typeof kind === "string" && KIT_V3_NODE_KINDS.has(kind) && !context.allowPathNodes) {
    throw new Error(
      `${path}: 节点 kind=${kind} 需要 kitVersion ≥ clay-kit/${MIN_PATH_NODE_KIT_MAJOR}（当前 ${context.kitVersion}）`,
    );
  }
  (raw as { transform?: IRTransform }).transform = assertTransform((raw as { transform?: unknown }).transform, path);
  switch (kind) {
    case "group": {
      const children = (raw as { children?: unknown }).children;
      if (!Array.isArray(children)) {
        throw new Error(`${path}: group.children 必须是数组`);
      }
      children.forEach((child, index) => assertNode(child, `${path}.children[${index}]`, context));
      return raw as IRNode;
    }
    case "box": {
      const value = raw as { size?: unknown; radius?: unknown; chamfer?: unknown };
      if (!isVec3(value.size) || !value.size.every((entry) => entry > 0)) {
        throw new Error(`${path}: box.size 必须是三个正数`);
      }
      if (typeof value.radius !== "number" || value.radius < 0) {
        throw new Error(`${path}: box.radius 必须是非负数`);
      }
      if (typeof value.chamfer !== "number" || value.chamfer < 0) {
        throw new Error(`${path}: box.chamfer 必须是非负数`);
      }
      if (value.radius > 0 && value.chamfer > 0) {
        throw new Error(`${path}: box.chamfer 与 radius 只能二选一`);
      }
      const minDim = Math.min(...value.size);
      if (value.radius > minDim / 2.2 + 1e-3 || value.chamfer > minDim / 4 + 1e-3) {
        throw new Error(`${path}: box.radius/chamfer 超过钳制上限（IR 必须已规范化）`);
      }
      return raw as IRNode;
    }
    case "cylinder": {
      const value = raw as { radius?: unknown; radiusTop?: unknown; height?: unknown };
      if (
        typeof value.radius !== "number" ||
        typeof value.radiusTop !== "number" ||
        typeof value.height !== "number" ||
        value.height <= 0
      ) {
        throw new Error(`${path}: cylinder 半径/高度非法`);
      }
      return raw as IRNode;
    }
    case "sphere": {
      const value = raw as { radius?: unknown; thetaStart?: unknown; thetaLength?: unknown };
      if (typeof value.radius !== "number" || value.radius <= 0) {
        throw new Error(`${path}: sphere.radius 必须是正数`);
      }
      if (
        typeof value.thetaStart !== "number" ||
        typeof value.thetaLength !== "number" ||
        value.thetaStart < 0 ||
        value.thetaLength <= 0 ||
        value.thetaStart + value.thetaLength > Math.PI + 1e-4
      ) {
        throw new Error(`${path}: sphere.thetaStart/thetaLength 非法`);
      }
      return raw as IRNode;
    }
    case "circle": {
      const value = raw as { radius?: unknown; innerRadius?: unknown };
      if (typeof value.radius !== "number" || value.radius <= 0) {
        throw new Error(`${path}: circle.radius 必须是正数`);
      }
      if (typeof value.innerRadius !== "number" || value.innerRadius < 0 || value.innerRadius >= value.radius) {
        throw new Error(`${path}: circle.innerRadius 必须 >=0 且小于 radius`);
      }
      return raw as IRNode;
    }
    case "lathe": {
      const points = (raw as { points?: unknown }).points;
      if (
        !Array.isArray(points) ||
        points.length < 2 ||
        points.some(
          (entry) =>
            !Array.isArray(entry) ||
            entry.length !== 2 ||
            entry.some((value) => typeof value !== "number" || !Number.isFinite(value)),
        )
      ) {
        throw new Error(`${path}: lathe.points 必须是至少 2 个 [radius,y]`);
      }
      return raw as IRNode;
    }
    case "torus": {
      const value = raw as { radius?: unknown; tube?: unknown };
      if (typeof value.radius !== "number" || typeof value.tube !== "number") {
        throw new Error(`${path}: torus.radius/tube 非法`);
      }
      return raw as IRNode;
    }
    case "plate": {
      const value = raw as { points?: unknown; holes?: unknown; thickness?: unknown };
      const points = readContour(value.points, `${path}.points`);
      const rawHoles = value.holes ?? [];
      if (!Array.isArray(rawHoles) || rawHoles.length > 8) {
        throw new Error(`${path}: plate.holes 必须是最多 8 个轮廓`);
      }
      const holes = rawHoles.map((hole, index) => readContour(hole, `${path}.holes[${index}]`));
      const issues = validatePlateContours(points, holes, 8);
      if (issues.length > 0) {
        const first = issues[0] as { path: string; message: string };
        throw new Error(`${path}.${first.path}: ${first.message}`);
      }
      if (typeof value.thickness !== "number" || value.thickness <= 0) {
        throw new Error(`${path}: plate.thickness 必须是正数`);
      }
      return raw as IRNode;
    }
    case "wedge": {
      const value = raw as { size?: unknown; height?: unknown; frontHeight?: unknown };
      if (
        !Array.isArray(value.size) ||
        value.size.length !== 2 ||
        !value.size.every((entry) => typeof entry === "number" && Number.isFinite(entry) && entry > 0)
      ) {
        throw new Error(`${path}: wedge.size 必须是两个正数`);
      }
      if (typeof value.height !== "number" || value.height <= 0) {
        throw new Error(`${path}: wedge.height 必须是正数`);
      }
      if (typeof value.frontHeight !== "number" || value.frontHeight < 0 || value.frontHeight >= value.height) {
        throw new Error(`${path}: wedge.frontHeight 非法`);
      }
      return raw as IRNode;
    }
    case "capsule": {
      const value = raw as { radius?: unknown; length?: unknown };
      if (typeof value.radius !== "number" || value.radius <= 0) {
        throw new Error(`${path}: capsule.radius 必须是正数`);
      }
      if (typeof value.length !== "number" || value.length < 0) {
        throw new Error(`${path}: capsule.length 必须是非负数`);
      }
      return raw as IRNode;
    }
    case "tube": {
      const value = raw as { outerRadius?: unknown; innerRadius?: unknown; height?: unknown };
      if (typeof value.outerRadius !== "number" || typeof value.innerRadius !== "number") {
        throw new Error(`${path}: tube 半径非法`);
      }
      if (typeof value.height !== "number" || value.height <= 0 || !(value.innerRadius > 0) || !(value.innerRadius < value.outerRadius)) {
        throw new Error(`${path}: tube.innerRadius 必须 >0 且小于 outerRadius`);
      }
      return raw as IRNode;
    }
    case "cable": {
      const value = raw as {
        points?: unknown;
        radius?: unknown;
        cap?: unknown;
        radialSegments?: unknown;
        capSegments?: unknown;
      };
      readPathPoints(value.points, `${path}.points`);
      readPositive(value.radius, `${path}.radius`);
      readEnum(value.cap, `${path}.cap`, TUBE_CAPS);
      readIntegerInRange(value.radialSegments, `${path}.radialSegments`, 3, 24);
      readIntegerInRange(value.capSegments, `${path}.capSegments`, 2, 8);
      return raw as IRNode;
    }
    case "strap": {
      const value = raw as {
        points?: unknown;
        width?: unknown;
        thickness?: unknown;
        up?: unknown;
        cap?: unknown;
      };
      const points = readPathPoints(value.points, `${path}.points`);
      readPositive(value.width, `${path}.width`);
      readPositive(value.thickness, `${path}.thickness`);
      const up = readUp(value.up, `${path}.up`);
      readEnum(value.cap, `${path}.cap`, STRAP_CAPS);
      assertStrapUp(points, up, path);
      return raw as IRNode;
    }
    case "frame": {
      const value = raw as {
        width?: unknown;
        height?: unknown;
        cornerRadius?: unknown;
        rimWidth?: unknown;
        depth?: unknown;
        cornerSegments?: unknown;
      };
      const width = readPositive(value.width, `${path}.width`);
      const height = readPositive(value.height, `${path}.height`);
      const cornerRadius = readNonNegative(value.cornerRadius, `${path}.cornerRadius`);
      const rimWidth = readPositive(value.rimWidth, `${path}.rimWidth`);
      readPositive(value.depth, `${path}.depth`);
      readIntegerInRange(value.cornerSegments, `${path}.cornerSegments`, 2, 16);
      const half = Math.min(width, height) / 2;
      if (cornerRadius > half) {
        throw new Error(`${path}: frame.cornerRadius 必须 ≤ min(width,height)/2`);
      }
      if (!(rimWidth < half)) {
        throw new Error(`${path}: frame.rimWidth 必须小于 min(width,height)/2（否则内轮廓非正）`);
      }
      return raw as IRNode;
    }
    case "coil": {
      const value = raw as {
        radius?: unknown;
        wireRadius?: unknown;
        turns?: unknown;
        pitch?: unknown;
        segmentsPerTurn?: unknown;
        radialSegments?: unknown;
        cap?: unknown;
        capSegments?: unknown;
        handedness?: unknown;
      };
      readPositive(value.radius, `${path}.radius`);
      readPositive(value.wireRadius, `${path}.wireRadius`);
      const turns = readPositive(value.turns, `${path}.turns`);
      if (turns > 20) {
        throw new Error(`${path}: coil.turns 不能超过 20`);
      }
      readPositive(value.pitch, `${path}.pitch`);
      const segmentsPerTurn = readIntegerInRange(value.segmentsPerTurn, `${path}.segmentsPerTurn`, 4, 64);
      readIntegerInRange(value.radialSegments, `${path}.radialSegments`, 3, 24);
      readEnum(value.cap, `${path}.cap`, TUBE_CAPS);
      readIntegerInRange(value.capSegments, `${path}.capSegments`, 2, 8);
      readEnum(value.handedness, `${path}.handedness`, COIL_HANDEDNESS);
      const pointCount = Math.ceil(turns * segmentsPerTurn) + 1;
      if (pointCount > 512) {
        throw new Error(`${path}: coil 中心线 ${pointCount} 点超过上限 512`);
      }
      return raw as IRNode;
    }
    default:
      throw new Error(`${path}: 未知节点 kind=${String(kind)}`);
  }
}

/**
 * 校验 IR 外壳与根节点（fail-fast；渲染服务在进入页面之前调用）。
 *
 * @param value 未信任 JSON。
 * @returns 通过校验的 IR（不做规范化/哈希）。
 * @throws Error 结构非法（由服务映射为 `RENDER_INVALID_IR`）。
 */
export function parseClayIR(value: unknown): ClayIR {
  if (value === null || typeof value !== "object") {
    throw new Error("IR 必须是对象");
  }
  const ir = value as Partial<ClayIR>;
  if (ir.format !== CLAY_IR_FORMAT) {
    throw new Error(`IR.format 必须是 ${CLAY_IR_FORMAT}`);
  }
  if (ir.version === CLAY_IR_LEGACY_VERSION) {
    throw new Error("IR v1 已退役：运行面只接受 IR v2，请重新编译内容");
  }
  if (ir.version !== CLAY_IR_VERSION) {
    throw new Error(`IR.version 必须是 ${CLAY_IR_VERSION}`);
  }
  if (typeof ir.kitVersion !== "string" || ir.kitVersion.length === 0) {
    throw new Error("IR.kitVersion 必须是非空字符串");
  }
  if (ir.units !== CLAY_UNITS) {
    throw new Error(`IR.units 必须是 ${CLAY_UNITS}`);
  }
  const palette = ir.palette;
  if (palette === null || typeof palette !== "object" || typeof palette.primary !== "string") {
    throw new Error("IR.palette.primary 必须是 #RRGGBB");
  }
  if (ir.root === null || typeof ir.root !== "object" || (ir.root as { kind?: unknown }).kind !== "group") {
    throw new Error("IR.root 必须是 group 节点");
  }
  // 新增折线/螺旋节点只在 kit 3+ 合法；旧 clay-kit/2 内容继续按 11 类渲染。
  const kitMajor = kitMajorVersion(ir.kitVersion);
  assertNode(ir.root, "root", {
    kitVersion: ir.kitVersion,
    allowPathNodes: kitMajor !== null && kitMajor >= MIN_PATH_NODE_KIT_MAJOR,
  });
  return ir as ClayIR;
}

/** 校验视角列表（缺省为 `CLAY_VIEW_ORDER`）。 */
export function parseViews(raw: unknown): readonly ClayViewId[] {
  if (raw === undefined) {
    return CLAY_VIEW_ORDER;
  }
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new Error("views 必须是非空数组");
  }
  const views = raw.map((entry) => {
    if (typeof entry !== "string" || !VIEWS.has(entry as ClayViewId)) {
      throw new Error(`未知视角：${String(entry)}`);
    }
    return entry as ClayViewId;
  });
  return views;
}

/** 校验覆盖参数。 */
export function parseOverrides(raw: unknown): ClayOverrides {
  if (raw === undefined || raw === null) {
    return {};
  }
  if (typeof raw !== "object") {
    throw new Error("overrides 必须是对象");
  }
  const overrides = raw as ClayOverrides;
  if (
    overrides.primaryColor !== undefined &&
    (typeof overrides.primaryColor !== "string" || !/^#[0-9a-fA-F]{6}$/u.test(overrides.primaryColor))
  ) {
    throw new Error("overrides.primaryColor 必须是 #RRGGBB");
  }
  if (overrides.scale !== undefined && (typeof overrides.scale !== "number" || overrides.scale <= 0)) {
    throw new Error("overrides.scale 必须是正数");
  }
  if (overrides.rotationY !== undefined && (typeof overrides.rotationY !== "number" || !Number.isFinite(overrides.rotationY))) {
    throw new Error("overrides.rotationY 必须是有限数字");
  }
  return overrides;
}
