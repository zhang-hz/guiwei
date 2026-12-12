/**
 * `ops.cleanup` Worker handler：每日清理媒体过期资源、文件引用对账、保留策略（jobs/runs/idempotency）
 * 与认证/生命周期/回收站（目标全集见 `OPS_CLEANUP_TARGETS`）。
 *
 * 职责：payload `{targets?: string[]}` 指定清理目标；已实现：
 * - `media-expired`：过期上传会话、陈旧临时目录、软删超宽限期文件、孤儿对象（MediaGcService，单次限量）；
 * - `media-references`：软删超宽限期仍无引用的 committed 文件兜底软删（FileAccessService.reconcileReferences）；
 *   非终态 Run（queued/running/waiting_human）的媒体资产按 Run 归属保护，结果分别上报
 *   `reconciledFiles`（软删数）与 `reconciledRunProtectedAssets`（保护保留数）；
 * - `jobs-retention`：终结态任务超保留期分批删除（job_events 与 job 关联 Run 级联；进行中/未过期保留）；
 * - `runs-retention`：先收尾超过 TTL 的 `waiting_human` Run（自动取消 + 回收）与终态残留，
 *   再删除终结态 Run 超保留期行（run_steps 级联；进行中保留；TTL 需产品确认，默认 7 天）；
 * - `idempotency-retention`：`expires_at` 已过的幂等键分批删除（未过期保留）；
 * - `auth-throttle`：认证限流表中窗口已过期的计数行分批删除；锁定中的行不受影响；
 *   有删除时写一条 `auth.throttle.cleanup` 审计（只含删除行数与批次数）；
 * - `lifecycle-expired`：有界数据（auth_challenges/sessions/upload_sessions/catalog_lookup_cache/
 *   ai_cache/invitations/account_recovery_grants）过期行分批删除（`deleteExpiredLifecycleBatch`，
 *   宽限见 invariant 04 口径；invitations 与 account_recovery_grants 保留 30 天）；
 *   有删除时每表每批写一条 `ops.lifecycle.cleanup` 审计（只含表名/删除行数/批次数）；
 * - `admin-import`：导入上传 owner 生命周期——`open` 过期会话置 `expired`；`completed` 未消费与
 *   历史 `consumed` 未释放的 `file_refs(owner_type='import_upload')` 释放并按需软删文件（G-05）；
 * - `export-retention`：导出产物到期清理——`ready` 且过期后释放 `export_job` 引用、软删文件并置
 *   `expired`；长期 `processing` 行置 `failed`（可观测终态）；文件字节由 `media.gc` 宽限回收；
 * - `items-trash`：回收站软删满 30 天的物品分批彻底删除（先解除照片文件引用、再删物品并写审计；
 *   幂等、失败整批回滚后可重试；未到期回收站项不受影响）；
 * - `spaces-trash`：回收站软删满 30 天的柜子/收纳盒逐行物理删除（保存点隔离；被 RESTRICT 引用
 *   阻塞的行跳过并计数，绝不强删；柜体封面引用经 media 解除）；
 * - `family-deletion`：家庭注销冷静期到期执行——删除到期 `pending_deletion` 家庭（业务行级联 +
 *   用户清理 + 审计），事务提交后删除该家庭媒体对象（孤儿兜底为 `media.gc`）；
 * - `notifications-retention`：通知已读 90 天/未读 180 天分批删除（有删除时写
 *   `ops.notifications.cleanup` 审计，只含删除行数与批次数）；
 * - `audit-retention`：审计日志超 365 天分批删除（每批写 `ops.audit.cleanup` 审计与 job_events 计数）；
 * - `history-retention`：物品移动/库存流水/已归还借还记录/AI 用量 365 天、purged 文件元数据行
 *   90 天，逐表分批删除（每表每批写 `ops.history.cleanup` 审计）；
 * - `render-retention`：客户端渲染终态任务 30 天、离线渲染客户端 7 天分批删除（每表每批写
 *   `ops.render.cleanup` 审计）；
 * - `model-library`：模型库工作台终态操作数据清理——终态 run 90 天、终态 target/batch 30 天分批
 *   删除；清 run 先置空 revision 的 `registered_by_run_id`，清 target 先删其 run，清 batch 只置空
 *   `model_targets.batch_id`；不删非终态行、不改 revision 内容/当前指针/绑定，按设计不写业务审计。
 *
 * 边界：jobs/runs/media/items/admin/authFamily 清理经各自域导出的清理函数执行；通知/审计/历史/
 * 渲染的保留期执行面集中在 ops 层（`ops/*-retention.ts` 白名单 + 条件删除），只删保留期允许行、
 * 不写业务状态；单批有限、循环受 `maxBatches` 约束，进度事件逐批上报；目标清单唯一来源为
 * `OPS_CLEANUP_TARGETS`，未知 target 或缺装配端口直接失败（不静默 skipped），执行后逐 target
 * 写 `job_events` 供编排完整性断言。
 *
 * 权威文档：`docs/architecture/implementation/backend.md` §7.5–§7.6；
 * `docs/architecture/backend/jobs-and-events.md` §6。
 *
 * 维护归属：平台域后端（backend-platform）。
 */
import {
  DEFAULT_IDEMPOTENCY_RETENTION_DAYS,
  DEFAULT_JOBS_RETENTION_DAYS,
  DEFAULT_RUNS_RETENTION_DAYS,
  HISTORY_RETENTION_TABLES,
  LIFECYCLE_EXPIRED_TABLES,
  auditLogsRetentionCutoff,
  deleteExpiredAuditLogsBatch,
  deleteExpiredHistoryBatch,
  deleteExpiredLifecycleBatch,
  deleteExpiredIdempotencyKeys,
  deleteExpiredNotificationsBatch,
  deleteExpiredPairRequestsBatch,
  deleteExpiredThrottleBatch,
  deleteOfflineRenderClientsBatch,
  deleteTerminalJobs,
  deleteTerminalModelBatchesBatch,
  deleteTerminalModelRunsBatch,
  deleteTerminalModelTargetsBatch,
  deleteTerminalRenderTasksBatch,
  deleteTerminalRuns,
  DEFAULT_WAITING_HUMAN_TTL_DAYS,
  historyRetentionCutoff,
  insertAuditLog,
  JobExecutionError,
  modelLibraryRetentionCutoffs,
  notificationRetentionCutoffs,
  renderRetentionCutoffs,
  resolveOpsCleanupTargets,
  RETENTION_BATCH_LIMIT,
} from '@guiwei/backend';
import type {
  JobHandler,
  JobHandlerContext,
  JobHandlerResult,
  MediaServices,
  SystemTx,
} from '@guiwei/backend';

/** 保留清理参数（天数与批量；缺省取文档默认值）。 */
export interface OpsRetentionOptions {
  /** 终结态任务保留天数（默认 30）。 */
  readonly jobsDays?: number;
  /** 终结态 Run 保留天数（默认 90）。 */
  readonly runsDays?: number;
  /** 过期幂等键保留天数（默认 7，按 `expires_at` 判定）。 */
  readonly idempotencyDays?: number;
  /** 单批删除上限（默认 500）。 */
  readonly batchLimit?: number;
  /** 单目标单次运行最多批数（默认 10，避免超时）。 */
  readonly maxBatches?: number;
  /** `waiting_human` Run TTL（天；默认 7，需产品确认）。 */
  readonly waitingHumanTtlDays?: number;
}

/** 运维清理 handler 选项。 */
export interface OpsHandlerOptions {
  /** 媒体服务集合（GC/引用对账）。 */
  readonly services: MediaServices;
  /** 保留策略清理参数（组合根从 config.retention 注入）。 */
  readonly retention?: OpsRetentionOptions;
  /** 回收站到期清理端口（items 域 `ItemTrashCleanup`；缺省则该 target 失败，不静默跳过）。 */
  readonly itemsTrash?: ItemsTrashCleanupPort;
  /** 回收站柜子/收纳盒清理端口（spaces 域 `SpacesTrashCleanup`；缺省则 target 失败）。 */
  readonly spacesTrash?: SpacesTrashCleanupPort;
  /** 管理台 owner 文件引用清理端口（admin 域 `AdminOwnerLifecycleCleanup`；缺省则 target 失败）。 */
  readonly adminOwnerLifecycle?: OpsAdminOwnerLifecyclePort;
  /** 家庭注销取消期到期执行端口（authFamily 域 `FamilyDeletionCleanup`；缺省则 target 失败）。 */
  readonly familyDeletion?: FamilyDeletionCleanupPort;
  /**
   * Run 收敛端口（Clay 域 `ClayRunConvergencePort`）：终态残留清理与 `waiting_human` TTL。
   *
   * @remarks 缺省时 `runs-retention` 目标失败（fail-closed），避免中间态无界堆积被静默跳过。
   */
  readonly runSettlement?: OpsRunSettlementPort;
}

/** Run 收敛端口（在 `ops.cleanup` 批次事务内执行）。 */
export interface OpsRunSettlementPort {
  /** 收尾超过 TTL 的 `waiting_human` Run。 */
  expireWaitingHuman(
    tx: SystemTx,
    updatedBefore: Date,
    limit: number,
  ): Promise<{ readonly expired: number; readonly hasMore: boolean }>;
  /** 清理终态 Run 遗留的检查点与工作区。 */
  settleTerminalResidue(
    tx: SystemTx,
    limit: number,
  ): Promise<{ readonly converged: number; readonly hasMore: boolean }>;
}

/** 回收站到期清理端口（单批；幂等，可重试）。 */
export interface ItemsTrashCleanupPort {
  /** 清理一批到期回收站物品。 */
  purgeBatch(limit: number): Promise<{ readonly purged: number; readonly hasMore: boolean }>;
}

/** 柜子/收纳盒回收站到期清理端口（`spaces-trash`；单批、幂等）。 */
export interface SpacesTrashCleanupPort {
  /** 清理一批到期回收站柜子/收纳盒；被引用阻塞的行跳过并计数。 */
  purgeBatch(limit: number): Promise<{
    readonly purgedCabinets: number;
    readonly purgedContainers: number;
    readonly skippedBlocked: number;
    readonly hasMore: boolean;
  }>;
}

/** 管理台 owner 文件引用清理端口（`admin-import` / `export-retention`；单批、幂等）。 */
export interface OpsAdminOwnerLifecyclePort {
  /** 清理一批导入上传 owner（过期 open 会话 + 到期 completed/历史 consumed 引用）。 */
  expireImportUploads(limit: number): Promise<{
    readonly expired: number;
    readonly releasedRefs: number;
    readonly releasedFiles: number;
    readonly hasMore: boolean;
  }>;
  /** 清理一批导出产物 owner（到期 ready 行释放文件 + 长期 processing 置 failed + 30 天历史行删除）。 */
  expireExportArchives(limit: number): Promise<{
    readonly expired: number;
    readonly releasedRefs: number;
    readonly releasedFiles: number;
    readonly staleFailed: number;
    readonly pruned: number;
    readonly hasMore: boolean;
  }>;
}

/** 家庭注销冷静期到期执行端口（单批；幂等，可重试）。 */
export interface FamilyDeletionCleanupPort {
  /** 删除一批到期注销家庭；返回需在事务提交后物理删除的媒体对象键。 */
  deleteBatch(limit: number): Promise<{
    /** 执行开关/备份门未开启时为 true（本批未删除任何数据）。 */
    readonly skipped: boolean;
    /** 跳过原因（当前仅 `disabled`）。 */
    readonly skipReason?: 'disabled';
    readonly deletedFamilies: number;
    readonly deletedUsers: number;
    readonly mediaStorageKeys: readonly string[];
    readonly hasMore: boolean;
  }>;
}

/** 一天毫秒数。 */
const DAY_MS = 24 * 60 * 60 * 1_000;

/**
 * 读取 payload 目标列表（未知目标 fail-closed）。
 *
 * @param payload 任务 payload。
 * @returns 已校验的目标顺序列表。
 * @throws {JobExecutionError} 声明了未实现的目标时抛出（不可重试，避免拼错被静默跳过）。
 */
function readTargets(payload: unknown): readonly string[] {
  try {
    return resolveOpsCleanupTargets(payload);
  } catch (error: unknown) {
    throw new JobExecutionError({
      code: 'OPS_CLEANUP_TARGET_INVALID',
      message: error instanceof Error ? error.message : 'ops.cleanup 清理目标非法',
      retryable: false,
    });
  }
}

/** 保留清理结果（本目标本轮）。 */
export interface RetentionCleanupResult {
  /** 删除行数。 */
  readonly deleted: number;
  /** 执行批数。 */
  readonly batches: number;
}

/** 按批执行保留清理（每批独立系统短事务，进度事件上报）。 */
async function runBatched(
  context: JobHandlerContext,
  options: OpsRetentionOptions,
  label: string,
  execute: (tx: SystemTx, limit: number) => Promise<number>,
  onBatch?: (tx: SystemTx, deleted: number, batch: number) => Promise<void>,
): Promise<RetentionCleanupResult> {
  const limit = Math.max(1, options.batchLimit ?? RETENTION_BATCH_LIMIT);
  const maxBatches = Math.max(1, options.maxBatches ?? 10);
  let deleted = 0;
  let batches = 0;
  while (batches < maxBatches) {
    const batchIndex = batches + 1;
    const count = await context.withTransaction(async (tx) => {
      const removed = await execute(tx, limit);
      // 删除与审计同事务：审计失败时整批回滚，任务重试仍能记录清理结果。
      if (removed > 0 && onBatch !== undefined) {
        await onBatch(tx, removed, batchIndex);
      }
      return removed;
    });
    deleted += count;
    batches += 1;
    await context.progress({
      stage: label,
      progress: Math.min(90, 20 + batches * 5),
      message: `${label}：第 ${batches} 批删除 ${count} 行`,
    });
    if (count < limit) break;
  }
  return { deleted, batches };
}

/**
 * 创建 `ops.cleanup` handler。
 *
 * @param options 媒体服务集合与保留策略参数。
 * @returns Worker 任务 handler。
 */
export function createOpsCleanupHandler(options: OpsHandlerOptions): JobHandler {
  const retention = options.retention ?? {};
  return async (context: JobHandlerContext): Promise<JobHandlerResult> => {
    const targets = readTargets(context.job.payload);
    const report: Record<string, unknown> = { targets };
    /** 本轮实际执行的 target（用于逐 target 写 job_events，编排失守可观测）。 */
    const executed: string[] = [];
    await context.progress({
      stage: 'cleanup',
      progress: 10,
      message: `执行运维清理（${targets.length} 个目标）`,
    });

    if (targets.includes('media-expired')) {
      report['media'] = await options.services.gc.run(context.job.id);
      executed.push('media-expired');
    }
    if (targets.includes('media-references')) {
      // 结果按数量上报：`reconciledFiles` 为软删数，`reconciledRunProtectedAssets` 为因属于非终态
      // Run 资产而保留的数量（审计标记，便于发现“等待人工确认的生成图被误删/被保护”）。
      const reconciled = await context.withTransaction(async (tx) =>
        options.services.access.reconcileReferences(tx),
      );
      report['reconciledFiles'] = reconciled.deleted;
      executed.push('media-references');
      report['reconciledRunProtectedAssets'] = reconciled.protectedRunAssets;
      if (reconciled.protectedRunAssets > 0) {
        await context.progress({
          stage: 'cleanup',
          progress: 25,
          message: `媒体对账保留 ${reconciled.protectedRunAssets} 个非终态 Run 资产`,
        });
      }
    }
    const now = new Date();
    if (targets.includes('runs-retention')) {
      if (options.runSettlement === undefined) {
        throw new JobExecutionError({
          code: 'OPS_CLEANUP_PORT_MISSING',
          message: 'ops.cleanup 的 run-settlement 端口未装配（Run 中间态无法收敛）',
          retryable: false,
        });
      }
      // G-04：先收尾超过 TTL 的 waiting_human Run（取消 + 回收），再清理终态残留；两者都必须
      // 在保留清理前完成，否则 waiting_human 被永久豁免、终态中间内容活到 90 天保留期。
      const ttlCutoff = new Date(
        now.getTime() - (retention.waitingHumanTtlDays ?? DEFAULT_WAITING_HUMAN_TTL_DAYS) * DAY_MS,
      );
      const batchLimit = Math.max(1, retention.batchLimit ?? RETENTION_BATCH_LIMIT);
      report['waitingHumanTtl'] = await runBatched(
        context,
        retention,
        'runs-waiting-ttl',
        async (tx, limit) => {
          const result = await options.runSettlement!.expireWaitingHuman(tx, ttlCutoff, limit);
          return result.expired;
        },
      );
      report['runSettlement'] = await runBatched(
        context,
        retention,
        'runs-settlement',
        async (tx, limit) => {
          const result = await options.runSettlement!.settleTerminalResidue(tx, limit);
          return result.converged;
        },
      );
      report['runSettlementBatchLimit'] = batchLimit;
      const cutoff = new Date(now.getTime() - (retention.runsDays ?? DEFAULT_RUNS_RETENTION_DAYS) * DAY_MS);
      report['runsRetention'] = await runBatched(context, retention, 'runs-retention', (tx, limit) =>
        deleteTerminalRuns(tx, cutoff, limit),
      );
      executed.push('runs-retention');
    }
    if (targets.includes('jobs-retention')) {
      const cutoff = new Date(now.getTime() - (retention.jobsDays ?? DEFAULT_JOBS_RETENTION_DAYS) * DAY_MS);
      report['jobsRetention'] = await runBatched(context, retention, 'jobs-retention', (tx, limit) =>
        deleteTerminalJobs(tx, cutoff, limit),
      );
      executed.push('jobs-retention');
    }
    if (targets.includes('idempotency-retention')) {
      const maxAgeCutoff = new Date(
        now.getTime() - (retention.idempotencyDays ?? DEFAULT_IDEMPOTENCY_RETENTION_DAYS) * DAY_MS,
      );
      report['idempotencyRetention'] = await runBatched(
        context,
        retention,
        'idempotency-retention',
        (tx, limit) => deleteExpiredIdempotencyKeys(tx, now, maxAgeCutoff, limit),
      );
      executed.push('idempotency-retention');
    }
    if (targets.includes('auth-throttle')) {
      const result = await runBatched(
        context,
        retention,
        'auth-throttle',
        (tx, limit) => deleteExpiredThrottleBatch(tx, now, limit),
        async (tx, deleted, batch) => {
          await insertAuditLog(
            tx,
            {
              familyId: null,
              actorUserId: null,
              sessionId: null,
              action: 'auth.throttle.cleanup',
              entityType: 'auth_login_attempts',
              entityId: null,
              summary: { deleted, batch },
              requestId: 'ops:auth-throttle:cleanup',
              result: 'success',
            },
            now,
          );
        },
      );
      report['authThrottle'] = result;
      executed.push('auth-throttle');
    }
    if (targets.includes('auth-pair')) {
      const result = await runBatched(
        context,
        retention,
        'auth-pair',
        (tx, limit) => deleteExpiredPairRequestsBatch(tx, now, 24, limit),
        async (tx, deleted, batch) => {
          await insertAuditLog(
            tx,
            {
              familyId: null,
              actorUserId: null,
              sessionId: null,
              action: 'auth.pair.cleanup',
              entityType: 'auth_pair_requests',
              entityId: null,
              summary: { deleted, batch },
              requestId: 'ops:auth-pair:cleanup',
              result: 'success',
            },
            now,
          );
        },
      );
      report['authPair'] = result;
      executed.push('auth-pair');
    }
    if (targets.includes('lifecycle-expired')) {
      // 每个有界表独立分批循环：单表长事务不影响其它表；审计按表记录，便于定位堆积来源。
      const lifecycle: Record<string, RetentionCleanupResult> = {};
      for (const table of LIFECYCLE_EXPIRED_TABLES) {
        lifecycle[table] = await runBatched(
          context,
          retention,
          `lifecycle-expired:${table}`,
          (tx, limit) => deleteExpiredLifecycleBatch(tx, table, now, limit),
          async (tx, deleted, batch) => {
            await insertAuditLog(
              tx,
              {
                familyId: null,
                actorUserId: null,
                sessionId: null,
                action: 'ops.lifecycle.cleanup',
                entityType: table,
                entityId: null,
                summary: { table, deleted, batch },
                requestId: `ops:lifecycle:${table}`,
                result: 'success',
              },
              now,
            );
          },
        );
      }
      report['lifecycleExpired'] = lifecycle;
      executed.push('lifecycle-expired');
    }
    if (targets.includes('admin-import')) {
      if (options.adminOwnerLifecycle === undefined) {
        throw new JobExecutionError({
          code: 'OPS_CLEANUP_PORT_MISSING',
          message: 'ops.cleanup 的 admin-import 端口未装配（导入上传 owner 引用无法释放）',
          retryable: false,
        });
      }
      const limit = Math.max(1, retention.batchLimit ?? RETENTION_BATCH_LIMIT);
      const maxBatches = Math.max(1, retention.maxBatches ?? 10);
      let expired = 0;
      let releasedRefs = 0;
      let releasedFiles = 0;
      let batches = 0;
      while (batches < maxBatches) {
        batches += 1;
        const result = await options.adminOwnerLifecycle.expireImportUploads(limit);
        expired += result.expired;
        releasedRefs += result.releasedRefs;
        releasedFiles += result.releasedFiles;
        await context.progress({
          stage: 'admin-import',
          progress: Math.min(95, 20 + batches * 5),
          message: `admin-import：第 ${batches} 批过期 ${result.expired} 个上传会话`,
        });
        if (!result.hasMore) break;
      }
      report['adminImport'] = { expired, releasedRefs, releasedFiles, batches };
      executed.push('admin-import');
    }
    if (targets.includes('export-retention')) {
      if (options.adminOwnerLifecycle === undefined) {
        throw new JobExecutionError({
          code: 'OPS_CLEANUP_PORT_MISSING',
          message: 'ops.cleanup 的 export-retention 端口未装配（导出产物引用无法释放）',
          retryable: false,
        });
      }
      const limit = Math.max(1, retention.batchLimit ?? RETENTION_BATCH_LIMIT);
      const maxBatches = Math.max(1, retention.maxBatches ?? 10);
      let expired = 0;
      let releasedRefs = 0;
      let releasedFiles = 0;
      let staleFailed = 0;
      let pruned = 0;
      let batches = 0;
      while (batches < maxBatches) {
        batches += 1;
        const result = await options.adminOwnerLifecycle.expireExportArchives(limit);
        expired += result.expired;
        releasedRefs += result.releasedRefs;
        releasedFiles += result.releasedFiles;
        staleFailed += result.staleFailed;
        pruned += result.pruned;
        await context.progress({
          stage: 'export-retention',
          progress: Math.min(95, 20 + batches * 5),
          message: `export-retention：第 ${batches} 批过期 ${result.expired} 个导出产物`,
        });
        if (!result.hasMore) break;
      }
      report['exportRetention'] = { expired, releasedRefs, releasedFiles, staleFailed, pruned, batches };
      executed.push('export-retention');
    }
    if (targets.includes('items-trash') && options.itemsTrash === undefined) {
      // 端口未装配属于组合根缺陷：显式失败（死信可观测），不得静默 skipped 后假成功。
      throw new JobExecutionError({
        code: 'OPS_CLEANUP_PORT_MISSING',
        message: 'ops.cleanup 的 items-trash 端口未装配（回收站到期项无法物理删除）',
        retryable: false,
      });
    }
    if (targets.includes('items-trash') && options.itemsTrash !== undefined) {
      const limit = Math.max(1, retention.batchLimit ?? RETENTION_BATCH_LIMIT);
      const maxBatches = Math.max(1, retention.maxBatches ?? 10);
      let purged = 0;
      let batches = 0;
      while (batches < maxBatches) {
        const result = await options.itemsTrash.purgeBatch(limit);
        purged += result.purged;
        batches += 1;
        await context.progress({
          stage: 'items-trash',
          progress: Math.min(95, 20 + batches * 5),
          message: `items-trash：第 ${batches} 批彻底删除 ${result.purged} 件`,
        });
        if (!result.hasMore) break;
      }
      report['itemsTrash'] = { deleted: purged, batches };
      executed.push('items-trash');
    }

    if (targets.includes('spaces-trash')) {
      if (options.spacesTrash === undefined) {
        throw new JobExecutionError({
          code: 'OPS_CLEANUP_PORT_MISSING',
          message: 'ops.cleanup 的 spaces-trash 端口未装配（回收站柜子/收纳盒无法物理删除）',
          retryable: false,
        });
      }
      const limit = Math.max(1, retention.batchLimit ?? RETENTION_BATCH_LIMIT);
      const maxBatches = Math.max(1, retention.maxBatches ?? 10);
      let purgedCabinets = 0;
      let purgedContainers = 0;
      let skippedBlocked = 0;
      let batches = 0;
      while (batches < maxBatches) {
        batches += 1;
        const result = await options.spacesTrash.purgeBatch(limit);
        purgedCabinets += result.purgedCabinets;
        purgedContainers += result.purgedContainers;
        skippedBlocked += result.skippedBlocked;
        await context.progress({
          stage: 'spaces-trash',
          progress: Math.min(95, 20 + batches * 5),
          message: `spaces-trash：第 ${batches} 批删除柜子 ${result.purgedCabinets} / 收纳盒 ${result.purgedContainers}（阻塞 ${result.skippedBlocked}）`,
        });
        if (!result.hasMore) break;
      }
      report['spacesTrash'] = { purgedCabinets, purgedContainers, skippedBlocked, batches };
      executed.push('spaces-trash');
    }
    if (targets.includes('family-deletion')) {
      if (options.familyDeletion === undefined) {
        throw new JobExecutionError({
          code: 'OPS_CLEANUP_PORT_MISSING',
          message: 'ops.cleanup 的 family-deletion 端口未装配（注销冷静期到期家庭无法物理删除）',
          retryable: false,
        });
      }
      // 家庭注销按「一个家庭一个事务」执行：行级 batchLimit 不适用于家庭级联删除（家庭规模可达数万行），
      // 单批固定 1，批次上限沿用 maxBatches（默认每日最多 10 个到期家庭）。
      const limit = 1;
      const maxBatches = Math.max(1, retention.maxBatches ?? 10);
      let deletedFamilies = 0;
      let deletedUsers = 0;
      let mediaObjects = 0;
      let mediaObjectFailures = 0;
      let batches = 0;
      let skipped = false;
      while (batches < maxBatches) {
        batches += 1;
        const result = await options.familyDeletion.deleteBatch(limit);
        if (result.skipped) {
          // 开关/备份门未满足：目标仍被编排，但显式报告跳过（不是静默失守），无需继续循环。
          skipped = true;
          await context.progress({
            stage: 'family-deletion',
            progress: 95,
            message: 'family-deletion：执行开关或备份门未开启，跳过（未删除任何数据）',
          });
          break;
        }
        deletedFamilies += result.deletedFamilies;
        deletedUsers += result.deletedUsers;
        // 媒体对象在 DB 事务提交后删除：即使删除失败，DB 已无引用，media.gc 的孤儿回收会兜底。
        for (const storageKey of result.mediaStorageKeys) {
          try {
            await options.services.store.deleteObject(storageKey);
            mediaObjects += 1;
          } catch (error: unknown) {
            mediaObjectFailures += 1;
            context.logger.warn(
              { err: error },
              '家庭注销媒体对象删除失败，等待媒体 GC 孤儿回收',
            );
          }
        }
        await context.progress({
          stage: 'family-deletion',
          progress: Math.min(95, 20 + batches * 5),
          message: `family-deletion：第 ${batches} 批删除 ${result.deletedFamilies} 个家庭`,
        });
        if (!result.hasMore) break;
      }
      report['familyDeletion'] = {
        skipped,
        ...(skipped ? { skipReason: 'disabled' as const } : {}),
        deletedFamilies,
        deletedUsers,
        mediaObjects,
        mediaObjectFailures,
        batches,
      };
      executed.push('family-deletion');
    }
    if (targets.includes('notifications-retention')) {
      const cutoffs = notificationRetentionCutoffs(now);
      report['notificationsRetention'] = await runBatched(
        context,
        retention,
        'notifications-retention',
        (tx, limit) => deleteExpiredNotificationsBatch(tx, cutoffs, limit),
        async (tx, deleted, batch) => {
          await insertAuditLog(
            tx,
            {
              familyId: null,
              actorUserId: null,
              sessionId: null,
              action: 'ops.notifications.cleanup',
              entityType: 'notifications',
              entityId: null,
              summary: { deleted, batch },
              requestId: 'ops:notifications-retention:cleanup',
              result: 'success',
            },
            now,
          );
        },
      );
      executed.push('notifications-retention');
    }
    if (targets.includes('audit-retention')) {
      // 审计保留期清理与审计写入同事务：删除计数写新审计行（新行在保留期内，不会被本轮删掉），
      // 即使审计行自身到期也保留可观测的清理轨迹。
      const cutoff = auditLogsRetentionCutoff(now);
      report['auditRetention'] = await runBatched(
        context,
        retention,
        'audit-retention',
        (tx, limit) => deleteExpiredAuditLogsBatch(tx, cutoff, limit),
        async (tx, deleted, batch) => {
          await insertAuditLog(
            tx,
            {
              familyId: null,
              actorUserId: null,
              sessionId: null,
              action: 'ops.audit.cleanup',
              entityType: 'audit_logs',
              entityId: null,
              summary: { deleted, batch },
              requestId: 'ops:audit-retention:cleanup',
              result: 'success',
            },
            now,
          );
        },
      );
      executed.push('audit-retention');
    }
    if (targets.includes('history-retention')) {
      // 逐表独立分批循环：单表长事务不影响其它表；审计按表记录，便于定位堆积来源。
      const history: Record<string, RetentionCleanupResult> = {};
      for (const table of HISTORY_RETENTION_TABLES) {
        const cutoff = historyRetentionCutoff(now, table);
        history[table] = await runBatched(
          context,
          retention,
          `history-retention:${table}`,
          (tx, limit) => deleteExpiredHistoryBatch(tx, table, cutoff, limit),
          async (tx, deleted, batch) => {
            await insertAuditLog(
              tx,
              {
                familyId: null,
                actorUserId: null,
                sessionId: null,
                action: 'ops.history.cleanup',
                entityType: table,
                entityId: null,
                summary: { table, deleted, batch },
                requestId: `ops:history-retention:${table}`,
                result: 'success',
              },
              now,
            );
          },
        );
      }
      report['historyRetention'] = history;
      executed.push('history-retention');
    }
    if (targets.includes('render-retention')) {
      const cutoffs = renderRetentionCutoffs(now);
      const render: Record<string, RetentionCleanupResult> = {};
      render['clay_render_tasks'] = await runBatched(
        context,
        retention,
        'render-retention:clay_render_tasks',
        (tx, limit) => deleteTerminalRenderTasksBatch(tx, cutoffs.tasksBefore, limit),
        async (tx, deleted, batch) => {
          await insertAuditLog(
            tx,
            {
              familyId: null,
              actorUserId: null,
              sessionId: null,
              action: 'ops.render.cleanup',
              entityType: 'clay_render_tasks',
              entityId: null,
              summary: { table: 'clay_render_tasks', deleted, batch },
              requestId: 'ops:render-retention:clay_render_tasks',
              result: 'success',
            },
            now,
          );
        },
      );
      render['clay_render_clients'] = await runBatched(
        context,
        retention,
        'render-retention:clay_render_clients',
        (tx, limit) => deleteOfflineRenderClientsBatch(tx, cutoffs.clientsBefore, limit),
        async (tx, deleted, batch) => {
          await insertAuditLog(
            tx,
            {
              familyId: null,
              actorUserId: null,
              sessionId: null,
              action: 'ops.render.cleanup',
              entityType: 'clay_render_clients',
              entityId: null,
              summary: { table: 'clay_render_clients', deleted, batch },
              requestId: 'ops:render-retention:clay_render_clients',
              result: 'success',
            },
            now,
          );
        },
      );
      report['renderRetention'] = render;
      executed.push('render-retention');
    }
    if (targets.includes('model-library')) {
      const cutoffs = modelLibraryRetentionCutoffs(now);
      const modelLibrary: Record<string, RetentionCleanupResult> = {};
      // 顺序：先清超期 run（90 天），再清 target（先删其 run）、最后 batch（仅解除 target.batch_id）。
      modelLibrary['model_runs'] = await runBatched(
        context,
        retention,
        'model-library:model_runs',
        (tx, limit) => deleteTerminalModelRunsBatch(tx, cutoffs.runsBefore, limit),
      );
      modelLibrary['model_targets'] = await runBatched(
        context,
        retention,
        'model-library:model_targets',
        (tx, limit) => deleteTerminalModelTargetsBatch(tx, cutoffs.workbenchBefore, limit),
      );
      modelLibrary['model_batches'] = await runBatched(
        context,
        retention,
        'model-library:model_batches',
        (tx, limit) => deleteTerminalModelBatchesBatch(tx, cutoffs.workbenchBefore, limit),
      );
      report['modelLibraryRetention'] = modelLibrary;
      executed.push('model-library');
    }

    // 逐 target 写 job_events：任一目标缺失执行即为编排失守，便于 ops 状态/测试直接断言。
    for (const target of targets) {
      if (executed.includes(target)) {
        await context.progress({
          stage: 'cleanup',
          progress: 95,
          message: `清理目标 ${target} 完成`,
        });
      }
    }
    const notExecuted = targets.filter((target) => !executed.includes(target));
    if (notExecuted.length > 0) {
      throw new JobExecutionError({
        code: 'OPS_CLEANUP_TARGET_NOT_EXECUTED',
        message: `ops.cleanup 目标未执行：${notExecuted.join(',')}`,
        retryable: false,
      });
    }

    await context.progress({ stage: 'done', progress: 100, message: '运维清理完成' });
    return { result: report };
  };
}

/**
 * 创建 `ops.cleanup` handler 注册项。
 *
 * @param options 媒体服务集合与保留策略参数。
 * @returns Worker handler 注册项列表。
 */
export function createOpsHandlerEntries(
  options: OpsHandlerOptions,
): ReadonlyArray<readonly ['ops.cleanup', JobHandler]> {
  return [['ops.cleanup', createOpsCleanupHandler(options)]];
}
