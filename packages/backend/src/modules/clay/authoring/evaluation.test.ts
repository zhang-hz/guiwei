/**
 * 九维评价、阻断、服务端计分/决定、作者反馈、不可用与检查重试测试。
 *
 * 覆盖：九维 correct/wrong 规则、critical 一票否决、硬维度 major、总分阈值、
 * 不可用=检查未完成（不判失败）、只重试评价且复用技术阶段、证据 attempt/身份版本化、
 * 失败证据不可改写为通过、反馈只传 correct/wrong 且不截断。
 */
import { describe, expect, it } from 'vitest';

import {
  applyEvaluationRules,
  buildEvaluationFeedback,
  hashTargetSnapshot,
  isEvaluationIncomplete,
  readEvaluationDetails,
  retryClayEvaluation,
  summarizeEvaluation,
} from './evaluation.js';
import type {
  ClayEvaluationDimensionKey,
  ClayEvaluationEvidence,
  ClayEvaluationPort,
  ClayEvaluationRequest,
  ClayEvaluationResult,
  ClayEvaluationWrong,
  ClayImageIdentity,
} from './ports.js';

/** 可变九维结构（测试内逐维替换；对外仍按只读详情消费）。 */
type MutableDetails = Record<
  ClayEvaluationDimensionKey,
  { correct: string[]; wrong: ClayEvaluationWrong[] }
>;

/** 九维通过详情（每维一个正确特征，无错误）。 */
function goodDetails(): MutableDetails {
  return {
    signature: { correct: ['方盒轮廓 + 抽取口'], wrong: [] },
    coreParams: { correct: ['长宽高贴合目标'], wrong: [] },
    structure: { correct: ['顶面抽取口真实开口'], wrong: [] },
    pose: { correct: ['平放，+Y 顶面朝上'], wrong: [] },
    proportion: { correct: ['主体三轴比例正确'], wrong: [] },
    viewConsistency: { correct: ['五视图一致'], wrong: [] },
    style: { correct: ['哑光、明度有层次'], wrong: [] },
    readability: { correct: ['hero 完整入画'], wrong: [] },
    requirements: { correct: ['带抽取口'], wrong: [] },
  };
}

/** 五视图身份。 */
function imageIdentity(): ClayImageIdentity {
  const images = (['hero', 'front', 'right', 'back', 'left'] as const).map((view) => ({
    view,
    fileId: `file-${view}`,
    sha256: 'a'.repeat(64),
    width: 1024,
    height: 1024,
  }));
  return {
    images,
    rendererVersion: 'clay-three/2',
    viewSetVersion: 'five-view/1',
    imageIdentityHash: 'i'.repeat(64),
  };
}

/** 评价请求。 */
function request(attempt = 0): ClayEvaluationRequest {
  return {
    target: {
      name: '抽纸盒',
      category: 'paper',
      explicitRequirements: '带抽取口',
      referenceFileIds: ['file-ref'],
      dimsCm: [20, 10, 12],
      color: '#d8c7b2',
    },
    sourceHash: 's'.repeat(64) as ClayEvaluationRequest['sourceHash'],
    irHash: 'r'.repeat(64) as ClayEvaluationRequest['irHash'],
    ir: {} as ClayEvaluationRequest['ir'],
    imageIdentity: imageIdentity(),
    measurement: { nodes: 4, parts: 3, triangles: 1004 },
    gateSummary: { ok: true, errorCount: 0, warningCount: 0 },
    revision: null,
    attempt,
  };
}

/** 证据（ok）。 */
function okEvidence(input: ClayEvaluationRequest): ClayEvaluationEvidence {
  return {
    status: 'ok',
    rubricVersion: 'clay-rubric/6',
    promptVersion: 'clay-evaluate/9',
    outputSchemaVersion: 'clay-evaluation-output/4',
    callVersion: 'cv1:test#p=clay-evaluate/9#s=clay-evaluation-output/4',
    providerId: 'test',
    model: 'vision',
    targetSnapshotHash: hashTargetSnapshot(input.target),
    sourceHash: input.sourceHash,
    irHash: input.irHash,
    imageIdentity: input.imageIdentity,
    revision: input.revision ?? null,
    generatedAt: new Date('2026-11-20T00:00:00Z').toISOString(),
    attempt: input.attempt ?? 0,
    unavailableCode: null,
  };
}

/** 证据（不可用）。 */
function unavailableEvidence(input: ClayEvaluationRequest): ClayEvaluationEvidence {
  return {
    ...okEvidence(input),
    status: 'unavailable',
    unavailableCode: 'review_output_invalid',
    callVersion: null,
    providerId: null,
    model: null,
  };
}

/** 成功结果。 */
function success(input: ClayEvaluationRequest): ClayEvaluationResult {
  return applyEvaluationRules({
    details: goodDetails(),
    notes: '目标：抽纸盒｜签名：方盒 + 抽取口｜第一印象：带开口方盒｜对照：一致｜根因：无',
    evidence: okEvidence(input),
  });
}

describe('九维评价规则与阻断', () => {
  it('通过：无错误、总分 1.00、服务端 approved', () => {
    const result = success(request());
    expect(result.available).toBe(true);
    if (!result.available) throw new Error('unreachable');
    expect(result.passed).toBe(true);
    expect(result.decision).toBe('approved');
    expect(result.score).toBe(1);
    expect(Object.keys(result.details)).toHaveLength(9);
    expect(result.issues).toEqual([]);
  });

  it('不可用≠通过≠失败：检查未完成，details 为 null', () => {
    const result: ClayEvaluationResult = {
      available: false,
      diagnostics: { code: 'review_output_invalid', message: '输出非法', retryable: false },
      evidence: unavailableEvidence(request()),
    };
    expect(isEvaluationIncomplete(result)).toBe(true);
    expect(result.evidence.status).toBe('unavailable');
    const summary = summarizeEvaluation(result);
    expect(summary.passed).toBe(false);
    expect(summary.decision).toBeNull();
    expect(summary.details).toBeNull();
  });

  it('critical 一票否决 → rejected（其他维度满分也不能抵消）', () => {
    const details = goodDetails();
    details.signature = {
      correct: [],
      wrong: [
        {
          severity: 'critical' as const,
          kind: 'target_identity_lost' as const,
          conclusion: '像封闭收纳盒，无法认出抽纸盒',
          evidence: ['hero：顶面无抽取口'],
        },
      ],
    };
    const result = applyEvaluationRules({
      details,
      notes: '目标：抽纸盒｜签名：缺失｜第一印象：封闭盒｜对照：身份丢失｜根因：无抽取口',
      evidence: okEvidence(request()),
    });
    expect(result.passed).toBe(false);
    expect(result.decision).toBe('rejected');
    expect(result.criticalDefects).toEqual([
      { kind: 'target_identity_lost', message: '像封闭收纳盒，无法认出抽纸盒' },
    ]);
    expect(result.issues).toEqual(['像封闭收纳盒，无法认出抽纸盒']);
  });

  it('硬维度 major → changes_requested；软维度 major 只影响分数', () => {
    const hard = goodDetails();
    hard.coreParams = {
      correct: [],
      wrong: [
        { severity: 'major' as const, conclusion: '抽纸口宽度明显偏小', evidence: ['front：顶面开口约 1/5'] },
      ],
    };
    const hardResult = applyEvaluationRules({
      details: hard,
      notes: '目标：抽纸盒｜签名：有｜第一印象：方盒｜对照：参数偏小｜根因：开口尺寸',
      evidence: okEvidence(request()),
    });
    expect(hardResult.decision).toBe('changes_requested');
    expect(hardResult.passed).toBe(false);
    expect(hardResult.score).toBe(0.93);

    const soft = goodDetails();
    soft.style = {
      correct: [],
      wrong: [{ severity: 'major' as const, conclusion: '明度层次不足', evidence: ['hero：只有 2 档明度'] }],
    };
    const softResult = applyEvaluationRules({
      details: soft,
      notes: '目标：抽纸盒｜签名：有｜第一印象：方盒｜对照：风格偏平｜根因：明度',
      evidence: okEvidence(request()),
    });
    expect(softResult.decision).toBe('approved');
    expect(softResult.score).toBe(0.97);
  });

  it('moderate 按 0.25 计分；critical 直接 0 分并拒绝', () => {
    const details = goodDetails();
    details.style = {
      correct: [],
      wrong: [{ severity: 'moderate' as const, conclusion: '明度层次偏弱', evidence: ['hero：两档明度'] }],
    };
    const moderate = applyEvaluationRules({
      details,
      notes: '目标：抽纸盒｜签名：有｜第一印象：方盒｜对照：风格偏弱｜根因：明度',
      suggestions: { positive: ['保留方盒轮廓'], negative: ['增强明暗层次'] },
      evidence: okEvidence(request()),
    });
    expect(moderate.score).toBe(0.99);
    expect(moderate.decision).toBe('approved');
    expect(moderate.suggestions).toEqual({ positive: ['保留方盒轮廓'], negative: ['增强明暗层次'] });

    details.signature = {
      correct: [],
      wrong: [
        {
          severity: 'critical' as const,
          kind: 'target_identity_lost',
          conclusion: '无法认出抽纸盒',
          evidence: ['hero：整体轮廓丢失'],
        },
      ],
    };
    const critical = applyEvaluationRules({
      details,
      notes: '目标：抽纸盒｜签名：丢失｜第一印象：方盒｜对照：无法对照｜根因：身份',
      evidence: okEvidence(request()),
    });
    expect(critical.score).toBe(0);
    expect(critical.decision).toBe('rejected');
  });

  it('无硬维度 major：0.79 达到 0.75 通过；低于 0.75 不通过', () => {
    const details = goodDetails();
    for (const key of ['pose', 'proportion', 'viewConsistency', 'style', 'readability'] as const) {
      details[key] = {
        correct: [],
        wrong: [{ severity: 'major' as const, conclusion: `${key} 明显错误`, evidence: ['front：部位'] }],
      };
    }
    const result = applyEvaluationRules({
      details,
      notes: '目标：抽纸盒｜签名：有｜第一印象：方盒｜对照：多处偏差｜根因：姿态与比例',
      evidence: okEvidence(request()),
    });
    // 软维度全 major：0.21 扣分 → 0.79，达到 0.75。
    expect(result.score).toBe(0.79);
    expect(result.decision).toBe('approved');
    details.signature = {
      correct: [],
      wrong: [1, 2, 3].map((index) => ({
        severity: 'minor' as const,
        conclusion: `签名细节 ${index}`,
        evidence: ['front：细节'],
      })),
    };
    const below = applyEvaluationRules({
      details,
      notes: '目标：抽纸盒｜签名：有｜第一印象：方盒｜对照：多处偏差｜根因：姿态与比例',
      evidence: okEvidence(request()),
    });
    // 再加 3 个 signature minor：0.79 - 0.06 = 0.73，低于 0.75。
    expect(below.score).toBe(0.73);
    expect(below.decision).toBe('changes_requested');
  });

  it('证据绑定目标/内容/图片/规则版本与 attempt', () => {
    const result = success(request(2));
    expect(result.evidence.targetSnapshotHash).toHaveLength(64);
    expect(result.evidence.sourceHash).toBe('s'.repeat(64));
    expect(result.evidence.irHash).toBe('r'.repeat(64));
    expect(result.evidence.imageIdentity.imageIdentityHash).toBe('i'.repeat(64));
    expect(result.evidence.rubricVersion).toBe('clay-rubric/6');
    expect(result.evidence.attempt).toBe(2);
  });
});

describe('作者反馈只传 correct/wrong', () => {
  it('构造「保留 / 需要修正」，带 severity 与 evidence，不传修复配方', () => {
    const details = goodDetails();
    details.signature = {
      correct: ['方盒轮廓'],
      wrong: [
        {
          severity: 'critical',
          kind: 'target_identity_lost',
          conclusion: '顶面抽取口缺失，像封闭盒',
          evidence: ['hero：顶面完整无开口', 'front：抽取口不存在'],
        },
      ],
    };
    const feedback = buildEvaluationFeedback(details, {
      positive: ['保留方盒主轮廓', '保留顶面开口方向'],
      negative: ['加深明暗层次', '缩小抽取口厚度'],
    });
    expect(feedback).toContain('保留：');
    expect(feedback).toContain('- signature: 方盒轮廓');
    expect(feedback).toContain('需要修正：');
    expect(feedback).toContain('- [critical] signature: 顶面抽取口缺失，像封闭盒');
    expect(feedback).toContain('证据：hero：顶面完整无开口；front：抽取口不存在');
    // 不包含服务端生成的问题/缺陷字段或尺寸处方。
    expect(feedback).toContain('保留建议：');
    expect(feedback).toContain('修正建议：');
    expect(feedback).toContain('保留方盒主轮廓');
    expect(feedback).not.toContain('should');
    expect(feedback).not.toContain('请改成');
  });

  it('反馈不截断：长文本完整保留', () => {
    const details = goodDetails();
    const long = `根因${'很长'.repeat(1_500)}`;
    details.structure = {
      correct: [],
      wrong: [{ severity: 'major' as const, conclusion: long, evidence: ['front：部位'] }],
    };
    const feedback = buildEvaluationFeedback(details);
    expect(feedback).toContain(long);
    expect(feedback.length).toBeGreaterThan(3_000);
  });

  it('检查点 details 读取：接受新字段与旧字段名，拒绝旧六维分数', () => {
    const details = goodDetails();
    expect(readEvaluationDetails(details)).not.toBeNull();
    expect(readEvaluationDetails({ ...details })).not.toBeNull();
    expect(readEvaluationDetails({ identity: 0.9, structure: 0.8 })).toBeNull();
    expect(readEvaluationDetails({ signature: { correct: [], wrong: [] } })).toBeNull();
  });
});

describe('检查重试（只重试评价）', () => {
  it('只接受 check_incomplete，且只调用评价端口并生成 attempt+1 新证据', async () => {
    const input = request(0);
    const failed = unavailableEvidence(input);
    let calls = 0;
    const port: ClayEvaluationPort = {
      async evaluate(next) {
        calls += 1;
        expect(next.attempt).toBe(1);
        expect(next.sourceHash).toBe(input.sourceHash);
        expect(next.irHash).toBe(input.irHash);
        return applyEvaluationRules({
          details: goodDetails(),
          notes: '目标：抽纸盒｜签名：有｜第一印象：方盒｜对照：一致｜根因：无',
          evidence: {
            ...okEvidence(next),
            attempt: 1,
            generatedAt: new Date('2026-11-20T00:00:01Z').toISOString(),
          },
        });
      },
    };
    const result = await retryClayEvaluation(port, {
      workspaceStatus: 'check_incomplete',
      evidence: failed,
      request: input,
      passedStages: ['authoring', 'validating', 'compiling', 'rendering'],
    });
    expect(calls).toBe(1);
    expect(result.available).toBe(true);
    expect(result.evidence.attempt).toBe(1);
    expect(result.evidence.generatedAt).not.toBe(failed.generatedAt);
  });

  it('非 check_incomplete / 已有通过证据 / 阶段缺失 / 身份不一致均拒绝', async () => {
    const input = request(0);
    const port: ClayEvaluationPort = { async evaluate() { return success(input); } };
    await expect(
      retryClayEvaluation(port, {
        workspaceStatus: 'ready_for_confirmation',
        evidence: unavailableEvidence(input),
        request: input,
        passedStages: ['authoring', 'validating', 'compiling', 'rendering'],
      }),
    ).rejects.toThrow('只有检查未完成');
    await expect(
      retryClayEvaluation(port, {
        workspaceStatus: 'check_incomplete',
        evidence: okEvidence(input),
        request: input,
        passedStages: ['authoring', 'validating', 'compiling', 'rendering'],
      }),
    ).rejects.toThrow('已有有效评价证据');
    await expect(
      retryClayEvaluation(port, {
        workspaceStatus: 'check_incomplete',
        evidence: unavailableEvidence(input),
        request: input,
        passedStages: ['authoring', 'validating'],
      }),
    ).rejects.toThrow('缺少已通过阶段');
    await expect(
      retryClayEvaluation(port, {
        workspaceStatus: 'check_incomplete',
        evidence: unavailableEvidence(input),
        request: { ...input, irHash: 'x'.repeat(64) as ClayEvaluationRequest['irHash'] },
        passedStages: ['authoring', 'validating', 'compiling', 'rendering'],
      }),
    ).rejects.toThrow('身份');
  });
});
