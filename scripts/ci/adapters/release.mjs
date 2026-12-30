#!/usr/bin/env node
/**
 * `release` 适配器：在发布门禁之后构建本地 release bundle，并聚合当次 run 的结果与边界。
 *
 * 职责：在 `release` profile 的最后阶段串行执行：
 * 1. `ops ci --allow-dirty` 构建与 GitHub Release 同口径的本地 release bundle（app/renderer
 *    镜像、站点、迁移包、`SHA256SUMS`、`build-info.json`、`release.json`）；
 * 2. `scripts/ci/release-summary.mjs` 读取同一 run 的 `report.json` 与构建结果指针，按
 *    ci/db/render/e2e/docs 分组汇总状态、耗时，输出产物数量、路径、dirty 标志与校验结果。
 *
 * 边界：不直接调用 Docker/pnpm/tar，不实现构建逻辑，不发布、不上传 GitHub Release、不部署；
 * 不重跑底层 profile，不修改前序适配器的结果与日志；构建失败时不伪造产物或摘要。
 *
 * 依赖方向：只声明命令与元数据；构建实现位于 `scripts/ci/release-build.mjs`（经 `ops ci` 分发），
 * 聚合逻辑位于 `scripts/ci/release-summary.mjs`；不导入入口、注册表、profile 定义或业务源码。
 *
 * 关键不变量：
 * - 只在 `release` profile 中执行；步骤读取当次 run 的 runId，不读取历史运行；
 * - 任一前序适配器失败/超时/阻塞性跳过都使聚合步骤退出 1，release profile 随之为失败；
 * - 构建步骤固定要求工作树状态可记录：`--allow-dirty` 只允许构建并记录 dirty，不改变产物内容；
 * - 发布构建的站点基址由 `OPS_ASSET_BASE_URL` 显式提供；`OPS_REQUIRE_ASSET_BASE_URL=1` 时缺失或非 https 即拒绝；
 * - 构建来源由 `OPS_BUILD_SOURCE` 显式给出（release workflow 设 `github-release`），未设置时保留
 *   `local-fallback`，不在适配器内根据主机猜测；
 * - 上传 GitHub Release 与部署/回滚仍不在本 profile 内，摘要必须显式列出这些 deferred 项。
 */

import { fileURLToPath } from 'node:url';

/** 仓库根目录；用于定位公开入口与聚合脚本。 */
const REPO_ROOT = fileURLToPath(new URL('../../..', import.meta.url)).replace(/[\\/]$/u, '');

/** release 聚合脚本；与适配器同属编排层。 */
const RELEASE_SUMMARY_SCRIPT = fileURLToPath(new URL('../release-summary.mjs', import.meta.url));

/** 供应链扫描入口（依赖漏洞、镜像来源固定与可选镜像扫描）。 */
const SECURITY_SCAN_SCRIPT = fileURLToPath(new URL('../../security/scan.mjs', import.meta.url));

/** 公开构建入口；平台差异由 `ops ci` 与 `.nvmrc` 解析处理。 */
const OPS_ENTRY = `${REPO_ROOT}/infra/prod/scripts/ops.sh`;

/** 可选 release-id；GitHub Release 链可用 tag 覆盖本地默认的 `local-<短提交>`。 */
function resolveReleaseId() {
  const value = (process.env['OPS_RELEASE_ID'] ?? '').trim();
  return /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/u.test(value) ? value : null;
}

/** 可选站点基址；发布 workflow 用生产 CDN 基址显式覆盖默认同源构建。 */
function resolveAssetBaseUrl() {
  const value = (process.env['OPS_ASSET_BASE_URL'] ?? '').trim();
  return value.length > 0 ? value : null;
}

/** 发布构建是否要求显式站点基址；由 workflow 设置，防止漏传后静默回退同源。 */
function requiresAssetBaseUrl() {
  return (process.env['OPS_REQUIRE_ASSET_BASE_URL'] ?? '').trim() === '1';
}

/** 可选构建来源；只允许 build-info 的两个构建来源值，镜像来源不写入该字段。 */
function resolveBuildSource() {
  const value = (process.env['OPS_BUILD_SOURCE'] ?? '').trim();
  if (value.length === 0) return null;
  if (!['github-release', 'local-fallback'].includes(value)) {
    throw new Error(`OPS_BUILD_SOURCE 只支持 github-release/local-fallback：${value}`);
  }
  return value;
}

/**
 * release 适配器定义。
 *
 * 用途：为 `release` profile 提供本地 release bundle 构建、结果聚合、失败定位与发布边界声明；
 * 由注册表登记，由运行控制层在其它适配器之后串行执行。
 *
 * @remarks
 * - `buildPlan(context)` 只接受 `release` profile，并把 runId 注入构建与聚合步骤；
 * - 构建步骤调用 `ops ci --allow-dirty`；干净树时 `dirty=false`，脏树时如实记录；
 * - 聚合步骤读取当次 `report.json` 与 `release-build.json`，写入 `release-summary.json`；
 * - 不发布、不上传、不部署；deferred 列表只保留这两类边界。
 *
 * @type {import('../registry.mjs').AdapterDefinition}
 */
export default {
  id: 'release',
  title: '发布产物构建与门禁聚合',
  summary: '聚合 ci/db/render/e2e/docs 结果，构建并校验本地 release bundle，输出失败定位与发布边界。',
  status: 'ready',
  timeoutMs: 2_100_000,
  scopeSupport: false,
  resources: [],
  logFileName: 'release.log',
  commands: [
    'node scripts/security/scan.mjs --deps --static（依赖漏洞与镜像 digest；报告写 .artifacts/ci/<runId>/security-scan.json）',
    'bash infra/prod/scripts/ops.sh ci --allow-dirty [--asset-base-url <OPS_ASSET_BASE_URL>] [--source <OPS_BUILD_SOURCE>]（构建 .artifacts/releases/<release-id>/）',
    'node scripts/security/scan.mjs --images-from .artifacts/ci/<runId>/release-build.json（构建后镜像漏洞扫描；报告写 image-scan.json）',
    'node scripts/ci/release-summary.mjs（读取 .artifacts/ci/<runId>/report.json 与 release-build.json）',
    '写入 .artifacts/ci/<runId>/release-summary.json',
    'deferred：GitHub Release 上传（Step 6）、部署与回滚（Step 3）',
  ],
  prerequisites: [
    'release profile 的前序适配器已执行并写入当次 report.json',
    '本机是开发/构建机：Docker 可用、Node 24.16.0 与 pnpm 12.31.0 可解析',
    '依赖审计需要访问 npm registry；离线环境以 precondition（退出码 4）失败，不伪造通过',
    '镜像漏洞扫描需要本机存在 trivy/grype；缺失时构建后扫描记录 imageScan=unavailable 缺口',
  ],
  notes: [
    '依赖审计阻断阈值为 HIGH/CRITICAL；离线/registry 不可达时显式 precondition 失败。',
    '镜像来源固定校验覆盖外部 compose 镜像与 Dockerfile 基础镜像；仓库内应用镜像允许 release tag。',
    '本机无 trivy/grype 时镜像漏洞扫描记录缺口，不由本步伪造通过。',
    '只聚合同一 run 的结果，不重跑、不合并历史 run；前序失败/超时/阻塞跳过时聚合步骤失败。',
    '构建与发布分离：本步骤只产出并校验本地 bundle，不推送 registry、不传输、不部署。',
    '构建步骤受 bundle 总预算（默认 1800s）与单步超时约束；超时终止进程组并输出步骤/命令/超时值/日志尾部，不等待编排器兜底。',
    '干净树是正式发布前提；--allow-dirty 只用于实现期验证，摘要以 artifactsDirty 如实标注。',
    'GitHub Release 链可通过 OPS_RELEASE_ID=<tag> 让构建使用 tag 作为 release-id；未设置时使用 local-<短提交>。',
    '发布构建通过 OPS_ASSET_BASE_URL 传入站点基址；设置 OPS_REQUIRE_ASSET_BASE_URL=1 后缺失基址即拒绝，避免静默回退同源。',
    '构建来源通过 OPS_BUILD_SOURCE 传入；release workflow 设 github-release，本地为 local-fallback。',
    '构建后对 api/worker/renderer 镜像执行漏洞扫描；扫描器缺失时报告显式记录缺口，不伪造通过。',
    'GitHub Release 的站点产物必须显式使用生产 CDN 基址；该值由 workflow 的仓库变量提供，不使用生产 secrets。',
  ],
  /**
   * 生成 release 构建与聚合步骤。
   *
   * @param {import('../registry.mjs').AdapterContext} context 运行上下文（使用 profile 与 runId）。
   * @returns {import('../registry.mjs').AdapterPlan} 串行构建 + 聚合步骤；非 release profile 返回跳过原因。
   */
  buildPlan(context) {
    if (context.profile !== 'release') {
      return { steps: [], skipReason: 'not-release-profile' };
    }
    const releaseId = resolveReleaseId();
    const assetBaseUrl = resolveAssetBaseUrl();
    const buildSource = resolveBuildSource();
    if (requiresAssetBaseUrl() && assetBaseUrl === null) {
      throw new Error(
        '发布构建要求显式 OPS_ASSET_BASE_URL（生产 CDN 基址）；缺失时拒绝启动 release profile，避免站点产物回退同源',
      );
    }
    if (
      requiresAssetBaseUrl() &&
      assetBaseUrl !== null &&
      !/^https:\/\/[^\s]+$/u.test(assetBaseUrl)
    ) {
      throw new Error(`OPS_ASSET_BASE_URL 必须是 https URL：${assetBaseUrl}`);
    }
    const buildArgs = [OPS_ENTRY, 'ci', '--allow-dirty'];
    if (releaseId !== null) buildArgs.push('--release-id', releaseId);
    if (assetBaseUrl !== null) buildArgs.push('--asset-base-url', assetBaseUrl);
    if (buildSource !== null) buildArgs.push('--source', buildSource);
    return {
      steps: [
        {
          label: '依赖漏洞与镜像来源扫描',
          command: process.execPath,
          args: [
            SECURITY_SCAN_SCRIPT,
            '--deps',
            '--static',
            '--report',
            `.artifacts/ci/${context.runId}/security-scan.json`,
          ],
          env: {
            OPS_TEST_RUN_ID: context.runId,
          },
        },
        {
          label: '构建本地 release bundle（ops ci）',
          command: 'bash',
          args: buildArgs,
          env: {
            OPS_TEST_RUN_ID: context.runId,
          },
        },
        {
          label: '镜像漏洞扫描（构建后，缺失扫描器时记录缺口）',
          command: process.execPath,
          args: [
            SECURITY_SCAN_SCRIPT,
            '--images-from',
            `.artifacts/ci/${context.runId}/release-build.json`,
            '--report',
            `.artifacts/ci/${context.runId}/image-scan.json`,
          ],
          env: {
            OPS_TEST_RUN_ID: context.runId,
          },
        },
        {
          label: '聚合 release 结果、产物校验与 deferred 边界',
          command: process.execPath,
          args: [RELEASE_SUMMARY_SCRIPT],
          env: {
            OPS_TEST_RUN_ID: context.runId,
            OPS_TEST_PROFILE: context.profile,
          },
        },
      ],
    };
  },
  /**
   * 解析聚合日志中的门禁与产物计数。
   *
   * @param {string} logText 适配器日志文本。
   * @returns {Record<string, number>} 指标；解析失败时为空对象。
   */
  analyze(logText) {
    const value = (pattern) => [...logText.matchAll(pattern)].at(-1)?.[1];
    const summary = value(/聚合：total=(\d+) passed=\d+ failed=\d+/g);
    const passed = value(/聚合：total=\d+ passed=(\d+)/g);
    const failed = value(/聚合：total=\d+ passed=\d+ failed=(\d+)/g);
    const artifactsBuilt = value(/artifactsBuilt=(\d+) deferred=/g);
    const deferred = value(/artifactsBuilt=\d+ deferred=(\d+)/g);
    const elapsed = value(/elapsedMs=(\d+)/g);
    const securityGaps = value(/security-scan: deps=\S+ imagePins=\S+(?: imageScan=\S+)? gaps=(\d+)/g);
    const metrics = {};
    if (summary !== undefined) metrics.aggregatedAdapters = Number(summary);
    if (passed !== undefined) metrics.passedAdapters = Number(passed);
    if (failed !== undefined) metrics.failedAdapters = Number(failed);
    if (artifactsBuilt !== undefined) metrics.artifactsBuilt = Number(artifactsBuilt);
    if (deferred !== undefined) metrics.deferredItems = Number(deferred);
    if (elapsed !== undefined) metrics.elapsedMs = Number(elapsed);
    if (securityGaps !== undefined) metrics.securityGaps = Number(securityGaps);
    return metrics;
  },
};
