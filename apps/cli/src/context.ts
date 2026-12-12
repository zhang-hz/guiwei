import {
  ConfigError,
  closePool,
  createPool,
  loadConfig,
  recordOpsAudit,
  type Config,
  type Pool,
} from '@guiwei/backend';
import type { OpsAuditResult } from '@guiwei/backend';

/**
 * CLI 运行时上下文装配。
 *
 * 职责：加载部署配置（`ConfigContext='cli'`：只要求数据库连接与 operator 身份）、创建小连接池、
 * 在命令结束时可靠关闭连接池。离线命令不接收网络流量，因此连接池上限固定为 2（远低于 5 的测试上限）。
 *
 * 边界：
 * - 所有命令（含只读 `status`）都必须提供 operator：写命令用其写审计摘要，只读命令不写库但保持
 *   统一的调用约定与操作归属，避免部署脚本出现「有的命令要身份、有的不要」的分叉；
 * - 不做交互式提示；所有输入来自参数与环境变量，便于部署脚本与审计自动化。
 */

/** 全局选项（由 main 解析后传入）。 */
export interface GlobalOptions {
  /** `--operator`；缺省回落到 `OPS_OPERATOR_ID`。 */
  readonly operatorId: string | undefined;
  /** `--embedding` 覆盖值；undefined 表示使用配置注册表。 */
  readonly embedding: boolean | undefined;
  /** `--directory` 迁移目录覆盖（测试/预检用）。 */
  readonly migrationsDirectory: string | undefined;
  /** 命令级通用选项（如 `--entry`/`--revision`/`--operator` 之外的业务参数）；由命令自行校验。 */
  readonly flags?: Readonly<Record<string, string>>;
}

/** 已装配的 CLI 上下文。 */
export interface CliContext {
  /** 部署配置（不可变）。 */
  readonly config: Config;
  /** 数据库连接池；命令结束时由 {@link withCliContext} 关闭。 */
  readonly pool: Pool;
  /** 解析后的离线操作者身份。 */
  readonly operatorId: string;
}

/**
 * 装配上下文并执行命令，随后关闭连接池。
 *
 * @typeParam T 命令返回值（CLI 中通常为退出码）。
 * @param options 全局选项。
 * @param work 命令实现。
 * @returns 命令返回值。
 * @throws {@link ConfigError} 配置非法或缺少 operator 身份时抛出（含只读命令）。
 */
export async function withCliContext<T>(
  options: GlobalOptions,
  work: (context: CliContext) => Promise<T>,
): Promise<T> {
  const config = loadConfig(process.env, 'cli');
  const operatorId = options.operatorId ?? config.ops.operatorId;
  if (operatorId === undefined || operatorId.trim().length === 0) {
    throw new ConfigError([
      'OPS_OPERATOR_ID: 离线运维命令必须提供操作者身份（--operator 或 OPS_OPERATOR_ID）',
    ]);
  }

  const pool = createPool(config.database, {
    applicationName: 'guiwei-cli',
    maxConnections: 2,
    connectionTimeoutMs: 5_000,
  });

  try {
    return await work({ config, pool, operatorId });
  } finally {
    await closePool(pool);
  }
}

/**
 * 写一条命令级审计记录。
 *
 * @remarks 审计写入失败不改变命令退出码（由调用方决定是否额外告警）：迁移/种子已提交的副作用
 * 不应因审计失败被回滚，但调用方必须把失败打印到 stderr 以便追查。
 *
 * @param context CLI 上下文（提供连接池与操作者）。
 * @param action 动作名，如 `ops.migrate`。
 * @param result 成功/失败。
 * @param summary 结构化摘要（不得含敏感信息）。
 * @param failureCode 失败原因（不含敏感信息）。
 */
export async function recordCommandAudit(
  context: CliContext,
  action: string,
  result: OpsAuditResult,
  summary: Readonly<Record<string, unknown>>,
  failureCode?: string,
): Promise<void> {
  await recordOpsAudit(context.pool, {
    operatorId: context.operatorId,
    action,
    result,
    summary,
    failureCode,
  });
}
