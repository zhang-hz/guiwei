#!/usr/bin/env node
/**
 * 本地 release 构建的共享契约：仓库根、固定版本、错误类型、日志与文件摘要原语。
 *
 * 职责：为 `release-build.mjs`（入口）、`release-stage.mjs`（步骤/上下文）、
 * `release-artifacts.mjs`（产物构建）与 `release-metadata.mjs`（校验）提供唯一的常量、
 * 错误码映射、日志格式与文件统计/摘要函数。
 *
 * 边界：不解析参数、不执行构建、不读写 bundle；不导入业务源码或测试编排器。
 *
 * 依赖方向：只依赖 Node 内置模块；上层模块依赖本文件，禁止本文件反向依赖它们。
 *
 * 关键不变量：退出码与日志前缀在各模块保持一致；摘要只使用 SHA-256 小写十六进制；
 * 所有展示路径使用仓库相对 POSIX 形式，不泄露开发机绝对路径。
 */

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  closeSync,
  createReadStream,
  openSync,
  readSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

/** 仓库根目录：本模块位于 `<repo>/scripts/ci/`。 */
export const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url)).replace(/[\\/]$/u, '');

/** 固定 Node 版本，与 `.nvmrc` 和实现计划一致。 */
export const REQUIRED_NODE = '24.16.0';

/** 固定 pnpm 版本，与根 `package.json` 的 `packageManager` 一致。 */
export const REQUIRED_PNPM = '12.31.0';

/** 固定退出码契约。 */
export const EXIT = Object.freeze({
  OK: 0,
  FAILED: 1,
  USAGE: 2,
  REFUSED: 3,
  PREREQ: 4,
});

/** 构建错误：携带退出码与已脱敏的消息。 */
export class CiError extends Error {
  /**
   * @param {string} message 面向执行者的错误说明。
   * @param {number} exitCode 退出码，默认 1（构建/校验失败）。
   */
  constructor(message, exitCode = EXIT.FAILED) {
    super(message);
    this.name = 'CiError';
    this.exitCode = exitCode;
  }
}

/** 参数错误；由入口统一映射为退出码 2。 */
export class UsageError extends CiError {
  /**
   * @param {string} message 参数说明。
   */
  constructor(message) {
    super(message, EXIT.USAGE);
    this.name = 'UsageError';
  }
}

/** 输出构建进度；不输出环境变量或凭据。 */
export function log(message) {
  process.stdout.write(`[ops ci] ${message}\n`);
}

/** 输出错误；由入口统一加前缀。 */
export function logError(message) {
  process.stderr.write(`[ops ci] ERROR: ${message}\n`);
}

/**
 * 执行只读命令并返回标准输出。
 *
 * @param {string} command 可执行文件。
 * @param {string[]} args 参数。
 * @param {NodeJS.ProcessEnv} [env] 额外环境变量。
 * @returns {string} 标准输出（已 trim）。
 * @throws {CiError} 命令不存在或非 0 退出时抛出（退出码 4）。
 */
export function runCapture(command, args, env = {}) {
  const result = spawnSync(command, args, {
    cwd: REPO_ROOT,
    env: { ...process.env, ...env, NO_COLOR: '1' },
    encoding: 'utf8',
  });
  if (result.error) {
    throw new CiError(`无法执行 ${command}：${result.error.message}`, EXIT.PREREQ);
  }
  if (result.status !== 0) {
    throw new CiError(
      `${[command, ...args].join(' ')} 失败（exit ${result.status}）：${(result.stderr ?? '').trim()}`,
      EXIT.PREREQ,
    );
  }
  return (result.stdout ?? '').trim();
}

/** 把毫秒格式化为人类可读时长。 */
export function formatDuration(milliseconds) {
  if (milliseconds < 1_000) return `${milliseconds}ms`;
  return `${(milliseconds / 1_000).toFixed(1)}s`;
}

/** 把绝对路径转换为仓库相对 POSIX 路径；用于元数据与日志。 */
export function toPosixPath(absolutePath) {
  const relativePath = relative(REPO_ROOT, absolutePath);
  return relativePath.split(sep).join('/');
}

/** 写入 JSON 文件（2 空格缩进，末尾换行）。 */
export function writeJsonFile(filePath, value) {
  writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

/**
 * 计算文件 SHA-256。
 *
 * @param {string} filePath 文件绝对路径。
 * @returns {Promise<string>} 小写十六进制摘要。
 */
export function hashFile(filePath) {
  return new Promise((resolvePromise, rejectPromise) => {
    const hash = createHash('sha256');
    const stream = createReadStream(filePath);
    stream.on('error', rejectPromise);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolvePromise(hash.digest('hex')));
  });
}

/** 计算文本 SHA-256。 */
export function hashText(text) {
  return createHash('sha256').update(text).digest('hex');
}

/**
 * 读取文件尾部，用于失败摘录；不会回显密钥（构建命令不接收 secrets）。
 *
 * @param {string} filePath 文件绝对路径。
 * @param {number} [maxBytes] 最大读取字节数。
 * @returns {string} 尾部文本；文件缺失时为空串。
 */
export function tailFile(filePath, maxBytes = 4_000) {
  try {
    const size = statSync(filePath).size;
    const length = Math.min(size, maxBytes);
    const buffer = Buffer.alloc(length);
    const fd = openSync(filePath, 'r');
    try {
      readSync(fd, buffer, 0, length, Math.max(0, size - length));
    } finally {
      closeSync(fd);
    }
    return buffer.toString('utf8').trim();
  } catch {
    return '';
  }
}

/**
 * 递归统计目录文件数与字节数，并单独统计 `assets/` 子树。
 *
 * @param {string} directory 目录绝对路径。
 * @returns {{files: number, bytes: number, assetFiles: number, assetBytes: number}} 统计结果。
 */
export function walkDirectory(directory) {
  const stats = { files: 0, bytes: 0, assetFiles: 0, assetBytes: 0 };
  const walk = (current) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const fullPath = join(current, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
        continue;
      }
      if (!entry.isFile()) continue;
      const size = statSync(fullPath).size;
      stats.files += 1;
      stats.bytes += size;
      const relativePath = relative(directory, fullPath).split(sep).join('/');
      if (relativePath.startsWith('assets/')) {
        stats.assetFiles += 1;
        stats.assetBytes += size;
      }
    }
  };
  walk(directory);
  return stats;
}
