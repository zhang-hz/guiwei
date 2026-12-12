/**
 * 会话级 `tool.result.read` 测试。
 *
 * 覆盖：按 artifact 分页读取、totalChars/nextOffset 计算、缺失 artifact 的结构化错误、
 * 注册表可见性（shared.read 两端可用）。
 */
import { describe, expect, it } from 'vitest';

import { MemoryArtifactStore, FixedClock, SequenceIdGenerator } from '../store/memory.js';
import { createToolResultReadTool } from './builtin-result-read.js';
import { ToolExecutor } from './tool-executor.js';
import { ToolRegistry } from './tool-registry.js';

/** 构造 100 字符的 artifact。 */
async function seedArtifact(artifacts: MemoryArtifactStore): Promise<string> {
  const content = Array.from({ length: 100 }, (_item, index) => String.fromCharCode(97 + (index % 26))).join('');
  const ref = await artifacts.put({
    runId: 'run_0001',
    toolName: 'model.validate',
    callId: 'run_0001:0:0',
    canonicalValue: { ok: true },
    renderedContent: content,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
  });
  return ref.artifactId;
}

describe('createToolResultReadTool', () => {
  it('注册为 shared.read 工具，runtime 与 production 均可见', () => {
    const artifacts = new MemoryArtifactStore(new SequenceIdGenerator('artifact_'));
    const registry = new ToolRegistry(artifacts);
    expect(registry.resolveVisible(['tool.result.read'], 'runtime')).toHaveLength(1);
    expect(registry.resolveVisible(['tool.result.read'], 'production')).toHaveLength(1);
  });

  it('按 offset/limit 分页并给出 nextOffset 与 totalChars', async () => {
    const artifacts = new MemoryArtifactStore(new SequenceIdGenerator('artifact_'));
    const locator = await seedArtifact(artifacts);
    const executor = new ToolExecutor({ artifacts, clock: new FixedClock() });
    const tool = createToolResultReadTool(artifacts);
    const first = await executor.execute(
      tool,
      {
        callId: 'run_0001:1:0',
        runId: 'run_0001',
        runKind: 'runtime',
        scope: { kind: 'family', familyId: 'fam-1' },
        argumentsJson: JSON.stringify({ locator, offset: 0, limit: 40 }),
        signal: new AbortController().signal,
      },
      { retryAttempts: 0 },
    );
    expect(first.ok).toBe(true);
    if (first.ok) {
      expect(first.canonicalValue).toMatchObject({ locator, offset: 0, totalChars: 100, nextOffset: 40 });
      expect((first.canonicalValue as { content: string }).content).toHaveLength(40);
      expect(first.content).toContain('[artifact 分页 totalChars=100 nextOffset=40]');
    }
  });

  it('读取最后一页时 nextOffset 为 null', async () => {
    const artifacts = new MemoryArtifactStore(new SequenceIdGenerator('artifact_'));
    const locator = await seedArtifact(artifacts);
    const executor = new ToolExecutor({ artifacts, clock: new FixedClock() });
    const tool = createToolResultReadTool(artifacts);
    const last = await executor.execute(
      tool,
      {
        callId: 'run_0001:1:1',
        runId: 'run_0001',
        runKind: 'production',
        scope: { kind: 'system' },
        argumentsJson: JSON.stringify({ locator, offset: 60, limit: 40 }),
        signal: new AbortController().signal,
      },
      { retryAttempts: 0 },
    );
    expect(last.ok).toBe(true);
    if (last.ok) {
      expect((last.canonicalValue as { nextOffset: number | null }).nextOffset).toBeNull();
      expect((last.canonicalValue as { content: string }).content).toHaveLength(40);
    }
  });

  it('offset 超界时返回空分页而不是报错', async () => {
    const artifacts = new MemoryArtifactStore(new SequenceIdGenerator('artifact_'));
    const locator = await seedArtifact(artifacts);
    const executor = new ToolExecutor({ artifacts, clock: new FixedClock() });
    const outcome = await executor.execute(
      createToolResultReadTool(artifacts),
      {
        callId: 'run_0001:1:2',
        runId: 'run_0001',
        runKind: 'runtime',
        scope: { kind: 'family', familyId: 'fam-1' },
        argumentsJson: JSON.stringify({ locator, offset: 500 }),
        signal: new AbortController().signal,
      },
      { retryAttempts: 0 },
    );
    expect(outcome.ok).toBe(true);
    if (outcome.ok) {
      expect(outcome.canonicalValue).toMatchObject({ offset: 100, totalChars: 100, content: '', nextOffset: null });
    }
  });

  it('artifact 不存在时返回结构化工具错误', async () => {
    const artifacts = new MemoryArtifactStore(new SequenceIdGenerator('artifact_'));
    const executor = new ToolExecutor({ artifacts, clock: new FixedClock() });
    const outcome = await executor.execute(
      createToolResultReadTool(artifacts),
      {
        callId: 'run_0001:1:3',
        runId: 'run_0001',
        runKind: 'runtime',
        scope: { kind: 'family', familyId: 'fam-1' },
        argumentsJson: JSON.stringify({ locator: 'artifact_missing' }),
        signal: new AbortController().signal,
      },
      { retryAttempts: 0 },
    );
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.error.code).toBe('tool_error');
      expect(outcome.error.message).toContain('未找到工具结果');
    }
  });

  it('输入 schema 拒绝非法分页参数', async () => {
    const artifacts = new MemoryArtifactStore(new SequenceIdGenerator('artifact_'));
    const executor = new ToolExecutor({ artifacts, clock: new FixedClock() });
    const outcome = await executor.execute(
      createToolResultReadTool(artifacts),
      {
        callId: 'run_0001:1:4',
        runId: 'run_0001',
        runKind: 'runtime',
        scope: { kind: 'family', familyId: 'fam-1' },
        argumentsJson: JSON.stringify({ locator: 'x', limit: 10_000 }),
        signal: new AbortController().signal,
      },
      { retryAttempts: 0 },
    );
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.error.code).toBe('invalid_arguments');
    }
  });
});
