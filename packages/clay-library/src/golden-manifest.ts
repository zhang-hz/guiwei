/**
 * 黄金基线清单回填（`clay library build:golden-manifest`）。
 *
 * 职责：读取 `dist/library.manifest.json` 与 `golden/manifest.json`（由 `scripts/clay/render-golden.mjs`
 * 渲染生成），校验每个模型的 irHash/版本/视图文件 sha256 与尺寸，把 golden 资产就绪状态
 * 回填到 library manifest（`golden` 路径 + `goldenStatus=ready` + 顶层 `goldenManifestHash`）。
 *
 * 设计要点（与 implementation/05 §5.5/§6.4 对齐并补充 golden 资产分离）：
 * - `manifestHash`/`libraryVersion` 只表达**源内容身份**：计算时把 golden 字段归一为
 *   `golden=null, goldenStatus='pending'`（见 `computeManifestHash`），因此补渲/更新黄金基线
 *   **不会**改变 libraryVersion，无需重新 seed/发布系统快照。
 * - 黄金资产身份单独用 `goldenManifestHash`（聚合清单 `golden/manifest.json` 内容哈希）表达；
 *   图片文件 sha256/尺寸/版本向量都在该清单与每模型清单中可审计。
 * - fail-closed：golden 清单缺失/过期（irHash、libraryVersion、manifestHash 不一致）、
 *   视图文件缺失/哈希不符/尺寸不符、版本向量混用 → 抛错，不写半成品。
 *
 * 权威文档：`docs/progress/ai-clay-codegen/implementation/05-content-library.md` §5.5/§6.4、
 * `implementation/04-render-and-client.md`（golden 阈值）、full-design 03 §6.4。
 *
 * @packageDocumentation
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import {
  GOLDEN_MANIFEST_FORMAT,
  GOLDEN_MANIFEST_VERSION,
  canonicalJSON,
  computeManifestHash,
  type ContentIssue,
  type GoldenManifest,
  type GoldenModelManifest,
  type GoldenViewRecord,
  type LibraryManifest,
  type LibraryModelEntry,
} from './manifest.js';
import { PACKAGE_ROOT } from './recipes.js';

/** 黄金基线相对包根目录。 */
export const GOLDEN_DIR = resolve(PACKAGE_ROOT, 'golden');
/** library manifest 默认路径。 */
const DEFAULT_MANIFEST_PATH = resolve(PACKAGE_ROOT, 'dist', 'library.manifest.json');

/** 回填构建选项。 */
export interface BuildGoldenManifestOptions {
  /** library manifest 路径（读+写）；缺省 `dist/library.manifest.json`。 */
  readonly manifestPath?: string;
  /** 黄金基线目录；缺省 `packages/clay-library/golden`。 */
  readonly goldenDir?: string;
  /** 是否写回 manifest；测试可设 false。 */
  readonly write?: boolean;
  /** 是否允许 golden 清单与当前 manifest 版本不一致（仅诊断；缺省 false）。 */
  readonly allowStale?: boolean;
}

/** 回填结果。 */
export interface BuildGoldenManifestResult {
  readonly manifest: LibraryManifest;
  readonly ready: number;
  readonly pending: number;
  readonly goldenManifestHash: string;
}

/** 单文件 sha256。 */
async function sha256File(path: string): Promise<string> {
  return createHash('sha256').update(await readFile(path)).digest('hex');
}

/** 读取 JSON（失败带路径）。 */
async function readJsonFile<T>(path: string): Promise<T> {
  try {
    return JSON.parse(await readFile(path, 'utf8')) as T;
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`读取/解析失败：${path}（${message}）`);
  }
}

/** 校验聚合清单自身（format/version/goldenManifestHash 可复算）。 */
function validateGoldenHeader(golden: GoldenManifest): ContentIssue[] {
  const issues: ContentIssue[] = [];
  if (golden.format !== GOLDEN_MANIFEST_FORMAT) {
    issues.push({ code: 'CLAY_GOLDEN_FORMAT', path: 'golden/manifest.json#format', message: `format 必须为 ${GOLDEN_MANIFEST_FORMAT}` });
  }
  if (golden.version !== GOLDEN_MANIFEST_VERSION) {
    issues.push({ code: 'CLAY_GOLDEN_VERSION', path: 'golden/manifest.json#version', message: `version 必须为 ${GOLDEN_MANIFEST_VERSION}` });
  }
  const { goldenManifestHash, ...rest } = golden;
  const expected = createHash('sha256').update(canonicalJSON(rest), 'utf8').digest('hex');
  if (goldenManifestHash !== expected) {
    issues.push({ code: 'CLAY_GOLDEN_HASH', path: 'golden/manifest.json#goldenManifestHash', message: 'goldenManifestHash 与内容不一致' });
  }
  if (!Array.isArray(golden.models) || golden.models.length === 0) {
    issues.push({ code: 'CLAY_GOLDEN_MODELS', path: 'golden/manifest.json#models', message: 'models 不能为空' });
  }
  return issues;
}

/** 校验一个模型的视图记录（文件存在/哈希/尺寸/字节数）。 */
async function validateViews(
  modelDir: string,
  goldenModel: GoldenModelManifest,
): Promise<ContentIssue[]> {
  const issues: ContentIssue[] = [];
  const expectedViews = ['hero', 'thumb', 'front', 'right', 'back', 'left'] as const;
  const views = goldenModel.views ?? {};
  for (const view of expectedViews) {
    const record: GoldenViewRecord | undefined = views[view];
    if (record === undefined) {
      issues.push({ code: 'CLAY_GOLDEN_VIEW_MISSING', path: `golden/${goldenModel.modelId}/manifest.json#views.${view}`, message: '缺少视图记录' });
      continue;
    }
    const filePath = resolve(modelDir, record.file);
    const expectedSize = view === 'thumb' ? 512 : 1024;
    if (record.width !== expectedSize || record.height !== expectedSize) {
      issues.push({ code: 'CLAY_GOLDEN_VIEW_SIZE', path: `golden/${goldenModel.modelId}#${view}`, message: `尺寸必须为 ${expectedSize}²（实际 ${record.width}×${record.height}）` });
    }
    if (!existsSync(filePath)) {
      issues.push({ code: 'CLAY_GOLDEN_VIEW_FILE', path: `golden/${goldenModel.modelId}/${record.file}`, message: '视图文件不存在' });
      continue;
    }
    const actualHash = await sha256File(filePath);
    if (actualHash !== record.sha256) {
      issues.push({ code: 'CLAY_GOLDEN_VIEW_HASH', path: `golden/${goldenModel.modelId}/${record.file}`, message: `sha256 不一致（清单 ${record.sha256.slice(0, 12)}… 实际 ${actualHash.slice(0, 12)}…）` });
    }
  }
  return issues;
}

/** 校验模型级清单文件存在且与聚合记录一致。 */
async function validateModelManifest(modelDir: string, goldenModel: GoldenModelManifest): Promise<ContentIssue[]> {
  const path = resolve(modelDir, 'manifest.json');
  if (!existsSync(path)) {
    return [{ code: 'CLAY_GOLDEN_MODEL_MANIFEST', path: `golden/${goldenModel.modelId}/manifest.json`, message: '缺少模型级 manifest.json' }];
  }
  try {
    const parsed = await readJsonFile<GoldenModelManifest>(path);
    if (parsed.modelId !== goldenModel.modelId || parsed.irHash !== goldenModel.irHash) {
      return [{ code: 'CLAY_GOLDEN_MODEL_MANIFEST', path: `golden/${goldenModel.modelId}/manifest.json`, message: '模型级 manifest 与聚合清单不一致' }];
    }
  } catch (error: unknown) {
    return [{ code: 'CLAY_GOLDEN_MODEL_MANIFEST', path: `golden/${goldenModel.modelId}/manifest.json`, message: error instanceof Error ? error.message : String(error) }];
  }
  return [];
}

/**
 * 把 `golden/manifest.json` 回填到 library manifest。
 *
 * @param options 路径与写盘选项。
 * @returns 回填后的 manifest 与 ready/pending 统计。
 * @throws {Error} golden 清单缺失/过期、视图文件/哈希/尺寸不符、版本混用时抛出（fail-closed）。
 */
export async function buildGoldenManifest(options: BuildGoldenManifestOptions = {}): Promise<BuildGoldenManifestResult> {
  const manifestPath = options.manifestPath ?? DEFAULT_MANIFEST_PATH;
  const goldenDir = options.goldenDir ?? GOLDEN_DIR;
  const goldenManifestPath = resolve(goldenDir, 'manifest.json');
  if (!existsSync(goldenManifestPath)) {
    throw new Error(`黄金基线聚合清单不存在：${goldenManifestPath}（先运行 node scripts/clay/render-golden.mjs）`);
  }
  const manifest = await readJsonFile<LibraryManifest>(manifestPath);
  const golden = await readJsonFile<GoldenManifest>(goldenManifestPath);

  const issues: ContentIssue[] = validateGoldenHeader(golden);
  if (!options.allowStale) {
    if (golden.libraryVersion !== manifest.libraryVersion) {
      issues.push({ code: 'CLAY_GOLDEN_STALE', path: 'golden/manifest.json#libraryVersion', message: `golden 基于 ${golden.libraryVersion}，当前 manifest 为 ${manifest.libraryVersion}（内容已漂移，需重渲）` });
    }
    if (golden.manifestHash !== manifest.manifestHash) {
      issues.push({ code: 'CLAY_GOLDEN_STALE', path: 'golden/manifest.json#manifestHash', message: 'golden.manifestHash 与当前 manifest.manifestHash 不一致' });
    }
  }
  const allModels: LibraryModelEntry[] = [...manifest.models, ...manifest.packagingModels];
  const goldenByModel = new Map(golden.models.map((model) => [model.modelId, model]));
  for (const model of allModels) {
    const goldenModel = goldenByModel.get(model.modelId);
    if (goldenModel === undefined) continue;
    if (goldenModel.irHash !== model.irHash) {
      issues.push({ code: 'CLAY_GOLDEN_IR_MISMATCH', path: `golden/${model.modelId}#irHash`, message: 'golden irHash 与当前 model 不一致（需重渲）' });
      continue;
    }
    if (goldenModel.role !== model.role) {
      issues.push({ code: 'CLAY_GOLDEN_ROLE', path: `golden/${model.modelId}#role`, message: 'role 与 manifest 不一致' });
    }
    const dir = resolve(goldenDir, model.modelId);
    issues.push(...(await validateModelManifest(dir, goldenModel)));
    issues.push(...(await validateViews(dir, goldenModel)));
  }
  for (const modelId of goldenByModel.keys()) {
    if (!allModels.some((model) => model.modelId === modelId)) {
      issues.push({ code: 'CLAY_GOLDEN_UNKNOWN_MODEL', path: `golden/${modelId}`, message: 'golden 记录的 model 不在当前 manifest 中' });
    }
  }
  if (issues.length > 0) {
    const lines = issues.map((issue) => `- [${issue.code}] ${issue.path}: ${issue.message}`);
    throw new Error(`黄金基线回填失败（${issues.length} 项）：\n${lines.join('\n')}`);
  }

  const mark = (model: LibraryModelEntry): LibraryModelEntry => {
    const goldenModel = goldenByModel.get(model.modelId);
    if (goldenModel === undefined || goldenModel.irHash !== model.irHash) {
      return { ...model, golden: null, goldenStatus: 'pending' };
    }
    return { ...model, golden: `golden/${model.modelId}/manifest.json`, goldenStatus: 'ready' };
  };
  const nextModels = manifest.models.map(mark);
  const nextPackagingModels = manifest.packagingModels.map(mark);
  const identityContent = {
    format: manifest.format,
    version: manifest.version,
    packageVersion: manifest.packageVersion,
    versions: manifest.versions,
    shapes: manifest.shapes,
    models: nextModels,
    packagingModels: nextPackagingModels,
  };
  const manifestHash = computeManifestHash(identityContent);
  if (manifestHash !== manifest.manifestHash) {
    throw new Error(`manifestHash 复算不一致（期望 ${manifest.manifestHash.slice(0, 12)}…，实际 ${manifestHash.slice(0, 12)}…）；请重跑 build:library`);
  }
  const nextManifest: LibraryManifest = {
    ...manifest,
    models: nextModels,
    packagingModels: nextPackagingModels,
    goldenManifestHash: golden.goldenManifestHash,
  };
  const ready = [...nextModels, ...nextPackagingModels].filter((model) => model.goldenStatus === 'ready').length;
  const pending = nextModels.length + nextPackagingModels.length - ready;
  if (options.write !== false) {
    await mkdir(dirname(manifestPath), { recursive: true });
    await writeFile(manifestPath, `${canonicalJSON(nextManifest)}\n`, 'utf8');
  }
  return { manifest: nextManifest, ready, pending, goldenManifestHash: golden.goldenManifestHash };
}

/* ------------------------------------------------------------------ */
/* CLI 入口（`node dist/golden-manifest.js`；"build:golden-manifest"）      */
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
  buildGoldenManifest()
    .then((result) => {
      console.log(
        `[clay-library] golden-manifest ok: libraryVersion=${result.manifest.libraryVersion} ready=${result.ready} pending=${result.pending} goldenManifestHash=${result.goldenManifestHash.slice(0, 12)}`,
      );
    })
    .catch((error: unknown) => {
      console.error(`[clay-library] golden-manifest failed: ${error instanceof Error ? error.message : String(error)}`);
      process.exitCode = 1;
    });
}
