/**
 * Clay Library 清单与内容校验（实现级）。
 *
 * 职责：定义 library 构建产物（`library.manifest.json`）与内容文件（cue/shape registry）的类型、
 * 规范化 JSON、内容哈希/版本号算法，以及 cue/schema 的确定性校验。
 *
 * 权威文档：`docs/progress/ai-clay-codegen/implementation/05-content-library.md`；
 * 全量设计 `docs/progress/ai-clay-codegen/full-design/03-content-system.md` §4；
 * 版本与哈希基线 `docs/progress/ai-clay-codegen/implementation/00-index.md` §3。
 * 约束：纯函数 + Node 内置 crypto；不依赖 three/React；不读网络。
 *
 * @packageDocumentation
 */

import { createHash } from 'node:crypto';

/** 清单格式标识（固定；变更需升 {@link LIBRARY_MANIFEST_VERSION}）。 */
export const LIBRARY_MANIFEST_FORMAT = 'guiwei.clay.library-manifest' as const;
/** 清单格式版本。 */
export const LIBRARY_MANIFEST_VERSION = 1 as const;
/** cue 文件格式标识。 */
export const CUE_FORMAT = 'guiwei.clay.cue' as const;
/** shape 注册表格式标识。 */
export const SHAPES_FORMAT = 'guiwei.clay.shapes' as const;
/** 系统模型清单格式标识（`system/system-models.json`）。 */
export const SYSTEM_MODELS_FORMAT = 'guiwei.clay.system-models' as const;
/** 包装变体清单格式标识（`system/packaging-variants.json`）。 */
export const PACKAGING_VARIANTS_FORMAT = 'guiwei.clay.packaging-variants' as const;
/** 系统目录条目格式标识（`system/catalog-entries.json`）。 */
export const CATALOG_ENTRIES_FORMAT = 'guiwei.clay.catalog-entries' as const;
/** 黄金基线聚合清单格式标识（`golden/manifest.json`）。 */
export const GOLDEN_MANIFEST_FORMAT = 'guiwei.clay.golden-manifest' as const;
/** 黄金基线聚合清单版本。 */
export const GOLDEN_MANIFEST_VERSION = 1 as const;
/** 内容文件版本（system-models/packaging-variants/catalog-entries 共用）。 */
export const SYSTEM_CONTENT_VERSION = 1 as const;
/** cues 语义版本（cue 枚举/requiredCues/阈值变更时 +1，写入清单与 revision 版本向量）。 */
export const CUE_VERSION = 1 as const;
/** 许可来源枚举（与 full-design 03 §6.3 一致；AI 生成的家庭模型由 07 章写入）。 */
export const LICENSE_SOURCES = Object.freeze(['self-produced', 'CC0', 'CC-BY-4.0', 'commercial', 'ai-generated'] as const);

/** 内容库 cue 枚举（仅用于内容清单/目录元数据；编译器不解析 cue，也不据此路由骨架）。 */
export const CUE_KEYS = Object.freeze([
  'closed',
  'open_top',
  'handle',
  'lid',
  'layers',
  'feet',
  'neck',
  'spout',
  'label',
  'front_marker',
  'articulation_hint',
] as const);

/** 单个 cue 键。 */
export type CueKey = (typeof CUE_KEYS)[number];

/** 平面轮廓枚举（用于 Prompt 构图提示与人工评审）。 */
export const SILHOUETTE_PLANS = Object.freeze(['square', 'round', 'flat', 'irregular'] as const);
/** 高度档枚举。 */
export const SILHOUETTE_HEIGHTS = Object.freeze(['low', 'medium', 'tall'] as const);
/** 对称性枚举。 */
export const SILHOUETTE_SYMMETRIES = Object.freeze(['bilateral', 'axial', 'radial', 'none'] as const);
/** 开口语义枚举。 */
export const OPENNESS = Object.freeze(['open_top', 'closed', 'semi_open', 'stack'] as const);

/** 平面轮廓。 */
export type SilhouettePlan = (typeof SILHOUETTE_PLANS)[number];
/** 高度档。 */
export type SilhouetteHeight = (typeof SILHOUETTE_HEIGHTS)[number];
/** 对称性。 */
export type SilhouetteSymmetry = (typeof SILHOUETTE_SYMMETRIES)[number];
/** 开口语义。 */
export type Openness = (typeof OPENNESS)[number];

/** 一条可读的身份特征（由内容作者编写；机器门禁以 {@link CueKey} 为准）。 */
export interface CueIdentity {
  /** 稳定 id（同一 shape 内唯一）。 */
  readonly id: string;
  /** 人读短句。 */
  readonly text: string;
  /** 几何载体说明（必须可映射到部件，禁止只靠换色）。 */
  readonly geometric: string;
}

/** 比例锚点（评审与 Prompt 使用，所有值为相对比例/[0,1] 或 cm）。 */
export interface CueProportion {
  /** 主体高度占整体高度比例区间。 */
  readonly bodyHeightRatio: readonly [number, number];
  /** 盖/顶部件高度比例区间（可选）。 */
  readonly lidHeightRatio?: readonly [number, number];
  /** 颈部/收口半径比例区间（可选）。 */
  readonly neckRatio?: readonly [number, number];
  /** 鞋底/底盘等底部件高度比例区间（可选）。 */
  readonly soleHeightRatio?: readonly [number, number];
  /** 轮子半径比例区间（可选）。 */
  readonly wheelRadiusRatio?: readonly [number, number];
  /** 最小部件厚度（cm），默认 0.2。 */
  readonly minThicknessCm: number;
}

/** 单个形状的 cue 文件（`cues/<shape>.json`）。 */
export interface ShapeCue {
  readonly format: typeof CUE_FORMAT;
  readonly version: 1;
  readonly cueVersion: number;
  readonly shape: string;
  readonly family: string;
  readonly displayName: string;
  readonly categoryHints: readonly string[];
  readonly silhouette: {
    readonly plan: SilhouettePlan;
    readonly height: SilhouetteHeight;
    readonly symmetry: SilhouetteSymmetry;
  };
  readonly open: Openness;
  /** 05 门禁要求该形状必须命中的 cue 键（可为空；空 = 无机器 cue 门禁）。 */
  readonly requiredCues: readonly CueKey[];
  /** 3–5 条可读身份特征。 */
  readonly identityCues: readonly CueIdentity[];
  /** 1–3 条负面约束（「不是…」）。 */
  readonly negative: readonly string[];
  readonly proportion: CueProportion;
  /** 期望使用的 kit 组件（≥2 种，供反模板化检查）。 */
  readonly componentHints: readonly string[];
  /** few-shot 参考 shape（不含自身；必须存在于库里）。 */
  readonly fewShotRefs: readonly string[];
  /** 评审结论摘要（用于构建校验；完整证据在 `reviews/` 与 08 审批记录）。 */
  readonly review?: {
    readonly status?: 'approved' | 'pending';
    readonly blindScore?: number;
    readonly ssim?: number;
    readonly reviewers?: readonly string[];
  };
}

/** `shapes.json` 中的一个形状条目。 */
export interface ShapeRegistryEntry {
  readonly family: string;
  readonly requiredCues: readonly CueKey[];
  /** cue 文件相对路径（相对包根）。 */
  readonly cue: string;
}

/** 包根 `shapes.json`。 */
export interface ShapeRegistry {
  readonly format: typeof SHAPES_FORMAT;
  readonly version: 1;
  readonly cuesVersion: number;
  readonly shapes: Readonly<Record<string, ShapeRegistryEntry>>;
}

/** 版本向量（内容库能确定的子集；preset/renderer 由 04/06 章节补充）。 */
export interface LibraryVersionVector {
  readonly kitVersion: string;
  readonly irVersion: number;
  readonly compilerVersion: string;
  readonly sandboxVersion: string;
  readonly presetVersion: string;
  readonly viewSetVersion: string;
  readonly cuesVersion: number;
}

/** 编译统计（来自 clay-compiler 的 stats）。 */
export interface LibraryModelStats {
  readonly nodes: number;
  readonly parts: number;
  readonly triangles: number;
  readonly bboxCm: readonly [number, number, number];
}

/** 模型角色：canonical（21 形状基线）/ system（系统模型）/ packaging（包装变体）。 */
export type LibraryModelRole = 'canonical' | 'system' | 'packaging';

/** 一个 model 的清单条目（canonical / system / packaging 共用同一结构）。 */
export interface LibraryModelEntry {
  /** 稳定 modelId：`shape.<shapeId>` / `system.<name>` / `packaging.<name>`。 */
  readonly modelId: string;
  readonly shape: string;
  readonly family: string;
  readonly role: LibraryModelRole;
  /** 包装变体指向主 model 的 modelId（其余角色为 null）。 */
  readonly packagingOf: string | null;
  readonly recipe: string;
  readonly recipeVersion: number;
  readonly displayName: string;
  readonly categoryHints: readonly string[];
  readonly defaultDimsCm: readonly [number, number, number];
  readonly defaultColor: string;
  readonly sizeRangeCm: {
    readonly min: readonly [number, number, number];
    readonly max: readonly [number, number, number];
  };
  readonly cue: string;
  readonly cueVersion: number;
  readonly requiredCues: readonly CueKey[];
  readonly sourceHash: string;
  readonly irHash: string;
  /** 相对包根的 IR 文件路径（`dist/ir/<modelId>.json`）。 */
  readonly ir: string;
  /** 黄金基线文件（`golden/<modelId>/manifest.json`）；渲染管线接入后回填。 */
  readonly golden: string | null;
  readonly goldenStatus: 'pending' | 'ready';
  readonly stats: LibraryModelStats;
  readonly versions: LibraryVersionVector;
}

/** 构建产物 `dist/library.manifest.json`。 */
export interface LibraryManifest {
  readonly format: typeof LIBRARY_MANIFEST_FORMAT;
  readonly version: typeof LIBRARY_MANIFEST_VERSION;
  readonly packageVersion: string;
  /** `<packageVersion>-<buildHash12>`；已发布版本不可原地修改。 */
  readonly libraryVersion: string;
  /** manifest 内容哈希（sha256 全量 hex，不含 libraryVersion/buildHash/manifestHash）。 */
  readonly manifestHash: string;
  /** manifestHash 前 12 位。 */
  readonly buildHash: string;
  readonly versions: LibraryVersionVector;
  readonly shapes: readonly (ShapeRegistryEntry & { readonly shape: string })[];
  /** 基础系统模型：21 canonical + 3 系统模型（seed 基线，24 条）。 */
  readonly models: readonly LibraryModelEntry[];
  /** 包装变体模型（独立 model/entry，`packagingOf` 指向主 model；单独计数验收）。 */
  readonly packagingModels: readonly LibraryModelEntry[];
  /**
   * 黄金基线资产身份（`golden/manifest.json#goldenManifestHash`）。
   *
   * 设计：`manifestHash`/`libraryVersion` 只表达**源内容身份**（recipes/cue/shapes/编译产物），
   * 不含 golden 资产；golden 资产用独立 `goldenManifestHash` 表达（视图文件 sha256/版本向量），
   * 因此补渲/更新黄金基线不会改变 libraryVersion，seed/快照不受影响。
   */
  readonly goldenManifestHash: string | null;
}

/** 黄金基线单视图记录（`golden/<modelId>/manifest.json#views[view]`）。 */
export interface GoldenViewRecord {
  /** 相对 `golden/<modelId>/` 的文件名（如 `hero.webp`）。 */
  readonly file: string;
  /** 文件 sha256（hex）。 */
  readonly sha256: string;
  readonly width: number;
  readonly height: number;
  readonly bytes: number;
}

/** 黄金基线单模型记录（`golden/<modelId>/manifest.json`）。 */
export interface GoldenModelManifest {
  readonly format: typeof GOLDEN_MANIFEST_FORMAT;
  readonly version: typeof GOLDEN_MANIFEST_VERSION;
  readonly modelId: string;
  readonly role: LibraryModelRole;
  /** 源内容身份（必须与 `dist/library.manifest.json` 的 irHash 一致）。 */
  readonly irHash: string;
  /** renderer 回执中的 IR checksum（协议层；用于诊断跨实现差异）。 */
  readonly rendererIrHash: string;
  readonly libraryVersion: string;
  readonly manifestHash: string;
  readonly versions: LibraryVersionVector;
  readonly rendererVersion: string;
  readonly platform: string;
  readonly presetVersion: string;
  readonly viewSetVersion: string;
  readonly renderMs: number;
  /** 二次渲染 sha256 是否逐视图一致。 */
  readonly deterministic: boolean;
  readonly views: Readonly<Record<string, GoldenViewRecord>>;
}

/** 黄金基线聚合清单（`golden/manifest.json`）。 */
export interface GoldenManifest {
  readonly format: typeof GOLDEN_MANIFEST_FORMAT;
  readonly version: typeof GOLDEN_MANIFEST_VERSION;
  readonly libraryVersion: string;
  /** 生成时对应的 library manifestHash（用于检测内容漂移）。 */
  readonly manifestHash: string;
  /** 聚合资产身份：sha256(canonicalJSON(本清单内容去掉 goldenManifestHash))。 */
  readonly goldenManifestHash: string;
  readonly versions: {
    readonly kitVersion: string;
    readonly irVersion: number;
    readonly presetVersion: string;
    readonly viewSetVersion: string;
    readonly rendererVersion: string;
  };
  readonly models: readonly GoldenModelManifest[];
}

/** 许可声明（对应 `clay_models.license` jsonb）。 */
export interface ModelLicense {
  /** 许可来源：self-produced / CC0 / CC-BY-4.0 / commercial / ai-generated。 */
  readonly source: string;
  readonly author?: string;
  /** 署名（CC-BY 必填；自产写团队名）。 */
  readonly credit?: string;
  readonly url?: string;
  readonly retrievedAt?: string;
}

/** 系统模型内容声明（`system/system-models.json` 的 models[]）。 */
export interface SystemModelSpec {
  readonly modelId: string;
  /** recipe 文件名（不含 `.tsx`），对应 `recipes/<recipe>.tsx`。 */
  readonly recipe: string;
  /** 借用的 canonical shape（cue/门禁按该 shape 执行）。 */
  readonly shape: string;
  readonly displayName: string;
  readonly category: string;
  readonly categoryHints: readonly string[];
  readonly aliases: readonly string[];
  readonly tags: readonly string[];
  readonly defaultDimsCm: readonly [number, number, number];
  readonly defaultColor: string;
  readonly license: ModelLicense;
  readonly sortOrder: number;
  readonly catalogVisible: boolean;
}

/** `system/system-models.json`。 */
export interface SystemModelsFile {
  readonly format: typeof SYSTEM_MODELS_FORMAT;
  readonly version: typeof SYSTEM_CONTENT_VERSION;
  readonly models: readonly SystemModelSpec[];
}

/** 包装变体声明（`system/packaging-variants.json` 的 variants[]）：独立 model，packagingOf 指向主 model。 */
export interface PackagingVariantSpec extends Omit<SystemModelSpec, 'modelId'> {
  readonly modelId: string;
  readonly packagingOf: string;
}

/** `system/packaging-variants.json`。 */
export interface PackagingVariantsFile {
  readonly format: typeof PACKAGING_VARIANTS_FORMAT;
  readonly version: typeof SYSTEM_CONTENT_VERSION;
  readonly variants: readonly PackagingVariantSpec[];
}

/** 目录条目（`system/catalog-entries.json` 的 entries[]；1 model = 1 entry）。 */
export interface CatalogEntry {
  /** 稳定 entryKey（默认 = modelId；用于确定性 UUID）。 */
  readonly entryKey: string;
  readonly modelId: string;
  readonly displayName: string;
  readonly category: string;
  readonly shapeCategory: string;
  readonly aliases: readonly string[];
  readonly tags: readonly string[];
  readonly defaultDimsCm: readonly [number, number, number];
  readonly defaultColor: string;
  readonly sizeRangeCm: {
    readonly min: readonly [number, number, number];
    readonly max: readonly [number, number, number];
  };
  readonly license: ModelLicense;
  readonly packagingOf: string | null;
  readonly sortOrder: number;
  readonly catalogVisible: boolean;
}

/** `system/catalog-entries.json`。 */
export interface CatalogEntriesFile {
  readonly format: typeof CATALOG_ENTRIES_FORMAT;
  readonly version: typeof SYSTEM_CONTENT_VERSION;
  readonly entries: readonly CatalogEntry[];
}

/** 校验问题（与 05 错误码语义一致，构建器直接 fail-closed）。 */
export interface ContentIssue {
  /** 稳定错误码（`CLAY_LIBRARY_*`）。 */
  readonly code: string;
  /** 文件或字段路径。 */
  readonly path: string;
  /** 人读原因。 */
  readonly message: string;
}

/** 规范化 JSON：对象键按字典序、数组保持顺序、`undefined` 键剔除（与 IR canonical 规则一致）。 */
export function canonicalJSON(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map((entry) => canonicalJSON(entry)).join(',')}]`;
  }
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record).sort();
    const parts: string[] = [];
    for (const key of keys) {
      const entry = record[key];
      if (entry === undefined) continue;
      parts.push(`${JSON.stringify(key)}:${canonicalJSON(entry)}`);
    }
    return `{${parts.join(',')}}`;
  }
  return JSON.stringify(value);
}

/** sha256(utf8) → hex。 */
export function sha256Hex(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/** manifest 身份内容（源内容；不含哈希字段与 golden 资产字段）。 */
export interface ManifestIdentityContent {
  readonly format: LibraryManifest['format'];
  readonly version: LibraryManifest['version'];
  readonly packageVersion: string;
  readonly versions: LibraryVersionVector;
  readonly shapes: LibraryManifest['shapes'];
  readonly models: readonly LibraryModelEntry[];
  readonly packagingModels: readonly LibraryModelEntry[];
}

/** 把模型的 golden 字段归一为「未生成」，使 manifestHash/libraryVersion 不受黄金基线影响。 */
function neutralGolden(model: LibraryModelEntry): LibraryModelEntry {
  return { ...model, golden: null, goldenStatus: 'pending' };
}

/**
 * 计算清单内容哈希（排除版本/哈希字段与 golden 资产字段，保证确定性）。
 *
 * @remarks `golden`/`goldenStatus` 是资产就绪状态，不是源内容身份；补渲黄金基线不改变
 * `libraryVersion`。黄金资产身份单独用 `goldenManifestHash`（见 {@link GoldenManifest}）。
 */
export function computeManifestHash(content: ManifestIdentityContent): string {
  return sha256Hex(
    canonicalJSON({
      format: content.format,
      version: content.version,
      packageVersion: content.packageVersion,
      versions: content.versions,
      shapes: content.shapes,
      models: content.models.map(neutralGolden),
      packagingModels: content.packagingModels.map(neutralGolden),
    }),
  );
}

/** 由 package 版本 + manifestHash 生成 `libraryVersion`。 */
export function makeLibraryVersion(packageVersion: string, manifestHash: string): string {
  return `${packageVersion}-${manifestHash.slice(0, 12)}`;
}

/** 判断是否为合法 `#RRGGBB`。 */
export function isHexColor(value: string): boolean {
  return /^#[0-9a-fA-F]{6}$/u.test(value);
}

/** 判断数值是否在 `[min,max]` 且有限。 */
function inRange(value: number, min: number, max: number): boolean {
  return Number.isFinite(value) && value >= min && value <= max;
}

/**
 * 校验 cue 文件结构（确定性、与文档 schema 一致）。
 *
 * @param cue 解析后的 cue JSON。
 * @param expectedShape 期望的 shape（来自文件名）。
 * @returns 问题列表；空数组 = 通过。
 */
export function validateCue(cue: ShapeCue, expectedShape: string): ContentIssue[] {
  const issues: ContentIssue[] = [];
  const at = (path: string, code: string, message: string): void => {
    issues.push({ code, path: `cues/${expectedShape}.json#${path}`, message });
  };
  if (cue.format !== CUE_FORMAT) at('format', 'CLAY_LIBRARY_CUE_FORMAT', `format 必须为 ${CUE_FORMAT}`);
  if (cue.version !== 1) at('version', 'CLAY_LIBRARY_CUE_VERSION', 'version 必须为 1');
  if (cue.shape !== expectedShape) at('shape', 'CLAY_LIBRARY_CUE_SHAPE', `shape=${cue.shape} 与文件名不一致`);
  if (typeof cue.family !== 'string' || cue.family.length === 0) at('family', 'CLAY_LIBRARY_CUE_FAMILY', 'family 不能为空');
  if (typeof cue.displayName !== 'string' || cue.displayName.length === 0) at('displayName', 'CLAY_LIBRARY_CUE_NAME', 'displayName 不能为空');
  if (!Array.isArray(cue.categoryHints) || cue.categoryHints.length === 0) {
    at('categoryHints', 'CLAY_LIBRARY_CUE_CATEGORY', 'categoryHints 至少 1 条');
  }
  const silhouette = cue.silhouette;
  if (silhouette === undefined || !SILHOUETTE_PLANS.includes(silhouette.plan)) at('silhouette.plan', 'CLAY_LIBRARY_CUE_SILHOUETTE', 'plan 非法');
  if (silhouette === undefined || !SILHOUETTE_HEIGHTS.includes(silhouette.height)) at('silhouette.height', 'CLAY_LIBRARY_CUE_SILHOUETTE', 'height 非法');
  if (silhouette === undefined || !SILHOUETTE_SYMMETRIES.includes(silhouette.symmetry)) at('silhouette.symmetry', 'CLAY_LIBRARY_CUE_SILHOUETTE', 'symmetry 非法');
  if (cue.open === undefined || !OPENNESS.includes(cue.open)) at('open', 'CLAY_LIBRARY_CUE_OPEN', 'open 非法');
  if (!Array.isArray(cue.identityCues) || cue.identityCues.length < 3 || cue.identityCues.length > 5) {
    at('identityCues', 'CLAY_LIBRARY_CUE_IDENTITY', 'identityCues 必须 3–5 条');
  } else {
    const ids = new Set<string>();
    cue.identityCues.forEach((item, index) => {
      if (typeof item.id !== 'string' || item.id.length === 0) at(`identityCues[${index}].id`, 'CLAY_LIBRARY_CUE_IDENTITY', 'id 不能为空');
      else if (ids.has(item.id)) at(`identityCues[${index}].id`, 'CLAY_LIBRARY_CUE_IDENTITY', `id 重复：${item.id}`);
      else ids.add(item.id);
      if (typeof item.text !== 'string' || item.text.length === 0) at(`identityCues[${index}].text`, 'CLAY_LIBRARY_CUE_IDENTITY', 'text 不能为空');
      if (typeof item.geometric !== 'string' || item.geometric.length === 0) at(`identityCues[${index}].geometric`, 'CLAY_LIBRARY_CUE_IDENTITY', 'geometric 不能为空（禁止只靠换色表达）');
    });
  }
  if (!Array.isArray(cue.negative) || cue.negative.length < 1 || cue.negative.length > 3) {
    at('negative', 'CLAY_LIBRARY_CUE_NEGATIVE', 'negative 必须 1–3 条');
  }
  const proportion = cue.proportion;
  if (proportion === undefined) {
    at('proportion', 'CLAY_LIBRARY_CUE_PROPORTION', 'proportion 必填');
  } else {
    const ratio = proportion.bodyHeightRatio;
    if (!Array.isArray(ratio) || ratio.length !== 2 || !inRange(ratio[0], 0, 1) || !inRange(ratio[1], 0, 1) || ratio[0] > ratio[1]) {
      at('proportion.bodyHeightRatio', 'CLAY_LIBRARY_CUE_PROPORTION', 'bodyHeightRatio 必须是 [min,max] 且 0≤min≤max≤1');
    }
    if (proportion.lidHeightRatio !== undefined) {
      const lid = proportion.lidHeightRatio;
      if (!Array.isArray(lid) || lid.length !== 2 || !inRange(lid[0], 0, 1) || !inRange(lid[1], 0, 1) || lid[0] > lid[1]) {
        at('proportion.lidHeightRatio', 'CLAY_LIBRARY_CUE_PROPORTION', 'lidHeightRatio 非法');
      }
    }
    if (!Number.isFinite(proportion.minThicknessCm) || proportion.minThicknessCm < 0.2) {
      at('proportion.minThicknessCm', 'CLAY_LIBRARY_CUE_PROPORTION', 'minThicknessCm 必须 ≥0.2');
    }
  }
  if (!Array.isArray(cue.requiredCues)) {
    at('requiredCues', 'CLAY_LIBRARY_CUE_REQUIRED', 'requiredCues 必须是数组');
  } else {
    for (const key of cue.requiredCues) {
      if (!CUE_KEYS.includes(key)) at(`requiredCues(${String(key)})`, 'CLAY_LIBRARY_CUE_REQUIRED', `未知 cue 键：${String(key)}`);
    }
  }
  if (!Array.isArray(cue.componentHints) || cue.componentHints.length < 1) {
    at('componentHints', 'CLAY_LIBRARY_CUE_COMPONENTS', 'componentHints 至少 1 种组件（记录 recipe 实际使用的 kit 组件）');
  }
  if (!Array.isArray(cue.fewShotRefs) || cue.fewShotRefs.length < 1) {
    at('fewShotRefs', 'CLAY_LIBRARY_CUE_FEWSHOT', 'fewShotRefs 至少 1 个');
  } else if (cue.fewShotRefs.includes(expectedShape)) {
    at('fewShotRefs', 'CLAY_LIBRARY_CUE_FEWSHOT', 'fewShotRefs 不能包含自身');
  }
  return issues;
}

/**
 * 校验 shape 注册表与 cue 集合的一致性。
 *
 * @param registry `shapes.json`。
 * @param cues shape → cue。
 * @param expectedShapes 允许的 shape 列表（21 canonical）。
 * @returns 问题列表；空数组 = 通过。
 */
export function validateShapeRegistry(
  registry: ShapeRegistry,
  cues: ReadonlyMap<string, ShapeCue>,
  expectedShapes: readonly string[],
): ContentIssue[] {
  const issues: ContentIssue[] = [];
  const at = (path: string, code: string, message: string): void => {
    issues.push({ code, path: `shapes.json#${path}`, message });
  };
  if (registry.format !== SHAPES_FORMAT) at('format', 'CLAY_LIBRARY_SHAPES_FORMAT', `format 必须为 ${SHAPES_FORMAT}`);
  if (registry.version !== 1) at('version', 'CLAY_LIBRARY_SHAPES_VERSION', 'version 必须为 1');
  if (registry.cuesVersion !== CUE_VERSION) at('cuesVersion', 'CLAY_LIBRARY_SHAPES_CUES_VERSION', `cuesVersion 必须为 ${CUE_VERSION}`);
  const shapes = Object.keys(registry.shapes);
  for (const shape of expectedShapes) {
    if (!shapes.includes(shape)) at(`shapes.${shape}`, 'CLAY_LIBRARY_SHAPES_MISSING', `缺少 shape：${shape}`);
  }
  for (const shape of shapes) {
    const entry = registry.shapes[shape];
    const cue = cues.get(shape);
    if (entry === undefined) continue;
    if (cue === undefined) {
      at(`shapes.${shape}.cue`, 'CLAY_LIBRARY_SHAPES_CUE_MISSING', 'cue 文件不存在');
      continue;
    }
    if (entry.family !== cue.family) at(`shapes.${shape}.family`, 'CLAY_LIBRARY_SHAPES_FAMILY', `family 不一致：${entry.family} vs ${cue.family}`);
    const required = [...entry.requiredCues].sort().join(',');
    const cueRequired = [...cue.requiredCues].sort().join(',');
    if (required !== cueRequired) at(`shapes.${shape}.requiredCues`, 'CLAY_LIBRARY_SHAPES_REQUIRED', `requiredCues 不一致：${required} vs ${cueRequired}`);
    if (entry.cue !== `cues/${shape}.json`) at(`shapes.${shape}.cue`, 'CLAY_LIBRARY_SHAPES_PATH', `cue 路径必须为 cues/${shape}.json`);
    for (const ref of cue.fewShotRefs) {
      if (!shapes.includes(ref)) at(`shapes.${shape}.fewShotRefs`, 'CLAY_LIBRARY_SHAPES_FEWSHOT', `fewShotRefs 引用不存在的 shape：${ref}`);
    }
  }
  return issues;
}

/* ------------------------------------------------------------------ */
/* 系统模型 / 包装变体 / 目录条目 schema 校验（seed 内容 fail-closed）      */
/* ------------------------------------------------------------------ */

/** 校验许可声明（`clay_models.license` jsonb）。 */
function licenseIssues(license: ModelLicense | undefined, path: string): ContentIssue[] {
  const issues: ContentIssue[] = [];
  if (license === undefined || typeof license !== 'object') {
    issues.push({ code: 'CLAY_LIBRARY_LICENSE', path: `${path}#license`, message: 'license 必填' });
    return issues;
  }
  if (!(LICENSE_SOURCES as readonly string[]).includes(license.source)) {
    issues.push({ code: 'CLAY_LIBRARY_LICENSE', path: `${path}#license.source`, message: `非法 license.source：${String(license.source)}` });
  }
  if (typeof license.credit !== 'string' || license.credit.length === 0) {
    issues.push({ code: 'CLAY_LIBRARY_LICENSE', path: `${path}#license.credit`, message: 'license.credit 必填（署名/团队名）' });
  }
  return issues;
}

/** 校验尺寸/颜色/别名等模型级字段（system 与 packaging 共用）。 */
function validateModelSpecShape(spec: SystemModelSpec | PackagingVariantSpec, path: string, canonicalShapes: readonly string[]): ContentIssue[] {
  const issues: ContentIssue[] = [];
  if (spec.modelId.length === 0) issues.push({ code: 'CLAY_LIBRARY_SYSTEM_ID', path: `${path}#modelId`, message: 'modelId 不能为空' });
  if (typeof spec.recipe !== 'string' || spec.recipe.length === 0) issues.push({ code: 'CLAY_LIBRARY_SYSTEM_RECIPE', path: `${path}#recipe`, message: 'recipe 不能为空' });
  if (!canonicalShapes.includes(spec.shape)) issues.push({ code: 'CLAY_LIBRARY_SYSTEM_SHAPE', path: `${path}#shape`, message: `shape 必须是 canonical 形状：${spec.shape}` });
  if (typeof spec.displayName !== 'string' || spec.displayName.length === 0) issues.push({ code: 'CLAY_LIBRARY_SYSTEM_NAME', path: `${path}#displayName`, message: 'displayName 不能为空' });
  if (typeof spec.category !== 'string' || spec.category.length === 0) issues.push({ code: 'CLAY_LIBRARY_SYSTEM_CATEGORY', path: `${path}#category`, message: 'category 不能为空' });
  if (!Array.isArray(spec.aliases) || spec.aliases.length < 3) issues.push({ code: 'CLAY_LIBRARY_ALIASES', path: `${path}#aliases`, message: 'aliases 至少 3 条' });
  if (!Array.isArray(spec.defaultDimsCm) || spec.defaultDimsCm.length !== 3 || spec.defaultDimsCm.some((value) => !Number.isFinite(value) || value <= 0)) {
    issues.push({ code: 'CLAY_LIBRARY_DIMS', path: `${path}#defaultDimsCm`, message: 'defaultDimsCm 必须是 3 个正数' });
  }
  if (!isHexColor(spec.defaultColor)) issues.push({ code: 'CLAY_LIBRARY_COLOR', path: `${path}#defaultColor`, message: 'defaultColor 必须是 #RRGGBB' });
  if (!Number.isFinite(spec.sortOrder)) issues.push({ code: 'CLAY_LIBRARY_SORT', path: `${path}#sortOrder`, message: 'sortOrder 必须是数字' });
  issues.push(...licenseIssues(spec.license, path));
  return issues;
}

/**
 * 校验 `system/system-models.json`。
 *
 * @param content 解析后的文件。
 * @param canonicalShapes 允许借用的 canonical shape 列表。
 * @returns 问题列表；空数组 = 通过。
 */
export function validateSystemModels(content: SystemModelsFile, canonicalShapes: readonly string[]): ContentIssue[] {
  const issues: ContentIssue[] = [];
  if (content.format !== SYSTEM_MODELS_FORMAT) issues.push({ code: 'CLAY_LIBRARY_SYSTEM_FORMAT', path: 'system/system-models.json#format', message: `format 必须为 ${SYSTEM_MODELS_FORMAT}` });
  if (content.version !== SYSTEM_CONTENT_VERSION) issues.push({ code: 'CLAY_LIBRARY_SYSTEM_VERSION', path: 'system/system-models.json#version', message: `version 必须为 ${SYSTEM_CONTENT_VERSION}` });
  if (!Array.isArray(content.models) || content.models.length === 0) {
    issues.push({ code: 'CLAY_LIBRARY_SYSTEM_EMPTY', path: 'system/system-models.json#models', message: 'models 至少 1 个' });
    return issues;
  }
  const seen = new Set<string>();
  content.models.forEach((spec, index) => {
    const path = `system/system-models.json#models[${index}]`;
    if (!spec.modelId.startsWith('system.')) issues.push({ code: 'CLAY_LIBRARY_SYSTEM_ID', path: `${path}#modelId`, message: '系统模型 modelId 必须以 system. 开头' });
    if (seen.has(spec.modelId)) issues.push({ code: 'CLAY_LIBRARY_SYSTEM_ID', path: `${path}#modelId`, message: `modelId 重复：${spec.modelId}` });
    seen.add(spec.modelId);
    issues.push(...validateModelSpecShape(spec, path, canonicalShapes));
  });
  return issues;
}

/**
 * 校验 `system/packaging-variants.json`。
 *
 * @param content 解析后的文件。
 * @param knownModelIds 已存在的主 model id（canonical + system）。
 * @param canonicalShapes 允许借用的 canonical shape 列表。
 * @returns 问题列表；空数组 = 通过。
 */
export function validatePackagingVariants(
  content: PackagingVariantsFile,
  knownModelIds: readonly string[],
  canonicalShapes: readonly string[],
): ContentIssue[] {
  const issues: ContentIssue[] = [];
  if (content.format !== PACKAGING_VARIANTS_FORMAT) issues.push({ code: 'CLAY_LIBRARY_PACKAGING_FORMAT', path: 'system/packaging-variants.json#format', message: `format 必须为 ${PACKAGING_VARIANTS_FORMAT}` });
  if (content.version !== SYSTEM_CONTENT_VERSION) issues.push({ code: 'CLAY_LIBRARY_PACKAGING_VERSION', path: 'system/packaging-variants.json#version', message: `version 必须为 ${SYSTEM_CONTENT_VERSION}` });
  if (!Array.isArray(content.variants)) {
    issues.push({ code: 'CLAY_LIBRARY_PACKAGING_EMPTY', path: 'system/packaging-variants.json#variants', message: 'variants 必须是数组' });
    return issues;
  }
  const seen = new Set<string>();
  content.variants.forEach((spec, index) => {
    const path = `system/packaging-variants.json#variants[${index}]`;
    if (!spec.modelId.startsWith('packaging.')) issues.push({ code: 'CLAY_LIBRARY_PACKAGING_ID', path: `${path}#modelId`, message: '包装变体 modelId 必须以 packaging. 开头' });
    if (seen.has(spec.modelId)) issues.push({ code: 'CLAY_LIBRARY_PACKAGING_ID', path: `${path}#modelId`, message: `modelId 重复：${spec.modelId}` });
    seen.add(spec.modelId);
    if (!knownModelIds.includes(spec.packagingOf)) issues.push({ code: 'CLAY_LIBRARY_PACKAGING_REF', path: `${path}#packagingOf`, message: `packagingOf 引用不存在的 model：${spec.packagingOf}` });
    if (spec.packagingOf === spec.modelId) issues.push({ code: 'CLAY_LIBRARY_PACKAGING_REF', path: `${path}#packagingOf`, message: 'packagingOf 不能指向自身' });
    issues.push(...validateModelSpecShape(spec, path, canonicalShapes));
  });
  return issues;
}

/**
 * 校验 `system/catalog-entries.json` 与 manifest 的一致性（1 model = 1 entry）。
 *
 * @param content 解析后的文件。
 * @param manifest 构建产物（models + packagingModels 的并集必须各有一条 entry）。
 * @returns 问题列表；空数组 = 通过。
 */
export function validateCatalogEntries(content: CatalogEntriesFile, manifest: LibraryManifest): ContentIssue[] {
  const issues: ContentIssue[] = [];
  if (content.format !== CATALOG_ENTRIES_FORMAT) issues.push({ code: 'CLAY_LIBRARY_CATALOG_FORMAT', path: 'system/catalog-entries.json#format', message: `format 必须为 ${CATALOG_ENTRIES_FORMAT}` });
  if (content.version !== SYSTEM_CONTENT_VERSION) issues.push({ code: 'CLAY_LIBRARY_CATALOG_VERSION', path: 'system/catalog-entries.json#version', message: `version 必须为 ${SYSTEM_CONTENT_VERSION}` });
  if (!Array.isArray(content.entries)) {
    issues.push({ code: 'CLAY_LIBRARY_CATALOG_ENTRIES', path: 'system/catalog-entries.json#entries', message: 'entries 必须是数组' });
    return issues;
  }
  const models = [...manifest.models, ...manifest.packagingModels];
  const modelsById = new Map(models.map((model) => [model.modelId, model]));
  const seenKeys = new Set<string>();
  const seenModels = new Set<string>();
  content.entries.forEach((entry, index) => {
    const path = `system/catalog-entries.json#entries[${index}]`;
    if (entry.entryKey.length === 0) issues.push({ code: 'CLAY_LIBRARY_CATALOG_KEY', path: `${path}#entryKey`, message: 'entryKey 不能为空' });
    if (seenKeys.has(entry.entryKey)) issues.push({ code: 'CLAY_LIBRARY_CATALOG_KEY', path: `${path}#entryKey`, message: `entryKey 重复：${entry.entryKey}` });
    seenKeys.add(entry.entryKey);
    const model = modelsById.get(entry.modelId);
    if (model === undefined) {
      issues.push({ code: 'CLAY_LIBRARY_CATALOG_MODEL', path: `${path}#modelId`, message: `条目引用的 model 不在 manifest：${entry.modelId}` });
      return;
    }
    if (seenModels.has(entry.modelId)) issues.push({ code: 'CLAY_LIBRARY_CATALOG_MODEL', path: `${path}#modelId`, message: `同一 model 出现多条 entry：${entry.modelId}` });
    seenModels.add(entry.modelId);
    if (entry.displayName !== model.displayName) issues.push({ code: 'CLAY_LIBRARY_CATALOG_NAME', path: `${path}#displayName`, message: 'displayName 与 manifest 不一致' });
    if (entry.shapeCategory !== model.shape) issues.push({ code: 'CLAY_LIBRARY_CATALOG_SHAPE', path: `${path}#shapeCategory`, message: 'shapeCategory 与 manifest.shape 不一致' });
    if (!Array.isArray(entry.aliases) || entry.aliases.length < 3) issues.push({ code: 'CLAY_LIBRARY_CATALOG_ALIASES', path: `${path}#aliases`, message: 'aliases 至少 3 条' });
    if (!Array.isArray(entry.tags) || entry.tags.length === 0) issues.push({ code: 'CLAY_LIBRARY_CATALOG_TAGS', path: `${path}#tags`, message: 'tags 至少 1 条' });
    if (canonicalJSON(entry.defaultDimsCm) !== canonicalJSON(model.defaultDimsCm)) issues.push({ code: 'CLAY_LIBRARY_CATALOG_DIMS', path: `${path}#defaultDimsCm`, message: 'defaultDimsCm 与 manifest 不一致' });
    if (canonicalJSON(entry.sizeRangeCm) !== canonicalJSON(model.sizeRangeCm)) issues.push({ code: 'CLAY_LIBRARY_CATALOG_RANGE', path: `${path}#sizeRangeCm`, message: 'sizeRangeCm 与 manifest 不一致' });
    if (entry.defaultColor !== model.defaultColor) issues.push({ code: 'CLAY_LIBRARY_CATALOG_COLOR', path: `${path}#defaultColor`, message: 'defaultColor 与 manifest 不一致' });
    if (entry.packagingOf !== model.packagingOf) issues.push({ code: 'CLAY_LIBRARY_CATALOG_PACKAGING', path: `${path}#packagingOf`, message: 'packagingOf 与 manifest 不一致' });
    if (!Number.isFinite(entry.sortOrder)) issues.push({ code: 'CLAY_LIBRARY_CATALOG_SORT', path: `${path}#sortOrder`, message: 'sortOrder 必须是数字' });
    if (typeof entry.catalogVisible !== 'boolean') issues.push({ code: 'CLAY_LIBRARY_CATALOG_VISIBLE', path: `${path}#catalogVisible`, message: 'catalogVisible 必须是布尔值' });
    issues.push(...licenseIssues(entry.license, path));
  });
  for (const model of models) {
    if (!seenModels.has(model.modelId)) issues.push({ code: 'CLAY_LIBRARY_CATALOG_MISSING', path: 'system/catalog-entries.json', message: `缺少 model 的目录条目：${model.modelId}` });
  }
  const placeholder = content.entries.find((entry) => entry.modelId === 'system.placeholder');
  if (placeholder !== undefined && placeholder.catalogVisible !== false) {
    issues.push({ code: 'CLAY_LIBRARY_CATALOG_PLACEHOLDER', path: 'system/catalog-entries.json', message: 'system.placeholder 必须 catalogVisible=false（UI 不推荐）' });
  }
  return issues;
}
