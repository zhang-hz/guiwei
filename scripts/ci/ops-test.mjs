#!/usr/bin/env node
/**
 * `ops test` 唯一测试入口。
 *
 * 职责：解析参数、校验 profile、准备 Git/工具链上下文、调用运行控制层取得锁并按 profile
 * 顺序串行执行适配器，最后写入 `report.json`、`junit.xml`、`meta.json` 与日志。
 *
 * 边界：不是测试 runner——不实现断言、不解析测试文件、不改测试命令的严格配置；
 * 不部署、不推送、不清理他人运行产物；不并行执行适配器。profile 含未就绪适配器时
 * 只拒绝运行，不产生任何伪造的通过结果。
 *
 * 依赖方向：只依赖 Node 内置模块、`profiles.mjs`、`registry.mjs`、`changes.mjs`、
 * `runner.mjs`（锁/执行/汇总）与 `reporting.mjs`（报告/输出）；禁止导入业务源码或
 * 测试框架模块。`infra/prod/scripts/ops.sh` 只做分发，不复制参数与报告逻辑。
 *
 * 关键不变量：
 * - `--help`/`--list`/`--explain` 只读，不创建目录、不获取锁、不执行命令；
 * - 退出码固定：0 通过、1 失败、2 参数/profile 非法、3 本机已有运行、4 profile 含未就绪适配器；
 * - 同一时间只允许一个运行；锁由 runner 以独占创建方式维护，异常路径在 finally 释放；
 * - 失败默认继续收集剩余适配器（不跳项）；fast 允许“无相关单测”明确跳过 unit；
 * - `--json` 时 stdout 只输出一份 JSON 报告；人类进度与摘要全部写入 stderr。
 *
 * 用法：
 *   ops test --profile <name> [--scope <path>] [--json]
 *   ops test --list
 *   ops test --explain --profile <name>
 *   ops test --help
 */

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { analyzeFastScope } from './changes.mjs';
import { getProfile, isProfileReady, listProfiles, listUnreadyAdapters } from './profiles.mjs';
import { getAdapter } from './registry.mjs';
import {
  ARTIFACTS_ROOT,
  LOCK_PATH,
  acquireLock,
  buildChildEnv,
  createRunId,
  createSkippedAdapterResult,
  installSignalHandlers,
  releaseLock,
  runAdapter,
  summarizeReport,
  toPosix,
} from './runner.mjs';
import {
  buildJunit,
  createReport,
  printAdapterResult,
  printRunSummary,
  writeJsonFile,
  writeMeta,
} from './reporting.mjs';

/** 仓库根目录：入口位于 `<repo>/scripts/ci/`。 */
const REPO_ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));

/** 固定退出码契约。 */
const EXIT = Object.freeze({
  OK: 0,
  FAILED: 1,
  USAGE: 2,
  LOCKED: 3,
  UNIMPLEMENTED: 4,
});

/** 帮助文本；命令与参数以本文件解析逻辑为准。 */
const HELP_TEXT = `用法：
  ops test --profile <fast|ci|preview|db|render|e2e|docs|release> [--scope <path>] [--json]
  ops test --list
  ops test --explain --profile <name>
  ops test --help

公开入口只有本命令；根/包级测试脚本与直接调用 Vitest/Playwright/扫描器
只作为适配器内部命令，不作为测试入口或通过证据。

参数：
  --profile <name>  选择固定检查集合（运行模式必填）
  --scope <path>    fast profile 内限定改动路径（仓库内相对路径或绝对路径）
  --json            仅向 stdout 输出一份 JSON 报告；人类摘要写入 stderr
  --list            列出 8 个固定 profile，不运行任何检查
  --explain         展示 profile 的适配器、前置、超时与资源，不运行任何检查
  --help, -h        显示本帮助

退出码：
  0  通过
  1  检查失败、超时或运行异常
  2  参数非法、未知 profile 或 profile 不支持 --scope
  3  本机已有测试运行（锁被占用）
  4  profile 含未就绪适配器，拒绝执行，不会伪造通过

产物：
  .artifacts/ci/<runId>/{report.json,junit.xml,meta.json,logs/<adapter>.log}
`;

/** 参数/用法错误；入口统一映射为退出码 2。 */
class UsageError extends Error {
  constructor(message) {
    super(message);
    this.name = 'UsageError';
  }
}

/**
 * 从参数数组中读取一个选项值。
 *
 * @param {string[]} argv 原始参数。
 * @param {number} index 当前选项下标。
 * @param {string} flag 选项名，用于错误提示。
 * @returns {string} 选项值。
 * @throws {UsageError} 缺少取值时抛出。
 */
function requireOptionValue(argv, index, flag) {
  const value = argv[index + 1];
  if (value === undefined || value.startsWith('--')) {
    throw new UsageError(`${flag} 缺少取值`);
  }
  return value;
}

/**
 * 解析命令行参数。
 *
 * @param {string[]} argv 不含 node 与脚本路径的参数。
 * @returns {{mode: 'help'|'list'|'explain'|'run', profile: string|null, scope: string|null, json: boolean}} 解析结果。
 * @throws {UsageError} 未知参数、缺少必填项或模式组合非法时抛出。
 */
function parseArguments(argv) {
  const options = { profile: null, scope: null, json: false };
  let help = false;
  let list = false;
  let explain = false;

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--help' || arg === '-h') {
      help = true;
    } else if (arg === '--list') {
      list = true;
    } else if (arg === '--explain') {
      explain = true;
    } else if (arg === '--json') {
      options.json = true;
    } else if (arg === '--profile') {
      options.profile = requireOptionValue(argv, index, '--profile');
      index += 1;
    } else if (arg.startsWith('--profile=')) {
      options.profile = arg.slice('--profile='.length);
    } else if (arg === '--scope') {
      options.scope = requireOptionValue(argv, index, '--scope');
      index += 1;
    } else if (arg.startsWith('--scope=')) {
      options.scope = arg.slice('--scope='.length);
    } else {
      throw new UsageError(`未知参数：${arg}`);
    }
  }

  if (options.profile !== null && options.profile.trim() === '') {
    throw new UsageError('--profile 不能为空');
  }
  if (options.scope !== null && options.scope.trim() === '') {
    throw new UsageError('--scope 不能为空');
  }

  if (help) return { ...options, mode: 'help' };
  if (list) {
    if (explain || options.profile !== null || options.scope !== null || options.json) {
      throw new UsageError('--list 不能与其他运行/展示参数组合');
    }
    return { ...options, mode: 'list' };
  }
  if (explain) {
    if (options.profile === null) throw new UsageError('--explain 需要 --profile <name>');
    if (options.scope !== null || options.json) {
      throw new UsageError('--explain 只能与 --profile 组合');
    }
    return { ...options, mode: 'explain' };
  }
  if (options.profile === null) {
    throw new UsageError('运行测试必须指定 --profile <name>');
  }
  return { ...options, mode: 'run' };
}

/** 打印八个 profile 的固定集合。 */
function printProfileList(write) {
  write('ops test profile（固定 8 个）');
  write('');
  for (const profile of listProfiles()) {
    const status = isProfileReady(profile) ? '可运行' : '不可运行';
    const scope = profile.scopeSupported ? '支持' : '不支持';
    const resources = profile.resources.length > 0 ? profile.resources.join(',') : '无';
    write(
      `${profile.name} | ${status} | scope ${scope} | 预算 ${profile.budget} | 资源 ${resources}`,
    );
    write(`  适配器：${profile.adapters.join(', ')}`);
  }
  write('');
  write('说明：profile 含未就绪适配器时以退出码 4 拒绝执行，不产生伪造的通过结果。');
}

/** 打印单个 profile 的适配器、前置、超时与资源。 */
function printProfileExplain(profile, write) {
  write(`profile：${profile.name}（${profile.title}）`);
  write(`摘要：${profile.summary}`);
  write(`状态：${isProfileReady(profile) ? '可运行' : '不可运行'}`);
  write(`预算：${profile.budget}；总超时：${profile.timeoutMs}ms`);
  write(`scope：${profile.scopeSupported ? '支持（--scope <仓库内路径>）' : '不支持'}`);
  write(`资源：${profile.resources.length > 0 ? profile.resources.join('、') : '无'}`);
  for (const note of profile.notes) write(`说明：${note}`);

  if (!isProfileReady(profile)) {
    write(`未就绪适配器：${listUnreadyAdapters(profile).join('、')}`);
  }

  write('');
  write(`适配器（${profile.adapters.length}）：`);
  profile.adapters.forEach((adapterId, index) => {
    const adapter = getAdapter(adapterId);
    const status = adapter.status === 'ready' ? '可运行' : '不可运行';
    write(`  ${index + 1}. ${adapter.id} — ${adapter.title} [${status}]`);
    write(`     职责：${adapter.summary}`);
    write('     命令：');
    for (const command of adapter.commands) write(`       - ${command}`);
    write(`     前置：${adapter.prerequisites.length > 0 ? adapter.prerequisites.join('；') : '无'}`);
    write(`     超时：${adapter.timeoutMs}ms`);
    write(`     日志：logs/${adapter.logFileName}`);
    write(
      `     scope：${adapter.scopeSupport ? '支持' : '不支持'}；资源：${adapter.resources.length > 0 ? adapter.resources.join('、') : '无'}`,
    );
    for (const note of adapter.notes) write(`     说明：${note}`);
  });
}

/** 打印未知 profile 的可用名称。 */
function reportUnknownProfile(name) {
  const names = listProfiles().map((profile) => profile.name).join('、');
  process.stderr.write(`[ops test] 未知 profile：${name}\n`);
  process.stderr.write(`[ops test] 可用 profile：${names}\n`);
}

/**
 * 执行只读 git 命令并返回标准输出。
 *
 * @param {string[]} args git 参数（不含 git 本身）。
 * @returns {string} 标准输出。
 * @throws {Error} git 不可执行或退出码非 0 时抛出。
 */
function runGit(args) {
  const result = spawnSync('git', args, { cwd: REPO_ROOT, encoding: 'utf8' });
  if (result.error) {
    throw new Error(`无法执行 git ${args.join(' ')}：${result.error.message}`);
  }
  if (result.status !== 0) {
    throw new Error(`git ${args.join(' ')} 失败（exit ${result.status}）：${(result.stderr ?? '').trim()}`);
  }
  return result.stdout ?? '';
}

/**
 * 读取报告所需的 Git 事实。
 *
 * @returns {{commit: string, branch: string, dirty: boolean}} 提交、分支与工作树是否有改动。
 * @throws {Error} git 命令失败时抛出。
 */
function readGitFacts() {
  const commit = runGit(['rev-parse', 'HEAD']).trim();
  const branch = runGit(['branch', '--show-current']).trim() || 'HEAD';
  const dirty = runGit(['status', '--porcelain']).trim().length > 0;
  return { commit, branch, dirty };
}

/**
 * 探测报告所需工具链版本。
 *
 * @returns {{node: string, pnpm: string, pnpmPinned: string|null, platform: string}} 运行时版本。
 */
function detectToolchain() {
  let pnpmPinned = null;
  try {
    const packageJson = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8'));
    const packageManager = String(packageJson.packageManager ?? '');
    pnpmPinned = packageManager.startsWith('pnpm@') ? packageManager.slice('pnpm@'.length) : null;
  } catch {
    // package.json 不可读时退回实际探测；这里不阻断运行。
  }

  let pnpm = pnpmPinned ?? 'unknown';
  const probe = spawnSync('pnpm', ['-v'], {
    cwd: REPO_ROOT,
    env: buildChildEnv(),
    encoding: 'utf8',
    timeout: 20_000,
  });
  if (!probe.error && probe.status === 0) {
    const version = String(probe.stdout ?? '').trim();
    if (version) pnpm = version;
  }

  return {
    node: process.version,
    pnpm,
    pnpmPinned,
    platform: `${process.platform}-${process.arch}`,
  };
}

/**
 * 规范化 `--scope`：必须是仓库内已存在的路径，禁止指向仓库根。
 *
 * @param {string} raw 用户输入的相对或绝对路径。
 * @returns {string} 相对仓库根的 POSIX 路径。
 * @throws {UsageError} 越界、指向仓库根或路径不存在时抛出。
 */
function normalizeScope(raw) {
  const absolutePath = isAbsolute(raw) ? resolve(raw) : resolve(REPO_ROOT, raw);
  const relativePath = toPosix(relative(REPO_ROOT, absolutePath));
  if (relativePath === '') {
    throw new UsageError('--scope 不能指向仓库根，请指定具体路径');
  }
  if (relativePath === '..' || relativePath.startsWith('../') || isAbsolute(relativePath)) {
    throw new UsageError(`--scope 必须位于仓库内：${raw}`);
  }
  if (!existsSync(absolutePath)) {
    throw new UsageError(`--scope 路径不存在：${raw}`);
  }
  return relativePath;
}

/**
 * 执行一次完整 profile 运行。
 *
 * @param {Object} options 运行参数。
 * @param {import('./profiles.mjs').ProfileDefinition} options.profile profile 定义。
 * @param {{profile: string, scope: string|null, json: boolean}} options.options 解析后的参数。
 * @param {string[]} options.argv 原始参数，用于报告中的命令字段。
 * @returns {Promise<number>} 进程退出码。
 */
async function runProfile({ profile, options, argv }) {
  const write = (line) => {
    (options.json ? process.stderr : process.stdout).write(`${line}\n`);
  };

  write(`[ops test] profile=${profile.name}（${profile.title}）`);

  if (!isProfileReady(profile)) {
    const unready = listUnreadyAdapters(profile);
    process.stderr.write(
      `[ops test] profile "${profile.name}" 包含未就绪适配器：${unready.join('、')} 不可运行。\n`,
    );
    process.stderr.write('[ops test] 已拒绝执行，不产生伪造的通过结果（退出码 4）。\n');
    return EXIT.UNIMPLEMENTED;
  }

  let scope = null;
  if (options.scope !== null) {
    scope = normalizeScope(options.scope);
  }

  const git = readGitFacts();
  const toolchain = detectToolchain();
  const fastAnalysis =
    profile.name === 'fast' ? analyzeFastScope({ repoRoot: REPO_ROOT, scope }) : null;
  const runId = createRunId();
  const startedAt = new Date();
  const startedAtMs = Date.now();

  let lock;
  try {
    lock = acquireLock({ profile: profile.name, runId });
  } catch (error) {
    if (error.code === 'LOCKED') {
      process.stderr.write(
        `[ops test] 本机已有测试运行：pid=${error.lock.pid} profile=${error.lock.profile ?? '未知'} runId=${error.lock.runId ?? '未知'} startedAt=${error.lock.startedAt ?? '未知'}\n`,
      );
      process.stderr.write(
        `[ops test] 锁文件：${toPosix(relative(REPO_ROOT, LOCK_PATH))}；拒绝并行运行（退出码 3）。\n`,
      );
      return EXIT.LOCKED;
    }
    throw error;
  }

  let runDir = null;
  let report = null;

  try {
    runDir = join(ARTIFACTS_ROOT, runId);
    const logsDir = join(runDir, 'logs');
    mkdirSync(logsDir, { recursive: true });

    const context = {
      profile: profile.name,
      repoRoot: REPO_ROOT,
      scope,
      changes: fastAnalysis,
      runId,
    };
    report = createReport({
      profile,
      runId,
      scope,
      git,
      toolchain,
      command: `ops test ${argv.join(' ')}`.trim(),
      startedAt,
      fastAnalysis,
      runDir,
    });

    writeMeta({ runDir, report });
    writeJsonFile(join(runDir, 'report.json'), report);

    write(`[ops test] runId=${runId} 产物目录=${toPosix(relative(REPO_ROOT, runDir))}`);
    if (fastAnalysis) {
      write(
        `[ops test] 改动来源=${fastAnalysis.source}（${fastAnalysis.files.length} 个文件）${fastAnalysis.scopeFallback ? '；scope 内无改动，按 scope 路径分析' : ''}`,
      );
      const unitScope =
        fastAnalysis.unitFilters === null
          ? '全量'
          : fastAnalysis.unitFilters.join(', ') || '无相关单测';
      write(`[ops test] unit 范围=${unitScope}`);
    }

    const profileDeadlineMs = startedAtMs + profile.timeoutMs;

    for (const adapterId of profile.adapters) {
      const adapter = getAdapter(adapterId);
      const remainingProfileMs = profileDeadlineMs - Date.now();
      const result =
        remainingProfileMs <= 0
          ? createSkippedAdapterResult(adapter, 'profile-timeout', logsDir)
          : await runAdapter({ adapter, context, logsDir, profileDeadlineMs });

      report.adapters.push(result);
      printAdapterResult(write, result);
      writeJsonFile(join(runDir, 'report.json'), report);
    }

    report.finishedAt = new Date().toISOString();
    report.durationMs = Date.now() - startedAtMs;
    report.summary = summarizeReport(report, profile);
    writeJsonFile(join(runDir, 'report.json'), report);
    writeFileSync(join(runDir, 'junit.xml'), buildJunit(report), 'utf8');

    printRunSummary(write, report);
    if (options.json) {
      process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    }
    return report.summary.status === 'passed' ? EXIT.OK : EXIT.FAILED;
  } catch (error) {
    const message = String(error?.message ?? error);
    process.stderr.write(`[ops test] 运行异常：${message}\n`);
    if (report && runDir) {
      try {
        report.finishedAt = new Date().toISOString();
        report.durationMs = Date.now() - startedAtMs;
        const summary = summarizeReport(report, profile);
        summary.status = 'failed';
        summary.failureReasons.push(`运行异常：${message}`);
        report.summary = summary;
        writeJsonFile(join(runDir, 'report.json'), report);
        writeFileSync(join(runDir, 'junit.xml'), buildJunit(report), 'utf8');
      } catch {
        // 报告写入失败不覆盖原始异常与退出码。
      }
    }
    return EXIT.FAILED;
  } finally {
    releaseLock(lock);
  }
}

/**
 * 入口：解析参数并分派 help/list/explain/run。
 *
 * @param {string[]} argv 命令行参数（不含 node 与脚本路径）。
 * @returns {Promise<number>} 进程退出码。
 */
async function main(argv) {
  installSignalHandlers();

  let options;
  try {
    options = parseArguments(argv);
  } catch (error) {
    if (error instanceof UsageError) {
      process.stderr.write(`[ops test] 参数错误：${error.message}\n`);
      process.stderr.write('[ops test] 使用 `ops test --help` 查看用法。\n');
      return EXIT.USAGE;
    }
    throw error;
  }

  if (options.mode === 'help') {
    process.stdout.write(HELP_TEXT);
    return EXIT.OK;
  }

  if (options.mode === 'list') {
    printProfileList((line) => process.stdout.write(`${line}\n`));
    return EXIT.OK;
  }

  if (options.mode === 'explain') {
    const profile = getProfile(options.profile);
    if (!profile) {
      reportUnknownProfile(options.profile);
      return EXIT.USAGE;
    }
    printProfileExplain(profile, (line) => process.stdout.write(`${line}\n`));
    return EXIT.OK;
  }

  const profile = getProfile(options.profile);
  if (!profile) {
    reportUnknownProfile(options.profile);
    return EXIT.USAGE;
  }

  if (options.scope !== null && !profile.scopeSupported) {
    process.stderr.write(
      `[ops test] profile "${profile.name}" 不支持 --scope；只有 fast 支持路径限定。\n`,
    );
    return EXIT.USAGE;
  }

  try {
    return await runProfile({ profile, options, argv });
  } catch (error) {
    if (error instanceof UsageError) {
      process.stderr.write(`[ops test] 参数错误：${error.message}\n`);
      return EXIT.USAGE;
    }
    throw error;
  }
}

main(process.argv.slice(2))
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error) => {
    process.stderr.write(`[ops test] 未处理异常：${error?.stack ?? error}\n`);
    process.exitCode = EXIT.FAILED;
  });
