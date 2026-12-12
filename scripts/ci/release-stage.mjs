#!/usr/bin/env node
/**
 * 本地 release 构建的宿主侧原语：staging、并发锁、构建上下文裁剪与子进程步骤。
 *
 * 职责：提供 `.artifacts/releases/` 下的 staging/发布目录准备、单构建锁、旧版 Docker
 * 构建器所需的裁剪上下文、固定基础镜像探测，以及 stdin 忽略、stdout/stderr 落日志的
 * 串行步骤执行与镜像保存。
 *
 * 边界：不解析 CLI、不决定构建顺序、不生成元数据；不部署、不传输、不推送 registry；
 * 不读取 secrets。
 *
 * 依赖方向：只依赖 Node 内置模块与 `release-common.mjs`；`release-artifacts.mjs` 与
 * `release-build.mjs` 依赖本文件，禁止本文件反向依赖它们。
 *
 * 关键不变量：
 * - staging 与锁都位于 `.artifacts/releases/`，已被 gitignore；
 * - 每个子进程步骤都有硬超时：超时终止整个进程组并让构建失败，不允许下载/构建无界挂起；
 * - 存活 pid 的锁拒绝并发构建，陈旧锁清理后重试；
 * - 构建上下文排除依赖、构建产物、文档与测试，避免旧版构建器把 node_modules 带进镜像；
 * - 子进程输出只写步骤日志；失败摘录由调用方读取日志尾部，不进入 stdout。
 */

import { spawn, spawnSync } from 'node:child_process';
import {
  closeSync,
  cpSync,
  createWriteStream,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  rmSync,
  unlinkSync,
  writeFileSync,
  writeSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, relative, sep } from 'node:path';
import { createGzip } from 'node:zlib';
import { pipeline } from 'node:stream/promises';

import {
  CiError,
  EXIT,
  REPO_ROOT,
  formatDuration,
  log,
  tailFile,
  toPosixPath,
  walkDirectory,
} from './release-common.mjs';

/** release bundle 根目录；已被 `.gitignore` 排除。 */
export const RELEASES_ROOT = join(REPO_ROOT, '.artifacts', 'releases');

/** 并发构建锁；同一时间只允许一个本地 release 构建。 */
const BUILD_LOCK_PATH = join(RELEASES_ROOT, '.build.lock');

/** 步骤超时后等待进程自行退出的宽限时间；随后 SIGKILL 整个进程组。 */
const KILL_GRACE_MS = 5_000;

/** 未声明 `timeoutMs` 的步骤兜底上限；任何步骤都不得无界等待。 */
const DEFAULT_STEP_TIMEOUT_MS = 900_000;

/** 镜像保存（docker save + gzip）默认上限；单镜像约 2GB，仍应有明确上限。 */
const DEFAULT_SAVE_TIMEOUT_MS = 600_000;

/** API/Worker 镜像固定的基础镜像；renderer 由 Dockerfile 使用同一 tag。 */
export const BASE_IMAGE_REFERENCE =
  'node:24-trixie-slim@sha256:af02d57b57719b9657a45199a79264a9437940cd55b3c7b3fc99615654f124a0';

/** 构建上下文不包含的顶层目录；旧版构建器不支持 Dockerfile 专用 .dockerignore，必须显式裁剪。 */
const EXCLUDED_TOP_LEVEL = new Set([
  '.artifacts',
  '.dsh-stratch',
  '.git',
  '.github',
  'docs',
  'infra',
  'scripts',
  'tests',
]);

/** 构建上下文任意层级都不包含的目录。 */
const EXCLUDED_ANY_LEVEL = new Set([
  '.tmp-capture',
  '.vite',
  '.vitepress',
  'coverage',
  'dist',
  'node_modules',
  'perf-logs',
]);

/** 构建上下文不包含的临时/日志文件后缀。 */
const EXCLUDED_FILE_SUFFIXES = ['.log', '.tsbuildinfo', '.tmp'];

/** 临时构建上下文目录名前缀；元数据中不记录实际路径。 */
const BUILD_CONTEXT_PREFIX = /\/tmp\/guiwei-release-context-[A-Za-z0-9]+/gu;

/** staging 目录名；元数据中只保留稳定的 bundle 占位符。 */
const STAGING_DIRECTORY = /\.artifacts\/releases\/\.staging-[^/\s]+/gu;

/**
 * 把步骤命令中的本机绝对路径替换为稳定占位符，避免 build-info 泄露开发机路径。
 *
 * @param {string} commandText 原始命令文本。
 * @returns {string} 可写入构建元数据的命令文本。
 */
function sanitizeCommandText(commandText) {
  return commandText
    .split(REPO_ROOT)
    .join('<repo>')
    .replace(BUILD_CONTEXT_PREFIX, '<build-context>')
    .replace(STAGING_DIRECTORY, '.artifacts/releases/<bundle>');
}

/**
 * 判断仓库内路径是否进入构建上下文。
 *
 * 旧版 Docker 构建器不应用 Dockerfile 专用 `.dockerignore`，直接以仓库根为上下文会发送
 * node_modules/dist 等内容；这里按同样的裁剪边界生成小上下文，避免把本机依赖带进镜像。
 *
 * @param {string} sourcePath 源路径绝对路径。
 * @returns {boolean} 需要复制时返回 true。
 */
function shouldIncludeInBuildContext(sourcePath) {
  const relativePath = relative(REPO_ROOT, sourcePath);
  if (relativePath === '') return true;
  const parts = relativePath.split(sep);
  if (EXCLUDED_TOP_LEVEL.has(parts[0])) return false;
  if (parts.some((part) => EXCLUDED_ANY_LEVEL.has(part))) return false;
  const name = basename(sourcePath);
  if (name === '.env' || (name.startsWith('.env.') && name !== '.env.example')) return false;
  if (EXCLUDED_FILE_SUFFIXES.some((suffix) => name.endsWith(suffix))) return false;
  return name !== '.DS_Store';
}

/**
 * 生成镜像构建上下文：复制源码并排除依赖、构建产物、文档与测试。
 *
 * 上下文放在系统临时目录而不是 staging 内：`cpSync` 禁止把仓库复制到仓库自身的子目录。
 *
 * @param {Array<Object>} steps 步骤耗时记录。
 * @returns {{contextDir: string, stats: {files: number, bytes: number}}} 上下文目录与统计。
 */
export function prepareBuildContext(steps) {
  const startedAtMs = Date.now();
  const contextDir = mkdtempSync(join(tmpdir(), 'guiwei-release-context-'));
  try {
    cpSync(REPO_ROOT, contextDir, {
      recursive: true,
      filter: (sourcePath) => shouldIncludeInBuildContext(sourcePath),
    });
  } catch (error) {
    rmSync(contextDir, { recursive: true, force: true });
    throw error;
  }
  const stats = walkDirectory(contextDir);
  const durationMs = Date.now() - startedAtMs;
  steps.push({
    name: 'build-context',
    label: '构建上下文裁剪',
    command: 'cpSync（排除依赖/构建产物/文档/测试）',
    status: 'passed',
    exitCode: 0,
    durationMs,
  });
  log(
    `构建上下文：${stats.files} 文件 / ${(stats.bytes / 1024 / 1024).toFixed(1)}MiB（${formatDuration(durationMs)}）`,
  );
  return { contextDir, stats };
}

/**
 * 检查固定基础镜像是否已在本地；本地缺失时构建需要从 registry 拉取。
 *
 * @returns {string|null} 本地镜像 ID；缺失时为 null。
 */
export function inspectLocalBaseImage() {
  const probe = spawnSync(
    'docker',
    ['image', 'inspect', BASE_IMAGE_REFERENCE, '--format', '{{.Id}}'],
    { cwd: REPO_ROOT, encoding: 'utf8' },
  );
  if (probe.error || probe.status !== 0) return null;
  return String(probe.stdout ?? '').trim() || null;
}

/**
 * 获取或创建 staging 目录；同名 staging 残留时先清理。
 *
 * @param {string} releaseId 已校验的 release-id。
 * @returns {{stagingDir: string, logsDir: string}} staging 与日志目录。
 */
export function prepareStaging(releaseId) {
  mkdirSync(RELEASES_ROOT, { recursive: true });
  const stagingDir = join(RELEASES_ROOT, `.staging-${releaseId}-${process.pid}`);
  rmSync(stagingDir, { recursive: true, force: true });
  mkdirSync(stagingDir, { recursive: true });
  const logsDir = join(stagingDir, 'logs');
  mkdirSync(logsDir, { recursive: true });
  return { stagingDir, logsDir };
}

/**
 * 获取并发构建锁；存活 pid 拒绝，陈旧锁清理后重试。
 *
 * @returns {{pid: number, startedAt: string}} 已持有的锁。
 * @throws {CiError} 已有构建进程存活时抛出（退出码 3）。
 */
export function acquireBuildLock() {
  mkdirSync(RELEASES_ROOT, { recursive: true });
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      writeFileSync(
        BUILD_LOCK_PATH,
        `${JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }, null, 2)}\n`,
        { encoding: 'utf8', flag: 'wx' },
      );
      return { pid: process.pid, startedAt: new Date().toISOString() };
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      let existing = null;
      try {
        existing = JSON.parse(readFileSync(BUILD_LOCK_PATH, 'utf8'));
      } catch {
        existing = null;
      }
      let alive = false;
      if (Number.isInteger(existing?.pid) && existing.pid > 0) {
        try {
          process.kill(existing.pid, 0);
          alive = true;
        } catch (probeError) {
          alive = probeError.code === 'EPERM';
        }
      }
      if (alive) {
        throw new CiError(
          `本机已有 release 构建：pid=${existing.pid} startedAt=${existing.startedAt ?? '未知'}`,
          EXIT.REFUSED,
        );
      }
      try {
        unlinkSync(BUILD_LOCK_PATH);
      } catch (unlinkError) {
        if (unlinkError.code !== 'ENOENT') throw unlinkError;
      }
    }
  }
  throw new CiError('无法获取构建锁：并发清理冲突', EXIT.REFUSED);
}

/** 释放自己持有的构建锁；锁已被替换时不删除他人锁。 */
export function releaseBuildLock() {
  try {
    const existing = JSON.parse(readFileSync(BUILD_LOCK_PATH, 'utf8'));
    if (existing?.pid === process.pid) unlinkSync(BUILD_LOCK_PATH);
  } catch {
    // 锁已缺失或损坏：退出路径不因清理问题改变构建结果。
  }
}

/**
 * 终止子进程所在的整个进程组，避免 pnpm/docker 的孙进程残留并继续占用构建锁。
 *
 * @param {import('node:child_process').ChildProcess} child 子进程。
 * @param {NodeJS.Signals} signal 信号。
 * @returns {void}
 */
function killProcessGroup(child, signal) {
  if (!child?.pid) return;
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
 * 计算步骤的有效超时：显式超时与 bundle 总预算剩余时间取较小值。
 *
 * @param {{timeoutMs?: number, deadlineAtMs?: number}} step 步骤定义。
 * @returns {number} 超时毫秒；<=0 表示总预算已用尽。
 */
function resolveStepTimeout(step) {
  const requested = Number(step.timeoutMs);
  const base =
    Number.isFinite(requested) && requested > 0 ? requested : DEFAULT_STEP_TIMEOUT_MS;
  const deadlineAtMs = Number(step.deadlineAtMs);
  if (!Number.isFinite(deadlineAtMs)) return base;
  return Math.min(base, deadlineAtMs - Date.now());
}

/** 拼装超时错误：步骤、命令、超时值、耗时与日志尾部，供构建日志直接定位。 */
function timeoutMessage({ label, name, displayCommand, timeoutMs, durationMs, logPath }) {
  const detail = tailFile(logPath);
  return `${label} 超时（步骤 ${name}，超时值 ${formatDuration(timeoutMs)}，实际耗时 ${formatDuration(durationMs)}，命令 ${displayCommand}）；已终止进程组。日志：${toPosixPath(logPath)}${detail ? `\n${detail}` : ''}`;
}

/**
 * 执行一个子进程步骤，stdout/stderr 追加到步骤日志。
 *
 * 步骤超时先 SIGTERM 整个进程组，宽限后 SIGKILL，并记录 `status=timeout`；错误信息包含
 * 步骤名、命令、超时值、实际耗时与日志尾部，不依赖调用方自行诊断。
 *
 * @param {Array<Object>} steps 步骤耗时记录（原地追加）。
 * @param {Object} step 步骤定义。
 * @param {string} step.name 日志文件名与步骤标识。
 * @param {string} step.label 展示名。
 * @param {string} step.command 可执行文件。
 * @param {string[]} step.args 参数数组。
 * @param {Record<string, string>} [step.env] 追加环境变量。
 * @param {number} [step.timeoutMs] 单步超时毫秒；缺省 900000。
 * @param {number} [step.deadlineAtMs] bundle 总预算截止时间戳；剩余时间更短时优先。
 * @param {string} logDir 日志目录。
 * @returns {Promise<void>} 步骤成功时完成。
 * @throws {CiError} 子进程启动失败、非 0 退出或超时时抛出（退出码 1）。
 */
export async function runStep(steps, step, logDir) {
  const startedAtMs = Date.now();
  const timeoutMs = resolveStepTimeout(step);
  const logPath = join(logDir, `${step.name}.log`);
  if (timeoutMs <= 0) {
    throw new CiError(
      `${step.label} 未启动：release bundle 总预算已用尽（截止 ${new Date(step.deadlineAtMs).toISOString()}）`,
      EXIT.FAILED,
    );
  }
  const fd = openSync(logPath, 'a');
  const commandText = [step.command, ...step.args].join(' ');
  const displayCommand = sanitizeCommandText(commandText);
  writeSync(fd, `# ${new Date().toISOString()} 超时=${timeoutMs}ms ${commandText}\n`);
  log(`开始：${step.label}（超时 ${formatDuration(timeoutMs)}；${commandText}）`);

  let outcome;
  try {
    outcome = await new Promise((resolvePromise) => {
      let child;
      let settled = false;
      let timedOut = false;
      let timeoutTimer = null;
      let killTimer = null;
      const finish = (value) => {
        if (settled) return;
        settled = true;
        if (timeoutTimer) clearTimeout(timeoutTimer);
        if (killTimer) clearTimeout(killTimer);
        resolvePromise(value);
      };
      try {
        child = spawn(step.command, step.args, {
          cwd: REPO_ROOT,
          env: {
            ...process.env,
            CI: '1',
            NO_COLOR: '1',
            FORCE_COLOR: '0',
            ...step.env,
          },
          stdio: ['ignore', fd, fd],
          detached: true,
        });
      } catch (error) {
        finish({ error, exitCode: null, timedOut: false });
        return;
      }
      timeoutTimer = setTimeout(() => {
        timedOut = true;
        killProcessGroup(child, 'SIGTERM');
        killTimer = setTimeout(() => killProcessGroup(child, 'SIGKILL'), KILL_GRACE_MS);
      }, Math.max(1, timeoutMs));
      child.on('error', (error) => finish({ error, exitCode: null, timedOut }));
      child.on('close', (code, signal) =>
        finish({ error: null, exitCode: code, signal, timedOut }),
      );
    });
  } finally {
    closeSync(fd);
  }

  const durationMs = Date.now() - startedAtMs;
  if (outcome.timedOut) {
    steps.push({
      name: step.name,
      label: step.label,
      command: displayCommand,
      status: 'timeout',
      exitCode: outcome.exitCode ?? null,
      timeoutMs,
      durationMs,
    });
    throw new CiError(
      timeoutMessage({
        label: step.label,
        name: step.name,
        displayCommand,
        timeoutMs,
        durationMs,
        logPath,
      }),
      EXIT.FAILED,
    );
  }
  if (outcome.error || outcome.exitCode !== 0) {
    const failure = outcome.error
      ? String(outcome.error.message ?? outcome.error)
      : `exit ${outcome.exitCode}${outcome.signal ? `（signal ${outcome.signal}）` : ''}`;
    steps.push({
      name: step.name,
      label: step.label,
      command: displayCommand,
      status: 'failed',
      exitCode: outcome.exitCode ?? null,
      timeoutMs,
      durationMs,
    });
    const detail = tailFile(logPath);
    throw new CiError(
      `${step.label} 失败（${failure}）；日志：${toPosixPath(logPath)}${detail ? `\n${detail}` : ''}`,
      EXIT.FAILED,
    );
  }
  steps.push({
    name: step.name,
    label: step.label,
    command: displayCommand,
    status: 'passed',
    exitCode: 0,
    timeoutMs,
    durationMs,
  });
  log(`完成：${step.label}（${formatDuration(durationMs)}）`);
}

/**
 * 把 Docker 镜像保存为 gzip 压缩 tar；不推送 registry。
 *
 * @param {Array<Object>} steps 步骤耗时记录。
 * @param {Object} options 保存参数。
 * @param {string} options.name 日志文件名。
 * @param {string} options.label 展示名。
 * @param {string[]} options.images 镜像名（含 tag）。
 * @param {string} options.outputPath 输出文件绝对路径。
 * @param {number} [options.timeoutMs] 保存超时毫秒；缺省 600000。
 * @param {number} [options.deadlineAtMs] bundle 总预算截止时间戳。
 * @param {string} logDir 日志目录。
 * @returns {Promise<void>} 保存成功时完成。
 * @throws {CiError} docker save 失败、写文件失败或超时时抛出。
 */
export async function saveImages(
  steps,
  { name, label, images, outputPath, timeoutMs, deadlineAtMs },
  logDir,
) {
  const startedAtMs = Date.now();
  const effectiveTimeoutMs = resolveStepTimeout({
    timeoutMs: timeoutMs ?? DEFAULT_SAVE_TIMEOUT_MS,
    deadlineAtMs,
  });
  if (effectiveTimeoutMs <= 0) {
    throw new CiError(
      `${label} 未启动：release bundle 总预算已用尽（截止 ${new Date(deadlineAtMs).toISOString()}）`,
      EXIT.FAILED,
    );
  }
  const logPath = join(logDir, `${name}.log`);
  const fd = openSync(logPath, 'a');
  const commandText = ['docker', 'save', ...images].join(' ');
  const displayCommand = sanitizeCommandText(commandText);
  writeSync(
    fd,
    `# ${new Date().toISOString()} 超时=${effectiveTimeoutMs}ms ${commandText} | gzip > ${basename(outputPath)}\n`,
  );
  log(`开始：${label}（${basename(outputPath)}；超时 ${formatDuration(effectiveTimeoutMs)}）`);

  let child;
  let exitResult = null;
  let timedOut = false;
  let timeoutTimer = null;
  let killTimer = null;
  try {
    child = spawn('docker', ['save', ...images], {
      cwd: REPO_ROOT,
      env: { ...process.env, NO_COLOR: '1' },
      stdio: ['ignore', 'pipe', fd],
      detached: true,
    });
    const exitPromise = new Promise((resolvePromise) => {
      child.on('error', (error) => resolvePromise({ code: null, error: error.message }));
      child.on('close', (code, signal) =>
        resolvePromise({
          code,
          error: signal && !timedOut ? `signal ${signal}` : null,
        }),
      );
    });
    timeoutTimer = setTimeout(() => {
      timedOut = true;
      killProcessGroup(child, 'SIGTERM');
      killTimer = setTimeout(() => killProcessGroup(child, 'SIGKILL'), KILL_GRACE_MS);
    }, Math.max(1, effectiveTimeoutMs));
    await pipeline(child.stdout, createGzip({ level: 1 }), createWriteStream(outputPath));
    exitResult = await exitPromise;
  } catch (error) {
    killProcessGroup(child, 'SIGTERM');
    rmSync(outputPath, { force: true });
    closeSync(fd);
    const durationMs = Date.now() - startedAtMs;
    steps.push({
      name,
      label,
      command: displayCommand,
      status: timedOut ? 'timeout' : 'failed',
      exitCode: exitResult?.code ?? null,
      ...(timedOut ? { timeoutMs: effectiveTimeoutMs } : {}),
      durationMs,
    });
    if (timedOut) {
      throw new CiError(
        timeoutMessage({ label, name, displayCommand, timeoutMs: effectiveTimeoutMs, durationMs, logPath }),
        EXIT.FAILED,
      );
    }
    throw new CiError(
      `${label} 失败：${String(error?.message ?? error)}；日志：${toPosixPath(logPath)}`,
      EXIT.FAILED,
    );
  } finally {
    if (timeoutTimer) clearTimeout(timeoutTimer);
    if (killTimer) clearTimeout(killTimer);
  }
  closeSync(fd);

  const durationMs = Date.now() - startedAtMs;
  if (timedOut) {
    rmSync(outputPath, { force: true });
    steps.push({
      name,
      label,
      command: displayCommand,
      status: 'timeout',
      exitCode: exitResult?.code ?? null,
      timeoutMs: effectiveTimeoutMs,
      durationMs,
    });
    throw new CiError(
      timeoutMessage({ label, name, displayCommand, timeoutMs: effectiveTimeoutMs, durationMs, logPath }),
      EXIT.FAILED,
    );
  }
  if (exitResult?.code !== 0) {
    rmSync(outputPath, { force: true });
    steps.push({
      name,
      label,
      command: displayCommand,
      status: 'failed',
      exitCode: exitResult?.code ?? null,
      timeoutMs: effectiveTimeoutMs,
      durationMs,
    });
    const detail = tailFile(logPath);
    throw new CiError(
      `${label} 失败（${exitResult?.error ?? `exit ${exitResult?.code}`}）；日志：${toPosixPath(logPath)}${detail ? `\n${detail}` : ''}`,
      EXIT.FAILED,
    );
  }
  steps.push({
    name,
    label,
    command: displayCommand,
    status: 'passed',
    exitCode: 0,
    timeoutMs: effectiveTimeoutMs,
    durationMs,
  });
  log(`完成：${label}（${formatDuration(durationMs)}）`);
}
