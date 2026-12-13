/**
 * AI Profile/Skill 注册表测试。
 *
 * 覆盖：8 个 Profile、3 个 Skill、延迟 Skill 解析、宿主管辖与闸门声明、注册表自洽校验。
 * 权威：model-and-ai §3.3；ai-harness §6。
 */
import { describe, expect, it } from 'vitest';

import {
  AI_PROFILE_IDS,
  AI_PROFILE_REGISTRY,
  AI_RUNTIME_PROFILE_IDS,
  AI_SKILL_IDS,
  AI_SKILL_REGISTRY,
  AiProfileIdSchema,
  resolveProfileTools,
  validateAiKernelRegistry,
} from './profiles.js';

describe('Profile 注册表', () => {
  it('覆盖 8 个 Profile 且注册表自洽', () => {
    expect(AI_PROFILE_IDS).toHaveLength(8);
    expect(Object.keys(AI_PROFILE_REGISTRY).sort()).toEqual([...AI_PROFILE_IDS].sort());
    expect(validateAiKernelRegistry()).toEqual([]);
  });

  it('运行时/生产宿主划分正确', () => {
    expect(AI_RUNTIME_PROFILE_IDS).toEqual(['ai.add_item', 'ai.complete_item', 'ai.find_fast']);
    expect(AI_PROFILE_REGISTRY['ai.storage_advice'].host).toBe('production');
    expect(AI_PROFILE_REGISTRY['ai.model_author'].host).toBe('production');
    expect(AI_PROFILE_REGISTRY['ai.model_batch'].phase).toBe('p1');
  });

  it('人工闸门：仅生产 Profile 声明按作用域等待原因', () => {
    expect(AI_PROFILE_REGISTRY['ai.model_author'].gate).toEqual({
      system: 'human_approval',
      family: 'family_preview',
    });
    expect(AI_PROFILE_REGISTRY['ai.add_item'].gate).toBeNull();
  });

  it('Profile ID 枚举拒绝未知值', () => {
    expect(AiProfileIdSchema.safeParse('ai.add_item').success).toBe(true);
    expect(AiProfileIdSchema.safeParse('ai.unknown').success).toBe(false);
  });

  it('ai.add_item 使用 item.model.find，不再声明旧 model.candidates', () => {
    const tools = AI_PROFILE_REGISTRY['ai.add_item'].tools;
    expect(tools).toContain('item.model.find');
    expect(tools).not.toContain('model.candidates');
  });
});

describe('Skill 注册表与工具解析', () => {
  it('覆盖 3 个延迟 Skill；P1 边界标记正确', () => {
    expect(AI_SKILL_IDS).toHaveLength(3);
    expect(AI_SKILL_REGISTRY['model.batch'].phase).toBe('p1');
    expect(AI_SKILL_REGISTRY['model.sampling'].phase).toBe('p1');
    expect(AI_SKILL_REGISTRY['model.shape-gap'].requiresNativeToolUpdate).toBe(true);
  });

  it('基础工具随 Profile 激活；延迟 Skill 仅在加载后贡献工具', () => {
    const base = resolveProfileTools('ai.model_author');
    expect(base).toContain('model.createDraft');
    expect(base).not.toContain('shape.gap.report');
    const withSkill = resolveProfileTools('ai.model_author', ['model.shape-gap']);
    expect(withSkill).toContain('shape.gap.report');
    expect(withSkill.length).toBe(base.length + 1);
  });

  it('未声明的 Skill 不贡献工具；管理端开关可关闭工具', () => {
    const notDeferred = resolveProfileTools('ai.add_item', ['model.shape-gap']);
    expect(notDeferred).not.toContain('shape.gap.report');
    const switched = resolveProfileTools('ai.add_item', [], { 'web.search': false });
    expect(switched).not.toContain('web.search');
    expect(switched).toContain('family.lexicon');
  });
});
