/**
 * Clay Kit 公开类型与契约常量。
 *
 * 职责：定义 Clay Scene IR（`guiwei.clay.scene/2`）的类型、15 类组件 props、版本向量与预算常量；
 * 本包是 IR 语义的唯一实现方（不依赖 three/React/DOM/Node IO）。
 *
 * 权威文档：`docs/progress/ai-clay-codegen/full-design/04-data-contracts.md` §3–§4、
 * `docs/progress/ai-clay-codegen/implementation/02-data-and-api.md`；
 * `docs/progress/ai-clay-codegen/full-design/05-compiler-sandbox-gates.md` §4。
 *
 * 约束：IR 中所有长度单位为 cm、Y-up、原点在底部中心、+Z 为正面；颜色为小写 `#rrggbb`；
 * 数字为有限数且量化到 4 位小数；IR 不承载网格/三角形/贴图/外部引用。
 */

/** IR 格式标识（固定值；不兼容变更才更换）。 */
export const CLAY_IR_FORMAT = 'guiwei.clay.scene' as const;

/** IR 格式版本（字段/节点类型变更才提升）。 */
export const CLAY_IR_VERSION = 2 as const;

/** Kit 语义版本（组件语义/palette/shade/jsx-runtime 变更时提升）。 */
export const CLAY_KIT_VERSION = 'clay-kit/3' as const;

/** 折线圆管/螺旋类新节点首次可用的 Kit 主版本。 */
export const CLAY_KIT_V3_MAJOR = 3 as const;

/** 仅允许在 `kitVersion >= clay-kit/3` 出现的节点类型。 */
export const CLAY_KIT_V3_NODE_KINDS = ['cable', 'strap', 'frame', 'coil'] as const;

/** {@link CLAY_KIT_V3_NODE_KINDS} 的元素类型。 */
export type ClayKitV3NodeKind = (typeof CLAY_KIT_V3_NODE_KINDS)[number];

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

/** 计量单位（固定 cm）。 */
export const CLAY_UNITS = 'cm' as const;

/** 三维向量（cm 或无量纲缩放）。 */
export type Vec3 = readonly [number, number, number];

/** 二维点（cm；用于轮廓与底面尺寸）。 */
export type Vec2 = readonly [number, number];

/** 颜色（小写 `#rrggbb`）。 */
export type HexColor = string;

/** 组件局部变换：矩阵按 T·R·S 作用于几何；旋转为弧度 XYZ。 */
export interface ClayTransform {
  /** 平移 `[x, y, z]`，cm。 */
  readonly position: Vec3;
  /** 旋转 `[x, y, z]`，弧度。 */
  readonly rotation: Vec3;
  /** 缩放 `[x, y, z]`。 */
  readonly scale: Vec3;
}

/** 材质（clay：粗糙哑光；仅功能性发光件允许 emissive）。 */
export interface ClayMaterial {
  /** 颜色（小写 `#rrggbb`）。 */
  readonly color: HexColor;
  /** 粗糙度 0–1，默认 0.86。 */
  readonly roughness: number;
  /** 金属度 0–1，默认 0。 */
  readonly metalness: number;
  /** 自发光颜色（可选，仅功能灯）。 */
  readonly emissive?: HexColor;
  /** 自发光强度 0–2（仅 emissive 存在时有效）。 */
  readonly emissiveIntensity?: number;
  /** 不透明度 0.01–1。 */
  readonly opacity?: number;
}

/** 节点公共字段。 */
export interface ClayNodeBase {
  /** 局部变换。 */
  readonly transform: ClayTransform;
}

/** 分组节点（唯一允许 children 的节点）。 */
export interface ClayGroupNode extends ClayNodeBase {
  readonly kind: 'group';
  readonly children: readonly ClayNode[];
}

/** 圆角盒/倒角盒节点（平表面 + 倒角；`radius=0` 为直角盒）。 */
export interface ClayBoxNode extends ClayNodeBase {
  readonly kind: 'box';
  readonly size: Vec3;
  /** 生效圆角半径（已按 `min(size)/2.2` 钳制）；0 表直角盒。 */
  readonly radius: number;
  /** 生效直倒角宽度（0 表不倒角；与圆角互斥，按 `min(size)/4` 钳制）。 */
  readonly chamfer: number;
  /** 圆角轮廓分段数（1–6，默认 3）。 */
  readonly smoothness: number;
  readonly material: ClayMaterial;
}

/** 圆柱/圆台节点（轴 = 局部 Y，中心在原点）。 */
export interface ClayCylinderNode extends ClayNodeBase {
  readonly kind: 'cylinder';
  /** 底半径。 */
  readonly radius: number;
  /** 顶半径。 */
  readonly radiusTop: number;
  readonly height: number;
  readonly segments: number;
  readonly material: ClayMaterial;
}

/** 球/球缺节点（中心在原点；椭球用 transform.scale）。 */
export interface ClaySphereNode extends ClayNodeBase {
  readonly kind: 'sphere';
  readonly radius: number;
  readonly widthSegments: number;
  readonly heightSegments: number;
  /** 极角起点（弧度，0 ≤ thetaStart ≤ π）。 */
  readonly thetaStart: number;
  /** 极角跨度（弧度，0 < thetaLength ≤ π；全球为 π）。 */
  readonly thetaLength: number;
  readonly material: ClayMaterial;
}

/** 回转体节点（profile 绕局部 Y 轴回转，y 为局部坐标、不自动居中）。 */
export interface ClayLatheNode extends ClayNodeBase {
  readonly kind: 'lathe';
  /** `[radius, y]` 点列（首尾 x=0 时封闭）。 */
  readonly points: readonly (readonly [number, number])[];
  readonly segments: number;
  readonly material: ClayMaterial;
}

/** 圆环/圆环弧节点（局部 XY 平面、孔轴 = 局部 Z）。 */
export interface ClayTorusNode extends ClayNodeBase {
  readonly kind: 'torus';
  /** 环半径。 */
  readonly radius: number;
  /** 管半径。 */
  readonly tube: number;
  readonly radialSegments: number;
  readonly tubularSegments: number;
  /** 弧度（0 < arc ≤ 2π）。 */
  readonly arc: number;
  readonly material: ClayMaterial;
}

/** 圆片/圆环片节点（局部 XY 平面、法线 +Z、单面）。 */
export interface ClayCircleNode extends ClayNodeBase {
  readonly kind: 'circle';
  readonly radius: number;
  /** 内半径（0 为实心圆片；>0 为圆环片，必须 < radius）。 */
  readonly innerRadius: number;
  readonly segments: number;
  readonly material: ClayMaterial;
}

/** 轮廓板节点（外轮廓 + 孔洞在局部 XY 平面，沿 +Z 居中成体）。 */
export interface ClayPlateNode extends ClayNodeBase {
  readonly kind: 'plate';
  /** 外轮廓点列（≥3，简单闭合，不重复首点）。 */
  readonly points: readonly Vec2[];
  /** 孔洞轮廓（0–8 个；各自简单闭合、互不相交且完全位于外轮廓内）。 */
  readonly holes: readonly (readonly Vec2[])[];
  /** 厚度（cm，>0；沿局部 Z 居中）。 */
  readonly thickness: number;
  readonly material: ClayMaterial;
}

/** 单斜面楔形块（底面位于局部 XZ 平面，斜面沿 Z）。 */
export interface ClayWedgeNode extends ClayNodeBase {
  readonly kind: 'wedge';
  /** 底面尺寸 `[width, depth]`（cm，均 >0）。 */
  readonly size: Vec2;
  /** 高侧（-Z）高度（cm，>0）。 */
  readonly height: number;
  /** 低侧（+Z）高度（cm，0 ≤ frontHeight < height）。 */
  readonly frontHeight: number;
  readonly material: ClayMaterial;
}

/** 胶囊体节点（轴 = 局部 Y，中心在原点）。 */
export interface ClayCapsuleNode extends ClayNodeBase {
  readonly kind: 'capsule';
  /** 半径（cm，>0）。 */
  readonly radius: number;
  /** 圆柱段长度（cm，≥0；0 时退化为球）。 */
  readonly length: number;
  /** 圆周分段（3–96）。 */
  readonly radialSegments: number;
  /** 单侧半球纬度分段（2–32）。 */
  readonly capSegments: number;
  readonly material: ClayMaterial;
}

/** 空心管节点（轴 = 局部 Y，带环形端面）。 */
export interface ClayTubeNode extends ClayNodeBase {
  readonly kind: 'tube';
  /** 外半径（cm，>0）。 */
  readonly outerRadius: number;
  /** 内半径（cm，0 < innerRadius < outerRadius）。 */
  readonly innerRadius: number;
  /** 高度（cm，>0）。 */
  readonly height: number;
  /** 圆周分段（3–96）。 */
  readonly segments: number;
  readonly material: ClayMaterial;
}

/** 圆管端帽模式（cable/coil）。 */
export const CLAY_TUBE_CAPS = ['flat', 'round', 'none'] as const;
/** {@link CLAY_TUBE_CAPS} 的元素类型。 */
export type ClayTubeCap = (typeof CLAY_TUBE_CAPS)[number];

/** 矩形截面带端帽模式（strap）。 */
export const CLAY_STRAP_CAPS = ['flat', 'none'] as const;
/** {@link CLAY_STRAP_CAPS} 的元素类型。 */
export type ClayStrapCap = (typeof CLAY_STRAP_CAPS)[number];

/** 螺旋旋向（coil）。 */
export const CLAY_COIL_HANDEDNESS = ['right', 'left'] as const;
/** {@link CLAY_COIL_HANDEDNESS} 的元素类型。 */
export type ClayCoilHandedness = (typeof CLAY_COIL_HANDEDNESS)[number];

/** 折线圆管节点（轴沿中心线；端帽 flat/round/none；仅 kit 3+）。 */
export interface ClayCableNode extends ClayNodeBase {
  readonly kind: 'cable';
  /** 中心线点列（2–32 个；连续、无重复点、无零长度段）。 */
  readonly points: readonly Vec3[];
  /** 管半径 cm（>0）。 */
  readonly radius: number;
  /** 端帽模式（默认 flat）。 */
  readonly cap: ClayTubeCap;
  /** 圆周分段（3–24，默认 12）。 */
  readonly radialSegments: number;
  /** 圆帽半球分段（2–8，默认 4；仅 round 使用）。 */
  readonly capSegments: number;
  readonly material: ClayMaterial;
}

/** 折线矩形截面带节点（宽度轴由路径切线与 up 构造；仅 kit 3+）。 */
export interface ClayStrapNode extends ClayNodeBase {
  readonly kind: 'strap';
  /** 中心线点列（2–32 个；连续、无重复点、无零长度段）。 */
  readonly points: readonly Vec3[];
  /** 带宽 cm（>0）。 */
  readonly width: number;
  /** 带厚 cm（>0）。 */
  readonly thickness: number;
  /** 宽度方向参考向量（默认 `[0,1,0]`；不得为 0 或与路径切线平行）。 */
  readonly up: Vec3;
  /** 端帽模式（默认 flat）。 */
  readonly cap: ClayStrapCap;
  readonly material: ClayMaterial;
}

/** 圆角矩形开口框节点（局部 XY 平面、沿 Z 居中；仅 kit 3+）。 */
export interface ClayFrameNode extends ClayNodeBase {
  readonly kind: 'frame';
  /** 外宽 cm（>0）。 */
  readonly width: number;
  /** 外高 cm（>0）。 */
  readonly height: number;
  /** 外轮廓圆角半径 cm（0 ≤ cornerRadius ≤ min(width,height)/2）。 */
  readonly cornerRadius: number;
  /** 框边宽 cm（>0 且 < min(width,height)/2，保证内轮廓为正）。 */
  readonly rimWidth: number;
  /** 沿 Z 的厚度 cm（>0）。 */
  readonly depth: number;
  /** 每角圆弧分段（2–16，默认 6；轮廓点数 N = 8 × cornerSegments）。 */
  readonly cornerSegments: number;
  readonly material: ClayMaterial;
}

/** 螺旋圆管节点（沿 Y 轴、y 居中；仅 kit 3+）。 */
export interface ClayCoilNode extends ClayNodeBase {
  readonly kind: 'coil';
  /** 螺旋中心半径 cm（>0）。 */
  readonly radius: number;
  /** 线径/管半径 cm（>0）。 */
  readonly wireRadius: number;
  /** 圈数（>0 且 ≤20，可为小数）。 */
  readonly turns: number;
  /** 每圈高度 cm（>0；总高 = turns × pitch）。 */
  readonly pitch: number;
  /** 每圈分段（4–64，默认 16）。 */
  readonly segmentsPerTurn: number;
  /** 圆周分段（3–24，默认 12）。 */
  readonly radialSegments: number;
  /** 端帽模式（默认 flat）。 */
  readonly cap: ClayTubeCap;
  /** 圆帽半球分段（2–8，默认 4；仅 round 使用）。 */
  readonly capSegments: number;
  /** 旋向（默认 right）。 */
  readonly handedness: ClayCoilHandedness;
  readonly material: ClayMaterial;
}

/** Clay IR 节点。 */
export type ClayNode =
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

/** IR 语义色（固定值，不随物品色变化）。 */
export interface ClaySemanticPalette {
  readonly paper: HexColor;
  readonly ink: HexColor;
  readonly light: HexColor;
  readonly dark: HexColor;
  readonly rubber: HexColor;
  readonly glow: HexColor;
}

/** IR palette：primary/secondary/accent 由模型 `default_color` 派生，其余为固定语义色。 */
export interface ClayPalette extends ClaySemanticPalette {
  readonly primary: HexColor;
  readonly secondary: HexColor;
  readonly accent: HexColor;
}

/** Clay Scene IR（运行面唯一模型内容）。 */
export interface ClayIR {
  readonly format: typeof CLAY_IR_FORMAT;
  readonly version: typeof CLAY_IR_VERSION;
  readonly kitVersion: string;
  readonly units: typeof CLAY_UNITS;
  readonly palette: ClayPalette;
  readonly root: ClayNode;
}

/** 配方入参（由编译器注入；配方必须是 `export default function recipe(props: RecipeProps)`）。 */
export interface RecipeProps {
  /** 物品主色（`#rrggbb`）。 */
  readonly color: string;
  /** 目标包围尺寸 cm `[w, h, d]`。 */
  readonly size: Vec3;
  /** 物品确定性种子（由物品 id 派生；可省略，禁止随机）。 */
  readonly seed?: number;
}

/** IR 预算硬上限（编译期 fail-closed；见 05 章 §4.4）。 */
export const CLAY_LIMITS = {
  /** source 文本上限（字节）。 */
  sourceBytes: 49_152,
  /** IR canonical JSON 上限（字节）。 */
  irBytes: 262_144,
  /** 节点数上限（含 group）。 */
  maxNodes: 160,
  /** 部件数（非 group）硬上限（防脏数据；风格建议 3–12）。 */
  maxParts: 48,
  /** 推荐部件数上限（风格门禁 warning 阈值）。 */
  recommendedMaxParts: 12,
  /** 装配深度上限（root = 0）。 */
  maxDepth: 8,
  /** 三角面预算上限。 */
  maxTriangles: 80_000,
  /** AST 节点上限（编译器使用）。 */
  maxAstNodes: 4_000,
} as const;

/** 逐组件字段范围（IR normalize 与校验共用）。 */
export const CLAY_COMPONENT_LIMITS = {
  box: { minSmoothness: 1, maxSmoothness: 6, defaultRadius: 0.6, maxChamferRatio: 4 },
  cylinder: { minSegments: 3, maxSegments: 96, defaultSegments: 24 },
  sphere: { minWidthSegments: 3, maxWidthSegments: 96, minHeightSegments: 2, maxHeightSegments: 96 },
  lathe: { minSegments: 3, maxSegments: 96, minPoints: 2, maxPoints: 64 },
  torus: {
    minRadialSegments: 3,
    maxRadialSegments: 48,
    minTubularSegments: 3,
    maxTubularSegments: 128,
  },
  circle: { minSegments: 3, maxSegments: 96 },
  plate: { minPoints: 3, maxPoints: 64, maxHoles: 8 },
  wedge: { minFrontHeightRatio: 0, maxFrontHeightRatio: 0.9999 },
  capsule: {
    minRadialSegments: 3,
    maxRadialSegments: 96,
    minCapSegments: 2,
    maxCapSegments: 32,
    defaultRadialSegments: 24,
    defaultCapSegments: 8,
  },
  tube: { minSegments: 3, maxSegments: 96, defaultSegments: 24 },
  cable: {
    minPoints: 2,
    maxPoints: 32,
    minRadialSegments: 3,
    maxRadialSegments: 24,
    minCapSegments: 2,
    maxCapSegments: 8,
    defaultRadialSegments: 12,
    defaultCapSegments: 4,
  },
  strap: { minPoints: 2, maxPoints: 32 },
  frame: { minCornerSegments: 2, maxCornerSegments: 16, defaultCornerSegments: 6 },
  coil: {
    maxTurns: 20,
    minSegmentsPerTurn: 4,
    maxSegmentsPerTurn: 64,
    defaultSegmentsPerTurn: 16,
    minRadialSegments: 3,
    maxRadialSegments: 24,
    minCapSegments: 2,
    maxCapSegments: 8,
    defaultRadialSegments: 12,
    defaultCapSegments: 4,
    maxPoints: 512,
  },
} as const;

/** 组件默认值（与 design 文档一致）。 */
export const CLAY_COMPONENT_DEFAULTS = {
  box: { radius: 0.6, chamfer: 0, smoothness: 3 },
  cyl: { radius: 3, height: 10, segments: 24 },
  sphere: { radius: 4, widthSegments: 20, heightSegments: 16, thetaStart: 0, thetaLength: Math.PI },
  lathe: { segments: 28 },
  torus: { radius: 5, tube: 1, radialSegments: 8, tubularSegments: 24, arc: Math.PI * 2 },
  circle: { radius: 5, innerRadius: 0, segments: 24 },
  plate: { thickness: 0.6 },
  wedge: { frontHeight: 0 },
  capsule: { radius: 1.5, length: 4, radialSegments: 24, capSegments: 8 },
  tube: { outerRadius: 3, innerRadius: 2, height: 10, segments: 24 },
  cable: { cap: 'flat', radialSegments: 12, capSegments: 4 },
  strap: { up: [0, 1, 0], cap: 'flat' },
  frame: { cornerSegments: 6 },
  coil: { cap: 'flat', segmentsPerTurn: 16, radialSegments: 12, capSegments: 4, handedness: 'right' },
  material: { roughness: 0.86, metalness: 0 },
} as const;

/**
 * 圆角盒/倒角盒三角面数（与渲染端几何构造同源）。
 *
 * @param smoothness 圆角轮廓分段（1–6）。
 * @param radius 生效圆角半径（0 表直角/倒角盒）。
 * @param chamfer 生效直倒角宽度（0 表无倒角；仅在 radius=0 时生效）。
 * @returns 三角形数量。
 */
export function boxTriangleCount(smoothness: number, radius: number, chamfer = 0): number {
  if (radius > 0) {
    return 288 * smoothness + 140;
  }
  return chamfer > 0 ? 44 : 12;
}

/**
 * 球/球缺三角面数（与 three SphereGeometry 的极区退化规则一致）。
 *
 * @param widthSegments 经度分段（3–96）。
 * @param heightSegments 纬度分段（2–96）。
 * @param thetaStart 极角起点（弧度）。
 * @param thetaLength 极角跨度（弧度）。
 * @returns 三角形数量。
 */
export function sphereTriangleCount(
  widthSegments: number,
  heightSegments: number,
  thetaStart: number,
  thetaLength: number,
): number {
  const epsilon = 1e-4;
  const topPole = thetaStart <= epsilon;
  const bottomPole = thetaStart + thetaLength >= Math.PI - epsilon;
  return 2 * widthSegments * heightSegments - (topPole ? widthSegments : 0) - (bottomPole ? widthSegments : 0);
}

/**
 * 圆片/圆环片三角面数。
 *
 * @param segments 圆周分段（3–96）。
 * @param innerRadius 内半径（>0 时为圆环片）。
 * @returns 三角形数量。
 */
export function circleTriangleCount(segments: number, innerRadius: number): number {
  return innerRadius > 0 ? 2 * segments : segments;
}

/**
 * 轮廓板三角面数（上下盖按耳切三角化 + 侧壁）。
 *
 * @param outerCount 外轮廓点数（≥3）。
 * @param holeCounts 每个孔洞的点数。
 * @returns 三角形数量；孔洞三角化按 `V + 2H - 2` 计。
 */
export function plateTriangleCount(outerCount: number, holeCounts: readonly number[]): number {
  const contourVertices = outerCount + holeCounts.reduce((sum, count) => sum + count, 0);
  const capTriangles = contourVertices + 2 * holeCounts.length - 2;
  return 2 * contourVertices + 2 * capTriangles;
}

/**
 * 楔形块三角面数。
 *
 * @param frontHeight 低侧高度；0 为三角楔，>0 为梯形楔。
 * @returns 三角形数量（三角楔 8、梯形楔 12）。
 */
export function wedgeTriangleCount(frontHeight: number): number {
  return frontHeight > 0 ? 12 : 8;
}

/**
 * 胶囊体三角面数（两端半球 + 可选圆柱段）。
 *
 * @param radialSegments 圆周分段（3–96）。
 * @param capSegments 单侧半球纬度分段（2–32）。
 * @param length 圆柱段长度（≥0）。
 * @returns 三角形数量。
 */
export function capsuleTriangleCount(radialSegments: number, capSegments: number, length: number): number {
  const caps = 2 * radialSegments * (2 * capSegments - 1);
  return length > 0 ? caps + 2 * radialSegments : caps;
}

/**
 * 空心管三角面数（内外壁 + 两个环形端面）。
 *
 * @param segments 圆周分段（3–96）。
 * @returns 三角形数量。
 */
export function tubeTriangleCount(segments: number): number {
  return 8 * segments;
}

/**
 * 折线圆管三角面数（cable/coil 共用）。
 *
 * @remarks
 * 相邻中心线环之间为 `radialSegments × 2` 个三角形；端帽按模式计：
 * `flat` 每端 `radialSegments`，`round` 每端 `radialSegments × (2 × capSegments − 1)`，
 * `none` 为 0。公式与服务端/客户端几何实现必须同源。
 *
 * @param pointCount 中心线点数（≥2）。
 * @param radialSegments 圆周分段（3–24）。
 * @param cap 端帽模式。
 * @param capSegments 圆帽半球分段（2–8；非 round 时忽略）。
 * @returns 三角形数量。
 */
export function cableTriangleCount(
  pointCount: number,
  radialSegments: number,
  cap: ClayTubeCap,
  capSegments: number,
): number {
  const spans = Math.max(0, pointCount - 1);
  const capTriangles =
    cap === 'none'
      ? 0
      : cap === 'flat'
        ? 2 * radialSegments
        : 2 * radialSegments * (2 * capSegments - 1);
  return spans * radialSegments * 2 + capTriangles;
}

/**
 * 矩形截面带三角面数。
 *
 * @remarks 每个 span 连接 4 个侧面（8 三角形）；`flat` 端帽每端 2 三角形。
 *
 * @param pointCount 中心线点数（≥2）。
 * @param cap 端帽模式（flat/none）。
 * @returns 三角形数量。
 */
export function strapTriangleCount(pointCount: number, cap: ClayStrapCap): number {
  return 8 * Math.max(0, pointCount - 1) + (cap === 'flat' ? 4 : 0);
}

/**
 * 圆角矩形框轮廓点数（外/内轮廓一致）。
 *
 * @param cornerSegments 每角圆弧分段（2–16）。
 * @returns `N = 4 × cornerSegments × 2`。
 */
export function framePointCount(cornerSegments: number): number {
  return 4 * cornerSegments * 2;
}

/**
 * 圆角矩形框三角面数。
 *
 * @remarks 每段连接上/下环面与内/外侧壁；`8 × N` 中 N 为 {@link framePointCount}。
 *
 * @param cornerSegments 每角圆弧分段（2–16）。
 * @returns 三角形数量。
 */
export function frameTriangleCount(cornerSegments: number): number {
  return 8 * framePointCount(cornerSegments);
}

/**
 * 螺旋中心线点数（含首尾）。
 *
 * @param turns 圈数（>0，≤20）。
 * @param segmentsPerTurn 每圈分段（4–64）。
 * @returns `ceil(turns × segmentsPerTurn) + 1`；调用方需保证 ≤512。
 */
export function coilPointCount(turns: number, segmentsPerTurn: number): number {
  return Math.ceil(turns * segmentsPerTurn) + 1;
}

/**
 * 螺旋圆管三角面数（与 {@link cableTriangleCount} 同口径）。
 *
 * @param turns 圈数（>0，≤20）。
 * @param segmentsPerTurn 每圈分段（4–64）。
 * @param radialSegments 圆周分段（3–24）。
 * @param cap 端帽模式。
 * @param capSegments 圆帽半球分段（2–8）。
 * @returns 三角形数量。
 */
export function coilTriangleCount(
  turns: number,
  segmentsPerTurn: number,
  radialSegments: number,
  cap: ClayTubeCap,
  capSegments: number,
): number {
  return cableTriangleCount(coilPointCount(turns, segmentsPerTurn), radialSegments, cap, capSegments);
}
