/**
 * 物品 AI 请求内模型索引：可见模型快照的规范化去重、短码分配与 `item.model.find` 检索。
 *
 * 职责：把模型库只读投影返回的可见模型行收敛成一次请求内有效的快照：按规范化名称去重（系统模型
 * 优先）、按稳定顺序分配 `M001` 短码、生成只含「短码 名称」的全量索引，并在同一快照内执行
 * 名称/简介/标签的确定性检索。
 *
 * 边界：纯函数，不读写数据库、不发 Provider 请求、不做三层可用性与配额判断；快照不落库、
 * 不跨请求复用、不暴露公开端点。索引行不得包含分类、作用域、简介、尺寸、标签、封面或 revision。
 *
 * 依赖方向：只依赖 `@guiwei/shared` 的工具契约与本地 AI 端口类型；禁止依赖模型库仓储、路由或
 * 内容生产链。可见性谓词由模型库只读投影负责，本文件不重新实现权限。
 *
 * 关键不变量：
 * - 超过 800 个去重模型或读取被截断时显式失败，不静默截断索引；
 * - 短码只在本次快照内有效，不写入任何持久化结构；
 * - 同名系统模型优先于家庭模型，保留系统模型所在的位置；
 * - 工具结果的 `description` 截断到 200 字符，且不返回分类、作用域与尺寸。
 *
 * 权威文档：`docs/architecture/implementation/model-and-ai.md` §3.1/§3.2；
 * `docs/architecture/implementation/model-library.md` §5.6；
 * `docs/architecture/implementation/data-and-api.md` §7.10。
 */
import {
  ItemModelFindOutput,
  type ItemModelFindInput,
  type ItemModelFindOutput as ItemModelFindOutputType,
} from '@guiwei/shared';

import type { AiModelSnapshotModel, AiModelSnapshotRead } from './types.js';

/** 单次全量索引最多容纳的模型数；超出时要求分段/分类索引，当前实现显式失败。 */
export const AI_MODEL_INDEX_LIMIT = 800;

/** 单次快照从模型库读取的最大模型数（额外多读一条用于判断是否截断）。 */
export const AI_MODEL_SNAPSHOT_READ_LIMIT = 1_000;

/** `item.model.find` 的默认候选数（未提供 `limit` 时）。 */
export const AI_MODEL_FIND_DEFAULT_LIMIT = 5;

/** 工具候选简介的最大字符数。 */
export const AI_MODEL_CANDIDATE_DESCRIPTION_LIMIT = 200;

/** 请求内模型索引条目。 */
export interface ModelIndexEntry {
  /** 本次请求内有效的短码（`M001` 起）。 */
  readonly code: string;
  /** 模型 id。 */
  readonly modelId: string;
  /** 作用域；同名去重后系统模型优先。 */
  readonly scope: 'system' | 'family';
  /** 展示名。 */
  readonly name: string;
  /** 规范化名称（去空白、全角/半角与大小写归一），用于去重与名称匹配。 */
  readonly normalizedName: string;
  /** 简介原文；无简介为空串。 */
  readonly description: string;
  /** 规范化简介，用于包含匹配。 */
  readonly normalizedDescription: string;
  /** 标签原文。 */
  readonly tags: readonly string[];
  /** 规范化标签，用于包含匹配。 */
  readonly normalizedTags: readonly string[];
  /** 当前发布 revision 内容摘要。 */
  readonly revisionDigest: string;
}

/** 请求内模型索引快照。 */
export interface ModelIndexSnapshot {
  /** 去重后的索引条目（顺序即短码顺序）。 */
  readonly entries: readonly ModelIndexEntry[];
  /** 短码 → 条目（服务端映射 AI 输出）。 */
  readonly byCode: ReadonlyMap<string, ModelIndexEntry>;
  /** 索引行（每行只有 `短码 名称`）。 */
  readonly indexLines: readonly string[];
  /** 索引行拼接文本（直接进入系统提示）。 */
  readonly indexText: string;
}

/** 构建结果：成功返回快照，规模超限返回稳定失败（不静默截断）。 */
export type BuildModelIndexResult =
  | { readonly ok: true; readonly snapshot: ModelIndexSnapshot }
  | { readonly ok: false; readonly reason: 'model_index_overflow'; readonly modelCount: number };

/** 搜索评分：名称精确命中 > 名称包含 > 标签命中 > 简介包含。 */
const SEARCH_SCORE_NAME_EXACT = 5;
const SEARCH_SCORE_NAME_CONTAINS = 4;
const SEARCH_SCORE_TAG_EXACT = 3;
const SEARCH_SCORE_TAG_CONTAINS = 2;
const SEARCH_SCORE_DESCRIPTION_CONTAINS = 1;

/**
 * 规范化模型名称：NFKC（全角/半角归一）、小写、去首尾空白并折叠内部空白。
 *
 * @param value 原始名称。
 * @returns 用于同名去重与名称检索的规范化文本。
 */
export function normalizeModelName(value: string): string {
  return normalizeSearchText(value);
}

/**
 * 构建请求内模型索引。
 *
 * @param read 模型库只读投影返回的可见模型与截断标记。
 * @returns 快照；去重后超过 {@link AI_MODEL_INDEX_LIMIT} 或读取被截断时返回稳定失败。
 * @remarks 读取顺序使用目录投影顺序（`updatedAt DESC, id DESC`）；同名去重保留首次出现的位置，
 * 家庭模型先出现而系统模型后出现时用系统模型替换该位置，保证系统模型优先且顺序稳定。
 */
export function buildModelIndex(read: AiModelSnapshotRead): BuildModelIndexResult {
  const deduped: AiModelSnapshotModel[] = [];
  const positionByName = new Map<string, number>();
  for (const model of read.models) {
    const normalizedName = normalizeModelName(model.name);
    if (normalizedName.length === 0) {
      continue;
    }
    const existingPosition = positionByName.get(normalizedName);
    if (existingPosition === undefined) {
      positionByName.set(normalizedName, deduped.length);
      deduped.push(model);
      continue;
    }
    const existing = deduped[existingPosition];
    if (existing !== undefined && existing.scope === 'family' && model.scope === 'system') {
      deduped[existingPosition] = model;
    }
  }
  if (read.truncated || deduped.length > AI_MODEL_INDEX_LIMIT) {
    return { ok: false, reason: 'model_index_overflow', modelCount: deduped.length };
  }
  const entries = deduped.map((model, index) => toEntry(model, index));
  const byCode = new Map(entries.map((entry) => [entry.code, entry]));
  const indexLines = entries.map((entry) => `${entry.code} ${indexName(entry.name)}`);
  return {
    ok: true,
    snapshot: {
      entries,
      byCode,
      indexLines,
      indexText: indexLines.join('\n'),
    },
  };
}

/**
 * 在请求内快照中执行确定性检索：名称精确/包含、简介包含、标签包含。
 *
 * @param snapshot 请求内模型索引。
 * @param input 共享 `item.model.find` 输入（1–3 个互补查询，可选总量上限）。
 * @returns 合并去重、按相关度排序并截断到 `limit` 的候选；不含分类、作用域与尺寸。
 * @throws {@link import('zod').ZodError} 候选输出不符合共享契约时抛出（由工具 handler 转成结构化错误）。
 * @remarks 每个 query 同时按整句与空格拆分后的词匹配；同一模型在多个 query 中命中时保留最高分，
 * 分数相同按短码升序（即索引顺序）排序，保证同一快照下的结果可复现。
 */
export function searchModelCandidates(
  snapshot: ModelIndexSnapshot,
  input: ItemModelFindInput,
): ItemModelFindOutputType {
  const limit = input.limit ?? AI_MODEL_FIND_DEFAULT_LIMIT;
  const terms = [...new Set(input.queries.flatMap(splitQueryTerms))];
  const bestByCode = new Map<string, { readonly entry: ModelIndexEntry; readonly score: number }>();
  for (const term of terms) {
    for (const entry of snapshot.entries) {
      const score = scoreEntry(entry, term);
      if (score === 0) {
        continue;
      }
      const existing = bestByCode.get(entry.code);
      if (existing === undefined || score > existing.score) {
        bestByCode.set(entry.code, { entry, score });
      }
    }
  }
  const ordered = [...bestByCode.values()]
    .sort((left, right) => right.score - left.score || left.entry.code.localeCompare(right.entry.code))
    .slice(0, limit)
    .map(({ entry }) => ({
      code: entry.code,
      name: entry.name,
      description: truncateDescription(entry.description),
      tags: [...entry.tags],
    }));
  return ItemModelFindOutput.parse({ candidates: ordered });
}

/**
 * 搜索文本规范化：NFKC、小写、去首尾空白并折叠内部空白。
 *
 * @param value 原始文本。
 * @returns 用于包含匹配的规范化文本。
 */
function normalizeSearchText(value: string): string {
  return value.normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ').trim();
}

/**
 * 拆分单个查询为整句 + 空格分隔的关键词。
 *
 * @param query 原始查询。
 * @returns 去重后的检索词；空白查询返回空数组。
 */
function splitQueryTerms(query: string): string[] {
  const normalized = normalizeSearchText(query);
  if (normalized.length === 0) {
    return [];
  }
  return [...new Set([normalized, ...normalized.split(' ').filter((term) => term.length > 0)])];
}

/**
 * 计算单个检索词对条目的相关度分数。
 *
 * @param entry 索引条目。
 * @param term 规范化检索词。
 * @returns 0 表示未命中；分数越大越相关。
 */
function scoreEntry(entry: ModelIndexEntry, term: string): number {
  if (entry.normalizedName === term) {
    return SEARCH_SCORE_NAME_EXACT;
  }
  if (entry.normalizedName.includes(term)) {
    return SEARCH_SCORE_NAME_CONTAINS;
  }
  if (entry.normalizedTags.includes(term)) {
    return SEARCH_SCORE_TAG_EXACT;
  }
  if (entry.normalizedTags.some((tag) => tag.includes(term))) {
    return SEARCH_SCORE_TAG_CONTAINS;
  }
  if (entry.normalizedDescription.includes(term)) {
    return SEARCH_SCORE_DESCRIPTION_CONTAINS;
  }
  return 0;
}

/**
 * 源行 → 索引条目。
 *
 * @param model 可见模型源行。
 * @param index 去重后的序号（0 基）。
 * @returns 索引条目。
 */
function toEntry(model: AiModelSnapshotModel, index: number): ModelIndexEntry {
  const description = model.description ?? '';
  return {
    code: `M${String(index + 1).padStart(3, '0')}`,
    modelId: model.modelId,
    scope: model.scope,
    name: model.name,
    normalizedName: normalizeModelName(model.name),
    description,
    normalizedDescription: normalizeSearchText(description),
    tags: [...model.tags],
    normalizedTags: model.tags.map(normalizeSearchText),
    revisionDigest: model.revisionDigest,
  };
}

/**
 * 索引中的名称：折叠换行/制表符，保证一行一个模型。
 *
 * @param name 模型展示名。
 * @returns 单行名称。
 */
function indexName(name: string): string {
  return name.replace(/[\r\n\t]+/gu, ' ').replace(/\s+/gu, ' ').trim();
}

/**
 * 截断候选简介到契约上限（按 Unicode 码点计数）。
 *
 * @param description 简介原文。
 * @returns 不超过 {@link AI_MODEL_CANDIDATE_DESCRIPTION_LIMIT} 个字符的文本。
 */
function truncateDescription(description: string): string {
  const characters = [...description];
  return characters.length <= AI_MODEL_CANDIDATE_DESCRIPTION_LIMIT
    ? description
    : characters.slice(0, AI_MODEL_CANDIDATE_DESCRIPTION_LIMIT).join('');
}
