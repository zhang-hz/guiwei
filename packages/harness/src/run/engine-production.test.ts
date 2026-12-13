/**
 * RunEngine 生产 Run 测试（Mock Provider，无网络、无数据库）。
 *
 * 覆盖：queued → running → 终态、检查点落库、人工闸门（家庭预览/系统审批）、
 * 拒绝/要求修订/通过、有界修订、执行切片与检查点恢复、排队期取消、照片字节不入检查点。
 */
import { describe, expect, it } from 'vitest';

import { DEFAULT_PRODUCTION_BUDGET } from '../contracts/profile.js';
import type { ProfileDefinition } from '../contracts/profile.js';
import type { HumanGateDecision } from '../contracts/run.js';
import {
  createRuntimeRequest,
  createTestHarness,
  createTestProfile,
  createTestTool,
} from '../testing/__fixtures__/harness-fixtures.js';
import { HarnessRunError } from './engine.js';

/** 输出 schema：要求 `{ok: boolean}`。 */
const OK_SCHEMA = {
  type: 'object',
  properties: { ok: { type: 'boolean' } },
  required: ['ok'],
  additionalProperties: false,
} as const;

/** 家庭预览 + 系统人工审批闸门。 */
const BOTH_GATE = {
  waitReasonByScope: { system: 'human_approval', family: 'family_preview' },
} as const;

/** 构造生产 Profile。 */
function createProductionProfile(overrides: Partial<ProfileDefinition> = {}): ProfileDefinition {
  return createTestProfile({
    id: 'ai.model_author',
    host: 'production',
    capability: 'model.author',
    tools: ['family.lexicon'],
    gate: BOTH_GATE,
    budget: { ...DEFAULT_PRODUCTION_BUDGET, maxRevisions: 2 },
    ...overrides,
  });
}

/** 构造允许审批通过的决定。 */
function approve(decisionId = 'dec-approve'): HumanGateDecision {
  return { decision: 'approved', decisionId, actorId: 'user-1' };
}

/** 构造拒绝决定。 */
function reject(decisionId = 'dec-reject'): HumanGateDecision {
  return { decision: 'rejected', decisionId, notes: '与参考差异过大' };
}

/** 构造要求修订决定。 */
function requestChanges(decisionId = 'dec-changes'): HumanGateDecision {
  return { decision: 'changes_requested', decisionId, notes: '请修正比例与把手' };
}

describe('生产 Run 生命周期与检查点', () => {
  it('无闸门时 queued → running → done，并写 run_steps', async () => {
    const harness = createTestHarness({
      profile: createProductionProfile({ gate: null }),
      mockSteps: [{ text: '{"ok":true}' }],
    });
    const created = await harness.engine.createProductionRun(
      createRuntimeRequest('ai.model_author', { outputSchema: OK_SCHEMA }),
    );
    expect(harness.runStore.getRun(created.runId)?.kind).toBe('production');
    expect(harness.runStore.getRun(created.runId)?.status).toBe('queued');
    expect(created.checkpoint.engine.spec.profileId).toBe('ai.model_author');
    expect(created.checkpoint.gate).toBeNull();
    const result = await harness.engine.executeProductionRun(created.runId);
    expect(result.status).toBe('done');
    expect(result.output).toEqual({ ok: true });
    expect(harness.runStore.getPatchHistory(created.runId).map((patch) => patch.status)).toEqual([
      'running',
      'done',
    ]);
    expect(harness.runStore.getSteps(created.runId).map((step) => step.type)).toEqual(['model']);
    expect(harness.runStore.peekCheckpoint(created.runId)?.engine.output).toEqual({ ok: true });
  });

  it('执行切片耗尽返回 running，可从检查点续跑且不重复工具调用', async () => {
    const tool = createTestTool({ name: 'family.lexicon' });
    const harness = createTestHarness({
      tools: [tool],
      profile: createProductionProfile({ gate: null }),
      mockSteps: [
        { toolCalls: [{ name: 'family.lexicon', arguments: { q: '药' } }] },
        { text: '完成' },
      ],
    });
    const { runId } = await harness.engine.createProductionRun(createRuntimeRequest('ai.model_author'));
    const first = await harness.engine.executeProductionRun(runId, { maxTurns: 1 });
    expect(first.status).toBe('running');
    expect(first.waitingHuman).toBe(false);
    expect(first.checkpoint.engine.turnIndex).toBe(1);
    expect(tool.calls).toHaveLength(1);
    expect(harness.runStore.getSteps(runId).map((step) => step.type)).toEqual(['model', 'tool']);
    const second = await harness.engine.continueProductionRun(runId);
    expect(second.status).toBe('done');
    expect(second.outputText).toBe('完成');
    expect(harness.mock.callCount).toBe(2);
    expect(tool.calls).toHaveLength(1);
    expect(harness.runStore.getSteps(runId).map((step) => step.type)).toEqual(['model', 'tool', 'model']);
    expect(harness.runStore.getPatchHistory(runId).map((patch) => patch.status)).toEqual([
      'running',
      'done',
    ]);
  });

  it('检查点不写入照片字节：多模态分片被替换为说明标记', async () => {
    const harness = createTestHarness({
      profile: createProductionProfile({ gate: null }),
      primaryCapabilities: { vision: true },
      mockSteps: [{ text: '{"ok":true}' }],
    });
    const created = await harness.engine.createProductionRun(
      createRuntimeRequest('ai.model_author', {
        outputSchema: OK_SCHEMA,
        messages: [
          {
            role: 'user',
            content: '参考照片',
            parts: [{ type: 'image', mediaType: 'image/jpeg', base64: 'BASE64_IMAGE_DATA' }],
          },
        ],
      }),
    );
    const serialized = JSON.stringify(created.checkpoint);
    expect(serialized).not.toContain('BASE64_IMAGE_DATA');
    expect(serialized).toContain('图片输入未写入检查点');
    for (const message of created.checkpoint.engine.transcript) {
      expect(message.parts).toBeUndefined();
    }
  });

  it('等待闸门期间从检查点重复执行返回 waiting_human（不重复调用模型）', async () => {
    const harness = createTestHarness({
      profile: createProductionProfile(),
      mockSteps: [{ text: '{"ok":true}' }],
    });
    const { runId } = await harness.engine.createProductionRun(
      createRuntimeRequest('ai.model_author', { outputSchema: OK_SCHEMA }),
    );
    const first = await harness.engine.executeProductionRun(runId);
    expect(first.waitingHuman).toBe(true);
    const second = await harness.engine.continueProductionRun(runId);
    expect(second.status).toBe('waiting_human');
    expect(harness.mock.callCount).toBe(1);
  });
});

describe('人工闸门决定', () => {
  it('家庭作用域进入 family_preview，批准后 done 且同意决定重放幂等', async () => {
    const harness = createTestHarness({
      profile: createProductionProfile(),
      mockSteps: [{ text: '{"ok":true}' }],
    });
    const { runId } = await harness.engine.createProductionRun(
      createRuntimeRequest('ai.model_author', { outputSchema: OK_SCHEMA }),
    );
    const waiting = await harness.engine.executeProductionRun(runId);
    expect(waiting.status).toBe('waiting_human');
    expect(waiting.gate?.waitReason).toBe('family_preview');
    expect(harness.runStore.getSteps(runId).some((step) => step.name === 'awaiting_gate')).toBe(true);
    const approved = await harness.engine.resumeProductionRun(runId, approve('dec-1'));
    expect(approved.status).toBe('done');
    expect(harness.runStore.getSteps(runId).some((step) => step.name === 'gate.decision')).toBe(true);
    const replay = await harness.engine.resumeProductionRun(runId, approve('dec-1'));
    expect(replay.status).toBe('done');
    expect(harness.mock.callCount).toBe(1);
    await expect(harness.engine.resumeProductionRun(runId, approve('dec-other'))).rejects.toBeInstanceOf(
      HarnessRunError,
    );
  });

  it('系统作用域进入 human_approval', async () => {
    const harness = createTestHarness({
      profile: createProductionProfile(),
      mockSteps: [{ text: '{"ok":true}' }],
    });
    const { runId } = await harness.engine.createProductionRun(
      createRuntimeRequest('ai.model_author', { outputSchema: OK_SCHEMA, scope: { kind: 'system' } }),
    );
    const waiting = await harness.engine.executeProductionRun(runId);
    expect(waiting.gate?.waitReason).toBe('human_approval');
  });

  it('拒绝使 Run 失败为 review_rejected，且不发布', async () => {
    const harness = createTestHarness({
      profile: createProductionProfile(),
      mockSteps: [{ text: '{"ok":true}' }],
    });
    const { runId } = await harness.engine.createProductionRun(
      createRuntimeRequest('ai.model_author', { outputSchema: OK_SCHEMA }),
    );
    await harness.engine.executeProductionRun(runId);
    const rejected = await harness.engine.resumeProductionRun(runId, reject('dec-r'));
    expect(rejected.status).toBe('failed');
    expect(rejected.failure?.code).toBe('review_rejected');
    expect(harness.runStore.getPatchHistory(runId).map((patch) => patch.status)).toEqual([
      'running',
      'waiting_human',
      'failed',
    ]);
  });

  it('要求修订后带意见继续迭代并再次进入闸门', async () => {
    const harness = createTestHarness({
      profile: createProductionProfile(),
      mockSteps: [{ text: '{"ok":true}' }, { text: '{"ok":true}' }],
    });
    const { runId } = await harness.engine.createProductionRun(
      createRuntimeRequest('ai.model_author', { outputSchema: OK_SCHEMA }),
    );
    await harness.engine.executeProductionRun(runId);
    const revised = await harness.engine.resumeProductionRun(runId, requestChanges('dec-c'));
    expect(revised.status).toBe('waiting_human');
    expect(revised.checkpoint.engine.revisionCount).toBe(1);
    expect(harness.mock.callCount).toBe(2);
    const feedback = harness.mock.invocations[1]?.messages.find(
      (message) => message.role === 'user' && message.content.includes('人工要求修订'),
    );
    expect(feedback).toBeDefined();
    const approved = await harness.engine.resumeProductionRun(runId, approve('dec-2'));
    expect(approved.status).toBe('done');
  });

  it('超过修订上限时失败为 revision_limit', async () => {
    const harness = createTestHarness({
      profile: createProductionProfile({ budget: { ...DEFAULT_PRODUCTION_BUDGET, maxRevisions: 0 } }),
      mockSteps: [{ text: '{"ok":true}' }],
    });
    const { runId } = await harness.engine.createProductionRun(
      createRuntimeRequest('ai.model_author', { outputSchema: OK_SCHEMA }),
    );
    await harness.engine.executeProductionRun(runId);
    const limited = await harness.engine.resumeProductionRun(runId, requestChanges('dec-c'));
    expect(limited.status).toBe('failed');
    expect(limited.failure?.code).toBe('revision_limit');
    expect(harness.mock.callCount).toBe(1);
  });

  it('未进入闸门时注入决定被拒绝', async () => {
    const harness = createTestHarness({
      profile: createProductionProfile(),
      mockSteps: [{ text: '{"ok":true}' }],
    });
    const { runId } = await harness.engine.createProductionRun(createRuntimeRequest('ai.model_author'));
    await expect(harness.engine.resumeProductionRun(runId, approve())).rejects.toMatchObject({
      code: 'run_not_waiting_human',
    });
  });
});

describe('取消语义', () => {
  it('等待人工时取消 Run，记录取消步骤且不再产生模型调用', async () => {
    const harness = createTestHarness({
      profile: createProductionProfile(),
      mockSteps: [{ text: '{"ok":true}' }],
    });
    const { runId } = await harness.engine.createProductionRun(
      createRuntimeRequest('ai.model_author', { outputSchema: OK_SCHEMA }),
    );
    await harness.engine.executeProductionRun(runId);
    const status = await harness.engine.cancelRun(runId, '家庭管理员取消');
    expect(status).toBe('canceled');
    expect((await harness.runStore.loadRun(runId))?.status).toBe('canceled');
    expect(harness.runStore.getSteps(runId).some((step) => step.name === 'run.cancel')).toBe(true);
    expect(harness.mock.callCount).toBe(1);
    expect(await harness.engine.cancelRun(runId)).toBe('canceled');
  });

  it('排队期取消直接终态且不写 run_steps', async () => {
    const harness = createTestHarness({
      profile: createProductionProfile(),
      mockSteps: [{ text: '{"ok":true}' }],
    });
    const { runId } = await harness.engine.createProductionRun(createRuntimeRequest('ai.model_author'));
    expect(await harness.engine.cancelRun(runId)).toBe('canceled');
    expect((await harness.runStore.loadRun(runId))?.status).toBe('canceled');
    expect(harness.runStore.getSteps(runId)).toHaveLength(0);
  });
});
