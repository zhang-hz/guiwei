/**
 * E2E 服务生命周期管理（dev / preview 两种模式）。
 *
 * 职责：
 * - dev 模式：确保本机 Vite dev server 可用（复用已运行服务或自动启动）；
 * - preview 模式：先构建生产 bundle，再以 `vite preview` 提供生产行为（standalone 壳层、无开发预览浮层）；
 * - 脚本结束（含异常路径）时终止自动启动的进程树，避免端口/进程残留。
 *
 * 约束：
 * - 只允许本机回环地址与固定端口（来自 config.resolveBaseUrl），不对外暴露服务；
 * - 子进程输出不进入测试断言；启动失败时读取缓冲日志并给出可操作指引；
 * - Windows 用 taskkill /T 终止整棵进程树，避免只杀 shell 留下孤儿服务。
 */

import { spawn, spawnSync } from 'node:child_process';
import { createConnection } from 'node:net';
import path from 'node:path';

import { REPO_ROOT, WEB_DIST_DIR } from './config.mjs';

/**
 * 探测端口是否已有服务在监听。
 *
 * 显式端口缺省时按协议取默认端口（https→443 / http→80），否则 `Number("")` 会连接 0 端口，
 * 导致 `--base-url https://<host>` 这类省略默认端口的地址被误判为「服务未启动」。
 */
export function isPortOpen(baseUrl, timeoutMs = 1000) {
  const parsed = new URL(baseUrl);
  const defaultPort = parsed.protocol === 'https:' ? 443 : 80;
  const port = parsed.port.length > 0 ? Number(parsed.port) : defaultPort;
  return new Promise((resolve) => {
    const socket = createConnection({ host: parsed.hostname, port });
    const finish = (result) => {
      socket.destroy();
      resolve(result);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
  });
}

function delay(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

/** 按平台构造子进程启动参数（Windows 需经 cmd.exe 启动 pnpm shim；命令串为静态常量）。 */
function pnpmCommand(args) {
  if (process.platform === 'win32') {
    return {
      command: process.env.ComSpec ?? 'cmd.exe',
      args: ['/d', '/s', '/c', `pnpm ${args.join(' ')}`],
    };
  }
  return { command: 'pnpm', args };
}

/** 收集子进程输出尾部，失败时用于给出可操作错误。 */
function collectOutput(child, limit = 40) {
  const lines = [];
  const push = (chunk) => {
    for (const line of chunk.toString('utf8').split(/\r?\n/u)) {
      if (line.trim().length === 0) continue;
      lines.push(line.trimEnd());
    }
    while (lines.length > limit) lines.shift();
  };
  child.stdout?.on('data', push);
  child.stderr?.on('data', push);
  return () => lines.join('\n');
}

/** 终止子进程树：Windows 用 taskkill /T，其他平台先 SIGTERM 再升级 SIGKILL。 */
async function terminateProcessTree(child) {
  if (!child || child.exitCode !== null) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  } else {
    child.kill('SIGTERM');
  }
  const exited = await Promise.race([
    new Promise((resolve) => child.once('exit', () => resolve(true))),
    delay(5000).then(() => false),
  ]);
  if (!exited && process.platform !== 'win32') child.kill('SIGKILL');
}

/** 运行生产构建（apps/web 的 `build` 脚本：tsc -b + vite build）。 */
export async function buildProductionBundle({ timeoutMs = 180_000 } = {}) {
  const startedAt = Date.now();
  console.log('[e2e] 构建生产 bundle（apps/web build）…');
  const { command, args } = pnpmCommand(['--dir', 'apps/web', 'run', 'build']);
  const child = spawn(command, args, {
    cwd: REPO_ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, BROWSER: 'none' },
  });
  const readOutput = collectOutput(child);

  const exitCode = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      void terminateProcessTree(child).finally(() => reject(new Error('生产构建超时')));
    }, timeoutMs);
    timer.unref?.();
    child.once('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once('exit', (code) => {
      clearTimeout(timer);
      resolve(code);
    });
  });

  const durationMs = Date.now() - startedAt;
  if (exitCode !== 0) {
    throw new Error(`生产构建失败（退出码 ${exitCode}）：\n${readOutput()}`);
  }
  console.log(`[e2e] 生产构建完成（${durationMs}ms）：${path.relative(REPO_ROOT, WEB_DIST_DIR)}`);
  return { durationMs, output: readOutput() };
}

/**
 * 确保测试服务可用。
 *
 * @param {object} options
 * @param {string} options.baseUrl 已校验的本机基础地址（preview 模式下端口即 preview 端口）。
 * @param {'dev'|'preview'} [options.mode='dev'] 服务模式。
 * @param {boolean} [options.autoStart=true] 端口未监听时是否自动启动。
 * @param {boolean} [options.skipBuild=false] preview 模式下跳过构建（调用方已构建）。
 * @param {number} [options.startTimeoutMs=120000] 等待服务就绪上限。
 * @returns {Promise<{mode: string, started: boolean, stop: () => Promise<void>}>}
 */
export async function ensureAppServer(options) {
  const {
    baseUrl,
    mode = 'dev',
    autoStart = true,
    skipBuild = false,
    startTimeoutMs = 120_000,
  } = options;

  if (await isPortOpen(baseUrl)) {
    console.log(`[e2e] 复用已在运行的服务（${mode}）：${baseUrl}`);
    return { mode, started: false, stop: async () => undefined };
  }
  if (!autoStart) {
    throw new Error(`服务未启动：${baseUrl}；去掉 --no-server 或先手动启动对应服务`);
  }

  if (mode === 'preview') {
    if (!skipBuild) await buildProductionBundle();
  } else if (mode !== 'dev') {
    throw new Error(`未知服务模式：${mode}（只支持 dev / preview）`);
  }

  const port = new URL(baseUrl).port || (mode === 'preview' ? '5178' : '5177');
  const commandArgs =
    mode === 'preview'
      ? ['--dir', 'apps/web', 'exec', 'vite', 'preview', '--host', '127.0.0.1', '--port', port, '--strictPort']
      : ['--dir', 'apps/web', 'run', 'dev'];
  const { command, args } = pnpmCommand(commandArgs);

  console.log(`[e2e] 端口未监听，自动启动 ${mode} 服务（${baseUrl}）…`);
  const child = spawn(command, args, {
    cwd: REPO_ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, BROWSER: 'none' },
  });
  const readOutput = collectOutput(child);

  let exitInfo = null;
  child.once('exit', (code, signal) => {
    exitInfo = { code, signal };
  });

  const deadline = Date.now() + startTimeoutMs;
  while (Date.now() < deadline) {
    if (await isPortOpen(baseUrl)) {
      console.log(`[e2e] 服务就绪（${mode}）：${baseUrl}`);
      let stopped = false;
      return {
        mode,
        started: true,
        async stop() {
          if (stopped) return;
          stopped = true;
          await terminateProcessTree(child);
          console.log(`[e2e] 已停止自动启动的 ${mode} 服务。`);
        },
      };
    }
    if (exitInfo) {
      throw new Error(
        `自动启动的 ${mode} 服务提前退出（code=${exitInfo.code ?? 'null'} signal=${exitInfo.signal ?? 'null'}）：\n` +
          `${readOutput()}\n请手动运行 pnpm --dir apps/web run ${mode === 'preview' ? 'preview' : 'dev'} 排查启动错误。`,
      );
    }
    await delay(500);
  }

  await terminateProcessTree(child);
  throw new Error(
    `等待 ${mode} 服务就绪超时（${baseUrl}，${startTimeoutMs}ms）：\n${readOutput()}\n` +
      '请手动启动服务后重试，或使用 --no-server 指向已启动服务。',
  );
}
