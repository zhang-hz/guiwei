/**
 * 导出模块 Worker handler：`export.family`（家庭归档与管理台物品导出的后台生成）。
 *
 * 职责：解析 payload `{exportJobId, source, format}` → 调 `ExportService.process`（家庭作用域事务内
 * 收集投影并生成 CSV/JSON ZIP、内容寻址落盘、登记归档文件与导出任务状态），阶段进度经 job 事件上报。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §7.2、§7.16、§6.9；
 * `docs/architecture/implementation/backend.md` §7.5（handler 契约）。
 *
 * 约束：handler 只经 admin 模块 service 写数据；不跨模块直写表；失败由 service 更新
 * `export_jobs.status='failed'` 后以 `JobExecutionError` 交回 Worker（可重试分类由错误决定）。
 *
 * 维护归属：管理与运维。
 */
import {
  JobExecutionError,
  type ExportJobPayload,
  type ExportService,
  type JobHandler,
  type JobHandlerContext,
  type JobHandlerResult,
} from '@guiwei/backend';

/** 导出 handler 构造选项。 */
export interface ExportHandlerOptions {
  /** 导出服务（组合根装配）。 */
  readonly exports: ExportService;
}

/**
 * 把任务 payload（未知 JSON）收敛为只读记录。
 *
 * @param value 任务 payload。
 * @returns 对象记录；非对象/数组返回 null。
 * @remarks job payload 在基础设施层类型为 unknown，这里是 handler 内唯一的结构断言点。
 */
function payloadRecord(value: unknown): Readonly<Record<string, unknown>> | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  return value as Readonly<Record<string, unknown>>;
}

/** 读取并校验 payload。 */
function readPayload(context: JobHandlerContext): ExportJobPayload {
  const record = payloadRecord(context.job.payload);
  if (record === null) {
    throw new JobExecutionError({
      code: 'EXPORT_PAYLOAD_INVALID',
      message: 'export.family 任务 payload 为空',
      retryable: false,
    });
  }
  const exportJobId = record['exportJobId'];
  const format = record['format'] === 'csv' ? 'csv' : record['format'] === 'json_zip' ? 'json_zip' : null;
  const source = record['source'] === 'admin_items' ? 'admin_items' : 'family';
  if (typeof exportJobId !== 'string' || exportJobId.length === 0 || format === null) {
    throw new JobExecutionError({
      code: 'EXPORT_PAYLOAD_INVALID',
      message: 'export.family payload 缺少 exportJobId 或 format 非法',
      retryable: false,
    });
  }
  return { exportJobId, format, source };
}

/**
 * 创建 `export.family` handler。
 *
 * @param options 导出服务。
 * @returns Worker 任务 handler。
 */
export function createExportHandler(options: ExportHandlerOptions): JobHandler {
  return async (context: JobHandlerContext): Promise<JobHandlerResult> => {
    const payload = readPayload(context);
    const familyId = context.job.familyId;
    if (familyId === null) {
      throw new JobExecutionError({
        code: 'EXPORT_PAYLOAD_INVALID',
        message: 'export.family 任务缺少家庭作用域',
        retryable: false,
      });
    }
    await context.progress({ stage: 'collecting', progress: 5, message: '准备导出' });
    await options.exports.process(
      {
        jobId: context.job.id,
        familyId,
        progress: (input) => context.progress(input),
        withFamilyTransaction: (targetFamilyId, work) =>
          context.withFamilyTransaction(targetFamilyId, work),
      },
      payload,
    );
    return { result: { exportJobId: payload.exportJobId, format: payload.format } };
  };
}

/**
 * 创建导出 handler 注册项。
 *
 * @param options 导出服务。
 * @returns Worker handler 注册项列表。
 */
export function createExportHandlerEntries(
  options: ExportHandlerOptions,
): ReadonlyArray<readonly ['export.family', JobHandler]> {
  return [['export.family', createExportHandler(options)]];
}
