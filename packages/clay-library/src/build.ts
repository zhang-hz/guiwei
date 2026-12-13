/**
 * Clay Library 构建器（`clay library build` 的实现）。
 *
 * 职责：读取 21 个 canonical recipe、3 个系统模型（`system/system-models.json`）与
 * 包装变体（`system/packaging-variants.json`），逐条调用 `@guiwei/clay-compiler` 沙箱编译
 * （双跑确定性由编译器保证），校验内容 schema 与目录条目一致性，产出
 * `dist/library.manifest.json` 与 `dist/ir/<modelId>.json`；`libraryVersion` 由
 * package 版本 + manifestHash 计算（`<semver>-<buildHash12>`）。
 *
 * 约束：构建 fail-closed（任一 recipe 编译失败/内容校验失败即整体失败，不写半成品）；
 * 构建确定性（同一输入两次构建 manifest 字节一致，时间戳/机器信息不进入内容哈希）；
 * 不在本包内执行 recipe（执行只发生在编译器沙箱子进程）。
 *
 * 权威文档：`docs/progress/ai-clay-codegen/implementation/05-content-library.md` §5–§7；
 * 系统模型/目录条目语义见 full-design 03 §6/§7 与 implementation 02 §3.1 DDL。
 *
 * @packageDocumentation
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import { CLAY_KIT_VERSION } from '@guiwei/clay-kit';

import {
  CUE_VERSION,
  canonicalJSON,
  computeManifestHash,
  makeLibraryVersion,
  validateCatalogEntries,
  validateCue,
  validatePackagingVariants,
  validateShapeRegistry,
  validateSystemModels,
  type ContentIssue,
  type LibraryManifest,
  type LibraryModelEntry,
  type LibraryModelRole,
  type LibraryVersionVector,
  type LibraryModelStats,
  type ShapeCue,
} from './manifest.js';
import {
  CANONICAL_SHAPES,
  DEFAULT_COLOR,
  DEFAULT_DIMS_CM,
  DEFAULT_SEED,
  PACKAGE_ROOT,
  RECIPE_VERSION,
  loadCatalogEntries,
  loadAllCues,
  loadPackageVersion,
  loadPackagingVariants,
  loadRecipeSource,
  loadRecipeSources,
  loadShapeRegistry,
  loadSystemModels,
  listRecipeFiles,
  sizeRangeCm,
} from './recipes.js';

/** 编译器 issue 的最小子集（与 `@guiwei/clay-compiler` 的 ClayIssue 对齐）。 */
interface CompileIssueLike {
  readonly severity: 'error' | 'warning' | 'info';
  readonly code: string;
  readonly path: string;
  readonly message: string;
  readonly hint?: string;
}

/** 编译统计子集（与 `ClayCompileStats` 对齐）。 */
interface CompileStatsLike {
  readonly nodes: number;
  readonly parts: number;
  readonly triangles: number;
  readonly bbox: { readonly min: readonly [number, number, number]; readonly max: readonly [number, number, number]; readonly size: readonly [number, number, number] };
}

/** 编译结果子集（与 `CompileResult` 对齐；本包只消费公开字段）。 */
interface CompileResultLike {
  readonly ok: boolean;
  readonly stage: string;
  readonly issues: readonly CompileIssueLike[];
  readonly ir?: unknown;
  readonly irJson?: string;
  readonly sourceHash?: string;
  readonly irHash?: string;
  readonly stats?: CompileStatsLike;
  readonly versions?: { readonly kitVersion?: string; readonly irVersion?: number; readonly compilerVersion?: string; readonly sandboxVersion?: string };
}

/** 编译器输入子集（与 `CompileInput` 对齐）。 */
interface CompileInputLike {
  readonly source: string;
  readonly color?: string;
  readonly size?: readonly [number, number, number];
  readonly seed?: number;
}

/** 编译函数签名（支持 compileRecipe / compile 两种导出名；编译器不接收 cue/类别选项）。 */
export type CompileFn = (input: CompileInputLike) => Promise<CompileResultLike> | CompileResultLike;

/** 版本常量兜底值（与 00-index §3 契约一致；实际以编译器结果 versions 为准）。 */
const FALLBACK_VERSIONS: LibraryVersionVector = {
  kitVersion: CLAY_KIT_VERSION,
  irVersion: 2,
  compilerVersion: 'clay-compiler/2',
  sandboxVersion: 'clay-sandbox/node24-vm/1',
  presetVersion: 'clay-preset/1',
  viewSetVersion: 'viewset/3',
  cuesVersion: CUE_VERSION,
};

/** 构建选项。 */
export interface BuildLibraryOptions {
  /** 注入编译函数（测试用）；缺省动态加载 `@guiwei/clay-compiler`。 */
  readonly compile?: CompileFn;
  /** 是否写 `dist/` 产物；测试确定性时可设 false。 */
  readonly write?: boolean;
  /** 输出目录；缺省 `PACKAGE_ROOT/dist`。 */
  readonly outputDir?: string;
  /** 是否跳过 `recipes/` 目录孤儿文件检查；缺省 false。 */
  readonly allowExtraRecipes?: boolean;
}

/** 一次编译的模型规格（canonical / system / packaging 共用）。 */
interface ModelSpec {
  readonly modelId: string;
  readonly shape: string;
  /** recipe 文件名（不含 `.tsx`）。 */
  readonly recipe: string;
  readonly source: string;
  readonly displayName: string;
  readonly categoryHints: readonly string[];
  readonly dims: readonly [number, number, number];
  readonly color: string;
  readonly role: LibraryModelRole;
  readonly packagingOf: string | null;
  readonly cue: ShapeCue;
}

/** 单个模型的编译结果。 */
interface CompiledModel {
  readonly entry: LibraryModelEntry;
  readonly irJson: string;
}

/** 动态解析编译器导出（`compile` 优先，其次 `compileRecipe`）。 */
async function resolveCompiler(): Promise<CompileFn> {
  const moduleName = '@guiwei/clay-compiler';
  const loaded = (await import(moduleName)) as unknown as Record<string, unknown>;
  const candidate = loaded['compile'] ?? loaded['compileRecipe'];
  if (typeof candidate !== 'function') {
    throw new Error(`${moduleName} 未导出 compile/compileRecipe（I1 基础包未完成？）；无法构建 Clay Library`);
  }
  return candidate as CompileFn;
}

/** 把构建问题聚合为可读错误（fail-closed，一次性列出全部问题）。 */
function raiseIssues(issues: readonly ContentIssue[]): never {
  const lines = issues.map((issue) => `- [${issue.code}] ${issue.path}: ${issue.message}`);
  throw new Error(`Clay Library 内容校验失败（${issues.length} 项）：\n${lines.join('\n')}`);
}

/** 校验 root 文件布局（canonical + 系统模型 recipe 一一对应，无缺失/无孤儿）。 */
async function validateFileLayout(expectedRecipeNames: readonly string[]): Promise<void> {
  const files = await listRecipeFiles();
  const expected = [...expectedRecipeNames].sort();
  const missing = expected.filter((name) => !files.includes(name));
  const extra = files.filter((name) => !expected.includes(name));
  if (missing.length > 0 || extra.length > 0) {
    const parts: string[] = [];
    if (missing.length > 0) parts.push(`缺少 recipe：${missing.join(', ')}`);
    if (extra.length > 0) parts.push(`存在未登记 recipe：${extra.join(', ')}`);
    throw new Error(`recipes/ 布局校验失败：${parts.join('；')}`);
  }
}

/** 校验 cue 集合（registry 中每个 shape 的 cue 结构 + fewShotRefs 引用完整性）。 */
async function validateCues(cues: ReadonlyMap<string, ShapeCue>, shapes: readonly string[]): Promise<void> {
  const issues: ContentIssue[] = [];
  for (const shape of shapes) {
    const cue = cues.get(shape);
    if (cue === undefined) {
      issues.push({ code: 'CLAY_LIBRARY_CUE_MISSING', path: `cues/${shape}.json`, message: '缺少 cue 文件' });
      continue;
    }
    issues.push(...validateCue(cue, shape));
  }
  if (issues.length > 0) raiseIssues(issues);
}

/** 把编译器结果转成清单统计（字段缺失即视为构建失败）。 */
function toStats(label: string, stats: CompileStatsLike | undefined): LibraryModelStats {
  if (stats === undefined) {
    throw new Error(`recipe「${label}」编译成功但缺少 stats（编译器契约不完整）`);
  }
  return {
    nodes: stats.nodes,
    parts: stats.parts,
    triangles: stats.triangles,
    bboxCm: stats.bbox.size,
  };
}

/** 计算版本向量（以编译器输出为准，缺失字段用契约兜底值）。 */
function toVersions(result: CompileResultLike): LibraryVersionVector {
  const versions = result.versions;
  return {
    kitVersion: versions?.kitVersion ?? FALLBACK_VERSIONS.kitVersion,
    irVersion: versions?.irVersion ?? FALLBACK_VERSIONS.irVersion,
    compilerVersion: versions?.compilerVersion ?? FALLBACK_VERSIONS.compilerVersion,
    sandboxVersion: versions?.sandboxVersion ?? FALLBACK_VERSIONS.sandboxVersion,
    presetVersion: FALLBACK_VERSIONS.presetVersion,
    viewSetVersion: FALLBACK_VERSIONS.viewSetVersion,
    cuesVersion: CUE_VERSION,
  };
}

/** 编译单个模型（canonical/system/packaging）；失败带 modelId/issue 明细抛出。 */
async function compileModel(spec: ModelSpec, compile: CompileFn): Promise<CompiledModel> {
  const result = await compile({
    source: spec.source,
    color: spec.color,
    size: spec.dims,
    seed: DEFAULT_SEED,
  });
  const errors = result.issues.filter((issue) => issue.severity === 'error');
  if (!result.ok || errors.length > 0) {
    const lines = errors.map((issue) => `[${issue.code}] ${issue.path}: ${issue.message}${issue.hint === undefined ? '' : `（${issue.hint}）`}`);
    throw new Error(`model「${spec.modelId}」编译失败（stage=${result.stage}）：\n${lines.join('\n')}`);
  }
  if (result.irHash === undefined || result.sourceHash === undefined) {
    throw new Error(`model「${spec.modelId}」编译成功但缺少 sourceHash/irHash（编译器契约不完整）`);
  }
  if (result.irJson === undefined && result.ir === undefined) {
    throw new Error(`model「${spec.modelId}」编译成功但缺少 ir/irJson（编译器契约不完整）`);
  }
  const irJson = result.irJson ?? canonicalJSON(result.ir);
  return {
    entry: {
      modelId: spec.modelId,
      shape: spec.shape,
      family: spec.cue.family,
      role: spec.role,
      packagingOf: spec.packagingOf,
      recipe: `recipes/${spec.recipe}.tsx`,
      recipeVersion: RECIPE_VERSION,
      displayName: spec.displayName,
      categoryHints: spec.categoryHints,
      defaultDimsCm: spec.dims,
      defaultColor: spec.color,
      sizeRangeCm: sizeRangeCm(spec.dims),
      cue: `cues/${spec.shape}.json`,
      cueVersion: spec.cue.cueVersion,
      requiredCues: spec.cue.requiredCues,
      sourceHash: result.sourceHash,
      irHash: result.irHash,
      ir: `dist/ir/${spec.modelId}.json`,
      golden: null,
      goldenStatus: 'pending',
      stats: toStats(spec.modelId, result.stats),
      versions: toVersions(result),
    },
    irJson: `${canonicalJSON(JSON.parse(irJson) as unknown)}\n`,
  };
}

/**
 * 构建 Clay Library（21 canonical + 3 系统模型 + 包装变体）。
 *
 * @param options 构建选项（编译器注入/是否写盘/输出目录）。
 * @returns 写完的清单对象；`options.write !== false` 时同时写入 `dist/`。
 * @throws {Error} 文件布局、cue/system/catalog schema、编译或一致性校验失败时抛出（fail-closed）。
 */
export async function buildLibrary(options: BuildLibraryOptions = {}): Promise<LibraryManifest> {
  const write = options.write !== false;
  const compile = options.compile ?? (await resolveCompiler());
  const outputDir = options.outputDir ?? resolve(PACKAGE_ROOT, 'dist');

  const registry = await loadShapeRegistry();
  const registryShapes = Object.keys(registry.shapes);
  const cues = await loadAllCues();
  const systemModelsFile = await loadSystemModels();
  const packagingFile = await loadPackagingVariants();
  const catalogFile = await loadCatalogEntries();

  const contentIssues: ContentIssue[] = [
    ...validateShapeRegistry(registry, cues, CANONICAL_SHAPES),
    ...validateSystemModels(systemModelsFile, registryShapes),
  ];
  if (contentIssues.length > 0) raiseIssues(contentIssues);
  await validateCues(cues, registryShapes);

  const baseModelIds = [
    ...CANONICAL_SHAPES.map((shape) => `shape.${shape}`),
    ...systemModelsFile.models.map((model) => model.modelId),
  ];
  const packagingIssues = validatePackagingVariants(packagingFile, baseModelIds, registryShapes);
  if (packagingIssues.length > 0) raiseIssues(packagingIssues);

  const expectedRecipes = [
    ...CANONICAL_SHAPES,
    ...systemModelsFile.models.map((model) => model.recipe),
  ];
  for (const variant of packagingFile.variants) {
    if (!expectedRecipes.includes(variant.recipe)) {
      throw new Error(`包装变体「${variant.modelId}」复用未登记的 recipe：recipes/${variant.recipe}.tsx`);
    }
  }
  if (options.allowExtraRecipes !== true) {
    await validateFileLayout(expectedRecipes);
  }

  const canonicalSources = await loadRecipeSources();
  const recipeSourceCache = new Map<string, string>();
  const loadSource = async (recipe: string): Promise<string> => {
    const cached = recipeSourceCache.get(recipe);
    if (cached !== undefined) return cached;
    const source = await loadRecipeSource(recipe);
    recipeSourceCache.set(recipe, source);
    return source;
  };

  const compiledModels: LibraryModelEntry[] = [];
  const compiledPackaging: LibraryModelEntry[] = [];
  const irJsons = new Map<string, string>();
  const push = (list: LibraryModelEntry[], compiled: CompiledModel): void => {
    list.push(compiled.entry);
    irJsons.set(compiled.entry.modelId, compiled.irJson);
  };

  // ① 21 canonical（displayName/categoryHints 取 cue；默认色/尺寸取 registry 常量）
  for (const shape of CANONICAL_SHAPES) {
    const source = canonicalSources.get(shape);
    const cue = cues.get(shape);
    if (source === undefined || cue === undefined) {
      throw new Error(`内部错误：shape「${shape}」缺少 source/cue`);
    }
    const compiled = await compileModel(
      {
        modelId: `shape.${shape}`,
        shape,
        recipe: shape,
        source,
        displayName: cue.displayName,
        categoryHints: cue.categoryHints,
        dims: DEFAULT_DIMS_CM[shape as keyof typeof DEFAULT_DIMS_CM],
        color: DEFAULT_COLOR,
        role: 'canonical',
        packagingOf: null,
        cue,
      },
      compile,
    );
    push(compiledModels, compiled);
  }

  // ② 3 个系统模型（system/*.json 声明；recipe 复用 canonical 形状的 cue 门禁）
  for (const model of systemModelsFile.models) {
    const cue = cues.get(model.shape);
    if (cue === undefined) throw new Error(`系统模型「${model.modelId}」的 shape 缺少 cue：${model.shape}`);
    const compiled = await compileModel(
      {
        modelId: model.modelId,
        shape: model.shape,
        recipe: model.recipe,
        source: await loadSource(model.recipe),
        displayName: model.displayName,
        categoryHints: model.categoryHints,
        dims: model.defaultDimsCm,
        color: model.defaultColor,
        role: 'system',
        packagingOf: null,
        cue,
      },
      compile,
    );
    push(compiledModels, compiled);
  }

  // ③ 包装变体（独立 model/entry；复用主 model 的 recipe 与形状 cue，编译参数取变体声明）
  for (const variant of packagingFile.variants) {
    const cue = cues.get(variant.shape);
    if (cue === undefined) throw new Error(`包装变体「${variant.modelId}」的 shape 缺少 cue：${variant.shape}`);
    const compiled = await compileModel(
      {
        modelId: variant.modelId,
        shape: variant.shape,
        recipe: variant.recipe,
        source: await loadSource(variant.recipe),
        displayName: variant.displayName,
        categoryHints: variant.categoryHints,
        dims: variant.defaultDimsCm,
        color: variant.defaultColor,
        role: 'packaging',
        packagingOf: variant.packagingOf,
        cue,
      },
      compile,
    );
    push(compiledPackaging, compiled);
  }

  const packageVersion = await loadPackageVersion();
  const allEntries = [...compiledModels, ...compiledPackaging];
  const firstVersions = allEntries[0]?.versions ?? FALLBACK_VERSIONS;
  const sharedVersions: LibraryVersionVector = {
    kitVersion: firstVersions.kitVersion,
    irVersion: firstVersions.irVersion,
    compilerVersion: firstVersions.compilerVersion,
    sandboxVersion: firstVersions.sandboxVersion,
    presetVersion: firstVersions.presetVersion,
    viewSetVersion: firstVersions.viewSetVersion,
    cuesVersion: CUE_VERSION,
  };
  for (const model of allEntries) {
    if (canonicalJSON(model.versions) !== canonicalJSON(sharedVersions)) {
      throw new Error(`model「${model.modelId}」的版本向量与其它模型不一致（构建环境混用编译器/kit）`);
    }
  }

  const content = {
    format: 'guiwei.clay.library-manifest' as const,
    version: 1 as const,
    packageVersion,
    versions: sharedVersions,
    shapes: CANONICAL_SHAPES.map((shape) => {
      const entry = registry.shapes[shape];
      if (entry === undefined) throw new Error(`shapes.json 缺少 shape：${shape}`);
      return { shape, family: entry.family, requiredCues: entry.requiredCues, cue: entry.cue };
    }),
    models: compiledModels,
    packagingModels: compiledPackaging,
  };
  const manifestHash = computeManifestHash(content);
  const buildHash = manifestHash.slice(0, 12);
  const libraryVersion = makeLibraryVersion(packageVersion, manifestHash);

  // 增量构建：源内容身份未变（manifestHash 相同）时保留已回填的 golden 状态，
  // 避免 `build:library` 把已生成的黄金基线重置为 pending。内容变化则自动回落到 pending
  // （旧 golden 必须重渲，不能静默沿用）。
  let models = content.models;
  let packagingModels = content.packagingModels;
  let goldenManifestHash: string | null = null;
  const previousManifestPath = resolve(outputDir, 'library.manifest.json');
  try {
    const previous = JSON.parse(await readFile(previousManifestPath, 'utf8')) as LibraryManifest;
    if (previous.manifestHash === manifestHash && typeof previous.goldenManifestHash === 'string') {
      const goldenByModel = new Map(
        [...(previous.models ?? []), ...(previous.packagingModels ?? [])].map((model) => [model.modelId, model] as const),
      );
      const restore = (model: LibraryModelEntry): LibraryModelEntry => {
        const old = goldenByModel.get(model.modelId);
        if (old === undefined || old.irHash !== model.irHash || old.goldenStatus !== 'ready' || old.golden === null) {
          return model;
        }
        return { ...model, golden: old.golden, goldenStatus: 'ready' };
      };
      models = content.models.map(restore);
      packagingModels = content.packagingModels.map(restore);
      goldenManifestHash = previous.goldenManifestHash;
    }
  } catch {
    // 无历史 manifest / 不可读：按 pending 处理（首次构建的正常路径）。
  }

  const manifest: LibraryManifest = {
    ...content,
    models,
    packagingModels,
    libraryVersion,
    buildHash,
    manifestHash,
    goldenManifestHash,
  };

  // 目录条目必须与 manifest 1:1（fail-closed；seed 脚本只消费通过校验的内容）
  const catalogIssues = validateCatalogEntries(catalogFile, manifest);
  if (catalogIssues.length > 0) raiseIssues(catalogIssues);

  if (write) {
    const irDir = resolve(outputDir, 'ir');
    await mkdir(irDir, { recursive: true });
    for (const [modelId, irJson] of irJsons) {
      await writeFile(resolve(irDir, `${modelId}.json`), irJson, 'utf8');
    }
    await writeFile(resolve(outputDir, 'library.manifest.json'), `${canonicalJSON(manifest)}\n`, 'utf8');
  }
  return manifest;
}

/* ------------------------------------------------------------------ */
/* CLI 入口（`node dist/build.js`：tsc 产物路径；"build:library" script） */
/* ------------------------------------------------------------------ */

/** 判断当前模块是否作为 CLI 入口被执行（ESM）。 */
function isMainModule(): boolean {
  const entry = process.argv[1];
  if (entry === undefined) return false;
  try {
    return import.meta.url === pathToFileURL(entry).href;
  } catch {
    return false;
  }
}

if (isMainModule()) {
  buildLibrary()
    .then((manifest) => {
      console.log(
        `[clay-library] build ok: libraryVersion=${manifest.libraryVersion} models=${manifest.models.length} packagingModels=${manifest.packagingModels.length} manifestHash=${manifest.manifestHash.slice(0, 12)}`,
      );
      for (const model of [...manifest.models, ...manifest.packagingModels]) {
        console.log(
          `  - ${model.modelId} role=${model.role} irHash=${model.irHash.slice(0, 12)} nodes=${model.stats.nodes} parts=${model.stats.parts} triangles=${model.stats.triangles}`,
        );
      }
    })
    .catch((error: unknown) => {
      console.error(`[clay-library] build failed: ${error instanceof Error ? error.message : String(error)}`);
      process.exitCode = 1;
    });
}
