#!/usr/bin/env node
/**
 * `release` profile 的结果聚合、产物校验与边界声明。
 *
 * 职责：在 `release` 适配器步骤中读取同一 run 的 `report.json`、`release-build.json` 与构建出的
 * release bundle，按 ci/db/render/e2e/docs 分组汇总前序适配器的状态、退出码与耗时，独立复算
 * 全部可部署资产（含控制面归档）的 SHA-256，写入 `release-summary.json`，并输出产物数量、路径、dirty 标志、
 * 校验结果与尚未纳入的发布/部署边界。
 *
 * 边界：不构建镜像/站点/迁移包，不重新生成 `SHA256SUMS`/`build-info`，不发布、不上传、不部署；
 * 不读取或改写其他适配器的断言与日志；不访问网络与数据库。
 *
 * 依赖方向：只使用 Node 内置模块读取 `.artifacts/ci/<runId>/` 与 `.artifacts/releases/<id>/`，
 * 写同 run 摘要；由 `scripts/ci/adapters/release.mjs` 注入 runId/profile；不导入入口、注册表或
 * 业务源码。
 *
 * 关键不变量：
 * - 只读当次 run 的报告与当次 run 指针指向的 bundle，不合并历史 run；
 * - 前序任一失败/超时/阻塞性跳过都使摘要退出 1，且列出具体适配器与失败原因；
 * - 产物必须真实存在、非空、摘要与 `SHA256SUMS`/`release.json`/`build-info.json` 一致，
 *   commit/dirty 必须与当次报告一致；不一致时摘要退出 1，不得伪造 artifactsBuilt；
 * - 构建来源接受 `github-release`/`local-fallback`；构建后镜像扫描报告缺失或不可读时记录
 *   `not-recorded`/`invalid-report`，不当作通过；
 * - 上传与部署仍为 deferred；摘要文件与退出码来自同一份计算，缺少输入按 precondition 退出 4。
 */

import { createHash } from 'node:crypto';
import { createReadStream, existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

/** 仓库根目录：本模块位于 `<repo>/scripts/ci/`。 */
const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url)).replace(/[\\/]$/u, '');

/** 适配器分组：与 `profiles.mjs` 中 release profile 的组成一致。 */
const STAGES = [
  { id: 'ci', title: 'ci（typecheck/lint/ui-framework/unit/site/secrets）', adapters: ['typecheck', 'lint', 'ui-framework', 'unit', 'site', 'secrets'] },
  { id: 'db', title: 'db（一次性 PostgreSQL + 集成测试）', adapters: ['db'] },
  { id: 'render', title: 'render（Clay/golden/WebKit 渲染回归）', adapters: ['render'] },
  { id: 'e2e', title: 'e2e（预览栈 + 隔离浏览器关键旅程）', adapters: ['e2e'] },
  { id: 'docs', title: 'docs（文档审计/生成同步/站点构建）', adapters: ['docs'] },
];

/** 未纳入本 profile 的发布与部署步骤；必须显式列出，不能用通过结果掩盖。 */
const DEFERRED = [
  {
    item: 'GitHub Release 上传（Step 6）',
    detail: '本 profile 只在本地构建并校验 release bundle，不创建 Release、不上传可分发资产。',
  },
  {
    item: '部署与回滚（Step 3）',
    detail: '本 profile 不执行 `ops deploy`/回滚；部署只消费校验通过的 bundle。',
  },
];

/** artifact 名称允许字符；用于阻止路径穿越。 */
const ARTIFACT_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u;

/** 摘要允许字符与长度。 */
const SHA256_PATTERN = /^[0-9a-f]{64}$/u;

/** 输出带统一前缀的日志行。 */
function log(message) {
  process.stdout.write(`[release-summary] ${message}\n`);
}

/** 输出错误并保留在 stderr。 */
function logError(message) {
  process.stderr.write(`[release-summary] ${message}\n`);
}

/** 把绝对路径转成仓库相对 POSIX 路径。 */
function toPosix(filePath) {
  return filePath.split(sep).join('/');
}

/** 读取必需环境变量；缺失或非法时视为调用错误。 */
function readEnv(name, pattern) {
  const value = process.env[name] ?? '';
  if (!pattern.test(value)) {
    throw new Error(`precondition: 缺少或非法的 ${name}（由 release 适配器注入）`);
  }
  return value;
}

/** 读取当次报告；缺失或格式不符按 precondition 处理。 */
function readReport(runId) {
  const reportPath = join(REPO_ROOT, '.artifacts', 'ci', runId, 'report.json');
  if (!existsSync(reportPath)) {
    throw new Error(`precondition: 报告不存在：${toPosix(relative(REPO_ROOT, reportPath))}`);
  }
  let report;
  try {
    report = JSON.parse(readFileSync(reportPath, 'utf8'));
  } catch (error) {
    throw new Error(`precondition: 报告无法解析：${error?.message ?? error}`);
  }
  if (report?.profile !== 'release') {
    throw new Error(`precondition: 报告 profile=${String(report?.profile)}，非 release`);
  }
  if (!Array.isArray(report.adapters)) {
    throw new Error('precondition: 报告缺少 adapters 数组');
  }
  return { report, reportPath };
}

/** 校验 bundle 相对路径位于 `.artifacts/releases/` 下，防止读取任意文件。 */
function resolveBundlePath(relativePath) {
  if (
    typeof relativePath !== 'string' ||
    !relativePath.startsWith('.artifacts/releases/') ||
    relativePath.includes('..') ||
    relativePath.includes('\\')
  ) {
    throw new Error(`precondition: bundle 路径非法：${String(relativePath)}`);
  }
  const absolutePath = join(REPO_ROOT, relativePath);
  const relativeToRoot = toPosix(relative(REPO_ROOT, absolutePath));
  if (!relativeToRoot.startsWith('.artifacts/releases/')) {
    throw new Error(`precondition: bundle 路径越界：${relativePath}`);
  }
  return absolutePath;
}

/**
 * 读取构建步骤写回的指针与对应的 bundle 元数据。
 *
 * @param {string} runId 当次 runId。
 * @param {Object} report 当次报告。
 * @returns {{pointer: Object, release: Object, buildInfo: Object, releaseDir: string}} bundle 事实。
 * @throws {Error} 指针/元数据缺失、路径非法或 commit/dirty 绑定不一致时抛出（precondition）。
 */
function readReleaseBuild(runId, report) {
  const pointerPath = join(REPO_ROOT, '.artifacts', 'ci', runId, 'release-build.json');
  if (!existsSync(pointerPath)) {
    throw new Error(
      `precondition: 构建结果指针不存在：${toPosix(relative(REPO_ROOT, pointerPath))}（ops ci 未成功完成）`,
    );
  }
  let pointer;
  try {
    pointer = JSON.parse(readFileSync(pointerPath, 'utf8'));
  } catch (error) {
    throw new Error(`precondition: 构建结果指针无法解析：${error?.message ?? error}`);
  }
  const releaseDir = resolveBundlePath(pointer.releaseDir);
  const releasePath = resolveBundlePath(pointer.releaseJson);
  const buildInfoPath = resolveBundlePath(pointer.buildInfo);
  if (join(releaseDir, 'release.json') !== releasePath) {
    throw new Error('precondition: 指针中的 release.json 与 bundle 目录不一致');
  }
  if (!existsSync(releasePath) || !existsSync(buildInfoPath)) {
    throw new Error('precondition: bundle 缺少 release.json 或 build-info.json');
  }
  let release;
  let buildInfo;
  try {
    release = JSON.parse(readFileSync(releasePath, 'utf8'));
  } catch (error) {
    throw new Error(`precondition: release.json 无法解析：${error?.message ?? error}`);
  }
  try {
    buildInfo = JSON.parse(readFileSync(buildInfoPath, 'utf8'));
  } catch (error) {
    throw new Error(`precondition: build-info.json 无法解析：${error?.message ?? error}`);
  }
  if (release.releaseId !== pointer.releaseId || buildInfo.releaseId !== pointer.releaseId) {
    throw new Error('precondition: bundle 的 release-id 不一致');
  }
  if (release.tag !== release.releaseId || buildInfo.tag !== release.releaseId) {
    throw new Error('precondition: bundle 的 tag 与 release-id 不一致');
  }
  if (release.commit !== report.commit || buildInfo.commit !== report.commit) {
    throw new Error(
      `precondition: bundle commit=${String(release.commit)} 与当次报告 commit=${String(report.commit)} 不一致`,
    );
  }
  if (release.dirty !== report.worktreeDirty) {
    throw new Error(
      `precondition: bundle dirty=${String(release.dirty)} 与当次报告 worktreeDirty=${String(report.worktreeDirty)} 不一致`,
    );
  }
  if (!['github-release', 'local-fallback'].includes(release.source) || release.verification?.status !== 'passed') {
    throw new Error(
      `precondition: bundle 不是合法构建来源或未通过内部校验（source=${String(release.source)}）`,
    );
  }
  return { pointer, release, buildInfo, releaseDir };
}

/**
 * 计算文件 SHA-256。
 *
 * @param {string} filePath 文件绝对路径。
 * @returns {Promise<string>} 小写十六进制摘要。
 */
function hashFile(filePath) {
  return new Promise((resolvePromise, rejectPromise) => {
    const hash = createHash('sha256');
    const stream = createReadStream(filePath);
    stream.on('error', rejectPromise);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolvePromise(hash.digest('hex')));
  });
}

/**
 * 独立复算全部可部署资产的摘要，并与 SHA256SUMS、release.json、build-info.json 交叉核对。
 *
 * @param {{releaseDir: string, release: Object, buildInfo: Object}} bundle bundle 事实。
 * @returns {Promise<{status: string, artifactsChecked: number, sumsEntries: number, commitBinding: boolean, dirtyFlag: boolean}>} 校验摘要。
 * @throws {Error} 任一文件缺失、摘要不符或清单不一致时抛出（verification）。
 */
async function verifyArtifacts({ releaseDir, release, buildInfo }) {
  if (!Array.isArray(release.artifacts) || release.artifacts.length === 0) {
    throw new Error('verification: release.json 没有产物清单');
  }
  if (!Array.isArray(buildInfo.artifacts) || buildInfo.artifacts.length !== release.artifacts.length) {
    throw new Error('verification: build-info.json 的产物清单与 release.json 不一致');
  }
  const sumsPath = join(releaseDir, 'SHA256SUMS');
  if (!existsSync(sumsPath)) {
    throw new Error('verification: bundle 缺少 SHA256SUMS');
  }
  const sums = new Map();
  for (const line of readFileSync(sumsPath, 'utf8').split('\n')) {
    if (line.trim().length === 0) continue;
    const match = /^([0-9a-f]{64}) {2}([^/\\]+)$/u.exec(line.trim());
    if (!match) throw new Error(`verification: SHA256SUMS 行格式非法：${line.trim()}`);
    sums.set(match[2], match[1]);
  }
  if (sums.size !== release.artifacts.length) {
    throw new Error(`verification: SHA256SUMS 条目数=${sums.size}，产物数=${release.artifacts.length}`);
  }

  const buildInfoByName = new Map(
    buildInfo.artifacts.map((artifact) => [artifact?.name, artifact]),
  );
  for (const artifact of release.artifacts) {
    if (typeof artifact?.name !== 'string' || !ARTIFACT_NAME_PATTERN.test(artifact.name)) {
      throw new Error(`verification: 产物名非法：${String(artifact?.name)}`);
    }
    if (!SHA256_PATTERN.test(String(artifact.sha256))) {
      throw new Error(`verification: 产物摘要格式非法：${artifact.name}`);
    }
    const filePath = join(releaseDir, artifact.name);
    if (!existsSync(filePath)) {
      throw new Error(`verification: 产物文件不存在：${artifact.name}`);
    }
    const sizeBytes = statSync(filePath).size;
    if (sizeBytes <= 0 || sizeBytes !== artifact.sizeBytes) {
      throw new Error(`verification: 产物大小不符：${artifact.name} ${sizeBytes} != ${artifact.sizeBytes}`);
    }
    const sha256 = await hashFile(filePath);
    if (sha256 !== artifact.sha256) {
      throw new Error(`verification: 产物摘要不符：${artifact.name}`);
    }
    if (sums.get(artifact.name) !== sha256) {
      throw new Error(`verification: SHA256SUMS 与产物不符：${artifact.name}`);
    }
    const fromBuildInfo = buildInfoByName.get(artifact.name);
    if (fromBuildInfo?.sha256 !== sha256 || fromBuildInfo?.sizeBytes !== sizeBytes) {
      throw new Error(`verification: build-info 与产物不符：${artifact.name}`);
    }
  }
  for (const name of sums.keys()) {
    if (!release.artifacts.some((artifact) => artifact.name === name)) {
      throw new Error(`verification: SHA256SUMS 含未登记产物：${name}`);
    }
  }
  return {
    status: 'passed',
    artifactsChecked: release.artifacts.length,
    sumsEntries: sums.size,
    commitBinding: true,
    dirtyFlag: true,
  };
}

/** 判断适配器是否失败或阻塞。 */
function adapterFailed(adapter) {
  return adapter.status === 'failed' || adapter.status === 'timeout';
}

/** 判断跳过是否阻塞；release profile 没有允许跳过的情形。 */
function adapterSkipped(adapter) {
  return adapter.status === 'skipped';
}

/**
 * 读取构建后镜像扫描报告；文件缺失时返回未记录，不把“没有报告”当作通过。
 *
 * @param {string} runId 当次 runId。
 * @returns {Object} 镜像扫描摘要（状态、阻断数、镜像数、缺口数）。
 */
function readImageScan(runId) {
  const path = join(REPO_ROOT, '.artifacts', 'ci', runId, 'image-scan.json');
  if (!existsSync(path)) {
    return { status: 'not-recorded', blocking: 0, images: 0, gaps: 1 };
  }
  try {
    const report = JSON.parse(readFileSync(path, 'utf8'));
    const scan = report?.imageScan;
    return {
      status: typeof scan?.status === 'string' ? scan.status : 'unknown',
      blocking: Number.isInteger(scan?.blocking) ? scan.blocking : 0,
      images: Array.isArray(scan?.images) ? scan.images.length : 0,
      gaps: Array.isArray(report?.gaps) ? report.gaps.length : 0,
      report: toPosix(relative(REPO_ROOT, path)),
    };
  } catch {
    return { status: 'invalid-report', blocking: 0, images: 0, gaps: 1 };
  }
}

/** 从适配器结果生成摘要条目。 */
function summarizeAdapter(adapter) {
  return {
    id: adapter.id,
    title: adapter.title,
    status: adapter.status,
    exitCode: adapter.exitCode ?? null,
    durationMs: adapter.durationMs ?? 0,
    ...(adapter.skipReason ? { skipReason: adapter.skipReason } : {}),
    ...(adapter.failure?.message ? { failure: adapter.failure.message } : {}),
  };
}

/** 主流程：读取报告与 bundle → 分组汇总 → 独立校验 → 写摘要 → 退出码。 */
async function main() {
  const runId = readEnv('OPS_TEST_RUN_ID', /^[A-Za-z0-9-]{1,64}$/u);
  readEnv('OPS_TEST_PROFILE', /^release$/u);

  const { report, reportPath } = readReport(runId);
  const { pointer, release, buildInfo, releaseDir } = readReleaseBuild(runId, report);
  const imageScan = readImageScan(runId);
  const adapters = report.adapters.map(summarizeAdapter);
  const byId = new Map(adapters.map((adapter) => [adapter.id, adapter]));
  const failed = adapters.filter((adapter) => adapter.status === 'failed' || adapter.status === 'timeout');
  const skipped = adapters.filter((adapter) => adapter.status === 'skipped');
  const passed = adapters.filter((adapter) => adapter.status === 'passed');

  const stages = STAGES.map((stage) => {
    const entries = stage.adapters.map((id) => byId.get(id)).filter(Boolean);
    return {
      id: stage.id,
      title: stage.title,
      adapters: entries.map((entry) => entry.id),
      executed: entries.length,
      passed: entries.filter((entry) => entry.status === 'passed').length,
      failed: entries.filter((entry) => adapterFailed(entry)).length,
      skipped: entries.filter((entry) => adapterSkipped(entry)).length,
      durationMs: entries.reduce((total, entry) => total + (entry.durationMs ?? 0), 0),
    };
  });

  const reportStartedAtMs = Date.parse(report.startedAt);
  const elapsedMs = Number.isFinite(reportStartedAtMs) ? Math.max(0, Date.now() - reportStartedAtMs) : 0;
  log(`runId=${runId} commit=${report.commit} worktreeDirty=${report.worktreeDirty}`);
  log(`聚合：total=${adapters.length} passed=${passed.length} failed=${failed.length} skipped=${skipped.length} elapsedMs=${elapsedMs}`);
  for (const stage of stages) {
    log(
      `阶段 ${stage.id}：executed=${stage.executed} passed=${stage.passed} failed=${stage.failed} skipped=${stage.skipped} ${stage.durationMs}ms`,
    );
  }
  for (const adapter of adapters) {
    log(
      `适配器 ${adapter.id}：${adapter.status} exit=${adapter.exitCode ?? '-'} ${adapter.durationMs}ms` +
        `${adapter.failure ? ` 失败=${adapter.failure}` : ''}${adapter.skipReason ? ` 跳过=${adapter.skipReason}` : ''}`,
    );
  }

  let artifactVerification;
  try {
    artifactVerification = await verifyArtifacts({ releaseDir, release, buildInfo });
  } catch (error) {
    artifactVerification = { status: 'failed', message: String(error?.message ?? error) };
  }

  const summary = {
    schemaVersion: 1,
    runId,
    profile: 'release',
    commit: report.commit,
    branch: report.branch,
    worktreeDirty: report.worktreeDirty,
    generatedAt: new Date().toISOString(),
    report: toPosix(relative(REPO_ROOT, reportPath)),
    elapsedMs,
    adapters,
    stages,
    artifactsBuilt: release.artifacts.length,
    artifactsDirty: release.dirty,
    artifactReleaseId: release.releaseId,
    artifactSource: release.source,
    artifactDir: toPosix(relative(REPO_ROOT, releaseDir)),
    artifactBuildInfo: pointer.buildInfo,
    artifactChecksums: `${toPosix(relative(REPO_ROOT, releaseDir))}/SHA256SUMS`,
    artifacts: release.artifacts.map((artifact) => ({
      kind: artifact.kind,
      name: artifact.name,
      sha256: artifact.sha256,
      sizeBytes: artifact.sizeBytes,
    })),
    artifactVerification,
    imageScan,
    deferred: DEFERRED,
    outcome: 'passed',
  };

  const buildOk = artifactVerification.status === 'passed';
  summary.outcome = failed.length === 0 && skipped.length === 0 && buildOk ? 'passed' : 'failed';
  const summaryPath = join(REPO_ROOT, '.artifacts', 'ci', runId, 'release-summary.json');
  writeFileSync(summaryPath, `${JSON.stringify(summary, null, 2)}\n`, 'utf8');

  if (buildOk) {
    log(
      `artifactsBuilt=${summary.artifactsBuilt} deferred=${DEFERRED.length} artifactsDirty=${release.dirty} ` +
        `releaseId=${release.releaseId} buildSource=${release.source} verification=passed`,
    );
    log(
      `imageScan=${imageScan.status} images=${imageScan.images} blocking=${imageScan.blocking} gaps=${imageScan.gaps}`,
    );
    log(`artifactDir=${summary.artifactDir}`);
    for (const artifact of summary.artifacts) {
      log(`artifact ${artifact.kind} name=${artifact.name} sha256=${artifact.sha256} bytes=${artifact.sizeBytes}`);
    }
  } else {
    log(
      `artifactsBuilt=0 deferred=${DEFERRED.length} artifactsDirty=${release.dirty} ` +
        `releaseId=${release.releaseId} verification=failed`,
    );
    logError(`产物校验失败：${artifactVerification.message ?? '未知原因'}`);
  }
  for (const entry of DEFERRED) log(`deferred: ${entry.item} — ${entry.detail}`);
  log(`release-summary：${toPosix(relative(REPO_ROOT, summaryPath))}`);

  if (failed.length > 0 || skipped.length > 0) {
    for (const adapter of [...failed, ...skipped]) {
      logError(
        `失败定位：${adapter.id} status=${adapter.status} exit=${adapter.exitCode ?? '-'}` +
          `${adapter.failure ? `：${adapter.failure}` : ''}${adapter.skipReason ? `：${adapter.skipReason}` : ''}`,
      );
    }
    logError('结果：聚合失败（存在失败/超时/阻塞性跳过；不产生可部署 release bundle）');
    process.exitCode = 1;
    return;
  }
  if (!buildOk) {
    logError('结果：产物校验失败（不产生可部署 release bundle）');
    process.exitCode = 1;
    return;
  }

  log('结果：聚合通过，release bundle 已构建并通过独立摘要校验；未上传、未部署');
  process.exitCode = 0;
}

main().catch((error) => {
  logError(String(error?.message ?? error));
  process.exitCode = String(error?.message ?? error).includes('precondition:') ? 4 : 1;
});
