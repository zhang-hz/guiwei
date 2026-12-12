/**
 * 九维评价端口测试：服务端唯一总分/决定、critical 一票否决、硬维度 major、
 * 图片/输出不可用、参考照片进入多模态调用与 fail-closed 解析。
 */
import { describe, expect, it } from 'vitest';

import type { LlmCallRequest, LlmCallResult, LlmGateway } from '@guiwei/harness';

import {
  createClayEvaluationPort,
  evaluateClayModel,
  parseClayEvaluationText,
  type ClayEvaluationImageLoader,
} from './review-port.js';
import type { ClayEvaluationRequest } from './authoring/ports.js';

/** 五视图身份。 */
function request(): ClayEvaluationRequest {
  return {
    target: {
      name: '抽纸盒',
      category: 'paper',
      explicitRequirements: '带抽取口，不要封闭盒',
      referenceFileIds: ['ref-1'],
      dimsCm: [20, 10, 12],
      color: '#d8c7b2',
    },
    sourceHash: 's'.repeat(64) as ClayEvaluationRequest['sourceHash'],
    irHash: 'r'.repeat(64) as ClayEvaluationRequest['irHash'],
    ir: {} as ClayEvaluationRequest['ir'],
    imageIdentity: {
      images: (['hero', 'front', 'right', 'back', 'left'] as const).map((view) => ({
        view,
        fileId: `file-${view}`,
        sha256: 'a'.repeat(64),
        width: 1024,
        height: 1024,
      })),
      rendererVersion: 'clay-three/2',
      viewSetVersion: 'five-view/1',
      imageIdentityHash: 'i'.repeat(64),
    },
    measurement: { nodes: 4, parts: 3, triangles: 1004 },
    gateSummary: { ok: true, errorCount: 0, warningCount: 0 },
    revision: null,
    attempt: 0,
  };
}

/** 空维度（correct/wrong 都为空）。 */
function emptyDimensions(): Record<string, { context: string; correct: string[]; wrong: unknown[] }> {
  const context = 'Domain: Test | Evaluates: Test | Goal: Test';
  return {
    signature: { context, correct: [], wrong: [] },
    coreParams: { context, correct: [], wrong: [] },
    structure: { context, correct: [], wrong: [] },
    pose: { context, correct: [], wrong: [] },
    proportion: { context, correct: [], wrong: [] },
    viewConsistency: { context, correct: [], wrong: [] },
    style: { context, correct: [], wrong: [] },
    readability: { context, correct: [], wrong: [] },
    requirements: { context, correct: [], wrong: [] },
  };
}

/** 合法评价 JSON（不含 score/decision）。 */
function reviewJson(
  overrides: {
    readonly dimensions?: unknown;
    readonly notes?: string;
    readonly extra?: Record<string, unknown>;
  } = {},
): string {
  const dimensions = overrides.dimensions ?? emptyDimensions();
  const normalized =
    typeof dimensions === 'object' && dimensions !== null && !Array.isArray(dimensions)
      ? Object.fromEntries(
          Object.entries(dimensions).map(([key, value]) => [
            key,
            typeof value === 'object' && value !== null && !Array.isArray(value)
              ? {
                  context:
                    typeof (value as Record<string, unknown>)['context'] === 'string'
                      ? (value as Record<string, unknown>)['context']
                      : 'Domain: Test | Evaluates: Test | Goal: Test',
                  ...(value as Record<string, unknown>),
                }
              : value,
          ]),
        )
      : dimensions;
  return JSON.stringify({
    dimensions: normalized,
    notes:
      overrides.notes ??
      '目标：抽纸盒｜签名：方盒轮廓 + 顶面抽取口｜第一印象：一个带开口的方盒｜对照：有抽取口但偏小｜根因：抽取口尺寸不足',
    suggestions: { positive: [], negative: [] },
    ...overrides.extra,
  });
}

/** 图片加载器。 */
function loader(options: { readonly missingView?: string; readonly missingReference?: boolean } = {}): ClayEvaluationImageLoader & {
  readonly calls: { fileId: string; kind: string }[];
} {
  const calls: { fileId: string; kind: string }[] = [];
  return {
    calls,
    async loadImage(input) {
      calls.push({ fileId: input.fileId, kind: input.kind });
      if (input.kind === 'reference' && options.missingReference === true) return null;
      if (input.view === options.missingView) return null;
      return { mediaType: 'image/webp', base64: 'AAAA', bytes: 3 };
    },
  };
}

/** 网关。 */
function gateway(options: { readonly text?: string; readonly finishReason?: 'stop' | 'length' } = {}): LlmGateway & {
  readonly requests: LlmCallRequest[];
} {
  const requests: LlmCallRequest[] = [];
  const result: LlmCallResult = {
    ok: true,
    callVersion: 'cv1:test/vision#p=clay-evaluate/9#s=clay-evaluation-output/4',
    providerId: 'test',
    model: 'vision',
    fallbackUsed: false,
    costMicros: 10,
    latencyMs: 10,
    attempts: [],
    response: {
      text: options.text ?? reviewJson(),
      toolCalls: [],
      finishReason: options.finishReason ?? 'stop',
      usage: { inputTokens: 100, outputTokens: 20, imageCount: 6 },
      model: 'vision',
    },
  };
  return {
    requests,
    async call(requestValue) {
      requests.push(requestValue);
      return result;
    },
  };
}

describe('九维评价端口', () => {
  it('通过：服务端生成唯一 score/decision，五视图 + 参考照片进入多模态调用', async () => {
    const gatewayFake = gateway();
    const loaderFake = loader();
    const result = await evaluateClayModel(
      { gateway: gatewayFake, imageLoader: loaderFake, runId: 'run-1', familyId: 'fam-1' },
      request(),
    );
    expect(result.available).toBe(true);
    if (!result.available) throw new Error('unreachable');
    expect(result.passed).toBe(true);
    expect(result.decision).toBe('approved');
    expect(result.score).toBe(1);
    expect(Object.keys(result.details)).toHaveLength(9);
    expect(result.details.signature.context).toContain('Domain:');
    expect(result.suggestions).toEqual({ positive: [], negative: [] });
    expect(loaderFake.calls).toHaveLength(6);
    expect(loaderFake.calls.filter((call) => call.kind === 'reference')).toHaveLength(1);
    const message = gatewayFake.requests[0]?.messages[1];
    const system = gatewayFake.requests[0]?.messages[0];
    expect(message?.parts).toHaveLength(6);
    // 目标数据在 system 消息中，user 只保留五视图/第一印象，且不允许“先不要读第二部分”式跳过。
    expect(system?.content).toContain('抽纸盒');
    expect(system?.content).toContain('20×10×12 cm');
    expect(system?.content).toContain('已在本 system 消息中提供');
    expect(message?.content).not.toContain('抽纸盒');
    expect(message?.content).not.toContain('先不要读');
    expect(message?.content).not.toContain('【第二部分');
    expect(gatewayFake.requests[0]?.responseSchema).not.toBeNull();
    // 评价版本含 `/`，必须原样进入网关请求与证据（callVersion 序列化不 sanitize）。
    expect(gatewayFake.requests[0]?.promptVersion).toBe('clay-evaluate/9');
    expect(gatewayFake.requests[0]?.outputSchemaVersion).toBe('clay-evaluation-output/4');
    expect(gatewayFake.requests[0]?.maxAttempts).toBe(1);
    expect(result.evidence.promptVersion).toBe('clay-evaluate/9');
    expect(result.evidence.outputSchemaVersion).toBe('clay-evaluation-output/4');
    expect(result.evidence.rubricVersion).toBe('clay-rubric/6');
    expect(result.evidence.imageIdentity.imageIdentityHash).toBe('i'.repeat(64));
    // 默认评价预算 384000：完整评价 JSON 必须能在一个调用内完成。
    expect(gatewayFake.requests[0]?.generationParams.maxOutputTokens).toBe(384_000);
    expect(gatewayFake.requests[0]?.generationParams.reasoningEffort).toBe('high');
    expect(gatewayFake.requests[0]?.generationParams.thinkingEnabled).toBe(true);
  });

  it('服务端按 wrong 计分；硬维度 major → changes_requested', async () => {
    const dimensions = emptyDimensions();
    dimensions['signature'] = {
      correct: ['方盒轮廓', '顶面抽取口'],
      wrong: [],
    };
    dimensions['coreParams'] = {
      correct: [],
      wrong: [
        {
          severity: 'major',
          conclusion: '抽取口宽度明显小于真实抽纸盒',
          evidence: ['front：顶面开口宽度约占主体 1/5'],
        },
      ],
    };
    dimensions['requirements'] = {
      correct: ['不封闭'],
      wrong: [
        {
          severity: 'minor',
          conclusion: '主色略偏灰',
          evidence: ['hero：可见面主色偏灰'],
        },
      ],
    };
    const result = await evaluateClayModel(
      { gateway: gateway({ text: reviewJson({ dimensions }) }), imageLoader: loader(), runId: 'run-1', familyId: null },
      request(),
    );
    expect(result.available).toBe(true);
    if (!result.available) throw new Error('unreachable');
    // coreParams major：0.15×0.5=0.075；requirements minor：0.08×0.1=0.008 → 0.917 → 0.92。
    expect(result.score).toBe(0.92);
    expect(result.decision).toBe('changes_requested');
    expect(result.passed).toBe(false);
    expect(result.criticalDefects).toEqual([]);
    expect(result.issues).toEqual([
      '抽取口宽度明显小于真实抽纸盒',
      '主色略偏灰',
    ]);
  });

  it('critical 一票否决 → rejected，即使其它维度全对', async () => {
    const dimensions = emptyDimensions();
    dimensions['signature'] = {
      correct: [],
      wrong: [
        {
          severity: 'critical',
          kind: 'target_identity_lost',
          conclusion: '像封闭收纳盒，无法认出抽纸盒',
          evidence: ['hero：顶面无抽取口，整体为封闭方盒'],
        },
      ],
    };
    const result = await evaluateClayModel(
      {
        gateway: gateway({ text: reviewJson({ dimensions }) }),
        imageLoader: loader(),
        runId: 'run-1',
        familyId: null,
      },
      request(),
    );
    expect(result.available).toBe(true);
    if (!result.available) throw new Error('unreachable');
    // 任一 critical → score=0，decision=rejected。
    expect(result.score).toBe(0);
    expect(result.passed).toBe(false);
    expect(result.decision).toBe('rejected');
    expect(result.criticalDefects).toEqual([
      { kind: 'target_identity_lost', message: '像封闭收纳盒，无法认出抽纸盒' },
    ]);
  });

  it('notes 声称未提供目标 → review_target_missing 不可用且允许重试', async () => {
    const gatewayFake = gateway({
      text: reviewJson({
        notes:
          '目标：未提供目标名称与尺寸｜签名：方盒｜第一印象：一个方盒｜对照：无法对照｜根因：信息不足',
      }),
    });
    const result = await evaluateClayModel(
      { gateway: gatewayFake, imageLoader: loader(), runId: 'run-1', familyId: 'fam-1' },
      request(),
    );
    expect(result.available).toBe(false);
    if (result.available) throw new Error('unreachable');
    expect(result.diagnostics.code).toBe('review_target_missing');
    expect(result.diagnostics.retryable).toBe(true);
    expect(result.evidence.status).toBe('unavailable');
  });

  it('评价输出预算可容纳完整长 JSON，且部署可显式覆盖', async () => {
    const dimensions = emptyDimensions();
    dimensions['signature'] = {
      correct: Array.from({ length: 12 }, (_, index) => `正确特征 ${String(index + 1)}：${'轮廓清楚'.repeat(12)}`),
      wrong: Array.from({ length: 20 }, (_, index) => ({
        severity: 'minor',
        conclusion: `第 ${String(index + 1)} 条可定位观察，${'细节'.repeat(40)}`,
        evidence: [`front：部位 ${String(index + 1)}，${'轴/相对关系'.repeat(12)}`],
      })),
    };
    const longJson = reviewJson({ dimensions });
    // 完整 JSON 覆盖 20 条 wrong 与长 correct（约 2.7KB），由 384000 预算一次容纳。
    expect(longJson.length).toBeGreaterThan(2_500);
    const defaultGateway = gateway({ text: longJson });
    const result = await evaluateClayModel(
      { gateway: defaultGateway, imageLoader: loader(), runId: 'run-1', familyId: null },
      request(),
    );
    expect(result.available).toBe(true);
    expect(defaultGateway.requests[0]?.generationParams.maxOutputTokens).toBe(384_000);

    const overrideGateway = gateway();
    const overridden = await evaluateClayModel(
      {
        gateway: overrideGateway,
        imageLoader: loader(),
        runId: 'run-1',
        familyId: null,
        maxOutputTokens: 16_384,
      },
      request(),
    );
    expect(overridden.available).toBe(true);
    expect(overrideGateway.requests[0]?.generationParams.maxOutputTokens).toBe(16_384);
  });

  it('输出非法/截断/图片不可读/参考不可读 → 不可用（检查未完成）', async () => {
    const invalid = await evaluateClayModel(
      { gateway: gateway({ text: 'not json' }), imageLoader: loader(), runId: 'run-1', familyId: null },
      request(),
    );
    expect(invalid.available).toBe(false);
    expect(invalid.evidence.status).toBe('unavailable');

    const truncated = await evaluateClayModel(
      { gateway: gateway({ finishReason: 'length' }), imageLoader: loader(), runId: 'run-1', familyId: null },
      request(),
    );
    expect(truncated.available).toBe(false);
    if (truncated.available) throw new Error('unreachable');
    expect(truncated.diagnostics.code).toBe('review_output_truncated');
    expect(truncated.diagnostics.retryable).toBe(true);

    const missingImage = await evaluateClayModel(
      { gateway: gateway(), imageLoader: loader({ missingView: 'back' }), runId: 'run-1', familyId: null },
      request(),
    );
    expect(missingImage.available).toBe(false);
    if (missingImage.available) throw new Error('unreachable');
    expect(missingImage.diagnostics.code).toBe('review_images_unavailable');

    const missingReference = await evaluateClayModel(
      { gateway: gateway(), imageLoader: loader({ missingReference: true }), runId: 'run-1', familyId: null },
      request(),
    );
    expect(missingReference.available).toBe(false);
    if (missingReference.available) throw new Error('unreachable');
    expect(missingReference.diagnostics.code).toBe('reference_unavailable');
    expect(missingReference.diagnostics.retryable).toBe(true);
  });

  it('解析 fail-closed：只接受九维 correct/wrong 与 notes，拒绝 score/decision/旧结构', () => {
    const missingDimension = emptyDimensions();
    delete missingDimension['pose'];
    expect(parseClayEvaluationText(reviewJson({ dimensions: missingDimension }))).toMatchObject({
      ok: false,
      code: 'review_output_invalid',
    });

    const extraDimension = { ...emptyDimensions(), usability: { correct: [], wrong: [] } };
    expect(parseClayEvaluationText(reviewJson({ dimensions: extraDimension })).ok).toBe(false);

    const invalidSeverity = emptyDimensions();
    invalidSeverity['signature'] = {
      correct: [],
      wrong: [{ severity: 'fatal', conclusion: '错误', evidence: ['front：部位'] }],
    };
    expect(parseClayEvaluationText(reviewJson({ dimensions: invalidSeverity })).ok).toBe(false);

    const criticalWithoutKind = emptyDimensions();
    criticalWithoutKind['signature'] = {
      correct: [],
      wrong: [{ severity: 'critical', conclusion: '身份丢失', evidence: ['hero：整体轮廓'] }],
    };
    expect(parseClayEvaluationText(reviewJson({ dimensions: criticalWithoutKind })).ok).toBe(false);

    const wrongWithoutEvidence = emptyDimensions();
    wrongWithoutEvidence['signature'] = {
      correct: [],
      wrong: [{ severity: 'major', conclusion: '结构错误', evidence: [] }],
    };
    expect(parseClayEvaluationText(reviewJson({ dimensions: wrongWithoutEvidence })).ok).toBe(false);

    const scoredDimension = { ...emptyDimensions(), signature: 0.9 };
    expect(parseClayEvaluationText(reviewJson({ dimensions: scoredDimension })).ok).toBe(false);

    expect(parseClayEvaluationText(reviewJson({ extra: { score: 0.9 } })).ok).toBe(false);
    expect(parseClayEvaluationText(reviewJson({ extra: { decision: 'approved' } })).ok).toBe(false);
    expect(parseClayEvaluationText(reviewJson({ notes: '通过' })).ok).toBe(false);
    expect(parseClayEvaluationText('{"decision":"approved"}').ok).toBe(false);

    // major/minor 可省略 kind；合法结构可解析。
    const nonCriticalKind = emptyDimensions();
    nonCriticalKind['signature'] = {
      correct: [],
      wrong: [
        {
          severity: 'major',
          kind: 'target_identity_lost',
          conclusion: '结构错误',
          evidence: ['front：部位'],
        },
      ],
    };
    expect(parseClayEvaluationText(reviewJson({ dimensions: nonCriticalKind })).ok).toBe(false);

    const missingContext = JSON.parse(reviewJson()) as {
      dimensions: { signature: { context?: string } };
    };
    delete missingContext.dimensions.signature.context;
    expect(parseClayEvaluationText(JSON.stringify(missingContext)).ok).toBe(false);

    expect(
      parseClayEvaluationText(
        reviewJson({
          notes:
            'Target: 抽纸盒 | Signature: 方盒 + 抽取口 | First Impression: 方盒 | Comparison: 抽取口偏小 | Root Cause: 尺寸',
        }),
      ).ok,
    ).toBe(true);

    const withoutSuggestions = JSON.parse(reviewJson()) as Record<string, unknown>;
    delete withoutSuggestions['suggestions'];
    expect(parseClayEvaluationText(JSON.stringify(withoutSuggestions)).ok).toBe(false);

    // moderate 合法；major/minor 可省略 kind。
    const moderate = emptyDimensions();
    moderate['style'] = {
      correct: [],
      wrong: [{ severity: 'moderate', conclusion: '明度层次偏弱', evidence: ['hero：两档明度'] }],
    };
    expect(parseClayEvaluationText(reviewJson({ dimensions: moderate })).ok).toBe(true);
    expect(parseClayEvaluationText(reviewJson()).ok).toBe(true);
  });

  it('评价端口只评价：不写绑定/发布', async () => {
    const port = createClayEvaluationPort({
      gateway: gateway(),
      imageLoader: loader(),
      runId: 'run-1',
      familyId: null,
    });
    const result = await port.evaluate(request());
    expect(result.available).toBe(true);
  });
});
