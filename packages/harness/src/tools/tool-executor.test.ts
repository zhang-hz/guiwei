/**
 * ToolExecutor 测试。
 *
 * 覆盖：参数 JSON/schema 校验、canonical value 校验、render/meta 契约、artifact 落库、
 * retention 剪枝、超时、取消、重试（仅可重试错误）与作用域注入。
 */
import { describe, expect, it } from 'vitest';

import { MemoryArtifactStore, FixedClock, SequenceIdGenerator } from '../store/memory.js';
import { createTestTool } from '../testing/__fixtures__/harness-fixtures.js';
import type { ToolCallRequest } from './tool-executor.js';
import { ToolExecutor } from './tool-executor.js';
import type { ToolDefinition } from '../contracts/tool.js';

/** 构造执行器与产物存储。 */
function createExecutor(): {
  executor: ToolExecutor;
  artifacts: MemoryArtifactStore;
  clock: FixedClock;
} {
  const artifacts = new MemoryArtifactStore(new SequenceIdGenerator('artifact_'));
  const clock = new FixedClock();
  return { executor: new ToolExecutor({ artifacts, clock }), artifacts, clock };
}

/** 构造工具调用请求。 */
function createCall(overrides: Partial<ToolCallRequest> = {}): ToolCallRequest {
  return {
    callId: 'run_0001:0:0',
    runId: 'run_0001',
    runKind: 'runtime',
    scope: { kind: 'family', familyId: 'fam-1' },
    argumentsJson: '{"q":"药"}',
    signal: new AbortController().signal,
    ...overrides,
  };
}

describe('ToolExecutor 参数与契约校验', () => {
  it('非法 JSON 参数返回 invalid_arguments 且不执行工具', async () => {
    const { executor } = createExecutor();
    const tool = createTestTool();
    const outcome = await executor.execute(tool, createCall({ argumentsJson: '{"q":' }), { retryAttempts: 0 });
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.error.code).toBe('invalid_arguments');
      expect(outcome.error.retryable).toBe(false);
      expect(outcome.attempts).toBe(0);
    }
    expect(tool.calls).toHaveLength(0);
  });

  it('入参不符合输入 schema 时返回字段路径', async () => {
    const { executor } = createExecutor();
    const tool = createTestTool({
      inputSchema: { type: 'object', properties: { q: { type: 'string' } }, required: ['q'], additionalProperties: false },
    });
    const outcome = await executor.execute(tool, createCall({ argumentsJson: '{"other":1}' }), { retryAttempts: 0 });
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.error.code).toBe('invalid_arguments');
      expect(outcome.error.details).toEqual({ fieldPaths: ['$.q', '$.other'] });
    }
  });

  it('canonical value 不符合输出 schema 时返回 output_invalid 且不落 artifact', async () => {
    const { executor, artifacts } = createExecutor();
    const tool = createTestTool({
      outputSchema: { type: 'object', properties: { value: { type: 'number' } }, required: ['value'] },
      outputValue: { value: 'not-a-number' },
    });
    const outcome = await executor.execute(tool, createCall(), { retryAttempts: 0 });
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.error.code).toBe('output_invalid');
      expect(outcome.error.retryable).toBe(false);
    }
    expect(artifacts.size).toBe(0);
  });

  it('render 抛错时返回 output_invalid', async () => {
    const { executor } = createExecutor();
    const broken: ToolDefinition = {
      ...createTestTool(),
      render(): string {
        throw new Error('render 崩溃');
      },
    };
    const outcome = await executor.execute(broken, createCall(), { retryAttempts: 0 });
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.error.code).toBe('output_invalid');
      expect(outcome.error.message).toContain('render');
    }
  });
});

describe('ToolExecutor 成功路径', () => {
  it('落 artifact、剪枝 content 并保留 canonical value 全量', async () => {
    const { executor, artifacts } = createExecutor();
    const tool = createTestTool({
      retention: { mode: 'head', maxChars: 10 },
      renderPadding: 200,
      outputValue: { value: 'ok' },
    });
    const outcome = await executor.execute(tool, createCall(), { retryAttempts: 0 });
    expect(outcome.ok).toBe(true);
    if (outcome.ok) {
      expect(outcome.omittedChars).toBeGreaterThan(0);
      expect(outcome.content).toContain('[已省略');
      const stored = await artifacts.get(outcome.artifact.artifactId);
      expect(stored).not.toBeNull();
      expect(stored?.canonicalValue).toEqual({ value: 'ok' });
      expect(stored?.renderedContent.length).toBe(200);
      expect(outcome.presentationMeta).toEqual({ tool: 'family.lexicon', size: JSON.stringify({ value: 'ok' }).length });
      expect(outcome.attempts).toBe(1);
    }
  });

  it('注入 runId/callId/作用域/宿主，供领域工具做幂等与作用域校验', async () => {
    const { executor } = createExecutor();
    const tool = createTestTool();
    const outcome = await executor.execute(tool, createCall(), { retryAttempts: 0 });
    expect(outcome.ok).toBe(true);
    expect(tool.calls).toHaveLength(1);
    expect(tool.calls[0]).toEqual({
      args: { q: '药' },
      callId: 'run_0001:0:0',
      runKind: 'runtime',
      scopeKind: 'family',
    });
  });

  it('无参工具（空对象）正常执行', async () => {
    const { executor } = createExecutor();
    const tool = createTestTool({
      inputSchema: { type: 'object', additionalProperties: false },
      outputValue: { value: 'ok' },
    });
    const outcome = await executor.execute(tool, createCall({ argumentsJson: '{}' }), { retryAttempts: 0 });
    expect(outcome.ok).toBe(true);
  });
});

describe('ToolExecutor 超时、取消与重试', () => {
  it('超时返回 timeout，且不等待工具真正结束', async () => {
    const { executor } = createExecutor();
    const tool = createTestTool({ timeoutMs: 10, delayMs: 200 });
    const startedAt = Date.now();
    const outcome = await executor.execute(tool, createCall(), { retryAttempts: 0 });
    expect(Date.now() - startedAt).toBeLessThan(150);
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.error.code).toBe('timeout');
      expect(outcome.error.retryable).toBe(false);
    }
  });

  it('可重试失败按 retryAttempts 重试，并记录尝试次数', async () => {
    const { executor } = createExecutor();
    let calls = 0;
    const tool = createTestTool({
      execute: async () => {
        calls += 1;
        if (calls === 1) {
          throw new Error('瞬时工具故障');
        }
        return { value: 'ok' };
      },
    });
    const outcome = await executor.execute(tool, createCall(), { retryAttempts: 1 });
    expect(outcome.ok).toBe(true);
    if (outcome.ok) {
      expect(outcome.attempts).toBe(2);
    }
    expect(calls).toBe(2);
  });

  it('取消信号已触发时返回 canceled 且不执行工具', async () => {
    const { executor } = createExecutor();
    const tool = createTestTool();
    const controller = new AbortController();
    controller.abort();
    const outcome = await executor.execute(tool, createCall({ signal: controller.signal }), {
      retryAttempts: 0,
    });
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.error.code).toBe('canceled');
    }
    expect(tool.calls).toHaveLength(0);
  });

  it('工具执行中取消会立即结束并返回 canceled', async () => {
    const { executor } = createExecutor();
    const tool = createTestTool({ timeoutMs: 5_000, delayMs: 5_000 });
    const controller = new AbortController();
    const pending = executor.execute(tool, createCall({ signal: controller.signal }), { retryAttempts: 0 });
    setTimeout(() => controller.abort(), 10);
    const outcome = await pending;
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.error.code).toBe('canceled');
    }
  });
});
