#!/usr/bin/env node
/**
 * 本地 release bundle 构建（`ops ci` 的实现入口）。
 *
 * 职责：在开发/构建机（非 `.51`、非生产）从当前 HEAD 构建与 GitHub Release 同口径的
 * release bundle：
 * 1. 预检 Git 状态、固定工具链（Node 24.16.0 / pnpm 12.31.0）、Docker 与构建机身份；
 * 2. 串行构建工作区、站点、迁移包、minimal seed 包、API/Worker 镜像与 renderer 镜像（不推送 registry）；
 * 3. 写入 `SHA256SUMS`、`build-info.json`、`release.json`，独立复算摘要并校验 commit/release-id 绑定；
 * 4. 原子发布到 `.artifacts/releases/<release-id>/`，日志保留在 bundle 的 `logs/`。
 *
 * 边界：不运行测试、不部署、不传输、不推送镜像仓库、不访问 `.51`/生产/OSS/CDN；不清理
 * 其他 release bundle；不修改已跟踪源码；不读取或打印任何凭据。`source` 只记录构建来源：
 * `github-release` 仅允许在 GitHub Actions 的干净语义化 tag 上使用，其余本地构建为
 * `local-fallback`；下载/镜像来源由 `ops release fetch` 的 `fetch.json` 单独记录。
 *
 * 依赖方向：Node 内置模块、`release-common.mjs`（契约/摘要）、`release-stage.mjs`（staging/
 * 锁/上下文/步骤）、`release-artifacts.mjs`（四类产物）与 `release-metadata.mjs`（校验）；
 * 由 `infra/prod/scripts/ops.sh ci` 解析固定 Node 后执行；不导入业务源码。
 *
 * 关键不变量：
 * - 默认要求工作树干净；`--allow-dirty` 只在元数据记录 `dirty=true`，不改变产物内容；
 * - 构建机身份与 release-id 在任何写操作前校验，拒绝在 `.51`/生产宿主构建；
 * - 同一 release-id 的发布是原子替换：先写 staging，校验通过后整体 rename；失败保留 staging 与日志；
 * - release profile 内构建前要求当次 run 的前序门禁全部通过，避免在失败门禁上产出 bundle；
 * - 退出码：0 成功、1 构建/校验失败、2 参数错误、3 工作树/宿主/并发锁拒绝、4 前置缺失。
 */

import { spawnSync } from 'node:child_process';
import {
  existsSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { networkInterfaces, platform as osPlatform } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  CiError,
  EXIT,
  REPO_ROOT,
  REQUIRED_NODE,
  REQUIRED_PNPM,
  UsageError,
  formatDuration,
  hashFile,
  hashText,
  log,
  logError,
  runCapture,
  toPosixPath,
  writeJsonFile,
} from './release-common.mjs';
import {
  BASE_IMAGE_REFERENCE,
  RELEASES_ROOT,
  acquireBuildLock,
  inspectLocalBaseImage,
  prepareBuildContext,
  prepareStaging,
  releaseBuildLock,
  runStep,
} from './release-stage.mjs';
import {
  buildAppImages,
  buildMigrationsPackage,
  buildRendererImage,
  buildSitePackage,
} from './release-artifacts.mjs';
import { buildControlPlanePackage } from './release-control-plane.mjs';
import { buildSeedPackage } from './release-seed.mjs';
import { verifyBundle } from './release-metadata.mjs';

/** 目标主机自身地址：这些主机只消费产物，不在本机构建。 */
const TARGET_HOSTS = new Set(['192.0.2.51', '203.0.113.10']);

/** 宿主控制面安装标识；存在即表示当前设备是受管目标主机。 */
const MANAGED_HOST_MARKERS = [
  '/etc/example/ops-env',
  '/etc/example-prod/ops-env',
  '/srv/example/.guiwei-environment',
  '/srv/example-prod/.guiwei-environment',
];

/** release-id 允许字符与长度；同时用作镜像 tag 与产物文件名。 */
const RELEASE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/u;

/** build-info.source 允许的构建来源；镜像/下载来源不写入该字段。 */
export const BUILD_SOURCES = Object.freeze(['github-release', 'local-fallback']);

/** GitHub Release 构建只接受语义化 tag；与 release workflow 的 tag 规则一致。 */
const SEMVER_TAG_PATTERN = /^v(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)$/u;

/** 内部分发使用的 runId 模式；仅用于把构建结果写回当次测试运行目录。 */
const RUN_ID_PATTERN = /^[A-Za-z0-9-]{1,64}$/u;

/** bundle 构建的默认总预算；每个步骤还各自有显式超时，两者取较小值作为实际等待上限。 */
const DEFAULT_BUNDLE_BUDGET_MS = 1_800_000;

/** 总预算允许的覆盖范围；过大等于没有上限，过小会误杀正常构建。 */
const BUNDLE_BUDGET_RANGE_MS = Object.freeze({ min: 60_000, max: 7_200_000 });

/**
 * 解析 bundle 总预算；`OPS_BUNDLE_BUDGET_MS` 只用于构建机按实际网络调整，不写入产物元数据。
 *
 * @param {Record<string, string|undefined>} env 进程环境。
 * @returns {number} 总预算毫秒。
 * @throws {UsageError} 取值不是允许区间内的整数毫秒时抛出。
 */
export function resolveBundleBudgetMs(env = process.env) {
  const raw = (env['OPS_BUNDLE_BUDGET_MS'] ?? '').trim();
  if (raw.length === 0) return DEFAULT_BUNDLE_BUDGET_MS;
  const value = Number(raw);
  if (
    !Number.isInteger(value) ||
    value < BUNDLE_BUDGET_RANGE_MS.min ||
    value > BUNDLE_BUDGET_RANGE_MS.max
  ) {
    throw new UsageError(
      `OPS_BUNDLE_BUDGET_MS 必须是 ${BUNDLE_BUDGET_RANGE_MS.min}..${BUNDLE_BUDGET_RANGE_MS.max} 的整数毫秒：${raw}`,
    );
  }
  return value;
}

/** 打印帮助文本。 */
function printHelp() {
  process.stdout.write(`用法：ops ci [--release-id <id>] [--allow-dirty] [--asset-base-url <url>] [--source <source>]

在开发/构建机从当前 HEAD 构建本地 release bundle（不推送 registry、不部署）：
  .artifacts/releases/<release-id>/
    app-<release-id>.tar.gz           API 与 Worker 镜像（docker save）
    renderer-<release-id>.tar.gz      renderer 镜像
    site-<release-id>.tar.gz          站点生产构建产物
    migrations-<release-id>.tar.gz    有序迁移脚本与校验清单
    control-plane-<release-id>.tar.gz 宿主控制面脚本、systemd 单元、compose 与 env 模板
    seed-<release-id>.tar.gz          minimal seed SQL 与清单（fresh 部署执行）
    SHA256SUMS                        全部可部署资产的 SHA-256
    build-info.json                   commit/tag/工作树/工具链/镜像/控制面/文件摘要
    release.json                      bundle 清单、来源与校验结果
    logs/                             各步骤命令与输出

参数：
  --release-id <id>       自定义标识（字母/数字开头，允许 ._-，最多 64 字符）；
                          默认 local-<HEAD 短提交>，脏工作树追加 -dirty
  --allow-dirty           显式允许脏工作树构建；元数据记录 dirty=true
  --asset-base-url <url>  站点构建的 VITE_ASSET_BASE_URL（http(s) URL 或以 / 开头）
  --source <source>       构建来源：github-release（仅 GitHub Actions + 语义化 tag + 干净树）
                          或 local-fallback（默认）；镜像/下载来源不在本字段
  --help, -h              显示本帮助

约束：
  - 每个步骤有硬超时；bundle 总预算默认 1800s，可用 OPS_BUNDLE_BUDGET_MS 调整（60000..7200000）；
  - 默认要求已跟踪与未跟踪文件均干净；脏工作树不带 --allow-dirty 时退出 3；
  - 只允许在开发/构建机执行；在 .51 或生产宿主退出 3；
  - 固定 Node ${REQUIRED_NODE} 与 pnpm ${REQUIRED_PNPM}；缺失或版本不符退出 4；
  - 构建失败退出 1，保留 staging 目录与 logs/，不生成可部署 bundle。

退出码：0 成功；1 构建/校验失败；2 参数错误；3 工作树/宿主/并发锁拒绝；4 前置缺失。
`);
}

/**
 * 解析命令行参数。
 *
 * @param {string[]} argv 不含 node 与脚本路径的参数。
 * @returns {{help: boolean, releaseId: string|null, allowDirty: boolean, assetBaseUrl: string|null, source: string|null}} 解析结果。
 * @throws {UsageError} 未知参数、缺少取值或布尔参数带值时抛出。
 */
function parseArguments(argv) {
  const options = { help: false, releaseId: null, allowDirty: false, assetBaseUrl: null, source: null };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--help' || arg === '-h') {
      options.help = true;
    } else if (arg === '--allow-dirty') {
      options.allowDirty = true;
    } else if (arg === '--release-id' || arg === '--asset-base-url' || arg === '--source') {
      const value = argv[index + 1];
      if (value === undefined || value.startsWith('--')) {
        throw new UsageError(`${arg} 缺少取值`);
      }
      if (arg === '--release-id') options.releaseId = value;
      else if (arg === '--source') options.source = value;
      else options.assetBaseUrl = value;
      index += 1;
    } else if (arg.startsWith('--release-id=')) {
      const value = arg.slice('--release-id='.length);
      if (value.length === 0) throw new UsageError('--release-id 缺少取值');
      options.releaseId = value;
    } else if (arg.startsWith('--asset-base-url=')) {
      const value = arg.slice('--asset-base-url='.length);
      if (value.length === 0) throw new UsageError('--asset-base-url 缺少取值');
      options.assetBaseUrl = value;
    } else if (arg.startsWith('--source=')) {
      const value = arg.slice('--source='.length);
      if (value.length === 0) throw new UsageError('--source 缺少取值');
      options.source = value;
    } else {
      throw new UsageError(`未知参数：${arg}`);
    }
  }
  return options;
}

/**
 * 校验 release-id；它同时用于目录名、镜像 tag 与文件名。
 *
 * @param {string} value 原始标识。
 * @returns {string} 校验后的标识。
 * @throws {UsageError} 不符合字符集或长度时抛出。
 */
function validateReleaseId(value) {
  if (!RELEASE_ID_PATTERN.test(value)) {
    throw new UsageError(
      `--release-id 只允许字母/数字/._-，以字母或数字开头，最多 64 字符：${value}`,
    );
  }
  return value;
}

/**
 * 解析并校验构建来源。
 *
 * @param {Object} facts 来源判定事实。
 * @param {string|null} facts.requested 命令行 `--source` 值。
 * @param {Record<string, string|undefined>} facts.env 进程环境（读取 `OPS_BUILD_SOURCE`/`GITHUB_ACTIONS`）。
 * @param {string} facts.releaseId 已解析的 release-id。
 * @param {boolean} facts.dirty 工作树是否脏。
 * @returns {'github-release'|'local-fallback'} 校验后的构建来源。
 * @throws {UsageError} 来源值不在允许集合。
 * @throws {CiError} github-release 不满足 Actions/语义化 tag/干净树时拒绝（退出 3）。
 */
export function resolveBuildSource({ requested, env, releaseId, dirty }) {
  const raw = (requested ?? env['OPS_BUILD_SOURCE'] ?? '').trim();
  const source = raw.length > 0 ? raw : 'local-fallback';
  if (!BUILD_SOURCES.includes(source)) {
    throw new UsageError(`--source/OPS_BUILD_SOURCE 只支持 ${BUILD_SOURCES.join('/')}：${source}`);
  }
  if (source === 'github-release') {
    if (env['GITHUB_ACTIONS'] !== 'true') {
      throw new CiError('github-release 只允许在 GitHub Actions 构建中标注；本地构建使用 local-fallback', EXIT.REFUSED);
    }
    if (!SEMVER_TAG_PATTERN.test(releaseId)) {
      throw new CiError(`github-release 要求语义化 tag 作为 release-id：${releaseId}`, EXIT.REFUSED);
    }
    if (dirty) {
      throw new CiError('github-release 构建要求干净工作树', EXIT.REFUSED);
    }
  }
  return source;
}

/**
 * 校验并规范化站点资源基址。
 *
 * @param {string|null} raw 用户输入；null 表示不设置（站点同源根路径）。
 * @returns {string|null} 以 / 结尾的基址或 null。
 * @throws {UsageError} 不是绝对 http(s) URL 或 / 开头路径、或包含账号信息时抛出。
 */
function normalizeAssetBaseUrl(raw) {
  if (raw === null) return null;
  const value = raw.trim();
  if (value.length === 0) throw new UsageError('--asset-base-url 不能为空');
  if (value.startsWith('/')) return value.endsWith('/') ? value : `${value}/`;
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new UsageError(`--asset-base-url 必须是 http(s) URL 或以 / 开头的路径：${value}`);
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new UsageError(`--asset-base-url 只支持 http(s)：${value}`);
  }
  if (parsed.username || parsed.password) {
    throw new UsageError('--asset-base-url 不得包含账号或口令');
  }
  return value.endsWith('/') ? value : `${value}/`;
}

/**
 * 读取 Git 事实；所有构建元数据以这里的结果为准。
 *
 * @returns {{commit: string, branch: string, dirty: boolean, statusLines: string[]}} Git 事实。
 * @throws {CiError} git 不可用或命令失败时抛出。
 */
function readGitFacts() {
  const commit = runCapture('git', ['rev-parse', 'HEAD']);
  if (!/^[0-9a-f]{40}$/u.test(commit)) {
    throw new CiError(`无法取得有效 HEAD：${commit}`, EXIT.PREREQ);
  }
  const branch = runCapture('git', ['branch', '--show-current']) || 'HEAD';
  const status = spawnSync('git', ['status', '--porcelain=v1', '-uall'], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  });
  if (status.error || status.status !== 0) {
    throw new CiError('git status 失败，无法判断工作树状态', EXIT.PREREQ);
  }
  const statusLines = String(status.stdout ?? '')
    .split('\n')
    .map((line) => line.trimEnd())
    .filter((line) => line.length > 0);
  return { commit, branch, dirty: statusLines.length > 0, statusLines };
}

/** 收集本机全部非回环地址，用于拒绝在目标主机上构建。 */
function collectHostAddresses() {
  const addresses = new Set();
  for (const entries of Object.values(networkInterfaces())) {
    for (const entry of entries ?? []) {
      addresses.add(entry.address);
    }
  }
  return addresses;
}

/**
 * 拒绝在 `.51`/生产宿主构建；构建只允许在开发/构建机执行。
 *
 * @throws {CiError} 目标主机地址或宿主控制面标识存在时抛出（退出码 3）。
 */
function assertBuildHost() {
  const addresses = collectHostAddresses();
  for (const host of TARGET_HOSTS) {
    if (addresses.has(host)) {
      throw new CiError(
        `当前宿主机地址 ${host} 是产物消费主机，禁止在本机构建；请在开发/构建机执行`,
        EXIT.REFUSED,
      );
    }
  }
  for (const marker of MANAGED_HOST_MARKERS) {
    if (existsSync(marker)) {
      throw new CiError(
        `检测到宿主控制面标识 ${marker}：本机是受管目标主机，禁止构建发布产物`,
        EXIT.REFUSED,
      );
    }
  }
}

/**
 * 校验固定工具链与 Docker；版本不符按前置缺失退出 4。
 *
 * @returns {{node: string, pnpm: string, docker: string}} 工具链版本。
 * @throws {CiError} 版本不符或 Docker 不可用时抛出。
 */
function assertToolchain() {
  if (process.versions.node !== REQUIRED_NODE) {
    throw new CiError(
      `需要 Node ${REQUIRED_NODE}（ops ci 由 .nvmrc 解析），当前 ${process.versions.node}`,
      EXIT.PREREQ,
    );
  }
  const pnpm = runCapture('pnpm', ['--version']);
  if (pnpm !== REQUIRED_PNPM) {
    throw new CiError(`需要 pnpm ${REQUIRED_PNPM}（packageManager），当前 ${pnpm}`, EXIT.PREREQ);
  }
  const docker = runCapture('docker', ['version', '--format', '{{.Server.Version}}']);
  const info = spawnSync('docker', ['info'], { cwd: REPO_ROOT, encoding: 'utf8' });
  if (info.error || info.status !== 0) {
    throw new CiError('Docker 守护进程不可用，无法构建镜像', EXIT.PREREQ);
  }
  for (const command of ['git', 'tar']) {
    const probe = spawnSync(command, ['--version'], { encoding: 'utf8' });
    if (probe.error || probe.status !== 0) {
      throw new CiError(`缺少构建依赖：${command}`, EXIT.PREREQ);
    }
  }
  return { node: process.versions.node, pnpm, docker };
}

/**
 * 解析当次测试运行目录；独立执行 `ops ci` 时返回 null。
 *
 * @returns {string|null} 当次 run 目录绝对路径。
 */
function resolveTestRunDirectory() {
  const runId = process.env['OPS_TEST_RUN_ID'] ?? '';
  if (!RUN_ID_PATTERN.test(runId)) return null;
  const runDir = join(REPO_ROOT, '.artifacts', 'ci', runId);
  return existsSync(runDir) ? runDir : null;
}

/** 把构建结果指针写回当次测试运行目录，供 release 摘要读取。 */
function writeRunPointer(release, releaseDir) {
  const runDir = resolveTestRunDirectory();
  if (runDir === null) return;
  writeJsonFile(join(runDir, 'release-build.json'), {
    schemaVersion: 1,
    releaseId: release.releaseId,
    releaseDir: toPosixPath(releaseDir),
    releaseJson: toPosixPath(join(releaseDir, 'release.json')),
    buildInfo: toPosixPath(join(releaseDir, 'build-info.json')),
    artifactsBuilt: release.artifacts.length,
    dirty: release.dirty,
    commit: release.commit,
    builtAt: release.builtAt,
  });
}

/**
 * 在 release profile 内构建前确认前序门禁全部通过，避免在失败门禁上产出可部署 bundle。
 *
 * @throws {CiError} 报告缺失或前序适配器存在失败/超时/跳过时抛出。
 */
function assertPriorGatesPassed() {
  const runDir = resolveTestRunDirectory();
  if (runDir === null) return;
  const reportPath = join(runDir, 'report.json');
  if (!existsSync(reportPath)) {
    throw new CiError('precondition: 当次运行报告不存在，拒绝构建 release bundle', EXIT.PREREQ);
  }
  let report;
  try {
    report = JSON.parse(readFileSync(reportPath, 'utf8'));
  } catch (error) {
    throw new CiError(`precondition: 当次运行报告无法解析：${error?.message ?? error}`, EXIT.PREREQ);
  }
  if (report?.profile !== 'release' || !Array.isArray(report.adapters)) {
    throw new CiError('precondition: 当次运行报告不是 release profile，拒绝构建', EXIT.PREREQ);
  }
  const blocking = report.adapters.filter((adapter) => adapter?.status !== 'passed');
  if (blocking.length > 0) {
    const detail = blocking.map((adapter) => `${adapter.id}:${adapter.status}`).join('、');
    throw new CiError(`前序门禁未全部通过（${detail}），拒绝构建 release bundle`, EXIT.FAILED);
  }
}

/**
 * 构建并发布一个 release bundle。
 *
 * @param {{releaseId: string|null, allowDirty: boolean, assetBaseUrl: string|null}} options 参数。
 * @returns {Promise<number>} 退出码。
 * @throws {CiError} 任一前置或构建步骤失败时抛出。
 */
async function runBuild(options) {
  const startedAtMs = Date.now();
  const bundleBudgetMs = resolveBundleBudgetMs(process.env);
  const deadlineAtMs = startedAtMs + bundleBudgetMs;
  assertBuildHost();
  const toolchain = assertToolchain();
  const gitFacts = readGitFacts();

  if (gitFacts.dirty && !options.allowDirty) {
    const preview = gitFacts.statusLines.slice(0, 10).join('\n');
    throw new CiError(
      `工作树不干净（${gitFacts.statusLines.length} 项改动）；正式构建要求干净树。显式允许请加 --allow-dirty：\n${preview}`,
      EXIT.REFUSED,
    );
  }

  const shortSha = runCapture('git', ['rev-parse', '--short=12', 'HEAD']);
  const releaseId = validateReleaseId(
    options.releaseId ?? `local-${shortSha}${gitFacts.dirty ? '-dirty' : ''}`,
  );
  const assetBaseUrl = normalizeAssetBaseUrl(options.assetBaseUrl);
  const source = resolveBuildSource({
    requested: options.source,
    env: process.env,
    releaseId,
    dirty: gitFacts.dirty,
  });
  const builtAt = new Date().toISOString();
  assertPriorGatesPassed();

  const localBaseImageId = inspectLocalBaseImage();
  if (localBaseImageId) {
    log(`基础镜像 ${BASE_IMAGE_REFERENCE} 已就绪（id=${localBaseImageId}）`);
  } else {
    log(`WARN  本地缺少固定基础镜像 ${BASE_IMAGE_REFERENCE}；构建时将尝试从 registry 拉取`);
  }
  log(`release-id=${releaseId} commit=${gitFacts.commit} branch=${gitFacts.branch} dirty=${gitFacts.dirty} source=${source}`);
  log(
    `下载源：npm=${process.env['NPM_REGISTRY'] ?? 'https://registry.npmmirror.com（.npmrc/Dockerfile 默认）'} ` +
      `apt=${process.env['APT_MIRROR'] ?? 'mirrors.aliyun.com（Dockerfile 默认）'} ` +
      `playwright=${process.env['PLAYWRIGHT_DOWNLOAD_HOST'] ?? 'https://cdn.npmmirror.com/binaries/playwright（Dockerfile 默认）'}`,
  );
  log(
    `超时预算：bundle=${formatDuration(bundleBudgetMs)}（OPS_BUNDLE_BUDGET_MS 可调）、` +
      'API/Worker 镜像单镜像 ≤600s、renderer ≤900s、pnpm deploy ≤600s',
  );
  if (gitFacts.dirty) {
    log('WARN  脏工作树：产物元数据记录 dirty=true，不得作为正式发布来源');
  }

  acquireBuildLock();
  let stagingDir = null;
  let buildContextDir = null;
  try {
    const prepared = prepareStaging(releaseId);
    stagingDir = prepared.stagingDir;
    const logsDir = prepared.logsDir;
    log(`staging=${toPosixPath(stagingDir)}`);

    const steps = [];
    await runStep(
      steps,
      {
        name: 'dependencies',
        label: '依赖安装（锁定文件）',
        timeoutMs: 600_000,
        deadlineAtMs,
        command: 'pnpm',
        args: ['install', '--frozen-lockfile', '--prefer-offline'],
      },
      logsDir,
    );
    await runStep(
      steps,
      {
        name: 'workspace-build',
        label: '工作区 TypeScript 构建',
        timeoutMs: 600_000,
        deadlineAtMs,
        command: 'pnpm',
        args: ['-w', 'build'],
      },
      logsDir,
    );

    const migrations = await buildMigrationsPackage({
      stagingDir,
      logsDir,
      steps,
      releaseId,
      commit: gitFacts.commit,
      builtAt,
      deadlineAtMs,
    });
    const site = await buildSitePackage({
      stagingDir,
      logsDir,
      steps,
      releaseId,
      assetBaseUrl,
      deadlineAtMs,
    });
    const controlPlane = await buildControlPlanePackage({
      stagingDir,
      logsDir,
      steps,
      releaseId,
      commit: gitFacts.commit,
      deadlineAtMs,
    });
    const seed = await buildSeedPackage({
      stagingDir,
      logsDir,
      steps,
      releaseId,
      commit: gitFacts.commit,
      deadlineAtMs,
    });

    const context = prepareBuildContext(steps);
    buildContextDir = context.contextDir;
    const app = await buildAppImages({
      stagingDir,
      logsDir,
      steps,
      releaseId,
      contextDir: context.contextDir,
      deadlineAtMs,
    });
    const renderer = await buildRendererImage({
      stagingDir,
      logsDir,
      steps,
      releaseId,
      contextDir: context.contextDir,
      deadlineAtMs,
    });
    rmSync(context.contextDir, { recursive: true, force: true });
    buildContextDir = null;

    const artifactFiles = [
      { kind: 'app-images', description: 'API 与 Worker 镜像（docker save）', ...app },
      { kind: 'renderer-image', description: 'renderer 镜像（docker save）', ...renderer },
      { kind: 'site', description: '站点生产构建产物', ...site },
      { kind: 'migrations', description: '有序迁移脚本与校验清单', ...migrations },
      {
        kind: 'control-plane',
        description: '宿主控制面脚本、systemd 单元、compose 与 env 模板',
        fileName: controlPlane.fileName,
        outputPath: controlPlane.outputPath,
      },
      {
        kind: 'seed',
        description: 'minimal seed SQL 与清单（fresh 部署执行）',
        fileName: seed.fileName,
        outputPath: seed.outputPath,
      },
    ];
    const releaseDir = join(RELEASES_ROOT, releaseId);
    const artifacts = [];
    for (const entry of artifactFiles) {
      const sha256 = await hashFile(entry.outputPath);
      const sizeBytes = statSync(entry.outputPath).size;
      if (sizeBytes === 0) throw new CiError(`产物为空：${entry.fileName}`, EXIT.FAILED);
      artifacts.push({
        kind: entry.kind,
        name: entry.fileName,
        description: entry.description,
        sha256,
        sizeBytes,
        path: toPosixPath(join(releaseDir, entry.fileName)),
      });
    }

    const gitAfterBuild = readGitFacts();
    // build-info 是公开元数据：站点资源基址只作为构建输入，不写入该文件；
    // 部署侧从已校验的站点入口推导资源基址。
    const buildInfo = {
      schemaVersion: 1,
      releaseId,
      tag: releaseId,
      source,
      commit: gitFacts.commit,
      branch: gitFacts.branch,
      dirty: gitFacts.dirty,
      builtAt,
      node: toolchain.node,
      pnpm: toolchain.pnpm,
      docker: toolchain.docker,
      platform: `${osPlatform()}-${process.arch}`,
      baseImage: {
        reference: BASE_IMAGE_REFERENCE,
        localImageId: localBaseImageId,
      },
      buildContext: { files: context.stats.files, bytes: context.stats.bytes },
      artifacts,
      images: {
        app: {
          file: app.fileName,
          api: app.api,
          worker: app.worker,
          dockerfiles: app.dockerfiles,
        },
        renderer: {
          file: renderer.fileName,
          image: renderer.image,
          dockerfile: renderer.dockerfile,
        },
      },
      site: {
        file: site.fileName,
        ...site.metadata,
      },
      migrations: {
        file: migrations.fileName,
        count: migrations.manifest.count,
        latestVersion: migrations.manifest.latestVersion,
        manifestSha256: hashText(`${JSON.stringify(migrations.manifest, null, 2)}\n`),
        aggregateSha256: migrations.manifest.aggregateSha256,
      },
      controlPlane: controlPlane.metadata,
      seed: seed.metadata,
      steps,
      totalDurationMs: Date.now() - startedAtMs,
    };

    const sortedArtifacts = [...artifacts].sort((left, right) =>
      left.name < right.name ? -1 : left.name > right.name ? 1 : 0,
    );
    const sumsText = `${sortedArtifacts.map((artifact) => `${artifact.sha256}  ${artifact.name}`).join('\n')}\n`;
    writeJsonFile(join(stagingDir, 'build-info.json'), buildInfo);
    writeFileSync(join(stagingDir, 'SHA256SUMS'), sumsText, 'utf8');

    const verification = await verifyBundle({
      artifacts,
      stagingDir,
      buildInfo,
      sumsText,
      gitFacts,
      gitAfter: gitAfterBuild,
    });
    const buildInfoText = readFileSync(join(stagingDir, 'build-info.json'), 'utf8');
    const release = {
      schemaVersion: 1,
      releaseId,
      tag: releaseId,
      source,
      commit: gitFacts.commit,
      branch: gitFacts.branch,
      dirty: gitFacts.dirty,
      builtAt,
      node: toolchain.node,
      pnpm: toolchain.pnpm,
      artifacts,
      buildInfo: { name: 'build-info.json', sha256: hashText(buildInfoText) },
      checksums: { name: 'SHA256SUMS', sha256: hashText(sumsText) },
      logs: 'logs/',
      verification,
    };
    writeJsonFile(join(stagingDir, 'release.json'), release);

    const readback = JSON.parse(readFileSync(join(stagingDir, 'release.json'), 'utf8'));
    if (
      readback.releaseId !== releaseId ||
      readback.commit !== gitFacts.commit ||
      readback.artifacts?.length !== artifacts.length ||
      readback.verification?.status !== 'passed'
    ) {
      throw new CiError('release.json 回读校验失败', EXIT.FAILED);
    }

    const finalDir = releaseDir;
    if (dirname(finalDir) !== RELEASES_ROOT) {
      throw new CiError(`release 目录越界：${finalDir}`, EXIT.FAILED);
    }
    rmSync(finalDir, { recursive: true, force: true });
    renameSync(stagingDir, finalDir);
    stagingDir = null;

    const summaryLines = [
      `releaseId=${releaseId}`,
      `commit=${gitFacts.commit}`,
      `branch=${gitFacts.branch}`,
      `dirty=${gitFacts.dirty}`,
      `source=${source}`,
      `builtAt=${builtAt}`,
      `node=${toolchain.node}`,
      `pnpm=${toolchain.pnpm}`,
      `docker=${toolchain.docker}`,
      `artifactsBuilt=${artifacts.length}`,
      `releaseDir=${toPosixPath(finalDir)}`,
      `totalDuration=${formatDuration(Date.now() - startedAtMs)}`,
      ...artifacts.map(
        (artifact) =>
          `artifact ${artifact.kind} name=${artifact.name} sha256=${artifact.sha256} bytes=${artifact.sizeBytes}`,
      ),
    ];
    writeFileSync(join(finalDir, 'logs', 'summary.log'), `${summaryLines.join('\n')}\n`, 'utf8');
    writeRunPointer(release, finalDir);

    log(`完成：release-id=${releaseId} artifacts=${artifacts.length} 用时=${formatDuration(Date.now() - startedAtMs)}`);
    for (const artifact of artifacts) {
      log(`产物 ${artifact.kind}：${artifact.name}（${(artifact.sizeBytes / 1024 / 1024).toFixed(1)}MiB）`);
    }
    log(`bundle=${toPosixPath(finalDir)}`);
    log('未推送 registry、未传输、未部署');
    return EXIT.OK;
  } finally {
    if (buildContextDir !== null) rmSync(buildContextDir, { recursive: true, force: true });
    releaseBuildLock();
    if (stagingDir !== null) {
      log(`保留失败现场：${toPosixPath(stagingDir)}（日志 ${toPosixPath(join(stagingDir, 'logs'))}）`);
    }
  }
}

/** 入口：解析参数并执行构建。 */
async function main() {
  let options;
  try {
    options = parseArguments(process.argv.slice(2));
  } catch (error) {
    logError(error.message);
    process.stderr.write('[ops ci] 使用 `ops ci --help` 查看用法。\n');
    return EXIT.USAGE;
  }
  if (options.help) {
    printHelp();
    return EXIT.OK;
  }
  try {
    return await runBuild(options);
  } catch (error) {
    if (error instanceof CiError) {
      logError(error.message);
      return error.exitCode;
    }
    logError(String(error?.stack ?? error));
    return EXIT.FAILED;
  }
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1]) {
  main()
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error) => {
      process.stderr.write(`[ops ci] 未处理异常：${error?.stack ?? error}\n`);
      process.exitCode = EXIT.FAILED;
    });
}
