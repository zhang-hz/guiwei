/**
 * Clay Library 内容与构建测试。
 *
 * 覆盖：24 个 recipe（21 canonical + 3 系统模型）布局与 `@clay-meta` 契约、cue/shape schema、
 * system/packaging/catalog 内容 schema、27 个 model 编译通过、manifest 确定性（两次构建字节一致）、
 * 构建产物写入（27 IR + manifest）。
 *
 * 依赖：`@guiwei/clay-kit`、`@guiwei/clay-compiler` 先构建（根 `tsc -b` 顺序保证）。
 * 隔离：只写测试临时目录（os.tmpdir），不污染 `dist/`；不启动浏览器/数据库。
 */

import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { buildLibrary } from './build.js';
import {
  CUE_KEYS,
  canonicalJSON,
  validateCatalogEntries,
  validateCue,
  validatePackagingVariants,
  validateShapeRegistry,
  validateSystemModels,
  type LibraryManifest,
  type ShapeCue,
  type ShapeRegistry,
} from './manifest.js';
import {
  CANONICAL_SHAPES,
  PACKAGE_ROOT,
  loadAllCues,
  loadCatalogEntries,
  loadCue,
  loadCues,
  loadPackagingVariants,
  loadRecipeSource,
  loadShapeRegistry,
  loadSystemModels,
  readJson,
} from './recipes.js';

/** 3 个系统模型 recipe 文件名（`recipes/<name>.tsx`）。 */
const SYSTEM_RECIPE_NAMES = ['placeholder', 'storage-box', 'water-bottle'] as const;

/** 从 recipe 源文本解析 `@clay-meta` JSON。 */
function parseClayMeta(label: string, source: string): { shape: string; cues: readonly string[]; parts: Readonly<Record<string, string | readonly string[]>> } {
  const match = /\/\* @clay-meta\r?\n([\s\S]*?)\r?\n\*\//u.exec(source);
  if (match === null || match[1] === undefined) {
    throw new Error(`recipe「${label}」缺少 @clay-meta 块注释`);
  }
  return JSON.parse(match[1]) as { shape: string; cues: readonly string[]; parts: Readonly<Record<string, string | readonly string[]>> };
}

describe('recipes 布局与 @clay-meta 契约', () => {
  it('24 个 recipe 文件 = 21 canonical + 3 系统模型，且与登记一致', async () => {
    const files = (await readdir(resolve(PACKAGE_ROOT, 'recipes'))).filter((name) => name.endsWith('.tsx')).sort();
    const expected = [...CANONICAL_SHAPES.map((shape) => `${shape}.tsx`), ...SYSTEM_RECIPE_NAMES.map((name) => `${name}.tsx`)].sort();
    expect(files).toEqual(expected);
    expect(files).toHaveLength(24);
  });

  it('每个 recipe 只 import @guiwei/clay-kit，且 @clay-meta 合法并覆盖所借用形状的 requiredCues', async () => {
    const labels = [...CANONICAL_SHAPES, ...SYSTEM_RECIPE_NAMES];
    for (const label of labels) {
      const source = await loadRecipeSource(label);
      const imports = [...source.matchAll(/from\s+"([^"]+)"/gu)].map((match) => match[1]);
      expect(imports, `${label} import`).toEqual(['@guiwei/clay-kit']);
      const meta = parseClayMeta(label, source);
      expect(CANONICAL_SHAPES as readonly string[], `${label} meta.shape 必须是 canonical 形状`).toContain(meta.shape);
      const cue = await loadCue(meta.shape);
      for (const key of cue.requiredCues) {
        expect(meta.cues, `${label} meta.cues 覆盖 requiredCue ${key}`).toContain(key);
        expect(Object.keys(meta.parts), `${label} parts 覆盖 requiredCue ${key}`).toContain(key);
      }
      for (const key of meta.cues) {
        expect(CUE_KEYS as readonly string[], `${label} meta.cue 枚举`).toContain(key);
      }
    }
  });
});

describe('cue 与 shapes registry schema', () => {
  it('21 个 cue 全部通过 schema 校验', async () => {
    const cues = await loadCues();
    expect(cues.size).toBe(CANONICAL_SHAPES.length);
    for (const shape of CANONICAL_SHAPES) {
      const cue = cues.get(shape);
      expect(cue, `${shape} cue`).toBeDefined();
      const issues = validateCue(cue as ShapeCue, shape);
      expect(issues, `${shape} cue issues: ${JSON.stringify(issues)}`).toEqual([]);
    }
  });

  it('registry 中全部 cue（canonical 21 + 扩展 shape）通过 schema 校验', async () => {
    const registry = await loadShapeRegistry();
    const cues = await loadAllCues();
    const shapes = Object.keys(registry.shapes);
    expect(cues.size).toBe(shapes.length);
    for (const shape of shapes) {
      const cue = cues.get(shape);
      expect(cue, `${shape} cue`).toBeDefined();
      const issues = validateCue(cue as ShapeCue, shape);
      expect(issues, `${shape} cue issues: ${JSON.stringify(issues)}`).toEqual([]);
    }
  });

  it('shapes.json 与全部 cue 一致（family/requiredCues/fewShotRefs）', async () => {
    const registry = await loadShapeRegistry();
    const cues = await loadAllCues();
    const issues = validateShapeRegistry(registry as ShapeRegistry, cues, CANONICAL_SHAPES);
    expect(issues, JSON.stringify(issues)).toEqual([]);
  });
});

describe('系统模型与包装变体 schema', () => {
  it('3 个系统模型声明合法（modelId/system. 前缀、aliases≥3、license/credit、借用 canonical shape）', async () => {
    const content = await loadSystemModels();
    const issues = validateSystemModels(content, CANONICAL_SHAPES);
    expect(issues, JSON.stringify(issues)).toEqual([]);
    expect(content.models).toHaveLength(3);
    expect(content.models.map((model) => model.modelId).sort()).toEqual(['system.placeholder', 'system.storage-box', 'system.water-bottle']);
    const placeholder = content.models.find((model) => model.modelId === 'system.placeholder');
    expect(placeholder?.catalogVisible).toBe(false);
    for (const model of content.models) {
      expect(model.aliases.length).toBeGreaterThanOrEqual(3);
      expect(model.license.credit).toBeTruthy();
    }
  });

  it('包装变体声明合法（独立 model、packagingOf 指向已存在 model、aliases≥3）', async () => {
    const content = await loadPackagingVariants();
    const baseModelIds = [
      ...CANONICAL_SHAPES.map((shape) => `shape.${shape}`),
      'system.placeholder',
      'system.storage-box',
      'system.water-bottle',
    ];
    const issues = validatePackagingVariants(content, baseModelIds, CANONICAL_SHAPES);
    expect(issues, JSON.stringify(issues)).toEqual([]);
    expect(content.variants.length).toBeGreaterThanOrEqual(3);
    expect(content.variants.length).toBeLessThanOrEqual(5);
    for (const variant of content.variants) {
      expect(variant.modelId.startsWith('packaging.')).toBe(true);
      expect(variant.aliases.length).toBeGreaterThanOrEqual(3);
      expect(baseModelIds).toContain(variant.packagingOf);
    }
  });
});

describe('构建器', () => {
  it(
    '24 个基础模型 + 3 个包装变体编译通过，manifest 确定性，目录条目与 manifest 1:1',
    async () => {
      const first = await buildLibrary({ write: false });
      const second = await buildLibrary({ write: false });

      expect(first.models).toHaveLength(CANONICAL_SHAPES.length + 3);
      expect(first.models.filter((model) => model.role === 'canonical')).toHaveLength(CANONICAL_SHAPES.length);
      expect(first.models.filter((model) => model.role === 'system')).toHaveLength(3);
      expect(first.packagingModels).toHaveLength(3);
      expect(first.libraryVersion).toBe(`${first.packageVersion}-${first.buildHash}`);
      expect(first.libraryVersion.endsWith(first.manifestHash.slice(0, 12))).toBe(true);
      expect(canonicalJSON(first)).toBe(canonicalJSON(second));

      for (const model of [...first.models, ...first.packagingModels]) {
        expect(model.sourceHash).toMatch(/^[0-9a-f]{64}$/u);
        expect(model.irHash).toMatch(/^[0-9a-f]{64}$/u);
        expect(model.recipeVersion).toBe(1);
        expect(model.cueVersion).toBe(1);
        expect(model.versions.cuesVersion).toBe(1);
        expect(model.stats.nodes).toBeGreaterThan(0);
        expect(model.stats.parts).toBeGreaterThanOrEqual(3);
        expect(model.stats.triangles).toBeGreaterThan(0);
      }
      for (const model of first.models.filter((entry) => entry.role === 'canonical')) {
        expect(model.modelId).toBe(`shape.${model.shape}`);
        expect(model.packagingOf).toBeNull();
      }
      for (const model of first.packagingModels) {
        expect(model.role).toBe('packaging');
        expect(model.packagingOf).not.toBeNull();
        expect(first.models.some((entry) => entry.modelId === model.packagingOf)).toBe(true);
      }

      const catalog = await loadCatalogEntries();
      const issues = validateCatalogEntries(catalog, first);
      expect(issues, JSON.stringify(issues)).toEqual([]);
      expect(catalog.entries).toHaveLength(first.models.length + first.packagingModels.length);
      expect(catalog.entries.find((entry) => entry.modelId === 'system.placeholder')?.catalogVisible).toBe(false);

      const tempDir = await mkdtemp(join(tmpdir(), 'clay-library-'));
      try {
        const written = await buildLibrary({ write: true, outputDir: tempDir });
        expect(written.libraryVersion).toBe(first.libraryVersion);
        const manifest = await readJson<LibraryManifest>(join(tempDir, 'library.manifest.json'));
        expect(manifest.libraryVersion).toBe(first.libraryVersion);
        expect(manifest.models).toHaveLength(CANONICAL_SHAPES.length + 3);
        expect(manifest.packagingModels).toHaveLength(3);
        const irFiles = (await readdir(join(tempDir, 'ir'))).sort();
        expect(irFiles).toHaveLength(first.models.length + first.packagingModels.length);
        expect(irFiles).toContain('shape.box.json');
        expect(irFiles).toContain('system.placeholder.json');
        expect(irFiles).toContain('packaging.box.shipping.json');
        const placeholderIr = JSON.parse(await readFile(join(tempDir, 'ir', 'system.placeholder.json'), 'utf8')) as { format?: string };
        expect(placeholderIr.format).toBe('guiwei.clay.scene');
      } finally {
        await rm(tempDir, { recursive: true, force: true });
      }
    },
    300_000,
  );
});
