#!/usr/bin/env node
/**
 * 全 AI 模块真实供应商端到端验收（task-156）。
 *
 * 流程：读取仓库外 db/ai secrets → 播种独立测试账号 → 本机启动真实 API（DeepSeek 主 Provider）、
 * 检索索引 worker、Vite dev（remote API）与故障注入 API → 真实识别/找物/用量/配额/缓存/降级断言
 * → iPhone + PC 浏览器截图断言 → 模型生成运行时链路取证 → 清理测试账号与进程 → JSON 证据落盘。
 *
 * 前置（不自动构建）：
 * - `pnpm -w build` 已用当前源码生成 apps 与 packages 各包的 dist；
 * - 开发库经 `scripts/dev/db-tunnel.ps1` 映射到 127.0.0.1:5432；
 * - 仓库外 `C:\Data\Code\secrets\db.env`（DATABASE_URL）与 `guiwei-ai.env`（AI_DEEPSEEK_API_KEY 等）。
 *
 * 用法：
 *   node scripts/e2e/ai-real-e2e.mjs
 *   node scripts/e2e/ai-real-e2e.mjs --no-ui
 *   node scripts/e2e/ai-real-e2e.mjs --keep-data --json docs/progress/shots/ai-real-e2e/results.json
 *
 * 安全：密钥只从仓库外文件读入子进程环境，不打印、不写仓库；测试账号密码仅进程内使用。
 */
import { randomBytes } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { AiApiClient, Checker, connectDatabase, enableFamilyAi } from './lib/ai-real-api.mjs';
import { runApiCapabilityChecks } from './lib/ai-real-capabilities.mjs';
import { runUiChecks } from './lib/ai-real-ui.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const DEFAULT_DB_ENV = 'C:\\Data\\Code\\secrets\\db.env';
const DEFAULT_AI_ENV = 'C:\\Data\\Code\\secrets\\guiwei-ai.env';
const DEFAULT_JSON = 'docs/progress/shots/ai-real-e2e/ai-real-e2e.json';

function sleep(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

/** 解析命令行参数。 */
function parseArgs(argv) {
  const args = {
    dbEnv: process.env.GUIWEI_E2E_DB_ENV ?? DEFAULT_DB_ENV,
    aiEnv: process.env.GUIWEI_AI_ENV ?? DEFAULT_AI_ENV,
    accountEnv: process.env.GUIWEI_E2E_ACCOUNT_ENV ?? null,
    apiPort: 3111,
    webPort: 5201,
    failurePort: 3112,
    noUi: false,
    keepData: false,
    json: DEFAULT_JSON,
    image: 'tests/e2e/fixtures/ai/flashlight.jpg',
    referenceImage: 'tests/e2e/flows/fixtures/photo.png',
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
      case '--account-env':
        args.accountEnv = next();
        break;
      case '--api-port':
        args.apiPort = Number(next());
        break;
      case '--web-port':
        args.webPort = Number(next());
        break;
      case '--failure-port':
        args.failurePort = Number(next());
        break;
      case '--json':
        args.json = next();
        break;
      case '--image':
        args.image = next();
        break;
      case '--reference-image':
        args.referenceImage = next();
        break;
      case '--no-ui':
        args.noUi = true;
        break;
      case '--keep-data':
        args.keepData = true;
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
      '用法：node scripts/e2e/ai-real-e2e.mjs [选项]',
      '',
      '  --db-env <path>        仓库外数据库 env（默认 C:\\Data\\Code\\secrets\\db.env）',
      '  --ai-env <path>        仓库外 AI 密钥 env（默认 C:\\Data\\Code\\secrets\\guiwei-ai.env）',
      '  --account-env <path>   复用已有测试账号（含 GUIWEI_E2E_LOGIN_ID/PASSWORD）',
      '  --api-port <port>      真实 API 端口（默认 3111）',
      '  --web-port <port>      Vite dev 端口（默认 5201）',
      '  --failure-port <port>  故障注入 API 端口（无效模型名，验证真实 Provider 失败）',
      '  --image <path>         识别用真实图片（默认 tests/e2e/fixtures/ai/flashlight.jpg）',
      '  --reference-image <path> 模型生成参考图（默认 tests/e2e/flows/fixtures/photo.png）',
      '  --no-ui                只跑 API 能力验收（不启动浏览器）',
      '  --keep-data            保留测试账号与数据（默认清理）',
      '  --json <path>          结果 JSON 路径（默认 docs/progress/shots/ai-real-e2e/ai-real-e2e.json）',
      '  --help                 显示帮助',
    ].join('\n'),
  );
}

/** 读取 KEY=VALUE env 文件（不打印值）。 */
function readEnvFile(filePath) {
  if (!existsSync(filePath)) throw new Error(`env 文件不存在：${filePath}`);
  const entries = new Map();
  for (const line of readFileSync(filePath, 'utf8').split(/\r?\n/u)) {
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

/** 选择可用端口；被占用时向上顺延。 */
async function pickPort(preferred) {
  for (let port = preferred; port < preferred + 40; port += 1) {
    const free = await new Promise((resolve) => {
      const server = net.createServer();
      server.once('error', () => resolve(false));
      server.once('listening', () => server.close(() => resolve(true)));
      server.listen(port, '127.0.0.1');
    });
    if (free) return port;
  }
  throw new Error(`从 ${preferred} 起找不到可用端口`);
}

/** 等待 HTTP 端点就绪（<500 视为就绪）。 */
async function waitForHttp(url, { timeoutMs = 120_000, label }) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(2_000) });
      if (response.status < 500) return;
    } catch {
      // 服务尚未监听，继续等待。
    }
    await sleep(400);
  }
  throw new Error(`等待 ${label} 就绪超时：${url}`);
}

/** 启动子进程并保留最近日志，失败时输出尾部。 */
function startProcess(label, command, args, env) {
  const child = spawn(command, args, { cwd: REPO_ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
  const lines = [];
  const push = (chunk) => {
    for (const line of chunk.toString('utf8').split(/\r?\n/u)) {
      if (line.trim().length > 0) lines.push(line.trimEnd());
    }
    while (lines.length > 80) lines.shift();
  };
  child.stdout?.on('data', push);
  child.stderr?.on('data', push);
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
      await Promise.race([new Promise((resolve) => child.once('exit', resolve)), sleep(5_000)]);
    },
  };
}

function pnpmVite(port) {
  const command = process.env.ComSpec ?? 'cmd.exe';
  return {
    command,
    args: ['/d', '/s', '/c', `pnpm --dir apps/web exec vite --host 127.0.0.1 --port ${port} --strictPort`],
  };
}

/** 测试账号：新建或复用仓库外账号。 */
function resolveAccount(args) {
  if (args.accountEnv !== null) {
    const env = readEnvFile(path.resolve(args.accountEnv));
    const loginId = env.get('GUIWEI_E2E_LOGIN_ID') ?? env.get('GUIWEI_SEED_LOGIN_ID');
    const password = env.get('GUIWEI_E2E_PASSWORD') ?? env.get('GUIWEI_SEED_PASSWORD');
    if (!loginId || !password) throw new Error(`账号 env 缺少 GUIWEI_E2E_LOGIN_ID/PASSWORD：${args.accountEnv}`);
    return { loginId, password, reused: true, displayName: 'AI 真实 E2E（复用）' };
  }
  const stamp = new Date().toISOString().replace(/\D/gu, '').slice(2, 16);
  return {
    loginId: `ai-e2e-${stamp}`,
    password: randomBytes(24).toString('base64url'),
    reused: false,
    displayName: 'AI 真实 E2E',
  };
}

/** 运行 fixture 脚本并返回 stdout 最后一行 JSON。 */
function runFixture(script, env) {
  const result = spawnSync(process.execPath, [script], {
    cwd: REPO_ROOT,
    env: { ...process.env, ...env },
    encoding: 'utf8',
    timeout: 60_000,
  });
  if (result.status !== 0) {
    throw new Error(`fixture 失败：${script}\n${result.stderr || result.stdout || ''}`);
  }
  const lastLine = result.stdout.trim().split(/\r?\n/u).at(-1) ?? '';
  return JSON.parse(lastLine);
}

/** 读取 fixture 图片（不存在时明确失败，不静默跳过）。 */
async function loadFixtureImage(filePath) {
  const absolute = path.resolve(REPO_ROOT, filePath);
  if (!existsSync(absolute)) throw new Error(`图片不存在：${absolute}`);
  return { bytes: await readFile(absolute), absolute };
}

/**
 * 主流程。
 */
async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    printHelp();
    return 0;
  }
  const startedAt = new Date().toISOString();
  const dbEnv = readEnvFile(path.resolve(args.dbEnv));
  const databaseUrl = dbEnv.get('DATABASE_URL');
  if (!databaseUrl) throw new Error(`db env 缺少 DATABASE_URL：${args.dbEnv}`);
  const aiEnv = readEnvFile(path.resolve(args.aiEnv));
  const apiKey =
    aiEnv.get('AI_PRIMARY_API_KEY') ?? aiEnv.get('AI_API_KEY') ?? aiEnv.get('AI_DEEPSEEK_API_KEY') ?? null;
  if (apiKey === null || apiKey.length === 0) {
    throw new Error(`AI env 缺少主 Provider 密钥（AI_PRIMARY_API_KEY/AI_API_KEY/AI_DEEPSEEK_API_KEY）：${args.aiEnv}`);
  }
  const aiBaseUrl = aiEnv.get('AI_BASE_URL') ?? 'https://api.deepseek.com';
  const chatModel = aiEnv.get('AI_MODEL_CHAT') ?? 'deepseek-chat';
  const visionModel = aiEnv.get('AI_MODEL_VISION') ?? 'deepseek-flash';

  const apiPort = await pickPort(args.apiPort);
  const failurePort = await pickPort(Math.max(args.failurePort, apiPort + 1));
  const webPort = await pickPort(args.webPort);
  const apiOrigin = `http://127.0.0.1:${apiPort}`;
  const failureOrigin = `http://127.0.0.1:${failurePort}`;
  const webOrigin = `http://127.0.0.1:${webPort}`;
  const mediaRoot = path.join(process.env.TEMP ?? '/tmp', 'guiwei-ai-e2e', `media-${Date.now().toString(36)}`);
  await mkdir(mediaRoot, { recursive: true });

  const account = resolveAccount(args);
  const stamp = new Date().toISOString().replace(/\D/gu, '').slice(2, 14);
  console.log('===== 全 AI 模块真实供应商 E2E =====');
  console.log(`API：${apiOrigin}`);
  console.log(`故障注入 API：${failureOrigin}`);
  console.log(`Web：${webOrigin}`);
  console.log(`账号：${account.loginId}（${account.reused ? '复用' : '本次新播种'}）`);

  if (!account.reused) {
    const seeded = runFixture('tests/e2e/fixtures/seed-real-api-account.mjs', {
      DATABASE_URL: databaseUrl,
      GUIWEI_SEED_LOGIN_ID: account.loginId,
      GUIWEI_SEED_PASSWORD: account.password,
      GUIWEI_SEED_DISPLAY_NAME: account.displayName,
    });
    account.userId = seeded.userId;
    account.familyId = seeded.familyId;
    console.log(`[ai-real-e2e] 测试账号已播种：userId=${seeded.userId} familyId=${seeded.familyId}`);
  } else {
    const db = await connectDatabase(databaseUrl);
    try {
      const owner = await db.query(
        `SELECT u.id AS user_id, m.family_id
           FROM users u
           JOIN family_members m ON m.user_id = u.id AND m.role = 'owner'
          WHERE u.login_id = $1
          LIMIT 1`,
        [account.loginId],
      );
      if (owner.rows[0] === undefined) throw new Error('复用账号不存在或没有 owner 家庭');
      account.userId = owner.rows[0].user_id;
      account.familyId = owner.rows[0].family_id;
    } finally {
      await db.end();
    }
  }

  const db = await connectDatabase(databaseUrl);
  await enableFamilyAi(db, account.familyId);

  const baseAiEnv = {
    AI_ENABLED: 'true',
    AI_PROVIDER_PRIMARY: 'deepseek',
    AI_PROVIDER_FALLBACK: 'mimo',
    AI_BASE_URL: aiBaseUrl,
    AI_PRIMARY_API_KEY: apiKey,
    AI_MODEL_CHAT: chatModel,
    AI_MODEL_VISION: visionModel,
    AI_MODEL_PRICE_INPUT_MICROS_PER_MILLION_TOKENS: '280000',
    AI_MODEL_PRICE_OUTPUT_MICROS_PER_MILLION_TOKENS: '420000',
    AI_MODEL_PRICE_IMAGE_MICROS: '0',
  };
  const commonEnv = {
    ...process.env,
    DATABASE_URL: databaseUrl,
    NODE_ENV: 'development',
    PUBLIC_ORIGIN: webOrigin,
    MEDIA_ROOT: mediaRoot,
    CATALOG_ENABLED: 'false',
    MODEL_GENERATION_ENABLED: 'true',
    LOG_LEVEL: 'info',
  };

  const processes = [];
  let uiEvidence = null;
  let evidence = null;
  const checker = new Checker();
  let exitCode = 0;
  try {
    processes.push(
      startProcess('真实 API', process.execPath, ['apps/api/dist/server.js'], {
        ...commonEnv,
        ...baseAiEnv,
        API_HOST: '127.0.0.1',
        API_PORT: String(apiPort),
      }),
    );
    processes.push(
      startProcess('故障注入 API', process.execPath, ['apps/api/dist/server.js'], {
        ...commonEnv,
        ...baseAiEnv,
        AI_MODEL_CHAT: 'invalid-chat-model',
        AI_MODEL_VISION: 'invalid-vision-model',
        API_HOST: '127.0.0.1',
        API_PORT: String(failurePort),
      }),
    );
    await waitForHttp(`${apiOrigin}/readyz`, { label: '真实 API /readyz' });
    await waitForHttp(`${failureOrigin}/readyz`, { label: '故障注入 API /readyz' });

    // Worker 同时承担检索索引与模型生产 Run；AI 真实开启，才能验证 model.generate 的 AI 路径。
    processes.push(
      startProcess('真实 Worker（索引 + 模型生产）', process.execPath, ['apps/worker/dist/main.js'], {
        ...commonEnv,
        ...baseAiEnv,
        WORKER_CONCURRENCY: '1',
        WORKER_SCHEDULERS_ENABLED: 'false',
        LOG_LEVEL: 'info',
      }),
    );

    const vite = pnpmVite(webPort);
    processes.push(
      startProcess('Vite dev（remote API）', vite.command, vite.args, {
        ...process.env,
        VITE_USE_REMOTE_API: '1',
        VITE_API_PROXY_TARGET: apiOrigin,
        BROWSER: 'none',
      }),
    );
    await waitForHttp(`${webOrigin}/`, { label: 'Vite dev', timeoutMs: 120_000 });

    const client = new AiApiClient(apiOrigin, { prefix: 'ai-e2e-main' });
    const failureClient = new AiApiClient(failureOrigin, { prefix: 'ai-e2e-failure' });
    const login = await client.login(account.loginId, account.password);
    if (login.status !== 200) throw new Error(`真实 API 登录失败：HTTP ${login.status}`);
    const failureLogin = await failureClient.login(account.loginId, account.password);
    if (failureLogin.status !== 200) throw new Error(`故障注入 API 登录失败：HTTP ${failureLogin.status}`);
    const session = await client.request('GET', '/auth/session');
    checker.check('会话：真实会话可用且 AI 三层可用', session.status === 200 && session.body?.features?.aiAvailable === true && session.body?.features?.aiEnabled === true, {
      features: session.body?.features ?? null,
    });

    const itemImage = await loadFixtureImage(args.image);
    const referenceImage = await loadFixtureImage(args.referenceImage);
    evidence = await runApiCapabilityChecks({
      client,
      failureClient,
      db,
      familyId: account.familyId,
      itemImage: itemImage.bytes,
      referenceImage: referenceImage.bytes,
      checker,
      stamp,
    });

    if (!args.noUi) {
      const familyToggle = {
        async disableAi() {
          const family = await client.getFamily();
          const response = await client.patchFamily(
            { settings: { ai: { enabled: false } } },
            family.body?.family?.version,
          );
          if (response.status !== 200) throw new Error(`关闭家庭 AI 失败：HTTP ${response.status}`);
        },
        async enableAi() {
          const family = await client.getFamily();
          const response = await client.patchFamily(
            { settings: { ai: { enabled: true } } },
            family.body?.family?.version,
          );
          if (response.status !== 200) throw new Error(`恢复家庭 AI 失败：HTTP ${response.status}`);
        },
      };
      try {
        uiEvidence = await runUiChecks({
          webBase: webOrigin,
          cookie: client.cookie,
          itemName: '露营手电筒',
          itemId: evidence.setup.item.itemId,
          findQuery: evidence.find.query,
          imagePath: itemImage.absolute,
          checker,
          familyToggle,
        });
      } catch (error) {
        checker.check('UI：端到端执行未抛异常', false, { message: error?.message ?? String(error) });
        uiEvidence = { error: error?.message ?? String(error) };
      }
    } else {
      checker.skip('UI 端到端：按 --no-ui 未运行', '命令行显式跳过；不属于通过');
    }
  } finally {
    for (const processHandle of [...processes].reverse()) {
      await processHandle.stop().catch((error) => console.error(`[ai-real-e2e] 停止 ${processHandle.label} 失败：${error?.message ?? error}`));
    }
    if (uiEvidence === null && !args.noUi) {
      exitCode = 1;
    }
    if (!account.reused && !args.keepData) {
      // 固定删除顺序（码域 code_id 复合外键 RESTRICT，五表 family CASCADE 顺序不保证）：
      // label_prints → code_bindings → codes → label_templates → code_namespaces →
      // items → cabinets → rooms → families → users；整段单事务，失败回滚并置 exitCode=1。
      try {
        await db.query('BEGIN');
        await db.query('DELETE FROM label_prints WHERE family_id = $1', [account.familyId]);
        await db.query('DELETE FROM code_bindings WHERE family_id = $1', [account.familyId]);
        await db.query('DELETE FROM codes WHERE family_id = $1', [account.familyId]);
        await db.query('DELETE FROM label_templates WHERE family_id = $1', [account.familyId]);
        await db.query('DELETE FROM code_namespaces WHERE family_id = $1', [account.familyId]);
        await db.query('DELETE FROM items WHERE family_id = $1', [account.familyId]);
        await db.query('DELETE FROM cabinets WHERE family_id = $1', [account.familyId]);
        await db.query('DELETE FROM rooms WHERE family_id = $1', [account.familyId]);
        await db.query('DELETE FROM families WHERE id = $1', [account.familyId]);
        await db.query('DELETE FROM users WHERE id = $1', [account.userId]);
        await db.query('COMMIT');
        console.log('[ai-real-e2e] 已清理测试家庭/账号（含码域数据；单事务固定顺序）');
      } catch (error) {
        await db.query('ROLLBACK').catch(() => undefined);
        console.error(`[ai-real-e2e] 清理测试账号失败（已回滚，需人工检查）：${error?.message ?? error}`);
        exitCode = 1;
      }
    } else {
      console.log('[ai-real-e2e] 保留测试账号与数据');
    }
    await db.end().catch(() => undefined);
    await rm(mediaRoot, { recursive: true, force: true }).catch(() => undefined);
  }

  if (evidence !== null && uiEvidence !== null) {
    evidence.ui = uiEvidence;
  }
  evidence = evidence ?? { ui: uiEvidence };
  const summary = {
    passed: checker.checks.filter((check) => check.status === 'passed').length,
    failed: checker.failed,
    blocked: checker.blockedCount,
  };
  const report = {
    task: 'task-156',
    title: '全 AI 模块真实供应商端到端验收',
    startedAt,
    finishedAt: new Date().toISOString(),
    environment: {
      apiOrigin,
      failureOrigin,
      webOrigin,
      providerPrimary: 'deepseek',
      chatModel,
      visionModel,
      nodeEnv: 'development',
      uiDevices: args.noUi ? [] : ['iphone', 'pc'],
      imageFixture: args.image,
      referenceFixture: args.referenceImage,
    },
    account: { loginId: account.loginId, familyId: account.familyId, reused: account.reused },
    summary,
    checks: checker.checks,
    evidence,
  };
  const jsonPath = path.resolve(REPO_ROOT, args.json);
  await mkdir(path.dirname(jsonPath), { recursive: true });
  await writeFile(jsonPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  console.log(`[ai-real-e2e] JSON 证据：${path.relative(REPO_ROOT, jsonPath).replace(/\\/gu, '/')}`);
  console.log(`===== 结果：通过 ${summary.passed} / 失败 ${summary.failed} / 阻断 ${summary.blocked} =====`);
  for (const check of checker.checks.filter((entry) => entry.status !== 'passed')) {
    console.log(`  [${check.status}] ${check.name} — ${JSON.stringify(check.detail)}`);
  }
  if (summary.failed > 0) exitCode = 1;
  if (!args.noUi && uiEvidence?.blocked === 'browser-lock-busy') exitCode = 1;
  return exitCode;
}

main()
  .then((code) => process.exit(code))
  .catch((error) => {
    console.error(`[ai-real-e2e] 运行失败：${error?.stack ?? error}`);
    process.exit(1);
  });
