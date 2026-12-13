/**
 * Clay 九维评价规则、阻断判定、作者反馈与检查重试。
 *
 * 职责：把评价端口的原始结果收敛为「通过 / 不通过 / 不可用」三类结论，由服务端生成唯一
 * score/decision/criticalDefects/issues；从 correct/wrong 构造作者可用的保留/修正反馈；
 * 提供只重试评价、复用已通过技术阶段的检查重试入口。
 *
 * 边界：本模块是纯规则与编排，不加载图片、不调用 Provider；Provider 调用在评价端口实现。
 * 依赖方向：只依赖 `profile.ts`/`ports.ts` 与 node:crypto。
 *
 * 权威设计：`docs/architecture/implementation/clay-model-generator-design.md` §6、
 * `docs/architecture/implementation/model-harness.md` §3.1/§10。
 */
import { createHash } from 'node:crypto';

import {
  CLAY_EVALUATION_RUBRIC_VERSION,
  CLAY_EVALUATION_PROMPT_VERSION,
  collectEvaluationCriticalDefects,
  collectEvaluationIssues,
  computeEvaluationScore,
  resolveEvaluationDecision,
} from './profile.js';
import {
  CLAY_EVALUATION_DIMENSIONS,
  type ClayCriticalDefectKind,
  type ClayEvaluationDimensionKey,
  type ClayEvaluationDimensionResult,
  type ClayEvaluationDimensions,
  type ClayEvaluationEvidence,
  type ClayEvaluationWrong,
  type ClayEvaluationPort,
  type ClayEvaluationRequest,
  type ClayEvaluationResult,
  type ClayEvaluationSuccess,
  type ClayEvaluationSuggestions,
  type ClayImageIdentity,
  type ClayTargetSnapshot,
} from './ports.js';

/**
 * 计算目标快照哈希（评价证据绑定输入）。
 *
 * @param target 目标快照。
 * @returns 64 位小写十六进制哈希。
 */
export function hashTargetSnapshot(target: ClayTargetSnapshot): string {
  const canonical = {
    name: target.name,
    category: target.category,
    explicitRequirements: target.explicitRequirements,
    referenceFileIds: [...target.referenceFileIds],
    dimsCm: [...target.dimsCm],
    color: target.color,
  };
  return createHash('sha256').update(JSON.stringify(canonical), 'utf8').digest('hex');
}

/**
 * 判断评价结果是否阻断进入 drafting。
 *
 * @param result 评价结果。
 * @returns 通过返回 `false`；不通过或不可用返回 `true`。
 */
export function evaluationBlocksDrafting(result: ClayEvaluationResult): boolean {
  if (!result.available) return true;
  return !result.passed;
}

/**
 * 判断评价是否不可用（检查未完成）。
 *
 * @param result 评价结果。
 * @returns 不可用返回 `true`。
 */
export function isEvaluationIncomplete(result: ClayEvaluationResult): boolean {
  return !result.available;
}

/** 构造评价请求的稳定输入摘要（不含图片字节）。 */
export interface ClayEvaluationInput {
  /** 目标快照。 */
  readonly target: ClayTargetSnapshot;
  /** Source 身份。 */
  readonly sourceHash: string;
  /** IR 身份。 */
  readonly irHash: string;
  /** 五视图身份。 */
  readonly imageIdentity: ClayImageIdentity;
  /** 测量与门禁。 */
  readonly measurement: ClayEvaluationRequest['measurement'];
  /** 门禁摘要。 */
  readonly gateSummary: ClayEvaluationRequest['gateSummary'];
  /** 候选 IR。 */
  readonly ir: ClayEvaluationRequest['ir'];
  /** 已写 revision（drafting 前为 null）。 */
  readonly revision?: number | null;
}

/**
 * 创建评价请求（绑定目标/内容/图片/规则版本）。
 *
 * @param input 目标、身份、测量与门禁。
 * @param attempt 检查重试次数（0 起）。
 * @returns 评价端口请求。
 */
export function createEvaluationRequest(
  input: ClayEvaluationInput,
  attempt = 0,
): ClayEvaluationRequest {
  return {
    target: input.target,
    sourceHash: input.sourceHash as ClayEvaluationRequest['sourceHash'],
    irHash: input.irHash as ClayEvaluationRequest['irHash'],
    ir: input.ir,
    imageIdentity: input.imageIdentity,
    measurement: input.measurement,
    gateSummary: input.gateSummary,
    revision: input.revision ?? null,
    attempt,
  };
}

/** 检查重试输入（只复用已通过的技术阶段与工作内容）。 */
export interface ClayEvaluationRetryInput {
  /** 当前工作区状态；只接受 `check_incomplete`。 */
  readonly workspaceStatus: 'check_incomplete' | string;
  /** 原评价证据（不可用）。 */
  readonly evidence: ClayEvaluationEvidence;
  /** 原评价请求（含目标/内容/图片身份）。 */
  readonly request: ClayEvaluationRequest;
  /** 已通过的技术阶段（用于断言不重新创作）。 */
  readonly passedStages: readonly string[];
}

/**
 * 只重试未完成的评价检查。
 *
 * @param port 评价端口。
 * @param input 当前状态与已通过阶段。
 * @returns 新评价结果（证据 attempt+1、generatedAt 更新；身份不匹配时不调用端口）。
 * @throws Error 工作区不是 `check_incomplete`、证据非不可用、已通过阶段不完整或身份不匹配时抛出。
 */
export async function retryClayEvaluation(
  port: ClayEvaluationPort,
  input: ClayEvaluationRetryInput,
): Promise<ClayEvaluationResult> {
  if (input.workspaceStatus !== 'check_incomplete') {
    throw new Error(`只有检查未完成的工作区允许重试评价（当前 ${input.workspaceStatus}）`);
  }
  if (input.evidence.status !== 'unavailable') {
    throw new Error('已有有效评价证据，不允许改写为通过');
  }
  const required = ['validating', 'compiling', 'rendering'];
  for (const stage of required) {
    if (!input.passedStages.includes(stage)) {
      throw new Error(`检查重试缺少已通过阶段：${stage}`);
    }
  }
  if (
    input.evidence.sourceHash !== input.request.sourceHash ||
    input.evidence.irHash !== input.request.irHash ||
    input.evidence.imageIdentity.imageIdentityHash !== input.request.imageIdentity.imageIdentityHash
  ) {
    throw new Error('检查重试的内容/图片身份与评价证据不一致');
  }
  const attempt = (input.request.attempt ?? 0) + 1;
  return port.evaluate({ ...input.request, attempt });
}

/** 评价结果摘要（写 Run 结果/工作区状态；不含图片字节）。 */
export interface ClayEvaluationSummary {
  /** 是否可用。 */
  readonly available: boolean;
  /** 是否通过（不可用时 false）。 */
  readonly passed: boolean;
  /** 决定（不可用时 null）。 */
  readonly decision: 'approved' | 'changes_requested' | 'rejected' | null;
  /** 总分（不可用时 null）。 */
  readonly score: number | null;
  /** 九维 correct / wrong 详情（不可用时 null）。 */
  readonly details: ClayEvaluationSuccess['details'] | null;
  /** 关键缺陷数。 */
  readonly criticalDefectCount: number;
  /** 问题。 */
  readonly issues: readonly string[];
  /** 证据身份。 */
  readonly evidence: ClayEvaluationEvidence;
}

/**
 * 把评价结果收敛为摘要。
 *
 * @param result 评价结果。
 * @returns 不含图片字节的摘要。
 */
export function summarizeEvaluation(result: ClayEvaluationResult): ClayEvaluationSummary {
  if (!result.available) {
    return {
      available: false,
      passed: false,
      decision: null,
      score: null,
      details: null,
      criticalDefectCount: 0,
      issues: [],
      evidence: result.evidence,
    };
  }
  return {
    available: true,
    passed: result.passed,
    decision: result.decision,
    score: result.score,
    details: result.details,
    criticalDefectCount: result.criticalDefects.length,
    issues: result.issues,
    evidence: result.evidence,
  };
}

/**
 * 由九维 details 构造通过/不通过结论（score/decision/缺陷/问题全部由服务端生成）。
 *
 * @param input 九维 correct / wrong、notes、证据身份与规则版本。
 * @returns 评价成功结果（可用）。
 */
export function applyEvaluationRules(input: {
  readonly details: ClayEvaluationDimensions;
  readonly notes: string;
  readonly suggestions?: ClayEvaluationSuggestions;
  readonly evidence: Omit<ClayEvaluationEvidence, 'status' | 'unavailableCode' | 'rubricVersion' | 'promptVersion'>;
}): ClayEvaluationSuccess {
  const score = computeEvaluationScore(input.details);
  const decision = resolveEvaluationDecision(input.details);
  return {
    available: true,
    passed: decision === 'approved',
    decision,
    details: input.details,
    score,
    criticalDefects: collectEvaluationCriticalDefects(input.details),
    issues: collectEvaluationIssues(input.details),
    notes: input.notes,
    suggestions: input.suggestions ?? { positive: [], negative: [] },
    evidence: {
      ...input.evidence,
      status: 'ok',
      rubricVersion: CLAY_EVALUATION_RUBRIC_VERSION,
      promptVersion: CLAY_EVALUATION_PROMPT_VERSION,
      unavailableCode: null,
    },
  };
}

/**
 * 从检查点/工作区结构读取九维 details（只读校验；用于反馈与投影）。
 *
 * @remarks 接受旧检查点的 `dimensions` 字段名，但只有它具备完整九维 correct/wrong 形状时
 * 才返回；旧六维分数（number）返回 null，调用方回退通用文案，不猜测内容。
 *
 * @param value 原始 JSON 值。
 * @returns 九维详情或 null（结构不完整/非法）。
 */
export function readEvaluationDetails(value: unknown): ClayEvaluationDimensions | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const details = {} as Record<ClayEvaluationDimensionKey, ClayEvaluationDimensionResult>;
  for (const key of CLAY_EVALUATION_DIMENSIONS) {
    const raw = record[key];
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
    const dimension = raw as Record<string, unknown>;
    if (!Array.isArray(dimension['correct']) || !Array.isArray(dimension['wrong'])) return null;
    const correct: string[] = [];
    for (const item of dimension['correct']) {
      if (typeof item !== 'string') return null;
      const text = item.trim();
      if (text.length > 0) correct.push(text);
    }
    const wrong: ClayEvaluationWrong[] = [];
    for (const item of dimension['wrong']) {
      if (typeof item !== 'object' || item === null || Array.isArray(item)) return null;
      const entry = item as Record<string, unknown>;
      const severity = entry['severity'];
      if (severity !== 'critical' && severity !== 'major' && severity !== 'moderate' && severity !== 'minor') return null;
      const conclusion = typeof entry['conclusion'] === 'string' ? entry['conclusion'].trim() : '';
      if (conclusion.length === 0) return null;
      const rawEvidence = entry['evidence'];
      if (!Array.isArray(rawEvidence)) return null;
      const evidence: string[] = [];
      for (const itemEvidence of rawEvidence) {
        if (typeof itemEvidence !== 'string') return null;
        const text = itemEvidence.trim();
        if (text.length > 0) evidence.push(text);
      }
      const kind = entry['kind'];
      if (kind !== undefined && kind !== null && typeof kind !== 'string') return null;
      wrong.push({
        severity,
        ...(typeof kind === 'string' ? { kind: kind as ClayCriticalDefectKind } : {}),
        conclusion,
        evidence,
      });
    }
    details[key] = { context: typeof dimension['context'] === 'string' ? dimension['context'] : '', correct, wrong };
  }
  return details;
}

/**
 * 构造作者可见反馈：只传 correct（保留）与 wrong（需要修正），不传任何修复配方。
 *
 * @remarks 文本不截断；保留完整 correct/wrong、severity 与 evidence，作者据此回到目标自行
 * 判断根因。无任何 correct/wrong 时返回空串，由调用方使用通用反馈。
 *
 * @param details 九维 correct / wrong 详情。
 * @returns 「保留 / 需要修正」两段中文反馈。
 */
export function buildEvaluationFeedback(
  details: ClayEvaluationDimensions,
  suggestions?: ClayEvaluationSuggestions,
): string {
  const kept: string[] = [];
  const fixes: string[] = [];
  for (const key of CLAY_EVALUATION_DIMENSIONS) {
    const dimension = details[key];
    const correct = dimension.correct.map((item) => item.trim()).filter((item) => item.length > 0);
    if (correct.length > 0) {
      kept.push(`- ${key}: ${correct.join('；')}`);
    }
    for (const wrong of dimension.wrong) {
      const conclusion = wrong.conclusion.trim();
      if (conclusion.length === 0) continue;
      const evidence = wrong.evidence.map((item) => item.trim()).filter((item) => item.length > 0);
      const suffix = evidence.length === 0 ? '' : `（证据：${evidence.join('；')}）`;
      fixes.push(`- [${wrong.severity}] ${key}: ${conclusion}${suffix}`);
    }
  }
  const positive = suggestions?.positive.filter((item) => item.trim().length > 0) ?? [];
  const negative = suggestions?.negative.filter((item) => item.trim().length > 0) ?? [];
  if (kept.length === 0 && fixes.length === 0 && positive.length === 0 && negative.length === 0) {
    return '';
  }
  const sections = [
    `保留：\n${kept.length === 0 ? '（无）' : kept.join('\n')}`,
    `需要修正：\n${fixes.length === 0 ? '（无）' : fixes.join('\n')}`,
  ];
  if (positive.length > 0) sections.push(`保留建议：\n${positive.join('\n')}`);
  if (negative.length > 0) sections.push(`修正建议：\n${negative.join('\n')}`);
  return sections.join('\n\n');
}

/** 九维维度键导出（供测试/管理端展示）。 */
export { CLAY_EVALUATION_DIMENSIONS };
