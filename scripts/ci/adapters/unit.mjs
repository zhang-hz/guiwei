#!/usr/bin/env node
/**
 * `unit` 适配器：包装根 Vitest 单测，并显式补齐 Clay Library 清单前置产物。
 *
 * 职责：先执行 `pnpm --filter @guiwei/clay-library build:library` 生成
 * `packages/clay-library/dist/library.manifest.json`，再以 `--maxWorkers=2` 运行
 * `vitest run`；fast profile 只把受影响包目录（或 tests/unit）作为路径过滤条件。
 *
 * 边界：不修改测试断言、不降低并发上限以外的配置、不开启 watch、不使用 `--passWithNoTests`；
 * 不负责构建站点、数据库集成、渲染或 E2E；根配置级改动不在适配器内猜测，使用全量过滤。
 *
 * 依赖方向：只声明命令与元数据；受影响范围来自 `context.changes`，由
 * `scripts/ci/changes.mjs` 计算；不导入业务源码或 vitest 模块。
 *
 * 关键不变量：
 * - build:library 必须在 vitest 之前执行，失败时不得继续运行单测；
 * - 单测命令始终包含 `--maxWorkers=2`，禁止 watch 模式；
 * - fast 无相关单测时跳过整个适配器（含前置构建），由报告记录跳过的原因码；
 * - 通过/失败计数只从 Vitest 自己的输出解析，不使用退出码之外的推断。
 */

import { NO_RELATED_TESTS } from '../changes.mjs';

/** 根单测命令前缀；过滤条件只能追加在末尾。 */
const UNIT_COMMAND_ARGS = ['-w', 'test:unit', '--maxWorkers=2'];

/**
 * 从 Vitest 摘要行中统计关键字数量。
 *
 * @param {string | undefined} summary 形如 `2178 passed | 111 todo (2289)` 的摘要。
 * @param {string} keyword 关键字（如 `passed`、`failed`）。
 * @returns {number} 匹配到的数量；没有该关键字时为 0。
 */
function countKeyword(summary, keyword) {
  if (!summary) return 0;
  const match = summary.match(new RegExp(`(\\d+)\\s+${keyword}`));
  return match ? Number(match[1]) : 0;
}

/**
 * unit 适配器定义。
 *
 * 用途：先补齐 Clay Library 清单前置，再用根 Vitest 运行单测（`fast` 限定受影响范围）。
 *
 * @remarks
 * - `buildPlan(context)` 消费 `context.profile` 与 `context.changes.unitFilters`；fast 无相关单测时
 *   返回带原因码的空计划，其余情况返回「build:library → vitest」步骤；
 * - 前置构建失败时不会继续运行 Vitest（默认失败即跳过后续步骤）；
 * - `analyze(logText)` 从 Vitest 摘要解析文件/用例计数，解析失败时计数为 0。
 *
 * @type {import('../registry.mjs').AdapterDefinition}
 */
export default {
  id: 'unit',
  title: '单元测试',
  summary: '构建 Clay Library 清单后以 Vitest 运行根单测；fast 只跑受影响包。',
  status: 'ready',
  timeoutMs: 900_000,
  scopeSupport: true,
  resources: [],
  logFileName: 'unit.log',
  commands: [
    'pnpm --filter @guiwei/clay-library build:library',
    'ci：pnpm -w test:unit --maxWorkers=2',
    'fast：pnpm -w test:unit --maxWorkers=2 <受影响包目录或 tests/unit>；根配置改动时全量',
  ],
  prerequisites: ['packages/clay-library/dist/library.manifest.json（build:library 产物）'],
  notes: ['单测读取 Clay Library 清单产物；前置构建失败时不会继续运行 Vitest。'],
  /**
   * 生成单测步骤。
   *
   * @param {import('../registry.mjs').AdapterContext} context 运行上下文。
   * @returns {import('../registry.mjs').AdapterPlan} 前置构建与单测步骤，或跳过原因。
   */
  buildPlan(context) {
    const fastFilters = context.profile === 'fast' ? context.changes?.unitFilters : null;
    const shouldSkipFast = context.profile === 'fast' && Array.isArray(fastFilters) && fastFilters.length === 0;
    if (shouldSkipFast) {
      return { steps: [], skipReason: NO_RELATED_TESTS };
    }

    const filters = context.profile === 'fast' && Array.isArray(fastFilters) ? fastFilters : [];
    const unitLabel =
      filters.length > 0 ? `Vitest 相关单测（${filters.join(' ')}）` : 'Vitest 根单测（全量）';

    return {
      steps: [
        {
          label: '构建 Clay Library 清单（unit 前置）',
          command: 'pnpm',
          args: ['--filter', '@guiwei/clay-library', 'build:library'],
        },
        {
          label: unitLabel,
          command: 'pnpm',
          args: [...UNIT_COMMAND_ARGS, ...filters],
        },
      ],
    };
  },
  /**
   * 解析 Vitest 摘要，写入测试文件与用例计数。
   *
   * @param {string} logText 适配器日志文本。
   * @returns {Record<string, number>} 指标；未出现摘要行时为 0。
   */
  analyze(logText) {
    const testSummary = [...logText.matchAll(/(?:^|\n)\s*Tests\s+([^\n]+)/g)].at(-1)?.[1];
    const fileSummary = [...logText.matchAll(/(?:^|\n)\s*Test Files\s+([^\n]+)/g)].at(-1)?.[1];

    return {
      testFilesPassed: countKeyword(fileSummary, 'passed'),
      testFilesFailed: countKeyword(fileSummary, 'failed'),
      testFilesSkipped: countKeyword(fileSummary, 'skipped'),
      testsPassed: countKeyword(testSummary, 'passed'),
      testsFailed: countKeyword(testSummary, 'failed'),
      testsSkipped: countKeyword(testSummary, 'skipped'),
      testsTodo: countKeyword(testSummary, 'todo'),
    };
  },
};
