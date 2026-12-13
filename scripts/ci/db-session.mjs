#!/usr/bin/env node
/**
 * `db` profile 的单次运行数据库会话：启动一次性 PostgreSQL、迁移空库、执行后端集成测试并清理。
 *
 * 职责：为一次 `ops test --profile db` 提供隔离的数据库资源：
 * 1. 探测 Docker 与镜像，必要时拉取 `pgvector/pgvector:pg16`；
 * 2. 以唯一容器名与一次性命名数据卷（非项目卷）启动 PostgreSQL，只发布到 `127.0.0.1:5432`；
 * 3. 在空库执行官方迁移运行器（`@guiwei/backend` 的 `applyMigrations`），再做一次幂等复跑；
 * 4. 迁移后执行数据库保证检查：`schema-export --check`（结构快照不得漂移）与
 *    `reconcile.mjs`（7 条不变量（13 个只读 SQL） 必须全 0），任一失败即本次运行失败；
 * 5. 以临时连接串运行 `pnpm -w test:integration`，覆盖迁移、旧 schema 兼容断言与 API/后端集成；
 * 6. 无论成功、失败、超时或信号中断，都删除容器与卷并校验 `docker ps -a`/`docker volume ls` 无残留。
 *
 * 边界：不连接开发库或公网库；不挂载仓库目录或项目持久卷；只使用本次运行的一次性命名卷并在结束时删除；
 * 不修改 compose 项目、迁移或测试断言；不重写测试命令；不输出连接串密码。运行日志即适配器日志，
 * 证据由 `ops test` 归档。
 *
 * 依赖方向：Node 内置模块、仓库已安装的 `@guiwei/backend` 构建产物（`pnpm -w build` 前置）与
 * `pnpm`/`docker` 命令；不导入 `scripts/ci` 的入口或注册表，避免与编排层反向耦合。
 *
 * 关键不变量：
 * - 容器名与卷名由 runId 派生且带 `guiwei.ops-test` 标签；只启动一个实例，不触碰其他容器/卷；
 * - 数据卷落在 Docker 磁盘而不是内存 tmpfs：集成测试会创建/重置大量对象，WAL 需要足够空间；
 * - 宿主端口固定 `127.0.0.1:5432`：测试安全护栏（test-environment）只接受 5432，端口被占用时
 *   以 precondition 失败退出，绝不改连既有数据库；
 * - `DATABASE_URL` / `GUIWEI_TEST_DATABASE_URL` 只指向本次临时库，密码随机生成且不写入日志；
 * - 清理在 `finally` 与信号路径执行；清理失败视为本次运行失败，避免残留容器/卷被忽略；
 * - 数据库保证检查在迁移完成后、集成测试写入前执行：空库结构快照与不变量检查必须全 0，
 *   任一失败即失败，不以跳过检查换取通过；
 * - 任一迁移或测试失败都保留原始退出码语义并原样记录，不以重跑或跳过换取通过。
 */

import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** 仓库根目录：本模块位于 `<repo>/scripts/ci/`。 */
const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url)).replace(/\/$/u, '');

/** 一次性 PostgreSQL 镜像：PostgreSQL 16 + pgvector，覆盖 0011 embedding 迁移的扩展依赖。 */
const POSTGRES_IMAGE = 'pgvector/pgvector:pg16';
/** 数据库名必须包含 `test`，满足测试安全护栏。 */
const DATABASE_NAME = 'guiwei_test';
/** 数据库用户；仅本次容器内有效。 */
const DATABASE_USER = 'guiwei';
/** 测试安全护栏只允许回环地址与 5432 端口，因此不随机化宿主端口。 */
const HOST = '127.0.0.1';
const PORT = 5432;
/** 最多等待 PostgreSQL 就绪的时间。 */
const READY_TIMEOUT_MS = 90_000;
/** Docker 拉取镜像的超时上限。 */
const PULL_TIMEOUT_MS = 240_000;
/** Docker 命令的短超时（探测/清理）。 */
const DOCKER_PROBE_TIMEOUT_MS = 15_000;

/** 运行状态：清理函数据此判断是否已执行。 */
let cleanupDone = false;
/** 容器名；启动前为空。 */
let containerName = null;
/** 数据卷名；启动前为空。 */
let volumeName = null;
/** 临时目录；启动前创建。 */
let tempDir = null;

/** 输出带统一前缀的日志行。 */
function log(message) {
  process.stdout.write(`[db-session] ${message}\n`);
}

/** 输出错误并保留在 stderr。 */
function logError(message) {
  process.stderr.write(`[db-session] ${message}\n`);
}

/** 把连接串中的密码替换为 `***`，用于日志。 */
function redactDatabaseUrl(url) {
  try {
    const parsed = new URL(url);
    if (parsed.password) parsed.password = '***';
    return parsed.toString();
  } catch {
    return '<无法解析的连接串>';
  }
}

/** 读取 runId；缺失或含不安全字符时视为调用错误。 */
function readRunId() {
  const runId = process.env['OPS_TEST_RUN_ID'] ?? '';
  if (!/^[A-Za-z0-9-]{1,64}$/u.test(runId)) {
    throw new Error('缺少或非法的 OPS_TEST_RUN_ID（由 db 适配器注入 runId）');
  }
  return runId;
}

/** 执行一个同步命令并返回结果；不抛错，由调用方判定。 */
function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    timeout: options.timeoutMs ?? DOCKER_PROBE_TIMEOUT_MS,
    env: options.env ?? process.env,
  });
  return {
    status: result.status,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
    error: result.error,
    timedOut: result.error?.code === 'ETIMEDOUT',
  };
}

/** 执行命令并把 stdout/stderr 直接写入本进程日志。 */
function runStreaming(command, args, options = {}) {
  return new Promise((resolvePromise) => {
    const child = spawn(command, args, {
      cwd: REPO_ROOT,
      env: options.env ?? process.env,
      stdio: ['ignore', 'inherit', 'inherit'],
    });
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      resolvePromise(result);
    };
    child.on('error', (error) => finish({ status: null, signal: null, error }));
    child.on('close', (status, signal) => finish({ status, signal }));
  });
}

/** 判断本机 127.0.0.1:5432 是否可绑定；不可绑定时返回原因。 */
function checkPortAvailable() {
  return new Promise((resolvePromise) => {
    const server = createServer();
    server.unref();
    server.once('error', (error) => {
      resolvePromise(`端口 ${HOST}:${PORT} 被占用（${error.code}）`);
    });
    server.listen({ host: HOST, port: PORT }, () => {
      server.close(() => resolvePromise(null));
    });
  });
}

/** 校验 Docker 可用并返回版本。 */
function ensureDocker() {
  const result = run('docker', ['version', '--format', '{{.Server.Version}}']);
  if (result.error || result.status !== 0) {
    throw new Error(
      `precondition: Docker 不可用（${result.error?.message ?? (result.stderr.trim() || `exit ${result.status}`)}）。` +
        'db profile 需要本机 Docker 启动一次性 PostgreSQL。',
    );
  }
  return result.stdout.trim();
}

/** 确保 PostgreSQL 镜像存在；缺失时拉取。 */
function ensureImage() {
  const inspect = run('docker', ['image', 'inspect', POSTGRES_IMAGE]);
  if (inspect.status === 0) {
    log(`镜像已存在：${POSTGRES_IMAGE}`);
    return;
  }
  log(`镜像缺失，开始拉取：${POSTGRES_IMAGE}（超时 ${PULL_TIMEOUT_MS}ms）`);
  const pull = run('docker', ['pull', POSTGRES_IMAGE], { timeoutMs: PULL_TIMEOUT_MS });
  if (pull.error || pull.status !== 0) {
    throw new Error(
      `precondition: 无法拉取 ${POSTGRES_IMAGE}（${pull.error?.message ?? `exit ${pull.status}`}）。` +
        '请确认本机网络/镜像仓库可用，或预先 docker pull。',
    );
  }
  log(`镜像拉取完成：${POSTGRES_IMAGE}`);
}

/** 生成容器名：唯一、可读、满足 Docker 名称限制。 */
function buildContainerName(runId) {
  return `guiwei-ops-test-pg-${runId}`.toLowerCase();
}

/** 生成一次性数据卷名：唯一、可读、与容器名区分。 */
function buildVolumeName(runId) {
  return `guiwei-ops-test-pgdata-${runId}`.toLowerCase();
}

/** 创建一次性命名数据卷（非项目卷）；失败时按 precondition 处理。 */
function ensureVolume(runId) {
  const name = buildVolumeName(runId);
  const created = run('docker', [
    'volume',
    'create',
    '--label',
    'guiwei.ops-test=db',
    '--label',
    `guiwei.ops-test.run=${runId}`,
    name,
  ]);
  if (created.error || created.status !== 0) {
    throw new Error(
      `precondition: 无法创建一次性数据卷 ${name}（${created.error?.message ?? (created.stderr.trim() || `exit ${created.status}`)}）`,
    );
  }
  volumeName = name;
  log(`已创建一次性数据卷：${name}（磁盘卷，非项目卷）`);
}

/** 启动一次性 PostgreSQL 容器并返回连接串。 */
function startContainer(runId) {
  const name = buildContainerName(runId);
  if (volumeName === null) throw new Error('内部错误：数据卷尚未创建');
  const password = randomBytes(24).toString('hex');
  const args = [
    'run',
    '-d',
    '--rm',
    '--name',
    name,
    '--label',
    'guiwei.ops-test=db',
    '--label',
    `guiwei.ops-test.run=${runId}`,
    '-e',
    `POSTGRES_USER=${DATABASE_USER}`,
    '-e',
    `POSTGRES_PASSWORD=${password}`,
    '-e',
    `POSTGRES_DB=${DATABASE_NAME}`,
    '-p',
    `${HOST}:${PORT}:5432`,
    '-v',
    `${volumeName}:/var/lib/postgresql/data`,
    '--health-cmd',
    `pg_isready -U ${DATABASE_USER} -d ${DATABASE_NAME}`,
    '--health-interval',
    '2s',
    '--health-timeout',
    '3s',
    '--health-retries',
    '30',
    POSTGRES_IMAGE,
  ];
  log(`启动一次性 PostgreSQL：container=${name} image=${POSTGRES_IMAGE} 端口=${HOST}:${PORT}`);
  const result = run('docker', args, { timeoutMs: 60_000 });
  if (result.error || result.status !== 0) {
    const detail = result.error?.message ?? (result.stderr.trim() || `exit ${result.status}`);
    throw new Error(`无法启动一次性 PostgreSQL：${detail}`);
  }
  containerName = name;
  const encodedUser = encodeURIComponent(DATABASE_USER);
  const encodedPassword = encodeURIComponent(password);
  return `postgresql://${encodedUser}:${encodedPassword}@${HOST}:${PORT}/${DATABASE_NAME}`;
}

/** 等待容器健康；失败时附带容器日志尾部。 */
async function waitUntilReady() {
  const deadline = Date.now() + READY_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const health = run('docker', [
      'inspect',
      '--format',
      '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}',
      containerName,
    ]);
    const state = health.stdout.trim();
    if (state === 'healthy' || state === 'running') {
      const ready = run('docker', [
        'exec',
        containerName,
        'pg_isready',
        '-U',
        DATABASE_USER,
        '-d',
        DATABASE_NAME,
      ]);
      if (ready.status === 0) {
        log(`PostgreSQL 就绪（health=${state}）`);
        return;
      }
    }
    if (state === 'exited' || state === 'dead') {
      break;
    }
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 500));
  }
  const logs = run('docker', ['logs', '--tail', '50', containerName]);
  const detail = `${logs.stdout}\n${logs.stderr}`.trim().slice(-4000);
  throw new Error(`PostgreSQL 在 ${READY_TIMEOUT_MS}ms 内未就绪${detail ? `：\n${detail}` : ''}`);
}

/**
 * 在空库执行官方迁移运行器，并做一次幂等复跑。
 *
 * @param {string} databaseUrl 本次临时库连接串（含随机密码，不得打印）。
 * @returns {Promise<{applied: number, alreadyApplied: number, migrations: number}>} 迁移统计。
 */
async function runMigrations(databaseUrl) {
  const backendEntry = join(REPO_ROOT, 'packages', 'backend', 'dist', 'index.js');
  if (!existsSync(backendEntry)) {
    throw new Error(`precondition: 缺少后端构建产物 ${backendEntry}；先执行 pnpm -w build`);
  }
  const backend = await import(pathToFileURL(backendEntry).href);
  const pool = backend.createPool(
    {
      url: databaseUrl,
      poolSize: 2,
      statementTimeoutMs: 30_000,
      lockTimeoutMs: 30_000,
      idleInTransactionTimeoutMs: 60_000,
      transactionTimeoutMs: 60_000,
    },
    { applicationName: 'guiwei-ops-test', maxConnections: 2, connectionTimeoutMs: 5_000 },
  );
  try {
    log(`空库迁移：${redactDatabaseUrl(databaseUrl)}`);
    const first = await backend.applyMigrations(pool, {
      embeddingEnabled: false,
      onProgress: (message) => log(`migration: ${message}`),
    });
    const second = await backend.applyMigrations(pool, { embeddingEnabled: false });
    const counted = await pool.query(
      'SELECT count(*)::int AS count FROM information_schema.tables WHERE table_schema = $1 AND table_name = $2',
      ['public', 'schema_migrations'],
    );
    const recorded = await pool.query('SELECT count(*)::int AS count FROM schema_migrations');
    const migrations = Number(recorded.rows[0]?.count ?? 0);
    const applied = first.applied.length;
    const alreadyApplied = first.alreadyApplied.length + second.alreadyApplied.length;
    if (applied === 0) {
      throw new Error('空库迁移没有执行任何版本（期望全新数据库至少应用一个迁移）');
    }
    if (second.applied.length !== 0) {
      throw new Error(`迁移幂等复跑仍执行了 ${second.applied.length} 个版本`);
    }
    if (Number(counted.rows[0]?.count ?? 0) !== 1) {
      throw new Error('迁移版本表 schema_migrations 不存在');
    }
    log(`迁移完成：applied=${applied} alreadyApplied=${alreadyApplied} recorded=${migrations}`);
    return { applied, alreadyApplied, migrations };
  } finally {
    await backend.closePool(pool).catch(() => undefined);
  }
}

/** 迁移前打印迁移检查提示；只提示不阻断，硬错误由迁移运行器在真正执行时失败。 */
async function runMigrationCheckHints() {
  log('迁移检查提示：node scripts/db/migration-check.mjs（只提示，不阻断迁移）');
  const result = await runStreaming('node', ['scripts/db/migration-check.mjs'], { env: process.env });
  if (result.status !== 0) {
    logError(`迁移检查提示项未通过（exit=${result.status}）；迁移运行器仍会在命名/校验和/结构错误时失败`);
  }
}

/**
 * 数据库保证检查：迁移完成后的空库结构快照与不变量对账。
 *
 * @param {string} databaseUrl 本次临时库连接串（含随机密码，不得打印）。
 * @throws {Error} 结构快照漂移或 6 个不变量检查出现非 0 差异时抛出（本次运行失败）。
 */
async function runDatabaseGuarantees(databaseUrl) {
  const env = { ...process.env, DATABASE_URL: databaseUrl };
  log('数据库保证检查：schema-export --check（结构快照与提交快照一致）');
  const snapshot = await runStreaming('node', ['scripts/db/schema-export.mjs', '--check'], { env });
  if (snapshot.status !== 0) {
    throw new Error(`schema-export --check 失败（exit=${snapshot.status}）；结构快照需随迁移同批更新`);
  }
  log('数据库保证检查：reconcile（7 条不变量（13 个只读 SQL），要求全 0）');
  const reconcile = await runStreaming('node', ['scripts/db/reconcile.mjs', '--verbose'], { env });
  if (reconcile.status !== 0) {
    throw new Error(`reconcile 发现不变量差异（exit=${reconcile.status}）；空库不允许已知偏差`);
  }
}

/** 运行根集成测试，返回退出码与信号。 */
async function runIntegrationTests(databaseUrl) {
  const env = {
    ...process.env,
    NODE_ENV: 'test',
    CI: '1',
    GUIWEI_TEST_DATABASE_URL: databaseUrl,
    DATABASE_URL_TEST: databaseUrl,
    DATABASE_URL: databaseUrl,
  };
  log('运行后端集成测试：pnpm -w test:integration（串行，连接仅指向临时库）');
  const result = await runStreaming('pnpm', ['-w', 'test:integration'], { env });
  const detail = result.signal ? `signal=${result.signal}` : `exit=${result.status}`;
  log(`集成测试结束：${detail}`);
  return result;
}

/** 输出容器状态与日志尾部，用于失败诊断；容器已不存在时静默返回。 */
function logContainerDiagnostics() {
  if (containerName === null) return;
  const state = run('docker', [
    'inspect',
    '--format',
    'status={{.State.Status}} exit={{.State.ExitCode}} oom={{.State.OOMKilled}}',
    containerName,
  ]);
  if (state.status === 0) logError(`容器诊断：${state.stdout.trim()}`);
  const logs = run('docker', ['logs', '--tail', '80', containerName]);
  const text = `${logs.stdout}${logs.stderr}`.trim();
  if (text.length > 0) logError(`容器日志尾部：\n${text.slice(-6000)}`);
}

/** 删除容器并校验无残留；返回是否清理干净。 */
function cleanupContainer() {
  if (containerName === null) return true;
  const name = containerName;
  const removed = run('docker', ['rm', '-f', name], { timeoutMs: 30_000 });
  const listed = run('docker', ['ps', '-a', '--filter', `name=^${name}$`, '--format', '{{.Names}}']);
  const absent = listed.status === 0 && listed.stdout.trim() === '';
  if (removed.status !== 0 && removed.stderr.trim() !== '' && !absent) {
    logError(`容器清理失败：${removed.stderr.trim()}`);
  }
  if (!absent) {
    logError(`容器仍存在：${listed.stdout.trim() || name}`);
  }
  return absent;
}

/** 删除一次性数据卷并校验无残留；返回是否清理干净。 */
function cleanupVolume() {
  if (volumeName === null) return true;
  const name = volumeName;
  const removed = run('docker', ['volume', 'rm', '-f', name], { timeoutMs: 30_000 });
  const listed = run('docker', ['volume', 'ls', '--filter', `name=^${name}$`, '--format', '{{.Name}}']);
  const absent = listed.status === 0 && listed.stdout.trim() === '';
  if (removed.status !== 0 && removed.stderr.trim() !== '' && !absent) {
    logError(`数据卷清理失败：${removed.stderr.trim()}`);
  }
  if (!absent) {
    logError(`数据卷仍存在：${listed.stdout.trim() || name}`);
  }
  return absent;
}

/** 清理临时目录；返回是否清理干净。 */
function cleanupTempDir() {
  if (tempDir === null) return true;
  try {
    rmSync(tempDir, { recursive: true, force: true });
  } catch (error) {
    logError(`临时目录清理失败：${error instanceof Error ? error.message : String(error)}`);
  }
  return !existsSync(tempDir);
}

/**
 * 执行清理（幂等）：容器、一次性数据卷与临时目录；信号路径也调用。
 *
 * @returns {{containerRemoved: boolean, volumeRemoved: boolean, tempRemoved: boolean}} 清理结果。
 */
function cleanup() {
  if (cleanupDone) return { containerRemoved: true, volumeRemoved: true, tempRemoved: true };
  cleanupDone = true;
  const containerRemoved = cleanupContainer();
  const volumeRemoved = cleanupVolume();
  const tempRemoved = cleanupTempDir();
  log(
    `清理结果：container=${containerRemoved ? 'absent' : 'present'} ` +
      `volume=${volumeRemoved ? 'absent' : 'present'} temp=${tempRemoved ? 'absent' : 'present'}`,
  );
  return { containerRemoved, volumeRemoved, tempRemoved };
}

/** 安装信号处理器：同步清理后以 128+signal 退出。 */
function installSignalHandlers() {
  for (const [signal, code] of [
    ['SIGINT', 130],
    ['SIGTERM', 143],
    ['SIGHUP', 129],
  ]) {
    process.on(signal, () => {
      log(`收到 ${signal}，清理一次性数据库资源`);
      const result = cleanup();
      process.exit(result.containerRemoved && result.volumeRemoved && result.tempRemoved ? code : 1);
    });
  }
}

/** 主流程：探测 → 启动 → 迁移 → 集成测试 → 清理。 */
async function main() {
  installSignalHandlers();
  const runId = readRunId();
  tempDir = mkdtempSync(join(tmpdir(), 'guiwei-ops-test-db-'));

  let databaseUrl = null;
  let tests = null;
  let failure = null;
  let precondition = false;

  try {
    const dockerVersion = ensureDocker();
    log(`Docker ${dockerVersion}`);
    ensureImage();
    const portIssue = await checkPortAvailable();
    if (portIssue !== null) {
      precondition = true;
      throw new Error(
        `precondition: ${portIssue}。测试安全护栏只允许 127.0.0.1:5432，` +
          '请先停止占用该端口的本机进程；不会改连既有数据库。',
      );
    }
    ensureVolume(runId);
    databaseUrl = startContainer(runId);
    log(`临时库连接：${redactDatabaseUrl(databaseUrl)}`);
    await waitUntilReady();
    await runMigrationCheckHints();
    await runMigrations(databaseUrl);
    await runDatabaseGuarantees(databaseUrl);
    tests = await runIntegrationTests(databaseUrl);
  } catch (error) {
    failure = error instanceof Error ? error.message : String(error);
    if (failure.startsWith('precondition:')) precondition = true;
    logError(failure);
    logContainerDiagnostics();
  } finally {
    if (tests !== null && tests.status !== 0) logContainerDiagnostics();
    const cleanupResult = cleanup();
    if (!cleanupResult.containerRemoved || !cleanupResult.volumeRemoved || !cleanupResult.tempRemoved) {
      failure = failure ?? '一次性数据库资源清理不完整';
    }
  }

  if (failure !== null) {
    if (precondition) {
      logError('结果：precondition 失败（未执行需要数据库的测试，未伪造通过）');
      process.exitCode = 4;
    } else {
      logError('结果：失败（迁移或集成测试未通过）');
      process.exitCode = 1;
    }
    return;
  }

  if (tests === null || tests.status !== 0) {
    logError('结果：集成测试失败');
    process.exitCode = 1;
    return;
  }

  log('结果：通过（空库迁移 + 幂等复跑 + 集成测试 + 容器清理）');
  process.exitCode = 0;
}

await main().catch((error) => {
  logError(`未处理异常：${error?.stack ?? error}`);
  cleanup();
  process.exitCode = 1;
});
