/**
 * Clay 编译器公共类型与常量（实现级）。
 *
 * 职责：定义 Clay IR（`guiwei.clay.scene/2`）的类型、编译输入/输出、issue、版本向量与预算常量；
 * 供 lint/sandbox/normalize/gates/compile 以及上层工具（`clay.*`）共同消费。
 *
 * 权威设计：`docs/progress/ai-clay-codegen/implementation/03-compiler-sandbox.md`；
 * `docs/progress/ai-clay-codegen/full-design/{04-data-contracts,05-compiler-sandbox-gates}.md`。
 *
 * 约束：IR 字段与 `full-design/04-data-contracts.md` §3.1 JSON Schema 一一对应；
 * 预算常量若调整必须提升 `CLAY_COMPILER_VERSION` 并同步文档。
 */
import { CLAY_KIT_VERSION } from '@guiwei/clay-kit';
import { CLAY_IR_LIMITS } from '@guiwei/shared/schemas/clay-ir';

/** Clay IR 格式标识。 */
export const CLAY_IR_FORMAT = 'guiwei.clay.scene' as const;

/** Clay IR 版本（结构语义变更时提升）。 */
export const CLAY_IR_VERSION = 2 as const;

/** 编译器语义版本（AST 白名单/规范化/门禁语义变更时提升）。 */
export const CLAY_COMPILER_VERSION = 'clay-compiler/2' as const;

/** 沙箱语义版本（Node 大版本/vm 语义/权限模型变更时提升）。 */
export const SANDBOX_VERSION = 'clay-sandbox/node24-vm/1' as const;

/** Clay Kit 版本（唯一来源：`@guiwei/clay-kit`）。 */
export { CLAY_KIT_VERSION };

/**
 * 编译预算（硬门禁；IR 规模与共享 schema 同源，其余为编译器/沙箱预算）。
 *
 * 单位见字段注释；任何数值调整都必须提升 `CLAY_COMPILER_VERSION` 并同步知识文档。
 */
export const CLAY_LIMITS = Object.freeze({
  /** Source 原始 UTF-8 字节上限（与共享 schema 同源）。 */
  maxSourceBytes: CLAY_IR_LIMITS.maxSourceBytes,
  /** Source 行数上限。 */
  maxSourceLines: 1_500,
  /** AST 节点数上限（白名单遍历计数）。 */
  maxAstNodes: 4_000,
  /** AST 嵌套深度上限。 */
  maxAstDepth: 40,
  /** 顶层 helper 函数上限。 */
  maxHelpers: 8,
  /** IR canonical JSON 字节上限（与共享 schema 同源）。 */
  maxIrBytes: CLAY_IR_LIMITS.maxIrBytes,
  /** IR 节点数上限（含 group，与共享 schema 同源）。 */
  maxNodes: CLAY_IR_LIMITS.maxNodes,
  /** IR 树深度上限（root=1，与共享 schema 同源）。 */
  maxDepth: CLAY_IR_LIMITS.maxDepth,
  /** 部件数上限（与共享 schema 同源；不设下限，表达规模不等于语义）。 */
  maxParts: CLAY_IR_LIMITS.maxParts,
  /** 三角面估算上限（与共享 schema 同源）。 */
  maxTriangles: CLAY_IR_LIMITS.maxTriangles,
  /** 求值单次墙钟上限（毫秒）。 */
  evalTimeoutMs: 2_000,
  /** 子进程 V8 老生代上限（MB）。 */
  evalHeapMb: 192,
  /** 子进程整体硬超时（父侧 SIGKILL，毫秒）。 */
  sandboxHardTimeoutMs: 5_000,
  /** 首帧/单次编译双跑次数（确定性门禁）。 */
  determinismRuns: 2 as const,
  /** 目标尺寸单轴下限（cm）。 */
  minSizeCm: 1,
  /** 目标尺寸单轴上限（cm）。 */
  maxSizeCm: 500,
  /** 三轴尺寸门禁的绝对容差（cm）。 */
  sizeAbsoluteToleranceCm: 1.5,
  /** 三轴尺寸门禁的相对容差（比例；与绝对容差相加）。 */
  sizeRelativeTolerance: 0.5,
} as const);

/** IR 节点类型。 */
export type ClayNodeKind =
  | 'group'
  | 'box'
  | 'cylinder'
  | 'sphere'
  | 'lathe'
  | 'torus'
  | 'circle'
  | 'plate'
  | 'wedge'
  | 'capsule'
  | 'tube'
  | 'cable'
  | 'strap'
  | 'frame'
  | 'coil';

/** 三维向量（cm / 弧度 / 比例，依字段语义）。 */
export type Vec3 = [number, number, number];

/** 二维点（cm；轮廓与底面尺寸）。 */
export type Vec2 = [number, number];

/** IR 变换：局部矩阵 = T · R · S（R 为弧度 XYZ，three.js Euler 'XYZ' 语义）。 */
export interface ClayTransform {
  readonly position?: Vec3;
  readonly rotation?: Vec3;
  readonly scale?: Vec3;
}

/** IR 材质（clay 统一哑光；颜色为编译默认色）。 */
export interface ClayMaterial {
  readonly color: string;
  readonly roughness?: number;
  readonly metalness?: number;
  readonly emissive?: string;
  readonly emissiveIntensity?: number;
  readonly opacity?: number;
}

/** 组合节点：纯变换容器。 */
export interface ClayGroupNode {
  readonly kind: 'group';
  readonly transform?: ClayTransform;
  readonly children: readonly ClayNode[];
}

/** 圆角盒节点（`radius=0` 表示直角盒）。 */
export interface ClayBoxNode {
  readonly kind: 'box';
  readonly size: Vec3;
  readonly radius?: number;
  readonly chamfer?: number;
  readonly smoothness?: number;
  readonly transform?: ClayTransform;
  readonly material?: ClayMaterial;
}

/** 圆柱/圆台节点（轴 = 局部 Y）。 */
export interface ClayCylinderNode {
  readonly kind: 'cylinder';
  readonly radius?: number;
  readonly radiusTop?: number;
  readonly height: number;
  readonly segments?: number;
  readonly transform?: ClayTransform;
  readonly material?: ClayMaterial;
}

/** 球体节点（非均匀 scale 可作椭球）。 */
export interface ClaySphereNode {
  readonly kind: 'sphere';
  readonly radius: number;
  readonly widthSegments?: number;
  readonly heightSegments?: number;
  readonly thetaStart?: number;
  readonly thetaLength?: number;
  readonly transform?: ClayTransform;
  readonly material?: ClayMaterial;
}

/** 回转体节点：`points` 为 `[radius, y]`，y 为局部坐标（不自动居中）。 */
export interface ClayLatheNode {
  readonly kind: 'lathe';
  readonly points: readonly (readonly [number, number])[];
  readonly segments?: number;
  readonly transform?: ClayTransform;
  readonly material?: ClayMaterial;
}

/** 圆环节点：位于局部 XY 平面，孔轴 = 局部 Z。 */
export interface ClayTorusNode {
  readonly kind: 'torus';
  readonly radius?: number;
  readonly tube?: number;
  readonly radialSegments?: number;
  readonly tubularSegments?: number;
  readonly arc?: number;
  readonly transform?: ClayTransform;
  readonly material?: ClayMaterial;
}

/** 单面圆片：局部 XY 平面、法线 +Z，仅用于贴花/镜片。 */
export interface ClayCircleNode {
  readonly kind: 'circle';
  readonly radius?: number;
  readonly innerRadius?: number;
  readonly segments?: number;
  readonly transform?: ClayTransform;
  readonly material?: ClayMaterial;
}

/** 轮廓板节点：局部 XY 平面轮廓 + 孔洞，沿 +Z 居中成体。 */
export interface ClayPlateNode {
  readonly kind: 'plate';
  readonly points: readonly Vec2[];
  readonly holes?: readonly (readonly Vec2[])[];
  readonly thickness: number;
  readonly transform?: ClayTransform;
  readonly material?: ClayMaterial;
}

/** 单斜面楔形块：底面位于局部 XZ 平面，-Z 为高侧。 */
export interface ClayWedgeNode {
  readonly kind: 'wedge';
  readonly size: Vec2;
  readonly height: number;
  readonly frontHeight?: number;
  readonly transform?: ClayTransform;
  readonly material?: ClayMaterial;
}

/** 胶囊体：轴 = 局部 Y，两端半球。 */
export interface ClayCapsuleNode {
  readonly kind: 'capsule';
  readonly radius: number;
  readonly length: number;
  readonly radialSegments?: number;
  readonly capSegments?: number;
  readonly transform?: ClayTransform;
  readonly material?: ClayMaterial;
}

/** 空心管：轴 = 局部 Y，内外壁 + 环形端面。 */
export interface ClayTubeNode {
  readonly kind: 'tube';
  readonly outerRadius: number;
  readonly innerRadius: number;
  readonly height: number;
  readonly segments?: number;
  readonly transform?: ClayTransform;
  readonly material?: ClayMaterial;
}

/** 圆管端帽模式（cable/coil）。 */
export type ClayTubeCap = 'flat' | 'round' | 'none';

/** 矩形截面带端帽模式（strap）。 */
export type ClayStrapCap = 'flat' | 'none';

/** 螺旋旋向（coil）。 */
export type ClayCoilHandedness = 'right' | 'left';

/** 折线圆管节点（kit 3+）。 */
export interface ClayCableNode {
  readonly kind: 'cable';
  readonly points: readonly Vec3[];
  readonly radius: number;
  readonly cap?: ClayTubeCap;
  readonly radialSegments?: number;
  readonly capSegments?: number;
  readonly transform?: ClayTransform;
  readonly material?: ClayMaterial;
}

/** 折线矩形截面带节点（kit 3+）。 */
export interface ClayStrapNode {
  readonly kind: 'strap';
  readonly points: readonly Vec3[];
  readonly width: number;
  readonly thickness: number;
  readonly up?: Vec3;
  readonly cap?: ClayStrapCap;
  readonly transform?: ClayTransform;
  readonly material?: ClayMaterial;
}

/** 圆角矩形开口框节点（kit 3+）。 */
export interface ClayFrameNode {
  readonly kind: 'frame';
  readonly width: number;
  readonly height: number;
  readonly cornerRadius?: number;
  readonly rimWidth: number;
  readonly depth: number;
  readonly cornerSegments?: number;
  readonly transform?: ClayTransform;
  readonly material?: ClayMaterial;
}

/** 螺旋圆管节点（kit 3+）。 */
export interface ClayCoilNode {
  readonly kind: 'coil';
  readonly radius: number;
  readonly wireRadius: number;
  readonly turns: number;
  readonly pitch: number;
  readonly segmentsPerTurn?: number;
  readonly radialSegments?: number;
  readonly cap?: ClayTubeCap;
  readonly capSegments?: number;
  readonly handedness?: ClayCoilHandedness;
  readonly transform?: ClayTransform;
  readonly material?: ClayMaterial;
}

/** Clay IR 节点联合。 */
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

/** 九色 palette：primary/secondary/accent 由模型默认色派生，其余为固定语义色。 */
export interface ClayPalette {
  readonly primary: string;
  readonly secondary: string;
  readonly accent: string;
  readonly paper: string;
  readonly ink: string;
  readonly light: string;
  readonly dark: string;
  readonly rubber: string;
  readonly glow: string;
}

/** Clay Scene IR 根对象。 */
export interface ClayScene {
  readonly format: typeof CLAY_IR_FORMAT;
  readonly version: typeof CLAY_IR_VERSION;
  readonly kitVersion: string;
  readonly units: 'cm';
  readonly palette: ClayPalette;
  readonly root: ClayNode;
}

/** 重着色 provenance 条目（跨章契约 CC-04；不进 IR/irHash）。 */
export interface ColorRemapEntry {
  /** 编译期产出的颜色（小写 `#rrggbb`）。 */
  readonly compiledColor: string;
  /** 来源：模型主色派生 / 固定语义色。 */
  readonly kind: 'primary' | 'semantic';
  /** 主色派生时相对主色的 shade 量（primary 本身为 0）。 */
  readonly amount?: number;
  /** 语义色键（kind='semantic' 时存在）。 */
  readonly key?: string;
}

/** issue 严重度。 */
export type ClaySeverity = 'error' | 'warning' | 'info';

/** 领域 issue（工具 canonical value 中的结构化问题，不抛异常）。 */
export interface ClayIssue {
  readonly severity: ClaySeverity;
  readonly code: string;
  /** 源码阶段 `L<line>:C<col>`；IR 阶段 `root.children[0].size`；门禁阶段语义路径。 */
  readonly path: string;
  readonly message: string;
  /** 可执行修复建议（必须能映射到 kit API）。 */
  readonly hint?: string;
  readonly meta?: Readonly<Record<string, string | number | boolean>>;
}

/** 编译阶段（失败时返回首个失败阶段）。 */
export type ClayStage =
  | 'precheck'
  | 'parse'
  | 'lint'
  | 'transpile'
  | 'eval'
  | 'normalize'
  | 'gates'
  | 'determinism'
  | 'done';

/** 版本向量（全部进审计；kit/ir/compiler/sandbox 进 revisionHash）。 */
export interface ClayVersions {
  readonly kitVersion: string;
  readonly irVersion: number;
  readonly compilerVersion: string;
  readonly sandboxVersion: string;
}

/** 沙箱模式（`permission` 表示启用 Node 权限模型加固）。 */
export type SandboxMode = 'vm-only' | 'permission';

/** 编译统计（与 revision 的 `node_count/part_count/triangle_count/ir_bytes` 对应）。 */
export interface CompileStats {
  readonly nodes: number;
  readonly parts: number;
  readonly triangles: number;
  readonly irBytes: number;
  readonly bbox: {
    readonly min: Vec3;
    readonly max: Vec3;
    readonly size: Vec3;
  };
  readonly colors: readonly string[];
  /** 相对亮度层级数（不同亮度、按 ΔL≥0.001 去重后的数量）。 */
  readonly colorLevels: number;
  readonly solidParts: number;
  readonly decalParts: number;
}

/** 编译计时（毫秒；实现级诊断用）。 */
export interface CompileTimings {
  precheck: number;
  lint: number;
  transpile: number;
  eval: number;
  normalize: number;
  gates: number;
  determinism: number;
  total: number;
}

/** 沙箱单次执行结果。 */
export interface SandboxRunResult {
  readonly ok: boolean;
  /** IR 原始 JSON 文本（沙箱内 `JSON.stringify` 产物）。 */
  readonly irJson?: string;
  /** paletteRemap 条目 JSON（沙箱内 `JSON.stringify` 产物）。 */
  readonly paletteRemapJson?: string;
  readonly issues: readonly ClayIssue[];
  readonly mode: SandboxMode;
  readonly durationMs: number;
}

/** 编译输入。 */
export interface CompileInput {  /** Clay Source（TSX 文本）。 */
  readonly source: string;
  /** 模型默认色（`#RRGGBB`，大小写不敏感）。 */
  readonly color?: string;
  /** 目标尺寸 cm（默认 `[20,20,20]`）。 */
  readonly size?: readonly [number, number, number];
  /** 确定性种子的显式值（默认 1；RecipeProps.seed）。 */
  readonly seed?: number;
  /** 沙箱执行次数（默认 2：双跑确定性门禁；测试可设 1 跳过，但生产禁止）。 */
  readonly runCount?: number;
  /** 是否强制 Node 权限模型（生产建议 true；默认 false）。 */
  readonly requireSandboxPermission?: boolean;
  /** 调用方取消/超时信号；触发时父进程杀死沙箱子进程组并返回失败。 */
  readonly signal?: AbortSignal;
}

/** 编译结果。 */
export interface CompileResult {
  readonly ok: boolean;
  readonly stage: ClayStage;
  readonly issues: readonly ClayIssue[];
  /** 规范 IR（仅 ok=true 时存在）。 */
  readonly ir?: ClayScene;
  /** IR canonical JSON 文本（仅 ok=true 时存在）。 */
  readonly irJson?: string;
  readonly sourceHash?: string;
  readonly irHash?: string;
  readonly paletteRemap?: readonly ColorRemapEntry[];
  readonly stats?: CompileStats;
  readonly versions: ClayVersions;
  readonly timings: CompileTimings;
  readonly sandboxMode: SandboxMode;
  /** 实际执行次数（含确定性第二跑）。 */
  readonly runs: number;
}
