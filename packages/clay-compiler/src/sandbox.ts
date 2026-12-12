/**
 * S6：独立子进程 + `node:vm` 沙箱的父进程侧端口。
 *
 * 职责：`fork` 沙箱子进程（最小 env、空 cwd、192MB 堆、可选 Node 权限模型），发送一次编译请求，
 * 收集 IR JSON 字符串；对超时、OOM、崩溃、权限模型失败做**显式分类**（fail-closed），
 * 绝不在主进程 `eval` 用户代码。
 *
 * 权威设计：`docs/progress/ai-clay-codegen/implementation/03-compiler-sandbox.md` §3。
 *
 * 约束：一次一请求、父子只交换 JSON 消息；父侧独立校验 IR 字节上限；
 * 子进程崩溃/超时只影响本次编译，不影响调用方进程。
 */
import { execFileSync, fork, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { errorIssue, CLAY_CODES, type ClayErrorCode } from './errors.js';
import type { ClayIssue, SandboxMode } from './types.js';
import { CLAY_LIMITS } from './types.js';
import { utf8Bytes } from './canonical.js';

/** 沙箱请求（父→子）。 */
export interface SandboxEvaluateInput {
  /** 已 transpile 的经典 JS 源码。 */
  readonly js: string;
  /** props JSON 文本（在 context 内解析）。 */
  readonly propsJson: string;
  /** kit 运行时经典脚本源码。 */
  readonly kitRuntimeSource: string;
  /** vm 求值超时（毫秒，默认 2000）。 */
  readonly timeoutMs?: number;
  /** 是否启用 Node 权限模型（生产建议 true）。 */
  readonly requirePermission?: boolean;
  /** 调用方取消/超时信号；触发时杀死沙箱子进程组。 */
  readonly signal?: AbortSignal;
}

/** 沙箱执行结果（父侧视图）。 */
export interface SandboxEvaluateResult {
  readonly ok: boolean;
  readonly irJson?: string;
  readonly issues: readonly ClayIssue[];
  readonly mode: SandboxMode;
  readonly durationMs: number;
  /** 实际使用的子进程入口（诊断）。 */
  readonly childEntry?: string;
}

/** 子进程响应体。 */
interface ChildResponse {
  readonly id: number;
  readonly ok: boolean;
  readonly irJson?: string;
  readonly kind?: string;
  readonly code?: string;
  readonly message?: string;
  readonly durationMs?: number;
}

/** 解析沙箱子进程入口（dist 运行时或 src/vitest 运行时）。 */
function resolveChildEntry(): string | null {
  const candidates = [
    new URL('./sandbox-child.js', import.meta.url),
    new URL('../dist/sandbox-child.js', import.meta.url),
  ];
  for (const candidate of candidates) {
    const path = fileURLToPath(candidate);
    if (existsSync(path)) {
      return path;
    }
  }
  return null;
}

/** 判断 Node 是否支持 `--permission`（Node ≥20 实验性 / ≥23 稳定化；本仓库 Node 24）。 */
export function isPermissionFlagSupported(): boolean {
  try {
    execFileSync(process.execPath, ['--permission', '-e', '0'], { stdio: 'ignore', timeout: 10_000 });
    return true;
  } catch {
    return false;
  }
}

/** 子进程失败分类。 */
function classifyExit(params: {
  readonly code: number | null;
  readonly signal: NodeJS.Signals | null;
  readonly stderr: string;
  readonly timedOut: boolean;
}): ClayIssue {
  const stderr = params.stderr.trim();
  if (params.timedOut) {
    return errorIssue(CLAY_CODES.evalTimeout, 'sandbox', '沙箱求值超时（父侧硬超时）', {
      hint: '简化 recipe（移除大循环/大数组），或拆分 helper',
    });
  }
  if (/heap limit|JavaScript heap out of memory|Reached heap limit/iu.test(stderr) || params.code === 134) {
    return errorIssue(CLAY_CODES.evalOom, 'sandbox', `沙箱内存超限（堆 ${CLAY_LIMITS.evalHeapMb}MB）`, {
      hint: '减少部件/数组规模，避免深层递归或大闭包',
    });
  }
  if (/permission|ERR_ACCESS_DENIED/iu.test(stderr)) {
    return errorIssue(CLAY_CODES.sandboxPermissionDenied, 'sandbox', '沙箱权限模型拒绝启动（--permission 配置不完整）', {
      hint: '检查 --allow-fs-read 是否覆盖编译器 dist 路径；或关闭 CLAY_SANDBOX_REQUIRE_PERMISSION',
    });
  }
  const suffix = stderr.length > 0 ? `：${stderr.slice(0, 200)}` : '';
  return errorIssue(CLAY_CODES.evalCrashed, 'sandbox', `沙箱子进程异常退出（code=${String(params.code)} signal=${String(params.signal)}）${suffix}`);
}

/** 执行一次沙箱编译。 */
export async function evaluateInSandbox(input: SandboxEvaluateInput): Promise<SandboxEvaluateResult> {
  const startedAt = Date.now();
  const childEntry = resolveChildEntry();
  if (childEntry === null) {
    return {
      ok: false,
      issues: [
        errorIssue(CLAY_CODES.sandboxUnavailable, 'sandbox', '沙箱子进程入口不存在（dist/sandbox-child.js 未构建）', {
          hint: '先执行 pnpm --filter @guiwei/clay-compiler build 再调用编译',
        }),
      ],
      mode: input.requirePermission === true ? 'permission' : 'vm-only',
      durationMs: Date.now() - startedAt,
    };
  }
  const mode: SandboxMode = input.requirePermission === true ? 'permission' : 'vm-only';
  const execArgv: string[] = [`--max-old-space-size=${CLAY_LIMITS.evalHeapMb}`];
  if (mode === 'permission') {
    execArgv.push('--permission', `--allow-fs-read=${childEntry}`);
  }
  const workDir = mkdtempSync(join(tmpdir(), 'clay-sandbox-'));
  const env: NodeJS.ProcessEnv = {
    NODE_ENV: 'production',
    LANG: 'C',
    ...(process.env['PATH'] === undefined ? {} : { PATH: process.env['PATH'] }),
  };
  const timeoutMs = input.timeoutMs ?? CLAY_LIMITS.evalTimeoutMs;
  const hardTimeoutMs = Math.max(CLAY_LIMITS.sandboxHardTimeoutMs, timeoutMs + 2_000);

  return await new Promise<SandboxEvaluateResult>((resolvePromise) => {
    let child: ChildProcess | null = null;
    let settled = false;
    let timedOut = false;
    let stderr = '';
    const requestId = 1;
    let timer: NodeJS.Timeout | null = null;

    const cleanup = (): void => {
      if (input.signal !== undefined) {
        input.signal.removeEventListener('abort', onAbort);
      }
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      try {
        rmSync(workDir, { recursive: true, force: true });
      } catch {
        // 清理失败不影响编译结果。
      }
    };
    /** 杀死子进程组：fork(detached) 后子进程为组长，SIGKILL 组避免旁支残留。 */
    const killChildGroup = (): void => {
      const pid = child?.pid;
      if (pid !== undefined) {
        try {
          process.kill(-pid, 'SIGKILL');
          return;
        } catch {
          // 组不存在/已被回收：回退到单进程 kill。
        }
      }
      try {
        child?.kill('SIGKILL');
      } catch {
        // 已退出。
      }
    };
    const onAbort = (): void => {
      killChildGroup();
      finish({
        ok: false,
        issues: [errorIssue(CLAY_CODES.evalTimeout, 'sandbox', '沙箱求值已取消（调用方超时/取消）')],
        mode,
        durationMs: Date.now() - startedAt,
        childEntry,
      });
    };
    const finish = (result: SandboxEvaluateResult): void => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      resolvePromise(result);
    };

    try {
      child = fork(childEntry, [], {
        cwd: workDir,
        env,
        execArgv,
        stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
        serialization: 'json',
        detached: true,
      });
    } catch (error: unknown) {
      finish({
        ok: false,
        issues: [
          errorIssue(CLAY_CODES.sandboxUnavailable, 'sandbox', `沙箱子进程启动失败：${error instanceof Error ? error.message : String(error)}`),
        ],
        mode,
        durationMs: Date.now() - startedAt,
        childEntry,
      });
      return;
    }

    child.stderr?.on('data', (chunk: Buffer | string) => {
      stderr += chunk.toString();
      if (stderr.length > 8_000) {
        stderr = stderr.slice(-8_000);
      }
    });
    child.on('message', (message: unknown) => {
      const response = message as Partial<ChildResponse> | null;
      if (response === null || typeof response !== 'object' || response.id !== requestId) {
        return;
      }
      if (response.ok === true && typeof response.irJson === 'string') {
        const irBytes = utf8Bytes(response.irJson);
        if (irBytes > CLAY_LIMITS.maxIrBytes) {
          finish({
            ok: false,
            issues: [
              errorIssue(CLAY_CODES.irTooLarge, 'root', `IR canonical JSON ${irBytes} 字节超过 ${CLAY_LIMITS.maxIrBytes} 字节（256KB）`, {
                hint: '减少部件/段数，或拆分模型',
              }),
            ],
            mode,
            durationMs: Date.now() - startedAt,
            childEntry,
          });
          return;
        }
        finish({
          ok: true,
          irJson: response.irJson,
          issues: [],
          mode,
          durationMs: Date.now() - startedAt,
          childEntry,
        });
        return;
      }
      const messageText = typeof response.message === 'string' ? response.message : '沙箱求值失败';
      const codeByKind: Readonly<Record<string, string>> = {
        timeout: CLAY_CODES.evalTimeout,
        empty: CLAY_CODES.evalEmpty,
        eval: CLAY_CODES.evalFailed,
        internal: CLAY_CODES.evalFailed,
      };
      const code: ClayErrorCode =
        typeof response.code === 'string' && response.code.startsWith('CLAY_')
          ? (response.code as ClayErrorCode)
          : ((codeByKind[response.kind ?? 'internal'] ?? CLAY_CODES.evalFailed) as ClayErrorCode);
      finish({
        ok: false,
        issues: [errorIssue(code, 'sandbox', messageText)],
        mode,
        durationMs: typeof response.durationMs === 'number' ? response.durationMs : Date.now() - startedAt,
        childEntry,
      });
    });
    child.on('error', (error: Error) => {
      finish({
        ok: false,
        issues: [errorIssue(CLAY_CODES.evalCrashed, 'sandbox', `沙箱子进程通信失败：${error.message}`)],
        mode,
        durationMs: Date.now() - startedAt,
        childEntry,
      });
    });
    child.on('exit', (code, signal) => {
      if (!settled) {
        finish({
          ok: false,
          issues: [classifyExit({ code, signal, stderr, timedOut })],
          mode,
          durationMs: Date.now() - startedAt,
          childEntry,
        });
      }
    });

    if (input.signal?.aborted === true) {
      onAbort();
      return;
    }
    input.signal?.addEventListener('abort', onAbort, { once: true });
    timer = setTimeout(() => {
      timedOut = true;
      killChildGroup();
    }, hardTimeoutMs);

    try {
      child.send({
        id: requestId,
        js: input.js,
        propsJson: input.propsJson,
        kitRuntimeSource: input.kitRuntimeSource,
        timeoutMs,
      });
    } catch (error: unknown) {
      finish({
        ok: false,
        issues: [
          errorIssue(CLAY_CODES.evalCrashed, 'sandbox', `沙箱请求发送失败：${error instanceof Error ? error.message : String(error)}`),
        ],
        mode,
        durationMs: Date.now() - startedAt,
        childEntry,
      });
    }
  });
}
