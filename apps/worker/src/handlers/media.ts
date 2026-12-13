/**
 * 媒体 Worker handler：`media.thumbnail` 与 `media.gc`。
 *
 * 职责：
 * - `media.thumbnail`：读取 payload `{fileId}`，在**家庭作用域事务**内写派生 files 行/回写源文件 meta；
 *   家庭 ID 必须来自任务本体（`context.job.familyId`），宿主已做跨家庭/NULL 校验；
 * - `media.gc`：系统级清理任务，执行过期上传/临时文件/孤儿对象/软删文件回收。
 *
 * 权威文档：`docs/architecture/implementation/backend.md` §7.4–§7.6（handler 契约）；
 * `docs/architecture/implementation/data-and-api.md` §6.8–§6.10；`docs/architecture/backend/media-and-models.md` §5。
 *
 * 约束：handler 只经模块 service 写数据；不可重试错误（文件不存在/非图片/内容冲突）显式标记 retryable=false，
 * 避免无效重试；缩略图任务幂等（重复投递返回 skipped）。
 *
 * 维护归属：平台域后端（backend-platform）。
 */
import {
  JobExecutionError,
  type ClaimedJob,
  type JobHandler,
  type JobHandlerContext,
  type JobHandlerResult,
  type MediaServices,
  type ThumbnailWritePort,
} from '@guiwei/backend';

/** 媒体 handler 构造选项。 */
export interface MediaHandlerOptions {
  /** 媒体服务集合（组合根装配）。 */
  readonly services: MediaServices;
}

/** 读取并校验 payload.fileId。 */
function readFileId(job: ClaimedJob): string {
  const payload = job.payload;
  if (
    typeof payload !== 'object' ||
    payload === null ||
    typeof (payload as { fileId?: unknown }).fileId !== 'string'
  ) {
    throw new JobExecutionError({
      code: 'MEDIA_PAYLOAD_INVALID',
      message: '媒体任务 payload 缺少 fileId',
      retryable: false,
    });
  }
  return (payload as { fileId: string }).fileId;
}

/** 读取必填家庭 ID（媒体任务必须带家庭）。 */
function requireFamilyId(context: JobHandlerContext): string {
  const familyId = context.job.familyId;
  if (familyId === null) {
    throw new JobExecutionError({
      code: 'MEDIA_PAYLOAD_INVALID',
      message: '媒体任务缺少 familyId',
      retryable: false,
    });
  }
  return familyId;
}

/** 把已知的不可重试媒体错误映射为 JobExecutionError。 */
function toJobError(error: unknown): unknown {
  const candidate = error as { code?: unknown; detail?: unknown; name?: unknown };
  if (
    candidate.name === 'MediaError' &&
    (candidate.code === 'NOT_FOUND' ||
      candidate.code === 'UNSUPPORTED_FORMAT' ||
      candidate.code === 'CONFLICT' ||
      candidate.code === 'VALIDATION_FAILED')
  ) {
    return new JobExecutionError({
      code: typeof candidate.code === 'string' ? candidate.code : 'MEDIA_PROCESS_FAILED',
      message: typeof candidate.detail === 'string' ? candidate.detail : '媒体处理失败',
      retryable: false,
      cause: error,
    });
  }
  return error;
}

/**
 * 创建 `media.thumbnail` handler。
 *
 * @param options 媒体服务集合。
 * @returns Worker 任务 handler。
 */
export function createMediaThumbnailHandler(options: MediaHandlerOptions): JobHandler {
  return async (context: JobHandlerContext): Promise<JobHandlerResult> => {
    const fileId = readFileId(context.job);
    const familyId = requireFamilyId(context);
    const port: ThumbnailWritePort = {
      run: (work) => context.withFamilyTransaction(familyId, work),
    };
    await context.progress({ stage: 'thumbnail', progress: 5, message: '生成缩略图' });
    let result;
    try {
      result = await options.services.thumbnail.process(fileId, port, async (stage) => {
        await context.progress({ stage, message: '生成缩略图' });
      });
    } catch (error: unknown) {
      throw toJobError(error);
    }
    await context.progress({ stage: 'done', progress: 100, message: '缩略图完成' });
    return {
      result: {
        fileId: result.sourceFileId,
        displayFileId: result.displayFileId,
        thumbFileId: result.thumbFileId,
        skipped: result.skipped,
      },
    };
  };
}

/**
 * 创建 `media.gc` handler。
 *
 * @param options 媒体服务集合。
 * @returns Worker 任务 handler。
 */
export function createMediaGcHandler(options: MediaHandlerOptions): JobHandler {
  return async (context: JobHandlerContext): Promise<JobHandlerResult> => {
    await context.progress({ stage: 'gc', progress: 10, message: '清理媒体存储' });
    const report = await options.services.gc.run(context.job.id);
    await context.progress({ stage: 'done', progress: 100, message: '媒体 GC 完成' });
    return { result: { ...report } };
  };
}

/**
 * 创建全部媒体 handler 注册项。
 *
 * @param options 媒体服务集合。
 * @returns Worker handler 注册项列表。
 */
export function createMediaHandlerEntries(
  options: MediaHandlerOptions,
): ReadonlyArray<readonly ['media.thumbnail' | 'media.gc', JobHandler]> {
  return [
    ['media.thumbnail', createMediaThumbnailHandler(options)],
    ['media.gc', createMediaGcHandler(options)],
  ];
}
