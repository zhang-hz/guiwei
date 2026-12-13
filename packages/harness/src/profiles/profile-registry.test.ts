/**
 * ProfileRegistry 测试。
 *
 * 覆盖：Profile/Skill 注册校验、工具白名单与命名空间、工具开关、延迟 Skill 加载、
 * 内置 Profile 模板结构与闸门按作用域解析。
 */
import { describe, expect, it } from 'vitest';

import { DEFAULT_PRODUCTION_BUDGET, DEFAULT_RUNTIME_BUDGET, resolveGateWaitReason } from '../contracts/profile.js';
import { MemoryArtifactStore, SequenceIdGenerator } from '../store/memory.js';
import { createTestProfile, createTestSkill, createTestTool } from '../testing/__fixtures__/harness-fixtures.js';
import { ProfileContractError, parseToolSwitchConfig, ProfileRegistry } from './profile-registry.js';
import { BUILTIN_PROFILE_DEFINITIONS, BUILTIN_SKILL_DEFINITIONS, RUNTIME_PROFILE_IDS } from './builtin.js';
import { ToolRegistry } from '../tools/tool-registry.js';

/** 构造注册表并注册两个测试工具。 */
function createRegistry(): ProfileRegistry {
  const tools = new ToolRegistry(new MemoryArtifactStore(new SequenceIdGenerator('artifact_')));
  tools.register(createTestTool({ name: 'family.lexicon' }));
  tools.register(createTestTool({ name: 'search.execute' }));
  tools.register(createTestTool({ name: 'shape.gap.report', namespace: 'production' }));
  return new ProfileRegistry(tools);
}

describe('ProfileRegistry.registerProfile', () => {
  it('注册合法运行时 Profile', () => {
    const registry = createRegistry();
    const profile = createTestProfile();
    registry.registerProfile(profile);
    expect(registry.getProfile(profile.id)).toBe(profile);
    expect(registry.listProfiles()).toHaveLength(1);
  });

  it('拒绝非法 ID、缺失版本与未登记能力', () => {
    const registry = createRegistry();
    expect(() => registry.registerProfile(createTestProfile({ id: 'add_item' }))).toThrow(/ID 不合法/);
    expect(() => registry.registerProfile(createTestProfile({ version: ' ' }))).toThrow(/缺少版本/);
    expect(() =>
      registry.registerProfile(createTestProfile({ capability: 'not_a_capability' as never })),
    ).toThrow(/能力 ID 未登记/);
  });

  it('拒绝运行时 Profile 声明人工闸门或延迟 Skill', () => {
    const registry = createRegistry();
    expect(() =>
      registry.registerProfile(
        createTestProfile({ gate: { waitReasonByScope: { system: 'human_approval', family: 'family_preview' } } }),
      ),
    ).toThrow(/不能声明人工闸门/);
    expect(() => registry.registerProfile(createTestProfile({ deferredSkills: ['model.shape-gap'] }))).toThrow(
      /不能声明延迟 Skill/,
    );
  });

  it('工具白名单缺失或命名空间越权在注册时失败', () => {
    const registry = createRegistry();
    expect(() => registry.registerProfile(createTestProfile({ tools: ['missing.tool'] }))).toThrow(/白名单不合法/);
    expect(() =>
      registry.registerProfile(
        createTestProfile({ host: 'runtime', tools: ['shape.gap.report'] }),
      ),
    ).toThrow(/白名单不合法/);
  });

  it('拒绝重复 Profile ID', () => {
    const registry = createRegistry();
    registry.registerProfile(createTestProfile());
    expect(() => registry.registerProfile(createTestProfile())).toThrow(/重复/);
  });
});

describe('ProfileRegistry.registerSkill', () => {
  it('注册生产 Skill 并校验工具', () => {
    const registry = createRegistry();
    const skill = createTestSkill({ tools: ['shape.gap.report'] });
    registry.registerSkill(skill);
    expect(registry.getSkill(skill.id)).toBe(skill);
    expect(() => registry.registerSkill({ ...skill, id: 'x.y', host: 'runtime' as never })).toThrow(/生产宿主/);
  });

  it('延迟 Skill 引用缺失时 assertReady 失败', () => {
    const registry = createRegistry();
    registry.registerProfile(
      createTestProfile({
        host: 'production',
        capability: 'model.author',
        tools: ['family.lexicon'],
        deferredSkills: ['model.shape-gap'],
      }),
    );
    expect(() => registry.assertReady()).toThrow(/未注册 Skill/);
    registry.registerSkill(createTestSkill({ tools: ['shape.gap.report'] }));
    expect(() => registry.assertReady()).not.toThrow();
  });
});

describe('ProfileRegistry.resolve', () => {
  it('解析快照并冻结工具名', () => {
    const registry = createRegistry();
    registry.registerProfile(createTestProfile({ tools: ['family.lexicon', 'search.execute'] }));
    const snapshot = registry.resolve('ai.add_item');
    expect(snapshot.visibleToolNames).toEqual(['family.lexicon', 'search.execute']);
    expect(snapshot.profile.version).toBe('1');
    expect(snapshot.skills).toEqual([]);
    expect(snapshot.requiresNativeToolUpdate).toBe(false);
  });

  it('管理端开关只关闭已声明工具；未知工具报错', () => {
    const registry = createRegistry();
    registry.registerProfile(createTestProfile({ tools: ['family.lexicon', 'search.execute'] }));
    const snapshot = registry.resolve('ai.add_item', { toolSwitches: { 'search.execute': false } });
    expect(snapshot.visibleToolNames).toEqual(['family.lexicon']);
    expect(() => registry.resolve('ai.add_item', { toolSwitches: { 'missing.tool': false } })).toThrow(
      /开关引用了未声明工具/,
    );
  });

  it('生产 Skill 加载后把延迟工具加入可见集合，并继承原生 tool-update 需求', () => {
    const registry = createRegistry();
    registry.registerSkill(
      createTestSkill({ id: 'model.shape-gap', tools: ['shape.gap.report'], requiresNativeToolUpdate: true }),
    );
    registry.registerProfile(
      createTestProfile({
        id: 'ai.model_author',
        host: 'production',
        capability: 'model.author',
        tools: ['family.lexicon'],
        deferredSkills: ['model.shape-gap'],
      }),
    );
    const snapshot = registry.resolve('ai.model_author', { skillIds: ['model.shape-gap'] });
    expect(snapshot.skills.map((skill) => skill.id)).toEqual(['model.shape-gap']);
    expect(snapshot.visibleToolNames).toEqual(['family.lexicon', 'shape.gap.report']);
    expect(snapshot.requiresNativeToolUpdate).toBe(true);
  });

  it('运行时 Profile 拒绝加载 Skill；未声明的 Skill 拒绝加载', () => {
    const registry = createRegistry();
    registry.registerProfile(createTestProfile());
    expect(() => registry.resolve('ai.add_item', { skillIds: ['model.shape-gap'] })).toThrow(/不接受 Skill/);
  });

  it('缺失 Profile 时抛出契约错误', () => {
    const registry = createRegistry();
    expect(() => registry.resolve('ai.missing')).toThrow(ProfileContractError);
  });
});

describe('内置 Profile/Skill 模板', () => {
  it('内置 Profile 覆盖全部宿主与能力分册', () => {
    expect(BUILTIN_PROFILE_DEFINITIONS.length).toBeGreaterThanOrEqual(8);
    const ids = BUILTIN_PROFILE_DEFINITIONS.map((profile) => profile.id);
    expect(ids).toEqual(
      expect.arrayContaining([
        'ai.add_item',
        'ai.complete_item',
        'ai.find_fast',
        'ai.storage_advice',
        'ai.model_author',
        'ai.model_review',
        'ai.system_memory',
      ]),
    );
    for (const profile of BUILTIN_PROFILE_DEFINITIONS) {
      expect(profile.tools.length).toBeGreaterThan(0);
      // 运行时 Profile 不声明闸门/Skill。
      if (profile.host === 'runtime') {
        expect(profile.gate).toBeNull();
        expect(profile.deferredSkills).toEqual([]);
      }
    }
    expect(RUNTIME_PROFILE_IDS).toEqual(['ai.add_item', 'ai.complete_item', 'ai.find_fast']);
  });

  it('内置 Skill 均为生产宿主且声明工具', () => {
    for (const skill of BUILTIN_SKILL_DEFINITIONS) {
      expect(skill.host).toBe('production');
      expect(skill.tools.length).toBeGreaterThan(0);
    }
  });

  it('ai.add_item 模板使用 item.model.find，不再声明旧 model.candidates', () => {
    const profile = BUILTIN_PROFILE_DEFINITIONS.find((candidate) => candidate.id === 'ai.add_item');
    expect(profile?.tools).toContain('item.model.find');
    expect(profile?.tools).not.toContain('model.candidates');
  });

  it('模型生成 Profile 的闸门按作用域解析为人工审批/家庭预览', () => {
    const profile = BUILTIN_PROFILE_DEFINITIONS.find((candidate) => candidate.id === 'ai.model_author');
    expect(profile).toBeDefined();
    expect(resolveGateWaitReason(profile?.gate ?? null, 'system')).toBe('human_approval');
    expect(resolveGateWaitReason(profile?.gate ?? null, 'family')).toBe('family_preview');
    expect(resolveGateWaitReason(null, 'family')).toBeNull();
  });

  it('内置预算属于运行时/生产默认族', () => {
    const runtime = BUILTIN_PROFILE_DEFINITIONS.find((profile) => profile.id === 'ai.add_item');
    expect(runtime?.budget).toEqual(DEFAULT_RUNTIME_BUDGET);
    const production = BUILTIN_PROFILE_DEFINITIONS.find((profile) => profile.id === 'ai.model_author');
    expect(production?.host).toBe('production');
    expect(production?.budget.maxRevisions).toBe(3);
    expect(DEFAULT_PRODUCTION_BUDGET.maxRevisions).toBe(3);
  });
});

describe('parseToolSwitchConfig', () => {
  it('只接受布尔值对象', () => {
    expect(parseToolSwitchConfig({ 'family.lexicon': false })).toEqual({ 'family.lexicon': false });
    expect(() => parseToolSwitchConfig({ 'family.lexicon': 'no' } as never)).toThrow(/布尔/);
    expect(() => parseToolSwitchConfig([1] as never)).toThrow(/对象/);
  });
});
