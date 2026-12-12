/**
 * Clay Library 内容加载器与 canonical 形状注册表。
 *
 * 职责：定位 package 根目录，读取 `recipes/<shape>.tsx` 源文本、`cues/<shape>.json`、
 * 根 `shapes.json` 与构建产物 `dist/library.manifest.json`/`dist/ir/*.json`；
 * 提供 21 个 canonical shape 的默认尺寸/颜色/尺寸区间与 recipeVersion。
 *
 * 约束：只读文件系统；不执行 recipe（执行由 clay-compiler 沙箱负责）；
 * 不依赖 three/React；recipe 源文本只在本包内传给编译器，不对外导出到客户端。
 *
 * 权威文档：`docs/progress/ai-clay-codegen/implementation/05-content-library.md`。
 *
 * @packageDocumentation
 */

import { readFile, readdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import type {
  CatalogEntriesFile,
  LibraryManifest,
  PackagingVariantsFile,
  ShapeCue,
  ShapeRegistry,
  SystemModelsFile,
} from './manifest.js';

/** package 根目录（`src/` 与 `dist/` 的上两级均正确）。 */
export const PACKAGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** 21 个 canonical 形状（硬切基线；与 `apps/web/src/three/parametricItems.tsx` 形状名一一对应）。 */
export const CANONICAL_SHAPES = Object.freeze([
  'box',
  'basket',
  'jar',
  'bottle',
  'can',
  'thermos',
  'dish',
  'book',
  'books',
  'folder',
  'bag',
  'clothes',
  'hangerShirt',
  'shoe',
  'camera',
  'headlamp',
  'battery',
  'toy',
  'tool',
  'passport',
  'plant',
] as const);

/** canonical 形状名联合类型。 */
export type CanonicalShape = (typeof CANONICAL_SHAPES)[number];

/** 构建用默认尺寸（cm；= `DEFAULT_ITEM_SIZE[shape] × 10`，clothes 取黄金对照 24×12×20）。 */
export const DEFAULT_DIMS_CM: Readonly<Record<CanonicalShape, readonly [number, number, number]>> = Object.freeze({
  box: [32, 20, 24],
  basket: [32, 18, 24],
  jar: [12, 16, 12],
  bottle: [10, 26, 10],
  can: [8, 12, 8],
  thermos: [9, 24, 9],
  dish: [26, 9, 26],
  book: [18, 24, 5],
  books: [22, 16, 16],
  folder: [22, 15, 5],
  bag: [20, 22, 10],
  clothes: [24, 12, 20],
  hangerShirt: [20, 42, 8],
  shoe: [26, 10, 11],
  camera: [18, 12, 11],
  headlamp: [16, 10, 9],
  battery: [14, 8, 7],
  toy: [22, 12, 12],
  tool: [8, 22, 7],
  passport: [16, 9, 5],
  plant: [15, 20, 15],
});

/** 编译默认主色（暖奶油 clay；物品实例颜色覆盖在绑定层）。 */
export const DEFAULT_COLOR = '#D8C7B2';

/** 各 canonical recipe 的语义版本（内容变更时 +1，并同步清单）。 */
export const RECIPE_VERSION = 1 as const;

/** 编译默认 seed（canonical 黄金配方不使用 seed 分支；固定 1 保证确定性）。 */
export const DEFAULT_SEED = 1 as const;

/** 尺寸可变区间：默认尺寸的 50%–200%（与物品实例缩放 60%–170% 叠加后仍覆盖商品尺寸跨度）。 */
export function sizeRangeCm(dims: readonly [number, number, number]): {
  readonly min: readonly [number, number, number];
  readonly max: readonly [number, number, number];
} {
  const round1 = (value: number): number => Math.round(value * 10) / 10;
  return {
    min: [round1(dims[0] * 0.5), round1(dims[1] * 0.5), round1(dims[2] * 0.5)],
    max: [round1(dims[0] * 2), round1(dims[1] * 2), round1(dims[2] * 2)],
  };
}

/** 读取 UTF-8 文本；失败时抛出带路径的显式错误（构建 fail-closed）。 */
async function readText(path: string): Promise<string> {
  try {
    return await readFile(path, 'utf8');
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`读取失败：${path}（${message}）`);
  }
}

/** 读取并解析 JSON（不允许注释/尾逗号；内容文件必须是严格 JSON）。 */
export async function readJson<T>(path: string): Promise<T> {
  const text = await readText(path);
  try {
    return JSON.parse(text) as T;
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`JSON 解析失败：${path}（${message}）`);
  }
}

/** recipe 文件相对路径。 */
export function recipePath(shape: string): string {
  return resolve(PACKAGE_ROOT, 'recipes', `${shape}.tsx`);
}

/** cue 文件相对路径。 */
export function cuePath(shape: string): string {
  return resolve(PACKAGE_ROOT, 'cues', `${shape}.json`);
}

/** 读取单个 shape 的 recipe 源文本（供 clay-compiler 编译；不执行）。 */
export async function loadRecipeSource(shape: string): Promise<string> {
  return readText(recipePath(shape));
}

/** 读取全部 canonical recipe 源文本（shape → source，按 {@link CANONICAL_SHAPES} 顺序）。 */
export async function loadRecipeSources(): Promise<ReadonlyMap<CanonicalShape, string>> {
  const entries = await Promise.all(
    CANONICAL_SHAPES.map(async (shape) => [shape, await loadRecipeSource(shape)] as const),
  );
  return new Map(entries);
}

/** 列出 `recipes/` 下的 `.tsx` 文件名（不含扩展名），用于构建校验无孤儿/缺失。 */
export async function listRecipeFiles(): Promise<readonly string[]> {
  const names = await readdir(resolve(PACKAGE_ROOT, 'recipes'));
  return names.filter((name) => name.endsWith('.tsx')).map((name) => name.slice(0, -4)).sort();
}

/** 读取单个 shape 的 cue。 */
export async function loadCue(shape: string): Promise<ShapeCue> {
  return readJson<ShapeCue>(cuePath(shape));
}

/** 读取全部 canonical cue（shape → cue）。 */
export async function loadCues(): Promise<ReadonlyMap<string, ShapeCue>> {
  const entries = await Promise.all(
    CANONICAL_SHAPES.map(async (shape) => [shape, await loadCue(shape)] as const),
  );
  return new Map(entries);
}

/** 读取 `shapes.json` 登记的全部 cue（canonical + 扩展 shape，按 registry 键序）。 */
export async function loadAllCues(): Promise<ReadonlyMap<string, ShapeCue>> {
  const registry = await loadShapeRegistry();
  const entries = await Promise.all(
    Object.keys(registry.shapes).map(async (shape) => [shape, await loadCue(shape)] as const),
  );
  return new Map(entries);
}

/** 读取包根 `shapes.json`。 */
export async function loadShapeRegistry(): Promise<ShapeRegistry> {
  return readJson<ShapeRegistry>(resolve(PACKAGE_ROOT, 'shapes.json'));
}

/** 读取构建产物清单 `dist/library.manifest.json`。 */
export async function loadManifest(): Promise<LibraryManifest> {
  return readJson<LibraryManifest>(resolve(PACKAGE_ROOT, 'dist', 'library.manifest.json'));
}

/** 读取某 model 的构建期 IR（`dist/ir/<modelId>.json`）。 */
export async function loadIR(modelId: string): Promise<unknown> {
  return readJson<unknown>(resolve(PACKAGE_ROOT, 'dist', 'ir', `${modelId}.json`));
}

/** 读取 package.json 的版本号（清单 libraryVersion 的前缀）。 */
export async function loadPackageVersion(): Promise<string> {
  const pkg = await readJson<{ version?: unknown }>(resolve(PACKAGE_ROOT, 'package.json'));
  if (typeof pkg.version !== 'string' || pkg.version.length === 0) {
    throw new Error('package.json 缺少 version（libraryVersion 需要 semver 前缀）');
  }
  return pkg.version;
}

/* ------------------------------------------------------------------ */
/* 系统模型与目录内容（system/ 目录；seed 基线 24 + 包装变体独立计数）         */
/* ------------------------------------------------------------------ */

/** `system/` 内容目录。 */
export const SYSTEM_DIR = resolve(PACKAGE_ROOT, 'system');

/** 读取 `system/system-models.json`（3 个系统模型声明）。 */
export async function loadSystemModels(): Promise<SystemModelsFile> {
  return readJson<SystemModelsFile>(resolve(SYSTEM_DIR, 'system-models.json'));
}

/** 读取 `system/packaging-variants.json`（包装变体声明；独立 model/entry）。 */
export async function loadPackagingVariants(): Promise<PackagingVariantsFile> {
  return readJson<PackagingVariantsFile>(resolve(SYSTEM_DIR, 'packaging-variants.json'));
}

/** 读取 `system/catalog-entries.json`（24 条基线 + 包装变体条目）。 */
export async function loadCatalogEntries(): Promise<CatalogEntriesFile> {
  return readJson<CatalogEntriesFile>(resolve(SYSTEM_DIR, 'catalog-entries.json'));
}
