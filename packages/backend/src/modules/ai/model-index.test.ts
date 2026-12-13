/**
 * 物品 AI 请求内模型索引单元测试（无数据库、无网络）。
 *
 * 覆盖：名称规范化与同名去重（系统模型优先）、短码稳定分配、索引行不含分类/作用域/简介/标签、
 * 规模上限与读取截断的显式失败，以及 `item.model.find` 的多查询合并/去重/limit/简介截断。
 */
import { describe, expect, it } from 'vitest';

import { ItemModelFindInput } from '@guiwei/shared';

import {
  AI_MODEL_CANDIDATE_DESCRIPTION_LIMIT,
  AI_MODEL_INDEX_LIMIT,
  buildModelIndex,
  normalizeModelName,
  searchModelCandidates,
  type ModelIndexSnapshot,
} from './model-index';
import type { AiModelSnapshotModel } from './types';

/** 构造可见模型源行。 */
function model(
  overrides: Partial<AiModelSnapshotModel> & Pick<AiModelSnapshotModel, 'modelId' | 'name'>,
): AiModelSnapshotModel {
  return {
    scope: 'family',
    description: null,
    category: null,
    tags: [],
    revisionDigest: `sha256:${overrides.modelId}`,
    ...overrides,
  };
}

/** 构建测试快照（断言失败时直接抛出，避免非空断言扩散）。 */
function snapshotOf(models: readonly AiModelSnapshotModel[]): ModelIndexSnapshot {
  const built = buildModelIndex({ models, truncated: false });
  if (!built.ok) {
    throw new Error(`测试快照构建失败：${built.reason}`);
  }
  return built.snapshot;
}

describe('normalizeModelName', () => {
  it('全角/半角、大小写与空白归一', () => {
    expect(normalizeModelName('  ＳＵＭＭＥＲ   收纳盒  ')).toBe('summer 收纳盒');
    expect(normalizeModelName('煎炒锅')).toBe('煎炒锅');
  });
});

describe('buildModelIndex', () => {
  it('按规范化名称去重，系统模型优先且短码按快照顺序稳定分配', () => {
    const snapshot = snapshotOf([
      model({
        modelId: 'family-1',
        scope: 'family',
        name: '煎炒锅',
        description: '家庭同名模型',
        category: '厨房',
        tags: ['家庭'],
      }),
      model({ modelId: 'family-2', name: '汤锅', tags: ['锅具'] }),
      model({
        modelId: 'system-1',
        scope: 'system',
        name: ' 煎炒锅 ',
        description: '系统模型简介',
        category: '烹饪',
        tags: ['锅具'],
      }),
    ]);

    expect(snapshot.entries).toHaveLength(2);
    expect(snapshot.entries[0]).toMatchObject({
      code: 'M001',
      modelId: 'system-1',
      scope: 'system',
      name: ' 煎炒锅 ',
      revisionDigest: 'sha256:system-1',
    });
    expect(snapshot.entries[1]).toMatchObject({ code: 'M002', modelId: 'family-2' });
    expect(snapshot.byCode.get('M001')?.modelId).toBe('system-1');
    expect(snapshot.indexLines).toEqual(['M001 煎炒锅', 'M002 汤锅']);
    // 全量索引只有短码与名称：分类、作用域、简介、标签都不进入提示。
    const indexText = snapshot.indexText;
    expect(indexText).not.toContain('系统模型简介');
    expect(indexText).not.toContain('烹饪');
    expect(indexText).not.toContain('锅具');
    expect(indexText).not.toContain('system');
    expect(indexText).not.toContain('family');
  });

  it('索引名称折叠换行，保证一行一个模型', () => {
    const snapshot = snapshotOf([model({ modelId: 'm-1', name: '收纳盒\n第二行\t说明' })]);
    expect(snapshot.indexLines).toEqual(['M001 收纳盒 第二行 说明']);
  });

  it('读取被截断或去重后超过上限时显式失败，不静默生成不完整索引', () => {
    const truncated = buildModelIndex({
      models: [model({ modelId: 'm-1', name: '锅' })],
      truncated: true,
    });
    expect(truncated).toMatchObject({ ok: false, reason: 'model_index_overflow' });

    const overflow = buildModelIndex({
      models: Array.from({ length: AI_MODEL_INDEX_LIMIT + 1 }, (_, index) =>
        model({ modelId: `m-${index}`, name: `模型 ${index}` }),
      ),
      truncated: false,
    });
    expect(overflow).toMatchObject({ ok: false, reason: 'model_index_overflow' });
  });
});

describe('searchModelCandidates', () => {
  /** 三个锅具模型，用于验证多查询合并、去重与排序。 */
  const snapshot = snapshotOf([
    model({
      modelId: 'wok',
      name: '煎炒锅',
      description: '适用于中式爆炒的深口锅具',
      tags: ['锅具', '厨房'],
    }),
    model({ modelId: 'soup', name: '汤锅', description: '适合煲汤', tags: ['锅具'] }),
    model({ modelId: 'milk', name: '奶锅', description: '小容量加热', tags: ['锅具'] }),
  ]);

  it('多查询合并去重、名称命中优先于标签，并按 limit 截断', () => {
    const input = ItemModelFindInput.parse({ queries: ['煎炒', '锅具'], limit: 2 });
    const output = searchModelCandidates(snapshot, input);
    expect(output.candidates.map((candidate) => candidate.code)).toEqual(['M001', 'M002']);
    // 同一模型同时命中多个 query 时只出现一次。
    expect(new Set(output.candidates.map((candidate) => candidate.code)).size).toBe(
      output.candidates.length,
    );
    expect(output.candidates[0]).toMatchObject({
      code: 'M001',
      name: '煎炒锅',
      description: '适用于中式爆炒的深口锅具',
      tags: ['锅具', '厨房'],
    });
  });

  it('简介包含匹配、空格拆词与默认 limit', () => {
    const output = searchModelCandidates(
      snapshot,
      ItemModelFindInput.parse({ queries: ['煲汤 加热'] }),
    );
    expect(output.candidates.map((candidate) => candidate.code)).toEqual(['M002', 'M003']);
  });

  it('工具候选简介截断到 200 字符，不含分类/作用域/尺寸', () => {
    const longDescription = '锅'.repeat(AI_MODEL_CANDIDATE_DESCRIPTION_LIMIT + 50);
    const withLong = snapshotOf([
      model({ modelId: 'long', name: '长简介锅', description: longDescription, tags: [] }),
    ]);
    const output = searchModelCandidates(
      withLong,
      ItemModelFindInput.parse({ queries: ['长简介'] }),
    );
    expect(output.candidates[0]?.description).toHaveLength(AI_MODEL_CANDIDATE_DESCRIPTION_LIMIT);
    expect(output.candidates[0]).not.toHaveProperty('category');
    expect(output.candidates[0]).not.toHaveProperty('scope');
    expect(output.candidates[0]).not.toHaveProperty('dimsCm');
  });

  it('无命中返回空候选（不伪造结果）', () => {
    const output = searchModelCandidates(
      snapshot,
      ItemModelFindInput.parse({ queries: ['冰箱'] }),
    );
    expect(output.candidates).toEqual([]);
  });
});
