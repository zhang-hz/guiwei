#!/usr/bin/env node
/**
 * 本地 release bundle 的独立校验：文件摘要、SHA256SUMS 与元数据绑定。
 *
 * 职责：在 bundle 发布到最终目录前，逐项复核可部署资产（app/renderer 镜像、站点、迁移包、
 * 控制面归档与 minimal seed 包）存在、非空、大小与 SHA-256 一致，`SHA256SUMS` 条目与产物
 * 一一对应，且 `build-info` 的 release-id/tag/commit/工具链与实际构建事实一致；构建过程不得
 * 改变工作树。控制面与 seed 归档允许缺席以兼容既有 bundle（四/五资产），新构建总是产出六资产。
 *
 * 边界：不生成产物或清单、不写日志文件、不发布；不校验远端来源，也不做签名验证。
 *
 * 依赖方向：只依赖 Node 内置模块与 `release-common.mjs`；`release-build.mjs` 依赖本文件，
 * 禁止本文件反向依赖入口或产物构建模块。
 *
 * 关键不变量：任一检查失败即抛出 `CiError`（退出码 1），调用方保留 staging 与日志，
 * 不发布半成品 bundle；检查结果按固定顺序返回，供 `release.json` 记录。
 */

import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { CiError, EXIT, REQUIRED_NODE, REQUIRED_PNPM, hashFile } from './release-common.mjs';

/** SHA-256 形状。 */
const SHA256_PATTERN = /^[0-9a-f]{64}$/u;

/**
 * 校验构建产物、摘要与元数据绑定。
 *
 * @param {Object} options 校验参数。
 * @param {Array<Object>} options.artifacts 已计算摘要的资产。
 * @param {string} options.stagingDir staging 目录。
 * @param {Object} options.buildInfo 构建元数据。
 * @param {string} options.sumsText SHA256SUMS 文本。
 * @param {{commit: string, statusLines: string[]}} options.gitFacts 构建前 Git 事实。
 * @param {{commit: string, statusLines: string[]}} options.gitAfter 构建后 Git 事实。
 * @returns {Promise<{status: string, verifiedAt: string, checks: Array<Object>}>} 校验结果。
 * @throws {CiError} 任一检查失败时抛出（退出码 1）。
 */
export async function verifyBundle({
  artifacts,
  stagingDir,
  buildInfo,
  sumsText,
  gitFacts,
  gitAfter,
}) {
  const checks = [];
  const record = (name, passed, detail) => {
    checks.push({ name, status: passed ? 'passed' : 'failed', detail });
    if (!passed) throw new CiError(`产物校验失败：${name}（${detail}）`, EXIT.FAILED);
  };

  record(
    'commit-unchanged',
    gitAfter.commit === gitFacts.commit,
    `${gitFacts.commit} → ${gitAfter.commit}`,
  );
  record(
    'worktree-unchanged-by-build',
    JSON.stringify(gitAfter.statusLines) === JSON.stringify(gitFacts.statusLines),
    `before=${gitFacts.statusLines.length} after=${gitAfter.statusLines.length}`,
  );
  record(
    'release-id-binding',
    buildInfo.releaseId === buildInfo.tag,
    `releaseId=${buildInfo.releaseId}`,
  );
  record('node-version', buildInfo.node === REQUIRED_NODE, buildInfo.node);
  record('pnpm-version', buildInfo.pnpm === REQUIRED_PNPM, buildInfo.pnpm);
  const artifactCountValid = [4, 5, 6].includes(artifacts.length);
  record('artifacts-nonempty', artifactCountValid, `count=${artifacts.length}`);
  const controlPlaneArtifacts = artifacts.filter((artifact) => artifact.kind === 'control-plane');
  const seedArtifacts = artifacts.filter((artifact) => artifact.kind === 'seed');
  const hasControlPlane = artifacts.length === 5 || artifacts.length === 6;
  const hasSeed = artifacts.length === 6;
  record(
    'control-plane-artifact',
    hasControlPlane === (controlPlaneArtifacts.length === 1),
    `kind=${controlPlaneArtifacts.length} count=${artifacts.length}`,
  );
  record(
    'seed-artifact',
    hasSeed === (seedArtifacts.length === 1),
    `kind=${seedArtifacts.length} count=${artifacts.length}`,
  );
  if (hasSeed) {
    const seedInfo = buildInfo.seed;
    const seedArtifact = seedArtifacts[0];
    record(
      'seed-metadata',
      typeof seedInfo === 'object' &&
        seedInfo !== null &&
        seedInfo.file === seedArtifact.name &&
        seedInfo.level === 'minimal' &&
        /^[0-9a-f]{64}$/u.test(String(seedInfo.sqlSha256 || '')) &&
        ['categories', 'catalogProducts', 'barcodes'].every((key) =>
          Number.isInteger(seedInfo.counts?.[key]),
        ),
      `file=${seedInfo?.file ?? 'none'}`,
    );
  }
  const names = new Set();
  for (const artifact of artifacts) {
    if (names.has(artifact.name)) {
      throw new CiError(`产物文件名重复：${artifact.name}`, EXIT.FAILED);
    }
    names.add(artifact.name);
  }

  for (const artifact of artifacts) {
    if (!SHA256_PATTERN.test(String(artifact.sha256))) {
      throw new CiError(`产物摘要格式非法：${artifact.name}`, EXIT.FAILED);
    }
    const filePath = join(stagingDir, artifact.name);
    const sizeBytes = existsSync(filePath) ? statSync(filePath).size : 0;
    record(`artifact-size:${artifact.kind}`, sizeBytes > 0, `${artifact.name} ${sizeBytes}B`);
    record(
      `artifact-size-match:${artifact.kind}`,
      sizeBytes === artifact.sizeBytes,
      `${sizeBytes}=${artifact.sizeBytes}`,
    );
    const sha256 = await hashFile(filePath);
    record(
      `artifact-sha256:${artifact.kind}`,
      sha256 === artifact.sha256,
      `${artifact.name} ${sha256}`,
    );
  }

  const sumsLines = sumsText
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  record('sha256sums-count', sumsLines.length === artifacts.length, `lines=${sumsLines.length}`);
  const sumsEntries = new Map();
  for (const line of sumsLines) {
    const match = /^([0-9a-f]{64}) {2}([^/\\]+)$/u.exec(line);
    record('sha256sums-format', match !== null, line);
    if (match) sumsEntries.set(match[2], match[1]);
  }
  for (const artifact of artifacts) {
    record(
      `sha256sums-entry:${artifact.kind}`,
      sumsEntries.get(artifact.name) === artifact.sha256,
      artifact.name,
    );
  }
  return { status: 'passed', verifiedAt: new Date().toISOString(), checks };
}
