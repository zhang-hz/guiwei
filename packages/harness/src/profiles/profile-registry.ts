/**
 * ProfileRegistry：Profile/Skill 注册、启动校验、版本快照与工具开关解析。
 *
 * 职责：管理按产品能力分册的 Profile 定义与生产可选 Skill；Run 启动时解析不可变快照
 * （版本、工具可见集合、已加载 Skill、是否需要原生 tool-update），运行中不改变。
 *
 * 权威文档：`docs/architecture/implementation/model-and-ai.md` §3.3「Profile 与 Skill 清单」；
 * 概念边界见 `docs/architecture/backend/ai-harness.md` §6「Profile 与 Skill」。
 *
 * 约束：
 * - 运行时入口自动激活 Profile，不暴露 Skill 目录；生产基础 Profile 自动激活，Skill 按需加载。
 * - 管理端只做工具开关：开关只能引用 Profile 声明过的工具，未知工具名启动/解析即报错。
 * - 依赖工具必须在注册前完成注册；缺失工具让 Run 启动失败，不静默裁剪工具集。
 *
 * 维护归属：AI Harness 与网关（backend-platform）。
 */
import { AiCapability } from '@guiwei/shared';

import type { JsonValue } from '../schema/json-schema.js';
import type { ProfileDefinition, ProfileGateRequirement, ProfileSnapshot, RunBudgetLimits, SkillDefinition, ToolSwitchConfig } from '../contracts/profile.js';
import type { HarnessHost } from '../contracts/tool.js';
import { ToolContractError, ToolRegistry } from '../tools/tool-registry.js';

/** Profile/Skill 契约错误分类。 */
export type ProfileContractErrorCode =
  | 'contract_invalid'
  | 'duplicate_id'
  | 'tool_missing'
  | 'skill_missing'
  | 'switch_unknown'
  | 'gate_misuse';

/** Profile/Skill 注册或解析错误；属于启动期配置错误。 */
export class ProfileContractError extends Error {
  /** 错误分类。 */
  public readonly code: ProfileContractErrorCode;

  /**
   * @param code 错误分类。
   * @param message 中文原因；只含 ID/字段，不含业务数据。
   */
  public constructor(code: ProfileContractErrorCode, message: string) {
    super(message);
    this.name = 'ProfileContractError';
    this.code = code;
  }
}

/** Profile ID 格式：`ai.` 前缀 + 小写下划线能力名（如 `ai.add_item`）。 */
const PROFILE_ID_PATTERN = /^ai\.[a-z][a-z0-9_]*$/;

/** Skill ID 格式：点分小写标识符（如 `model.shape-gap`）。 */
const SKILL_ID_PATTERN = /^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)+$/;

/** 校验预算上限结构。 */
function assertBudget(budget: RunBudgetLimits): void {
  if (!Number.isInteger(budget.maxModelCalls) || budget.maxModelCalls < 1) {
    throw new ProfileContractError('contract_invalid', '预算 maxModelCalls 必须是 ≥1 的整数');
  }
  if (!Number.isInteger(budget.maxToolCalls) || budget.maxToolCalls < 1) {
    throw new ProfileContractError('contract_invalid', '预算 maxToolCalls 必须是 ≥1 的整数');
  }
  if (budget.maxCostMicros !== null && (!Number.isInteger(budget.maxCostMicros) || budget.maxCostMicros < 0)) {
    throw new ProfileContractError('contract_invalid', '预算 maxCostMicros 必须是非负整数或 null');
  }
  if (budget.maxDurationMs !== null && (!Number.isInteger(budget.maxDurationMs) || budget.maxDurationMs < 1)) {
    throw new ProfileContractError('contract_invalid', '预算 maxDurationMs 必须是正整数或 null');
  }
  if (!Number.isInteger(budget.maxRevisions) || budget.maxRevisions < 0) {
    throw new ProfileContractError('contract_invalid', '预算 maxRevisions 必须是非负整数');
  }
  if (!Number.isInteger(budget.maxOutputRepairAttempts) || budget.maxOutputRepairAttempts < 0) {
    throw new ProfileContractError('contract_invalid', '预算 maxOutputRepairAttempts 必须是非负整数');
  }
}

/** 校验闸门声明。 */
function assertGate(gate: ProfileGateRequirement | null, host: HarnessHost): void {
  if (host === 'runtime' && gate !== null) {
    throw new ProfileContractError(
      'gate_misuse',
      '运行时 Profile 不能声明人工闸门：用户确认发生在 API 返回之后，不是 Run 内 waiting_human',
    );
  }
}

/** 校验 Profile 定义的非工具字段。 */
function assertProfileShape(definition: ProfileDefinition): void {
  if (!PROFILE_ID_PATTERN.test(definition.id)) {
    throw new ProfileContractError('contract_invalid', `Profile ID 不合法：${String(definition.id)}`);
  }
  if (definition.version.trim().length === 0) {
    throw new ProfileContractError('contract_invalid', `Profile ${definition.id} 缺少版本`);
  }
  if (!AiCapability.safeParse(definition.capability).success) {
    throw new ProfileContractError('contract_invalid', `Profile ${definition.id} 能力 ID 未登记`);
  }
  if (definition.host !== 'runtime' && definition.host !== 'production') {
    throw new ProfileContractError('contract_invalid', `Profile ${definition.id} 宿主不合法`);
  }
  if (definition.description.trim().length === 0) {
    throw new ProfileContractError('contract_invalid', `Profile ${definition.id} 缺少描述`);
  }
  if (!Number.isInteger(definition.toolRetryAttempts) || definition.toolRetryAttempts < 0) {
    throw new ProfileContractError('contract_invalid', `Profile ${definition.id} toolRetryAttempts 必须是非负整数`);
  }
  if (!Number.isInteger(definition.modelTimeoutMs) || definition.modelTimeoutMs < 1) {
    throw new ProfileContractError('contract_invalid', `Profile ${definition.id} modelTimeoutMs 必须是正整数`);
  }
  assertBudget(definition.budget);
  assertGate(definition.gate, definition.host);
  if (definition.host === 'runtime' && definition.deferredSkills.length > 0) {
    throw new ProfileContractError('contract_invalid', `运行时 Profile ${definition.id} 不能声明延迟 Skill`);
  }
}

/** 校验 Skill 定义的非工具字段。 */
function assertSkillShape(definition: SkillDefinition): void {
  if (!SKILL_ID_PATTERN.test(definition.id)) {
    throw new ProfileContractError('contract_invalid', `Skill ID 不合法：${String(definition.id)}`);
  }
  if (definition.version.trim().length === 0) {
    throw new ProfileContractError('contract_invalid', `Skill ${definition.id} 缺少版本`);
  }
  if (definition.host !== 'production') {
    throw new ProfileContractError('contract_invalid', `Skill ${definition.id} 只能用于生产宿主`);
  }
  if (definition.description.trim().length === 0) {
    throw new ProfileContractError('contract_invalid', `Skill ${definition.id} 缺少描述`);
  }
  if (definition.tools.length === 0) {
    throw new ProfileContractError('contract_invalid', `Skill ${definition.id} 至少需要声明一个工具`);
  }
}

/** Profile 解析选项。 */
export interface ResolveProfileOptions {
  /** 管理端工具开关；只影响该 Run 的可见集合，不回写 Registry。 */
  readonly toolSwitches?: ToolSwitchConfig;
  /** 需要加载的延迟 Skill ID；运行时 Run 必须为空。 */
  readonly skillIds?: readonly string[];
}

/**
 * Profile/Skill 注册表；一个 Harness 实例持有一个。
 *
 * @remarks 注册顺序：先注册工具到 {@link ToolRegistry}，再注册 Skill/Profile；
 * Profile 的延迟 Skill 引用在调用 {@link ProfileRegistry.assertReady} 或解析 Run 时校验。
 */
export class ProfileRegistry {
  private readonly tools: ToolRegistry;
  private readonly profileDefinitions = new Map<string, ProfileDefinition>();
  private readonly skillDefinitions = new Map<string, SkillDefinition>();

  /**
   * @param tools 工具注册表；用于校验 Profile 工具白名单与命名空间。
   */
  public constructor(tools: ToolRegistry) {
    this.tools = tools;
  }

  /**
   * 注册 Profile。
   *
   * @param definition Profile 定义。
   * @throws {@link ProfileContractError} 结构非法、ID 重复或工具不可用时抛出。
   */
  public registerProfile(definition: ProfileDefinition): void {
    assertProfileShape(definition);
    if (this.profileDefinitions.has(definition.id)) {
      throw new ProfileContractError('duplicate_id', `Profile ID 重复：${definition.id}`);
    }
    this.assertToolsVisible(definition.id, definition.tools, definition.host);
    this.profileDefinitions.set(definition.id, definition);
  }

  /**
   * 注册延迟 Skill。
   *
   * @param definition Skill 定义。
   * @throws {@link ProfileContractError} 结构非法、ID 重复或工具不可用时抛出。
   */
  public registerSkill(definition: SkillDefinition): void {
    assertSkillShape(definition);
    if (this.skillDefinitions.has(definition.id)) {
      throw new ProfileContractError('duplicate_id', `Skill ID 重复：${definition.id}`);
    }
    this.assertToolsVisible(definition.id, definition.tools, definition.host);
    this.skillDefinitions.set(definition.id, definition);
  }

  /** 批量注册 Profile；任一失败即终止启动。 */
  public registerProfiles(definitions: readonly ProfileDefinition[]): void {
    for (const definition of definitions) {
      this.registerProfile(definition);
    }
  }

  /** 批量注册 Skill；任一失败即终止启动。 */
  public registerSkills(definitions: readonly SkillDefinition[]): void {
    for (const definition of definitions) {
      this.registerSkill(definition);
    }
  }

  /**
   * 启动校验：确认所有 Profile 的延迟 Skill 引用存在且工具可见。
   *
   * @throws {@link ProfileContractError} 存在缺失 Skill 或工具时抛出。
   */
  public assertReady(): void {
    for (const definition of this.profileDefinitions.values()) {
      for (const skillId of definition.deferredSkills) {
        const skill = this.skillDefinitions.get(skillId);
        if (skill === undefined) {
          throw new ProfileContractError('skill_missing', `Profile ${definition.id} 引用了未注册 Skill：${skillId}`);
        }
        this.assertToolsVisible(definition.id, skill.tools, definition.host);
      }
    }
  }

  /**
   * 解析 Run 启动快照。
   *
   * @param profileId Profile ID。
   * @param options 工具开关与已加载 Skill。
   * @returns 冻结的 Profile 快照（版本、可见工具名、Skill 集合、原生 tool-update 需求）。
   * @throws {@link ProfileContractError} Profile/Skill 缺失、开关引用未知工具时抛出。
   */
  public resolve(profileId: string, options: ResolveProfileOptions = {}): ProfileSnapshot {
    const profile = this.profileDefinitions.get(profileId);
    if (profile === undefined) {
      throw new ProfileContractError('tool_missing', `Profile 未注册：${profileId}`);
    }
    const skillIds = options.skillIds ?? [];
    if (profile.host === 'runtime' && skillIds.length > 0) {
      throw new ProfileContractError('gate_misuse', `运行时 Profile ${profileId} 不接受 Skill 加载`);
    }
    const loadedSkills: SkillDefinition[] = [];
    for (const skillId of skillIds) {
      if (!profile.deferredSkills.includes(skillId)) {
        throw new ProfileContractError('skill_missing', `Profile ${profileId} 未声明延迟 Skill：${skillId}`);
      }
      const skill = this.skillDefinitions.get(skillId);
      if (skill === undefined) {
        throw new ProfileContractError('skill_missing', `Skill 未注册：${skillId}`);
      }
      loadedSkills.push(skill);
    }
    const switches = options.toolSwitches ?? {};
    const declaredTools = new Set(profile.tools);
    for (const skill of loadedSkills) {
      for (const name of skill.tools) {
        declaredTools.add(name);
      }
    }
    for (const name of Object.keys(switches)) {
      if (!declaredTools.has(name)) {
        throw new ProfileContractError(
          'switch_unknown',
          `Profile ${profileId} 的工具开关引用了未声明工具：${name}`,
        );
      }
    }
    const enabled = (name: string): boolean => switches[name] !== false;
    const visibleToolNames = [...profile.tools, ...loadedSkills.flatMap((skill) => skill.tools)]
      .filter((name, index, all) => all.indexOf(name) === index)
      .filter(enabled);
    const resolved = this.tools.resolveVisible(visibleToolNames, profile.host);
    if (resolved.length !== visibleToolNames.length) {
      throw new ProfileContractError('tool_missing', `Profile ${profileId} 可见工具解析不完整`);
    }
    return Object.freeze({
      profile,
      skills: Object.freeze(loadedSkills),
      visibleToolNames: Object.freeze(visibleToolNames),
      requiresNativeToolUpdate:
        profile.requiresNativeToolUpdate || loadedSkills.some((skill) => skill.requiresNativeToolUpdate),
    });
  }

  /** 取 Profile 定义（只读）；管理端与测试使用。 */
  public getProfile(profileId: string): ProfileDefinition | undefined {
    return this.profileDefinitions.get(profileId);
  }

  /** 取 Skill 定义（只读）；管理端与测试使用。 */
  public getSkill(skillId: string): SkillDefinition | undefined {
    return this.skillDefinitions.get(skillId);
  }

  /** 已注册 Profile 列表（按注册顺序）。 */
  public listProfiles(): readonly ProfileDefinition[] {
    return [...this.profileDefinitions.values()];
  }

  /** 已注册 Skill 列表（按注册顺序）。 */
  public listSkills(): readonly SkillDefinition[] {
    return [...this.skillDefinitions.values()];
  }

  /** 校验工具白名单在给定宿主可见；把工具注册错误归一为 Profile 契约错误。 */
  private assertToolsVisible(ownerId: string, toolNames: readonly string[], host: HarnessHost): void {
    try {
      this.tools.resolveVisible(toolNames, host);
    } catch (error: unknown) {
      if (error instanceof ToolContractError) {
        throw new ProfileContractError('tool_missing', `${ownerId} 的工具白名单不合法：${error.message}`);
      }
      throw error;
    }
  }
}

/** 管理端 Profile 工具开关载荷：JSON 值校验后转换为 {@link ToolSwitchConfig}（Host 使用）。 */
export function parseToolSwitchConfig(value: JsonValue): ToolSwitchConfig {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new ProfileContractError('contract_invalid', '工具开关必须是 JSON 对象');
  }
  const switches: Record<string, boolean> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry !== 'boolean') {
      throw new ProfileContractError('contract_invalid', `工具开关 ${key} 必须是布尔值`);
    }
    switches[key] = entry;
  }
  return switches;
}
