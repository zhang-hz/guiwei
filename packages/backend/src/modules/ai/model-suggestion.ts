/**
 * 模型建议运行时：请求内模型索引 + `item.model.find` 只读工具循环 + 短码映射与校验。
 *
 * 职责：加载请求内可见模型快照、装配只读检索工具、调用 Provider、把 AI 输出的短码映射回
 * 当前发布模型，并返回共享 `ModelSuggestionResponse`（命中建议或稳定空建议）。
 *
 * 边界：不新增 AI 能力枚举、不消耗配额、不写物品绑定、不发布模型；无可见模型时不调用 Provider。
 * 快照读取、Provider 调用与用量记账由 {@link ModelSuggestionDeps} 注入，本文件只编排规则。
 *
 * 依赖方向：`@guiwei/shared`、本地 AI 端口/错误/Prompt/索引；禁止依赖模型库仓储与 HTTP。
 *
 * 关键不变量：
 * - 只有至少一次成功的 `item.model.find` 调用才允许返回建议；
 * - 短码必须来自本次快照；低置信、短码无效、空索引都是合法空结果，基础设施失败必须是 Problem；
 * - Provider 用量记入 `add_item`（模型建议是 AI 新建物品动作的子调用，不额外扣一次配额）。
 *
 * 权威文档：`docs/architecture/implementation/model-and-ai.md` §3.1–§3.3；
 * `docs/architecture/implementation/data-and-api.md` §7.10；
 * `docs/architecture/implementation/ai-results-contract.md` §2.3。
 */
import {
  ITEM_MODEL_FIND_TOOL_NAME,
  ItemModelFindInput,
  type ModelSuggestionResponse,
} from '@guiwei/shared';

import type { FamilyScope } from '../../db/scope.js';
import type { AppLogger } from '../../observability/logger.js';

import { aiForbidden, aiUnavailable, outputInvalidError, providerFailureError } from './errors.js';
import {
  AI_MODEL_INDEX_LIMIT,
  buildModelIndex,
  searchModelCandidates,
  type ModelIndexSnapshot,
} from './model-index.js';
import {
  AI_MODEL_SUGGESTION_OUTPUT_TOKENS,
  ITEM_MODEL_FIND_TOOL_DECLARATION,
  MODEL_SUGGESTION_OUTPUT,
  buildModelSuggestionSystemPrompt,
  buildModelSuggestionUserPrompt,
  modelSuggestionResponseSchema,
} from './prompt.js';
import type {
  AiAvailability,
  AiModelSnapshotPort,
  AiModelSnapshotRead,
  AiProviderCallOptions,
  AiProviderPort,
  AiProviderResult,
  AiProviderSuccess,
  RuntimeAiCapability,
} from './types.js';
import {
  AI_MODEL_SUGGESTION_MAX_TOOL_ROUNDS,
  AI_MODEL_SUGGESTION_MIN_CONFIDENCE,
  AI_PROMPT_VERSIONS,
} from './types.js';
import { extractJsonValue } from './structured-output.js';

/** 模型建议编排依赖（由 `AiCapabilityService` 注入，避免复制 Provider/用量实现）。 */
export interface ModelSuggestionDeps {
  /** Provider 端口；null 表示未装配（503）。 */
  readonly provider: AiProviderPort | null;
  /** 请求内模型索引端口；undefined 表示未装配（503）。 */
  readonly modelSnapshot: AiModelSnapshotPort | undefined;
  /** 结构化日志。 */
  readonly logger: AppLogger | undefined;
  /** 能力服务的 Provider 调用入口（共用 Prompt/工具循环实现）。 */
  readonly callProvider: (
    scope: FamilyScope,
    capability: RuntimeAiCapability,
    prompt: { readonly system: string; readonly user: string },
    options: AiProviderCallOptions,
  ) => Promise<AiProviderResult>;
  /** 能力服务的用量记账入口。 */
  readonly recordProviderOutcome: (
    scope: FamilyScope,
    capability: RuntimeAiCapability,
    result: AiProviderResult,
    requestId: string,
    forcedStatus?: 'ok' | 'error',
    expectedImageCount?: number,
  ) => Promise<void>;
  /** 能力服务的结构化输出拒绝诊断入口。 */
  readonly logOutputRejected: (
    capability: RuntimeAiCapability,
    result: AiProviderSuccess,
    reason: 'json' | 'schema',
    issuePaths?: readonly string[],
    outputBudget?: number,
  ) => void;
}

/**
 * 执行一次模型建议。
 *
 * @param deps Provider/索引/记账依赖。
 * @param scope 家庭作用域。
 * @param availability 三层可用性。
 * @param input 合并后的草稿名称、分类与标签。
 * @returns 建议或合法空结果。
 * @throws {@link import('./errors.js').AiDomainError} 403 未授予、503 AI 不可用/Provider 失败/输出非法/索引超限。
 */
export async function runModelSuggestion(
  deps: ModelSuggestionDeps,
  scope: FamilyScope,
  availability: AiAvailability,
  input: { readonly name: string; readonly category?: string | null; readonly tags: readonly string[] },
): Promise<ModelSuggestionResponse> {
  if (!(availability.deploymentEnabled && availability.familyEnabled)) {
    throw aiUnavailable('AI 模型建议未开启（部署级 AI_ENABLED 或家庭 AI 设置关闭）');
  }
  if (!availability.memberAvailable) {
    throw aiForbidden();
  }
  if (deps.provider === null) {
    throw aiUnavailable('AI Provider 未配置，无法进行模型建议');
  }
  if (deps.modelSnapshot === undefined) {
    throw aiUnavailable('AI 模型索引未配置，无法进行模型建议');
  }
  let read: AiModelSnapshotRead;
  try {
    read = await deps.modelSnapshot.read(scope);
  } catch (error: unknown) {
    deps.logger?.warn({ err: error, familyId: scope.familyId }, 'AI 模型索引读取失败：返回明确错误，不降级');
    throw aiUnavailable('模型索引读取失败，模型建议未完成');
  }
  const built = buildModelIndex(read);
  if (!built.ok) {
    deps.logger?.warn(
      { familyId: scope.familyId, modelCount: built.modelCount, limit: AI_MODEL_INDEX_LIMIT },
      'AI 模型索引超过上限：返回明确错误，不静默截断',
    );
    throw aiUnavailable(`可见模型数量超过 AI 索引上限（${AI_MODEL_INDEX_LIMIT} 个），模型建议暂不可用`);
  }
  const snapshot = built.snapshot;
  if (snapshot.entries.length === 0) {
    return { suggestion: null, reason: 'no_candidate' };
  }
  const findTool = createModelFindHandler(snapshot, deps.logger);
  const result = await deps.callProvider(
    scope,
    'add_item',
    {
      system: buildModelSuggestionSystemPrompt(snapshot.indexText),
      user: buildModelSuggestionUserPrompt(input),
    },
    {
      promptVersion: AI_PROMPT_VERSIONS.modelSuggestion,
      responseSchema: modelSuggestionResponseSchema(),
      generationParams: { temperature: 0.2, maxOutputTokens: AI_MODEL_SUGGESTION_OUTPUT_TOKENS },
      tools: [ITEM_MODEL_FIND_TOOL_DECLARATION],
      toolHandlers: { [ITEM_MODEL_FIND_TOOL_NAME]: findTool.handler },
      maxToolRounds: AI_MODEL_SUGGESTION_MAX_TOOL_ROUNDS,
      appendOutputContract: false,
    },
  );
  if (!result.ok) {
    await deps.recordProviderOutcome(scope, 'add_item', result, 'ai.model-suggestion');
    deps.logger?.warn(
      { capability: 'add_item', provider: result.provider, model: result.model, kind: result.kind },
      'AI 模型建议 Provider 失败：按契约返回明确错误，不降级',
    );
    throw providerFailureError(result);
  }
  const raw = extractJsonValue(result.text);
  if (raw === null) {
    deps.logOutputRejected('add_item', result, 'json', undefined, AI_MODEL_SUGGESTION_OUTPUT_TOKENS);
    await deps.recordProviderOutcome(scope, 'add_item', result, 'ai.model-suggestion', 'error');
    throw outputInvalidError('json');
  }
  const parsed = MODEL_SUGGESTION_OUTPUT.safeParse(raw);
  if (!parsed.success) {
    deps.logOutputRejected(
      'add_item',
      result,
      'schema',
      parsed.error.issues.map((issue) => (issue.path.length === 0 ? '<root>' : issue.path.join('.'))),
      AI_MODEL_SUGGESTION_OUTPUT_TOKENS,
    );
    await deps.recordProviderOutcome(scope, 'add_item', result, 'ai.model-suggestion', 'error');
    throw outputInvalidError('schema');
  }
  // 先记成功用量，再按空建议原因返回：无工具调用/低置信/短码无效都是真实 AI 结果，不是失败。
  await deps.recordProviderOutcome(scope, 'add_item', result, 'ai.model-suggestion');
  if (findTool.successfulCalls() === 0) {
    return { suggestion: null, reason: 'tool_not_used' };
  }
  const entry = snapshot.byCode.get(parsed.data.code);
  if (entry === undefined) {
    return { suggestion: null, reason: 'invalid_model' };
  }
  if (parsed.data.confidence < AI_MODEL_SUGGESTION_MIN_CONFIDENCE) {
    return { suggestion: null, reason: 'low_confidence' };
  }
  return {
    suggestion: {
      modelId: entry.modelId,
      modelName: entry.name,
      scope: entry.scope,
      revisionDigest: entry.revisionDigest,
      confidence: parsed.data.confidence,
      reason: parsed.data.reason,
    },
    reason: null,
  };
}

/**
 * 构造 `item.model.find` 的工具 handler：解析共享输入契约 → 在同一快照内检索。
 *
 * @param snapshot 请求内模型索引。
 * @param logger 结构化日志（只在检索异常时记录）。
 * @returns handler 与成功调用计数；只有检索成功才计数（工具失败不满足“至少一次工具调用”）。
 */
function createModelFindHandler(
  snapshot: ModelIndexSnapshot,
  logger: AppLogger | undefined,
): {
  readonly handler: (argumentsJson: string) => Promise<string>;
  readonly successfulCalls: () => number;
} {
  let successfulCalls = 0;
  return {
    successfulCalls: () => successfulCalls,
    handler: async (argumentsJson: string): Promise<string> => {
      let value: unknown;
      try {
        value = JSON.parse(argumentsJson);
      } catch {
        return renderModelFindToolError('入参不是合法 JSON');
      }
      const parsed = ItemModelFindInput.safeParse(value);
      if (!parsed.success) {
        return renderModelFindToolError('入参不符合 queries[1..3] 与 limit[1..10] 契约');
      }
      try {
        const output = searchModelCandidates(snapshot, parsed.data);
        successfulCalls += 1;
        return JSON.stringify(output);
      } catch (error: unknown) {
        logger?.warn({ err: error }, 'item.model.find 检索失败：返回结构化工具错误');
        return renderModelFindToolError('检索失败，请更换查询词');
      }
    },
  };
}

/**
 * `item.model.find` 工具错误：回填给模型的结构化 JSON（不伪造空候选）。
 *
 * @param message 可读原因（不含内部异常、SQL 或模型参数正文）。
 * @returns 工具消息 JSON 文本。
 */
function renderModelFindToolError(message: string): string {
  return JSON.stringify({ error: { code: 'ITEM_MODEL_FIND_FAILED', message } });
}
