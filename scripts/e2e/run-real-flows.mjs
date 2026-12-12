#!/usr/bin/env node
/**
 * 真实分步 E2E 编排：本机真实 API + 真实 Vite（remote API 代理）→ 播种独立账号/通知 →
 * 运行 tests/e2e/flows/run.mjs（单浏览器、串行）→ 停止服务 → 可选清理账号。
 *
 * 用法（仓库根目录）：
 *   node scripts/e2e/run-real-flows.mjs
 *   node scripts/e2e/run-real-flows.mjs --devices iphone,pc --mode full
 *   node scripts/e2e/run-real-flows.mjs --account-env C:\Data\Code\secrets\e2e-flows.dev.env --keep-account
 *   node scripts/e2e/run-real-flows.mjs --json docs/progress/e2e-real-flows-results.json
 *
 * 前置（不自动构建业务代码）：
 *   - 已执行 `pnpm run build`（apps/api/dist、各 packages 的 dist 为当前源码构建）；
 *   - 数据库已迁移，`db.env` 提供 DATABASE_URL（仓库外，默认 C:\Data\Code\secrets\db.env）；
 *   - 不使用 dev-preview mock：Vite 以 VITE_USE_REMOTE_API=1 指向真实 API。
 *
 * 密钥：账号密码在进程内存生成或从仓库外 env 文件读取，不打印、不写仓库。
 */

import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { cp, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const DEFAULT_DB_ENV = 'C:\\Data\\Code\\secrets\\db.env';
const DEFAULT_AI_ENV = 'C:\\Data\\Code\\secrets\\guiwei-ai.env';
const DEFAULT_API_PORT = 3110;
const DEFAULT_WEB_PORT = 5197;

function parseArgs(argv) {
  const args = {
    dbEnv: process.env.GUIWEI_E2E_DB_ENV ?? DEFAULT_DB_ENV,
    aiEnv: process.env.GUIWEI_AI_ENV ?? DEFAULT_AI_ENV,
    noAi: false,
    accountEnv: process.env.GUIWEI_E2E_ACCOUNT_ENV ?? null,
    apiPort: DEFAULT_API_PORT,
    webPort: DEFAULT_WEB_PORT,
    devices: 'iphone,pc,iphone-large,ipad-portrait,ipad-landscape',
    mode: 'mixed',
    journeys: null,
    json: null,
    keepAccount: false,
    seedNotification: true,
    webMode: 'dev',
    skipBuild: false,
    distDir: null,
    flowTimeoutMs: Number(process.env.GUIWEI_E2E_FLOW_TIMEOUT_MS ?? 45 * 60 * 1000),
    audit: false,
    deepAudit: false,
    typography: false,
    modelVerify: false,
    dialogVerify: false,
    stepperVerify: false,
    finalBaseline: false,
    help: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    const next = () => {
      const value = argv[index + 1];
      index += 1;
      if (!value) throw new Error(`${flag} 需要参数`);
      return value;
    };
    switch (flag) {
      case '--db-env':
        args.dbEnv = next();
        break;
      case '--ai-env':
        args.aiEnv = next();
        break;
      case '--no-ai':
        args.noAi = true;
        break;
      case '--account-env':
        args.accountEnv = next();
        break;
      case '--api-port':
        args.apiPort = Number(next());
        break;
      case '--web-port':
        args.webPort = Number(next());
        break;
      case '--devices':
        args.devices = next();
        break;
      case '--mode':
        args.mode = next();
        break;
      case '--journeys':
        args.journeys = next();
        break;
      case '--json':
        args.json = next();
        break;
      case '--keep-account':
        args.keepAccount = true;
        break;
      case '--web-mode':
        args.webMode = next();
        break;
      case '--skip-build':
        args.skipBuild = true;
        break;
      case '--dist-dir':
        args.distDir = next();
        break;
      case '--flow-timeout-ms':
        args.flowTimeoutMs = Number(next());
        break;
      case '--audit':
        args.audit = true;
        break;
      case '--deep-audit':
        args.deepAudit = true;
        break;
      case '--typography':
        args.typography = true;
        break;
      case '--model-verify':
        args.modelVerify = true;
        break;
      case '--dialog-verify':
        args.dialogVerify = true;
        break;
      case '--stepper-verify':
        args.stepperVerify = true;
        break;
      case '--final-baseline':
        args.finalBaseline = true;
        break;
      case '--no-notification':
        args.seedNotification = false;
        break;
      case '--help':
      case '-h':
        args.help = true;
        break;
      default:
        throw new Error(`未知参数：${flag}`);
    }
  }
  return args;
}

function printHelp() {
  console.log(
    [
      '用法：node scripts/e2e/run-real-flows.mjs [选项]',
      '',
      '  --db-env <path>        仓库外数据库 env（默认 C:\\Data\\Code\\secrets\\db.env）',
      '  --ai-env <path>        仓库外 AI 密钥 env（默认 C:\\Data\\Code\\secrets\\guiwei-ai.env）',
      '  --no-ai                显式关闭 AI（仅用于失败路径诊断，不作为验收通过）',
      '  --account-env <path>   复用已有测试账号的 env（含 GUIWEI_E2E_LOGIN_ID/PASSWORD）',
      '  --api-port <port>      真实 API 端口（默认 3110）',
      '  --web-port <port>      Vite dev 端口（默认 5197）',
      '  --devices <list>       设备档（默认 5 档）',
      '  --mode <mixed|full|key> 默认 mixed',
      '  --journeys <list>      只跑指定旅程',
      '  --json <path>          flows 结果 JSON 路径',
      '  --flow-timeout-ms <ms> 单次 flows 子进程总超时（默认 45 分钟；超时即失败并输出诊断）',
      '  --audit                flows 通过后，用同一真实环境/账号执行全量 UI 状态截图审计',
      '  --deep-audit           额外执行后台+客户端逐页/逐按钮深度截图审计（task-204）',
      '  --typography           额外执行四端全页面字体/控件穷举盘点（task-209）',
      '  --model-verify         额外验证后台模型工作室真实 ModelDocument 3D 网格（task-218）',
      '  --dialog-verify        额外验证模型弹窗 3D/PNG/编辑与数量步进器（task-221）',
      '  --stepper-verify       仅验证 /add 数量步进器点击回归（task-221，先跑）',
      '  --final-baseline       采集四端字体基线与物品 Dialog/控件回归（task-225 基线）',
      '  --keep-account         结束后保留测试账号与数据',
      '  --no-notification      不播种通知夹具',
      '  --help                 显示帮助',
      '',
      '未提供 --account-env 时：生成随机账号并播种，结束后默认清理。',
    ].join('\n'),
  );
}

/** 解析 KEY=VALUE env 文件；不打印值。 */
function readEnvFile(filePath) {
  if (!existsSync(filePath)) throw new Error(`env 文件不存在：${filePath}`);
  const entries = new Map();
  for (const line of readFileSync(filePath, 'utf8').replace(/^\uFEFF/u, '').split(/\r?\n/u)) {
    const trimmed = line.trim();
    if (trimmed.length === 0 || trimmed.startsWith('#')) continue;
    const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/u.exec(trimmed);
    if (!match) continue;
    let value = match[2].trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    } else {
      const comment = value.indexOf(' #');
      if (comment >= 0) value = value.slice(0, comment).trim();
    }
    entries.set(match[1], value);
  }
  return entries;
}

function runNode(script, env, timeoutMs = 60_000) {
  const result = spawnSync(process.execPath, [script], {
    cwd: REPO_ROOT,
    env,
    encoding: 'utf8',
    timeout: timeoutMs,
  });
  if (result.status !== 0) {
    throw new Error(`脚本失败：${script}\n${result.stderr || result.stdout || ''}`);
  }
  return result.stdout.trim();
}

function sleep(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function fetchStatus(url, timeoutMs = 1_500) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    return response.status;
  } catch {
    return null;
  }
}

async function waitForHttp(url, { timeoutMs = 90_000, label }) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const status = await fetchStatus(url);
    if (status !== null && status < 500) return;
    await sleep(500);
  }
  throw new Error(`等待 ${label} 就绪超时：${url}`);
}

function pnpmCommand(args) {
  if (process.platform === 'win32') {
    return { command: process.env.ComSpec ?? 'cmd.exe', args: ['/d', '/s', '/c', `pnpm ${args.join(' ')}`] };
  }
  return { command: 'pnpm', args };
}

function startProcess(label, command, args, env) {
  const child = spawn(command, args, {
    cwd: REPO_ROOT,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const lines = [];
  const push = (chunk) => {
    for (const line of chunk.toString('utf8').split(/\r?\n/u)) {
      if (line.trim().length === 0) continue;
      lines.push(line.trimEnd());
    }
    while (lines.length > 60) lines.shift();
  };
  child.stdout?.on('data', push);
  child.stderr?.on('data', push);
  console.log(`[real-flows] 启动 ${label}（pid=${child.pid}）`);
  return {
    label,
    child,
    tail: () => lines.join('\n'),
    async stop() {
      if (child.exitCode !== null) return;
      if (process.platform === 'win32') {
        spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
      } else {
        child.kill('SIGTERM');
      }
      await Promise.race([
        new Promise((resolve) => child.once('exit', resolve)),
        sleep(5_000),
      ]);
      console.log(`[real-flows] 已停止 ${label}`);
    },
  };
}

function generateLoginId(stamp) {
  return `e2e-flows-${stamp}`;
}

function generatePassword() {
  // 32 位随机密码，仅进程内与子进程环境使用；不打印。
  return randomBytes(24).toString('base64url');
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    printHelp();
    return 0;
  }
  if (!['dev', 'preview'].includes(args.webMode)) {
    throw new Error(`--web-mode 只支持 dev / preview，实际为 ${args.webMode}`);
  }
  const dbEnvPath = path.resolve(args.dbEnv);
  const dbEnv = readEnvFile(dbEnvPath);
  const databaseUrl = dbEnv.get('DATABASE_URL');
  if (!databaseUrl) throw new Error(`db env 缺少 DATABASE_URL：${dbEnvPath}`);

  /** AI 运行时配置：从仓库外 env 读取密钥，仅在进程环境使用，不打印值。 */
  let aiEnvVars = {};
  if (!args.noAi) {
    const aiEnvPath = path.resolve(args.aiEnv);
    const aiEnv = readEnvFile(aiEnvPath);
    const apiKey =
      aiEnv.get('AI_PRIMARY_API_KEY') ??
      aiEnv.get('AI_API_KEY') ??
      aiEnv.get('AI_DEEPSEEK_API_KEY');
    if (!apiKey) throw new Error(`AI env 缺少主 Provider 密钥（AI_PRIMARY_API_KEY/AI_API_KEY/AI_DEEPSEEK_API_KEY）：${aiEnvPath}`);
    aiEnvVars = {
      AI_ENABLED: 'true',
      AI_PROVIDER_PRIMARY: aiEnv.get('AI_PROVIDER_PRIMARY') ?? 'deepseek',
      AI_PROVIDER_FALLBACK: aiEnv.get('AI_PROVIDER_FALLBACK') ?? 'mimo',
      AI_BASE_URL: aiEnv.get('AI_BASE_URL') ?? 'https://api.deepseek.com',
      AI_PRIMARY_API_KEY: apiKey,
      AI_MODEL_CHAT: aiEnv.get('AI_MODEL_CHAT') ?? 'deepseek-chat',
      AI_MODEL_VISION: aiEnv.get('AI_MODEL_VISION') ?? 'deepseek-flash',
      AI_MODEL_PRICE_INPUT_MICROS_PER_MILLION_TOKENS: aiEnv.get('AI_MODEL_PRICE_INPUT_MICROS_PER_MILLION_TOKENS') ?? '280000',
      AI_MODEL_PRICE_OUTPUT_MICROS_PER_MILLION_TOKENS: aiEnv.get('AI_MODEL_PRICE_OUTPUT_MICROS_PER_MILLION_TOKENS') ?? '420000',
      AI_MODEL_PRICE_IMAGE_MICROS: aiEnv.get('AI_MODEL_PRICE_IMAGE_MICROS') ?? '0',
    };
    console.log('[real-flows] AI 已启用（真实 Provider；密钥不落盘/不打印）');
  } else {
    console.log('[real-flows] 警告：--no-ai 仅用于失败路径诊断，AI 旅程不会被当作验收通过');
  }

  let account;
  let freshAccount = false;
  if (args.accountEnv) {
    const accountEnv = readEnvFile(path.resolve(args.accountEnv));
    const loginId = accountEnv.get('GUIWEI_E2E_LOGIN_ID') ?? accountEnv.get('GUIWEI_SEED_LOGIN_ID');
    const password = accountEnv.get('GUIWEI_E2E_PASSWORD') ?? accountEnv.get('GUIWEI_SEED_PASSWORD');
    if (!loginId || !password) throw new Error(`account env 缺少 GUIWEI_E2E_LOGIN_ID/PASSWORD：${args.accountEnv}`);
    account = { loginId, password, displayName: accountEnv.get('GUIWEI_E2E_DISPLAY_NAME') ?? 'QA 真实链路' };
  } else {
    const stamp = new Date().toISOString().replace(/\D/gu, '').slice(2, 16);
    account = { loginId: generateLoginId(stamp), password: generatePassword(), displayName: 'E2E 真实链路' };
    freshAccount = true;
  }

  const baseEnv = { ...process.env, ...Object.fromEntries(dbEnv), ...aiEnvVars };
  console.log('===== 真实分步 E2E 编排 =====');
  console.log(`API：http://127.0.0.1:${args.apiPort}`);
  console.log(`Web：http://127.0.0.1:${args.webPort}（${args.webMode}）`);
  console.log(`账号：${account.loginId}（${freshAccount ? '本次新播种' : '复用仓库外账号'}）`);

  if (freshAccount) {
    const output = runNode('tests/e2e/fixtures/seed-real-api-account.mjs', {
      ...baseEnv,
      GUIWEI_SEED_LOGIN_ID: account.loginId,
      GUIWEI_SEED_PASSWORD: account.password,
      GUIWEI_SEED_DISPLAY_NAME: account.displayName,
    });
    console.log(`[real-flows] 测试账号已播种：${output}`);
  }

  const notificationTitle = process.env.GUIWEI_E2E_NOTIFICATION_TITLE ?? `E2E 真实链路通知-${Date.now().toString(36)}`;
  if (args.seedNotification) {
    const output = runNode('tests/e2e/fixtures/seed-real-api-notification.mjs', {
      ...baseEnv,
      GUIWEI_SEED_LOGIN_ID: account.loginId,
      GUIWEI_SEED_NOTIFICATION_TITLE: notificationTitle,
      GUIWEI_SEED_NOTIFICATION_DEVICES: args.devices,
    });
    console.log(`[real-flows] 通知夹具已写入：${output}`);
  }

  const apiOrigin = `http://127.0.0.1:${args.apiPort}`;
  const webOrigin = `http://127.0.0.1:${args.webPort}`;
  const mediaRoot = path.join(process.env.TEMP ?? '/tmp', 'guiwei-e2e-media');
  await mkdir(mediaRoot, { recursive: true });

  const processes = [];
  let exitCode = 1;
  try {
    if ((await fetchStatus(`${apiOrigin}/healthz`)) === null) {
      processes.push(
        startProcess('真实 API', process.execPath, ['apps/api/dist/server.js'], {
          ...baseEnv,
          NODE_ENV: 'development',
          API_HOST: '127.0.0.1',
          API_PORT: String(args.apiPort),
          PUBLIC_ORIGIN: webOrigin,
          MEDIA_ROOT: mediaRoot,
          AI_ENABLED: args.noAi ? 'false' : 'true',
          ...aiEnvVars,
          LOG_LEVEL: 'warn',
        }),
      );
    } else {
      console.log('[real-flows] 复用已在运行的 API');
    }
    await waitForHttp(`${apiOrigin}/healthz`, { label: 'API /healthz', timeoutMs: 60_000 });
    const ready = await fetchStatus(`${apiOrigin}/readyz`);
    if (ready !== 200) throw new Error(`API /readyz=${ready}；请检查数据库迁移与 MEDIA_ROOT`);
    console.log('[real-flows] API 就绪（healthz/readyz 200）');

    if ((await fetchStatus(`${webOrigin}/`)) === null) {
      if (args.webMode === 'preview') {
        if (!args.skipBuild) {
          console.log('[real-flows] 构建生产 bundle（冻结源码，避免并行修改影响 E2E）…');
          const { command, args: buildArgs } = pnpmCommand(['--dir', 'apps/web', 'run', 'build']);
          const build = spawnSync(command, buildArgs, {
            cwd: REPO_ROOT,
            env: { ...process.env, BROWSER: 'none' },
            stdio: ['ignore', 'pipe', 'pipe'],
            encoding: 'utf8',
            timeout: 300_000,
          });
          if (build.status !== 0) {
            throw new Error(`生产构建失败（退出码 ${build.status}）：\n${build.stdout ?? ''}\n${build.stderr ?? ''}`);
          }
          console.log('[real-flows] 生产构建完成');
        } else {
          console.log('[real-flows] 警告：--skip-build 复用现有 dist（仅诊断；正式验收不得使用）');
        }
        const frozenDir = path.join(process.env.TEMP ?? '/tmp', `guiwei-e2e-dist-${Date.now()}`);
        const sourceDist = args.distDir ? path.resolve(args.distDir) : path.join(REPO_ROOT, 'apps', 'web', 'dist');
        await cp(sourceDist, frozenDir, { recursive: true });
        console.log(`[real-flows] 冻结前端产物：${sourceDist} → ${frozenDir}`);
        processes.push(
          startProcess('冻结产物静态预览 + 真实 API', process.execPath, ['scripts/e2e/static-preview-server.mjs'], {
            ...process.env,
            GUIWEI_E2E_DIST_DIR: frozenDir,
            GUIWEI_E2E_PORT: String(args.webPort),
            GUIWEI_E2E_API_ORIGIN: apiOrigin,
            BROWSER: 'none',
          }),
        );
      } else {
        const { command, args: pnpmArgs } = pnpmCommand([
          '--dir',
          'apps/web',
          'exec',
          'vite',
          '--host',
          '127.0.0.1',
          '--port',
          String(args.webPort),
          '--strictPort',
        ]);
        processes.push(
          startProcess('Vite dev（remote API）', command, pnpmArgs, {
            ...process.env,
            VITE_USE_REMOTE_API: '1',
            VITE_API_PROXY_TARGET: apiOrigin,
            BROWSER: 'none',
          }),
        );
      }
    } else {
      console.log('[real-flows] 复用已在运行的 Web');
    }
    await waitForHttp(`${webOrigin}/`, { label: 'Vite dev', timeoutMs: 120_000 });
    const proxyStatus = await fetchStatus(`${webOrigin}/api/v1/auth/session`);
    if (proxyStatus === null) throw new Error('Vite /api 代理不可用');
    console.log(`[real-flows] Web 就绪，/api/v1/auth/session=${proxyStatus}`);

    // 检索索引由真实 worker 消费 `search.index.item`；不启动 worker 时找物会永远空结果。
    // 调度器关闭，避免定时提醒扫描在测试窗口内制造随机数据；任务执行仍是真实 worker 路径。
    processes.push(
      startProcess('真实 Worker（检索索引）', process.execPath, ['apps/worker/dist/main.js'], {
        ...baseEnv,
        NODE_ENV: 'development',
        PUBLIC_ORIGIN: webOrigin,
        AI_ENABLED: args.noAi ? 'false' : 'true',
        ...aiEnvVars,
        WORKER_CONCURRENCY: '1',
        WORKER_SCHEDULERS_ENABLED: 'false',
        MEDIA_ROOT: mediaRoot,
        LOG_LEVEL: 'warn',
      }),
    );
    await sleep(1_000);

    const flowArgs = [
      'tests/e2e/flows/run.mjs',
      '--base-url',
      webOrigin,
      '--devices',
      args.devices,
      '--mode',
      args.mode,
    ];
    if (args.journeys) flowArgs.push('--journeys', args.journeys);
    if (args.json) flowArgs.push('--json', args.json);
    const flow = spawnSync(process.execPath, flowArgs, {
      cwd: REPO_ROOT,
      stdio: 'inherit',
      timeout: args.flowTimeoutMs,
      env: {
        ...process.env,
        GUIWEI_E2E_LOGIN_ID: account.loginId,
        GUIWEI_E2E_PASSWORD: account.password,
        GUIWEI_E2E_DISPLAY_NAME: account.displayName,
        GUIWEI_E2E_NOTIFICATION_TITLE: notificationTitle,
      },
    });
    if (flow.error?.code === 'ETIMEDOUT') {
      throw new Error(`flows 子进程超过 ${args.flowTimeoutMs}ms 未结束，已终止（浏览器挂起保护）`);
    }
    exitCode = flow.status ?? 1;

    if (args.audit) {
      if (exitCode !== 0) {
        console.warn('\n[real-flows] flows 未全通过；仍继续执行 UI 审计（诊断当前工作区真实状态；审计结果单独判定）…');
      }
      console.log('\n[real-flows] 执行全量 UI 状态截图审计…');
      const audit = spawnSync(process.execPath, ['scripts/ui-full-audit.mjs'], {
        cwd: REPO_ROOT,
        stdio: 'inherit',
        timeout: args.flowTimeoutMs,
        env: {
          ...process.env,
          GUIWEI_AUDIT_BASE_URL: webOrigin,
          GUIWEI_E2E_LOGIN_ID: account.loginId,
          GUIWEI_E2E_PASSWORD: account.password,
        },
      });
      if (audit.error?.code === 'ETIMEDOUT') {
        throw new Error(`UI 审计子进程超过 ${args.flowTimeoutMs}ms 未结束，已终止`);
      }
      exitCode = audit.status ?? 1;
    }

    if (args.deepAudit) {
      if (exitCode !== 0) {
        console.warn('\n[real-flows] flows 未全通过；继续执行后台+客户端深度审计（诊断用）…');
      }
      console.log('\n[real-flows] 执行后台+客户端逐页/逐按钮深度审计…');
      const deepAudit = spawnSync(process.execPath, ['scripts/admin-client-ui-audit.mjs'], {
        cwd: REPO_ROOT,
        stdio: 'inherit',
        timeout: args.flowTimeoutMs,
        env: {
          ...process.env,
          GUIWEI_AUDIT_BASE_URL: webOrigin,
          GUIWEI_E2E_LOGIN_ID: account.loginId,
          GUIWEI_E2E_PASSWORD: account.password,
        },
      });
      exitCode = deepAudit.status ?? 1;
    }

    if (args.typography) {
      console.log('\n[real-flows] 执行四端字体/控件穷举盘点…');
      const typography = spawnSync(process.execPath, ['scripts/typography-inventory.mjs'], {
        cwd: REPO_ROOT,
        stdio: 'inherit',
        timeout: args.flowTimeoutMs,
        env: {
          ...process.env,
          GUIWEI_AUDIT_BASE_URL: webOrigin,
          GUIWEI_E2E_LOGIN_ID: account.loginId,
          GUIWEI_E2E_PASSWORD: account.password,
        },
      });
      exitCode = typography.status ?? 1;
    }

    if (args.modelVerify) {
      console.log('\n[real-flows] 执行模型工作室 3D 真实验证…');
      const modelVerify = spawnSync(process.execPath, ['scripts/model-studio-3d-verify.mjs'], {
        cwd: REPO_ROOT,
        stdio: 'inherit',
        timeout: args.flowTimeoutMs,
        env: {
          ...process.env,
          GUIWEI_AUDIT_BASE_URL: webOrigin,
          GUIWEI_E2E_LOGIN_ID: account.loginId,
          GUIWEI_E2E_PASSWORD: account.password,
        },
      });
      exitCode = modelVerify.status ?? 1;
    }

    if (args.dialogVerify) {
      console.log('\n[real-flows] 执行模型弹窗 3D/PNG/编辑与步进器回归验证…');
      const dialogVerify = spawnSync(process.execPath, ['scripts/model-studio-dialog-verify.mjs'], {
        cwd: REPO_ROOT,
        stdio: 'inherit',
        timeout: args.flowTimeoutMs,
        env: {
          ...process.env,
          GUIWEI_AUDIT_BASE_URL: webOrigin,
          GUIWEI_E2E_LOGIN_ID: account.loginId,
          GUIWEI_E2E_PASSWORD: account.password,
        },
      });
      exitCode = dialogVerify.status ?? 1;
    }

    if (args.stepperVerify) {
      console.log('\n[real-flows] 仅执行数量步进器回归验证…');
      const stepperVerify = spawnSync(process.execPath, ['scripts/model-studio-dialog-verify.mjs', '--stepper-only'], {
        cwd: REPO_ROOT,
        stdio: 'inherit',
        timeout: args.flowTimeoutMs,
        env: {
          ...process.env,
          GUIWEI_AUDIT_BASE_URL: webOrigin,
          GUIWEI_E2E_LOGIN_ID: account.loginId,
          GUIWEI_E2E_PASSWORD: account.password,
        },
      });
      exitCode = stepperVerify.status ?? 1;
    }

    if (args.finalBaseline) {
      console.log('\n[real-flows] 采集最终 UI 字体基线与控件回归…');
      const baseline = spawnSync(process.execPath, ['scripts/final-ui-baseline.mjs'], {
        cwd: REPO_ROOT,
        stdio: 'inherit',
        timeout: args.flowTimeoutMs,
        env: {
          ...process.env,
          GUIWEI_AUDIT_BASE_URL: webOrigin,
          GUIWEI_E2E_LOGIN_ID: account.loginId,
          GUIWEI_E2E_PASSWORD: account.password,
        },
      });
      exitCode = baseline.status ?? 1;
    }
  } catch (error) {
    console.error(`[real-flows] 失败：${error?.stack ?? error}`);
    for (const processHandle of processes) {
      console.error(`----- ${processHandle.label} 输出尾部 -----\n${processHandle.tail()}`);
    }
    exitCode = 1;
  } finally {
    for (const processHandle of [...processes].reverse()) {
      await processHandle.stop().catch((error) => console.error(`[real-flows] 停止失败：${error?.message ?? error}`));
    }
    if (freshAccount && !args.keepAccount) {
      try {
        const output = runNode('tests/e2e/fixtures/cleanup-real-api-account.mjs', {
          ...baseEnv,
          GUIWEI_SEED_LOGIN_ID: account.loginId,
        });
        console.log(`[real-flows] 已清理测试账号：${output}`);
      } catch (error) {
        console.error(`[real-flows] 清理失败（账号保留）：${error?.message ?? error}`);
      }
    } else {
      console.log('[real-flows] 保留测试账号与数据（--keep-account 或复用账号）');
    }
  }

  console.log(exitCode === 0 ? '===== 真实分步 E2E 通过 =====' : '===== 真实分步 E2E 未通过 =====');
  return exitCode;
}

main()
  .then((code) => process.exit(code))
  .catch((error) => {
    console.error(`[real-flows] 运行失败：${error?.stack ?? error}`);
    process.exit(1);
  });
