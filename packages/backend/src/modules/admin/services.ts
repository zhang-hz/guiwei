/**
 * 管理与运维组合根：装配管理台、物品管理、任务管理与导出服务。
 *
 * 职责：API 组合根与 Worker 组合根只调用本文件装配 admin 服务图；跨模块依赖（items 写服务、
 * media 配额/存储/访问、任务服务）通过显式注入表达（BIM-4）。
 *
 * 权威文档：`docs/architecture/implementation/backend.md` §3.3（组合根）；
 * `docs/architecture/implementation/data-and-api.md` §7.16、§7.2。
 *
 * 约束：不读取 `process.env`、不创建连接池；导出/导入的文件端口由宿主注入。
 *
 * 维护归属：管理与运维。
 */
import type { MediaService } from '../media/media-service.js';
import type { FileAccessService } from '../media/file-access-service.js';
import type { MediaStore } from '../media/media-store.js';
import type { QuotaService } from '../media/quota-service.js';
import type { ItemService } from '../items/service.js';
import type { TaxonomyService } from '../items/taxonomy.js';
import type { JobsService } from '../../jobs/service.js';
import type { UnitOfWork } from '../../db/uow.js';
import { createAdminItemsService, type AdminImportFilePort, type AdminItemsService } from './admin-items-service.js';
import { createAdminService, type AdminService } from './admin-service.js';
import { createExportService, type ExportService } from './export-service.js';
import {
  createAdminInventorySummaryPort,
  type AdminInventorySummaryPort,
} from './inventory-risk.js';
import type { InventoryRiskReader } from '../inventory/risk-reader.js';
import { createJobsAdminService, type JobsAdminService } from './jobs-admin-service.js';
import { createOpsService, type OpsService } from './ops-service.js';
import type { OpsHostPort } from './ops-host.js';
import {
  createImportUploadService,
  type ImportUploadService,
} from './import-upload-service.js';
import { createProxyOpsHost, DEFAULT_OPS_CONTROL_SOCKET } from './ops-proxy-host.js';

/** 管理域完整服务集合（API 组合根）。 */
export interface AdminServices {
  /** 管理台统计/审计/存储。 */
  readonly admin: AdminService;
  /** 物品管理（列表/批量/导入）。 */
  readonly items: AdminItemsService;
  /** 任务管理（列表/详情/重试/取消）。 */
  readonly jobsAdmin: JobsAdminService;
  /** 导出任务（创建/状态/归档生成）。 */
  readonly exports: ExportService;
  /** 运维中心（只读状态聚合 + 有限一键操作队列）。 */
  readonly opsCenter: OpsService;
  /** 管理台 CSV 导入上传（会话/流式写入/sha256 校验/取消）。 */
  readonly importUploads: ImportUploadService;
}

/** 完整组合根选项。 */
export interface CreateAdminServicesOptions {
  /** 事务边界。 */
  readonly uow: UnitOfWork;
  /** 连接池（Worker 导出任务读取归属）。 */
  readonly pool: import('pg').Pool;
  /** 任务服务。 */
  readonly jobs: JobsService;
  /** 物品服务（唯一写入口）。 */
  readonly items: ItemService;
  /** 分类/标签目录服务（导入按名称解析/自动创建；测试宿主可省略）。 */
  readonly taxonomy?: TaxonomyService;
  /** 媒体配额服务。 */
  readonly quota: QuotaService;
  /** 媒体存储端口。 */
  readonly store: MediaStore;
  /** 媒体门面（归档文件引用登记）。 */
  readonly media: MediaService;
  /** 媒体文件访问（下载 URL / 导入文件读取）。 */
  readonly access: FileAccessService;
  /** 导入文件读取端口（CSV）。 */
  readonly importFile: AdminImportFilePort;
  /** 库存风险只读读模型（inventory 模块；省略时管理台低库存/临期保持空占位）。 */
  readonly inventoryRisk?: InventoryRiskReader;
  /** 时钟注入（测试确定性）。 */
  readonly clock?: () => Date;
  /** 宿主控制端口（测试注入）；省略时按 `opsControlSocket` 创建 Unix socket 代理客户端。 */
  readonly opsHost?: OpsHostPort;
  /** 本机控制代理 Unix socket；缺省 `/run/guiwei-ops/control.sock`。 */
  readonly opsControlSocket?: string;
}

/**
 * 装配管理域完整服务集合。
 *
 * @param options 事务/任务/物品/媒体与文件端口。
 * @returns 管理域服务集合。
 */
export function createAdminServices(options: CreateAdminServicesOptions): AdminServices {
  const clock = options.clock;
  // 库存风险：与 home/notify 共用同一读模型（共享 stockState 口径），管理台只做 ItemSummary 适配。
  const inventory: AdminInventorySummaryPort | undefined =
    options.inventoryRisk === undefined
      ? undefined
      : createAdminInventorySummaryPort({ risk: options.inventoryRisk, items: options.items });
  const admin = createAdminService({
    uow: options.uow,
    quota: options.quota,
    store: options.store,
    ...(inventory === undefined ? {} : { inventory }),
    ...(clock === undefined ? {} : { clock }),
  });
  const items = createAdminItemsService({
    uow: options.uow,
    items: options.items,
    importFile: options.importFile,
    // G-05：导入消费后释放 import_upload owner 引用（文件无引用后由媒体 GC 宽限回收）。
    importOwner: {
      releaseRef: (tx, fileId, ownerType, ownerId) =>
        options.access.releaseRef(tx, fileId, ownerType, ownerId),
    },
    ...(options.taxonomy === undefined ? {} : { taxonomy: options.taxonomy }),
    ...(inventory === undefined ? {} : { inventory }),
  });
  const jobsAdmin = createJobsAdminService({
    uow: options.uow,
    jobs: options.jobs,
    ...(clock === undefined ? {} : { clock }),
  });
  const opsHost =
    options.opsHost ??
    createProxyOpsHost({ socketPath: options.opsControlSocket ?? DEFAULT_OPS_CONTROL_SOCKET });
  const opsCenter = createOpsService({
    host: opsHost,
    uow: options.uow,
    ...(clock === undefined ? {} : { clock }),
  });
  const importUploads = createImportUploadService({
    uow: options.uow,
    store: options.store,
    ...(clock === undefined ? {} : { clock }),
  });
  const exports = createExportService({
    uow: options.uow,
    pool: options.pool,
    jobs: options.jobs,
    store: options.store,
    media: options.media,
    access: options.access,
    ...(clock === undefined ? {} : { clock }),
  });
  return { admin, items, jobsAdmin, exports, opsCenter, importUploads };
}

/** 导出服务单独装配选项（Worker 宿主只需导出能力）。 */
export interface CreateAdminExportServiceOptions {
  readonly uow: UnitOfWork;
  readonly pool: import('pg').Pool;
  readonly jobs: JobsService;
  readonly store: MediaStore;
  readonly media: MediaService;
  readonly access: FileAccessService;
  readonly clock?: () => Date;
}

/**
 * 装配导出服务（Worker `export.family` handler 使用）。
 *
 * @param options 事务/任务/媒体端口。
 * @returns 导出服务。
 */
export function createAdminExportService(options: CreateAdminExportServiceOptions): ExportService {
  return createExportService(options);
}

/** CLI 运维服务（离线：任务管理与审计/存储只读）。 */
export interface AdminOpsServices {
  /** 管理台统计/审计/存储。 */
  readonly admin: AdminService;
  /** 任务管理（列表/详情/重试/取消）。 */
  readonly jobsAdmin: JobsAdminService;
}

/** CLI 运维服务装配选项。 */
export interface CreateAdminOpsServicesOptions {
  readonly uow: UnitOfWork;
  readonly jobs: JobsService;
  readonly quota: QuotaService;
  readonly store: MediaStore;
  readonly clock?: () => Date;
}

/**
 * 装配 CLI 运维服务（jobs retry/cancel、ops status、audit tail）。
 *
 * @param options 事务/任务/媒体配额与存储。
 * @returns 管理台与任务管理服务。
 */
export function createAdminOpsServices(options: CreateAdminOpsServicesOptions): AdminOpsServices {
  const clock = options.clock;
  const admin = createAdminService({
    uow: options.uow,
    quota: options.quota,
    store: options.store,
    ...(clock === undefined ? {} : { clock }),
  });
  const jobsAdmin = createJobsAdminService({
    uow: options.uow,
    jobs: options.jobs,
    ...(clock === undefined ? {} : { clock }),
  });
  return { admin, jobsAdmin };
}
