/**
 * 媒体模块组合根：把存储、编解码、配额、上传、访问、缩略图与 GC 服务装配为一个依赖集合。
 *
 * 职责：API 路由与 Worker handler 只调用本文件的装配函数，不各自创建副本；
 * 任务入队通过 {@link MediaJobPort} 适配 `JobsService`（与上传完成同事务写 `jobs`）。
 *
 * 权威文档：`docs/architecture/implementation/backend.md` §3.3（组合根）、§6.1（上传完成事务）；
 * `docs/architecture/implementation/data-and-api.md` §7.11。
 *
 * 约束：组合根读取部署配置（MEDIA_ROOT/配额/CDN 基址），不读取 process.env；
 * 测试可注入假存储/假编解码。
 *
 * 维护归属：平台域后端（backend-platform）。
 */
import type { JobsService } from '../../jobs/service.js';
import type { SystemTx } from '../../db/uow.js';
import type { UnitOfWork } from '../../db/uow.js';
import type { AppLogger } from '../../observability/logger.js';
import type { MediaConfig } from '../../config.js';

import type { ImageCodec } from './image-codec.js';
import { createSharpImageCodec } from './image-codec.js';
import type { MediaStore } from './media-store.js';
import { createLocalMediaStore } from './media-store.js';
import { createQuotaService, type QuotaService } from './quota-service.js';
import type { UploadService, MediaJobPort } from './upload-service.js';
import { createUploadService } from './upload-service.js';
import { createFileAccessService, type FileAccessService } from './file-access-service.js';
import { createMediaService, type MediaService } from './media-service.js';
import { createThumbnailService, type ThumbnailService } from './thumbnail-service.js';
import { createMediaGcService, type MediaGcService } from './gc-service.js';

/** 媒体服务集合。 */
export interface MediaServices {
  /** 存储端口（本地磁盘实现）。 */
  readonly store: MediaStore;
  /** 图片编解码端口（sharp 实现）。 */
  readonly codec: ImageCodec;
  /** backend.md §4.5 门面服务（上传 + 访问 + 引用）。 */
  readonly media: MediaService;
  /** 上传服务。 */
  readonly upload: UploadService;
  /** 文件访问与引用服务。 */
  readonly access: FileAccessService;
  /** 配额服务。 */
  readonly quota: QuotaService;
  /** 缩略图派生服务。 */
  readonly thumbnail: ThumbnailService;
  /** GC 服务。 */
  readonly gc: MediaGcService;
}

/** 组合根选项。 */
export interface CreateMediaServicesOptions {
  /** 事务边界。 */
  readonly uow: UnitOfWork;
  /** 媒体配置（根目录/单文件上限/家庭配额）。 */
  readonly config: MediaConfig;
  /** 任务服务（缩略图入队）。 */
  readonly jobs: JobsService;
  /** 日志器。 */
  readonly logger?: AppLogger;
  /** 时钟注入（测试确定性）。 */
  readonly now?: () => Date;
  /** 存储覆盖（测试注入内存/临时目录实现）。 */
  readonly store?: MediaStore;
  /** 编解码覆盖（测试注入确定性假实现）。 */
  readonly codec?: ImageCodec;
  /**
   * 公开 CDN 基址（部署配置 `CDN_BASE_URL`）。
   *
   * @remarks 只影响 `FileAccessService.fileUrl` 生成的地址；未配置时保持同源私有路径。
   */
  readonly cdnBaseUrl?: string;
}

/**
 * 把 `JobsService.enqueue` 适配为媒体任务端口。
 *
 * @remarks `jobs.enqueue` 的入参类型是 `SystemTx`，但实现只使用 `tx.query`；媒体完成事务为家庭事务，
 * 这里做一次受控类型收窄（不写 jobs 之外的系统表、不改 jobs 状态机）。任务幂等键按文件 ID，
 * 重复完成/重试不会重复入队。
 *
 * @param jobs 任务服务。
 * @returns 媒体任务入队端口。
 */
export function createMediaJobPort(jobs: JobsService): MediaJobPort {
  return {
    async enqueueThumbnail(tx, input) {
      const row = await jobs.enqueue(tx as unknown as SystemTx, {
        type: 'media.thumbnail',
        payload: { fileId: input.fileId },
        familyId: input.familyId,
        idempotencyKey: `media.thumbnail:${input.fileId}`,
        maxAttempts: 3,
      });
      return row.id;
    },
  };
}

/**
 * 装配媒体服务集合。
 *
 * @param options 事务、配置、任务服务与可选覆盖端口。
 * @returns 媒体服务集合；调用方可按需使用（API 用 upload/access，Worker 用 thumbnail/gc）。
 */
export function createMediaServices(options: CreateMediaServicesOptions): MediaServices {
  const store =
    options.store ??
    createLocalMediaStore({
      root: options.config.root,
      ...(options.logger === undefined ? {} : { logger: options.logger }),
      ...(options.now === undefined ? {} : { now: options.now }),
    });
  const codec = options.codec ?? createSharpImageCodec();
  const quota = createQuotaService({
    quotaBytes: options.config.quotaBytes,
    store,
    ...(options.logger === undefined ? {} : { logger: options.logger }),
  });
  const jobsPort = createMediaJobPort(options.jobs);
  const upload = createUploadService({
    uow: options.uow,
    store,
    codec,
    quota,
    jobs: jobsPort,
    uploadMaxBytes: options.config.uploadMaxBytes,
    ...(options.now === undefined ? {} : { now: options.now }),
    ...(options.logger === undefined ? {} : { logger: options.logger }),
  });
  const access = createFileAccessService({
    uow: options.uow,
    store,
    ...(options.cdnBaseUrl === undefined ? {} : { cdnBaseUrl: options.cdnBaseUrl }),
  });
  const thumbnail = createThumbnailService({
    store,
    codec,
    ...(options.logger === undefined ? {} : { logger: options.logger }),
  });
  const gc = createMediaGcService({
    uow: options.uow,
    store,
    ...(options.now === undefined ? {} : { now: options.now }),
    ...(options.logger === undefined ? {} : { logger: options.logger }),
  });
  const media = createMediaService({ upload, access });
  return { store, codec, media, upload, access, quota, thumbnail, gc };
}
