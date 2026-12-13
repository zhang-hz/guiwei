#!/usr/bin/env node
/**
 * 仓库内脚本启动守卫。
 *
 * 用途：根 package.json 包装由其他成员维护或需要 PowerShell 的脚本（例如 `dev:db:tunnel` 调用
 * `scripts/dev/db-tunnel.ps1`、`hooks:install` 调用 `scripts/hooks/install.ps1`）。当被包装脚本尚未提供时，
 * 给出明确的路径与归属提示并失败，避免命令行抛出不透明的「文件不存在」错误，也不把缺失误判为成功。
 *
 * PowerShell 选择：优先 `pwsh`（PowerShell 7），不可用时回退到 Windows 自带的 `powershell.exe`；
 * 非交互执行时追加 `-ExecutionPolicy Bypass`，避免本机执行策略把仓库脚本误判为受限脚本。
 *
 * 约定：只负责「检查存在 + 选择解释器 + 转交执行」，不在本仓库重复实现被包装脚本的内部逻辑。
 */

import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** 仓库根目录：脚本位于 `<repo>/scripts/`。 */
const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

const targetRelativePath = process.argv[2];

if (!targetRelativePath) {
  process.stderr.write('用法：node scripts/require-dev-script.mjs <仓库内相对路径> [参数...]\n');
  process.exit(1);
}

const targetPath = resolve(REPO_ROOT, targetRelativePath);

if (!existsSync(targetPath)) {
  process.stderr.write(`脚本不存在：${targetRelativePath}\n`);
  process.stderr.write(
    '该脚本由对应模块的维护者提供，缺失时根命令显式失败；请先补齐脚本或使用其它开发流程。\n',
  );
  process.exit(1);
}

/**
 * 选择可用的 PowerShell 可执行文件。
 *
 * @returns 优先 `pwsh`，不可用时返回 `powershell`。
 */
function resolvePowerShell() {
  for (const candidate of ['pwsh', 'powershell']) {
    const probe = spawnSync('where', [candidate], { encoding: 'utf8' });
    if (probe.status === 0) {
      return candidate;
    }
  }
  return 'powershell';
}

const extraArguments = process.argv.slice(3);
let command;
let commandArguments;

if (targetPath.endsWith('.ps1')) {
  command = resolvePowerShell();
  commandArguments = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', targetPath, ...extraArguments];
} else if (targetPath.endsWith('.mjs') || targetPath.endsWith('.js')) {
  command = process.execPath;
  commandArguments = [targetPath, ...extraArguments];
} else {
  command = targetPath;
  commandArguments = extraArguments;
}

const result = spawnSync(command, commandArguments, { cwd: REPO_ROOT, stdio: 'inherit' });

if (result.error) {
  process.stderr.write(`启动脚本失败：${String(result.error)}\n`);
  process.exit(1);
}

process.exit(result.status ?? 1);
