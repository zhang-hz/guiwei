/**
 * 上下文剪枝：工具结果 retention 与陈旧工具结果分级截断。
 *
 * 职责：控制进入模型上下文的工具结果体量，同时用**精确 omitted 计数**让模型知道信息被截断，
 * 并在需要细节时经 `tool.result.read` 读取 artifact 全量；canonical value 不受任何剪枝影响。
 *
 * 权威文档：`docs/architecture/implementation/model-and-ai.md` §3.4「工具契约与结果栈」；
 * 概念边界见 `docs/architecture/backend/ai-harness.md` §10.3「结果栈」。
 *
 * 算法取舍：
 * - 工具级 retention（head/tail/headTail）在工具执行后立即应用一次，属于该工具声明的契约；
 * - 会话级陈旧剪枝在每次模型调用前按「新旧程度」分级应用（默认 8192/4096/1024 字符，可配置），
 *   只进一步压缩旧结果，不重新放大新结果；
 * - 两级剪枝都保留「开头 + 结尾」：开头通常是字段名/契约摘要，结尾通常是状态/计数/错误位置。
 *
 * 维护归属：AI Harness 与网关（backend-platform）。
 */
import type { LlmMessage } from '../contracts/call.js';
import type { ToolRetention } from '../contracts/tool.js';

/** 剪枝结果。 */
export interface PrunedContent {
  /** 剪枝后的文本；未截断时与原文本完全一致。 */
  readonly text: string;
  /** 被省略的字符数（按 Unicode 码点计数）；未截断为 0。 */
  readonly omittedChars: number;
  /** 是否发生截断。 */
  readonly truncated: boolean;
}

/** 生成省略标记；模型据此判断是否需要读取 artifact 全量。 */
function omissionMarker(omittedChars: number): string {
  return `\n…[已省略 ${omittedChars} 字符，完整结果见 artifact]…\n`;
}

/** 按 Unicode 码点切分，避免把 CJK/emoji 截成半个字符。 */
function toCodePoints(text: string): string[] {
  return [...text];
}

/**
 * 应用工具级 retention。
 *
 * @param raw 工具 `render` 产生的完整 content。
 * @param retention 工具声明的保留策略。
 * @returns 剪枝后的文本、精确省略字符数与是否截断；`none` 时原样返回。
 */
export function pruneContent(raw: string, retention: ToolRetention): PrunedContent {
  if (retention.mode === 'none') {
    return { text: raw, omittedChars: 0, truncated: false };
  }
  const points = toCodePoints(raw);
  const total = points.length;
  let headChars = 0;
  let tailChars = 0;
  switch (retention.mode) {
    case 'head':
      headChars = retention.maxChars;
      break;
    case 'tail':
      tailChars = retention.maxChars;
      break;
    case 'headTail':
      headChars = retention.headChars;
      tailChars = retention.tailChars;
      break;
  }
  if (headChars + tailChars >= total) {
    return { text: raw, omittedChars: 0, truncated: false };
  }
  const head = points.slice(0, headChars).join('');
  const tail = tailChars === 0 ? '' : points.slice(total - tailChars).join('');
  const omittedChars = total - headChars - tailChars;
  return { text: `${head}${omissionMarker(omittedChars)}${tail}`, omittedChars, truncated: true };
}

/**
 * 会话级陈旧工具结果剪枝策略：按「距最近一次工具结果的名次」分级设置字符上限。
 *
 * @remarks 默认值 8192/4096/1024 与 DSH 默认阈值一致的量级；部署可整体替换该策略。
 */
export interface ToolResultPrunePolicy {
  /** 最近若干条工具结果的字符上限。 */
  readonly recentChars: number;
  /** 视为「最近」的条数（≥1）。 */
  readonly recentCount: number;
  /** 次新若干条工具结果的字符上限。 */
  readonly midChars: number;
  /** 视为「次新」的条数（≥0）。 */
  readonly midCount: number;
  /** 更早工具结果的字符上限。 */
  readonly oldChars: number;
}

/** 默认陈旧剪枝策略：最近 1 条 8192 字符、次新 2 条 4096 字符、更早 1024 字符。 */
export const DEFAULT_TOOL_RESULT_PRUNE_POLICY: ToolResultPrunePolicy = Object.freeze({
  recentChars: 8192,
  recentCount: 1,
  midChars: 4096,
  midCount: 2,
  oldChars: 1024,
});

/** 断言策略取值合法；Host 覆盖默认值时在启动阶段暴露配置错误。 */
export function assertValidPrunePolicy(policy: ToolResultPrunePolicy): void {
  const integers: readonly [string, number][] = [
    ['recentChars', policy.recentChars],
    ['recentCount', policy.recentCount],
    ['midChars', policy.midChars],
    ['midCount', policy.midCount],
    ['oldChars', policy.oldChars],
  ];
  for (const [name, value] of integers) {
    if (!Number.isInteger(value) || value < 0) {
      throw new Error(`工具结果剪枝策略 ${name} 必须是非负整数`);
    }
  }
  if (policy.recentCount < 1) {
    throw new Error('工具结果剪枝策略 recentCount 必须 ≥ 1');
  }
  if (policy.recentChars < policy.midChars || policy.midChars < policy.oldChars) {
    throw new Error('工具结果剪枝策略阈值必须满足 recentChars ≥ midChars ≥ oldChars');
  }
}

/**
 * 按名次计算某条工具结果的字符上限。
 *
 * @param rank 距最近一条工具结果的名次：0 为最近。
 * @param policy 剪枝策略。
 * @returns 该名次工具结果的字符上限。
 */
export function charLimitForRank(rank: number, policy: ToolResultPrunePolicy): number {
  if (rank < policy.recentCount) {
    return policy.recentChars;
  }
  if (rank < policy.recentCount + policy.midCount) {
    return policy.midChars;
  }
  return policy.oldChars;
}

/** 按字符上限做首尾截断，并返回精确省略数。 */
function truncateToLimit(text: string, maxChars: number): PrunedContent {
  const points = toCodePoints(text);
  if (points.length <= maxChars) {
    return { text, omittedChars: 0, truncated: false };
  }
  if (maxChars === 0) {
    return { text: omissionMarker(points.length), omittedChars: points.length, truncated: true };
  }
  const headChars = Math.ceil(maxChars * 0.75);
  const tailChars = maxChars - headChars;
  const head = points.slice(0, headChars).join('');
  const tail = tailChars === 0 ? '' : points.slice(points.length - tailChars).join('');
  const omittedChars = points.length - maxChars;
  return { text: `${head}${omissionMarker(omittedChars)}${tail}`, omittedChars, truncated: true };
}

/**
 * 对会话消息中的工具结果做陈旧分级剪枝。
 *
 * @param messages 当前会话消息（按时间顺序，最近在末尾）。
 * @param policy 剪枝策略；默认 {@link DEFAULT_TOOL_RESULT_PRUNE_POLICY}。
 * @returns 新数组：只替换 `role='tool'` 消息的 content，其余消息原样复用；输入链表不被修改。
 */
export function pruneStaleToolResults(
  messages: readonly LlmMessage[],
  policy: ToolResultPrunePolicy = DEFAULT_TOOL_RESULT_PRUNE_POLICY,
): LlmMessage[] {
  const toolIndexes: number[] = [];
  for (const [index, message] of messages.entries()) {
    if (message.role === 'tool') {
      toolIndexes.push(index);
    }
  }
  const result = [...messages];
  for (const [order, messageIndex] of toolIndexes.entries()) {
    const rank = toolIndexes.length - 1 - order;
    const limit = charLimitForRank(rank, policy);
    const message = messages[messageIndex];
    if (message === undefined) {
      continue;
    }
    const pruned = truncateToLimit(message.content, limit);
    if (!pruned.truncated) {
      continue;
    }
    result[messageIndex] = { ...message, content: pruned.text };
  }
  return result;
}
