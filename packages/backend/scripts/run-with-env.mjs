#!/usr/bin/env node
/**
 * 以仓库外 env 文件启动子进程的包装器（实现计划 §4.9 的密钥隔离方式）。
 *
 * 用途：真实数据库连接串、AI 密钥等只存放在仓库外受限文件（开发机 `C:\Data\Code\secrets\db.env`、
 * 部署主机 `/srv/example/secrets/*.env`）。本脚本把文件中的 KEY=VALUE 注入**子进程环境变量**后执行命令，
 * 使 CLI 迁移、集成测试等命令无需手写或复制密钥；文件内容不会出现在命令行参数、仓库与日志中。
 *
 * 安全约定：
 * - 不打印文件内容与值；解析失败只报告行号与键名；
 * - 不覆盖调用方已设置的环境变量（CI/部署环境优先），只填补缺失项；
 * - 文件不存在或权限不足时显式失败，不做静默降级。
 *
 * 用法：
 *   node packages/backend/scripts/run-with-env.mjs <env 文件路径> -- <命令> [参数...]
 *
 * @example
 *   node packages/backend/scripts/run-with-env.mjs C:\Data\Code\secrets\db.env -- pnpm --filter @guiwei/backend test:integration
 */

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/** env 行语法：可选 export 前缀；值可带单双引号；行内 # 注释仅在值未加引号时裁掉。 */
const ENV_LINE_PATTERN = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/;

const argumentsList = process.argv.slice(2);
const separatorIndex = argumentsList.indexOf('--');

if (separatorIndex < 1 || separatorIndex === argumentsList.length - 1) {
  process.stderr.write(
    '用法：node packages/backend/scripts/run-with-env.mjs <env 文件路径> -- <命令> [参数...]\n',
  );
  process.exit(2);
}

const envFilePath = resolve(argumentsList[0]);
const command = argumentsList[separatorIndex + 1];
const commandArguments = argumentsList.slice(separatorIndex + 2);

if (!existsSync(envFilePath)) {
  process.stderr.write(`env 文件不存在：${envFilePath}\n`);
  process.stderr.write('请确认仓库外受限文件路径，或直接以已设置的环境变量运行命令。\n');
  process.exit(2);
}

/**
 * 去除值两侧的引号；未加引号时裁掉行尾注释。
 *
 * @param rawValue `=` 右侧的原始文本。
 * @returns 用于注入环境变量的值。
 */
function normalizeValue(rawValue) {
  const trimmed = rawValue.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1);
  }
  const commentIndex = trimmed.indexOf(' #');
  return (commentIndex >= 0 ? trimmed.slice(0, commentIndex) : trimmed).trim();
}

const parsedEntries = new Map();

readFileSync(envFilePath, 'utf8')
  .split(/\r?\n/)
  .forEach((line, index) => {
    const trimmedLine = line.trim();
    if (trimmedLine.length === 0 || trimmedLine.startsWith('#')) {
      return;
    }
    const match = ENV_LINE_PATTERN.exec(trimmedLine);
    if (!match) {
      process.stderr.write(`env 文件第 ${index + 1} 行不是 KEY=VALUE 形式，已停止执行。\n`);
      process.exit(2);
    }
    parsedEntries.set(match[1], normalizeValue(match[2]));
  });

const childEnvironment = { ...process.env };
for (const [key, value] of parsedEntries) {
  const existing = childEnvironment[key];
  if (existing === undefined || existing.length === 0) {
    childEnvironment[key] = value;
  }
}

const result = spawnSync(command, commandArguments, {
  stdio: 'inherit',
  env: childEnvironment,
  shell: process.platform === 'win32',
});

if (result.error) {
  process.stderr.write(`启动命令失败：${String(result.error)}\n`);
  process.exit(1);
}

process.exit(result.status ?? 1);
