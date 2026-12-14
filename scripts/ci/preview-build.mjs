#!/usr/bin/env node
/**
 * 预览站点构建入口：运行预览质量门禁并把同源 Web 产物打包为不可变预览 bundle。
 *
 * 职责：
 * 1. 通过唯一测试入口执行 `ops test --profile preview`（typecheck/lint/site），构建 `apps/web/dist`；
 * 2. 校验产物为同源构建（不得引用 CDN、不得带 CDN 基址），计算入口与文件统计；
 * 3. 以确定性参数打包 `site-<release-id>.tar.gz`，写 `build-info.json`、`SHA256SUMS` 与门禁报告，
 *    输出供 `ops preview deploy` 消费的 bundle 目录。
 *
 * 边界：
 * - 只读 Git 与构建产物、只写 `.artifacts/preview/<release-id>/`；不部署、不推送 registry/GitHub、
 *   不读取目标环境 secrets、不修改站点清单；
 * - 不定义预览用质量检查：检查集合来自 `profiles.mjs` 的 `preview` profile，本入口只负责调用唯一测试入口；
 * - 不构建镜像、迁移包或控制面归档：预览部署只替换站点版本，不改镜像/DB schema/生产控制面；
 * - 生产环境标识（`/etc/example/ops-env` 为 `production`）上一律拒绝执行。
 *
 * 依赖方向：Node 内置模块、`git`、`tar`、`sha256sum` 与仓库 `infra/prod/scripts/ops.sh`（测试入口分发）；
 * 禁止导入 Web/后端业务源码；被 `ops preview build` 分派，禁止反向依赖 ops.sh。
 *
 * 关键不变量：
 * - release-id 固定为 `preview-<HEAD8>-<UTC时间>` 或调用方显式给出的 `preview-*`，不得包含 `-cdn`；
 * - bundle 目录不可变：同 release-id 已存在时拒绝覆盖；
 * - 站点构建不设置 `VITE_ASSET_BASE_URL`，产物所有资源引用保持同源相对路径；
 * - 同源检查只看 URL 主机名（非裸子串）：管理台 `ops cdn ...` 文案不得被误判为 CDN 引用；
 * - 任一检查失败、产物缺失、CDN 主机引用或摘要不一致时不产生可部署 bundle（退出码非 0）；
 * - 干净工作树是默认前提；`--allow-dirty` 只允许构建并在 `build-info.json` 记录 `dirty=true`。
 *
 * 用法：
 *   node scripts/ci/preview-build.mjs [--release-id ID] [--allow-dirty]
 */

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { findForbiddenSiteUrl } from './site-origin-check.mjs';

/** 仓库根目录：入口位于 `<repo>/scripts/ci/`。 */
const REPO_ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));

/** 站点构建产物目录（由 `site` 适配器写入）。 */
const WEB_DIST = join(REPO_ROOT, 'apps', 'web', 'dist');

/** 预览 bundle 根目录（`.artifacts/` 已被仓库忽略）。 */
const PREVIEW_ROOT = join(REPO_ROOT, '.artifacts', 'preview');

/** 官方测试入口分发脚本；预览门禁只经它执行。 */
const OPS_ENTRY = join(REPO_ROOT, 'infra', 'prod', 'scripts', 'ops.sh');

/** 必须存在的站点入口文件；缺失表示构建未完成或产物不完整。 */
const REQUIRED_SITE_FILES = ['index.html', 'sw.js', 'manifest.webmanifest'];

/** 需要按文本扫描的扩展名；其它二进制文件只计入统计。 */
const TEXT_EXTENSIONS = new Set(['.html', '.js', '.mjs', '.css', '.json', '.webmanifest', '.svg', '.txt', '.map']);

/** 退出码契约：与 `ops ci` 构建入口保持同一语义。 */
const EXIT = Object.freeze({
  OK: 0,
  FAILED: 1,
  USAGE: 2,
  REFUSED: 3,
  PREREQ: 4,
});

/** 预览构建失败；`exitCode` 决定进程退出码。 */
class PreviewBuildError extends Error {
  /**
   * @param {string} message 错误说明。
   * @param {number} [exitCode] 进程退出码。
   */
  constructor(message, exitCode = EXIT.FAILED) {
    super(message);
    this.name = 'PreviewBuildError';
    this.exitCode = exitCode;
  }
}

/**
 * 解析命令行参数。
 *
 * @param {string[]} argv 不含 node/脚本路径的参数列表。
 * @returns {{help: boolean, releaseId: string | null, allowDirty: boolean}} 解析结果。
 * @throws {PreviewBuildError} 未知参数、缺少取值或重复参数时抛出（退出码 2）。
 */
function parseArgs(argv) {
  const options = { help: false, releaseId: null, allowDirty: false };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === '--help' || argument === '-h') {
      options.help = true;
    } else if (argument === '--allow-dirty') {
      options.allowDirty = true;
    } else if (argument === '--release-id') {
      const value = argv[index + 1];
      if (value === undefined || value.startsWith('--')) {
        throw new PreviewBuildError('--release-id 需要一个值', EXIT.USAGE);
      }
      options.releaseId = value;
      index += 1;
    } else if (argument.startsWith('--release-id=')) {
      options.releaseId = argument.slice('--release-id='.length);
    } else {
      throw new PreviewBuildError(`未知参数：${argument}`, EXIT.USAGE);
    }
  }
  return options;
}

/** 输出帮助文本。 */
function printHelp() {
  process.stdout.write(`用法：ops preview build [--release-id ID] [--allow-dirty]

在开发/构建机执行预览质量门禁（ops test --profile preview）并打包同源站点预览 bundle。

  --release-id ID  显式 release 标识（必须为 preview-*，不得含 -cdn）；
                   缺省为 preview-<HEAD8>-<UTC时间>
  --allow-dirty    显式允许脏工作树构建（build-info 记录 dirty=true）

产物：.artifacts/preview/<release-id>/{site-<release-id>.tar.gz,build-info.json,SHA256SUMS,ci-report.json}
边界：不部署、不推送、不读取目标环境 secrets；预览部署与测试数据播种由 ops preview deploy/seed 执行。
退出码：0 成功；1 构建/校验失败；2 用法；3 工作树/宿主拒绝；4 前置缺失
`);
}

/**
 * 执行命令并返回结果。
 *
 * @param {string} command 可执行文件。
 * @param {string[]} args 参数数组。
 * @param {{env?: NodeJS.ProcessEnv, input?: string, cwd?: string}} [options] 执行选项。
 * @returns {import('node:child_process').SpawnSyncReturns<string>} 同步执行结果。
 */
function run(command, args, options = {}) {
  return spawnSync(command, args, {
    cwd: options.cwd ?? REPO_ROOT,
    env: options.env ?? process.env,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    input: options.input,
  });
}

/** 读取 Git 事实（提交、分支、工作树状态）。 */
function readGitFacts() {
  const commit = run('git', ['rev-parse', 'HEAD']);
  if (commit.status !== 0) {
    throw new PreviewBuildError(`无法读取 Git 提交：${(commit.stderr ?? '').trim()}`, EXIT.PREREQ);
  }
  const branch = run('git', ['rev-parse', '--abbrev-ref', 'HEAD']);
  const status = run('git', ['status', '--porcelain']);
  if (status.status !== 0) {
    throw new PreviewBuildError(`无法读取 Git 工作树状态：${(status.stderr ?? '').trim()}`, EXIT.PREREQ);
  }
  const fullCommit = (commit.stdout ?? '').trim();
  return {
    commit: fullCommit,
    commitShort: fullCommit.slice(0, 8),
    branch: (branch.stdout ?? '').trim() || 'detached',
    dirty: (status.stdout ?? '').trim().length > 0,
  };
}

/** 读取本机环境标识；无法读取按未知处理。 */
function readEnvironmentIdentity() {
  try {
    return readFileSync('/etc/example/ops-env', 'utf8').trim();
  } catch {
    return '';
  }
}

/**
 * 生成默认 release-id：`preview-<HEAD8>-<UTC时间>`。
 *
 * @param {string} commitShort HEAD 短提交（8 位）。
 * @returns {string} 默认 release-id。
 */
function defaultReleaseId(commitShort) {
  const stamp = new Date().toISOString().replace(/[-:]/gu, '').replace(/\.\d{3}Z$/u, 'Z');
  return `preview-${commitShort}-${stamp}`;
}

/**
 * 校验 release-id 语义：必须为 `preview-*` 且不是 CDN/生产发布标识。
 *
 * @param {string} releaseId 待校验标识。
 * @returns {string} 校验后的标识。
 * @throws {PreviewBuildError} 非法标识时抛出（退出码 2）。
 */
function validateReleaseId(releaseId) {
  if (!/^preview-[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/u.test(releaseId)) {
    throw new PreviewBuildError(
      `release-id 必须为 preview-<HEAD8>-<UTC时间> 形式：${releaseId}`,
      EXIT.USAGE,
    );
  }
  if (releaseId.includes('-cdn')) {
    throw new PreviewBuildError(`预览 release-id 不得包含 -cdn：${releaseId}`, EXIT.USAGE);
  }
  return releaseId;
}

/**
 * 计算文件 SHA-256。
 *
 * @param {string} filePath 文件绝对路径。
 * @returns {string} 小写十六进制摘要。
 */
function sha256File(filePath) {
  return createHash('sha256').update(readFileSync(filePath)).digest('hex');
}

/**
 * 递归列出目录下的普通文件。
 *
 * @param {string} directory 目录绝对路径。
 * @returns {string[]} 绝对路径列表（按路径排序）。
 */
function listFiles(directory) {
  const files = [];
  const walk = (current) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const fullPath = join(current, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
      } else if (entry.isFile()) {
        files.push(fullPath);
      }
    }
  };
  walk(directory);
  return files.sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));
}

/**
 * 计算站点目录统计（文件数、字节数、assets 统计、入口摘要）。
 *
 * @param {string} directory 站点目录。
 * @returns {{fileCount: number, bytes: number, assetFiles: number, assetBytes: number, indexSha256: string}} 站点统计。
 */
function siteStats(directory) {
  const files = listFiles(directory);
  let bytes = 0;
  let assetFiles = 0;
  let assetBytes = 0;
  for (const filePath of files) {
    const size = statSync(filePath).size;
    bytes += size;
    if (relative(directory, filePath).split(sep)[0] === 'assets') {
      assetFiles += 1;
      assetBytes += size;
    }
  }
  return {
    fileCount: files.length,
    bytes,
    assetFiles,
    assetBytes,
    indexSha256: sha256File(join(directory, 'index.html')),
  };
}

/**
 * 校验站点产物为同源构建。
 *
 * 检查文本产物中的绝对/协议相对 URL 主机名，而不是裸子串：管理台运维中心存在
 * `ops cdn cert-renew`、`admin-ops-host-cdn` 等命令与文案，按裸子串扫描会误报；
 * 真实 CDN 主机（`https://cdn...`）与构建期域名（`example.invalid`）仍由
 * `findForbiddenSiteUrl` 拦截。
 *
 * @param {string} directory 站点目录。
 * @returns {void}
 * @throws {PreviewBuildError} 缺少入口文件、出现 CDN/构建期主机 URL 或 index 引用绝对 URL 时抛出。
 */
function assertSameOriginSite(directory) {
  for (const name of REQUIRED_SITE_FILES) {
    if (!existsSync(join(directory, name))) {
      throw new PreviewBuildError(`站点产物缺少 ${name}：${directory}`, EXIT.FAILED);
    }
  }
  for (const filePath of listFiles(directory)) {
    const extension = filePath.slice(filePath.lastIndexOf('.'));
    if (!TEXT_EXTENSIONS.has(extension)) continue;
    const text = readFileSync(filePath, 'utf8');
    const forbiddenUrl = findForbiddenSiteUrl(text);
    if (forbiddenUrl !== null) {
      throw new PreviewBuildError(
        `预览站点产物引用非同源 URL「${forbiddenUrl}」：${relative(directory, filePath)}`,
        EXIT.FAILED,
      );
    }
  }
  const indexHtml = readFileSync(join(directory, 'index.html'), 'utf8');
  const absoluteReferences = indexHtml.match(/(?:src|href)="(?:https?:)?\/\//gu) ?? [];
  if (absoluteReferences.length > 0) {
    throw new PreviewBuildError('预览站点 index.html 含绝对 URL 资源引用（必须同源）', EXIT.FAILED);
  }
  const manifestText = readFileSync(join(directory, 'manifest.webmanifest'), 'utf8');
  if (!/"start_url"\s*:\s*"\//u.test(manifestText)) {
    throw new PreviewBuildError('预览站点 manifest 的 start_url 不是同源根路径', EXIT.FAILED);
  }
}

/**
 * 运行唯一测试入口的预览 profile，并返回报告。
 *
 * @param {string} logDirectory 门禁日志目录。
 * @returns {{report: unknown, reportPath: string, durationMs: number}} 门禁报告与位置。
 * @throws {PreviewBuildError} 门禁失败、锁冲突或报告不可解析时抛出。
 */
function runPreviewGate(logDirectory) {
  const startedAt = Date.now();
  const env = { ...process.env };
  // 预览构建必须保持同源：显式移除可能来自调用环境的 CDN 基址。
  delete env['VITE_ASSET_BASE_URL'];
  delete env['OPS_ASSET_BASE_URL'];
  const result = run('bash', [OPS_ENTRY, 'test', '--profile', 'preview', '--json'], { env });
  const durationMs = Date.now() - startedAt;
  mkdirSync(logDirectory, { recursive: true });
  writeFileSync(join(logDirectory, 'preview-ci.stderr.log'), result.stderr ?? '', 'utf8');
  if (result.status !== 0) {
    const stderrTail = (result.stderr ?? '').trim().split('\n').slice(-12).join('\n');
    throw new PreviewBuildError(
      `预览门禁未通过（退出码 ${result.status ?? 'signal'}）：\n${stderrTail}`,
      result.status === 3 ? EXIT.REFUSED : EXIT.FAILED,
    );
  }
  let report;
  try {
    report = JSON.parse(result.stdout ?? '');
  } catch {
    throw new PreviewBuildError('预览门禁未输出合法 JSON 报告', EXIT.FAILED);
  }
  return { report, durationMs };
}

/**
 * 打包站点产物（确定性 tar 参数）。
 *
 * @param {string} archivePath 输出归档绝对路径。
 * @returns {void}
 * @throws {PreviewBuildError} tar 失败时抛出。
 */
function packageSite(archivePath) {
  const result = run('tar', [
    '--sort=name',
    '--mtime=@0',
    '--owner=0',
    '--group=0',
    '--numeric-owner',
    '-czf',
    archivePath,
    '-C',
    WEB_DIST,
    '.',
  ]);
  if (result.status !== 0) {
    throw new PreviewBuildError(`站点打包失败：${(result.stderr ?? '').trim()}`, EXIT.FAILED);
  }
}

/**
 * 汇总门禁报告中的适配器状态。
 *
 * @param {any} report 测试报告。
 * @returns {Array<{id: string, status: string, durationMs: number}>} 适配器摘要。
 */
function adapterSummary(report) {
  const adapters = Array.isArray(report?.adapters) ? report.adapters : [];
  return adapters.map((adapter) => ({
    id: String(adapter.id ?? ''),
    status: String(adapter.status ?? ''),
    durationMs: Number(adapter.durationMs ?? 0),
  }));
}

/** 主流程。 */
function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    return EXIT.USAGE;
  }
  if (options.help) {
    printHelp();
    return EXIT.OK;
  }
  try {
    return build(options);
  } catch (error) {
    if (error instanceof PreviewBuildError) {
      process.stderr.write(`ERROR: ${error.message}\n`);
      return error.exitCode;
    }
    process.stderr.write(`ERROR: 预览构建异常：${error instanceof Error ? error.message : String(error)}\n`);
    return EXIT.FAILED;
  }
}

/**
 * 构建预览 bundle。
 *
 * @param {{releaseId: string | null, allowDirty: boolean}} options 已解析参数。
 * @returns {number} 进程退出码。
 */
function build(options) {
  if (readEnvironmentIdentity() === 'production') {
    throw new PreviewBuildError('生产环境宿主禁止构建预览产物', EXIT.REFUSED);
  }
  const git = readGitFacts();
  if (git.dirty && !options.allowDirty) {
    throw new PreviewBuildError(
      '工作树不干净；预览构建默认要求干净树（显式允许请加 --allow-dirty，metadata 会记录 dirty=true）',
      EXIT.REFUSED,
    );
  }
  const releaseId = validateReleaseId(options.releaseId ?? defaultReleaseId(git.commitShort));
  const outDir = join(PREVIEW_ROOT, releaseId);
  if (existsSync(outDir) && readdirSync(outDir).length > 0) {
    throw new PreviewBuildError(`bundle 目录已存在（预览产物不可变）：${relative(REPO_ROOT, outDir)}`, EXIT.FAILED);
  }
  mkdirSync(join(outDir, 'logs'), { recursive: true });

  process.stderr.write(`[preview] releaseId=${releaseId} commit=${git.commitShort} dirty=${git.dirty}\n`);
  const gate = runPreviewGate(join(outDir, 'logs'));
  writeFileSync(join(outDir, 'ci-report.json'), `${JSON.stringify(gate.report, null, 2)}\n`, 'utf8');

  assertSameOriginSite(WEB_DIST);
  const stats = siteStats(WEB_DIST);
  const archiveName = `site-${releaseId}.tar.gz`;
  const archivePath = join(outDir, archiveName);
  packageSite(archivePath);

  const report = gate.report;
  const buildInfo = {
    schemaVersion: 1,
    kind: 'preview-site',
    releaseId,
    buildSource: 'local-preview',
    assetBase: null,
    sameOrigin: true,
    commit: git.commit,
    commitShort: git.commitShort,
    branch: git.branch,
    dirty: git.dirty,
    builtAt: new Date().toISOString(),
    nodeVersion: process.version,
    site: stats,
    ci: {
      profile: 'preview',
      runId: String(report?.runId ?? ''),
      status: String(report?.summary?.status ?? ''),
      durationMs: gate.durationMs,
      adapters: adapterSummary(report),
    },
  };
  writeFileSync(join(outDir, 'build-info.json'), `${JSON.stringify(buildInfo, null, 2, 'utf8')}\n`, 'utf8');

  const sums = [archiveName, 'build-info.json', 'ci-report.json']
    .map((name) => `${sha256File(join(outDir, name))}  ${name}`)
    .join('\n');
  writeFileSync(join(outDir, 'SHA256SUMS'), `${sums}\n`, 'utf8');

  process.stdout.write(`PREVIEW_RELEASE_ID=${releaseId}\n`);
  process.stdout.write(`PREVIEW_BUNDLE_DIR=${relative(REPO_ROOT, outDir)}\n`);
  process.stdout.write(`PREVIEW_SITE_TGZ=${relative(REPO_ROOT, archivePath)}\n`);
  process.stdout.write(`PREVIEW_INDEX_SHA256=${stats.indexSha256}\n`);
  process.stdout.write(`PREVIEW_SITE_FILES=${stats.fileCount}\n`);
  process.stdout.write(`PREVIEW_SITE_BYTES=${stats.bytes}\n`);
  process.stdout.write(`PREVIEW_CI_RUN_ID=${buildInfo.ci.runId}\n`);
  process.stdout.write(`PREVIEW_BUILD_MS=${gate.durationMs}\n`);
  return EXIT.OK;
}

process.exit(main());
