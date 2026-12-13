/**
 * AI 工具/命名空间共享契约测试。
 *
 * 覆盖：工具注册表自洽、命名空间宿主授权、副作用等级（发布禁止注册）、
 * retention 与上下文剪枝默认阈值（8192/4096/1024）。
 * 权威：model-and-ai §3.4；ai-harness §10.2/§10.3。
 */
import { describe, expect, it } from 'vitest';

import {
  AI_CONTEXT_PRUNE_DEFAULTS,
  AI_FORBIDDEN_TOOL_NAMES,
  AI_REGISTRABLE_SIDE_EFFECTS,
  AI_TOOL_NAMES,
  AI_TOOL_REGISTRY,
  AiContextPrunePolicySchema,
  AiToolRetentionSchema,
  ItemModelFindInput,
  ItemModelFindOutput,
  isAiToolName,
  isRegistrableSideEffect,
  isToolNamespaceAllowed,
  validateAiToolRegistry,
} from './tools.js';

describe('工具注册表', () => {
  it('注册表键与工具名列表完全一致且无禁止工具', () => {
    expect(Object.keys(AI_TOOL_REGISTRY).sort()).toEqual([...AI_TOOL_NAMES].sort());
    for (const forbidden of AI_FORBIDDEN_TOOL_NAMES) {
      expect(AI_TOOL_NAMES).not.toContain(forbidden);
      expect(isAiToolName(forbidden)).toBe(false);
    }
    expect(AI_TOOL_NAMES.length).toBeGreaterThanOrEqual(28);
  });

  it('item.model.find 为只读共享工具；旧 model.candidates 仍保留注册名', () => {
    expect(AI_TOOL_REGISTRY['item.model.find']).toMatchObject({
      name: 'item.model.find',
      namespace: 'shared.read',
      sideEffect: 'read',
    });
    expect(AI_TOOL_REGISTRY['model.candidates']).toMatchObject({
      name: 'model.candidates',
      namespace: 'shared.read',
      sideEffect: 'read',
    });
    expect(AI_TOOL_NAMES).toContain('item.model.find');
    expect(AI_TOOL_NAMES).toContain('model.candidates');
  });

  it('item.model.find 输入/输出契约：1–3 个查询、limit 1–10、返回短码候选', () => {
    expect(ItemModelFindInput.safeParse({ queries: ['煎炒锅'] }).success).toBe(true);
    expect(
      ItemModelFindInput.safeParse({ queries: ['煎炒锅', '不粘锅', '炒锅'], limit: 10 }).success,
    ).toBe(true);
    expect(ItemModelFindInput.safeParse({ queries: [] }).success).toBe(false);
    expect(ItemModelFindInput.safeParse({ queries: ['a', 'b', 'c', 'd'] }).success).toBe(false);
    expect(ItemModelFindInput.safeParse({ queries: ['锅'], limit: 11 }).success).toBe(false);
    expect(
      ItemModelFindOutput.safeParse({
        candidates: [{ code: 'M001', name: '煎炒锅', description: '', tags: [] }],
      }).success,
    ).toBe(true);
    expect(
      ItemModelFindOutput.safeParse({
        candidates: [{ code: 'M001', name: '煎炒锅', description: '', tags: [], category: '厨房' }],
      }).success,
    ).toBe(false);
  });

  it('注册表自洽（命名空间/宿主/副作用）', () => {
    expect(validateAiToolRegistry()).toEqual([]);
  });

  it('副作用等级：publish 永不注册', () => {
    expect(AI_REGISTRABLE_SIDE_EFFECTS).not.toContain('publish');
    expect(isRegistrableSideEffect('publish')).toBe(false);
    expect(isRegistrableSideEffect('evidence_write')).toBe(true);
    for (const definition of Object.values(AI_TOOL_REGISTRY)) {
      expect(definition.sideEffect).not.toBe('publish');
    }
  });

  it('副作用归类与非权威持久写语义一致', () => {
    // 非权威持久写：草稿行、派生资产、系统公共记忆统一归 draft_write。
    expect(AI_TOOL_REGISTRY['model.createDraft'].sideEffect).toBe('draft_write');
    expect(AI_TOOL_REGISTRY['model.patchDraft'].sideEffect).toBe('draft_write');
    expect(AI_TOOL_REGISTRY['model.render4'].sideEffect).toBe('draft_write');
    expect(AI_TOOL_REGISTRY['memory.write'].sideEffect).toBe('draft_write');
    expect(AI_TOOL_REGISTRY['model.render4'].summary).toContain('派生资产');
    // 内存计算不落盘；审查证据与人工交接各归其档。
    expect(AI_TOOL_REGISTRY['model.validate'].sideEffect).toBe('compute');
    expect(AI_TOOL_REGISTRY['model.compile'].sideEffect).toBe('compute');
    expect(AI_TOOL_REGISTRY['model.diff'].sideEffect).toBe('compute');
    expect(AI_TOOL_REGISTRY['review.record'].sideEffect).toBe('evidence_write');
    expect(AI_TOOL_REGISTRY['review.request'].sideEffect).toBe('human_handoff');
    expect(AI_TOOL_REGISTRY['shape.gap.report'].sideEffect).toBe('human_handoff');
  });
});

describe('命名空间授权', () => {
  it('shared.read 两端可用；runtime 仅运行时；production 仅生产', () => {
    expect(isToolNamespaceAllowed('shared.read', 'runtime')).toBe(true);
    expect(isToolNamespaceAllowed('shared.read', 'production')).toBe(true);
    expect(isToolNamespaceAllowed('runtime', 'runtime')).toBe(true);
    expect(isToolNamespaceAllowed('runtime', 'production')).toBe(false);
    expect(isToolNamespaceAllowed('production', 'runtime')).toBe(false);
    expect(isToolNamespaceAllowed('production', 'production')).toBe(true);
  });

  it('工具实际命名空间与宿主兼容', () => {
    for (const definition of Object.values(AI_TOOL_REGISTRY)) {
      const hosts =
        definition.namespace === 'production'
          ? ['production']
          : definition.namespace === 'runtime'
            ? ['runtime']
            : ['runtime', 'production'];
      for (const host of hosts) {
        expect(
          isToolNamespaceAllowed(definition.namespace, host as 'runtime' | 'production'),
        ).toBe(true);
      }
    }
  });
});

describe('retention 与上下文剪枝默认值', () => {
  it('默认阈值与 DSH 8192/4096/1024 一致', () => {
    expect(AI_CONTEXT_PRUNE_DEFAULTS).toEqual({
      recentChars: 8192,
      recentCount: 1,
      midChars: 4096,
      midCount: 2,
      oldChars: 1024,
    });
    expect(AiContextPrunePolicySchema.safeParse(AI_CONTEXT_PRUNE_DEFAULTS).success).toBe(true);
    expect(AiContextPrunePolicySchema.safeParse({ ...AI_CONTEXT_PRUNE_DEFAULTS, recentCount: 0 }).success).toBe(
      false,
    );
  });

  it('工具级 retention 支持 none/head/tail/headTail', () => {
    for (const retention of [
      { mode: 'none' },
      { mode: 'head', maxChars: 512 },
      { mode: 'tail', maxChars: 512 },
      { mode: 'headTail', headChars: 256, tailChars: 256 },
    ]) {
      expect(AiToolRetentionSchema.safeParse(retention).success).toBe(true);
    }
    expect(AiToolRetentionSchema.safeParse({ mode: 'middle' }).success).toBe(false);
    expect(AiToolRetentionSchema.safeParse({ mode: 'head' }).success).toBe(false);
  });
});
