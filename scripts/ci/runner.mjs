#!/usr/bin/env node
/**
 * 测试运行控制：本机锁、runId、子进程执行、超时与适配器结果。
 *
 * 职责：为 `ops test` 提供单次运行的单实例保障（`.artifacts/ci/.run-lock`）、
 * 唯一 runId、按步骤串行执行适配器命令、进程组级超时终止，以及适配器结果与汇总计算。
 *
 * 边界：不解析命令行、不选择 profile、不写报告文件、不打印人类摘要；不实现测试断言，
 * 不判断测试内容，只依据子进程退出码与适配器日志解析指标。
 *
 * 依赖方向：只使用 Node 内置模块与 `changes.mjs` 的原因码常量；禁止导入
 * `ops-test.mjs`、`profiles.mjs` 或业务源码，避免运行控制层反向依赖入口。
 *
 * 关键不变量：
 * - 锁以 `wx` 独占创建；存活 pid 拒绝（调用方映射退出码 3），陈旧 pid 清理后重试；
 * - runId 由 UTC 时间戳与随机短串组成，产物目录不复用；
 * - 同一适配器内步骤严格串行，后续步骤默认在前序失败时跳过；
 * - 单步超时先 SIGTERM 整个进程组，宽限后 SIGKILL，并记录为 timeout；
 * - 适配器日志只追加不覆盖，stdout/stderr 均落盘，不进入入口的 stdout。
 */

import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
  writeSync,
} from 'node:fs';
import { delimiter, dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { NO_RELATED_TESTS } from './changes.mjs';

/** 仓库根目录：本模块位于 `<repo>/scripts/ci/`。 */
const REPO_ROOT = resolveRepoRoot();

/** 测试产物根目录；已在 .gitignore 中排除。 */
export const ARTIFACTS_ROOT = join(REPO_ROOT, '.artifacts', 'ci');

/** 本机运行锁文件；JSON 内容包含 pid/profile/runId/startedAt。 */
export const LOCK_PATH = join(ARTIFACTS_ROOT, '.run-lock');

/** 失败摘录上限，避免报告过大。 */
const EXCERPT_MAX_LINES = 60;
const EXCERPT_MAX_CHARS = 6_000;

/** 超时后等待进程自行退出的宽限时间；随后强制 SIGKILL 整个进程组。 */
const KILL_GRACE_MS = 5_000;

/** 当前正在执行的子进程；用于信号中断时终止整个进程组。 */
let activeChild = null;

/** 当前持有的运行锁；用于信号中断时释放。 */
let activeLock = null;

/** 计算仓库根目录。 */
function resolveRepoRoot() {
  return fileURLToPath(new URL('../..', import.meta.url)).replace(/[\\/]$/, '');
}

/** 把系统分隔符路径转成 POSIX 形式。 */
export function toPosix(filePath) {
  return filePath.split(sep).join('/');
}

/** 读取文本文件；文件不存在或读取失败时返回空串。 */
function readTextIfExists(filePath) {
  try {
    return readFileSync(filePath, 'utf8');
  } catch {
    return '';
  }
}

/** 把命令与参数数组格式化为可复制的展示文本。 */
function formatCommand(step) {
  return [step.command, ...(step.args ?? [])].join(' ');
}

/**
 * 生成唯一 runId：UTC 时间戳 + 随机短串，并确保产物目录未被占用。
 *
 * @returns {string} 形如 `20261119T015001Z-a1b2c3` 的 runId。
 * @throws {Error} 连续多次生成冲突时抛出（正常情况不会发生）。
 */
export function createRunId() {
  const timestamp = new Date()
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}Z$/, 'Z');
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const runId = `${timestamp}-${randomBytes(3).toString('hex')}`;
    if (!existsSync(join(ARTIFACTS_ROOT, runId))) return runId;
  }
  throw new Error('无法生成唯一 runId');
}

/**
 * 读取锁文件内容。
 *
 * @returns {{pid: number, profile?: string, runId?: string, startedAt?: string}|null} 合法锁内容；缺失或损坏为 null。
 */
function readLockFile() {
  try {
    const parsed = JSON.parse(readFileSync(LOCK_PATH, 'utf8'));
    if (parsed && Number.isInteger(parsed.pid) && parsed.pid > 0) return parsed;
  } catch {
    // 锁文件缺失或损坏按陈旧锁处理；清理后重试。
  }
  return null;
}

/**
 * 判断 pid 对应的进程是否存活。
 *
 * @param {number} pid 进程号。
 * @returns {boolean} 存活（含无权限探测，视为占用）返回 true。
 */
function isProcessAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

/**
 * 以独占创建方式获取本机运行锁。
 *
 * 已存在时读取 pid：存活 → 抛出 `code: 'LOCKED'`；陈旧 → 清理后重试。
 *
 * @param {{profile: string, runId: string}} options 锁内容。
 * @returns {{path: string, runId: string}} 已持有的锁。
 * @throws {Error & {code?: string, lock?: Object}} 锁被占用（LOCKED）或创建失败时抛出。
 */
export function acquireLock({ profile, runId }) {
  mkdirSync(ARTIFACTS_ROOT, { recursive: true });
  const payload = `${JSON.stringify(
    { pid: process.pid, profile, runId, startedAt: new Date().toISOString() },
    null,
    2,
  )}\n`;

  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      writeFileSync(LOCK_PATH, payload, { encoding: 'utf8', flag: 'wx' });
      activeLock = { path: LOCK_PATH, runId };
      return activeLock;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      const existing = readLockFile();
      if (existing && isProcessAlive(existing.pid)) {
        const locked = new Error('本机已有测试运行');
        locked.code = 'LOCKED';
        locked.lock = existing;
        throw locked;
      }
      try {
        unlinkSync(LOCK_PATH);
      } catch (unlinkError) {
        if (unlinkError.code !== 'ENOENT') throw unlinkError;
      }
    }
  }

  throw new Error('无法获取测试锁：并发清理冲突，请稍后重试');
}

/**
 * 释放自己持有的运行锁；锁已被替换或删除时不删除他人锁。
 *
 * @param {{path: string, runId: string}|null} lock 当前锁。
 * @returns {void}
 */
export function releaseLock(lock) {
  if (!lock) return;
  try {
    const current = JSON.parse(readFileSync(lock.path, 'utf8'));
    if (current?.runId === lock.runId) unlinkSync(lock.path);
  } catch {
    // 锁已缺失或损坏：退出路径不因清理问题改变结果。
  }
  activeLock = null;
}

/** 构造子进程环境：固定当前 Node 目录到 PATH、关闭颜色与交互。 */
export function buildChildEnv() {
  const env = {
    ...process.env,
    CI: '1',
    FORCE_COLOR: '0',
    NO_COLOR: '1',
    TERM: 'dumb',
  };
  const nodeDir = dirname(process.execPath);
  env.PATH = env.PATH ? `${nodeDir}${delimiter}${env.PATH}` : nodeDir;
  return env;
}

/**
 * 终止子进程所在的整个进程组，避免 pnpm/vitest 的孙进程残留。
 *
 * @param {import('node:child_process').ChildProcess} child 子进程。
 * @param {NodeJS.Signals} signal 信号。
 * @returns {void}
 */
function killProcessGroup(child, signal) {
  if (!child.pid) return;
  try {
    process.kill(-child.pid, signal);
  } catch {
    try {
      child.kill(signal);
    } catch {
      // 进程已退出：忽略。
    }
  }
}

/**
 * 执行一个命令步骤，stdout/stderr 追加到同一日志文件。
 *
 * @param {import('./registry.mjs').AdapterStep} step 步骤定义。
 * @param {{logFd: number, timeoutMs: number}} options 日志文件描述符与超时。
 * @returns {Promise<{status: 'passed'|'failed'|'timeout', exitCode: number|null, durationMs: number, timedOut: boolean, error?: string}>} 执行结果。
 */
function runStep(step, { logFd, timeoutMs }) {
  return new Promise((resolvePromise) => {
    const startedAtMs = Date.now();
    let settled = false;
    let timedOut = false;
    let killTimer = null;
    let timeoutTimer = null;
    let child;

    const finish = (status, exitCode, error) => {
      if (settled) return;
      settled = true;
      if (timeoutTimer) clearTimeout(timeoutTimer);
      if (killTimer) clearTimeout(killTimer);
      if (activeChild === child) activeChild = null;
      resolvePromise({
        status,
        exitCode,
        durationMs: Date.now() - startedAtMs,
        timedOut,
        ...(error ? { error } : {}),
      });
    };

    try {
      child = spawn(step.command, step.args ?? [], {
        cwd: step.cwd ?? REPO_ROOT,
        env: { ...buildChildEnv(), ...step.env },
        stdio: ['ignore', logFd, logFd],
        detached: true,
      });
    } catch (error) {
      finish('failed', null, String(error.message ?? error));
      return;
    }

    activeChild = child;

    timeoutTimer = setTimeout(() => {
      timedOut = true;
      killProcessGroup(child, 'SIGTERM');
      killTimer = setTimeout(() => killProcessGroup(child, 'SIGKILL'), KILL_GRACE_MS);
    }, Math.max(1, timeoutMs));

    child.on('error', (error) => {
      finish('failed', null, String(error.message ?? error));
    });

    child.on('close', (code, signal) => {
      if (timedOut) {
        finish('timeout', code, `超时或收到信号：${signal ?? 'SIGTERM'}`);
      } else if (code === 0) {
        finish('passed', 0);
      } else {
        finish('failed', code, `exit ${code ?? '未知'}${signal ? `（signal ${signal}）` : ''}`);
      }
    });
  });
}

/**
 * 从日志尾部截取失败摘录。
 *
 * @param {string} logText 日志全文。
 * @returns {string} 行数与字符数受上限约束的摘录。
 */
function tailExcerpt(logText) {
  const lines = logText.split('\n').filter((line) => line.trim().length > 0);
  const excerpt = lines.slice(-EXCERPT_MAX_LINES).join('\n');
  return excerpt.length > EXCERPT_MAX_CHARS ? excerpt.slice(-EXCERPT_MAX_CHARS) : excerpt;
}

/**
 * 调用适配器的指标解析器；解析失败不影响测试结论。
 *
 * @param {import('./registry.mjs').AdapterDefinition} adapter 适配器。
 * @param {string} logText 日志全文。
 * @param {import('./registry.mjs').AdapterContext} context 运行上下文。
 * @returns {Record<string, number>} 指标对象。
 */
function collectMetrics(adapter, logText, context) {
  if (typeof adapter.analyze !== 'function') return {};
  try {
    const metrics = adapter.analyze(logText, context);
    return metrics && typeof metrics === 'object' ? metrics : {};
  } catch {
    return {};
  }
}

/** 由步骤结果推导适配器退出码：首个失败/超时步骤的退出码，否则 0。 */
function deriveAdapterExitCode(steps) {
  const failedStep = steps.find((step) => step.status === 'failed' || step.status === 'timeout');
  if (!failedStep) return 0;
  return failedStep.exitCode ?? null;
}

/** 生成失败摘要文本。 */
function buildFailureMessage(status, steps) {
  if (status === 'timeout') {
    const timedOutStep = steps.find((step) => step.status === 'timeout');
    return `超时：${timedOutStep?.label ?? '适配器执行超过上限'}`;
  }
  const failedSteps = steps.filter((step) => step.status === 'failed');
  if (failedSteps.length === 0) return '适配器失败';
  return failedSteps
    .map((step) => `${step.label}（exit ${step.exitCode ?? '未知'}）`)
    .join('；');
}

/**
 * 执行一个适配器：生成步骤并严格串行执行，收集日志、指标与失败摘录。
 *
 * @param {Object} options 运行参数。
 * @param {import('./registry.mjs').AdapterDefinition} options.adapter 适配器。
 * @param {import('./registry.mjs').AdapterContext} options.context 运行上下文。
 * @param {string} options.logsDir 当次运行的日志目录。
 * @param {number} options.profileDeadlineMs profile 总截止时间戳（毫秒）。
 * @returns {Promise<Object>} 适配器结果，写入报告。
 */
export async function runAdapter({ adapter, context, logsDir, profileDeadlineMs }) {
  const startedAt = new Date();
  const startedAtMs = Date.now();
  const logPath = join(logsDir, adapter.logFileName);
  const logFd = openSync(logPath, 'a');
  const steps = [];

  try {
    writeSync(logFd, `# 适配器：${adapter.id}（${adapter.title}）\n# 开始：${startedAt.toISOString()}\n`);

    let plan;
    try {
      plan = adapter.buildPlan(context);
    } catch (error) {
      plan = { steps: [], skipReason: `plan-error:${error.message}` };
    }
    plan = plan ?? {};

    if (!Array.isArray(plan.steps) || plan.steps.length === 0) {
      const skipReason = plan.skipReason ?? 'no-steps';
      writeSync(logFd, `# 跳过：${skipReason}\n`);
      return {
        id: adapter.id,
        title: adapter.title,
        status: 'skipped',
        exitCode: null,
        skipReason,
        startedAt: startedAt.toISOString(),
        finishedAt: new Date().toISOString(),
        durationMs: Date.now() - startedAtMs,
        log: toPosix(relative(REPO_ROOT, logPath)),
        steps: [],
        metrics: {},
      };
    }

    const adapterDeadlineMs = Math.min(profileDeadlineMs, startedAtMs + adapter.timeoutMs);
    let failed = false;
    let timedOut = false;

    for (const step of plan.steps) {
      if (failed && !step.continueOnFailure) {
        steps.push({
          label: step.label,
          command: formatCommand(step),
          status: 'skipped',
          exitCode: null,
          durationMs: 0,
          skippedReason: '前序步骤失败',
        });
        continue;
      }

      const remainingMs = adapterDeadlineMs - Date.now();
      if (remainingMs <= 0) {
        steps.push({
          label: step.label,
          command: formatCommand(step),
          status: 'timeout',
          exitCode: null,
          durationMs: 0,
          timedOut: true,
          skippedReason: '适配器超时',
        });
        failed = true;
        timedOut = true;
        continue;
      }

      writeSync(logFd, `\n$ ${formatCommand(step)}\n（超时上限：${remainingMs}ms）\n`);
      const outcome = await runStep(step, { logFd, timeoutMs: remainingMs });
      steps.push({
        label: step.label,
        command: formatCommand(step),
        status: outcome.status,
        exitCode: outcome.exitCode,
        durationMs: outcome.durationMs,
        timedOut: outcome.timedOut,
        ...(outcome.error ? { error: outcome.error } : {}),
      });

      if (outcome.status !== 'passed') {
        failed = true;
        if (outcome.status === 'timeout') timedOut = true;
      }
    }

    const logText = readTextIfExists(logPath);
    const status = timedOut ? 'timeout' : failed ? 'failed' : 'passed';
    const result = {
      id: adapter.id,
      title: adapter.title,
      status,
      exitCode: deriveAdapterExitCode(steps),
      startedAt: startedAt.toISOString(),
      finishedAt: new Date().toISOString(),
      durationMs: Date.now() - startedAtMs,
      log: toPosix(relative(REPO_ROOT, logPath)),
      steps,
      metrics: collectMetrics(adapter, logText, context),
    };

    if (status !== 'passed') {
      result.failure = {
        message: buildFailureMessage(status, steps),
        excerpt: tailExcerpt(logText),
      };
    }

    return result;
  } finally {
    closeSync(logFd);
  }
}

/**
 * 生成跳过状态（profile 总超时耗尽时使用）。
 *
 * @param {import('./registry.mjs').AdapterDefinition} adapter 适配器。
 * @param {string} reason 跳过原因码。
 * @param {string} logsDir 日志目录。
 * @returns {Object} 跳过结果。
 */
export function createSkippedAdapterResult(adapter, reason, logsDir) {
  const logPath = join(logsDir, adapter.logFileName);
  writeFileSync(logPath, `# 跳过：${reason}\n`, { flag: 'a' });
  return {
    id: adapter.id,
    title: adapter.title,
    status: 'skipped',
    exitCode: null,
    skipReason: reason,
    startedAt: new Date().toISOString(),
    finishedAt: new Date().toISOString(),
    durationMs: 0,
    log: toPosix(relative(REPO_ROOT, logPath)),
    steps: [],
    metrics: {},
  };
}

/**
 * 汇总 profile 结果。
 *
 * fast 的 `no-related-tests` 跳过允许存在（不构成失败）；其余跳过（如 profile-timeout）
 * 按失败处理，避免“没跑但绿灯”。
 *
 * @param {Object} report 报告对象。
 * @param {import('./profiles.mjs').ProfileDefinition} profile profile 定义。
 * @returns {{status: string, total: number, passed: number, failed: number, skipped: number, timedOut: number, failureReasons: string[]}} 汇总。
 */
export function summarizeReport(report, profile) {
  const failedAdapters = report.adapters.filter(
    (adapter) => adapter.status === 'failed' || adapter.status === 'timeout',
  );
  const skippedAdapters = report.adapters.filter((adapter) => adapter.status === 'skipped');
  const blockingSkips = skippedAdapters.filter(
    (adapter) => !(profile.name === 'fast' && adapter.skipReason === NO_RELATED_TESTS),
  );
  const passed = report.adapters.filter((adapter) => adapter.status === 'passed').length;
  const timedOut = report.adapters.filter((adapter) => adapter.status === 'timeout').length;
  const failureReasons = [...failedAdapters, ...blockingSkips].map(
    (adapter) =>
      `${adapter.id}:${adapter.failure?.message ?? adapter.skipReason ?? adapter.status}`,
  );

  return {
    status: failureReasons.length === 0 ? 'passed' : 'failed',
    total: report.adapters.length,
    passed,
    failed: failedAdapters.length + blockingSkips.length,
    skipped: skippedAdapters.length,
    timedOut,
    failureReasons,
  };
}

/** 安装信号处理器：终止活动子进程并释放锁后再退出。 */
export function installSignalHandlers() {
  for (const [signal, code] of [
    ['SIGINT', 130],
    ['SIGTERM', 143],
  ]) {
    process.on(signal, () => {
      if (activeChild) killProcessGroup(activeChild, 'SIGTERM');
      releaseLock(activeLock);
      process.exit(code);
    });
  }
}
