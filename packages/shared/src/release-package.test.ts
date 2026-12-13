/**
 * 发行物 ZIP 包编解码单元测试。
 *
 * 覆盖：roundtrip（manifest+资产字节）、资产缺失/多余/大小/摘要校验、release.json 非法、
 * ZIP 成员路径白名单与额外文件、SHA256SUMS 覆盖与摘要不匹配。
 */
import { createHash } from 'node:crypto';

import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';

import {
  RELEASE_PACKAGE_ERROR_CODE,
  packReleasePackage,
  readReleasePackage,
} from './release-package.js';
import { ModelReleaseManifest } from './schemas/model-library.js';

/** 构造 `sha256:` 摘要。 */
function digestOf(bytes: Uint8Array): string {
  return `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
}

/** 测试用资产字节。 */
const IR_BYTES = strToU8('{"format":"guiwei.clay.scene","version":2}');
const PREVIEW_BYTES = strToU8('fake-webp-bytes');

/** 构造合法发行物（1 个模型、2 个资产）。 */
function manifestFixture(): ModelReleaseManifest {
  const irDigest = digestOf(IR_BYTES);
  const previewDigest = digestOf(PREVIEW_BYTES);
  return {
    formatVersion: 1,
    runtimeProfile: 'clay-runtime/4',
    exportedAt: '2026-12-12T00:00:00.000Z',
    models: [
      {
        id: '11111111-1111-4111-8111-111111111111',
        metadata: {
          name: '测试模型',
          description: null,
          category: 'storage',
          tags: ['test'],
          coverAssetDigest: previewDigest,
        },
        publishedAt: '2026-12-11T00:00:00.000Z',
        currentRevision: {
          contentDigest: `sha256:${'a'.repeat(64)}`,
          runtimeProfile: 'clay-runtime/4',
          irAssetDigest: irDigest,
          assets: [
            { digest: irDigest, role: 'ir', ordinal: 0, sizeBytes: IR_BYTES.byteLength, mime: 'application/json' },
            {
              digest: previewDigest,
              role: 'preview_hero',
              ordinal: 0,
              sizeBytes: PREVIEW_BYTES.byteLength,
              mime: 'image/webp',
            },
          ],
          versionVector: { ir: '2' },
          measurements: { sizeCm: [9, 9, 10] },
          evaluation: { ruleVersion: 'clay-rubric/6' },
        },
      },
    ],
    assets: [
      { digest: irDigest, sizeBytes: IR_BYTES.byteLength, mime: 'application/json' },
      { digest: previewDigest, sizeBytes: PREVIEW_BYTES.byteLength, mime: 'image/webp' },
    ],
    manifestDigest: `sha256:${'b'.repeat(64)}`,
  };
}

/** 资产映射。 */
function assetMap(manifest: ModelReleaseManifest): Map<string, Uint8Array> {
  const map = new Map<string, Uint8Array>();
  for (const asset of manifest.assets) {
    map.set(
      asset.digest,
      new Uint8Array(asset.digest === digestOf(IR_BYTES) ? IR_BYTES : PREVIEW_BYTES),
    );
  }
  return map;
}

/** 构造自定义 ZIP。 */
function zipFiles(files: Readonly<Record<string, Uint8Array>>): Uint8Array {
  return zipSync({ ...files }, { level: 6 });
}

/** 计算校验和文本（覆盖 release.json + 资产文件）。 */
function sumsText(files: Readonly<Record<string, Uint8Array>>): Uint8Array {
  const lines = Object.entries(files)
    .filter(([name]) => name !== 'SHA256SUMS')
    .map(([name, bytes]) => `${createHash('sha256').update(bytes).digest('hex')}  ${name}`)
    .sort();
  return strToU8(`${lines.join('\n')}\n`);
}

/** 构造合法 ZIP 文件集（未压缩校验和）。 */
async function validFiles(): Promise<{ manifest: ModelReleaseManifest; files: Record<string, Uint8Array> }> {
  const manifest = manifestFixture();
  const files: Record<string, Uint8Array> = {
    'release.json': strToU8(`${JSON.stringify(manifest, null, 2)}\n`),
  };
  for (const asset of manifest.assets) {
    files[`assets/${asset.digest.slice('sha256:'.length)}.bin`] = new Uint8Array(
      asset.digest === digestOf(IR_BYTES) ? IR_BYTES : PREVIEW_BYTES,
    );
  }
  files['SHA256SUMS'] = sumsText(files);
  return { manifest, files };
}

describe('packReleasePackage / readReleasePackage', () => {
  it('roundtrip：清单与资产字节无损，SHA256SUMS 覆盖完整', async () => {
    const manifest = manifestFixture();
    const assets = assetMap(manifest);
    const bytes = await packReleasePackage(manifest, assets);
    const parsed = await readReleasePackage(bytes);
    expect(parsed.manifest).toEqual(manifest);
    expect([...parsed.assets.keys()].sort()).toEqual([...assets.keys()].sort());
    expect(Buffer.from(parsed.assets.get(manifest.assets[0]!.digest) as Uint8Array).toString()).toBe(
      Buffer.from(IR_BYTES).toString(),
    );
  });

  it('资产缺失/多余/大小不符/摘要不符都拒绝打包', async () => {
    const manifest = manifestFixture();
    const full = assetMap(manifest);
    const missing = new Map(full);
    missing.delete(manifest.assets[0]!.digest);
    await expect(packReleasePackage(manifest, missing)).rejects.toMatchObject({
      code: RELEASE_PACKAGE_ERROR_CODE,
    });

    const extra = new Map(full);
    extra.set(`sha256:${'c'.repeat(64)}`, strToU8('extra'));
    await expect(packReleasePackage(manifest, extra)).rejects.toMatchObject({
      code: RELEASE_PACKAGE_ERROR_CODE,
    });

    const wrongSize = new Map(full);
    wrongSize.set(manifest.assets[0]!.digest, new Uint8Array(1));
    await expect(packReleasePackage(manifest, wrongSize)).rejects.toMatchObject({
      code: RELEASE_PACKAGE_ERROR_CODE,
    });

    const wrongDigest = new Map(full);
    wrongDigest.set(manifest.assets[1]!.digest, strToU8('tampered-preview'));
    await expect(packReleasePackage(manifest, wrongDigest)).rejects.toMatchObject({
      code: RELEASE_PACKAGE_ERROR_CODE,
    });
  });

  it('读取时 release.json 非法/缺资产/缺 SHA256SUMS 都拒绝', async () => {
    const invalidManifest = zipFiles({
      'release.json': strToU8('{}'),
      SHA256SUMS: strToU8(''),
    });
    await expect(readReleasePackage(invalidManifest)).rejects.toMatchObject({
      code: RELEASE_PACKAGE_ERROR_CODE,
    });

    const { files } = await validFiles();
    const missingAsset: Record<string, Uint8Array> = { ...files };
    delete missingAsset[Object.keys(missingAsset).find((name) => name.startsWith('assets/')) as string];
    await expect(readReleasePackage(zipFiles(missingAsset))).rejects.toMatchObject({
      code: RELEASE_PACKAGE_ERROR_CODE,
    });

    const missingSums: Record<string, Uint8Array> = { ...files };
    delete missingSums['SHA256SUMS'];
    await expect(readReleasePackage(zipFiles(missingSums))).rejects.toMatchObject({
      code: RELEASE_PACKAGE_ERROR_CODE,
    });
  });

  it('路径穿越/未知成员/额外文件拒绝（不信任 ZIP 路径）', async () => {
    const { files } = await validFiles();
    for (const evilName of ['../evil.bin', 'assets/../../evil.bin', '/absolute.bin', 'notes.txt']) {
      const withEvil: Record<string, Uint8Array> = { ...files, [evilName]: strToU8('evil') };
      await expect(readReleasePackage(zipFiles(withEvil))).rejects.toMatchObject({
        code: RELEASE_PACKAGE_ERROR_CODE,
      });
    }
  });

  it('SHA256SUMS 摘要不匹配拒绝（内容被篡改）', async () => {
    const { files } = await validFiles();
    const tampered: Record<string, Uint8Array> = { ...files };
    const assetName = Object.keys(tampered).find((name) => name.startsWith('assets/')) as string;
    tampered[assetName] = strToU8('tampered-content-with-different-bytes');
    await expect(readReleasePackage(zipFiles(tampered))).rejects.toMatchObject({
      code: RELEASE_PACKAGE_ERROR_CODE,
    });
  });

  it('非 ZIP 字节拒绝', async () => {
    await expect(readReleasePackage(strToU8('not a zip'))).rejects.toMatchObject({
      code: RELEASE_PACKAGE_ERROR_CODE,
    });
    await expect(readReleasePackage(new Uint8Array())).rejects.toMatchObject({
      code: RELEASE_PACKAGE_ERROR_CODE,
    });
  });
});
