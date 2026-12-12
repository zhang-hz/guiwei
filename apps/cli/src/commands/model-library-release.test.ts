/**
 * 模型库发行物 CLI（无数据库）单元测试：ZIP 导出路径、ZIP 制品解包与目录兼容。
 *
 * 覆盖：默认/显式 ZIP 输出路径解析与非法 `--out`；`withArtifactDirectory` 对 ZIP 包做
 * 共享包校验后物化临时目录（不启动 DB/HTTP）；旧目录输入保持兼容；损坏 ZIP 拒绝。
 */
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { packReleasePackage } from '@guiwei/shared';
import type { ModelReleaseManifest } from '@guiwei/shared';
import { afterEach, describe, expect, it } from 'vitest';

import { CliUsageError } from '../output.js';
import {
  resolveExportZipPath,
  withArtifactDirectory,
} from './model-library-services.js';

/** 临时目录（每个用例后清理）。 */
const tempDirs: string[] = [];

/** 创建并登记临时目录。 */
async function createTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'guiwei-cli-release-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

/** 构造 `sha256:` 摘要。 */
function digestOf(bytes: Uint8Array): string {
  return `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
}

/** 测试资产。 */
const IR_BYTES = new TextEncoder().encode('{"format":"guiwei.clay.scene","version":2}');

/** 构造合法发行物（单模型单资产）。 */
function manifestFixture(): ModelReleaseManifest {
  const irDigest = digestOf(IR_BYTES);
  return {
    formatVersion: 1,
    runtimeProfile: 'clay-runtime/4',
    exportedAt: '2026-12-12T00:00:00.000Z',
    models: [
      {
        id: '11111111-1111-4111-8111-111111111111',
        metadata: {
          name: 'CLI 测试模型',
          description: null,
          category: null,
          tags: [],
          coverAssetDigest: null,
        },
        publishedAt: '2026-12-11T00:00:00.000Z',
        currentRevision: {
          contentDigest: `sha256:${'a'.repeat(64)}`,
          runtimeProfile: 'clay-runtime/4',
          irAssetDigest: irDigest,
          assets: [{ digest: irDigest, role: 'ir', ordinal: 0, sizeBytes: IR_BYTES.byteLength, mime: 'application/json' }],
          versionVector: { ir: '2' },
          measurements: {},
          evaluation: {},
        },
      },
    ],
    assets: [{ digest: irDigest, sizeBytes: IR_BYTES.byteLength, mime: 'application/json' }],
    manifestDigest: `sha256:${'b'.repeat(64)}`,
  };
}

describe('resolveExportZipPath', () => {
  it('缺省输出目录下按 manifestDigest 前 8 位命名；显式 --out 解析为 ZIP 文件', () => {
    const defaultDir = '/tmp/model-library-artifacts';
    const digest = `sha256:${'0123456789abcdef'.padEnd(64, '0')}`;
    expect(resolveExportZipPath(defaultDir, undefined, digest)).toBe(
      join(defaultDir, 'model-library-01234567.zip'),
    );
    expect(resolveExportZipPath(defaultDir, '/tmp/out/custom.ZIP', digest)).toBe(
      '/tmp/out/custom.ZIP',
    );
  });

  it('--out 非 .zip 文件路径拒绝（导出默认必须 ZIP）', () => {
    expect(() => resolveExportZipPath('/tmp/artifacts', '/tmp/artifacts', `sha256:${'0'.repeat(64)}`)).toThrow(
      CliUsageError,
    );
    expect(() => resolveExportZipPath('/tmp/artifacts', '/tmp/release.tar.gz', `sha256:${'0'.repeat(64)}`)).toThrow(
      CliUsageError,
    );
  });
});

describe('withArtifactDirectory：ZIP 制品', () => {
  it('ZIP 包经共享校验后物化为 release.json + assets，工作目录内可读且临时目录随后清理', async () => {
    const manifest = manifestFixture();
    const zip = await packReleasePackage(manifest, new Map([[manifest.assets[0]!.digest, IR_BYTES]]));
    const root = await createTempDir();
    const artifact = join(root, 'release.zip');
    await writeFile(artifact, zip);

    let captured: string | undefined;
    await withArtifactDirectory(artifact, async (directory) => {
      captured = directory;
      const parsed = JSON.parse(await readFile(join(directory, 'release.json'), 'utf8')) as {
        manifestDigest: string;
      };
      expect(parsed.manifestDigest).toBe(manifest.manifestDigest);
      const hex = manifest.assets[0]!.digest.slice('sha256:'.length);
      const content = await readFile(join(directory, 'assets', `${hex}.bin`));
      expect(Buffer.from(content).toString()).toBe(Buffer.from(IR_BYTES).toString());
      return undefined;
    });
    expect(captured).toBeDefined();
    await expect(readFile(join(captured as string, 'release.json'))).rejects.toThrow();
  });

  it('旧目录输入保持兼容：直接定位含 release.json 的目录', async () => {
    const root = await createTempDir();
    const directory = join(root, 'bundle');
    await mkdir(directory, { recursive: true });
    await writeFile(join(directory, 'release.json'), '{"formatVersion":1}\n', 'utf8');

    const result = await withArtifactDirectory(directory, async (resolved) => {
      expect(resolved).toBe(directory);
      return JSON.parse(await readFile(join(resolved, 'release.json'), 'utf8')) as unknown;
    });
    expect(result).toEqual({ formatVersion: 1 });
  });

  it('损坏 ZIP 拒绝为 CLI 用法错误（不进入导入流程）', async () => {
    const root = await createTempDir();
    const artifact = join(root, 'broken.zip');
    await writeFile(artifact, 'not-a-zip', 'utf8');
    await expect(withArtifactDirectory(artifact, async () => undefined)).rejects.toBeInstanceOf(
      CliUsageError,
    );
  });
});
