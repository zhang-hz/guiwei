import { checkDatabaseHealth, getMigrationStatus } from '@guiwei/backend';

import { withCliContext, type GlobalOptions } from '../context.js';
import { writeError, writeLine } from '../output.js';

/**
 * `status` 命令：只读检查数据库健康与迁移状态。
 *
 * @remarks
 * - 只读观测：不写审计、不修改数据；
 * - 仍要求 operator（`--operator` 或 `OPS_OPERATOR_ID`）：所有 CLI 命令统一身份口径，
 *   便于部署脚本用同一调用约定，也让后续按身份记录只读访问时有稳定来源；
 * - 任何一项不健康时退出码为 1，便于部署脚本做健康门禁。
 *
 * @param options 全局选项（operator 必填，缺失时由上下文装配抛 {@link ConfigError}）。
 * @returns 进程退出码：0 全部健康，1 存在待执行迁移或数据库不可用。
 * @throws {@link ConfigError} 配置非法或缺少 operator 身份时抛出（由 {@link withCliContext} 统一处理）。
 */
export async function runStatusCommand(options: GlobalOptions): Promise<number> {
  return withCliContext(options, async (context) => {
    const embeddingEnabled = options.embedding ?? context.config.search.embeddingEnabled;
    const health = await checkDatabaseHealth(context.pool);
    writeLine(
      `数据库：ok=${String(health.ok)} latencyMs=${health.latencyMs} serverVersion=${health.serverVersion ?? 'unknown'}` +
        (health.errorCode === undefined ? '' : ` errorCode=${health.errorCode}`),
    );

    const status = await getMigrationStatus(context.pool, {
      embeddingEnabled,
      ...(options.migrationsDirectory === undefined
        ? {}
        : { directory: options.migrationsDirectory }),
    });
    writeLine(`迁移：currentVersion=${status.currentVersion ?? 'none'} pending=${status.pending.length}`);
    if (status.pending.length > 0) {
      writeLine(`待执行：${status.pending.map((migration) => migration.fileName).join(', ')}`);
    }
    if (status.skipped.length > 0) {
      writeLine(
        `条件迁移跳过：${status.skipped.map((migration) => migration.fileName).join(', ')}（embedding 关闭）`,
      );
    }
    for (const issue of status.issues) {
      writeError(`迁移问题：${issue}`);
    }
    writeLine(`状态：${health.ok && status.ok ? 'healthy' : 'unhealthy'}`);
    return health.ok && status.ok ? 0 : 1;
  });
}
