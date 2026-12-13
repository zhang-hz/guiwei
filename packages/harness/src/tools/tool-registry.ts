/**
 * ToolRegistry：工具注册、契约校验、命名空间授权与白名单解析。
 *
 * 职责：Host/领域模块在启动时注册工具，Registry 做 DSH 三重契约校验（输入 schema、强制输出 schema、
 * 副作用等级）、命名空间静态授权与全局唯一性检查；Run 启动时按 Profile/开关解析可见集合。
 *
 * 权威文档：`docs/architecture/implementation/model-and-ai.md` §3.4「工具契约与结果栈」、
 * `docs/architecture/backend/ai-harness.md` §10「工具契约与结果」。
 *
 * 约束：
 * - 发布（`publish`）类副作用永不接受注册；删除/业务写/任意代码/任意网络不在允许等级内。
 * - 工具由领域模块实现；Registry 不实现领域逻辑，也不执行工具（执行见 ToolExecutor）。
 * - schema 结构在注册时校验（fail closed）；运行期数据校验在执行器。
 *
 * 维护归属：AI Harness 与网关（backend-platform）。
 */
import type { JsonSchema } from '../schema/json-schema.js';
import { assertSupportedJsonSchema, JsonSchemaError } from '../schema/json-schema.js';
import type { ArtifactStore } from '../contracts/ports.js';
import type {
  HarnessHost,
  ToolDefinition,
  ToolRetention,
  ToolSideEffect,
} from '../contracts/tool.js';
import { isToolNamespaceAllowed, TOOL_NAMESPACES } from '../contracts/tool.js';
import { createToolResultReadTool } from './builtin-result-read.js';

/** 工具契约错误分类。 */
export type ToolContractErrorCode =
  | 'contract_invalid'
  | 'duplicate_name'
  | 'not_found'
  | 'namespace_denied'
  | 'forbidden_side_effect';

/** 工具注册/解析错误；属于启动期配置错误，不应出现在对外响应中。 */
export class ToolContractError extends Error {
  /** 错误分类。 */
  public readonly code: ToolContractErrorCode;

  /**
   * @param code 错误分类。
   * @param message 中文原因；只含工具名/字段，不含业务数据。
   */
  public constructor(code: ToolContractErrorCode, message: string) {
    super(message);
    this.name = 'ToolContractError';
    this.code = code;
  }
}

/** 允许的副作用等级（`publish` 刻意缺席）。 */
const ALLOWED_SIDE_EFFECTS: ReadonlySet<ToolSideEffect> = new Set<ToolSideEffect>([
  'read',
  'compute',
  'draft_write',
  'evidence_write',
  'human_handoff',
]);

/**
 * 工具名格式：点分标识符，至少两段；首段小写，段内允许数字与连字符。
 *
 * @remarks 与共享 AI 工具注册表（`packages/shared/src/ai/tools.ts`）的命名对齐：
 * 名为 camelCase（如 `model.createDraft`、`model.render4`），因此段内首字符后允许大写；
 * 保留小写/连字符命名（如 `shape.lookup`、`memory.read`）同样合法。
 */
const TOOL_NAME_PATTERN = /^[a-z][a-zA-Z0-9-]*(\.[a-z][a-zA-Z0-9-]*)+$/;

/** Harness 自带的会话级产物读取工具名；任何 Profile 都可见，但需显式加入可见集合。 */
export const TOOL_RESULT_READ_NAME = 'tool.result.read';

/** 校验 retention 结构。 */
function assertValidRetention(retention: ToolRetention): void {
  switch (retention.mode) {
    case 'none':
      return;
    case 'head':
    case 'tail':
      if (!Number.isInteger(retention.maxChars) || retention.maxChars < 0) {
        throw new ToolContractError('contract_invalid', 'retention.maxChars 必须是非负整数');
      }
      return;
    case 'headTail':
      if (
        !Number.isInteger(retention.headChars) ||
        retention.headChars < 0 ||
        !Number.isInteger(retention.tailChars) ||
        retention.tailChars < 0
      ) {
        throw new ToolContractError('contract_invalid', 'retention.headChars/tailChars 必须是非负整数');
      }
      return;
    default: {
      const unreachable: never = retention;
      throw new ToolContractError('contract_invalid', `未知 retention 模式：${String(unreachable)}`);
    }
  }
}

/** 校验单个工具的完整契约。 */
function assertValidToolDefinition(tool: ToolDefinition): void {
  if (typeof tool.name !== 'string' || !TOOL_NAME_PATTERN.test(tool.name)) {
    throw new ToolContractError(
      'contract_invalid',
      `工具名 ${String(tool.name)} 不合法：必须是小写点分标识符（如 shape.lookup）`,
    );
  }
  if (!TOOL_NAMESPACES.includes(tool.namespace)) {
    throw new ToolContractError('contract_invalid', `工具 ${tool.name} 命名空间不合法`);
  }
  if (!ALLOWED_SIDE_EFFECTS.has(tool.sideEffect)) {
    throw new ToolContractError(
      'forbidden_side_effect',
      `工具 ${tool.name} 副作用等级 ${String(tool.sideEffect)} 不允许注册：发布/删除/业务写永不在工具集`,
    );
  }
  if (typeof tool.description !== 'string' || tool.description.trim().length === 0) {
    throw new ToolContractError('contract_invalid', `工具 ${tool.name} 缺少描述`);
  }
  if (!Number.isInteger(tool.timeoutMs) || tool.timeoutMs <= 0) {
    throw new ToolContractError('contract_invalid', `工具 ${tool.name} timeoutMs 必须是正整数`);
  }
  assertValidRetention(tool.retention);
  assertSchema(tool.name, 'inputSchema', tool.inputSchema);
  assertSchema(tool.name, 'outputSchema', tool.outputSchema);
  for (const method of ['execute', 'render', 'presentationMeta'] as const) {
    if (typeof tool[method] !== 'function') {
      throw new ToolContractError('contract_invalid', `工具 ${tool.name} 缺少 ${method}`);
    }
  }
}

/** 校验工具 schema；把底层 schema 错误统一为工具契约错误。 */
function assertSchema(toolName: string, field: string, schema: JsonSchema): void {
  try {
    assertSupportedJsonSchema(schema);
  } catch (error: unknown) {
    if (error instanceof JsonSchemaError) {
      throw new ToolContractError('contract_invalid', `工具 ${toolName} 的 ${field} 不合法：${error.message}`);
    }
    throw error;
  }
}

/**
 * 工具注册表。
 *
 * @remarks 构造时自动注册 Harness 自带的 `tool.result.read`（读取本 Run 的 artifact 分页），
 * 因此 Profile 解析出来的可见集合可以安全追加该工具。注册顺序不影响执行顺序（执行按模型调用顺序串行）。
 */
export class ToolRegistry {
  private readonly tools = new Map<string, ToolDefinition>();

  /**
   * @param artifacts 产物存储端口；用于自带 `tool.result.read` 工具。
   */
  public constructor(artifacts: ArtifactStore) {
    this.register(createToolResultReadTool(artifacts));
  }

  /**
   * 注册工具。
   *
   * @param tool 工具定义。
   * @throws {@link ToolContractError} 契约不完整、命名空间/副作用越权或名称重复时抛出。
   */
  public register(tool: ToolDefinition): void {
    assertValidToolDefinition(tool);
    if (this.tools.has(tool.name)) {
      throw new ToolContractError('duplicate_name', `工具名重复：${tool.name}`);
    }
    this.tools.set(tool.name, tool);
  }

  /**
   * 批量注册；任一失败则整体失败（启动阶段 fail fast）。
   *
   * @param tools 工具定义列表。
   */
  public registerAll(tools: readonly ToolDefinition[]): void {
    for (const tool of tools) {
      this.register(tool);
    }
  }

  /** 工具是否已注册。 */
  public has(name: string): boolean {
    return this.tools.has(name);
  }

  /**
   * 取工具定义。
   *
   * @param name 工具名。
   * @returns 工具定义。
   * @throws {@link ToolContractError} 未注册时抛出。
   */
  public get(name: string): ToolDefinition {
    const tool = this.tools.get(name);
    if (tool === undefined) {
      throw new ToolContractError('not_found', `工具未注册：${name}`);
    }
    return tool;
  }

  /** 全部已注册工具（注册顺序）；仅供管理端与审计只读使用。 */
  public list(): readonly ToolDefinition[] {
    return [...this.tools.values()];
  }

  /** 已注册工具数量。 */
  public get size(): number {
    return this.tools.size;
  }

  /**
   * 按 Profile 声明解析可见工具集合。
   *
   * @param names 工具名列表（Profile 基础工具 ∪ 已加载 Skill 工具）。
   * @param host 当前 Run 宿主。
   * @returns 按声明顺序返回的工具定义；不存在或命名空间越权时抛错（Run 启动失败，不静默裁剪）。
   * @throws {@link ToolContractError} 工具缺失、重复声明或命名空间不被宿主允许时抛出。
   */
  public resolveVisible(names: readonly string[], host: HarnessHost): readonly ToolDefinition[] {
    const seen = new Set<string>();
    const resolved: ToolDefinition[] = [];
    for (const name of names) {
      if (seen.has(name)) {
        continue;
      }
      seen.add(name);
      const tool = this.get(name);
      if (!isToolNamespaceAllowed(tool.namespace, host)) {
        throw new ToolContractError(
          'namespace_denied',
          `工具 ${name}（${tool.namespace}）在 ${host} 宿主不可用`,
        );
      }
      resolved.push(tool);
    }
    return resolved;
  }
}
