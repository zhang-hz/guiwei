/**
 * 黄金基线清单回填测试（`build:golden-manifest`）。
 *
 * 覆盖：① 以最小合法 golden 目录（1 个模型）回填 manifest，其余模型保持 pending；
 * ② libraryVersion/manifestHash 不因 golden 回填变化（golden 资产与源内容身份解耦）；
 * ③ goldenManifestHash 写入、模型 golden 路径回填；④ 视图文件 sha256 不符时 fail-closed。
 *
 * 隔离：manifest/golden 均写 os.tmpdir；不联网、不启动 renderer。
 */

import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { buildLibrary } from './build.js';
import { buildGoldenManifest } from './golden-manifest.js';
import { canonicalJSON, sha256Hex, type LibraryManifest } from './manifest.js';

/** 期望的 golden 视图与输出规格。 */
const VIEWS = {
  hero: { file: 'hero.webp', width: 1024, height: 1024 },
  thumb: { file: 'thumb.webp', width: 512, height: 512 },
  front: { file: 'front.webp', width: 1024, height: 1024 },
  right: { file: 'right.webp', width: 1024, height: 1024 },
  back: { file: 'back.webp', width: 1024, height: 1024 },
  left: { file: 'left.webp', width: 1024, height: 1024 },
} as const;

/** 生成一个最小合法 golden 目录（仅 shape.box 有资产）。 */
async function createFakeGolden(goldenDir: string, manifest: LibraryManifest): Promise<string> {
  const model = manifest.models.find((entry) => entry.modelId === 'shape.box');
  if (model === undefined) throw new Error('测试依赖 shape.box');
  const modelDir = join(goldenDir, model.modelId);
  await mkdir(modelDir, { recursive: true });
  const views: Record<string, { file: string; sha256: string; width: number; height: number; bytes: number }> = {};
  for (const [view, spec] of Object.entries(VIEWS)) {
    const buffer = Buffer.from(`fake-webp-${model.modelId}-${view}`, 'utf8');
    await writeFile(join(modelDir, spec.file), buffer);
    views[view] = {
      file: spec.file,
      sha256: createHash('sha256').update(buffer).digest('hex'),
      width: spec.width,
      height: spec.height,
      bytes: buffer.byteLength,
    };
  }
  const modelManifest = {
    format: 'guiwei.clay.golden-manifest',
    version: 1,
    modelId: model.modelId,
    role: model.role,
    irHash: model.irHash,
    rendererIrHash: model.irHash,
    libraryVersion: manifest.libraryVersion,
    manifestHash: manifest.manifestHash,
    versions: {
      kitVersion: model.versions.kitVersion,
      irVersion: model.versions.irVersion,
      compilerVersion: model.versions.compilerVersion,
      sandboxVersion: model.versions.sandboxVersion,
      presetVersion: model.versions.presetVersion,
      viewSetVersion: model.versions.viewSetVersion,
      cuesVersion: model.versions.cuesVersion,
    },
    rendererVersion: 'clay-three/2+test',
    platform: 'test',
    presetVersion: model.versions.presetVersion,
    viewSetVersion: model.versions.viewSetVersion,
    renderMs: 1,
    deterministic: true,
    views,
  };
  await writeFile(join(modelDir, 'manifest.json'), `${canonicalJSON(modelManifest)}\n`, 'utf8');
  const content = {
    format: 'guiwei.clay.golden-manifest',
    version: 1,
    libraryVersion: manifest.libraryVersion,
    manifestHash: manifest.manifestHash,
    versions: {
      kitVersion: model.versions.kitVersion,
      irVersion: model.versions.irVersion,
      presetVersion: model.versions.presetVersion,
      viewSetVersion: model.versions.viewSetVersion,
      rendererVersion: 'clay-three/2+test',
    },
    models: [modelManifest],
  };
  const goldenManifestHash = sha256Hex(canonicalJSON(content));
  await writeFile(join(goldenDir, 'manifest.json'), `${canonicalJSON({ ...content, goldenManifestHash })}\n`, 'utf8');
  return goldenManifestHash;
}

describe('build:golden-manifest', () => {
  it(
    '回填 golden 状态且不改变 libraryVersion/manifestHash',
    async () => {
      const tempDir = await mkdtemp(join(tmpdir(), 'clay-golden-'));
      try {
        const distDir = join(tempDir, 'dist');
        const base = await buildLibrary({ write: true, outputDir: distDir });
        expect(base.goldenManifestHash).toBeNull();
        const manifestPath = join(distDir, 'library.manifest.json');
        const goldenDir = join(tempDir, 'golden');
        const goldenHash = await createFakeGolden(goldenDir, base);

        const result = await buildGoldenManifest({ manifestPath, goldenDir, write: false });
        expect(result.manifest.libraryVersion).toBe(base.libraryVersion);
        expect(result.manifest.manifestHash).toBe(base.manifestHash);
        expect(result.manifest.goldenManifestHash).toBe(goldenHash);
        expect(result.ready).toBe(1);
        expect(result.pending).toBe(base.models.length + base.packagingModels.length - 1);
        const box = result.manifest.models.find((entry) => entry.modelId === 'shape.box');
        expect(box?.goldenStatus).toBe('ready');
        expect(box?.golden).toBe('golden/shape.box/manifest.json');
        for (const model of result.manifest.models) {
          if (model.modelId === 'shape.box') continue;
          expect(model.goldenStatus).toBe('pending');
          expect(model.golden).toBeNull();
        }

        // 落盘版本同样可被再次回填（幂等）
        const written = await buildGoldenManifest({ manifestPath, goldenDir, write: true });
        const reread = JSON.parse(await readFile(manifestPath, 'utf8')) as LibraryManifest;
        expect(written.manifest.libraryVersion).toBe(base.libraryVersion);
        expect(reread.goldenManifestHash).toBe(goldenHash);
        expect(reread.libraryVersion).toBe(base.libraryVersion);
      } finally {
        await rm(tempDir, { recursive: true, force: true });
      }
    },
    300_000,
  );

  it(
    '视图文件 sha256 不符时 fail-closed',
    async () => {
      const tempDir = await mkdtemp(join(tmpdir(), 'clay-golden-bad-'));
      try {
        const distDir = join(tempDir, 'dist');
        const base = await buildLibrary({ write: true, outputDir: distDir });
        const manifestPath = join(distDir, 'library.manifest.json');
        const goldenDir = join(tempDir, 'golden');
        await createFakeGolden(goldenDir, base);
        // 破坏 hero 文件内容（清单 sha256 不变）
        await writeFile(join(goldenDir, 'shape.box', 'hero.webp'), Buffer.from('tampered'));
        await expect(buildGoldenManifest({ manifestPath, goldenDir, write: false })).rejects.toThrow(/sha256 不一致/u);
      } finally {
        await rm(tempDir, { recursive: true, force: true });
      }
    },
    300_000,
  );
});
