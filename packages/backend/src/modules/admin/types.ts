/**
 * 管理域类型：查询入参、行结构、任务重试/导出任务与存储快照。
 *
 * 职责：集中 admin 模块跨文件共享的类型；行结构保持数据库 snake_case，DTO 映射在 service 层完成。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §7.16（管理台端点）、§7.2（家庭导出）、
 * §7.14（任务 DTO）；ADR-143（管理台鉴权=家庭 owner/admin）、ADR-151（审计/任务看板/CSV 为 P1 边界）。
 *
 * 维护归属：管理与运维。
 */
import type { ExportFormat, JobStatus, JobType } from '@guiwei/shared';

/** 游标（keyset：`created_at` + `id`）。 */
export interface AdminCursor {
  readonly createdAt: string;
  readonly id: string;
}

/** 审计行（含操作者展示名）。 */
export interface AuditRow {
  readonly id: string;
  readonly action: string;
  readonly actor_name: string | null;
  readonly entity_type: string | null;
  readonly entity_id: string | null;
  readonly result: 'success' | 'failure';
  readonly failure_code: string | null;
  readonly summary: Readonly<Record<string, unknown>>;
  readonly request_id: string | null;
  readonly created_at: Date;
}

/** 任务管理列表行（含生产 Run 引用与最近事件摘要）。 */
export interface AdminJobRow {
  readonly id: string;
  readonly family_id: string | null;
  readonly type: JobType;
  readonly status: JobStatus;
  readonly stage: string | null;
  readonly progress: number;
  readonly attempts: number;
  readonly max_attempts: number;
  readonly last_error: unknown;
  readonly created_at: Date;
  readonly updated_at: Date;
  readonly finished_at: Date | null;
  /** 取消请求时间（Worker 在检查点消费）。 */
  readonly cancel_requested_at: Date | null;
  readonly run_id: string | null;
  readonly run_status: import('@guiwei/shared').RunStatus | null;
  readonly waiting_reason: import('@guiwei/shared').RunWaitReason | null;
  readonly progress_message: string | null;
  readonly done_result: unknown;
}

/** 任务管理查询。 */
export interface AdminJobsFilter {
  readonly familyId: string;
  readonly status?: JobStatus;
  readonly type?: JobType;
  readonly typePrefix?: string;
  readonly cursor?: AdminCursor | null;
  readonly limit: number;
}

/** 导出任务行（`export_jobs`）。 */
export interface ExportJobRow {
  readonly id: string;
  readonly family_id: string;
  readonly format: ExportFormat;
  readonly filters: Readonly<Record<string, unknown>>;
  readonly status: 'queued' | 'processing' | 'ready' | 'failed' | 'expired';
  readonly progress: number;
  readonly file_id: string | null;
  readonly row_count: number | null;
  readonly error: unknown;
  readonly created_by: string | null;
  readonly created_at: Date;
  readonly finished_at: Date | null;
  readonly expires_at: Date | null;
}

/** 家庭统计聚合（管理台 KPI）。 */
export interface AdminCounts {
  readonly rooms: number;
  readonly cabinets: number;
  readonly items: number;
  readonly inboxItems: number;
  readonly inboxContainers: number;
}

/** 分类计数行。 */
export interface CategoryCountRow {
  readonly category: string;
  readonly count: number;
}

/** 房间计数行。 */
export interface RoomCountRow {
  readonly roomId: string;
  readonly roomName: string;
  readonly itemCount: number;
  readonly cabinetCount: number;
}

/** 模型目录统计（目录是当前态查询，无目录条目表）。 */
export interface CatalogMetrics {
  /** 可见模型总数（system + 本家庭，含草稿）。 */
  readonly entries: number;
  /** 按派生发布状态计数（`published`/`draft`）。 */
  readonly byStatus: Readonly<Record<string, number>>;
  /** 系统模型占位类别占比（0–1）。 */
  readonly placeholderRate: number;
}

/**
 * 模型库指标（管理台「模型覆盖」KPI 的来源）。
 *
 * 口径：模型 = `models`（系统模型 + 本家庭模型，无软删/状态枚举），修订 = `model_revisions`；
 * 模型状态由 `current_revision_digest` 派生（published/draft），修订状态取审核当前值
 * （pending/approved/rejected），系统模型数 = scope=system 且已发布（当前指针非空）。
 */
export interface ModelLibraryMetrics {
  /** 按 `scope:published|draft` 统计的模型数（key 形如 `system:published`）。 */
  readonly modelsByScopeStatus: Readonly<Record<string, number>>;
  /** 按审核当前状态统计的 revision 数（`pending`/`approved`/`rejected`）。 */
  readonly revisionsByStatus: Readonly<Record<string, number>>;
  /** 已发布系统模型数（scope=system 且当前指针非空）。 */
  readonly systemModels: number;
}

/** 存储统计（媒体/文件/导出）。 */
export interface StorageMetrics {
  readonly mediaBytes: number;
  readonly fileCount: number;
  readonly exportBytes: number;
}

/** 家庭导出内容（只读投影；不含照片字节）。 */
export interface FamilyExportData {
  readonly family: { readonly id: string; readonly name: string; readonly timezone: string };
  readonly rooms: readonly Readonly<Record<string, unknown>>[];
  readonly cabinets: readonly Readonly<Record<string, unknown>>[];
  readonly containers: readonly Readonly<Record<string, unknown>>[];
  readonly items: readonly Readonly<Record<string, unknown>>[];
}
