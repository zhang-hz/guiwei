/**
 * 离线运维命令（Run 闸门只读）：`runs list`。
 *
 * 职责：列出等待人工闸门（`waiting_human`）的生产 Run，供离线运维排障；只读 `runs` 表。
 *
 * 边界：
 * - 不读旧模型库/目录表（已由 `models`/`model_revisions` 取代）；模型库的发行链与
 *   RuntimeProfile 操作走 `model-library` 命令组；
 * - `runs continue` 不再注册：闸门决策在管理台/内容链完成，CLI 不写 Run 状态。
 *
 * 依赖方向：`withCliContext` 与 CLI output；不依赖 Clay 写服务/HTTP/Worker。
 *
 * 权威文档：`docs/architecture/implementation/backend.md` §10.4（离线运维 CLI）；
 * `docs/architecture/implementation/model-library.md` §11.4。
 *
 * 维护归属：平台域后端（backend-platform）。
 */
import { withCliContext, type GlobalOptions } from '../context.js';
import { CliUsageError, writeLine } from '../output.js';

/**
 * 解析正整数选项。
 *
 * @param flags 命令行选项。
 * @param name 选项名。
 * @param options 是否必填与下限。
 * @returns 解析后的正整数；未提供且非必填时为 undefined。
 * @throws {@link CliUsageError} 缺少必填项或不是合法正整数。
 */
function integerFlag(
  flags: Readonly<Record<string, string>>,
  name: string,
  options: { readonly required: boolean; readonly min?: number },
): number | undefined {
  const raw = flags[name];
  if (raw === undefined) {
    if (options.required) throw new CliUsageError(`缺少必填参数 --${name}`);
    return undefined;
  }
  const parsed = Number.parseInt(raw, 10);
  const min = options.min ?? Number.NEGATIVE_INFINITY;
  if (!Number.isInteger(parsed) || parsed < min) {
    throw new CliUsageError(`--${name} 必须是 ≥${String(options.min ?? 0)} 的整数`);
  }
  return parsed;
}

/**
 * `runs` 命令：等待人工闸门的 Run 列表（只读）。
 *
 * @param options 全局选项。
 * @param subcommand 子命令（仅 `list`）。
 * @param flags 命令行选项（`--limit`）。
 * @returns 进程退出码。
 * @throws {@link CliUsageError} 未知子命令/非法选项。
 */
export async function runRunsCommand(
  options: GlobalOptions,
  subcommand: string | undefined,
  flags: Readonly<Record<string, string>>,
): Promise<number> {
  if (subcommand !== 'list') {
    if (subcommand === 'continue') {
      throw new CliUsageError(
        'runs continue 已退役：闸门决策在管理台/内容链完成，CLI 不写 Run 状态',
      );
    }
    throw new CliUsageError('未知 runs 子命令：仅支持 list');
  }
  const limit = integerFlag(flags, 'limit', { required: false, min: 1 }) ?? 50;
  return withCliContext(options, async (context) => {
    const result = await context.pool.query<{
      id: string;
      job_id: string | null;
      family_id: string | null;
      waiting_reason: string | null;
      profile: string | null;
      updated_at: Date;
    }>(
      `SELECT id, job_id, family_id, waiting_reason, profile, updated_at
         FROM runs WHERE status = 'waiting_human' ORDER BY updated_at DESC LIMIT $1`,
      [limit],
    );
    for (const run of result.rows) {
      writeLine(
        `run=${run.id} job=${run.job_id ?? '-'} family=${run.family_id ?? 'system'} profile=${run.profile ?? '-'} waiting=${run.waiting_reason ?? '-'}`,
      );
    }
    writeLine(`共 ${String(result.rows.length)} 个等待人工闸门的 Run`);
    return 0;
  });
}
