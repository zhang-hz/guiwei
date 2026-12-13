import { applyMigrations } from '@guiwei/backend';

import { recordCommandAudit, withCliContext, type GlobalOptions } from '../context.js';
import { writeError, writeLine } from '../output.js';

/**
 * `migrate` 命令：串行执行数据库迁移。
 *
 * @remarks 运行器持有 advisory lock 并逐条事务执行；命令成功/失败都尽力写审计（`ops.migrate`）。
 * 失败时退出码为 1，且 stderr 只输出迁移版本与 SQLSTATE/消息，不输出连接串。
 *
 * @param options 全局选项（operator、embedding 覆盖、迁移目录）。
 * @returns 进程退出码：0 成功，1 失败。
 */
export async function runMigrateCommand(options: GlobalOptions): Promise<number> {
  return withCliContext(options, async (context) => {
    const embeddingEnabled = options.embedding ?? context.config.search.embeddingEnabled;
    const migrationOptions = {
      embeddingEnabled,
      onProgress: writeLine,
      ...(options.migrationsDirectory === undefined
        ? {}
        : { directory: options.migrationsDirectory }),
    };

    writeLine(`迁移开始：embedding=${embeddingEnabled ? 'on' : 'off'}`);
    try {
      const result = await applyMigrations(context.pool, migrationOptions);
      writeLine(
        `迁移结果：applied=${result.applied.length} alreadyApplied=${result.alreadyApplied.length} skipped=${result.skipped.length}`,
      );
      if (result.applied.length > 0) {
        writeLine(`执行版本：${result.applied.join(', ')}`);
      }
      if (result.skipped.length > 0) {
        writeLine(`条件迁移跳过：${result.skipped.join(', ')}`);
      }
      await recordCommandAudit(context, 'ops.migrate', 'success', {
        embeddingEnabled,
        applied: result.applied,
        skipped: result.skipped,
      });
      return 0;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      writeError(`迁移失败：${message}`);
      await recordCommandAudit(context, 'ops.migrate', 'failure', { embeddingEnabled }, message).catch(
        (auditError: unknown) => {
          writeError(
            `审计写入失败（迁移失败已上报）：${auditError instanceof Error ? auditError.message : String(auditError)}`,
          );
        },
      );
      return 1;
    }
  });
}
