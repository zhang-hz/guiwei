/**
 * 导出任务服务：家庭导出与管理台物品导出的创建、状态查询与 Worker 归档生成。
 *
 * 职责：
 * - `createFamilyExport` / `createAdminItemsExport`：家庭作用域事务内创建 `export_jobs` 行并同事务入队
 *   `export.family` 任务（进度走 `/jobs/:id/events`）；
 * - `getStatus`：读取导出任务状态并生成短期私有下载地址（始终同源鉴权，复用 `privateFileUrl`；
 *   过期按 `expired` 返回，不做隐式延长）；
 * - `process`：Worker 执行切片——读取导出投影 → 生成 CSV / JSON ZIP（deterministic store-only）→
 *   经 media 的 `MediaArchivePort.putArchive` 内容寻址落盘并登记归档文件/引用 →
 *   更新 `export_jobs` 状态/行数/过期时间 → 审计。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §7.2（家庭导出）、§7.16（管理台导出）、
 * §6.9（SSE 进度）；ADR-151（导出为后台任务）。
 *
 * 约束：导出产物只经 media 的归档端口（`MediaArchivePort`）写入，admin 不直写 files/file_refs；
 * 失败不产生半就绪任务（状态 failed + 错误摘要）；照片字节不内嵌（P1 边界）。
 *
 * 维护归属：管理与运维。
 */
import type { ExportFormat, ExportJobResponse } from '@guiwei/shared';
import type { Pool } from 'pg';

import type { SqlExecutor } from '../../db/query.js';
import type { Tx, UnitOfWork } from '../../db/uow.js';
import { JobExecutionError } from '../../jobs/errors.js';
import type { JobsService } from '../../jobs/service.js';
import type { MediaService } from '../media/media-service.js';
import type { FileAccessService } from '../media/file-access-service.js';
import type { MediaStore } from '../media/media-store.js';
import { createMediaArchivePort, type MediaArchivePort } from '../media/archive-port.js';
import { createZip, toCsv } from './archive.js';
import { insertAdminAudit } from './admin-repository.js';
import {
  insertExportJob,
  selectExportJob,
  selectExportTaskJobId,
  selectFamilyExportData,
  selectItemsForExport,
  updateExportJob,
} from './admin-export-repository.js';
import { adminNotFound } from './errors.js';
import type { ExportJobRow, FamilyExportData } from './types.js';

/** 导出任务创建入参（家庭导出）。 */
export interface CreateFamilyExportInput {
  readonly format: ExportFormat;
  readonly includePhotos: boolean;
}

/** 导出任务创建入参（管理台物品导出）。 */
export interface CreateAdminItemsExportInput {
  readonly format: ExportFormat;
  readonly filters: Readonly<Record<string, unknown>>;
}

/** 导出服务构造选项。 */
export interface ExportServiceOptions {
  /** 事务边界（创建/状态推进）。 */
  readonly uow: UnitOfWork;
  /** 连接池（Worker handler 无请求上下文时读取导出任务归属）。 */
  readonly pool: Pool;
  /** 任务服务（入队 `export.family`）。 */
  readonly jobs: JobsService;
  /** 媒体存储端口（内容寻址写入）。 */
  readonly store: MediaStore;
  /** 媒体门面（文件引用登记）。 */
  readonly media: MediaService;
  /** 文件访问服务（下载 URL）。 */
  readonly access: FileAccessService;
  /** 媒体归档端口（缺省由 store 构造；测试可注入替身）。 */
  readonly archive?: MediaArchivePort;
  /** 时钟注入（测试确定性）。 */
  readonly clock?: () => Date;
}

/** Worker 导出执行上下文（由 handler 适配 JobHandlerContext）。 */
export interface ExportRunContext {
  /** 任务 id（进度/审计）。 */
  readonly jobId: string;
  /** 任务归属家庭。 */
  readonly familyId: string;
  /** 上报阶段进度。 */
  progress(input: { readonly stage: string; readonly progress?: number; readonly message?: string }): Promise<void>;
  /** 家庭作用域事务。 */
  withFamilyTransaction<T>(familyId: string, work: (tx: Tx) => Promise<T>): Promise<T>;
}

/** 导出任务载荷（`jobs.payload`）。 */
export interface ExportJobPayload {
  /** `export_jobs.id`。 */
  readonly exportJobId: string;
  /** 导出来源：家庭归档或管理台物品导出。 */
  readonly source: 'family' | 'admin_items';
  /** 导出格式（与 `export_jobs.format` 一致，用于幂等校验）。 */
  readonly format: ExportFormat;
}

/** 单次导出行数上限（防止超大内存/文件）。 */
export const MAX_EXPORT_ROWS = 20_000;

/** 下载链接有效期（毫秒；短期有效）。 */
const EXPORT_URL_TTL_MS = 7 * 24 * 60 * 60 * 1_000;

/** 导出服务。 */
export class ExportService {
  private readonly pool: Pool;
  private readonly jobs: JobsService;
  private readonly archive: MediaArchivePort;
  private readonly access: FileAccessService;
  private readonly clock: () => Date;

  /**
   * @param options 事务、任务、媒体存储/门面/访问与时钟。
   */
  public constructor(options: ExportServiceOptions) {
    this.pool = options.pool;
    this.jobs = options.jobs;
    this.archive = options.archive ?? createMediaArchivePort(options.store);
    this.access = options.access;
    this.clock = options.clock ?? (() => new Date());
  }

  /** 只读执行器。 */
  private executor(): SqlExecutor {
    return { query: this.pool.query.bind(this.pool) };
  }

  /**
   * 创建家庭导出任务（家庭作用域；`export_jobs` 与 job 同事务）。
   *
   * @param tx 家庭作用域事务。
   * @param input 格式与是否包含照片。
   * @param actor 操作者用户 id。
   * @returns 契约 `ExportJobResponse`。
   */
  public async createFamilyExport(
    tx: Tx,
    input: CreateFamilyExportInput,
    actor: { readonly userId: string; readonly requestId: string | null },
  ): Promise<ExportJobResponse> {
    return this.createExport(tx, {
      familyId: tx.scope.familyId,
      format: input.format,
      filters: { includePhotos: input.includePhotos, source: 'family' },
      source: 'family',
      createdBy: actor.userId,
      requestId: actor.requestId,
    });
  }

  /**
   * 创建管理台物品导出任务（家庭作用域；导出成功后可经下载地址取回）。
   *
   * @param tx 家庭作用域事务。
   * @param input 格式与筛选。
   * @param actor 操作者用户 id。
   * @returns 契约 `ExportJobResponse`。
   */
  public async createAdminItemsExport(
    tx: Tx,
    input: CreateAdminItemsExportInput,
    actor: { readonly userId: string; readonly requestId: string | null },
  ): Promise<ExportJobResponse> {
    return this.createExport(tx, {
      familyId: tx.scope.familyId,
      format: input.format,
      filters: { ...input.filters, source: 'admin_items' },
      source: 'admin_items',
      createdBy: actor.userId,
      requestId: actor.requestId,
    });
  }

  /** 创建导出任务与进度任务的公共实现。 */
  private async createExport(
    tx: Tx,
    input: {
      readonly familyId: string;
      readonly format: ExportFormat;
      readonly filters: Readonly<Record<string, unknown>>;
      readonly source: 'family' | 'admin_items';
      readonly createdBy: string;
      readonly requestId: string | null;
    },
  ): Promise<ExportJobResponse> {
    const exportJob = await insertExportJob(tx, {
      familyId: input.familyId,
      format: input.format,
      filters: input.filters,
      createdBy: input.createdBy,
    });
    // JobsService.enqueue 形参为 SystemTx（要求 scope=null）；导出任务需与 export_jobs 同事务创建，
    // 运行时只用事务的 query/onCommit（不读 scope），故以家庭事务句柄传入并保留类型断言（同其他模块入队用法）。
    const job = await this.jobs.enqueue(tx as never, {
      type: 'export.family',
      familyId: input.familyId,
      payload: { exportJobId: exportJob.id, source: input.source, format: input.format },
      idempotencyKey: `export.family:${exportJob.id}`,
      maxAttempts: 2,
    });
    await insertAdminAudit(tx, {
      familyId: input.familyId,
      actorUserId: input.createdBy,
      action: input.source === 'family' ? 'family.export' : 'ops.admin_items_export',
      entityType: 'export_job',
      entityId: exportJob.id,
      requestId: input.requestId,
      summary: { format: input.format, source: input.source, jobId: job.id },
    });
    return this.toDto(exportJob, job.id);
  }

  /**
   * 读取导出任务状态。
   *
   * @param familyId 家庭 id。
   * @param exportJobId 导出任务 id。
   * @returns 契约 `ExportJobResponse`。
   * @throws {@link import('./errors.js').AdminDomainError} 不存在/跨家庭（404）。
   */
  public async getStatus(familyId: string, exportJobId: string): Promise<ExportJobResponse> {
    const executor = this.executor();
    const exportJob = await selectExportJob(executor, familyId, exportJobId);
    if (exportJob === null) {
      throw adminNotFound('导出任务');
    }
    const taskJobId = (await selectExportTaskJobId(executor, exportJobId)) ?? '';
    return this.toDto(exportJob, taskJobId);
  }

  /**
   * Worker 执行切片：生成导出归档并更新任务状态。
   *
   * @param context 执行上下文（家庭作用域事务与进度）。
   * @param payload 任务载荷。
   * @throws {@link JobExecutionError} 导出失败（更新 `export_jobs.status='failed'` 后抛出）。
   */
  public async process(context: ExportRunContext, payload: ExportJobPayload): Promise<void> {
    try {
      const exportJob = await context.withFamilyTransaction(
        context.familyId,
        async (tx) => selectExportJob(tx, context.familyId, payload.exportJobId),
      );
      if (exportJob === null) {
        throw new JobExecutionError({
          code: 'EXPORT_JOB_NOT_FOUND',
          message: '导出任务不存在或不属于该家庭',
          retryable: false,
        });
      }
      if (exportJob.status === 'ready' || exportJob.status === 'expired') {
        return;
      }
      await context.withFamilyTransaction(context.familyId, async (tx) => {
        await updateExportJob(tx, exportJob.id, { status: 'processing', progress: 10 });
      });

      await context.progress({ stage: 'collecting', progress: 25, message: '收集导出数据' });
      const data = await context.withFamilyTransaction(context.familyId, async (tx) =>
        this.collectExportData(tx, exportJob),
      );

      await context.progress({ stage: 'packing', progress: 60, message: '生成导出文件' });
      const archive = this.buildArchive(exportJob, data);

      await context.progress({ stage: 'finalizing', progress: 90, message: '登记导出产物' });
      const now = this.clock();
      const expiresAt = new Date(now.getTime() + EXPORT_URL_TTL_MS);
      await context.withFamilyTransaction(context.familyId, async (tx) => {
        const stored = await this.archive.putArchive(tx, {
          familyId: exportJob.family_id,
          bytes: archive.bytes,
          mime: archive.mime,
          originalName: archive.fileName,
          ownerType: 'export_job',
          ownerId: exportJob.id,
          meta: { format: exportJob.format, rows: data.rowCount },
        });
        await updateExportJob(tx, exportJob.id, {
          status: 'ready',
          progress: 100,
          fileId: stored.fileId,
          rowCount: data.rowCount,
          finishedAt: now,
          expiresAt,
        });
        await insertAdminAudit(tx, {
          familyId: exportJob.family_id,
          actorUserId: exportJob.created_by,
          action: 'export.family.complete',
          entityType: 'export_job',
          entityId: exportJob.id,
          requestId: context.jobId,
          summary: {
            format: exportJob.format,
            rowCount: data.rowCount,
            bytes: archive.bytes.length,
            reused: stored.reused,
          },
        });
      });
    } catch (error: unknown) {
      const message = error instanceof JobExecutionError ? error.message : '导出生成失败';
      await context
        .withFamilyTransaction(context.familyId, async (tx) => {
          await updateExportJob(tx, payload.exportJobId, {
            status: 'failed',
            progress: 100,
            error: { code: 'EXPORT_FAILED', message },
            finishedAt: this.clock(),
          });
        })
        .catch(() => undefined);
      if (error instanceof JobExecutionError) {
        throw error;
      }
      throw new JobExecutionError({
        code: 'EXPORT_FAILED',
        message,
        retryable: true,
        stage: 'finalizing',
        cause: error,
      });
    }
  }

  /** 收集导出数据（家庭归档或管理台物品导出）。 */
  private async collectExportData(
    tx: Tx,
    exportJob: ExportJobRow,
  ): Promise<FamilyExportData & { readonly rowCount: number }> {
    const source = exportJob.filters['source'];
    if (source === 'admin_items') {
      const items = await selectItemsForExport(tx, exportJob.family_id, MAX_EXPORT_ROWS);
      return {
        family: { id: exportJob.family_id, name: '家庭', timezone: 'Asia/Shanghai' },
        rooms: [],
        cabinets: [],
        containers: [],
        items,
        rowCount: items.length,
      };
    }
    const data = await selectFamilyExportData(tx, exportJob.family_id);
    return { ...data, rowCount: data.items.length };
  }

  /** 生成导出文件字节（CSV 或 deterministic ZIP 内的 JSON）。 */
  private buildArchive(
    exportJob: ExportJobRow,
    data: FamilyExportData & { readonly rowCount: number },
  ): { readonly bytes: Buffer; readonly mime: string; readonly fileName: string } {
    const stamp = this.clock().toISOString().replaceAll(':', '').replace(/\.\d+Z$/, 'Z');
    if (exportJob.format === 'csv') {
      const header = ['名称', '数量', '单位', '状态', '分类', '描述', '创建时间'];
      const rows = data.items.map((item) => [
        String(item['name'] ?? ''),
        String(item['quantity'] ?? ''),
        String(item['unit'] ?? ''),
        String(item['status'] ?? ''),
        String(item['category'] ?? ''),
        String(item['description'] ?? ''),
        item['created_at'] instanceof Date ? item['created_at'].toISOString() : String(item['created_at'] ?? ''),
      ]);
      const csv = `\uFEFF${toCsv(header, rows)}`;
      return {
        bytes: Buffer.from(csv, 'utf8'),
        mime: 'text/csv; charset=utf-8',
        fileName: `export-${stamp}.csv`,
      };
    }
    const payload = {
      schemaVersion: 1,
      exportedAt: this.clock().toISOString(),
      format: 'json_zip',
      source: exportJob.filters['source'] ?? 'family',
      family: data.family,
      rooms: data.rooms,
      cabinets: data.cabinets,
      containers: data.containers,
      items: data.items,
      note: '照片以 fileId 引用导出，不内嵌字节（P1 边界）',
    };
    const bytes = createZip([
      { path: 'data.json', data: Buffer.from(`${JSON.stringify(payload, null, 2)}\n`, 'utf8') },
    ]);
    return { bytes, mime: 'application/zip', fileName: `export-${stamp}.zip` };
  }

  /** 行 → `ExportJobResponse`（过期后按 expired 返回，不隐式延长）。 */
  private toDto(exportJob: ExportJobRow, taskJobId: string): ExportJobResponse {
    const now = this.clock();
    const expired =
      exportJob.status === 'ready' && exportJob.expires_at !== null && exportJob.expires_at.getTime() <= now.getTime();
    const error =
      typeof exportJob.error === 'object' && exportJob.error !== null
        ? (exportJob.error as { code?: unknown; message?: unknown })
        : null;
    return {
      taskJobId,
      exportJobId: exportJob.id,
      format: exportJob.format,
      status: expired ? 'expired' : exportJob.status,
      progress: exportJob.progress,
      stage: null,
      // 导出归档是私有内容：即使部署启用 CDN 也必须走同源鉴权下载，不能生成公开能力 URL。
      downloadUrl:
        expired || exportJob.file_id === null ? null : this.access.privateFileUrl(exportJob.file_id),
      expiresAt: exportJob.expires_at?.toISOString() ?? null,
      rowCount: exportJob.row_count,
      error:
        error === null || (error.code === undefined && error.message === undefined)
          ? null
          : {
              code: typeof error.code === 'string' ? error.code : 'EXPORT_FAILED',
              message: typeof error.message === 'string' ? error.message : '导出失败',
            },
    };
  }
}

/** 创建导出服务。 */
export function createExportService(options: ExportServiceOptions): ExportService {
  return new ExportService(options);
}
