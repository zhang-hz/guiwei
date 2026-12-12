#!/usr/bin/env node
/**
 * 测试入口的改动范围识别。
 *
 * 职责：读取 Git 工作树与最近一次提交的改动，把仓库相对路径映射到工作区包目录，
 * 为 fast profile 产出受影响包、Web 改动文件与单测过滤条件。
 *
 * 边界：不执行测试、不创建运行目录、不修改 Git 状态；不判断断言是否通过；
 * 不解析 pnpm-workspace.yaml，工作区分组以仓库固定的 apps/packages/tools 目录为准，
 * 只承认其中带 package.json 的直接子目录。
 *
 * 依赖方向：只使用 Node 内置模块与 git 命令行；禁止导入 apps/packages 源码，
 * 禁止依赖 vitest/oxlint 的模块 API，避免测试入口与业务代码互相耦合。
 *
 * 关键不变量：
 * - 文件路径一律使用相对仓库根的 POSIX 形式，保证报告与日志可跨平台复现；
 * - 工作树（含未跟踪文件）无改动时回退到 HEAD 提交改动，不把“无改动”当作全量；
 * - --scope 只缩小改动集合；scope 内无改动时以 scope 自身作为范围，避免静默空跑；
 * - 根配置、锁文件或工作区定义变化视为全仓影响，回退全量单测而不猜测最小集合；
 * - 改动未命中任何单测范围时返回明确的跳过原因，由调用方记录 skip，不伪造通过。
 */

import { existsSync, readdirSync } from 'node:fs';
import { extname, join, relative, sep } from 'node:path';
import { spawnSync } from 'node:child_process';

/** 工作区包所在的一级目录；与 pnpm-workspace.yaml 的 packages 声明一致。 */
const WORKSPACE_GROUPS = ['apps', 'packages', 'tools'];

/** 根 vitest include 覆盖的应用/包分组；tools/* 不进入根单测集合。 */
const UNIT_PACKAGE_GROUPS = new Set(['apps', 'packages']);

/** 可作为 Web 源文件交给 oxlint 的扩展名；与 pre-commit 的分类保持一致。 */
const WEB_SOURCE_EXTENSIONS = new Set([
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.mts',
  '.cts',
]);

/**
 * 影响全仓单测选择的根文件：改动后无法可靠推导最小集合，回退全量。
 * 模式只匹配仓库根文件，不匹配子目录中的同名文件。
 */
const GLOBAL_AFFECTING_PATTERNS = [
  /^package\.json$/,
  /^pnpm-lock\.yaml$/,
  /^pnpm-workspace\.yaml$/,
  /^tsconfig[^/]*\.json$/,
  /^vitest\.config\.ts$/,
  /^oxlint\.json$/,
];

/** fast profile 在改动没有命中任何单测范围时使用的原因码；执行入口据此允许跳过。 */
export const NO_RELATED_TESTS = 'no-related-tests';

/**
 * @typedef {Object} ChangeSet
 * @property {string[]} files 相对仓库根的 POSIX 改动路径，已去重并排序。
 * @property {'worktree' | 'last-commit'} source 改动来源：工作树或 HEAD 提交。
 * @property {string | null} scope 规范化后的 scope 路径；未指定为 null。
 * @property {boolean} scopeFallback scope 内没有改动时是否以 scope 自身作为范围。
 */

/**
 * @typedef {Object} FastScopeAnalysis
 * @property {string[]} files 参与分析的改动路径。
 * @property {'worktree' | 'last-commit'} source 改动来源。
 * @property {string | null} scope 规范化后的 scope 路径。
 * @property {boolean} scopeFallback 是否使用 scope 自身作为范围。
 * @property {string[]} affectedPackages 命中的工作区包目录（如 packages/backend）。
 * @property {string[] | null} unitFilters vitest 路径过滤条件；null 表示回退全量。
 * @property {boolean} globalImpact 是否存在根配置级改动。
 * @property {string[]} webFiles 相对 apps/web 的源文件路径，用于 fast 的 Web lint。
 * @property {string | null} skipReason 无相关单测时的原因码，否则 null。
 */

/** 把系统分隔符路径转成 POSIX 形式，保证报告与日志统一。 */
function toPosix(filePath) {
  return filePath.split(sep).join('/');
}

/** 按行拆分 git 输出，过滤空行并去重。 */
function splitLines(output) {
  return [...new Set(output.split('\n').map((line) => line.trim()).filter(Boolean))];
}

/**
 * 判断目录下是否存在根 vitest 收集的单元/组件测试文件（`*.test.ts`/`*.test.tsx`）。
 *
 * 只做文件系统扫描，不加载 vitest 配置；用于避免把没有单测的包作为 vitest 过滤条件，
 * 否则 vitest 会以“No test files found”退出而非“无相关单测”。
 *
 * @param {string} directory 绝对目录路径。
 * @returns {boolean} 存在测试文件时返回 true。
 */
function hasUnitTestFiles(directory) {
  if (!existsSync(directory)) return false;
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist') continue;
    const fullPath = join(directory, entry.name);
    if (entry.isDirectory()) {
      if (hasUnitTestFiles(fullPath)) return true;
    } else if (entry.isFile() && /\.test\.(?:ts|tsx)$/u.test(entry.name)) {
      return true;
    }
  }
  return false;
}

/**
 * 执行一条只读 git 命令。
 *
 * @param {string} repoRoot 仓库根目录绝对路径。
 * @param {string[]} args git 子命令与参数（不含 git 本身）。
 * @returns {string} 标准输出；末尾换行保留，由调用方自行拆分。
 * @throws {Error} git 不可执行或退出码非 0 时抛出，携带 stderr 摘要。
 */
function runGit(repoRoot, args) {
  const result = spawnSync('git', args, { cwd: repoRoot, encoding: 'utf8' });
  if (result.error) {
    throw new Error(`无法执行 git ${args.join(' ')}：${result.error.message}`);
  }
  if (result.status !== 0) {
    const detail = (result.stderr ?? '').trim();
    throw new Error(`git ${args.join(' ')} 失败（exit ${result.status}）：${detail}`);
  }
  return result.stdout ?? '';
}

/**
 * 列出工作区中带 package.json 的直接包目录。
 *
 * @param {string} repoRoot 仓库根目录绝对路径。
 * @returns {string[]} 相对仓库根的 POSIX 包目录（如 `packages/backend`），按字典序排序。
 */
export function listWorkspacePackageDirs(repoRoot) {
  const dirs = [];
  for (const group of WORKSPACE_GROUPS) {
    const groupDir = join(repoRoot, group);
    if (!existsSync(groupDir)) continue;
    for (const entry of readdirSync(groupDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      if (!existsSync(join(groupDir, entry.name, 'package.json'))) continue;
      dirs.push(`${group}/${entry.name}`);
    }
  }
  return dirs.sort();
}

/**
 * 收集一次运行需要分析的改动路径。
 *
 * 顺序：`git diff --name-only HEAD`（已跟踪的暂存/未暂存改动）加上未跟踪文件；
 * 两者都为空时使用 HEAD 提交的文件清单。指定 scope 时只保留 scope 下的路径，
 * scope 内无改动则使用 scope 自身，确保 `--scope <包目录>` 能稳定触发该范围检查。
 *
 * @param {string} repoRoot 仓库根目录绝对路径。
 * @param {string | null} scope 规范化后的相对仓库根 scope 路径。
 * @returns {ChangeSet} 改动集合与来源。
 * @throws {Error} git 命令失败时抛出，由入口转为运行失败。
 */
export function collectChangedFiles(repoRoot, scope) {
  const worktreeFiles = splitLines(runGit(repoRoot, ['diff', '--name-only', 'HEAD']));
  const untrackedFiles = splitLines(runGit(repoRoot, ['ls-files', '--others', '--exclude-standard']));
  let files = [...new Set([...worktreeFiles, ...untrackedFiles])].sort();
  let source = 'worktree';

  if (files.length === 0) {
    files = splitLines(runGit(repoRoot, ['show', '--name-only', '--pretty=format:', 'HEAD'])).sort();
    source = 'last-commit';
  }

  let scopeFallback = false;
  if (scope) {
    const scoped = files.filter((file) => file === scope || file.startsWith(`${scope}/`));
    if (scoped.length > 0) {
      files = scoped;
    } else {
      files = [scope];
      scopeFallback = true;
    }
  }

  return { files, source, scope, scopeFallback };
}

/**
 * 把改动映射为 fast profile 的检查范围。
 *
 * 映射规则：
 * - 根配置/锁文件变化 → 全量单测（`unitFilters: null`）；
 * - `apps/*`、`packages/*` 下的改动 → 对应包目录；`tools/*` 只记录为受影响包，不参与根单测；
 * - `tests/unit/**` 改动 → 追加 `tests/unit` 过滤条件；
 * - `apps/web/**` 的现有源文件 → 额外交给 Web 配置的 oxlint；
 * - 其余路径（文档、脚本等）不产生单测范围，最终可能以 `no-related-tests` 跳过 unit。
 *
 * @param {{ repoRoot: string, scope?: string | null }} options 仓库根与可选 scope。
 * @returns {FastScopeAnalysis} fast 的范围分析结果。
 * @throws {Error} git 命令失败时抛出。
 */
export function analyzeFastScope({ repoRoot, scope = null }) {
  const changeSet = collectChangedFiles(repoRoot, scope);
  const workspacePackages = new Set(listWorkspacePackageDirs(repoRoot));
  const affectedPackages = new Set();
  const unitDirs = new Set();
  const webFiles = [];
  let globalImpact = false;

  for (const file of changeSet.files) {
    if (GLOBAL_AFFECTING_PATTERNS.some((pattern) => pattern.test(file))) {
      globalImpact = true;
      continue;
    }

    if (file.startsWith('tests/unit/')) {
      if (hasUnitTestFiles(join(repoRoot, 'tests/unit'))) unitDirs.add('tests/unit');
      continue;
    }

    const segments = file.split('/');
    if (segments.length < 2) continue;
    const packageDir = `${segments[0]}/${segments[1]}`;
    if (!workspacePackages.has(packageDir)) continue;

    affectedPackages.add(packageDir);
    if (
      UNIT_PACKAGE_GROUPS.has(segments[0]) &&
      hasUnitTestFiles(join(repoRoot, packageDir, 'src'))
    ) {
      unitDirs.add(packageDir);
    }

    if (packageDir === 'apps/web') {
      const absolutePath = join(repoRoot, file);
      if (existsSync(absolutePath) && WEB_SOURCE_EXTENSIONS.has(extname(file))) {
        webFiles.push(toPosix(relative(join(repoRoot, 'apps', 'web'), absolutePath)));
      }
    }
  }

  const unitFilters = globalImpact ? null : [...unitDirs].sort();
  const skipReason = unitFilters !== null && unitFilters.length === 0 ? NO_RELATED_TESTS : null;

  return {
    files: changeSet.files,
    source: changeSet.source,
    scope: changeSet.scope,
    scopeFallback: changeSet.scopeFallback,
    affectedPackages: [...affectedPackages].sort(),
    unitFilters,
    globalImpact,
    webFiles: [...new Set(webFiles)].sort(),
    skipReason,
  };
}
