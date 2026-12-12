#!/usr/bin/env node
/**
 * 离线运维 CLI 入口（部署级命令）。
 *
 * 职责：解析参数并分派 `migrate` / `seed` / `status` / `runs` / `jobs` / `ops` / `account` /
 * `audit` / `model-library`（别名 `library`）命令；所有命令只在本机以部署凭据运行，不暴露网络接口。
 * 参数解析刻意保持无依赖（不引入 commander 等），以便在最小镜像中运行。
 *
 * 已退役命令：`catalog list|publish|rollback`（旧目录条目/发布台账语义）与 `models render`
 * （按旧 revision 序号入队渲染）不再注册；模型库发行链与 RuntimeProfile 操作使用
 * `model-library` 命令组。
 *
 * 退出码约定：0 成功；1 运行失败（配置/迁移/种子/数据库）；2 用法错误。
 *
 * 权威文档：`docs/architecture/implementation/backend.md` §10.4（离线运维 CLI）。
 *
 * @packageDocumentation
 */
import { ConfigError } from '@guiwei/backend';

import {
  runAuditTailCommand,
  runJobsCommand,
  runOpsCommand,
} from './commands/admin.js';
import { runAccountCommand } from './commands/account.js';
import { runModelLibraryGroup } from './commands/model-library.js';
import { runRunsCommand } from './commands/models.js';
import { runMigrateCommand } from './commands/migrate.js';
import { runSeedCommand } from './commands/seed.js';
import { runStatusCommand } from './commands/status.js';
import type { GlobalOptions } from './context.js';
import { CLI_USAGE, CliUsageError, writeError, writeLine } from './output.js';

/** 解析后的命令行。 */
interface ParsedArguments {
  /** 命令名；未提供时为 `help`。 */
  readonly command: string;
  /** 命令位置参数（如 seed 的档位、runs 的子命令）。 */
  readonly positional: readonly string[];
  /** 全局选项。 */
  readonly options: GlobalOptions;
  /** 是否请求帮助。 */
  readonly helpRequested: boolean;
}

/**
 * 读取命令行选项的值。
 *
 * @param argv 参数列表。
 * @param index 值所在下标（调用方传入已自增的位置）。
 * @param flag 选项名（用于错误提示）。
 * @returns 选项值。
 * @throws {@link CliUsageError} 缺少值时抛出。
 */
function readOptionValue(argv: readonly string[], index: number, flag: string): string {
  const value = argv[index];
  if (value === undefined || value.startsWith('--')) {
    throw new CliUsageError(`${flag} 需要一个值`);
  }
  return value;
}

/**
 * 解析布尔选项值（embedding 开关）。
 *
 * @param rawValue 原始值。
 * @returns 布尔值。
 * @throws {@link CliUsageError} 取值不在允许集合内时抛出。
 */
function parseBooleanOption(rawValue: string): boolean {
  const normalized = rawValue.trim().toLowerCase();
  if (['on', 'true', '1', 'yes'].includes(normalized)) return true;
  if (['off', 'false', '0', 'no'].includes(normalized)) return false;
  throw new CliUsageError(`布尔选项只接受 on/off、true/false 或 1/0，实际为「${rawValue}」`);
}

/**
 * 解析命令行参数。
 *
 * @param argv 不含 node/脚本路径的参数列表。
 * @returns 解析结果。
 * @throws {@link CliUsageError} 未知选项或缺少选项值时抛出。
 */
function parseArguments(argv: readonly string[]): ParsedArguments {
  const positional: string[] = [];
  const flags: Record<string, string> = {};
  let operatorId: string | undefined;
  let embedding: boolean | undefined;
  let migrationsDirectory: string | undefined;
  let helpRequested = false;

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index] as string;
    if (argument === '--help' || argument === '-h') {
      helpRequested = true;
      continue;
    }
    if (argument === '--operator') {
      operatorId = readOptionValue(argv, index + 1, '--operator');
      index += 1;
      continue;
    }
    if (argument.startsWith('--operator=')) {
      operatorId = argument.slice('--operator='.length);
      continue;
    }
    if (argument === '--embedding') {
      embedding = parseBooleanOption(readOptionValue(argv, index + 1, '--embedding'));
      index += 1;
      continue;
    }
    if (argument.startsWith('--embedding=')) {
      embedding = parseBooleanOption(argument.slice('--embedding='.length));
      continue;
    }
    if (argument === '--directory') {
      migrationsDirectory = readOptionValue(argv, index + 1, '--directory');
      index += 1;
      continue;
    }
    if (argument.startsWith('--directory=')) {
      migrationsDirectory = argument.slice('--directory='.length);
      continue;
    }
    if (argument.startsWith('--')) {
      const equalsIndex = argument.indexOf('=');
      if (equalsIndex > 0) {
        const key = argument.slice(2, equalsIndex);
        flags[key] = argument.slice(equalsIndex + 1);
        continue;
      }
      const key = argument.slice(2);
      if (key === 'yes') {
        // 布尔确认 flag：`--yes` 单独出现等价于 true；也接受 `--yes 1`。
        const next = argv[index + 1];
        if (next === undefined || next.startsWith('-')) {
          flags[key] = 'true';
        } else {
          flags[key] = next;
          index += 1;
        }
        continue;
      }
      flags[key] = readOptionValue(argv, index + 1, `--${key === '' ? '值' : key}`);
      index += 1;
      continue;
    }
    if (argument.startsWith('-')) {
      throw new CliUsageError(`未知选项：${argument}`);
    }
    positional.push(argument);
  }

  return {
    command: positional[0] ?? 'help',
    positional: positional.slice(1),
    options: {
      operatorId,
      embedding,
      migrationsDirectory,
      flags,
    },
    helpRequested,
  };
}

/**
 * 分派命令并返回退出码。
 *
 * @returns 进程退出码。
 * @throws {@link CliUsageError} 命令或参数不合法时抛出。
 */
async function dispatch(): Promise<number> {
  const parsed = parseArguments(process.argv.slice(2));

  if (parsed.helpRequested || parsed.command === 'help') {
    writeLine(CLI_USAGE);
    return 0;
  }

  const flags = parsed.options.flags ?? {};
  switch (parsed.command) {
    case 'migrate': {
      if (parsed.positional.length > 0) {
        throw new CliUsageError('migrate 不接受位置参数；使用 --embedding/--directory 选项');
      }
      return runMigrateCommand(parsed.options);
    }
    case 'seed':
      return runSeedCommand(parsed.options, parsed.positional[0]);
    case 'runs':
      return runRunsCommand(parsed.options, parsed.positional[0], flags);
    case 'model-library':
    case 'library':
      // `library` 是模型库发行链命令组的短名称；旧 library target/batch/review/publish/
      // export/import 语义已退役，不再注册。
      return runModelLibraryGroup(parsed.options, parsed.positional, flags);
    case 'jobs':
      return runJobsCommand(parsed.options, parsed.positional[0], flags);
    case 'ops':
      return runOpsCommand(parsed.options, parsed.positional[0], flags);
    case 'account':
      return runAccountCommand(parsed.options, parsed.positional[0], flags);
    case 'audit':
      return runAuditTailCommand(parsed.options, flags);
    case 'status': {
      if (parsed.positional.length > 0) {
        throw new CliUsageError('status 不接受位置参数');
      }
      return runStatusCommand(parsed.options);
    }
    default:
      throw new CliUsageError(`未知命令：${parsed.command}`);
  }
}

dispatch()
  .then((exitCode) => {
    process.exitCode = exitCode;
  })
  .catch((error: unknown) => {
    if (error instanceof CliUsageError) {
      writeError(`用法错误：${error.message}`);
      writeError(CLI_USAGE);
      process.exitCode = 2;
      return;
    }
    if (error instanceof ConfigError) {
      writeError(error.message);
      process.exitCode = 1;
      return;
    }
    writeError(`命令执行失败：${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  });
