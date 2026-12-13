#!/usr/bin/env node
/**
 * 测试适配器注册表。
 *
 * 职责：聚合 `scripts/ci/adapters/*.mjs` 的元数据与执行计划，提供按 id 查询、列表展示与
 * profile 组装校验所需的稳定视图；全部已声明适配器均为 `ready`，同时保留 `planned`
 * 状态语义供后续适配器接入时拒绝执行。
 *
 * 边界：不执行命令、不读写 `.artifacts`、不创建锁；不做 profile 选择（由
 * `scripts/ci/profiles.mjs` 定义）；不解析测试文件或依赖图。
 *
 * 依赖方向：只依赖适配器模块（`scripts/ci/adapters/*.mjs`）；禁止依赖
 * `ops-test.mjs`、profile 定义或业务源码，避免注册表反向耦合入口。
 *
 * 关键不变量：
 * - 适配器 id 与日志文件名全局唯一，注册时校验，冲突直接抛错；
 * - 只有 `status: 'ready'` 的适配器允许被实际执行；`planned` 适配器不得返回伪造结果；
 * - `commands` / `prerequisites` 仅用于 `--explain` 展示，实际执行以 `buildPlan()` 为准；
 * - 注册表只暴露只读视图，调用方不能改写元数据。
 *
 * ## 适配器契约
 *
 * 每个适配器模块默认导出 {@link AdapterDefinition}：
 * - `id`：稳定标识，同时用于报告、日志文件名与 profile 引用；
 * - `title` / `summary`：展示用中文名称与职责摘要；
 * - `status`：`ready` 或 `planned`；
 * - `timeoutMs`：单次适配器执行上限（毫秒，正整数）；
 * - `scopeSupport`：是否消费 `context.scope`（fast 的路径限定）；
 * - `resources`：需要的资源标记（`db`、`browser`、`renderer`）；
 * - `logFileName`：`.artifacts/ci/<runId>/logs/` 下的日志文件名；
 * - `commands` / `prerequisites`：展示用命令与前置说明；
 * - `notes`：边界说明；
 * - `buildPlan(context)`：返回实际要串行执行的步骤，或带 `skipReason` 的空步骤；
 * - `analyze(logText, context)`（可选）：从日志提取计数指标。
 */

import typecheckAdapter from './adapters/typecheck.mjs';
import lintAdapter from './adapters/lint.mjs';
import unitAdapter from './adapters/unit.mjs';
import siteAdapter from './adapters/site.mjs';
import docsAdapter from './adapters/docs.mjs';
import docsFullAdapter from './adapters/docs-full.mjs';
import secretsAdapter from './adapters/secrets.mjs';
import dbAdapter from './adapters/db.mjs';
import renderAdapter from './adapters/render.mjs';
import e2eAdapter from './adapters/e2e.mjs';
import releaseAdapter from './adapters/release.mjs';
import uiFrameworkAdapter from './adapters/ui-framework.mjs';

/**
 * @typedef {Object} AdapterStep
 * @property {string} label 步骤展示名。
 * @property {string} command 可执行文件；不经过 shell。
 * @property {string[]} args 参数数组。
 * @property {boolean} [continueOnFailure] 步骤失败后是否继续执行后续步骤。
 * @property {string} [cwd] 工作目录；缺省为仓库根。
 * @property {Record<string, string>} [env] 追加环境变量。
 */

/**
 * @typedef {Object} AdapterPlan
 * @property {AdapterStep[]} steps 需要串行执行的步骤；为空表示跳过。
 * @property {string} [skipReason] 空步骤时的原因码；执行入口据此决定是否允许跳过。
 */

/**
 * @typedef {Object} AdapterContext
 * @property {string} profile 当前 profile 名。
 * @property {string} repoRoot 仓库根目录绝对路径。
 * @property {string | null} scope 规范化后的 scope 路径。
 * @property {import('./changes.mjs').FastScopeAnalysis | null} changes fast 的改动范围分析。
 * @property {string} runId 单次运行的唯一 id。
 */

/**
 * @typedef {Object} AdapterDefinition
 * @property {string} id 稳定标识。
 * @property {string} title 展示名。
 * @property {string} summary 职责摘要。
 * @property {'ready' | 'planned'} status 可执行状态。
 * @property {number} timeoutMs 单次执行上限（毫秒）。
 * @property {boolean} scopeSupport 是否消费 scope。
 * @property {Array<'db' | 'browser' | 'renderer'>} resources 资源标记。
 * @property {string} logFileName 日志文件名。
 * @property {string[]} commands 展示用命令列表。
 * @property {string[]} prerequisites 展示用前置说明。
 * @property {string[]} [notes] 边界说明。
 * @property {(context: AdapterContext) => AdapterPlan} buildPlan 生成执行步骤。
 * @property {(logText: string, context: AdapterContext) => Record<string, number>} [analyze] 指标解析。
 */

/**
 * 已接入的适配器；顺序不影响 profile，仅用于注册与展示。
 *
 * @type {AdapterDefinition[]}
 */
const READY_ADAPTERS = [
  typecheckAdapter,
  lintAdapter,
  unitAdapter,
  siteAdapter,
  docsAdapter,
  docsFullAdapter,
  secretsAdapter,
  dbAdapter,
  renderAdapter,
  e2eAdapter,
  releaseAdapter,
  uiFrameworkAdapter,
];

/** 尚未接入的适配器占位；当前无占位条目，保留空数组维持注册流程。 */
const PLANNED_ADAPTERS = [];

/** 允许的状态取值。 */
const VALID_STATUSES = new Set(['ready', 'planned']);

/** 允许的资源标记。 */
const VALID_RESOURCES = new Set(['db', 'browser', 'renderer']);

/**
 * 校验并规范化单个适配器元数据。
 *
 * @param {AdapterDefinition} adapter 原始适配器定义。
 * @returns {AdapterDefinition} 冻结后的只读元数据。
 * @throws {Error} 必填字段缺失、id/日志名重复或取值非法时抛出。
 */
function normalizeAdapter(adapter) {
  const requiredStrings = ['id', 'title', 'summary', 'logFileName'];
  for (const field of requiredStrings) {
    if (typeof adapter[field] !== 'string' || adapter[field].length === 0) {
      throw new Error(`适配器 "${adapter.id ?? '未知'}" 缺少有效字段：${field}`);
    }
  }
  if (!VALID_STATUSES.has(adapter.status)) {
    throw new Error(`适配器 "${adapter.id}" 的 status 非法：${adapter.status}`);
  }
  if (!Number.isInteger(adapter.timeoutMs) || adapter.timeoutMs <= 0) {
    throw new Error(`适配器 "${adapter.id}" 的 timeoutMs 必须是正整数`);
  }
  if (!Array.isArray(adapter.resources)) {
    throw new Error(`适配器 "${adapter.id}" 的 resources 必须是数组`);
  }
  for (const resource of adapter.resources) {
    if (!VALID_RESOURCES.has(resource)) {
      throw new Error(`适配器 "${adapter.id}" 含未知资源标记：${resource}`);
    }
  }
  if (typeof adapter.buildPlan !== 'function') {
    throw new Error(`适配器 "${adapter.id}" 缺少 buildPlan()`);
  }

  return Object.freeze({
    ...adapter,
    scopeSupport: Boolean(adapter.scopeSupport),
    resources: Object.freeze([...adapter.resources]),
    commands: Object.freeze([...(adapter.commands ?? [])]),
    prerequisites: Object.freeze([...(adapter.prerequisites ?? [])]),
    notes: Object.freeze([...(adapter.notes ?? [])]),
  });
}

/**
 * 注册全部适配器并做全局唯一性校验。
 *
 * @returns {ReadonlyMap<string, AdapterDefinition>} id → 适配器元数据。
 * @throws {Error} id 或日志文件名重复时抛出。
 */
function buildRegistry() {
  const registry = new Map();
  const logNames = new Set();
  for (const raw of [...READY_ADAPTERS, ...PLANNED_ADAPTERS]) {
    const adapter = normalizeAdapter(raw);
    if (registry.has(adapter.id)) {
      throw new Error(`适配器 id 重复：${adapter.id}`);
    }
    if (logNames.has(adapter.logFileName)) {
      throw new Error(`适配器日志文件名重复：${adapter.logFileName}`);
    }
    registry.set(adapter.id, adapter);
    logNames.add(adapter.logFileName);
  }
  return registry;
}

/**
 * 全部已注册适配器（含尚未接入的占位条目）。
 *
 * @type {ReadonlyMap<string, AdapterDefinition>}
 */
export const ADAPTERS = buildRegistry();

/**
 * 按 id 查询适配器。
 *
 * @param {string} id 适配器标识。
 * @returns {AdapterDefinition | null} 适配器元数据；未注册时为 null。
 */
export function getAdapter(id) {
  return ADAPTERS.get(id) ?? null;
}

/**
 * 列出全部适配器元数据，按注册顺序返回。
 *
 * @returns {AdapterDefinition[]} 适配器列表副本。
 */
export function listAdapters() {
  return [...ADAPTERS.values()];
}
