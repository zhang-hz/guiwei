/**
 * RunEngine 运行时 Run 测试（Mock Provider，无网络、无数据库）。
 *
 * 覆盖：完整链路（模型 → 工具 → 结果栈 → 摘要）、工具错误回传、输出 schema 修复/失败、
 * 预算、取消、串行执行、工具开关、宿主/作用域校验；并断言运行时 Run 不写 `run_steps`。
 */
import { describe, expect, it } from 'vitest';

import { createTestHarness, createTestProfile, createTestTool, createRuntimeRequest, delay, lastRunStatus } from '../testing/__fixtures__/harness-fixtures.js';
import { HarnessRunError } from './engine.js';

/** 输出 schema：要求 `{ok: boolean}`。 */
const OK_SCHEMA = {
  type: 'object',
  properties: { ok: { type: 'boolean' } },
  required: ['ok'],
  additionalProperties: false,
} as const;

describe('RunEngine 运行时 Run 完整链路', () => {
  it('模型 → 工具 → 结果 → 摘要，且不写 run_steps', async () => {
    const tool = createTestTool({ name: 'family.lexicon' });
    const harness = createTestHarness({
      tools: [tool],
      mockSteps: [
        { toolCalls: [{ name: 'family.lexicon', arguments: { q: '药' } }], usage: { inputTokens: 10, outputTokens: 5 } },
        { text: '已归类到药箱', usage: { inputTokens: 20, outputTokens: 8 } },
      ],
    });
    const result = await harness.engine.runRuntime(createRuntimeRequest('ai.add_item'));
    expect(result.status).toBe('done');
    expect(result.outputText).toBe('已归类到药箱');
    expect(result.output).toBeNull();
    expect(result.failure).toBeNull();
    expect(result.usage).toMatchObject({ modelCalls: 2, toolCalls: 1, inputTokens: 30, outputTokens: 13 });
    expect(result.callVersion).toBe('cv1:mock/mock-chat#p=prompt-v1#s=schema-v1#g=m=512,t=0.2');
    // 模型声明中始终包含会话级 artifact 读取工具。
    expect(harness.mock.invocations[0]?.tools.map((declaration) => declaration.name)).toContain('tool.result.read');
    // 工具结果与 artifact 落库。
    expect(tool.calls).toHaveLength(1);
    expect(harness.artifacts.size).toBe(1);
    const stored = harness.artifacts.all()[0];
    expect(stored?.canonicalValue).toEqual({ value: 'ok' });
    // 第二次模型调用能看到 assistant 工具调用与 tool 结果消息。
    const secondMessages = harness.mock.invocations[1]?.messages ?? [];
    expect(secondMessages.some((message) => message.role === 'tool')).toBe(true);
    // 运行时 Run 只写摘要，不写步骤。
    const runId = result.runId;
    expect(harness.runStore.getRun(runId)?.kind).toBe('runtime');
    expect(lastRunStatus(harness.runStore, runId)).toBe('done');
    expect(harness.runStore.getSteps(runId)).toHaveLength(0);
    expect(harness.usageSink.all()).toHaveLength(2);
  });

  it('工具失败以结构化错误回传模型，Run 可继续完成', async () => {
    const tool = createTestTool({ name: 'family.lexicon', throwError: '领域服务暂时不可用' });
    const harness = createTestHarness({
      tools: [tool],
      mockSteps: [
        { toolCalls: [{ name: 'family.lexicon', arguments: { q: '药' } }] },
        { text: '已按规则处理' },
      ],
    });
    const result = await harness.engine.runRuntime(createRuntimeRequest('ai.add_item'));
    expect(result.status).toBe('done');
    const toolMessage = harness.mock.invocations[1]?.messages.find((message) => message.role === 'tool');
    expect(toolMessage?.content).toContain('"code":"tool_error"');
    expect(toolMessage?.content).toContain('领域服务暂时不可用');
  });

  it('模型调用未授权工具时不执行并回传结构化错误', async () => {
    const allowed = createTestTool({ name: 'family.lexicon' });
    const forbidden = createTestTool({ name: 'search.execute' });
    const harness = createTestHarness({
      tools: [allowed, forbidden],
      mockSteps: [
        { toolCalls: [{ name: 'search.execute', arguments: { q: '药' } }] },
        { text: '改用规则' },
      ],
    });
    const result = await harness.engine.runRuntime(createRuntimeRequest('ai.add_item'));
    expect(result.status).toBe('done');
    expect(forbidden.calls).toHaveLength(0);
    const toolMessage = harness.mock.invocations[1]?.messages.find((message) => message.role === 'tool');
    expect(toolMessage?.content).toContain('工具未授权或不存在');
  });

  it('工具串行执行（第二个工具在第一个完成后才开始）', async () => {
    const events: string[] = [];
    const toolA = createTestTool({
      name: 'a.read',
      execute: async () => {
        events.push('a-start');
        await delay(20);
        events.push('a-end');
        return { value: 'a' };
      },
    });
    const toolB = createTestTool({
      name: 'b.read',
      execute: async () => {
        events.push('b-start');
        return { value: 'b' };
      },
    });
    const harness = createTestHarness({
      tools: [toolA, toolB],
      profile: createTestProfile({ tools: ['a.read', 'b.read'] }),
      mockSteps: [
        { toolCalls: [{ name: 'a.read', arguments: {} }, { name: 'b.read', arguments: {} }] },
        { text: '完成' },
      ],
    });
    const result = await harness.engine.runRuntime(createRuntimeRequest('ai.add_item'));
    expect(result.status).toBe('done');
    expect(events).toEqual(['a-start', 'a-end', 'b-start']);
  });
});

describe('RunEngine 输出校验与修复', () => {
  it('非法输出在预算内修复一次后成功', async () => {
    const harness = createTestHarness({
      mockSteps: [{ text: '不是 JSON' }, { text: '{"ok":true}' }],
    });
    const result = await harness.engine.runRuntime(
      createRuntimeRequest('ai.add_item', { outputSchema: OK_SCHEMA }),
    );
    expect(result.status).toBe('done');
    expect(result.output).toEqual({ ok: true });
    expect(result.outputText).toBeNull();
    expect(harness.mock.callCount).toBe(2);
    const repairMessage = harness.mock.invocations[1]?.messages.find(
      (message) => message.role === 'user' && message.content.includes('未通过校验'),
    );
    expect(repairMessage).toBeDefined();
  });

  it('修复后仍非法则失败为 schema_invalid（不假装成功）', async () => {
    const harness = createTestHarness({ mockSteps: [{ text: 'bad' }, { text: 'still bad' }] });
    const result = await harness.engine.runRuntime(
      createRuntimeRequest('ai.add_item', { outputSchema: OK_SCHEMA }),
    );
    expect(result.status).toBe('failed');
    expect(result.failure?.code).toBe('schema_invalid');
    expect(result.output).toBeNull();
    expect(harness.mock.callCount).toBe(2);
  });

  it('纯文本输出为空时按 schema_invalid 处理', async () => {
    const harness = createTestHarness({ mockSteps: [{ text: '   ' }, { text: ' ' }] });
    const result = await harness.engine.runRuntime(createRuntimeRequest('ai.add_item'));
    expect(result.status).toBe('failed');
    expect(result.failure?.code).toBe('schema_invalid');
  });
});

describe('RunEngine 预算、取消与校验', () => {
  it('模型调用次数超限时失败为 budget_exceeded', async () => {
    const harness = createTestHarness({
      mockSteps: [{ toolCalls: [{ name: 'family.lexicon', arguments: {} }] }, { text: '不应执行' }],
    });
    const result = await harness.engine.runRuntime(
      createRuntimeRequest('ai.add_item', { budget: { maxModelCalls: 1 } }),
    );
    expect(result.status).toBe('failed');
    expect(result.failure?.code).toBe('budget_exceeded');
    expect(harness.mock.callCount).toBe(1);
  });

  it('外部取消信号使运行时 Run 进入 canceled 终态', async () => {
    const harness = createTestHarness({ mockSteps: [{ text: '太慢', delayMs: 100 }] });
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 10);
    const result = await harness.engine.runRuntime(createRuntimeRequest('ai.add_item'), {
      signal: controller.signal,
    });
    expect(result.status).toBe('canceled');
    expect(result.failure).toBeNull();
    expect(lastRunStatus(harness.runStore, result.runId)).toBe('canceled');
  });

  it('运行时只能执行运行时 Profile，且必须使用家庭作用域', async () => {
    const productionProfile = createTestProfile({ id: 'ai.model_author', host: 'production', capability: 'model.author' });
    const harness = createTestHarness({
      profile: productionProfile,
      mockSteps: [{ text: 'ok' }],
    });
    await expect(harness.engine.runRuntime(createRuntimeRequest('ai.model_author'))).rejects.toMatchObject({
      code: 'profile_host_mismatch',
    });
    const runtimeHarness = createTestHarness({ mockSteps: [{ text: 'ok' }] });
    await expect(
      runtimeHarness.engine.runRuntime(
        createRuntimeRequest('ai.add_item', { scope: { kind: 'system' } }),
      ),
    ).rejects.toMatchObject({ code: 'invalid_request' });
  });

  it('非法 Prompt 绑定与非法输出 schema 在启动前失败', async () => {
    const harness = createTestHarness({ mockSteps: [{ text: 'ok' }] });
    await expect(
      harness.engine.runRuntime(
        createRuntimeRequest('ai.add_item', {
          promptBinding: { promptVersion: ' ', outputSchemaVersion: 's', generationParams: {} },
        }),
      ),
    ).rejects.toBeInstanceOf(HarnessRunError);
    await expect(
      harness.engine.runRuntime(
        createRuntimeRequest('ai.add_item', {
          outputSchema: { type: 'object', properties: { a: { $ref: '#/$defs/a' } } } as never,
        }),
      ),
    ).rejects.toBeInstanceOf(HarnessRunError);
  });

  it('管理端工具开关关闭后模型无法调用该工具', async () => {
    const lexicon = createTestTool({ name: 'family.lexicon' });
    const search = createTestTool({ name: 'search.execute' });
    const harness = createTestHarness({
      tools: [lexicon, search],
      profile: createTestProfile({ tools: ['family.lexicon', 'search.execute'] }),
      mockSteps: [
        { toolCalls: [{ name: 'search.execute', arguments: {} }] },
        { text: '仅用家庭词表完成' },
      ],
    });
    const result = await harness.engine.runRuntime(
      createRuntimeRequest('ai.add_item', { toolSwitches: { 'search.execute': false } }),
    );
    expect(result.status).toBe('done');
    expect(search.calls).toHaveLength(0);
    expect(harness.mock.invocations[0]?.tools.map((declaration) => declaration.name)).not.toContain('search.execute');
    const toolMessage = harness.mock.invocations[1]?.messages.find((message) => message.role === 'tool');
    expect(toolMessage?.content).toContain('工具未授权或不存在');
  });

  it('未知工具开关在 Run 启动时失败（不静默忽略）', async () => {
    const harness = createTestHarness({ mockSteps: [{ text: 'ok' }] });
    await expect(
      harness.engine.runRuntime(
        createRuntimeRequest('ai.add_item', { toolSwitches: { 'missing.tool': false } }),
      ),
    ).rejects.toMatchObject({ code: 'switch_unknown' });
  });
});

describe('RunEngine 运行时摘要', () => {
  it('运行摘要只包含计数与版本，不含消息正文', async () => {
    const harness = createTestHarness({ mockSteps: [{ text: '收纳完成' }] });
    const result = await harness.engine.runRuntime(createRuntimeRequest('ai.add_item'));
    const created = harness.runStore.getRun(result.runId);
    expect(created?.status).toBe('running');
    const summary = JSON.stringify(created?.inputSummary ?? {});
    expect(summary).toContain('prompt-v1');
    expect(summary).not.toContain('帮我把这盒药归类');
    const history = harness.runStore.getPatchHistory(result.runId);
    const finalPatch = history[history.length - 1];
    expect(finalPatch?.status).toBe('done');
    expect(JSON.stringify(finalPatch?.outputSummary ?? {})).toContain('hasStructuredOutput');
  });

  it('失败 Run 写入结构化失败摘要', async () => {
    const harness = createTestHarness({ mockSteps: [{ error: 'refusal' }] });
    const result = await harness.engine.runRuntime(createRuntimeRequest('ai.add_item'));
    expect(result.status).toBe('failed');
    const history = harness.runStore.getPatchHistory(result.runId);
    const finalPatch = history[history.length - 1];
    expect(finalPatch?.failure?.code).toBe('provider_refusal');
  });
});
