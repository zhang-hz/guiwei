/**
 * Run 命令与确认/发布分离测试。
 *
 * 覆盖：continue/check/confirm/cancel 前置状态与版本/hash 冲突；确认只产出绑定计划且
 * 明确不发布目录；目录发布独立且不改变物品绑定、不推进 Run。
 */
import { describe, expect, it } from 'vitest';

import {
  assertClayRunCommand,
  planClayConfirmation,
  planClayPublication,
  type ClayConfirmationRequest,
} from './run-commands.js';
import type { ClayEvaluationConclusion, ClayEvaluationEvidence } from './authoring/ports.js';

/** 评价证据。 */
function evidence(input: Partial<ClayEvaluationEvidence> = {}): ClayEvaluationEvidence {
  return {
    status: 'ok',
    rubricVersion: 'clay-rubric/6',
    promptVersion: 'clay-evaluate/9',
    outputSchemaVersion: 'clay-evaluation-output/4',
    callVersion: 'cv1:test#p=clay-evaluate/9#s=clay-evaluation-output/4',
    providerId: 'test',
    model: 'vision',
    targetSnapshotHash: 't'.repeat(64),
    sourceHash: 's'.repeat(64) as ClayEvaluationEvidence['sourceHash'],
    irHash: 'r'.repeat(64) as ClayEvaluationEvidence['irHash'],
    imageIdentity: {
      images: [],
      rendererVersion: 'clay-three/2',
      viewSetVersion: 'five-view/1',
      imageIdentityHash: 'i'.repeat(64),
    },
    revision: 3,
    generatedAt: '2026-11-20T00:00:00.000Z',
    attempt: 0,
    unavailableCode: null,
    ...input,
  };
}

/** 通过结论。 */
function approved(): ClayEvaluationConclusion {
  return {
    decision: 'approved',
    score: 0.9,
    details: {
      signature: { correct: ['签名'], wrong: [] },
      coreParams: { correct: ['参数'], wrong: [] },
      structure: { correct: ['结构'], wrong: [] },
      pose: { correct: ['姿态'], wrong: [] },
      proportion: { correct: ['比例'], wrong: [] },
      viewConsistency: { correct: ['视图'], wrong: [] },
      style: { correct: ['风格'], wrong: [] },
      readability: { correct: ['可读'], wrong: [] },
      requirements: { correct: ['要求'], wrong: [] },
    },
    criticalDefects: [],
    issues: [],
    notes: '通过',
  };
}

/** 确认请求。 */
function confirmRequest(overrides: Partial<ClayConfirmationRequest> = {}): ClayConfirmationRequest {
  return {
    runId: 'run-1',
    expectedWorkspaceVersion: 4,
    expectedSourceHash: 's'.repeat(64),
    revision: 3,
    evaluation: evidence(),
    conclusion: approved(),
    binding: {
      itemId: null,
      primaryColor: '#d8c7b2',
      displayDimsCm: [20, 10, 12],
      rotationY: 0,
    },
    ...overrides,
  };
}

describe('Run 命令守卫', () => {
  it('按工作区状态允许命令；版本/hash 冲突显式拒绝', () => {
    const base = {
      workspaceVersion: 2,
      expectedWorkspaceVersion: 2,
      sourceHash: 's'.repeat(64),
      expectedSourceHash: 's'.repeat(64),
      runStatus: 'waiting_human' as const,
    };
    expect(() =>
      assertClayRunCommand({ ...base, command: 'check', workspaceStatus: 'check_incomplete' }),
    ).not.toThrow();
    expect(() =>
      assertClayRunCommand({ ...base, command: 'confirm', workspaceStatus: 'check_incomplete' }),
    ).toThrow(/不允许/);
    expect(() =>
      assertClayRunCommand({ ...base, command: 'continue', workspaceStatus: 'needs_revision', workspaceVersion: 3 }),
    ).toThrow(/版本/);
    expect(() =>
      assertClayRunCommand({
        ...base,
        command: 'cancel',
        workspaceStatus: 'generating',
        sourceHash: 'x'.repeat(64),
      }),
    ).toThrow(/Source/);
    expect(() =>
      assertClayRunCommand({
        ...base,
        command: 'confirm',
        workspaceStatus: 'ready_for_confirmation',
        runStatus: 'done',
      }),
    ).toThrow(/终态/);
  });
});

describe('确认使用与目录发布分离', () => {
  it('确认计划明确不发布目录、不要求发布', () => {
    const plan = planClayConfirmation(confirmRequest());
    expect(plan.kind).toBe('confirm_usage');
    expect(plan.publishesCatalog).toBe(false);
    expect(plan.requiresPublication).toBe(false);
    expect(plan.revision).toBe(3);
    expect(plan.binding.itemId).toBeNull();
  });

  it('评价不可用/未通过/关键缺陷/revision 不一致 → 拒绝确认', () => {
    expect(() =>
      planClayConfirmation(confirmRequest({ evaluation: evidence({ status: 'unavailable', unavailableCode: 'x' }) })),
    ).toThrow(/不可用/);
    expect(() =>
      planClayConfirmation(confirmRequest({ conclusion: { ...approved(), decision: 'changes_requested' } })),
    ).toThrow(/未通过/);
    expect(() =>
      planClayConfirmation(confirmRequest({ conclusion: { ...approved(), criticalDefects: [{ kind: 'geometry_invalid', message: '破面' }] } })),
    ).toThrow(/关键缺陷/);
    expect(() => planClayConfirmation(confirmRequest({ revision: 4 }))).toThrow(/revision/);
  });

  it('目录发布计划独立：不改绑定、不推进 Run', () => {
    const plan = planClayPublication({ entryId: 'entry-1', revision: 3, actorUserId: 'user-1' });
    expect(plan.kind).toBe('catalog_publication');
    expect(plan.changesItemBinding).toBe(false);
    expect(plan.advancesRunStage).toBe(false);
  });
});
