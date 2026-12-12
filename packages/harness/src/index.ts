/**
 * AI Harness 内核包入口。
 *
 * 职责：提供单一 Harness 内核（RunEngine、Profile/Skill、ToolRegistry、结果栈、Provider 网关），
 * 供运行时 Run（API 内存执行、只写 runs 摘要）与生产 Run（jobs + 检查点 + run_steps + 人工闸门）复用；
 * 工具必须满足输入/输出/副作用三重契约，串行执行，结果剪枝后落 tool_artifacts。
 *
 * 权威文档：`docs/architecture/backend/ai-harness.md`、`docs/architecture/backend/ai-usage.md`、
 * `docs/architecture/backend/ai-integration.md`、`docs/architecture/implementation/model-and-ai.md` §3；
 * 进度与集成证据见 `docs/progress/harness-progress.md`。
 *
 * 层次与导出：
 * - `contracts/*`：工具/Profile/Run/失败分类/端口契约（Harness 内核对外形态）；
 * - `schema/json-schema.ts`：工具契约使用的 JSON Schema 子集校验；
 * - `context/*`：结果栈与上下文剪枝；
 * - `tools/*`：工具注册、契约校验、串行执行与 artifact 落库；
 * - `profiles/*`：按能力分册的 Profile/Skill 注册表与内置模板；
 * - `providers/*`：OpenAI 兼容适配器、Mock Provider、网关（路由/重试/超时/熔断/计量）与密钥封装；
 * - `store/memory.ts`：无数据库的端口实现（测试与运行时摘要）；
 * - `run/*`：预算、状态机、执行上下文、模型循环与 RunEngine。
 *
 * 依赖方向：只依赖 `@guiwei/shared`；不得直接写业务表、不得发布模型、不得执行任意代码或任意网络请求；
 * 工具白名单之外的能力一律不注册。Provider 密钥只在服务端进程环境变量中读取，禁止进入日志与响应。
 *
 * 维护归属：AI Harness 与网关（backend-platform）。
 *
 * @packageDocumentation
 */

export * from './contracts/failure.js';
export * from './contracts/call.js';
export * from './contracts/tool.js';
export * from './contracts/profile.js';
export * from './contracts/run.js';
export * from './contracts/ports.js';

export * from './schema/json-schema.js';

export * from './context/prune.js';
export * from './context/result-stack.js';

export * from './tools/tool-registry.js';
export * from './tools/tool-executor.js';
export * from './tools/builtin-result-read.js';
export * from './tools/web-search.js';

export * from './profiles/profile-registry.js';
export * from './profiles/builtin.js';

export * from './providers/secret.js';
export * from './providers/errors.js';
export * from './providers/contracts.js';
export * from './providers/gateway.js';
export * from './providers/openai-compatible.js';
export * from './providers/mock.js';
export * from './providers/env.js';

export * from './store/memory.js';

export * from './run/budget.js';
export * from './run/state.js';
export * from './run/context.js';
export * from './run/model-loop.js';
export * from './run/settlement.js';
export * from './run/engine.js';
