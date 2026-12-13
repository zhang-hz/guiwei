#!/usr/bin/env node
/**
 * 测试报告与人类可读输出。
 *
 * 职责：构造 `report.json` 的静态字段、写入 `meta.json`、生成 JUnit XML，并把适配器结果
 * 与运行汇总格式化为 CLI 文本（`--json` 模式下由入口重定向到 stderr）。
 *
 * 边界：不执行命令、不获取锁、不决定退出码；不解析测试输出（指标由适配器提供）。
 *
 * 依赖方向：只使用 Node 内置模块与 `changes.mjs` 的跳过原因码；禁止导入
 * `ops-test.mjs`、`runner.mjs` 或业务源码，避免展示层依赖运行控制。
 *
 * 关键不变量：
 * - 报告字段与 CI 测试策略一致：profile/runId/commit/branch/scope/partial/时间/环境/适配器/汇总；
 * - JUnit 每个适配器一条 testsuite/testcase；失败与阻塞性跳过都带 failure 信息；
 * - 报告路径统一使用相对仓库根的 POSIX 形式，便于跨主机复现；
 * - XML 文本先过滤非法控制字符再转义，日志内容不回显到终端。
 */

import { writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { NO_RELATED_TESTS } from './changes.mjs';

/** 仓库根目录：本模块位于 `<repo>/scripts/ci/`。 */
const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url)).replace(/[\\/]$/, '');

/** 把系统分隔符路径转成 POSIX 形式。 */
function toPosix(filePath) {
  return filePath.split(sep).join('/');
}

/** 毫秒转人类可读时长。 */
export function formatDuration(durationMs) {
  if (!Number.isFinite(durationMs) || durationMs < 0) return '0ms';
  if (durationMs < 1_000) return `${durationMs}ms`;
  return `${(durationMs / 1_000).toFixed(1)}s`;
}

/** 写 JSON 文件，统一两空格缩进与末尾换行。 */
export function writeJsonFile(filePath, value) {
  writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

/**
 * 构造报告对象的静态部分。
 *
 * @param {Object} options 运行信息。
 * @param {import('./profiles.mjs').ProfileDefinition} options.profile profile 定义。
 * @param {string} options.runId 单次 runId。
 * @param {string|null} options.scope 规范化后的 scope。
 * @param {{commit: string, branch: string, dirty: boolean}} options.git Git 事实。
 * @param {{node: string, pnpm: string, pnpmPinned: string|null, platform: string}} options.toolchain 工具链版本。
 * @param {string} options.command 原始命令展示文本。
 * @param {Date} options.startedAt 开始时间。
 * @param {import('./changes.mjs').FastScopeAnalysis|null} options.fastAnalysis fast 范围分析。
 * @param {string} options.runDir 产物目录绝对路径。
 * @returns {Object} 报告对象。
 */
export function createReport({
  profile,
  runId,
  scope,
  git,
  toolchain,
  command,
  startedAt,
  fastAnalysis,
  runDir,
}) {
  return {
    schemaVersion: 1,
    profile: profile.name,
    runId,
    commit: git.commit,
    branch: git.branch,
    worktreeDirty: git.dirty,
    scope,
    partial: profile.partial,
    startedAt: startedAt.toISOString(),
    finishedAt: null,
    durationMs: null,
    command,
    env: toolchain,
    changes: fastAnalysis
      ? {
          source: fastAnalysis.source,
          scopeFallback: fastAnalysis.scopeFallback,
          fileCount: fastAnalysis.files.length,
          affectedPackages: fastAnalysis.affectedPackages,
          unitFilters: fastAnalysis.unitFilters,
          globalImpact: fastAnalysis.globalImpact,
        }
      : null,
    adapters: [],
    artifacts: {
      report: toPosix(relative(REPO_ROOT, join(runDir, 'report.json'))),
      junit: toPosix(relative(REPO_ROOT, join(runDir, 'junit.xml'))),
      logs: toPosix(relative(REPO_ROOT, join(runDir, 'logs'))),
    },
    summary: {
      status: 'running',
      total: profile.adapters.length,
      passed: 0,
      failed: 0,
      skipped: 0,
      timedOut: 0,
      failureReasons: [],
    },
  };
}

/**
 * 写入 meta.json：提交、分支、profile、scope、环境与命令。
 *
 * @param {{runDir: string, report: Object}} options 产物目录与报告对象。
 * @returns {void}
 */
export function writeMeta({ runDir, report }) {
  writeJsonFile(join(runDir, 'meta.json'), {
    runId: report.runId,
    profile: report.profile,
    scope: report.scope,
    commit: report.commit,
    branch: report.branch,
    worktreeDirty: report.worktreeDirty,
    startedAt: report.startedAt,
    env: report.env,
    command: report.command,
    artifacts: report.artifacts,
  });
}

/** 过滤 XML 1.0 不允许的控制字符；用码点判断避免在正则字面量中书写控制字符。 */
function stripInvalidXmlChars(value) {
  let result = '';
  for (const char of String(value)) {
    const code = char.codePointAt(0) ?? 0;
    const valid =
      code === 0x09 ||
      code === 0x0a ||
      code === 0x0d ||
      (code >= 0x20 && code <= 0xd7ff) ||
      (code >= 0xe000 && code <= 0xfffd) ||
      code >= 0x10000;
    if (valid) result += char;
  }
  return result;
}

/** XML 文本转义；同时移除 XML 1.0 不允许的控制字符。 */
function escapeXml(value) {
  return stripInvalidXmlChars(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * 生成 JUnit 报告：每个适配器一条 testsuite/testcase，失败含 failure 摘要。
 *
 * @param {Object} report 报告对象。
 * @returns {string} JUnit XML 文本。
 */
export function buildJunit(report) {
  const isBlockingSkip = (adapter) =>
    adapter.status === 'skipped' &&
    !(report.profile === 'fast' && adapter.skipReason === NO_RELATED_TESTS);
  const isFailure = (adapter) =>
    adapter.status === 'failed' || adapter.status === 'timeout' || isBlockingSkip(adapter);
  const totalTime = ((report.durationMs ?? 0) / 1_000).toFixed(3);
  const failureCount = report.adapters.filter(isFailure).length;
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<testsuites name="ops-test" tests="${report.adapters.length}" failures="${failureCount}" time="${totalTime}">`,
  ];

  for (const adapter of report.adapters) {
    const failed = isFailure(adapter);
    const skipped = adapter.status === 'skipped' && !failed;
    const time = ((adapter.durationMs ?? 0) / 1_000).toFixed(3);
    lines.push(
      `  <testsuite name="${escapeXml(`${report.profile}.${adapter.id}`)}" tests="1" failures="${failed ? 1 : 0}" errors="0" skipped="${skipped ? 1 : 0}" time="${time}">`,
    );
    lines.push(
      `    <testcase classname="${escapeXml(`ops.test.${report.profile}`)}" name="${escapeXml(adapter.id)}" time="${time}">`,
    );
    if (failed) {
      const message = adapter.failure?.message ?? adapter.skipReason ?? '适配器失败';
      lines.push(
        `      <failure message="${escapeXml(message)}">${escapeXml(adapter.failure?.excerpt ?? '')}</failure>`,
      );
    }
    if (skipped) {
      lines.push(`      <skipped message="${escapeXml(adapter.skipReason ?? '跳过')}"/>`);
    }
    const systemOut = [
      `command: ${adapter.steps.map((step) => step.command).join(' && ')}`,
      `log: ${adapter.log}`,
    ].join('\n');
    lines.push(`      <system-out>${escapeXml(systemOut)}</system-out>`);
    lines.push('    </testcase>');
    lines.push('  </testsuite>');
  }

  lines.push('</testsuites>');
  return `${lines.join('\n')}\n`;
}

/**
 * 打印单个适配器结果行。
 *
 * @param {(line: string) => void} write 输出函数（stdout 或 stderr）。
 * @param {Object} result 适配器结果。
 * @returns {void}
 */
export function printAdapterResult(write, result) {
  const labels = { passed: 'PASS', failed: 'FAIL', timeout: 'TIMEOUT', skipped: 'SKIP' };
  const exit =
    result.exitCode === null || result.exitCode === undefined ? '-' : String(result.exitCode);
  const reason = result.skipReason ? `  reason=${result.skipReason}` : '';
  write(
    `[ops test] ${labels[result.status] ?? result.status} ${result.id}（${result.title}） ${formatDuration(result.durationMs)} exit=${exit}${reason}`,
  );
  write(`           日志：${result.log ?? '无'}`);
  if (result.failure?.message) {
    write(`           失败：${result.failure.message}`);
  }
}

/**
 * 打印运行汇总。
 *
 * @param {(line: string) => void} write 输出函数（stdout 或 stderr）。
 * @param {Object} report 报告对象。
 * @returns {void}
 */
export function printRunSummary(write, report) {
  const summary = report.summary;
  const passed = summary.status === 'passed';
  write(
    `[ops test] 结果：${passed ? 'PASS' : 'FAIL'}（通过 ${summary.passed} / 失败 ${summary.failed} / 跳过 ${summary.skipped}；总耗时 ${formatDuration(report.durationMs)}）`,
  );
  if (report.partial) {
    write(`[ops test] 局部结果（PARTIAL）：${report.profile} 的通过不作为合并门禁或发布证明。`);
  }
  if (!passed && summary.failureReasons.length > 0) {
    write(`[ops test] 失败项：${summary.failureReasons.join('；')}`);
  }
  write(`[ops test] 报告：${report.artifacts.report}`);
  write(`[ops test] JUnit：${report.artifacts.junit}`);
}
