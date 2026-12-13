import { SEED_LEVELS, runSeed, type SeedLevel } from '@guiwei/backend';

import { recordCommandAudit, withCliContext, type GlobalOptions } from '../context.js';
import { CliUsageError, writeError, writeLine } from '../output.js';

const DEFAULT_SEED_LEVEL: SeedLevel = 'minimal';

/**
 * 校验种子档位参数。
 *
 * @param rawLevel 命令行传入的档位（可为 undefined，使用默认值）。
 * @returns 合法的种子档位。
 * @throws {@link CliUsageError} 档位不在注册表内时抛出（退出码 2）。
 */
function parseSeedLevel(rawLevel: string | undefined): SeedLevel {
  if (rawLevel === undefined) {
    return DEFAULT_SEED_LEVEL;
  }
  if ((SEED_LEVELS as readonly string[]).includes(rawLevel)) {
    return rawLevel as SeedLevel;
  }
  throw new CliUsageError(`未知种子档位「${rawLevel}」；可用档位：${SEED_LEVELS.join(', ')}`);
}

/**
 * `seed` 命令：写入系统种子数据（幂等）。
 *
 * @remarks 先校验迁移版本再写入；档位未定义数据集时显式失败（退出码 1），不静默空跑。
 * 成功/失败均尽力写审计（`ops.seed`）。
 *
 * @param options 全局选项。
 * @param rawLevel 命令行的档位参数。
 * @returns 进程退出码：0 成功，1 失败。
 */
export async function runSeedCommand(options: GlobalOptions, rawLevel: string | undefined): Promise<number> {
  const level = parseSeedLevel(rawLevel);
  return withCliContext(options, async (context) => {
    const embeddingEnabled = options.embedding ?? context.config.search.embeddingEnabled;
    writeLine(`种子开始：level=${level} embedding=${embeddingEnabled ? 'on' : 'off'}`);
    try {
      const result = await runSeed(context.pool, {
        level,
        embeddingEnabled,
        onProgress: writeLine,
      });
      for (const contribution of result.contributions) {
        writeLine(
          contribution.skippedReason === undefined
            ? `贡献者 ${contribution.id}：写入 ${contribution.inserted} 行`
            : `贡献者 ${contribution.id}：跳过（${contribution.skippedReason}）`,
        );
      }
      writeLine(`种子结果：level=${result.level} totalInserted=${result.totalInserted}`);
      await recordCommandAudit(context, 'ops.seed', 'success', {
        level: result.level,
        totalInserted: result.totalInserted,
      });
      return 0;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      writeError(`种子失败：${message}`);
      await recordCommandAudit(context, 'ops.seed', 'failure', { level }, message).catch(
        (auditError: unknown) => {
          writeError(
            `审计写入失败（种子失败已上报）：${auditError instanceof Error ? auditError.message : String(auditError)}`,
          );
        },
      );
      return 1;
    }
  });
}
