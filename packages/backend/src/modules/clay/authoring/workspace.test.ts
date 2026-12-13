/**
 * 工作内容区 Source 身份测试：canonical 规范化、哈希口径与并发替换栅栏。
 *
 * 覆盖：非规范提交（尾随空格/CRLF/首尾空行/缺结尾换行）统一保存 canonical 文本；
 * 空白 Source 拒绝；编译器 canonical 哈希可写入、其他哈希 fail-closed；
 * 旧检查点恢复时统一口径；`source_conflict` 只在 Source 被替换时出现。
 */
import { describe, expect, it } from 'vitest';

import { normalizeSource } from '@guiwei/clay-compiler';
import { CLAY_KIT_VERSION, type ClayHashHex } from '@guiwei/shared';

import type { ClayCompileSuccess } from './ports.js';
import {
  createEmptyWorkspaceSnapshot,
  createMemoryWorkspace,
  EMPTY_SOURCE_HASH,
  hashSource,
} from './workspace.js';

/** 版本向量。 */
const VERSIONS = {
  kitVersion: CLAY_KIT_VERSION,
  clayIrVersion: 2,
  compilerVersion: 'clay-compiler/2',
  sandboxVersion: 'clay-sandbox/node24-vm/1',
  qualityProfile: 'standard',
} as const;

/** 构造编译成功结果（只有身份字段对工作区栅栏有意义）。 */
function compiledFor(sourceHash: ClayHashHex): ClayCompileSuccess {
  return {
    ok: true,
    stage: 'done',
    issues: [],
    ir: {} as ClayCompileSuccess['ir'],
    irJson: '{}',
    sourceHash,
    irHash: 'b'.repeat(64) as ClayHashHex,
    stats: { nodes: 1, parts: 1, triangles: 1 },
    versions: VERSIONS,
  };
}

const SOURCE = 'export default function recipe() {\n  return null;\n}\n';

describe('Source canonical 身份', () => {
  it('非规范排版提交后保存 canonical 文本与 canonical 哈希', async () => {
    const variants = [
      SOURCE.replace('  return null;', '  return null;   '),
      SOURCE.replaceAll('\n', '\r\n'),
      `\n\n${SOURCE}`,
      SOURCE.trimEnd(),
    ];
    for (const variant of variants) {
      const workspace = createMemoryWorkspace();
      const result = await workspace.submitSource({ source: variant, expectedSourceHash: EMPTY_SOURCE_HASH });
      const snapshot = await workspace.read();
      expect(snapshot.source).toBe(normalizeSource(variant));
      expect(snapshot.source).toBe(SOURCE);
      expect(snapshot.sourceHash).toBe(hashSource(SOURCE));
      expect(result.sourceHash).toBe(hashSource(SOURCE));
    }
  });

  it('canonical 与非规范写法得到同一 sourceHash；空 Source 与空串哈希一致', () => {
    expect(hashSource(SOURCE)).toBe(hashSource(`${SOURCE.trimEnd()}\r\n\n`));
    expect(hashSource('')).toBe(EMPTY_SOURCE_HASH);
  });

  it('空白 Source 拒绝为 invalid_arguments，不推进工作区版本', async () => {
    const workspace = createMemoryWorkspace();
    await expect(
      workspace.submitSource({ source: '  \r\n\t\n', expectedSourceHash: EMPTY_SOURCE_HASH }),
    ).rejects.toMatchObject({ code: 'invalid_arguments' });
    expect((await workspace.read()).workspaceVersion).toBe(0);
  });
});

describe('编译结果身份栅栏', () => {
  it('非规范 Source 提交后，编译器返回的 canonical 哈希可写入', async () => {
    const workspace = createMemoryWorkspace();
    await workspace.submitSource({ source: SOURCE.trimEnd(), expectedSourceHash: EMPTY_SOURCE_HASH });
    const version = await workspace.saveCompiled({
      compiled: compiledFor(hashSource(SOURCE)),
      expectedSourceHash: hashSource(SOURCE),
    });
    expect(version).toBe(2);
    expect((await workspace.read()).compiled?.sourceHash).toBe(hashSource(SOURCE));
  });

  it('Source 被并发替换后，旧哈希的编译结果 fail-closed（source_conflict）', async () => {
    const workspace = createMemoryWorkspace();
    await workspace.submitSource({ source: 'first', expectedSourceHash: EMPTY_SOURCE_HASH });
    const firstHash = hashSource('first');
    await workspace.submitSource({ source: 'second', expectedSourceHash: firstHash });
    await expect(
      workspace.saveCompiled({ compiled: compiledFor(firstHash), expectedSourceHash: firstHash }),
    ).rejects.toMatchObject({
      code: 'source_conflict',
      details: { sourceHash: hashSource('second'), compiled: firstHash },
    });
    expect((await workspace.read()).compiled).toBeNull();
  });
});

describe('旧检查点恢复', () => {
  it('恢复时把原始 Source 规范化为 canonical，并按新身份判定', async () => {
    const legacy = {
      ...createEmptyWorkspaceSnapshot(),
      workspaceVersion: 3,
      source: SOURCE.trimEnd(),
      sourceHash: 'a'.repeat(64) as ClayHashHex,
    };
    const workspace = createMemoryWorkspace(legacy);
    const snapshot = await workspace.read();
    expect(snapshot.source).toBe(SOURCE);
    expect(snapshot.sourceHash).toBe(hashSource(SOURCE));
    expect(snapshot.workspaceVersion).toBe(3);
  });
});
