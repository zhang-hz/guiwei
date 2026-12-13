/**
 * 导入导出视图的纯逻辑：导出筛选 → 任务查询、任务结果 → 下载态、CSV 预检 → 预览/应用状态，
 * 以及系统集页签解析。
 *
 * 数据流（见 data-and-api §7.16）：
 * - 导出：创建异步任务返回 `ExportJobResponse`，用 `taskJobId` 轮询 `GET /jobs/:id`；
 *   下载地址与过期时间只在任务结果就绪后出现（短期签名，7 天有效）；
 * - 导入：本地 CSV 只做客户端预检；预览/应用消费服务端 `fileId` + `contentHash`。
 *   真实 API 没有 CSV 上传端点（媒体白名单仅图片），`fileId` 需由运维/CLI 预置；
 *   DEV 预览数据源允许按本地文件哈希生成稳定 `fileId`，用于验证幂等重放与逐行结果。
 *
 * 边界：这里不伪造上传入口、不提前宣称可下载、不把客户端预检当成服务端 dry-run。
 */
import { IMPORT_CSV_MAX_BYTES } from "@guiwei/shared";
import type {
  AdminExportQuery,
  ExportJobResponse,
  ImportApplyResponse,
  ImportPreviewResponse,
  ImportRollbackResponse,
  Job,
} from "@guiwei/shared";

import { checkCsv, parseCsv, type CsvCheck } from "../../../features/admin/csv";
import { formatDateTime } from "../../../features/admin/model";
import { EXPORT_STATUS_LABELS } from "../../../features/family/model";

/** 导入导出页签；默认导出。 */
export type ExchangeTab = "export" | "import" | "system";

/** 从 URL 读取页签：非法值回落导出。 */
export function readExchangeTab(params: URLSearchParams): ExchangeTab {
  const tab = params.get("tab");
  return tab === "import" || tab === "system" ? tab : "export";
}

/* ------------------------------- 导出 ------------------------------- */

/** 导出格式（管理台物品导出与家庭全量导出共用契约枚举）。 */
export type ExportFormat = "csv" | "json_zip";

/** 物品导出格式选项。 */
export const ITEMS_EXPORT_FORMAT_OPTIONS: readonly { value: ExportFormat; label: string }[] = [
  { value: "csv", label: "CSV（UTF-8 带 BOM，可直接用 Excel 打开）" },
  { value: "json_zip", label: "JSON ZIP" },
];

/** 家庭全量导出格式选项（默认 JSON + 照片清单）。 */
export const FAMILY_EXPORT_FORMAT_OPTIONS: readonly { value: ExportFormat; label: string }[] = [
  { value: "json_zip", label: "JSON ZIP（家庭设置 / 空间 / 物品 / 照片清单）" },
  { value: "csv", label: "CSV（仅表格化字段）" },
];

/** 下载链接有效期说明（服务端短期签名，与客户端家庭页一致：7 天）。 */
export const EXPORT_LINK_TTL_TEXT = "下载链接为短期签名地址，7 天内有效；过期后请重新导出。";

/** 家庭全量导出边界说明（体积与内容范围；不承诺未实现的清理入口）。 */
export const FAMILY_EXPORT_BOUNDARY_TEXT =
  "家庭全量导出包含家庭设置、空间、物品与照片/模型清单；照片以文件清单引用，导出产物生成前不显示下载入口。";

/** 物品导出筛选：与物品表格当前筛选一致（快捷筛选互斥，排序为服务端白名单）。 */
export const ITEMS_EXPORT_FILTER_OPTIONS: readonly { value: string; label: string }[] = [
  { value: "", label: "全部物品" },
  { value: "low", label: "仅低库存" },
  { value: "expiring", label: "仅临期" },
  { value: "inbox", label: "仅待归位" },
];

/** 物品导出排序选项（与服务端白名单一致）。 */
export const ITEMS_EXPORT_SORT_OPTIONS: readonly { value: string; label: string }[] = [
  { value: "updatedAt", label: "按更新时间" },
  { value: "createdAt", label: "按创建时间" },
  { value: "name", label: "按名称" },
];

/** 排序方向。 */
export type SortDirection = "asc" | "desc";

/** 物品导出筛选状态（URL 可还原）。 */
export interface ItemsExportFilterState {
  q: string;
  filter: string;
  sort: string;
  dir: SortDirection;
}

/** 默认筛选：更新时间倒序，与服务端默认一致。 */
export const EMPTY_ITEMS_EXPORT_FILTERS: ItemsExportFilterState = {
  q: "",
  filter: "",
  sort: "updatedAt",
  dir: "desc",
};

/** 从 URL 读取物品导出筛选；非法值回落默认。 */
export function readItemsExportFilters(params: URLSearchParams): ItemsExportFilterState {
  const filter = params.get("filter") ?? "";
  const sort = params.get("sort") ?? "";
  const dir = params.get("dir") ?? "";
  return {
    q: params.get("q") ?? "",
    filter: ITEMS_EXPORT_FILTER_OPTIONS.some((option) => option.value === filter) ? filter : "",
    sort: ITEMS_EXPORT_SORT_OPTIONS.some((option) => option.value === sort)
      ? sort
      : EMPTY_ITEMS_EXPORT_FILTERS.sort,
    dir: dir === "asc" || dir === "desc" ? dir : EMPTY_ITEMS_EXPORT_FILTERS.dir,
  };
}

/** 物品导出筛选状态 → 导出请求（filters 原样交给导出任务）。 */
export function buildItemsExportQuery(
  state: ItemsExportFilterState,
  format: ExportFormat,
): AdminExportQuery {
  const q = state.q.trim();
  return {
    format,
    filters: {
      ...(q ? { q } : {}),
      ...(state.filter ? { filter: state.filter } : {}),
      sort: state.sort,
      dir: state.dir,
    },
  };
}

/** 导出任务状态：服务端 `ExportJobResponse.status` 与任务终态合并后的展示状态。 */
export type ExportJobStatus = ExportJobResponse["status"] | "canceled";

/** 导出任务展示状态。 */
export interface ExportJobState {
  status: ExportJobStatus;
  statusLabel: string;
  progress: number;
  downloadUrl: string | null;
  expiresAt: string | null;
  expired: boolean;
  canDownload: boolean;
  failure: string | null;
  rowCount: number | null;
}

/** 任务终态 → 导出状态。 */
function jobStatusToExportStatus(job: Job, initial: ExportJobResponse): ExportJobStatus {
  if (job.status === "queued") return "queued";
  if (job.status === "running") return "processing";
  if (job.status === "canceled") return "canceled";
  if (job.status === "dead") return "failed";
  // done：导出结果可能仍标记 failed/expired，以导出任务状态为准。
  if (initial.status === "failed" || initial.status === "expired") return initial.status;
  return "ready";
}

/** 从 `job.result` 读取字符串字段（结果结构由任务类型决定，只做安全提取）。 */
function readResultString(job: Job | undefined, key: string): string | null {
  const value = job?.result?.[key];
  return typeof value === "string" && value.length > 0 ? value : null;
}

/** 从 `job.result` 读取数字字段。 */
function readResultNumber(job: Job | undefined, key: string): number | null {
  const value = job?.result?.[key];
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** 导出任务状态文案（含“已取消”，其余复用家庭域既有文案）。 */
export function exportStatusLabel(status: ExportJobStatus): string {
  if (status === "canceled") return "已取消";
  return EXPORT_STATUS_LABELS[status] ?? status;
}

/** 导出是否进行中（用于禁用重复创建与显示轮询状态）。 */
export function isExportActive(status: ExportJobStatus): boolean {
  return status === "queued" || status === "processing";
}

/** 导出状态色调（共享徽标色阶）。 */
export function exportStatusTone(status: ExportJobStatus): "ok" | "warn" | "danger" | "muted" {
  if (status === "ready") return "ok";
  if (status === "failed" || status === "expired") return "danger";
  if (status === "canceled") return "muted";
  return "warn";
}

/** 导出格式展示名。 */
export function exportFormatLabel(format: ExportFormat): string {
  return format === "csv" ? "CSV" : "JSON ZIP";
}

/** 导出任务来源展示名。 */
export function exportKindLabel(kind: "items" | "family"): string {
  return kind === "items" ? "物品表格导出" : "家庭全量导出";
}

/* --------------------- 导出任务卡的会话级恢复 --------------------- */

/** sessionStorage 键前缀；按家庭命名空间隔离，避免不同家庭共用同一浏览器时串数据。 */
export const EXPORT_TRACKING_STORAGE_PREFIX = "guiwei-admin:exports:";

/** 可在刷新后恢复的最小任务信息（不存下载地址/签名 URL）。 */
export interface PersistedExportTask {
  exportJobId: string;
  taskJobId: string;
  format: ExportFormat;
  kind: "items" | "family";
}

/** 本次会话最多恢复的任务卡数量（超出的旧任务仍可在「任务」视图查看）。 */
export const EXPORT_TRACKING_LIMIT = 10;

/** 家庭命名空间键；无家庭上下文时用固定占位（管理台权限门保证正常路径有家庭）。 */
export function exportTrackingKey(familyId: string | null): string {
  return `${EXPORT_TRACKING_STORAGE_PREFIX}${familyId ?? "no-family"}`;
}

/** 序列化可恢复任务：只保留 id/类型/格式，绝不持久化下载地址。 */
export function serializeExportTasks(tasks: readonly PersistedExportTask[]): string {
  return JSON.stringify(tasks.slice(0, EXPORT_TRACKING_LIMIT));
}

/** 解析持久化任务：逐项校验字段，脏数据丢弃而不是让页面崩溃。 */
export function parseExportTasks(raw: string | null): PersistedExportTask[] {
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const tasks: PersistedExportTask[] = [];
  for (const entry of parsed) {
    if (typeof entry !== "object" || entry === null) continue;
    const record = entry as Record<string, unknown>;
    if (typeof record.exportJobId !== "string" || record.exportJobId.length === 0) continue;
    if (typeof record.taskJobId !== "string" || record.taskJobId.length === 0) continue;
    if (record.format !== "csv" && record.format !== "json_zip") continue;
    if (record.kind !== "items" && record.kind !== "family") continue;
    tasks.push({
      exportJobId: record.exportJobId,
      taskJobId: record.taskJobId,
      format: record.format,
      kind: record.kind,
    });
    if (tasks.length >= EXPORT_TRACKING_LIMIT) break;
  }
  return tasks;
}

/** 持久化任务 → 初始导出响应（下载地址/过期时间由 `useJobQuery` 轮询结果补齐）。 */
export function initialExportJob(task: PersistedExportTask): ExportJobResponse {
  return {
    taskJobId: task.taskJobId,
    exportJobId: task.exportJobId,
    format: task.format,
    status: "queued",
    progress: 0,
    stage: null,
    downloadUrl: null,
    expiresAt: null,
    rowCount: null,
    error: null,
  };
}

/**
 * 合并初始导出响应与轮询得到的任务 DTO，得到任务卡展示状态。
 *
 * 下载地址/过期时间/行数只在任务结果里出现；`expired` 同时看导出状态与过期时间，
 * 避免把已过期链接显示成可下载。
 */
export function deriveExportJobState(
  initial: ExportJobResponse,
  job: Job | undefined,
  nowMs = Date.now(),
): ExportJobState {
  const status: ExportJobStatus = job ? jobStatusToExportStatus(job, initial) : initial.status;
  const progress = Math.min(100, Math.max(0, job?.progress ?? initial.progress));
  const downloadUrl = readResultString(job, "downloadUrl") ?? initial.downloadUrl;
  const expiresAt = readResultString(job, "expiresAt") ?? initial.expiresAt;
  const expiresMs = expiresAt ? new Date(expiresAt).getTime() : Number.NaN;
  const expired =
    status === "expired" || (!Number.isNaN(expiresMs) && expiresMs <= nowMs);
  const failure =
    job?.error?.message ??
    initial.error?.message ??
    (status === "failed" ? "导出任务失败，未返回具体原因" : null);
  return {
    status,
    statusLabel: exportStatusLabel(status),
    progress,
    downloadUrl,
    expiresAt,
    expired,
    canDownload: Boolean(downloadUrl) && !expired && status !== "canceled" && status !== "failed",
    failure,
    rowCount: readResultNumber(job, "rowCount") ?? initial.rowCount,
  };
}

/** 下载入口说明（未就绪 / 可下载 / 已过期 / 失败）。 */
export function exportDownloadHint(state: ExportJobState): string {
  if (state.expired) return "下载链接已过期，请重新导出。";
  if (state.status === "failed") return "导出失败，请查看原因后重新导出。";
  if (state.status === "canceled") return "任务已取消，没有可下载的产物。";
  if (state.canDownload) return EXPORT_LINK_TTL_TEXT;
  return "任务完成后这里会出现下载入口。";
}

/** 链接过期时间文案。 */
export function exportExpiryText(state: ExportJobState): string {
  if (state.expired) return "链接已过期";
  if (state.expiresAt) return `链接有效期至 ${formatDateTime(state.expiresAt)}`;
  return "链接有效期 7 天";
}

/* ------------------------------- 导入 ------------------------------- */

/** 本地 CSV 文件选择器可接受类型。 */
export const CSV_FILE_ACCEPT = ".csv,text/csv";

/** 导入上传阶段（状态机由视图持有，本模块只给文案/门禁）。 */
export type ImportUploadPhase =
  | "idle"
  | "reading"
  | "uploading"
  | "uploaded"
  | "previewing"
  | "previewed"
  | "applying"
  | "applied"
  | "failed"
  | "canceled";

/** 阶段展示文案。 */
export function importPhaseText(phase: ImportUploadPhase): string {
  switch (phase) {
    case "reading":
      return "正在校验本地文件并计算内容指纹…";
    case "uploading":
      return "正在上传 CSV…";
    case "uploaded":
      return "文件已上传，正在请求服务端预览…";
    case "previewing":
      return "正在预览（不写库）…";
    case "previewed":
      return "预览完成，可以应用。";
    case "applying":
      return "正在导入（逐行写入）…";
    case "applied":
      return "导入完成。";
    case "failed":
      return "导入没有完成。";
    case "canceled":
      return "已取消上传。";
    default:
      return "选择 CSV 文件后开始。";
  }
}

/** 步骤条步骤（选择来源 → 预检与上传 → 服务端预览 → 应用）。 */
export type ImportStep = 1 | 2 | 3 | 4;

/** 当前阶段 → 步骤条进度（1–4）。 */
export function importStepOf(phase: ImportUploadPhase, previewed: boolean): ImportStep {
  if (phase === "applied" || phase === "applying") return 4;
  if (phase === "previewed" || previewed) return 3;
  if (phase === "reading" || phase === "uploading" || phase === "uploaded" || phase === "previewing") return 2;
  return 1;
}

/** 本地文件校验结果。 */
export interface ImportFileCheck {
  ok: boolean;
  /** 不通过原因（人话；null 表示通过）。 */
  reason: string | null;
  /** 是否只是扩展名/MIME 的宽松匹配（.csv 但 MIME 未知）。 */
  looseType: boolean;
}

/** 本地文件预检：类型/大小/空文件（服务端仍会按实际字节与 MIME 裁决）。 */
export function checkImportFile(file: { name: string; type: string; size: number }): ImportFileCheck {
  const name = file.name.trim().toLowerCase();
  const isCsvName = name.endsWith(".csv");
  const isCsvMime = file.type === "text/csv" || file.type === "application/vnd.ms-excel" || file.type === "";
  const looseType = isCsvName && file.type !== "text/csv";
  if (!isCsvName && file.type !== "text/csv") {
    return { ok: false, reason: "只支持 CSV 文件（扩展名 .csv 或类型 text/csv）。", looseType };
  }
  if (!isCsvMime) {
    return { ok: false, reason: "文件类型不是 CSV；请另存为 CSV（UTF-8）后重试。", looseType };
  }
  if (file.size <= 0) {
    return { ok: false, reason: "文件是空的，没有可导入的数据行。", looseType };
  }
  if (file.size > IMPORT_CSV_MAX_BYTES) {
    return {
      ok: false,
      reason: `文件超过 ${Math.round(IMPORT_CSV_MAX_BYTES / 1024 / 1024)} MiB 上限，请拆分后分次导入。`,
      looseType,
    };
  }
  return { ok: true, reason: null, looseType };
}

/** 上传进度文案（百分比未知时按已接收字节）。 */
export function importUploadProgressText(loaded: number, total: number): string {
  if (total > 0) {
    const percent = Math.min(100, Math.max(0, Math.round((loaded / total) * 100)));
    return `已上传 ${formatBytes(loaded)} / ${formatBytes(total)}（${percent}%）`;
  }
  return `已上传 ${formatBytes(loaded)}`;
}

/** 字节 → 可读大小。 */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MiB`;
}

/** 校验 sha256：64 位小写十六进制（与服务端幂等键口径一致）。 */
export function isSha256Hex(value: string): boolean {
  return /^[0-9a-f]{64}$/u.test(value);
}

/** 上传完成响应与本地预检是否一致（哈希/大小/文件名）。 */
export function verifyUploadedFile(input: {
  localHash: string;
  localSize: number;
  fileName: string;
  uploaded: { contentHash: string; sizeBytes: number; filename?: string };
}): { ok: boolean; reason: string | null } {
  if (!isSha256Hex(input.uploaded.contentHash)) {
    return { ok: false, reason: "服务端返回的内容指纹格式不正确，已阻止应用。" };
  }
  if (input.localHash && input.localHash !== input.uploaded.contentHash) {
    return { ok: false, reason: "上传内容与本地文件指纹不一致，请重新选择文件上传。" };
  }
  if (input.uploaded.sizeBytes !== input.localSize) {
    return { ok: false, reason: "上传内容大小与本地文件不一致，请重新上传。" };
  }
  return { ok: true, reason: null };
}

/** 服务端预览摘要。 */
export interface ImportPreviewSummary {
  rowCount: number;
  errorCount: number;
  warningCount: number;
  validRows: number;
  invalidRows: number;
  /** 未识别/关键警告文案行。 */
  warningLines: string[];
}

/** 服务端预览 → 展示摘要。 */
export function importPreviewSummary(preview: ImportPreviewResponse): ImportPreviewSummary {
  return {
    rowCount: preview.rowCount,
    errorCount: preview.errors.length,
    warningCount: preview.warnings.length,
    validRows: preview.validRows,
    invalidRows: preview.invalidRows,
    warningLines: preview.warnings.map(
      (warning) => `第 ${warning.row} 行 · ${warning.field || "文件"}${warning.message}`,
    ),
  };
}

/** 预览有错误时禁止应用（服务端逐行错误必须先修正）。 */
export function canApplyPreview(preview: ImportPreviewResponse | null): { ok: boolean; reason: string | null } {
  if (!preview) return { ok: false, reason: "先完成服务端预览，确认字段映射与错误。" };
  if (preview.errors.length > 0) {
    return { ok: false, reason: `预览发现 ${preview.errors.length} 个字段错误，修正 CSV 后重新上传。` };
  }
  if (preview.validRows <= 0) return { ok: false, reason: "预览没有可导入的有效行。" };
  if (!isSha256Hex(preview.contentHash)) return { ok: false, reason: "预览未返回有效的内容指纹，无法应用。" };
  return { ok: true, reason: null };
}

/** 应用结果行摘要。 */
export interface ImportFailedRow {
  index: number;
  itemId: string;
  code: string | null;
  message: string | null;
}

/** 应用结果摘要（逐行结果保留失败原因，不聚合、不重试）。 */
export interface ImportApplySummary {
  total: number;
  succeeded: number;
  failed: number;
  replayed: boolean;
  batchId: string;
  failedRows: ImportFailedRow[];
}

/** 应用结果 → 展示摘要；失败行只列出服务端返回的行级原因。 */
export function importApplySummary(result: {
  data: ImportApplyResponse;
  replayed: boolean;
}): ImportApplySummary {
  return {
    total: result.data.total,
    succeeded: result.data.succeeded,
    failed: result.data.failed,
    replayed: result.replayed,
    batchId: result.data.batchId,
    failedRows: result.data.items
      .filter((row) => !row.ok)
      .map((row) => ({
        index: row.index,
        itemId: row.itemId,
        code: row.code,
        message: row.message,
      })),
  };
}

/** 应用结果结论文案（成功 / 部分成功 / 全部失败 / 重复提交）。 */
export function importResultText(summary: ImportApplySummary): string {
  if (summary.replayed) {
    return `重复提交：本次没有新增写入（成功 ${summary.succeeded} 行）。`;
  }
  if (summary.failed === 0) return `导入完成：成功 ${summary.succeeded} / ${summary.total} 行。`;
  if (summary.succeeded === 0) return `导入失败：${summary.failed} / ${summary.total} 行未写入。`;
  return `部分成功：成功 ${summary.succeeded} 行，失败 ${summary.failed} 行。`;
}

/** 回滚结果摘要文案（按批次幂等；修改过的物品保留并报告跳过）。 */
export function importRollbackText(result: ImportRollbackResponse): string {
  const status = result.status === "rolled_back" ? "已回滚" : "部分回滚";
  return `${status}：回滚 ${result.rolledBack} / ${result.total} 件，跳过 ${result.skipped} 件（导入后被修改或已删除）。`;
}

/** 回滚门禁：需要已应用批次、在线；已回滚批次重复调用幂等但仍展示当前状态。 */
export function canRollbackImport(input: {
  batchId: string | null;
  online: boolean;
  pending: boolean;
}): { ok: boolean; reason: string | null } {
  if (!input.batchId) return { ok: false, reason: "应用成功后才会产生可回滚的批次。" };
  if (!input.online) return { ok: false, reason: "当前离线，回滚需要联网。" };
  if (input.pending) return { ok: false, reason: "正在回滚…" };
  return { ok: true, reason: null };
}

/** 本地 CSV 读取结果（由视图在 file.text() 后组装）。 */
export interface LocalCsvFile {
  name: string;
  contentHash: string;
  check: CsvCheck;
  header: string[];
}

/** 预检内容摘要：行数、表头与错误数。 */
export interface CsvPrecheckSummary {
  rowCount: number;
  header: string[];
  issueCount: number;
  usable: boolean;
}

/** CSV 客户端预检摘要。 */
export function csvPrecheckSummary(check: CsvCheck, header: string[]): CsvPrecheckSummary {
  return {
    rowCount: check.rowCount,
    header,
    issueCount: check.issues.length,
    usable: check.usable,
  };
}

/** 解析 CSV 文本并生成客户端预检（BOM/表头/数量列类型由 `csv.ts` 处理）。 */
export function readCsvPrecheck(text: string): { header: string[]; check: CsvCheck } {
  const parsed = parseCsv(text);
  return { header: parsed.header, check: checkCsv(parsed) };
}

/** 导入页能力说明（替代旧「没有上传端点」的边界说明）。 */
export const IMPORT_UPLOAD_CAPABILITY_TEXT =
  "选择 CSV 后在本页完成上传（text/csv ≤100 MiB）；服务端会校验实际字节与 SHA-256，预览不写库，应用按行独立事务并生成可回滚批次。";
