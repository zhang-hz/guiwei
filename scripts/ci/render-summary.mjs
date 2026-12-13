#!/usr/bin/env node
/**
 * 渲染基线摘要：读取 `packages/clay-library/golden/manifest.json`，输出渲染器类型、平台、
 * 模型/视图数量、渲染耗时与确定性统计，并对基线完整性做 fail-closed 校验。
 *
 * 职责：把 golden 清单中已有的渲染事实转成 `ops test --profile render` 日志中的可审计摘要，
 * 供报告与人工验收核对；同时确认 27 个模型、6 个视图、确定性与渲染器版本字段齐全。
 *
 * 边界：不渲染、不写 golden、不启动浏览器、不修改 manifest；draw call 与帧时间不在现有
 * `render-golden.mjs` 回执中，本脚本不伪造这两类指标，只报告回执里的 `renderMs`。
 *
 * 依赖方向：只读仓库内 golden 资产（Node 内置模块）；不导入 renderer、clay-library 或 `scripts/ci`
 * 的入口/注册表。
 *
 * 关键不变量：
 * - 任一模型缺视图、确定性为 false 或 rendererVersion 为空时以非 0 退出；
 * - 输出只包含清单中已有的事实；缺失指标明确标注 unavailable，不猜值。
 */

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** 仓库根目录：本模块位于 `<repo>/scripts/ci/`。 */
const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url)).replace(/\/$/u, '');
/** golden 聚合清单路径。 */
const GOLDEN_MANIFEST = join(REPO_ROOT, 'packages', 'clay-library', 'golden', 'manifest.json');
/** 期望的视图集合（hero + thumb + 四技术视角）。 */
const EXPECTED_VIEWS = ['hero', 'thumb', 'front', 'right', 'back', 'left'];

/** 输出日志行。 */
function log(message) {
  process.stdout.write(`[render-summary] ${message}\n`);
}

/** 读取 JSON；失败时以可读错误退出。 */
function readJson(path) {
  if (!existsSync(path)) {
    throw new Error(`golden 清单不存在：${path}；先运行官方 render-golden 与 build:golden-manifest`);
  }
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    throw new Error(`golden 清单解析失败：${path}（${error instanceof Error ? error.message : String(error)}）`);
  }
}

/** 主流程：校验并打印摘要。 */
function main() {
  const manifest = readJson(GOLDEN_MANIFEST);
  if (manifest?.format !== 'guiwei.clay.golden-manifest') {
    throw new Error(`golden 清单 format 非法：${String(manifest?.format)}`);
  }
  const models = Array.isArray(manifest.models) ? manifest.models : [];
  if (models.length !== 27) {
    throw new Error(`golden 模型数量应为 27（21 canonical + 3 系统 + 3 包装），实际 ${models.length}`);
  }

  const problems = [];
  let deterministic = 0;
  let renderMsTotal = 0;
  let renderMsMax = 0;
  const platforms = new Set();
  const rendererVersions = new Set();
  for (const model of models) {
    const views = Object.keys(model.views ?? {});
    const missing = EXPECTED_VIEWS.filter((view) => !views.includes(view));
    if (missing.length > 0) problems.push(`${model.modelId}: 缺视图 ${missing.join(',')}`);
    if (model.deterministic !== true) problems.push(`${model.modelId}: deterministic=${String(model.deterministic)}`);
    else deterministic += 1;
    const renderMs = Number(model.renderMs ?? 0);
    if (!Number.isFinite(renderMs) || renderMs <= 0) problems.push(`${model.modelId}: renderMs 非法`);
    renderMsTotal += renderMs;
    renderMsMax = Math.max(renderMsMax, renderMs);
    platforms.add(String(model.platform ?? ''));
    rendererVersions.add(String(model.rendererVersion ?? ''));
  }
  if (platforms.size !== 1) problems.push(`platform 混用：${[...platforms].join(', ')}`);
  if (rendererVersions.size !== 1) problems.push(`rendererVersion 混用：${[...rendererVersions].join(', ')}`);
  const rendererVersion = [...rendererVersions][0] ?? '';
  if (rendererVersion.length === 0) problems.push('rendererVersion 为空');
  const platform = [...platforms][0] ?? '';

  log(`models=${models.length} viewsPerModel=${EXPECTED_VIEWS.length} deterministic=${deterministic}/${models.length}`);
  log(`rendererVersion=${rendererVersion}`);
  log(`platform=${platform}`);
  log(`viewSetVersion=${String(manifest.versions?.viewSetVersion ?? '')} presetVersion=${String(manifest.versions?.presetVersion ?? '')}`);
  log(`goldenManifestHash=${String(manifest.goldenManifestHash ?? '').slice(0, 12)}`);
  log(
    `renderMs total=${renderMsTotal} avg=${Math.round(renderMsTotal / models.length)} max=${renderMsMax}（renderer 回执耗时，非硬件帧时间）`,
  );
  log('drawCalls=unavailable frameTime=unavailable（现有 render-golden 回执不提供；不以软件渲染指标替代硬件验收）');

  if (problems.length > 0) {
    for (const problem of problems) process.stderr.write(`[render-summary] ${problem}\n`);
    log(`结果：失败（${problems.length} 项基线问题）`);
    process.exitCode = 1;
    return;
  }
  log('结果：通过（27 模型 × 6 视图、确定性、渲染器版本与耗时字段齐全）');
}

try {
  main();
} catch (error) {
  process.stderr.write(`[render-summary] 失败：${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}
