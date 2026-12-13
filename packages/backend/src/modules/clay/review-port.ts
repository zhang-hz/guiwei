/**
 * Clay 九维评价端口实现：目标快照 + 参考照片字节 + 五视图 + 测量 → 版本化评价证据。
 *
 * 职责：实现 `ClayEvaluationPort`——把五视图与参考图片转 data URL、调用 Harness
 * `LlmGateway`（`model.review` 视觉能力）、解析模型输出的九维 correct/wrong，用版本化规则
 * 生成唯一 score/decision/criticalDefects/issues，返回通过/不通过/不可用；不可用时保留工作
 * 内容并允许同一 Run 只重试检查。
 *
 * 约束：
 * - 图片只以 data URL 随请求发送，不落库、不写日志、不进错误信息；证据只记 fileId/身份/分数；
 * - 模型不输出分数与决定；score/decision 完全由服务端按 `authoring/profile.ts` 规则计算；
 * - 关键缺陷硬阻断，评分不能抵消；不可用不得伪造成通过，也不得判失败；
 * - 本模块不写绑定、不发布、不推进 Run。
 *
 * 权威设计：`docs/architecture/implementation/clay-model-generator-design.md` §6、
 * `docs/architecture/implementation/model-harness.md` §10。
 */
import type { JsonSchema, LlmGateway, LlmMessage } from '@guiwei/harness';
import type { ModelReviewDecision } from '@guiwei/shared';
import type { Pool } from 'pg';

import type { AppLogger } from '../../observability/logger.js';
import { resolveJobFamilyScope } from '../../jobs/family-scope.js';
import type { MediaServices } from '../media/services.js';
import {
  CLAY_EVALUATION_GENERATION_PARAMS,
  CLAY_EVALUATION_PROMPT_VERSION,
  CLAY_EVALUATION_RUBRIC_VERSION,
  CLAY_EVALUATION_OUTPUT_SCHEMA_VERSION,
  CLAY_EVALUATION_SYSTEM_PROMPT,
  buildClayEvaluationBlindUserPrompt,
  buildClayEvaluationTargetSystemPrompt,
  computeEvaluationScore,
  resolveEvaluationDecision,
} from './authoring/profile.js';
import { applyEvaluationRules, hashTargetSnapshot } from './authoring/evaluation.js';
import {
  CLAY_AUTHORING_VIEWS,
  type ClayAuthoringView,
  type ClayCriticalDefectKind,
  type ClayEvaluationDimensionKey,
  type ClayEvaluationDimensionResult,
  type ClayEvaluationDimensions,
  type ClayEvaluationEvidence,
  type ClayEvaluationPort,
  type ClayEvaluationRequest,
  type ClayEvaluationResult,
  type ClayEvaluationSeverity,
  type ClayEvaluationSuggestions,
  type ClayEvaluationUnavailable,
  type ClayEvaluationWrong,
  CLAY_EVALUATION_CRITICAL_KINDS,
  CLAY_EVALUATION_DIMENSIONS,
  CLAY_EVALUATION_SEVERITIES,
} from './authoring/ports.js';

/** 评价可用/不可用调用结果。 */
export type ClayEvaluationInvocation = ClayEvaluationResult;

/** 已加载的评价图片（data URL 片段；不落库/日志）。 */
export interface ClayEvaluationLoadedImage {
  /** MIME 类型（image/*）。 */
  readonly mediaType: string;
  /** base64 数据（不含 data URL 前缀）。 */
  readonly base64: string;
  /** 原始字节数（证据/上限校验）。 */
  readonly bytes: number;
}

/** 评价图片加载器端口（生产接 media 服务；测试注入 fake）。 */
export interface ClayEvaluationImageLoader {
  /**
   * 读取一张渲染产物/参考照片并转 base64。
   *
   * @param input fileId、视图与用途。
   * @returns 图片数据；不可读/非法/超限返回 null（由评价降级为 unavailable）。
   */
  loadImage(input: {
    readonly fileId: string;
    readonly view: ClayAuthoringView | 'reference';
    readonly kind: 'technical' | 'hero' | 'reference';
    readonly index?: number;
  }): Promise<ClayEvaluationLoadedImage | null>;
}

/** 评价端口依赖。 */
export interface ClayEvaluationPortDeps {
  /** Harness 网关；`null` 表示部署未启用 AI（评价不可用）。 */
  readonly gateway: LlmGateway | null;
  /** 图片加载器；`null` 表示未接线 media（评价不可用）。 */
  readonly imageLoader: ClayEvaluationImageLoader | null;
  /** 生产 Run id（`ai_usage.run_id` 归因）。 */
  readonly runId: string;
  /** 家庭作用域；系统级为 null。 */
  readonly familyId: string | null;
  /** 日志（只记录 code/计数，不含图片正文）。 */
  readonly logger?: AppLogger;
  /** 当前时间（证据 generatedAt）。 */
  readonly now?: () => Date;
  /** 单次评价超时（毫秒，默认 300s）。 */
  readonly callTimeoutMs?: number;
  /**
   * 单次评价输出 token 上限（默认评价 Profile 384000，部署可经
   * `AI_EVALUATION_MAX_OUTPUT_TOKENS` 覆盖，1–384000）。
   *
   * @remarks 结构化评价 JSON 与 Provider 可能与正文共享预算的思考必须容纳在内；
   * 预算不足会映射为 `review_output_truncated`，不写候选 revision。
   */
  readonly maxOutputTokens?: number;
  /** 取消信号。 */
  readonly signal?: AbortSignal;
}

/** 评价响应 JSON Schema（网关结构化输出；与手工校验对齐，禁止 score/decision）。 */
export const CLAY_EVALUATION_RESPONSE_SCHEMA: JsonSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['dimensions', 'notes', 'suggestions'],
  properties: {
    dimensions: {
      type: 'object',
      additionalProperties: false,
      required: [...CLAY_EVALUATION_DIMENSIONS],
      properties: Object.fromEntries(
        CLAY_EVALUATION_DIMENSIONS.map((key) => [
          key,
          {
            type: 'object',
            additionalProperties: false,
            required: ['context', 'correct', 'wrong'],
            properties: {
              context: { type: 'string', minLength: 1 },
              correct: {
                type: 'array',
                items: { type: 'string', minLength: 1 },
              },
              wrong: {
                type: 'array',
                items: {
                  type: 'object',
                  additionalProperties: false,
                  required: ['severity', 'conclusion', 'evidence'],
                  properties: {
                    severity: { enum: [...CLAY_EVALUATION_SEVERITIES] },
                    kind: { enum: [...CLAY_EVALUATION_CRITICAL_KINDS] },
                    conclusion: { type: 'string', minLength: 1 },
                    evidence: {
                      type: 'array',
                      minItems: 1,
                      items: { type: 'string', minLength: 1 },
                    },
                  },
                },
              },
            },
          } satisfies JsonSchema,
        ]),
      ),
    },
    notes: { type: 'string', minLength: 1 },
    suggestions: {
      type: 'object',
      additionalProperties: false,
      required: ['positive', 'negative'],
      properties: {
        positive: { type: 'array', items: { type: 'string', minLength: 1 } },
        negative: { type: 'array', items: { type: 'string', minLength: 1 } },
      },
    },
  },
};

/** 单张图片最大字节数（4MB）。 */
export const CLAY_EVALUATION_MAX_IMAGE_BYTES = 4 * 1024 * 1024;
/** 允许的图片 MIME。 */
const ALLOWED_IMAGE_MIME = new Set(['image/webp', 'image/png', 'image/jpeg']);

/** 未通过原因（模型可见别名）。 */
export type ClayEvaluationJudgement = 'approve' | 'revise' | 'reject';

/** 判定映射（共享枚举 → 任务口径）。 */
export function toEvaluationJudgement(decision: ModelReviewDecision | 'approved' | 'changes_requested' | 'rejected'): ClayEvaluationJudgement {
  switch (decision) {
    case 'approved':
      return 'approve';
    case 'changes_requested':
      return 'revise';
    case 'rejected':
      return 'reject';
  }
}

/** 构造评价 user 消息（文本 + 五视图 + 参考照片分片）。 */
export function buildClayEvaluationMessages(
  request: ClayEvaluationRequest,
  images: readonly ClayEvaluationLoadedImage[],
  referenceImages: readonly ClayEvaluationLoadedImage[] = [],
): LlmMessage[] {
  const bbox = request.measurement.bbox?.size ?? null;
  const targetData = buildClayEvaluationTargetSystemPrompt(
    request.target,
    {
      nodes: request.measurement.nodes,
      parts: request.measurement.parts,
      triangles: request.measurement.triangles,
      bboxSize: bbox,
    },
    request.gateSummary,
    request.attempt ?? 0,
  );
  const allImages = [...images, ...referenceImages];
  return [
    // 目标快照必须随 system 进入多模态调用；user 只保留五视图/盲猜，避免模型声称“未提供目标”。
    { role: 'system', content: `${CLAY_EVALUATION_SYSTEM_PROMPT}\n\n${targetData}` },
    {
      role: 'user',
      content: buildClayEvaluationBlindUserPrompt(referenceImages.length),
      parts: allImages.map((image) => ({
        type: 'image' as const,
        mediaType: image.mediaType,
        base64: image.base64,
      })),
    },
  ];
}

/** 解析结果（模型只提供九维 details 与 notes；score/decision 由服务端生成）。 */
export type ClayEvaluationParseOutcome =
  | {
      readonly ok: true;
      readonly output: {
        readonly details: ClayEvaluationDimensions;
        readonly notes: string;
        readonly suggestions: ClayEvaluationSuggestions;
      };
    }
  | { readonly ok: false; readonly code: string; readonly message: string };

/** 顶层允许字段（禁止 score/decision/criticalDefects/issues 等旧字段）。 */
const EVALUATION_OUTPUT_KEYS: ReadonlySet<string> = new Set(['dimensions', 'notes', 'suggestions']);
/** 单维允许字段。 */
const DIMENSION_RESULT_KEYS: ReadonlySet<string> = new Set(['context', 'correct', 'wrong']);
/** 单条错误允许字段。 */
const EVALUATION_WRONG_KEYS: ReadonlySet<string> = new Set(['severity', 'kind', 'conclusion', 'evidence']);
/** notes 必须包含的五个标签词（缺少任一即输出非法；中英文冒号均可）。 */
const EVALUATION_NOTE_MARKERS_ZH = ['目标', '签名', '第一印象', '对照', '根因'] as const;
const EVALUATION_NOTE_MARKERS_EN = ['Target:', 'Signature:', 'First Impression:', 'Comparison:', 'Root Cause:'] as const;
/** 九维键集合（缺维度/多维度均非法）。 */
const EVALUATION_DIMENSION_KEY_SET: ReadonlySet<string> = new Set(CLAY_EVALUATION_DIMENSIONS);
/** severity / critical kind 集合。 */
const EVALUATION_SEVERITY_SET: ReadonlySet<string> = new Set(CLAY_EVALUATION_SEVERITIES);
const EVALUATION_CRITICAL_KIND_SET: ReadonlySet<string> = new Set(CLAY_EVALUATION_CRITICAL_KINDS);

/** 构造结构化非法输出。 */
function invalidOutput(message: string): ClayEvaluationParseOutcome {
  return { ok: false, code: 'review_output_invalid', message };
}

/** 判断普通对象（排除数组/null）。 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * 读取字符串数组（trim 后过滤空串；越界返回 null）。
 *
 * @param value 原始值。
 * @param options 元素数上限/下限与单条长度上限。
 * @returns 合法字符串数组或 null。
 */
function readStringList(
  value: unknown,
  options: { readonly minItems: number },
): string[] | null {
  if (!Array.isArray(value) || value.length < options.minItems) {
    return null;
  }
  const items: string[] = [];
  for (const entry of value) {
    if (typeof entry !== 'string') return null;
    const text = entry.trim();
    if (text.length === 0) return null;
    items.push(text);
  }
  return items;
}

/**
 * 解析单条错误观察（critical 必须带 kind；其余可省略；evidence 非空）。
 *
 * @param value 原始值。
 * @returns 合法错误观察或 null。
 */
function parseWrong(value: unknown): ClayEvaluationWrong | null {
  if (!isRecord(value)) return null;
  if (Object.keys(value).some((key) => !EVALUATION_WRONG_KEYS.has(key))) return null;
  const severity = value['severity'];
  if (typeof severity !== 'string' || !EVALUATION_SEVERITY_SET.has(severity)) return null;
  const conclusion = typeof value['conclusion'] === 'string' ? value['conclusion'].trim() : '';
  if (conclusion.length === 0) return null;
  const evidence = readStringList(value['evidence'], { minItems: 1 });
  if (evidence === null) return null;
  const kind = value['kind'];
  if (severity === 'critical') {
    if (typeof kind !== 'string' || !EVALUATION_CRITICAL_KIND_SET.has(kind)) return null;
  } else if (kind !== undefined && kind !== null) {
    // major/moderate/minor 不带 kind。
    return null;
  }
  return {
    severity: severity as ClayEvaluationSeverity,
    ...(typeof kind === 'string' ? { kind: kind as ClayCriticalDefectKind } : {}),
    conclusion,
    evidence,
  };
}

/**
 * 解析单维 correct / wrong（只允许这两个键）。
 *
 * @param value 原始值。
 * @returns 合法维度结果或 null。
 */
function parseDimension(value: unknown): ClayEvaluationDimensionResult | null {
  if (!isRecord(value)) return null;
  if (Object.keys(value).some((key) => !DIMENSION_RESULT_KEYS.has(key))) return null;
  const context = typeof value['context'] === 'string' ? value['context'].trim() : '';
  const contextParts = context.split('|').map((part) => part.trim());
  if (
    contextParts.length !== 3 ||
    !contextParts[0]?.startsWith('Domain:') ||
    !contextParts[1]?.startsWith('Evaluates:') ||
    !contextParts[2]?.startsWith('Goal:') ||
    contextParts.some((part) => part.slice(part.indexOf(':') + 1).trim().length === 0)
  ) {
    return null;
  }
  const correct = readStringList(value['correct'], { minItems: 0 });
  if (correct === null) return null;
  const rawWrong = value['wrong'];
  if (!Array.isArray(rawWrong)) return null;
  const wrong: ClayEvaluationWrong[] = [];
  for (const entry of rawWrong) {
    const parsed = parseWrong(entry);
    if (parsed === null) return null;
    wrong.push(parsed);
  }
  return { context, correct, wrong };
}

/**
 * 解析并校验模型输出（fail closed；非法即评价不可用，不伪造通过）。
 *
 * @param raw Provider 返回文本。
 * @returns 合法 details/notes 或结构化失败；score/decision 永远不接受。
 */
export function parseClayEvaluationText(raw: string): ClayEvaluationParseOutcome {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return invalidOutput('评价输出不是合法 JSON');
  }
  if (!isRecord(parsed)) {
    return invalidOutput('评价输出必须是 JSON 对象');
  }
  if (Object.keys(parsed).some((key) => !EVALUATION_OUTPUT_KEYS.has(key))) {
    return invalidOutput('评价输出只允许 dimensions、notes 与 suggestions（禁止 score/decision/单项分数）');
  }
  const rawDimensions = parsed['dimensions'];
  if (!isRecord(rawDimensions)) {
    return invalidOutput('评价输出 dimensions 缺失');
  }
  const dimensionKeys = Object.keys(rawDimensions);
  if (
    dimensionKeys.length !== CLAY_EVALUATION_DIMENSIONS.length ||
    dimensionKeys.some((key) => !EVALUATION_DIMENSION_KEY_SET.has(key))
  ) {
    return invalidOutput('评价输出 dimensions 必须且只能包含九个维度');
  }
  const details = {} as Record<ClayEvaluationDimensionKey, ClayEvaluationDimensionResult>;
  for (const key of CLAY_EVALUATION_DIMENSIONS) {
    const dimension = parseDimension(rawDimensions[key]);
    if (dimension === null) {
      return invalidOutput(`评价输出维度 ${key} 非法`);
    }
    details[key] = dimension;
  }
  const notes = typeof parsed['notes'] === 'string' ? parsed['notes'].trim() : '';
  if (notes.length === 0) {
    return invalidOutput('评价输出 notes 缺失');
  }
  const hasChineseMarkers = EVALUATION_NOTE_MARKERS_ZH.every((marker) => notes.includes(marker));
  const hasEnglishMarkers = EVALUATION_NOTE_MARKERS_EN.every((marker) => notes.includes(marker));
  if (!hasChineseMarkers && !hasEnglishMarkers) {
    return invalidOutput('评价输出 notes 缺少五种标签（中文或英文）');
  }
  const rawSuggestions = parsed['suggestions'];
  if (!isRecord(rawSuggestions)) {
    return invalidOutput('评价输出 suggestions 缺失');
  }
  if (Object.keys(rawSuggestions).some((key) => key !== 'positive' && key !== 'negative')) {
    return invalidOutput('评价输出 suggestions 字段非法');
  }
  const positive = readStringList(rawSuggestions['positive'], { minItems: 0 });
  const negative = readStringList(rawSuggestions['negative'], { minItems: 0 });
  if (positive === null || negative === null) {
    return invalidOutput('评价输出 suggestions 必须是字符串数组');
  }
  // 目标已经随 system 消息提供；模型仍声称缺失时视为检查不可用（允许 check 重试），不得伪造通过。
  if (/未提供目标|目标缺失|没有提供目标|缺少目标/iu.test(notes)) {
    return {
      ok: false,
      code: 'review_target_missing',
      message: '评价声称未提供目标（目标已在 system 消息中），本次检查不可用',
    };
  }
  return { ok: true, output: { details, notes, suggestions: { positive, negative } } };
}

/** 构造基础证据字段。 */
function baseEvidence(
  deps: ClayEvaluationPortDeps,
  request: ClayEvaluationRequest,
  options: {
    readonly status: 'ok' | 'unavailable';
    readonly callVersion?: string | null;
    readonly providerId?: string | null;
    readonly model?: string | null;
    readonly unavailableCode?: string | null;
  },
): ClayEvaluationEvidence {
  const now = deps.now ?? (() => new Date());
  return {
    status: options.status,
    rubricVersion: CLAY_EVALUATION_RUBRIC_VERSION,
    promptVersion: CLAY_EVALUATION_PROMPT_VERSION,
    outputSchemaVersion: CLAY_EVALUATION_OUTPUT_SCHEMA_VERSION,
    callVersion: options.callVersion ?? null,
    providerId: options.providerId ?? null,
    model: options.model ?? null,
    targetSnapshotHash: hashTargetSnapshot(request.target),
    sourceHash: request.sourceHash,
    irHash: request.irHash,
    imageIdentity: request.imageIdentity,
    revision: request.revision ?? null,
    generatedAt: now().toISOString(),
    attempt: request.attempt ?? 0,
    unavailableCode: options.unavailableCode ?? null,
  };
}

/** 构造不可用结果。 */
function unavailable(
  deps: ClayEvaluationPortDeps,
  request: ClayEvaluationRequest,
  code: string,
  message: string,
  options: { readonly retryable?: boolean; readonly callVersion?: string | null; readonly durationMs?: number } = {},
): ClayEvaluationUnavailable {
  deps.logger?.warn(
    { code, runId: deps.runId, sourceHash: request.sourceHash, irHash: request.irHash, retryable: options.retryable ?? false, durationMs: options.durationMs ?? 0 },
    'Clay 评价不可用：检查未完成（保留工作内容，不判失败、不绕过）',
  );
  return {
    available: false,
    diagnostics: { code, message, retryable: options.retryable ?? false },
    evidence: baseEvidence(deps, request, {
      status: 'unavailable',
      callVersion: options.callVersion ?? null,
      unavailableCode: code,
    }),
  };
}

/** 校验五视图身份与请求一致。 */
function identityMatches(request: ClayEvaluationRequest): boolean {
  const images = request.imageIdentity.images;
  if (images.length !== CLAY_AUTHORING_VIEWS.length) return false;
  const views = new Set(images.map((image) => image.view));
  return CLAY_AUTHORING_VIEWS.every((view) => views.has(view));
}

/**
 * 执行一次九维评价。
 *
 * @param deps 网关/图片加载/作用域/时间。
 * @param request 目标快照、五视图身份、测量与规则。
 * @returns 通过/不通过/不可用；不可用保留工作内容。
 */
export async function evaluateClayModel(
  deps: ClayEvaluationPortDeps,
  request: ClayEvaluationRequest,
): Promise<ClayEvaluationInvocation> {
  const startedAt = Date.now();
  const elapsed = (): number => Date.now() - startedAt;
  if (deps.gateway === null) {
    return unavailable(deps, request, 'ai_unavailable', '部署未启用 AI 评价（无网关）', { durationMs: elapsed() });
  }
  if (deps.imageLoader === null) {
    return unavailable(deps, request, 'ai_unavailable', '未接线媒体图片加载器', { durationMs: elapsed() });
  }
  if (!identityMatches(request)) {
    return unavailable(deps, request, 'images_incomplete', '五视图身份不完整或视图集合非法', { durationMs: elapsed() });
  }

  const images: ClayEvaluationLoadedImage[] = [];
  for (const view of CLAY_AUTHORING_VIEWS) {
    const image = request.imageIdentity.images.find((candidate) => candidate.view === view);
    if (image === undefined) {
      return unavailable(deps, request, 'images_incomplete', `缺少视图：${view}`, { durationMs: elapsed() });
    }
    const loaded = await deps.imageLoader.loadImage({
      fileId: image.fileId,
      view,
      kind: view === 'hero' ? 'hero' : 'technical',
    });
    if (loaded === null) {
      return unavailable(deps, request, 'review_images_unavailable', `图片不可读：${view}`, { durationMs: elapsed() });
    }
    images.push(loaded);
  }

  const referenceImages: ClayEvaluationLoadedImage[] = [];
  for (const [index, fileId] of request.target.referenceFileIds.entries()) {
    const loaded = await deps.imageLoader.loadImage({ fileId, view: 'reference', kind: 'reference', index });
    if (loaded === null) {
      return unavailable(deps, request, 'reference_unavailable', `参考照片不可读：${fileId}`, {
        retryable: true,
        durationMs: elapsed(),
      });
    }
    referenceImages.push(loaded);
  }

  let result;
  try {
    result = await deps.gateway.call({
      capability: 'model.review',
      messages: buildClayEvaluationMessages(request, images, referenceImages),
      tools: [],
      responseSchema: CLAY_EVALUATION_RESPONSE_SCHEMA,
      promptVersion: CLAY_EVALUATION_PROMPT_VERSION,
      outputSchemaVersion: CLAY_EVALUATION_OUTPUT_SCHEMA_VERSION,
      generationParams: {
        temperature: CLAY_EVALUATION_GENERATION_PARAMS.temperature,
        maxOutputTokens:
          deps.maxOutputTokens ?? CLAY_EVALUATION_GENERATION_PARAMS.maxOutputTokens,
        topP: CLAY_EVALUATION_GENERATION_PARAMS.topP,
        reasoningEffort: CLAY_EVALUATION_GENERATION_PARAMS.reasoningEffort,
        thinkingEnabled: CLAY_EVALUATION_GENERATION_PARAMS.thinkingEnabled,
      },
      runId: deps.runId,
      familyId: deps.familyId,
      requireNativeToolUpdate: false,
      // 评价失败/超时不自动重试：一次评价只产生一次 Provider 调用。
      maxAttempts: 1,
      callTimeoutMs: deps.callTimeoutMs ?? CLAY_EVALUATION_GENERATION_PARAMS.timeoutMs,
      ...(deps.signal === undefined ? {} : { signal: deps.signal }),
    });
  } catch (error: unknown) {
    return unavailable(
      deps,
      request,
      'review_call_exception',
      error instanceof Error ? error.message.slice(0, 200) : '评价调用异常',
      { retryable: true },
    );
  }
  if (!result.ok) {
    return unavailable(deps, request, result.failure.code, result.failure.message, {
      retryable: result.failure.retryable,
      callVersion: result.callVersion,
      durationMs: elapsed(),
    });
  }
  if (result.response.finishReason !== 'stop') {
    return unavailable(
      deps,
      request,
      result.response.finishReason === 'content_filter' ? 'review_refusal' : 'review_output_truncated',
      `评价输出不完整（finishReason=${result.response.finishReason}）`,
      { retryable: result.response.finishReason === 'length', callVersion: result.callVersion, durationMs: elapsed() },
    );
  }
  const parsed = parseClayEvaluationText(result.response.text);
  if (!parsed.ok) {
    return unavailable(deps, request, parsed.code, parsed.message, {
      // 目标缺失是评价上下文/模型未遵循 system；允许同一 Run 的 check 重试。
      retryable: parsed.code === 'review_target_missing',
      callVersion: result.callVersion,
      durationMs: elapsed(),
    });
  }
  const model = result.response.model.length > 0 ? result.response.model : result.model;
  const output = parsed.output;
  const evidence = baseEvidence(deps, request, {
    status: 'ok',
    callVersion: result.callVersion,
    providerId: result.providerId,
    model,
  });
  const success = applyEvaluationRules({
    details: output.details,
    notes: output.notes,
    suggestions: output.suggestions,
    evidence,
  });
  deps.logger?.info(
    {
      runId: deps.runId,
      sourceHash: request.sourceHash,
      irHash: request.irHash,
      score: success.score,
      decision: success.decision,
      passed: success.passed,
      criticalDefects: success.criticalDefects.length,
      model,
      attempt: request.attempt ?? 0,
      requestId: result.response.requestId ?? null,
      durationMs: elapsed(),
      finishReason: result.response.finishReason,
      reasoningTokens: result.response.usage.reasoningTokens ?? null,
    },
    'Clay 九维评价完成（只作质量证据，不自动确认/发布）',
  );
  return success;
}

/** 创建 `ClayEvaluationPort`。 */
export function createClayEvaluationPort(deps: ClayEvaluationPortDeps): ClayEvaluationPort {
  return {
    evaluate: (request) => evaluateClayModel(deps, request),
  };
}

/** 媒体图片加载器选项。 */
export interface MediaEvaluationImageLoaderOptions {
  /** 媒体服务集合（Worker 组合根注入）。 */
  readonly media: MediaServices;
  /** 数据库连接池（解析家庭作用域）。 */
  readonly pool: Pool;
  /** 家庭 id。 */
  readonly familyId: string;
  /** 单张最大字节（默认 4MB）。 */
  readonly maxImageBytes?: number;
}

/**
 * 创建 media 服务图片加载器（data URL 来源）。
 *
 * @param options 媒体/连接池/家庭作用域。
 * @returns 评价图片加载器；读取失败返回 null（由评价降级为不可用）。
 */
export function createMediaEvaluationImageLoader(
  options: MediaEvaluationImageLoaderOptions,
): ClayEvaluationImageLoader {
  const maxImageBytes = options.maxImageBytes ?? CLAY_EVALUATION_MAX_IMAGE_BYTES;
  let scopePromise: ReturnType<typeof resolveJobFamilyScope> | null = null;
  return {
    async loadImage({ fileId }): Promise<ClayEvaluationLoadedImage | null> {
      try {
        scopePromise ??= resolveJobFamilyScope(options.pool, options.familyId);
        const scope = await scopePromise;
        const handle = await options.media.access.openContent(scope, fileId);
        const mime = handle.file.mime;
        if (!ALLOWED_IMAGE_MIME.has(mime)) {
          return null;
        }
        const chunks: Buffer[] = [];
        let total = 0;
        for await (const chunk of handle.stream) {
          const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as unknown as Uint8Array);
          total += buffer.byteLength;
          if (total > maxImageBytes) return null;
          chunks.push(buffer);
        }
        if (total === 0) return null;
        return { mediaType: mime, base64: Buffer.concat(chunks).toString('base64'), bytes: total };
      } catch {
        return null;
      }
    },
  };
}

/** 系统资产评价图片加载器选项。 */
export interface SystemMediaEvaluationImageLoaderOptions {
  /** 媒体服务集合（Worker 组合根注入）。 */
  readonly media: MediaServices;
  /** 单张最大字节（默认 4MB）。 */
  readonly maxImageBytes?: number;
}

/**
 * 创建系统资产图片加载器（系统库 Run 评价使用，不解析家庭作用域）。
 *
 * @param options 媒体服务与单张上限。
 * @returns 评价图片加载器；非系统资产/读取失败返回 null（由评价降级为不可用）。
 */
export function createSystemMediaEvaluationImageLoader(
  options: SystemMediaEvaluationImageLoaderOptions,
): ClayEvaluationImageLoader {
  const maxImageBytes = options.maxImageBytes ?? CLAY_EVALUATION_MAX_IMAGE_BYTES;
  return {
    async loadImage({ fileId }): Promise<ClayEvaluationLoadedImage | null> {
      try {
        const handle = await options.media.access.openSystemContent(fileId);
        const mime = handle.file.mime;
        if (!ALLOWED_IMAGE_MIME.has(mime)) {
          return null;
        }
        const chunks: Buffer[] = [];
        let total = 0;
        for await (const chunk of handle.stream) {
          const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as unknown as Uint8Array);
          total += buffer.byteLength;
          if (total > maxImageBytes) return null;
          chunks.push(buffer);
        }
        if (total === 0) return null;
        return { mediaType: mime, base64: Buffer.concat(chunks).toString('base64'), bytes: total };
      } catch {
        return null;
      }
    },
  };
}

/** 兼容导出：服务端复核总分（测试/审计用）。 */
export { computeEvaluationScore, resolveEvaluationDecision };
