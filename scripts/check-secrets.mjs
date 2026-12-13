#!/usr/bin/env node
/**
 * 仓库密钥扫描。
 *
 * 目的：在提交前发现被误加入版本库的凭据，避免密钥进入 git 历史。扫描范围取「git 可见文件」
 * （已跟踪 + 未跟踪但未被 .gitignore 排除），因此被忽略的本地 `.env`、性能遥测与构建产物不在扫描范围内；
 * 若当前目录不是 git 仓库，则退化为文件系统遍历。
 *
 * 规则：已知前缀的令牌、私钥块、JWT 与「密钥类环境变量被赋长值」四类；命中只报告文件与行号，
 * 不回显命中内容，避免扫描日志本身泄漏密钥。发现任何命中即以非零码退出，供提交钩子阻断提交。
 *
 * 边界：只做静态文本匹配，不联网、不调用外部服务、不读取仓库外文件；二进制与超大文件跳过，
 * 因此不能替代完整的秘密管理方案（真实密钥只存放在仓库外的受限文件中）。
 */

import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

/** 仓库根目录：脚本位于 `<repo>/scripts/`。 */
const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

/** 单文件扫描上限（字节）。超过上限的非文本文件（截图、视频、归档）不参与匹配。 */
const MAX_SCAN_BYTES = 2 * 1024 * 1024;

/** 二进制探测窗口（字节）：含 NUL 字节即按二进制跳过。 */
const BINARY_PROBE_BYTES = 8192;

/** 不参与扫描的目录名：依赖、版本库元数据、构建产物、本地密钥目录与测试产物。 */
const EXCLUDED_DIRECTORY_NAMES = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  'coverage',
  'secrets',
  'playwright-report',
  'test-results',
  '.pnpm-store',
  '.turbo',
]);

/**
 * 凭据特征规则。
 *
 * 说明：规则只覆盖常见服务商的前缀与通用私钥格式，宁可漏报也不把普通文本误判为密钥；
 * 多行私钥块按起始行即可命中，无需读取完整内容。
 */
const SECRET_PATTERNS = [
  { name: 'OpenAI/DeepSeek 风格密钥', expression: /\bsk-[A-Za-z0-9_-]{16,}\b/ },
  {
    name: 'GitHub 令牌',
    expression: /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/,
  },
  { name: 'Google API 密钥', expression: /\bAIza[0-9A-Za-z_-]{30,}\b/ },
  { name: 'AWS 访问密钥', expression: /\bAKIA[0-9A-Z]{16}\b/ },
  { name: 'Slack 令牌', expression: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/ },
  { name: '私钥块', expression: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/ },
  {
    name: 'JWT 令牌',
    expression: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/,
  },
  {
    name: '密钥类环境变量赋值',
    expression:
      /\b[A-Z][A-Z0-9_]*(?:API_KEY|APIKEY|SECRET|TOKEN|PASSWORD)\s*=\s*['"]?[A-Za-z0-9+/_=-]{20,}/,
  },
];

/**
 * 列出待扫描文件（相对路径，使用 `/` 分隔）。
 *
 * @returns 文件相对路径列表；git 不可用时返回递归遍历结果。
 */
function listCandidateFiles() {
  const gitResult = spawnSync(
    'git',
    ['ls-files', '-z', '--cached', '--others', '--exclude-standard'],
    { cwd: REPO_ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
  );

  if (gitResult.status === 0 && typeof gitResult.stdout === 'string') {
    return splitNullSeparated(gitResult.stdout);
  }

  return walkDirectories(REPO_ROOT);
}

/**
 * 将 `git ls-files -z` 的输出拆分为路径列表。
 *
 * @param output 以 NUL 分隔的路径串。
 * @returns 去除空项后的路径列表。
 */
function splitNullSeparated(output) {
  return output.split('\0').filter((entry) => entry.length > 0);
}

/**
 * 递归遍历目录（git 不可用时的后备实现），跳过排除目录。
 *
 * @param directory 绝对目录路径。
 * @param root 仓库根目录，用于生成相对路径。
 * @returns 相对路径列表。
 */
function walkDirectories(directory, root = directory) {
  const filePaths = [];

  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (EXCLUDED_DIRECTORY_NAMES.has(entry.name)) {
      continue;
    }

    const entryPath = join(directory, entry.name);
    if (entry.isDirectory()) {
      filePaths.push(...walkDirectories(entryPath, root));
    } else if (entry.isFile()) {
      filePaths.push(relative(root, entryPath).split('\\').join('/'));
    }
  }

  return filePaths;
}

/**
 * 判断相对路径是否位于排除目录内。
 *
 * @param relativePath 相对仓库根的路径。
 * @returns 命中排除目录时返回 true。
 */
function isExcludedPath(relativePath) {
  return relativePath
    .split('/')
    .slice(0, -1)
    .some((segment) => EXCLUDED_DIRECTORY_NAMES.has(segment));
}

/**
 * 读取文本文件内容；二进制或超大文件返回 null。
 *
 * @param relativePath 相对仓库根的路径。
 * @returns 文本内容，或 null 表示跳过。
 */
function readTextFile(relativePath) {
  const absolutePath = join(REPO_ROOT, relativePath);

  try {
    const buffer = readFileSync(absolutePath);
    if (buffer.byteLength > MAX_SCAN_BYTES) {
      return null;
    }
    if (buffer.subarray(0, BINARY_PROBE_BYTES).includes(0)) {
      return null;
    }
    return buffer.toString('utf8');
  } catch {
    // 文件可能在扫描期间被移动或删除（并发编辑），跳过而不中断整次扫描。
    return null;
  }
}

/**
 * 判断文件名是否疑似被误纳入版本库的环境变量文件。
 *
 * @param relativePath 相对仓库根的路径。
 * @returns 除 `.env.example` 以外的 `.env*` 文件名返回 true。
 */
function isTrackedEnvironmentFile(relativePath) {
  const fileName = relativePath.split('/').pop() ?? '';
  return fileName === '.env' || (fileName.startsWith('.env.') && fileName !== '.env.example');
}

/**
 * 扫描单个文件的全部内容。
 *
 * @param relativePath 相对仓库根的路径。
 * @param findings 收集命中的结果数组。
 */
function scanFile(relativePath, findings) {
  if (isTrackedEnvironmentFile(relativePath)) {
    findings.push({ path: relativePath, line: 1, rule: '环境变量文件被纳入版本库' });
    return;
  }

  const content = readTextFile(relativePath);
  if (content === null) {
    return;
  }

  const lines = content.split(/\r?\n/);
  for (const [index, line] of lines.entries()) {
    for (const pattern of SECRET_PATTERNS) {
      if (pattern.expression.test(line)) {
        findings.push({ path: relativePath, line: index + 1, rule: pattern.name });
      }
    }
  }
}

/**
 * 执行扫描并输出报告。
 *
 * @returns 进程退出码：0 表示无命中，1 表示存在命中。
 */
function main() {
  const findings = [];
  const candidateFiles = listCandidateFiles();

  for (const relativePath of candidateFiles) {
    if (isExcludedPath(relativePath)) {
      continue;
    }
    scanFile(relativePath, findings);
  }

  if (findings.length === 0) {
    process.stdout.write(`密钥扫描：检查 ${candidateFiles.length} 个文件，未发现疑似凭据。\n`);
    return 0;
  }

  process.stderr.write(`密钥扫描：发现 ${findings.length} 处疑似凭据，已阻断提交。\n`);
  for (const finding of findings) {
    process.stderr.write(
      `  ${finding.path}:${finding.line}  [${finding.rule}]（内容不回显，请在本地确认并移出仓库）\n`,
    );
  }
  process.stderr.write(
    '处理方式：将真实密钥移出仓库（部署用环境变量或仓库外受限文件），仓库内只保留键名占位。\n',
  );
  return 1;
}

process.exitCode = main();
