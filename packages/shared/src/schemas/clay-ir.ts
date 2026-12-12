/**
 * Clay IR 共享契约：节点类型、预算、palette 与结构校验（唯一机器可读源）。
 *
 * 权威文档：docs/progress/ai-clay-codegen/implementation/02-data-and-api.md §4；
 * docs/progress/ai-clay-codegen/full-design/04-data-contracts.md §3。
 */
import { z } from 'zod';

import '../zod-config.js';

/**
 * 有限数字（Zod 4 的 `z.number()` 已拒绝 NaN/Infinity；保留语义别名便于阅读）。
 */
export const FiniteNumber = z.number();
/** `#rrggbb` 颜色（IR 颜色只允许 props.color/shade()/palette() 派生）。 */
export const HexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/u, '颜色必须是 #rrggbb 十六进制');

// ---------------------------------------------------------------------------
// 1. 常量与预算（与 00-README §4.1、04 §3.2 一致；所有包禁止写字面量）
// ---------------------------------------------------------------------------

/** Clay IR 格式标识。 */
export const CLAY_IR_FORMAT = 'guiwei.clay.scene';
/** Clay IR 格式版本。 */
export const CLAY_IR_VERSION = 2;
/** 已退役的 IR 版本；运行面不做 v1 兼容，只允许重新编译。 */
export const CLAY_IR_LEGACY_VERSION = 1;
/** Kit 语义版本（组件/shade/palette/jsx-runtime）。 */
export const CLAY_KIT_VERSION = 'clay-kit/3';
/** 折线/螺旋类新节点首次可用的 Kit 主版本（`cable/strap/frame/coil`）。 */
export const CLAY_KIT_V3_MAJOR = 3;
/** 仅允许在 `kitVersion >= clay-kit/3` 出现的节点类型。 */
export const CLAY_KIT_V3_NODE_KINDS = ['cable', 'strap', 'frame', 'coil'] as const;
/** {@link CLAY_KIT_V3_NODE_KINDS} 的元素类型。 */
export type ClayKitV3NodeKind = (typeof CLAY_KIT_V3_NODE_KINDS)[number];
/** 编译器语义版本（AST 白名单/JSX 变换/求值）。 */
export const CLAY_COMPILER_VERSION = 'clay-compiler/2';
/** 沙箱语义版本（Node/权限/vm 语义）。 */
export const SANDBOX_VERSION = 'clay-sandbox/node24-vm/1';
/** 展示预设版本（相机/灯光/背景/阴影/色调映射/AA）。 */
export const CLAY_PRESET_VERSION = 'clay-preset/1';
/** 视图集版本（hero + 4 technical）。 */
export const VIEW_SET_VERSION = 'viewset/3';

/** Clay IR/源码硬预算（04 §3.2、00-README §4.6）。 */
export const CLAY_IR_LIMITS = Object.freeze({
  /** IR 节点上限（含 group）。 */
  maxNodes: 160,
  /** IR 树深度上限。 */
  maxDepth: 8,
  /** 部件上限（非 group 节点）。 */
  maxParts: 48,
  /** 开口/内聚内页类形状允许的部件上限（风格门禁口径）。 */
  maxPartsOpen: 10,
  /** IR 序列化字节上限。 */
  maxIrBytes: 262_144,
  /** 源码字节上限。 */
  maxSourceBytes: 49_152,
  /** 三角面上限（渲染/门禁）。 */
  maxTriangles: 80_000,
  /** 旋转段数（cylinder/lathe/circle）上限。 */
  maxRadialSegments: 96,
  /** 圆弧段数（torus tubular）上限。 */
  maxTubularSegments: 128,
  /** Lathe 轮廓点上限。 */
  maxLathePoints: 64,
  /** Plate 单个轮廓点上限。 */
  maxPlatePoints: 64,
  /** Plate 孔洞数量上限。 */
  maxPlateHoles: 8,
  /** 折线路径点上限（cable/strap）。 */
  maxPathPoints: 32,
  /** 折线圆管圆周段数上限（cable/coil）。 */
  maxPathRadialSegments: 24,
  /** 折线圆管端帽分段上限（cable/coil round cap）。 */
  maxPathCapSegments: 8,
  /** Frame 每角圆弧段数上限。 */
  maxFrameCornerSegments: 16,
  /** Coil 圈数上限。 */
  maxCoilTurns: 20,
  /** Coil 每圈分段上限。 */
  maxCoilSegmentsPerTurn: 64,
  /** Coil 中心线总点数上限（含首尾）。 */
  maxCoilPoints: 512,
} as const);

/** IR 哈希契约（实现唯一来源是 `@guiwei/clay-kit#hashIR`）。 */
export const CLAY_IR_HASH = Object.freeze({
  /** 哈希算法。 */
  algorithm: 'sha256',
  /** 输出编码。 */
  encoding: 'lowercase-hex',
  /** 输入口径：IR v2 的 canonical JSON（键排序、4 位小数量化、无空白）。 */
  input: 'canonical-json',
} as const);

/** IR 数字量化精度（4 位小数，canonical JSON 口径）。 */
export const CLAY_NUMBER_PRECISION = 4;

/**
 * 解析 `clay-kit/<n>` 的 Kit 主版本号。
 *
 * @param kitVersion Kit 版本字符串（如 `clay-kit/3`）。
 * @returns 非负整数主版本；格式不匹配时返回 `null`。
 */
export function clayKitMajorVersion(kitVersion: string): number | null {
  const match = /^clay-kit\/([0-9]+)$/u.exec(kitVersion);
  if (match === null) {
    return null;
  }
  return Number.parseInt(match[1] as string, 10);
}

/**
 * 判断节点类型是否仅在 kit 3+ 可用。
 *
 * @param kind 节点类型字符串。
 * @returns 命中 `cable/strap/frame/coil` 时为 true。
 */
export function isClayKitV3NodeKind(kind: string): kind is ClayKitV3NodeKind {
  return (CLAY_KIT_V3_NODE_KINDS as readonly string[]).includes(kind);
}

// ---------------------------------------------------------------------------
// 2. 基础类型：向量/变换/材质
// ---------------------------------------------------------------------------

/** 3 维向量（cm 或弧度/比例，取决于字段语义）。 */
export const ClayVec3 = z.tuple([FiniteNumber, FiniteNumber, FiniteNumber]);
/** {@link ClayVec3} 的 TypeScript 类型。 */
export type ClayVec3 = z.infer<typeof ClayVec3>;

/** 非负有限数（半径/厚度等）。 */
export const NonNegativeNumber = FiniteNumber.min(0);
/** 正有限数（尺寸/高度/半径）。 */
export const PositiveNumber = FiniteNumber.gt(0);

/** 节点变换：局部矩阵 = T(position)·R(rotation)·S(scale)；rotation 为 three Euler XYZ 弧度。 */
export const ClayTransform = z.strictObject({
  /** 平移（cm，默认 `[0,0,0]`）。 */
  position: ClayVec3.default([0, 0, 0]),
  /** 旋转（弧度，默认 `[0,0,0]`）。 */
  rotation: ClayVec3.default([0, 0, 0]),
  /** 缩放（默认 `[1,1,1]`；非均匀 scale 仅用于椭球等明确场景）。 */
  scale: ClayVec3.default([1, 1, 1]),
});
/** {@link ClayTransform} 的 TypeScript 类型。 */
export type ClayTransform = z.infer<typeof ClayTransform>;

/** 材质：clay 统一哑光；语义色由 IR palette 提供。 */
export const ClayMaterial = z.strictObject({
  /** 颜色（`#rrggbb`，来自 props.color/shade()/palette()）。 */
  color: HexColor,
  /** 粗糙度（默认 0.86）。 */
  roughness: FiniteNumber.min(0).max(1).default(0.86),
  /** 金属度（默认 0；clay 风格应保持 0）。 */
  metalness: FiniteNumber.min(0).max(1).default(0),
  /** 不透明度（默认 1；内置无透明件）。 */
  opacity: FiniteNumber.min(0).max(1).optional(),
  /** 自发光颜色（仅功能发光件）。 */
  emissive: HexColor.optional(),
  /** 自发光强度（0–4）。 */
  emissiveIntensity: FiniteNumber.min(0).max(4).optional(),
  /** 分面法线（默认 false）。 */
  flat: z.boolean().optional(),
});
/** {@link ClayMaterial} 的 TypeScript 类型。 */
export type ClayMaterial = z.infer<typeof ClayMaterial>;

/** 节点公共外壳（group）。 */
const nodeBase = { transform: ClayTransform.optional() } as const;
/** geometry 节点公共外壳（transform + material）。 */
const geometryBase = { transform: ClayTransform.optional(), material: ClayMaterial } as const;

// ---------------------------------------------------------------------------
// 3. Clay IR 节点（guiwei.clay.scene/2）
// ---------------------------------------------------------------------------

/** 分组节点：纯变换容器。 */
export interface ClayGroupNode {
  /** 节点类型。 */
  kind: 'group';
  /** 变换。 */
  transform?: ClayTransform;
  /** 子节点（≥1）。 */
  children: ClaySceneNode[];
}

/** 圆角盒节点（平表面 + 倒角；外廓 = size）。 */
export interface ClayBoxNode {
  /** 节点类型。 */
  kind: 'box';
  /** 外廓尺寸 cm（三边 > 0）。 */
  size: ClayVec3;
  /** 圆角半径（cm；已按 min(size)/2.2 钳制；0 表直角盒）。 */
  radius: number;
  /** 直倒角宽度（cm；已按 min(size)/4 钳制；与 radius 互斥）。 */
  chamfer: number;
  /** 圆角分段（1–8，默认 3）。 */
  smoothness: number;
  /** 变换。 */
  transform?: ClayTransform;
  /** 材质。 */
  material: ClayMaterial;
}

/** 圆柱/圆台节点（轴 = 局部 Y，几何中心为锚点）。 */
export interface ClayCylinderNode {
  /** 节点类型。 */
  kind: 'cylinder';
  /** 底半径。 */
  radius: number;
  /** 顶半径。 */
  radiusTop: number;
  /** 高度（>0）。 */
  height: number;
  /** 圆周段数（3–96）。 */
  segments: number;
  /** 变换。 */
  transform?: ClayTransform;
  /** 材质。 */
  material: ClayMaterial;
}

/** 球体节点（非均匀 scale 得到椭球）。 */
export interface ClaySphereNode {
  /** 节点类型。 */
  kind: 'sphere';
  /** 半径。 */
  radius: number;
  /** 经度段数（3–96）。 */
  widthSegments: number;
  /** 纬度段数（2–96）。 */
  heightSegments: number;
  /** 极角起点（弧度，0 ≤ thetaStart ≤ π）。 */
  thetaStart: number;
  /** 极角跨度（弧度，0 < thetaLength ≤ π）。 */
  thetaLength: number;
  /** 变换。 */
  transform?: ClayTransform;
  /** 材质。 */
  material: ClayMaterial;
}

/** 回转体节点（轮廓绕局部 Y 轴回转）。 */
export interface ClayLatheNode {
  /** 节点类型。 */
  kind: 'lathe';
  /** 轮廓点 `[radius, y]`（2–64 个；首尾 radius=0 才封闭）。 */
  points: [number, number][];
  /** 回转段数（3–96）。 */
  segments: number;
  /** 变换。 */
  transform?: ClayTransform;
  /** 材质。 */
  material: ClayMaterial;
}

/** 圆环节点（位于局部 XY 平面，孔轴 = 局部 Z）。 */
export interface ClayTorusNode {
  /** 节点类型。 */
  kind: 'torus';
  /** 环半径。 */
  radius: number;
  /** 管半径。 */
  tube: number;
  /** 径向段数（3–48）。 */
  radialSegments: number;
  /** 管向段数（3–128）。 */
  tubularSegments: number;
  /** 弧度（0–2π）。 */
  arc: number;
  /** 变换。 */
  transform?: ClayTransform;
  /** 材质。 */
  material: ClayMaterial;
}

/** 单面圆片节点（法线 +Z；面向镜片/贴花/正面记号）。 */
export interface ClayCircleNode {
  /** 节点类型。 */
  kind: 'circle';
  /** 外半径。 */
  radius: number;
  /** 内半径（0 为实心圆片；>0 为圆环片）。 */
  innerRadius: number;
  /** 段数（3–96）。 */
  segments: number;
  /** 变换。 */
  transform?: ClayTransform;
  /** 材质。 */
  material: ClayMaterial;
}

/** 轮廓板节点（局部 XY 平面轮廓 + 孔洞，沿 +Z 居中成体）。 */
export interface ClayPlateNode {
  /** 节点类型。 */
  kind: 'plate';
  /** 外轮廓点列（3–64 个 `[x, y]`；简单闭合）。 */
  points: [number, number][];
  /** 孔洞轮廓（0–8 个；各自简单闭合、互不相交且位于外轮廓内）。 */
  holes: [number, number][][];
  /** 厚度（cm，>0）。 */
  thickness: number;
  /** 变换。 */
  transform?: ClayTransform;
  /** 材质。 */
  material: ClayMaterial;
}

/** 单斜面楔形块节点（底面位于局部 XZ 平面，-Z 为高侧）。 */
export interface ClayWedgeNode {
  /** 节点类型。 */
  kind: 'wedge';
  /** 底面尺寸 `[width, depth]`（cm，均 >0）。 */
  size: [number, number];
  /** 高侧高度（cm，>0）。 */
  height: number;
  /** 低侧高度（cm，0 ≤ frontHeight < height）。 */
  frontHeight: number;
  /** 变换。 */
  transform?: ClayTransform;
  /** 材质。 */
  material: ClayMaterial;
}

/** 胶囊体节点（轴 = 局部 Y，中心在原点）。 */
export interface ClayCapsuleNode {
  /** 节点类型。 */
  kind: 'capsule';
  /** 半径（cm，>0）。 */
  radius: number;
  /** 圆柱段长度（cm，≥0）。 */
  length: number;
  /** 圆周段数（3–96）。 */
  radialSegments: number;
  /** 单侧半球纬度段数（2–32）。 */
  capSegments: number;
  /** 变换。 */
  transform?: ClayTransform;
  /** 材质。 */
  material: ClayMaterial;
}

/** 空心管节点（轴 = 局部 Y，带环形端面）。 */
export interface ClayTubeNode {
  /** 节点类型。 */
  kind: 'tube';
  /** 外半径（cm，>0）。 */
  outerRadius: number;
  /** 内半径（cm，>0 且 < outerRadius）。 */
  innerRadius: number;
  /** 高度（cm，>0）。 */
  height: number;
  /** 圆周段数（3–96）。 */
  segments: number;
  /** 变换。 */
  transform?: ClayTransform;
  /** 材质。 */
  material: ClayMaterial;
}

/** 折线圆管节点（数据线/软管/提手；`cable` 仅限 kit 3+）。 */
export interface ClayCableNode {
  /** 节点类型。 */
  kind: 'cable';
  /** 中心线点列 `[x, y, z]`（2–32 个；连续、无重复点、无零长度段）。 */
  points: [number, number, number][];
  /** 管半径（cm，> 0）。 */
  radius: number;
  /** 端帽模式（默认 flat）。 */
  cap: 'flat' | 'round' | 'none';
  /** 圆周段数（3–24，默认 12）。 */
  radialSegments: number;
  /** 圆帽半球分段（2–8，默认 4；仅 round 使用）。 */
  capSegments: number;
  /** 变换。 */
  transform?: ClayTransform;
  /** 材质。 */
  material: ClayMaterial;
}

/** 折线矩形截面带节点（包带/表带/腰带；`strap` 仅限 kit 3+）。 */
export interface ClayStrapNode {
  /** 节点类型。 */
  kind: 'strap';
  /** 中心线点列 `[x, y, z]`（2–32 个；连续、无重复点、无零长度段）。 */
  points: [number, number, number][];
  /** 带宽（cm，> 0）。 */
  width: number;
  /** 带厚（cm，> 0）。 */
  thickness: number;
  /** 宽度方向参考向量（默认 `[0,1,0]`；不得为 0 或与路径切线平行）。 */
  up: [number, number, number];
  /** 端帽模式（默认 flat）。 */
  cap: 'flat' | 'none';
  /** 变换。 */
  transform?: ClayTransform;
  /** 材质。 */
  material: ClayMaterial;
}

/** 圆角矩形开口框节点（眼镜框/包口/提手环；`frame` 仅限 kit 3+）。 */
export interface ClayFrameNode {
  /** 节点类型。 */
  kind: 'frame';
  /** 外宽（cm，> 0）。 */
  width: number;
  /** 外高（cm，> 0）。 */
  height: number;
  /** 外轮廓圆角半径（cm，0 ≤ cornerRadius ≤ min(width,height)/2）。 */
  cornerRadius: number;
  /** 框边宽（cm，> 0 且 < min(width,height)/2；保证内轮廓为正）。 */
  rimWidth: number;
  /** 沿 Z 的厚度（cm，> 0；几何沿 Z 居中）。 */
  depth: number;
  /** 每角圆弧段数（2–16，默认 6；轮廓点数 `N = 4 × cornerSegments × 2`）。 */
  cornerSegments: number;
  /** 变换。 */
  transform?: ClayTransform;
  /** 材质。 */
  material: ClayMaterial;
}

/** 螺旋圆管节点（盘绕线缆/弹簧；`coil` 仅限 kit 3+）。 */
export interface ClayCoilNode {
  /** 节点类型。 */
  kind: 'coil';
  /** 螺旋中心半径（cm，> 0）。 */
  radius: number;
  /** 线径/管半径（cm，> 0）。 */
  wireRadius: number;
  /** 圈数（> 0 且 ≤ 20；可为小数）。 */
  turns: number;
  /** 每圈高度（cm，> 0；总高 = turns × pitch，沿 Y 居中）。 */
  pitch: number;
  /** 每圈分段（4–64，默认 16）。 */
  segmentsPerTurn: number;
  /** 圆周段数（3–24，默认 12）。 */
  radialSegments: number;
  /** 端帽模式（默认 flat）。 */
  cap: 'flat' | 'round' | 'none';
  /** 圆帽半球分段（2–8，默认 4；仅 round 使用）。 */
  capSegments: number;
  /** 旋向（默认 right；left 镜像螺旋方向，不改变点列数量）。 */
  handedness: 'right' | 'left';
  /** 变换。 */
  transform?: ClayTransform;
  /** 材质。 */
  material: ClayMaterial;
}

/** IR 节点联合。 */
export type ClaySceneNode =
  | ClayGroupNode
  | ClayBoxNode
  | ClayCylinderNode
  | ClaySphereNode
  | ClayLatheNode
  | ClayTorusNode
  | ClayCircleNode
  | ClayPlateNode
  | ClayWedgeNode
  | ClayCapsuleNode
  | ClayTubeNode
  | ClayCableNode
  | ClayStrapNode
  | ClayFrameNode
  | ClayCoilNode;

/** IR 节点类型别名。 */
export type ClayIRNode = ClaySceneNode;

/** 递归节点 schema（子节点引用自身；深度/数量由 `ClayIR` superRefine 校验）。 */
export const ClaySceneNode: z.ZodType<ClaySceneNode> = z.lazy(() =>
  z.union([
    ClayGroupNode,
    ClayBoxNode,
    ClayCylinderNode,
    ClaySphereNode,
    ClayLatheNode,
    ClayTorusNode,
    ClayCircleNode,
    ClayPlateNode,
    ClayWedgeNode,
    ClayCapsuleNode,
    ClayTubeNode,
    ClayCableNode,
    ClayStrapNode,
    ClayFrameNode,
    ClayCoilNode,
  ]),
);

/** 分组节点。 */
export const ClayGroupNode: z.ZodType<ClayGroupNode> = z.strictObject({
  kind: z.literal('group'),
  ...nodeBase,
  children: z.array(ClaySceneNode).min(1).max(CLAY_IR_LIMITS.maxNodes),
});

/** 圆角盒节点。 */
export const ClayBoxNode: z.ZodType<ClayBoxNode> = z.strictObject({
  kind: z.literal('box'),
  size: z.tuple([PositiveNumber, PositiveNumber, PositiveNumber]),
  radius: NonNegativeNumber,
  chamfer: NonNegativeNumber.default(0),
  smoothness: z.number().int().min(1).max(8),
  ...geometryBase,
});

/** 圆柱/圆台节点。 */
export const ClayCylinderNode: z.ZodType<ClayCylinderNode> = z.strictObject({
  kind: z.literal('cylinder'),
  radius: NonNegativeNumber,
  radiusTop: NonNegativeNumber,
  height: PositiveNumber,
  segments: z.number().int().min(3).max(CLAY_IR_LIMITS.maxRadialSegments),
  ...geometryBase,
});

/** 球体节点。 */
export const ClaySphereNode: z.ZodType<ClaySphereNode> = z.strictObject({
  kind: z.literal('sphere'),
  radius: PositiveNumber,
  widthSegments: z.number().int().min(3).max(CLAY_IR_LIMITS.maxRadialSegments),
  heightSegments: z.number().int().min(2).max(CLAY_IR_LIMITS.maxRadialSegments),
  thetaStart: FiniteNumber.min(0).max(Math.PI).default(0),
  thetaLength: FiniteNumber.gt(0).max(Math.PI).default(Math.PI),
  ...geometryBase,
});

/** 回转体节点。 */
export const ClayLatheNode: z.ZodType<ClayLatheNode> = z.strictObject({
  kind: z.literal('lathe'),
  points: z.array(z.tuple([NonNegativeNumber, FiniteNumber])).min(2).max(CLAY_IR_LIMITS.maxLathePoints),
  segments: z.number().int().min(3).max(CLAY_IR_LIMITS.maxRadialSegments),
  ...geometryBase,
});

/** 圆环节点。 */
export const ClayTorusNode: z.ZodType<ClayTorusNode> = z.strictObject({
  kind: z.literal('torus'),
  radius: PositiveNumber,
  tube: PositiveNumber,
  radialSegments: z.number().int().min(3).max(48),
  tubularSegments: z.number().int().min(3).max(CLAY_IR_LIMITS.maxTubularSegments),
  arc: FiniteNumber.gt(0).max(Math.PI * 2),
  ...geometryBase,
});

/** 单面圆片节点。 */
export const ClayCircleNode: z.ZodType<ClayCircleNode> = z.strictObject({
  kind: z.literal('circle'),
  radius: PositiveNumber,
  innerRadius: NonNegativeNumber.default(0),
  segments: z.number().int().min(3).max(CLAY_IR_LIMITS.maxRadialSegments),
  ...geometryBase,
});

/** 轮廓/孔洞校验（三角形化由渲染端负责；schema 层保证坐标有限与形状关系）。 */
export interface ClayPlateContourLimits {
  /** 单轮廓点数上限。 */
  readonly maxPoints: number;
  /** 孔洞数量上限。 */
  readonly maxHoles: number;
}

/** 轮廓点 `[x, y]`。 */
const ClayContourPoint = z.tuple([FiniteNumber, FiniteNumber]);
/** 单个轮廓（3–64 个点）。 */
const ClayContour = z.array(ClayContourPoint).min(3).max(CLAY_IR_LIMITS.maxPlatePoints);

/** 轮廓板节点。 */
export const ClayPlateNode: z.ZodType<ClayPlateNode> = z.strictObject({
  kind: z.literal('plate'),
  points: ClayContour,
  holes: z.array(ClayContour).max(CLAY_IR_LIMITS.maxPlateHoles).default([]),
  thickness: PositiveNumber,
  ...geometryBase,
});

/** 楔形块节点。 */
export const ClayWedgeNode: z.ZodType<ClayWedgeNode> = z.strictObject({
  kind: z.literal('wedge'),
  size: z.tuple([PositiveNumber, PositiveNumber]),
  height: PositiveNumber,
  frontHeight: NonNegativeNumber.default(0),
  ...geometryBase,
});

/** 胶囊体节点。 */
export const ClayCapsuleNode: z.ZodType<ClayCapsuleNode> = z.strictObject({
  kind: z.literal('capsule'),
  radius: PositiveNumber,
  length: NonNegativeNumber,
  radialSegments: z.number().int().min(3).max(CLAY_IR_LIMITS.maxRadialSegments),
  capSegments: z.number().int().min(2).max(32),
  ...geometryBase,
});

/** 空心管节点。 */
export const ClayTubeNode: z.ZodType<ClayTubeNode> = z.strictObject({
  kind: z.literal('tube'),
  outerRadius: PositiveNumber,
  innerRadius: PositiveNumber,
  height: PositiveNumber,
  segments: z.number().int().min(3).max(CLAY_IR_LIMITS.maxRadialSegments),
  ...geometryBase,
});

// ---------------------------------------------------------------------------
// 3.1 kit 3+ 新增节点（cable/strap/frame/coil）
// ---------------------------------------------------------------------------

/** 折线中心线点（cm）。 */
const ClayPathPoint = z.tuple([FiniteNumber, FiniteNumber, FiniteNumber]);
/** 折线中心线（2–32 个点）。 */
const ClayPath = z.array(ClayPathPoint).min(2).max(CLAY_IR_LIMITS.maxPathPoints);
/** 圆管端帽枚举。 */
const ClayPipeCap = z.enum(['flat', 'round', 'none']);
/** 带端帽枚举。 */
const ClayStrapCap = z.enum(['flat', 'none']);

/** 路径问题（索引 -1 表示整体字段问题）。 */
interface ClayPathIssue {
  /** 点索引（整体问题为 -1）。 */
  readonly index: number;
  /** 中文说明。 */
  readonly message: string;
}

/**
 * 检查折线路径的重复点与零长度段。
 *
 * @param points 中心线点列。
 * @returns 问题列表；空数组表示通过。
 */
function pathGeometryIssues(points: readonly (readonly [number, number, number])[]): ClayPathIssue[] {
  const issues: ClayPathIssue[] = [];
  const seen = new Map<string, number>();
  points.forEach((point, index) => {
    const key = `${point[0]},${point[1]},${point[2]}`;
    const first = seen.get(key);
    if (first !== undefined) {
      issues.push({ index, message: `points[${index}] 与 points[${first}] 重复（路径不允许重复点）` });
    } else {
      seen.set(key, index);
    }
    if (index === 0) {
      return;
    }
    const previous = points[index - 1] as readonly [number, number, number];
    if (previous[0] === point[0] && previous[1] === point[1] && previous[2] === point[2]) {
      issues.push({ index, message: `points[${index - 1}] 到 points[${index}] 是零长度段` });
    }
  });
  return issues;
}

/**
 * 检查 `strap.up` 可构造宽度方向：非零，且每个顶点切线与 up 不平行。
 *
 * @param points 中心线点列。
 * @param up 宽度方向参考向量。
 * @returns 问题列表；空数组表示通过。
 */
function strapFrameIssues(
  points: readonly (readonly [number, number, number])[],
  up: readonly [number, number, number],
): ClayPathIssue[] {
  const upLength = Math.hypot(up[0], up[1], up[2]);
  if (upLength === 0) {
    return [{ index: -1, message: 'up 不能是零向量' }];
  }
  const issues: ClayPathIssue[] = [];
  for (let index = 0; index < points.length; index += 1) {
    const before = points[Math.max(0, index - 1)] as readonly [number, number, number];
    const after = points[Math.min(points.length - 1, index + 1)] as readonly [number, number, number];
    const tangent: [number, number, number] = [after[0] - before[0], after[1] - before[1], after[2] - before[2]];
    const tangentLength = Math.hypot(tangent[0], tangent[1], tangent[2]);
    if (tangentLength === 0) {
      issues.push({ index, message: `points[${index}] 处前后点重合，无法确定切线` });
      continue;
    }
    const cross: [number, number, number] = [
      up[1] * tangent[2] - up[2] * tangent[1],
      up[2] * tangent[0] - up[0] * tangent[2],
      up[0] * tangent[1] - up[1] * tangent[0],
    ];
    const crossLength = Math.hypot(cross[0], cross[1], cross[2]);
    if (crossLength <= 1e-6 * upLength * tangentLength) {
      issues.push({ index, message: `up 与 points[${index}] 处切线平行，无法确定带宽方向` });
    }
  }
  return issues;
}

/** 折线圆管节点（cable）。 */
export const ClayCableNode: z.ZodType<ClayCableNode> = z
  .strictObject({
    kind: z.literal('cable'),
    points: ClayPath,
    radius: PositiveNumber,
    cap: ClayPipeCap.default('flat'),
    radialSegments: z.number().int().min(3).max(CLAY_IR_LIMITS.maxPathRadialSegments).default(12),
    capSegments: z.number().int().min(2).max(CLAY_IR_LIMITS.maxPathCapSegments).default(4),
    ...geometryBase,
  })
  .superRefine((node, ctx) => {
    for (const issue of pathGeometryIssues(node.points)) {
      ctx.addIssue({ code: 'custom', path: ['points', issue.index], message: issue.message });
    }
  });

/** 折线矩形截面带节点（strap）。 */
export const ClayStrapNode: z.ZodType<ClayStrapNode> = z
  .strictObject({
    kind: z.literal('strap'),
    points: ClayPath,
    width: PositiveNumber,
    thickness: PositiveNumber,
    up: ClayVec3.default([0, 1, 0]),
    cap: ClayStrapCap.default('flat'),
    ...geometryBase,
  })
  .superRefine((node, ctx) => {
    for (const issue of pathGeometryIssues(node.points)) {
      ctx.addIssue({ code: 'custom', path: ['points', issue.index], message: issue.message });
    }
    for (const issue of strapFrameIssues(node.points, node.up)) {
      ctx.addIssue({ code: 'custom', path: issue.index < 0 ? ['up'] : ['points', issue.index], message: issue.message });
    }
  });

/** 圆角矩形开口框节点（frame）。 */
export const ClayFrameNode: z.ZodType<ClayFrameNode> = z
  .strictObject({
    kind: z.literal('frame'),
    width: PositiveNumber,
    height: PositiveNumber,
    cornerRadius: NonNegativeNumber.default(0),
    rimWidth: PositiveNumber,
    depth: PositiveNumber,
    cornerSegments: z.number().int().min(2).max(CLAY_IR_LIMITS.maxFrameCornerSegments).default(6),
    ...geometryBase,
  })
  .superRefine((node, ctx) => {
    const half = Math.min(node.width, node.height) / 2;
    if (node.cornerRadius > half) {
      ctx.addIssue({ code: 'custom', path: ['cornerRadius'], message: `cornerRadius 必须 ≤ min(width,height)/2 = ${half}` });
    }
    if (node.rimWidth >= half) {
      ctx.addIssue({ code: 'custom', path: ['rimWidth'], message: 'rimWidth 必须小于 min(width,height)/2（否则内轮廓非正）' });
    }
  });

/** 螺旋圆管节点（coil）。 */
export const ClayCoilNode: z.ZodType<ClayCoilNode> = z
  .strictObject({
    kind: z.literal('coil'),
    radius: PositiveNumber,
    wireRadius: PositiveNumber,
    turns: FiniteNumber.gt(0).max(CLAY_IR_LIMITS.maxCoilTurns),
    pitch: PositiveNumber,
    segmentsPerTurn: z.number().int().min(4).max(CLAY_IR_LIMITS.maxCoilSegmentsPerTurn).default(16),
    radialSegments: z.number().int().min(3).max(CLAY_IR_LIMITS.maxPathRadialSegments).default(12),
    cap: ClayPipeCap.default('flat'),
    capSegments: z.number().int().min(2).max(CLAY_IR_LIMITS.maxPathCapSegments).default(4),
    handedness: z.enum(['right', 'left']).default('right'),
    ...geometryBase,
  })
  .superRefine((node, ctx) => {
    const pointCount = Math.ceil(node.turns * node.segmentsPerTurn) + 1;
    if (pointCount > CLAY_IR_LIMITS.maxCoilPoints) {
      ctx.addIssue({
        code: 'custom',
        path: ['turns'],
        message: `coil 中心线 ${pointCount} 点超过上限 ${CLAY_IR_LIMITS.maxCoilPoints}`,
      });
    }
  });

// ---------------------------------------------------------------------------
// 4. IR 调色板与根文档
// ---------------------------------------------------------------------------

/** IR 调色板：全部 9 个槽位（primary/secondary/accent 由物品色派生；其余为固定语义色）。 */
export const ClayIRPalette = z.strictObject({
  /** 主色（物品色）。 */
  primary: HexColor,
  /** 次色（shade(-0.14)）。 */
  secondary: HexColor,
  /** 强调色（shade(+0.2)）。 */
  accent: HexColor,
  /** 纸白。 */
  paper: HexColor,
  /** 墨色（镜片/深色构件）。 */
  ink: HexColor,
  /** 高光暖白。 */
  light: HexColor,
  /** 最暗暖深。 */
  dark: HexColor,
  /** 橡胶色。 */
  rubber: HexColor,
  /** 自发光暖光。 */
  glow: HexColor,
});
/** {@link ClayIRPalette} 的 TypeScript 类型。 */
export type ClayIRPalette = z.infer<typeof ClayIRPalette>;

/** IR 结构统计（编译产物；同时用于列表摘要与审计）。 */
export const ClayIRStats = z.strictObject({
  /** 节点数（含 group）。 */
  nodes: z.number().int().min(1).max(CLAY_IR_LIMITS.maxNodes),
  /** 部件数（非 group 节点）。 */
  parts: z.number().int().min(1).max(CLAY_IR_LIMITS.maxParts),
  /** 三角面数（编译期测算，渲染前复核）。 */
  triangles: z.number().int().min(1).max(CLAY_IR_LIMITS.maxTriangles),
  /** 源码字节数（仅 revision 记录；IR 本身不含）。 */
  sourceBytes: z.number().int().min(1).max(CLAY_IR_LIMITS.maxSourceBytes).optional(),
  /** IR 序列化字节数。 */
  irBytes: z.number().int().min(1).max(CLAY_IR_LIMITS.maxIrBytes).optional(),
});
/** {@link ClayIRStats} 的 TypeScript 类型。 */
export type ClayIRStats = z.infer<typeof ClayIRStats>;

/**
 * Clay Scene IR 根文档（`guiwei.clay.scene/2`）。
 *
 * @remarks 运行面唯一模型内容：客户端直接据此建 three 对象树，渲染服务据此出图，运行时不重编译。
 */
export const ClayIR = z
  .strictObject({
    /** 格式标识（固定）。 */
    format: z.literal(CLAY_IR_FORMAT),
    /** IR 版本（固定 2）。 */
    version: z.literal(CLAY_IR_VERSION),
    /** 产出该 IR 的 Kit 版本。 */
    kitVersion: z.string().min(1).max(64),
    /** 单位（固定 cm）。 */
    units: z.literal('cm'),
    /** 调色板。 */
    palette: ClayIRPalette,
    /** 根节点（必须是 group）。 */
    root: ClayGroupNode,
  })
  .superRefine((ir, ctx) => {
    const inspection = inspectClayIR(ir.root);
    if (inspection.nodes > CLAY_IR_LIMITS.maxNodes) {
      ctx.addIssue({
        code: 'custom',
        path: ['root'],
        message: `IR 节点数 ${inspection.nodes} 超过上限 ${CLAY_IR_LIMITS.maxNodes}`,
      });
    }
    if (inspection.parts > CLAY_IR_LIMITS.maxParts) {
      ctx.addIssue({
        code: 'custom',
        path: ['root'],
        message: `IR 部件数 ${inspection.parts} 超过上限 ${CLAY_IR_LIMITS.maxParts}`,
      });
    }
    if (inspection.depth > CLAY_IR_LIMITS.maxDepth) {
      ctx.addIssue({
        code: 'custom',
        path: ['root'],
        message: `IR 深度 ${inspection.depth} 超过上限 ${CLAY_IR_LIMITS.maxDepth}`,
      });
    }
    const kitMajor = clayKitMajorVersion(ir.kitVersion);
    if (kitMajor === null || kitMajor < CLAY_KIT_V3_MAJOR) {
      const v3Kind = firstClayKitV3NodeKind(ir.root);
      if (v3Kind !== null) {
        ctx.addIssue({
          code: 'custom',
          path: ['root'],
          message: `节点 ${v3Kind} 需要 kitVersion ≥ clay-kit/${CLAY_KIT_V3_MAJOR}（当前 ${ir.kitVersion}）`,
        });
      }
    }
  });
/** {@link ClayIR} 的 TypeScript 类型。 */
export type ClayIR = z.infer<typeof ClayIR>;

/**
 * 找出节点树中首个 kit 3+ 专属节点类型。
 *
 * @param node 任意 IR 节点。
 * @returns 命中的节点类型；不存在时返回 `null`。
 */
function firstClayKitV3NodeKind(node: ClaySceneNode): ClayKitV3NodeKind | null {
  if (node.kind === 'group') {
    for (const child of node.children) {
      const found = firstClayKitV3NodeKind(child);
      if (found !== null) {
        return found;
      }
    }
    return null;
  }
  return isClayKitV3NodeKind(node.kind) ? node.kind : null;
}

/** IR 遍历统计结果。 */
export interface ClayIRInspection {
  /** 节点总数（含 group）。 */
  readonly nodes: number;
  /** 部件数（非 group）。 */
  readonly parts: number;
  /** 最大嵌套深度（root=1）。 */
  readonly depth: number;
}

/**
 * 遍历 IR 节点树并统计节点/部件/深度。
 *
 * @param node 任意 IR 节点。
 * @param depth 当前深度（root=1）。
 * @returns 统计结果。
 */
export function inspectClayIR(node: ClaySceneNode, depth = 1): ClayIRInspection {
  if (node.kind === 'group') {
    let nodes = 1;
    let parts = 0;
    let maxDepth = depth;
    for (const child of node.children) {
      const childInspection = inspectClayIR(child, depth + 1);
      nodes += childInspection.nodes;
      parts += childInspection.parts;
      maxDepth = Math.max(maxDepth, childInspection.depth);
    }
    return { nodes, parts, depth: maxDepth };
  }
  return { nodes: 1, parts: 1, depth };
}

/**
 * 解析并校验 Clay IR。
 *
 * @param input 未知输入（API 响应/DB jsonb/测试样本）。
 * @returns 通过校验的 IR。
 * @throws `z.ZodError` 结构/预算/颜色非法时抛出（Zod 校验错误，不进入业务错误码）。
 */
export function parseClayIR(input: unknown): ClayIR {
  return ClayIR.parse(input);
}

/**
 * 安全解析 Clay IR。
 *
 * @param input 未知输入。
 * @returns 成功时返回 IR，失败时返回 `null`。
 */
export function safeParseClayIR(input: unknown): ClayIR | null {
  const parsed = ClayIR.safeParse(input);
  return parsed.success ? parsed.data : null;
}

// ---------------------------------------------------------------------------
// 5. 版本向量、哈希与修订 DTO
// ---------------------------------------------------------------------------

/** Clay 版本向量（revision 内容身份/渲染键/审计的输入；公式见 04 §4.2）。 */

// ---------------------------------------------------------------------------
// 6. IR v2 版本向量
// ---------------------------------------------------------------------------

/**
 * Clay IR 版本向量：缓存键、revision 身份与跨端兼容判定的唯一结构。
 *
 * 至少包含 IR 版本、Kit 语义版本、编译器版本、沙箱版本、渲染实现版本、展示预设版本与
 * 视图集版本；任一项变化都使匹配的派生缓存失效。运行面只接受当前 IR 版本。
 */
export const ClayIRVersionVector = z.strictObject({
  /** 结构标识。 */
  format: z.literal('guiwei.clay.version-vector'),
  /** IR 版本（必须为当前版本）。 */
  irVersion: z.literal(CLAY_IR_VERSION),
  /** Kit 语义版本。 */
  kitVersion: z.string().min(1).max(64),
  /** 编译器语义版本。 */
  compilerVersion: z.string().min(1).max(64),
  /** 沙箱语义版本。 */
  sandboxVersion: z.string().min(1).max(64),
  /** 渲染实现版本（如 `clay-three/2`）。 */
  rendererVersion: z.string().min(1).max(128),
  /** 展示预设版本。 */
  presetVersion: z.string().min(1).max(64),
  /** 视图集版本。 */
  viewSetVersion: z.string().min(1).max(64),
});
/** {@link ClayIRVersionVector} 的 TypeScript 类型。 */
export type ClayIRVersionVector = z.infer<typeof ClayIRVersionVector>;

/** 当前 IR 版本向量中由契约固定、不允许调用方覆盖的字段。 */
export const CLAY_FIXED_VERSION_VECTOR = Object.freeze({
  format: 'guiwei.clay.version-vector',
  irVersion: CLAY_IR_VERSION,
} as const);

/**
 * 判断版本向量是否与当前运行面兼容。
 *
 * @param vector 待检查向量（未知输入）。
 * @returns 结构合法且 IR 版本为当前版本时为 true。
 */
export function isCurrentClayIRVersionVector(vector: unknown): vector is ClayIRVersionVector {
  return ClayIRVersionVector.safeParse(vector).success;
}
