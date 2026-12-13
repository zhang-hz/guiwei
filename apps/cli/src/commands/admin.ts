/**
 * 管理与运维离线命令：任务看板/重试/取消、运营状态与审计尾部（CLI 骨架）。
 *
 * 职责（`docs/architecture/implementation/backend.md` §10.4 运维命令表）：
 * - `jobs list|retry|cancel`：家庭任务看板、dead→queued 重试（写审计）、取消（复用任务服务语义）；
 * - `ops status`：数据库连通性/迁移版本 + 存储用量只读快照（family 可选）；
 * - `audit tail`：审计日志尾部（只读，游标分页单页）。
 *
 * 边界：全部命令只在本机以部署凭据运行；不暴露 HTTP 入口（任务 retry/备份状态契约未注册 Web 端点，
 * 待 contracts 补契约后再开）；不修改业务数据（重试/取消只作用于 jobs 状态机）。
 *
 * 维护归属：管理与运维。
 */
import {
  createAdminOpsServices,
  createMediaServices,
  createUnitOfWork,
  getMigrationStatus,
  JobsService,
  type AdminJobsQueryInput,
  type AdminOpsServices,
} from '@guiwei/backend';

import { recordCommandAudit, withCliContext, type CliContext, type GlobalOptions } from '../context.js';
import { CliUsageError, writeError, writeLine } from '../output.js';

/** 解析必填字符串选项。 */
function requireFlag(flags: Readonly<Record<string, string>>, name: string): string {
  const value = flags[name];
  if (value === undefined || value.trim().length === 0) {
    throw new CliUsageError(`缺少必填参数 --${name}`);
  }
  return value;
}

/** 解析整数选项。 */
function integerFlag(
  flags: Readonly<Record<string, string>>,
  name: string,
  fallback: number,
  range: { readonly min: number; readonly max: number },
): number {
  const raw = flags[name];
  if (raw === undefined) return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < range.min || parsed > range.max) {
    throw new CliUsageError(`参数 --${name} 必须是 ${range.min}–${range.max} 的整数`);
  }
  return parsed;
}

/** CLI 运维服务集合。 */
interface CliAdminContext {
  readonly services: AdminOpsServices;
  readonly media: ReturnType<typeof createMediaServices>;
}

/** 装配 CLI 运维服务（与运维命令共用）。 */
function createCliAdminContext(context: CliContext): CliAdminContext {
  const uow = createUnitOfWork({
    pool: context.pool,
    defaultStatementTimeoutMs: context.config.database.statementTimeoutMs,
    defaultTimeoutMs: context.config.database.transactionTimeoutMs,
  });
  const jobs = new JobsService({ pool: context.pool, uow });
  const media = createMediaServices({
    uow,
    config: context.config.media,
    jobs,
  });
  const services = createAdminOpsServices({
    uow,
    jobs,
    quota: media.quota,
    store: media.store,
  });
  return { services, media };
}

/**
 * `jobs list`：家庭任务看板（只读）。
 *
 * @param options 全局选项。
 * @param flags 命令行选项（`--family`、`--status`、`--type`、`--prefix`、`--limit`）。
 * @returns 进程退出码。
 */
export async function runJobsListCommand(
  options: GlobalOptions,
  flags: Readonly<Record<string, string>>,
): Promise<number> {
  const familyId = requireFlag(flags, 'family');
  return withCliContext(options, async (context) => {
    try {
      const { services } = createCliAdminContext(context);
      const limit = integerFlag(flags, 'limit', 20, { min: 1, max: 100 });
      const response = await services.jobsAdmin.list(familyId, {
        ...(flags['status'] === undefined
          ? {}
          : { status: flags['status'] as NonNullable<AdminJobsQueryInput['status']> }),
        ...(flags['type'] === undefined
          ? {}
          : { type: flags['type'] as NonNullable<AdminJobsQueryInput['type']> }),
        ...(flags['prefix'] === undefined ? {} : { typePrefix: flags['prefix'] }),
        limit,
      });
      for (const job of response.items) {
        writeLine(
          `${job.id}  ${job.status.padEnd(9)}  ${job.type.padEnd(22)}  progress=${String(job.progress).padStart(3)}%  ${job.stage ?? '-'}  run=${job.runId ?? '-'}`,
        );
      }
      writeLine(`共 ${response.items.length} 条（hasMore=${String(response.hasMore)}）`);
      return 0;
    } catch (error: unknown) {
      return fail(context, 'ops.jobs_list', { familyId }, error);
    }
  });
}

/**
 * `jobs retry`：重试 dead 任务（dead→queued，写审计）。
 *
 * @param options 全局选项。
 * @param flags 命令行选项（`--family`、`--job`）。
 * @returns 进程退出码。
 */
export async function runJobsRetryCommand(
  options: GlobalOptions,
  flags: Readonly<Record<string, string>>,
): Promise<number> {
  const familyId = requireFlag(flags, 'family');
  const jobId = requireFlag(flags, 'job');
  return withCliContext(options, async (context) => {
    try {
      const { services } = createCliAdminContext(context);
      const job = await services.jobsAdmin.retry({
        familyId,
        jobId,
        actorUserId: null,
        requestId: 'cli.jobs.retry',
      });
      writeLine(`任务已重试：job=${job.id} type=${job.type} status=${job.status}`);
      await recordCommandAudit(context, 'ops.jobs_retry', 'success', { familyId, jobId });
      return 0;
    } catch (error: unknown) {
      return fail(context, 'ops.jobs_retry', { familyId, jobId }, error);
    }
  });
}

/**
 * `jobs cancel`：取消任务（queued 立即取消、running 登记取消请求）。
 *
 * @param options 全局选项。
 * @param flags 命令行选项（`--family`、`--job`）。
 * @returns 进程退出码。
 */
export async function runJobsCancelCommand(
  options: GlobalOptions,
  flags: Readonly<Record<string, string>>,
): Promise<number> {
  const familyId = requireFlag(flags, 'family');
  const jobId = requireFlag(flags, 'job');
  return withCliContext(options, async (context) => {
    try {
      const { services } = createCliAdminContext(context);
      const job = await services.jobsAdmin.cancel(familyId, jobId);
      writeLine(`取消请求已处理：job=${job.id} status=${job.status}`);
      await recordCommandAudit(context, 'ops.jobs_cancel', 'success', { familyId, jobId });
      return 0;
    } catch (error: unknown) {
      return fail(context, 'ops.jobs_cancel', { familyId, jobId }, error);
    }
  });
}

/**
 * `ops status`：数据库/迁移/存储只读状态。
 *
 * @param options 全局选项。
 * @param flags 命令行选项（`--family` 可选：提供时输出家庭存储快照）。
 * @returns 进程退出码。
 */
export async function runOpsStatusCommand(
  options: GlobalOptions,
  flags: Readonly<Record<string, string>>,
): Promise<number> {
  return withCliContext(options, async (context) => {
    try {
      const ping = await context.pool.query<{ ok: number }>('SELECT 1 AS ok');
      writeLine(`数据库：${ping.rows[0]?.ok === 1 ? 'ok' : 'unknown'}`);
      const migration = await getMigrationStatus(context.pool, {
        embeddingEnabled: options.embedding ?? context.config.search.embeddingEnabled,
      });
      writeLine(
        migration.ok
          ? `迁移：已就绪（applied=${migration.applied.length} pending=${migration.pending.length}）`
          : `迁移：未就绪（${[...migration.issues, ...migration.pending.map((item) => item.fileName)].join('；')}）`,
      );
      const familyId = flags['family'];
      if (familyId !== undefined) {
        const { services } = createCliAdminContext(context);
        const storage = await services.admin.storage(familyId);
        writeLine(
          `存储：mediaBytes=${storage.mediaBytes} fileCount=${storage.fileCount} exportBytes=${storage.exportBytes} quota=${storage.mediaQuotaBytes} diskUsedRatio=${storage.diskUsedRatio.toFixed(3)}`,
        );
      } else {
        writeLine('存储：未指定 --family，跳过家庭存储快照');
      }
      // 开发环境按部署口径不启用备份；生产化时再接入部署级只读备份状态。
      writeLine('备份：开发环境不启用备份（生产化时再接入）');
      return 0;
    } catch (error: unknown) {
      return fail(context, 'ops.status', {}, error);
    }
  });
}

/**
 * `audit tail`：审计日志尾部（只读单页）。
 *
 * @param options 全局选项。
 * @param flags 命令行选项（`--family`、`--limit`、`--action`）。
 * @returns 进程退出码。
 */
export async function runAuditTailCommand(
  options: GlobalOptions,
  flags: Readonly<Record<string, string>>,
): Promise<number> {
  const familyId = requireFlag(flags, 'family');
  return withCliContext(options, async (context) => {
    try {
      const { services } = createCliAdminContext(context);
      const limit = integerFlag(flags, 'limit', 20, { min: 1, max: 100 });
      const response = await services.admin.audit(familyId, {
        ...(flags['action'] === undefined ? {} : { action: flags['action'] }),
        limit,
      });
      for (const entry of response.items) {
        writeLine(
          `${entry.createdAt}  ${entry.result.padEnd(7)}  ${entry.action.padEnd(26)}  actor=${entry.actorName ?? '-'}  entity=${entry.entityType ?? '-'}/${entry.entityId ?? '-'}  request=${entry.requestId ?? '-'}`,
        );
      }
      writeLine(`共 ${response.items.length} 条（hasMore=${String(response.hasMore)}）`);
      return 0;
    } catch (error: unknown) {
      return fail(context, 'ops.audit_tail', { familyId }, error);
    }
  });
}

/** 统一失败处理（输出 + 尽力写审计）。 */
async function fail(
  context: CliContext,
  action: string,
  summary: Readonly<Record<string, unknown>>,
  error: unknown,
): Promise<number> {
  const message = error instanceof Error ? error.message : String(error);
  writeError(`命令失败：${message}`);
  await recordCommandAudit(context, action, 'failure', summary, message).catch((auditError: unknown) => {
    writeError(
      `审计写入失败（命令失败已上报）：${auditError instanceof Error ? auditError.message : String(auditError)}`,
    );
  });
  return 1;
}

/**
 * `jobs` 子命令分派。
 *
 * @param options 全局选项。
 * @param subcommand 子命令（list/retry/cancel）。
 * @param flags 命令行选项。
 * @returns 进程退出码。
 */
export async function runJobsCommand(
  options: GlobalOptions,
  subcommand: string | undefined,
  flags: Readonly<Record<string, string>>,
): Promise<number> {
  switch (subcommand) {
    case 'list':
      return runJobsListCommand(options, flags);
    case 'retry':
      return runJobsRetryCommand(options, flags);
    case 'cancel':
      return runJobsCancelCommand(options, flags);
    default:
      throw new CliUsageError(`jobs 子命令只接受 list|retry|cancel，收到「${subcommand ?? ''}」`);
  }
}

/**
 * `ops` 子命令分派。
 *
 * @param options 全局选项。
 * @param subcommand 子命令（status）。
 * @param flags 命令行选项。
 * @returns 进程退出码。
 */
export async function runOpsCommand(
  options: GlobalOptions,
  subcommand: string | undefined,
  flags: Readonly<Record<string, string>>,
): Promise<number> {
  switch (subcommand) {
    case 'status':
      return runOpsStatusCommand(options, flags);
    default:
      throw new CliUsageError(`ops 子命令只接受 status，收到「${subcommand ?? ''}」`);
  }
}
