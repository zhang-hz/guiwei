/**
 * DEV 预览管理台与任务端口（仅 DEV）。
 *
 * 用途：`/admin` 管理台（统计/物品/任务/审计/存储/导入导出）与 `/import` 在没有后端时验证：
 * 统计、物品表格、任务列表（取消）、审计、存储、导出任务进度、CSV 上传/预览/应用/回滚。
 *
 * 边界：KPI/审计/存储是固定夹具；导出任务在 `jobs.get` 轮询时按 40% → 100% 推进；
 * 导入上传在内存中模拟会话语义（创建/写入/状态/取消），写内容时用 Web Crypto 计算真实
 * SHA-256，保证客户端的指纹校验路径与真实端点一致；应用会把行写入预览物品仓库。
 */
import {
  AdminAuditResponse,
  AdminImportUploadResponse,
  AdminImportUploadStatusResponse,
  AdminItemsResponse,
  AdminJobsResponse,
  AdminStatsResponse,
  BulkItemsResponse,
  ExportJobResponse,
  ImportApplyResponse,
  ImportPreviewResponse,
  ImportRollbackResponse,
  ImportTemplateResponse,
  JobResponse,
  StorageStatsResponse,
  type AdminAuditQuery,
  type AdminExportQuery,
  type AdminImportUploadCompleteResponse,
  type AdminImportUploadRequest,
  type AdminItemsQuery,
  type AdminJobsQuery,
  type BulkItemsRequest,
  type ImportApplyRequest,
  type ImportPreviewRequest,
  type Job,
  type ItemSummaryDTO,
  type MoveItemRequest,
} from "@guiwei/shared";

import { AppError } from "../../http/app-error";
import type { AdminApi, ExportApi, JobsApi } from "../types";
import { createPreviewOpsServices } from "./ops";
import type { PreviewItemStore } from "./items";

const BASE_TIME = "2026-01-01T00:00:00Z";
const NOW = "2026-01-05T08:00:00Z";

/** 物品摘要：从详情 DTO 投影，避免管理台表格依赖完整字段。 */
function summaryOf(item: ReturnType<PreviewItemStore["get"]>): ItemSummaryDTO {
  return {
    id: item.id,
    name: item.name,
    categoryPath: item.categoryPath,
    quantity: item.quantity,
    unit: item.unit,
    status: item.status,
    cellKey: item.cellKey,
    containerId: item.containerId,
    photos: item.photos,
    model: item.model,
    isFavorite: item.isFavorite,
    inventory: item.inventory,
    deletedAt: item.deletedAt,
    purgeAt: item.purgeAt,
    deletedBy: item.deletedBy,
    version: item.version,
    updatedAt: item.updatedAt,
  };
}

/** 构造任务夹具。 */
function job(overrides: Partial<Job> & Pick<Job, "id" | "type" | "status">): Job {
  return {
    stage: null,
    progress: 0,
    message: null,
    runId: null,
    waitingHuman: false,
    runStatus: null,
    waitingReason: null,
    result: null,
    error: null,
    attempts: 0,
    maxAttempts: 3,
    cancelRequestedAt: null,
    createdAt: BASE_TIME,
    updatedAt: BASE_TIME,
    finishedAt: null,
    ...overrides,
  };
}

/** 管理台预览服务集合。 */
export interface PreviewAdminServices {
  admin: Pick<
    AdminApi,
    | "stats"
    | "items"
    | "bulk"
    | "jobs"
    | "audit"
    | "storage"
    | "opsStatus"
    | "opsAction"
    | "opsActionRequest"
    | "exportItems"
    | "importTemplate"
    | "previewImport"
    | "applyImport"
    | "rollbackImport"
    | "createImportUpload"
    | "importUploadStatus"
    | "abortImportUpload"
    | "retryJob"
    | "cancelJob"
  > & { importContentWriter: AdminApi["importContentWriter"] };
  jobs: Pick<JobsApi, "get" | "cancel">;
  exportJobs: Pick<ExportApi, "createFamilyExport" | "getFamilyExport">;
}

/** 创建预览管理台与任务端口。 */
export function createPreviewAdminServices(items: PreviewItemStore): PreviewAdminServices {
  const jobs: Job[] = [
    job({ id: "job-preview-thumb", type: "media.thumbnail", status: "running", stage: "thumbnail", progress: 40, updatedAt: NOW }),
    job({ id: "job-preview-model", type: "model.generate", status: "queued", stage: null, progress: 0, updatedAt: NOW }),
    job({
      id: "job-preview-failed",
      type: "search.reindex.family",
      status: "dead",
      progress: 100,
      error: { code: "INTERNAL", message: "索引服务暂时不可用", stage: "reindex" },
      attempts: 3,
      updatedAt: NOW,
      finishedAt: NOW,
    }),
    job({ id: "job-preview-done", type: "media.gc", status: "done", progress: 100, attempts: 1, updatedAt: NOW, finishedAt: NOW }),
  ];

  const exports = new Map<string, ExportJobResponse>();
  let exportSequence = 0;
  let importSequence = 0;
  const appliedImports = new Map<string, ImportApplyResponse>();
  /** 导入批次 → 创建物品 id（回滚只软删未被修改的行）。 */
  const importBatches = new Map<string, { requestId: string; itemIds: string[]; versions: Map<string, number> }>();
  /** 上传会话：内容在写字节时登记（fileId/contentHash/text）。 */
  const uploads = new Map<
    string,
    {
      uploadId: string;
      filename: string;
      declaredSizeBytes: number;
      status: "open" | "completed" | "aborted";
      receivedBytes: number;
      contentHash: string | null;
      fileId: string | null;
      expiresAt: string;
    }
  >();
  const files = new Map<string, { fileId: string; contentHash: string; text: string }>();
  let uploadSequence = 0;

  const allSummaries = (): ItemSummaryDTO[] => items.seedItems().filter((item) => !item.deletedAt).map(summaryOf);

  /** 按 id 取预览任务；不存在时 404，保证重试/取消结果与契约一致。 */
  const findJob = (jobId: string): Job => {
    const found = jobs.find((entry) => entry.id === jobId);
    if (!found) throw new AppError({ code: "NOT_FOUND", status: 404, title: "任务不存在" });
    return found;
  };

  const admin: PreviewAdminServices["admin"] = {
    async stats() {
      const list = allSummaries();
      const byCategoryMap = new Map<string, number>();
      for (const item of list) {
        const category = item.categoryPath ?? "未分类";
        byCategoryMap.set(category, (byCategoryMap.get(category) ?? 0) + 1);
      }
      return {
        data: AdminStatsResponse.parse({
          counts: {
            rooms: 3,
            cabinets: 3,
            items: list.length,
            inboxItems: list.filter((item) => !item.cellKey && !item.containerId).length,
            inboxContainers: 0,
            lowStock: list.filter((item) => item.inventory?.low).length,
            expiring: 0,
          },
          byCategory: [...byCategoryMap.entries()].map(([category, count]) => ({ category, count })),
          byRoom: [
            { roomId: "room-hall", roomName: "玄关", itemCount: 2, cabinetCount: 1 },
            { roomId: "room-kitchen", roomName: "厨房", itemCount: 1, cabinetCount: 1 },
            { roomId: "room-bedroom", roomName: "次卧", itemCount: 2, cabinetCount: 1 },
          ],
          lowStock: list.filter((item) => item.inventory?.low).slice(0, 20),
          expiring: [],
          model: {
            entries: 1,
            byStatus: { published: 1 },
            placeholderRate: 0,
            coverage: 0.6,
          },
          storage: { mediaBytes: 1_048_576, fileCount: 4, diskUsedRatio: 0.12 },
          updatedAt: NOW,
        }),
        etag: null,
        notModified: false as const,
      };
    },

    async items(query?: AdminItemsQuery) {
      const input = query ?? ({} as AdminItemsQuery);
      const page = items.list(input);
      let rows = page.items;
      if (input.filter === "low") rows = rows.filter((item) => item.inventory?.low);
      if (input.filter === "inbox") rows = rows.filter((item) => !item.cellKey && !item.containerId);
      if (input.lowOnly) rows = rows.filter((item) => item.inventory?.low);
      return {
        data: AdminItemsResponse.parse({
          items: rows,
          nextCursor: page.nextCursor,
          hasMore: page.hasMore,
          total: rows.length,
        }),
        etag: null,
        notModified: false as const,
      };
    },

    async bulk(input: BulkItemsRequest) {
      let succeeded = 0;
      const results: BulkItemsResponse["items"] = input.itemIds.map((itemId, index) => {
        try {
          let version: number | null = null;
          if (input.action === "move") {
            const payload = input.payload as { to: MoveItemRequest["to"] };
            version = items.move(itemId, { to: payload.to }).version;
          } else if (input.action === "status") {
            const payload = input.payload as {
              status: "stored" | "lost" | "discarded" | "donated" | "wishlist";
            };
            version = items.patch(itemId, { status: payload.status }).item.version;
          } else if (input.action === "delete") {
            version = items.remove(itemId).version;
          } else {
            version = items.restore(itemId).item.version;
          }
          succeeded += 1;
          return { index, itemId, ok: true, code: null, message: null, version };
        } catch (error) {
          const appError = error instanceof AppError ? error : null;
          return {
            index,
            itemId,
            ok: false,
            code: appError?.code ?? "INTERNAL",
            message: appError?.title ?? "预览批量操作失败",
            version: null,
          };
        }
      });
      return {
        data: BulkItemsResponse.parse({
          requestId: `bulk-preview-${Date.now().toString(36)}`,
          total: input.itemIds.length,
          succeeded,
          failed: input.itemIds.length - succeeded,
          items: results,
        }),
        etag: null,
        replayed: false,
      };
    },

    async jobs(query?: AdminJobsQuery) {
      const filtered = jobs.filter((entry) => {
        if (query?.status && entry.status !== query.status) return false;
        if (query?.type && entry.type !== query.type) return false;
        if (query?.typePrefix && !entry.type.startsWith(query.typePrefix)) return false;
        return true;
      });
      return {
        data: AdminJobsResponse.parse({
          items: filtered,
          nextCursor: null,
          hasMore: false,
          total: filtered.length,
        }),
        etag: null,
        notModified: false as const,
      };
    },

    async audit(query?: AdminAuditQuery) {
      const entries = [
        {
          id: "audit-preview-1",
          action: "item.create",
          actorName: "林太",
          entityType: "item",
          entityId: "item-preview-camping",
          result: "success" as const,
          failureCode: null,
          summary: { name: "露营头灯" },
          requestId: "req-preview-1",
          createdAt: "2026-01-04T00:00:00Z",
        },
        {
          id: "audit-preview-2",
          action: "family.settings.update",
          actorName: "林太",
          entityType: "family",
          entityId: "fam-preview",
          result: "success" as const,
          failureCode: null,
          summary: { lowRatio: 0.3 },
          requestId: "req-preview-2",
          createdAt: "2026-01-03T00:00:00Z",
        },
        {
          id: "audit-preview-3",
          action: "item.bulk.move",
          actorName: "家庭成员",
          entityType: "item",
          entityId: null,
          result: "failure" as const,
          failureCode: "CONFLICT",
          summary: { failed: 1 },
          requestId: "req-preview-3",
          createdAt: "2026-01-02T00:00:00Z",
        },
      ].filter((entry) => {
        if (query?.action && entry.action !== query.action) return false;
        if (query?.actorId && entry.actorName !== query.actorId) return false;
        return true;
      });
      return {
        data: AdminAuditResponse.parse({
          items: entries,
          nextCursor: null,
          hasMore: false,
          total: entries.length,
        }),
        etag: null,
        notModified: false as const,
      };
    },

    async storage() {
      return {
        data: StorageStatsResponse.parse({
          mediaBytes: 1_048_576,
          fileCount: 4,
          exportBytes: 262_144,
          diskUsedRatio: 0.12,
          mediaQuotaBytes: 10_737_418_240,
        }),
        etag: null,
        notModified: false as const,
      };
    },

    ...createPreviewOpsServices(),

    async exportItems(input: AdminExportQuery) {
      exportSequence += 1;
      const taskJobId = `job-preview-export-${exportSequence}`;
      const response = ExportJobResponse.parse({
        taskJobId,
        exportJobId: `export-preview-${exportSequence}`,
        format: input.format,
        status: "queued",
        progress: 0,
        stage: "queued",
        downloadUrl: null,
        expiresAt: null,
        rowCount: null,
        error: null,
      });
      exports.set(response.exportJobId, response);
      jobs.unshift(job({ id: taskJobId, type: "media.gc", status: "queued", stage: "queued", updatedAt: NOW }));
      return { data: response, etag: null, replayed: false };
    },

    async importTemplate() {
      return {
        data: ImportTemplateResponse.parse({
          version: 1,
          encoding: "utf-8",
          maxRows: 5000,
          maxBytes: 100 * 1024 * 1024,
          columns: [
            { name: "name", required: true, description: "物品名称（1–80 字）", example: "露营头灯" },
            { name: "category", required: false, description: "分类名称或「父 / 子」路径", example: "露营 / 露营装备" },
            { name: "tags", required: false, description: "标签名，多个用顿号分隔", example: "露营、重要" },
            { name: "quantity", required: false, description: "数量（正整数，默认 1）", example: "2" },
            { name: "unit", required: false, description: "单位（默认件）", example: "件" },
            { name: "brand", required: false, description: "品牌", example: "山力士" },
            { name: "location", required: false, description: "位置（当前固定待归位）", example: "待归位" },
          ],
          sampleCsv: "name,category,tags,quantity,unit,brand,location\n露营头灯,露营 / 露营装备,露营、重要,2,件,山力士,待归位\n",
          notes: [
            "分类与标签按名称匹配家庭目录；不存在时自动创建家庭分类/标签。",
            "位置当前固定为待归位，导入后可在物品表格批量移动。",
            "同一文件重复提交不会重复写入（内容哈希幂等）。",
          ],
        }),
        etag: null,
        notModified: false as const,
      };
    },

    async createImportUpload(input: AdminImportUploadRequest) {
      uploadSequence += 1;
      const uploadId = crypto.randomUUID();
      const response = AdminImportUploadResponse.parse({
        uploadId,
        maxBytes: 100 * 1024 * 1024,
        mime: "text/csv",
        contentUrl: `/dev-preview/import/uploads/${uploadId}/content`,
        expiresAt: new Date(Date.now() + 30 * 60_000).toISOString(),
      });
      uploads.set(uploadId, {
        uploadId,
        filename: input.filename,
        declaredSizeBytes: input.sizeBytes,
        status: "open",
        receivedBytes: 0,
        contentHash: null,
        fileId: null,
        expiresAt: response.expiresAt,
      });
      return { data: response, etag: null, replayed: false };
    },

    async importUploadStatus(uploadId: string) {
      const upload = uploads.get(uploadId);
      if (!upload) {
        throw new AppError({ code: "NOT_FOUND", status: 404, title: "NOT_FOUND", detail: "上传会话不存在" });
      }
      return {
        data: AdminImportUploadStatusResponse.parse({
          uploadId: upload.uploadId,
          status: upload.status === "completed" ? "completed" : upload.status,
          filename: upload.filename,
          declaredSizeBytes: upload.declaredSizeBytes,
          receivedBytes: upload.receivedBytes,
          contentHash: upload.contentHash,
          fileId: upload.fileId,
          expiresAt: upload.expiresAt,
          completedAt: upload.status === "completed" ? new Date().toISOString() : null,
        }),
        etag: null,
        notModified: false as const,
      };
    },

    async abortImportUpload(uploadId: string) {
      const upload = uploads.get(uploadId);
      if (!upload) {
        throw new AppError({ code: "NOT_FOUND", status: 404, title: "NOT_FOUND", detail: "上传会话不存在" });
      }
      upload.status = "aborted";
      return { data: undefined, etag: null, replayed: false };
    },

    importContentWriter: async (contentUrl, content, options = {}) => {
      const uploadId = /import\/uploads\/([^/]+)\/content/u.exec(contentUrl)?.[1] ?? "";
      const upload = uploads.get(uploadId);
      if (!upload) {
        throw new AppError({ code: "NOT_FOUND", status: 404, title: "NOT_FOUND", detail: "上传会话不存在或已过期" });
      }
      const buffer = await content.arrayBuffer();
      const digest = await crypto.subtle.digest("SHA-256", buffer);
      const contentHash = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
      const text = await content.text();
      const fileId = `file-import-preview-${uploadId}`;
      // 模拟进度：分两段推进，便于截图与断言进度条。
      options.onProgress?.(Math.floor(buffer.byteLength / 2), buffer.byteLength);
      await new Promise((resolve) => setTimeout(resolve, 120));
      options.onProgress?.(buffer.byteLength, buffer.byteLength);
      upload.status = "completed";
      upload.receivedBytes = buffer.byteLength;
      upload.contentHash = contentHash;
      upload.fileId = fileId;
      files.set(fileId, { fileId, contentHash, text });
      return {
        uploadId,
        fileId,
        contentHash,
        sizeBytes: buffer.byteLength,
        filename: upload.filename,
      } satisfies AdminImportUploadCompleteResponse;
    },

    async previewImport(input: ImportPreviewRequest) {
      const file = files.get(input.fileId);
      const contentHash = file?.contentHash ?? "b".repeat(64);
      const lines = (file?.text ?? "").split(/\r?\n/u).filter((line) => line.trim().length > 0);
      const header = (lines[0] ?? "").split(",").map((cell) => cell.trim());
      const dataRows = Math.max(0, lines.length - 1);
      const hasName = header.includes("name");
      const bad = !hasName || (file?.text ?? "").includes("BAD_ROW");
      const mapping = header.map((source) => ({
        source,
        target: source === "name" ? "name" : source === "quantity" ? "quantity" : source,
        note: null,
      }));
      const preview = ImportPreviewResponse.parse({
        rowCount: dataRows,
        errors: bad ? [{ row: 1, field: "name", message: "名称不能为空" }] : [],
        diff: { created: bad ? 0 : dataRows, invalid: bad ? 1 : 0 },
        contentHash,
        validRows: bad ? 0 : dataRows,
        invalidRows: bad ? Math.max(1, dataRows) : 0,
        columns: header,
        mapping,
        sampleRows: lines.slice(1, 6).map((line) => {
          const cells = line.split(",");
          return Object.fromEntries(header.map((key, index) => [key, cells[index] ?? ""]));
        }),
        warnings: header.includes("unit")
          ? []
          : [{ row: 1, field: "unit", message: "未提供单位列，默认按「件」导入" }],
      });
      return { data: preview, etag: null, replayed: false };
    },

    async applyImport(input: ImportApplyRequest) {
      const cached = appliedImports.get(input.contentHash);
      if (cached) return { data: cached, etag: null, replayed: true };
      importSequence += 1;
      const batchId = `batch-preview-${importSequence}`;
      const rowCount = 2;
      const itemIds: string[] = [];
      const versions = new Map<string, number>();
      const rows = Array.from({ length: rowCount }, (_, index) => {
        try {
          const created = items.create({
            name: `导入物品 ${importSequence}-${index + 1}`,
            description: null,
            categoryId: null,
            tagIds: [],
            quantity: 1,
            unit: "件",
            brand: null,
            barcode: null,
            color: null,
            material: null,
            dimensionsCm: null,
            attributes: { importedFrom: "csv-preview" },
            packaging: null,
            specs: [],
            purchaseDate: null,
            purchasePriceCents: null,
            currency: null,
            warrantyUntil: null,
            expiresAt: null,
            model: null,
            placement: { inbox: true },
            photoFileIds: [],
            inventory: null,
            lots: [],
            splitFromItemId: null,
          });
          itemIds.push(created.item.id);
          versions.set(created.item.id, created.item.version);
          return {
            index,
            itemId: created.item.id,
            ok: true,
            code: null,
            message: null,
            version: created.item.version,
          };
        } catch (error) {
          return {
            index,
            itemId: `import-row-${index}`,
            ok: false,
            code: "INTERNAL",
            message: error instanceof Error ? error.message : "导入失败",
            version: null,
          };
        }
      });
      const response = ImportApplyResponse.parse({
        requestId: `import-preview-${importSequence}`,
        total: rows.length,
        succeeded: rows.filter((row) => row.ok).length,
        failed: rows.filter((row) => !row.ok).length,
        items: rows,
        batchId,
        contentHash: input.contentHash,
      });
      appliedImports.set(input.contentHash, response);
      importBatches.set(batchId, { requestId: response.requestId, itemIds, versions });
      return { data: response, etag: null, replayed: false };
    },

    async rollbackImport(batchId: string) {
      const batch = importBatches.get(batchId);
      if (!batch) {
        throw new AppError({ code: "NOT_FOUND", status: 404, title: "NOT_FOUND", detail: "导入批次不存在" });
      }
      let rolledBack = 0;
      let skipped = 0;
      const rows = batch.itemIds.map((itemId) => {
        try {
          const current = items.get(itemId);
          if (current.deletedAt) {
            skipped += 1;
            return { itemId, ok: false, code: "ALREADY_DELETED", message: "物品已被删除" };
          }
          if (batch.versions.get(itemId) !== current.version) {
            skipped += 1;
            return { itemId, ok: false, code: "ITEM_MODIFIED", message: "物品在导入后被修改" };
          }
          items.remove(itemId);
          rolledBack += 1;
          return { itemId, ok: true, code: null, message: null };
        } catch {
          skipped += 1;
          return { itemId, ok: false, code: "INTERNAL", message: "回滚失败" };
        }
      });
      return {
        data: ImportRollbackResponse.parse({
          batchId,
          requestId: batch.requestId,
          status: skipped === 0 ? "rolled_back" : rolledBack === 0 ? "partially_rolled_back" : "partially_rolled_back",
          total: batch.itemIds.length,
          rolledBack,
          skipped,
          items: rows,
        }),
        etag: null,
        replayed: false,
      };
    },

    async retryJob(jobId: string) {
      const job = findJob(jobId);
      if (job.status !== "dead" && job.status !== "canceled") {
        throw new AppError({
          code: "JOB_NOT_RETRYABLE",
          status: 409,
          title: "JOB_NOT_RETRYABLE",
          detail: "只有失败或已取消的任务可以重试",
        });
      }
      job.status = "queued";
      job.attempts = 0;
      job.error = null;
      job.updatedAt = NOW;
      return { data: job, etag: null, replayed: false };
    },

    async cancelJob(jobId: string) {
      const job = findJob(jobId);
      if (job.status !== "queued" && job.status !== "running") {
        throw new AppError({
          code: "JOB_NOT_CANCELABLE",
          status: 409,
          title: "JOB_NOT_CANCELABLE",
          detail: "终态任务不能取消",
        });
      }
      job.status = "canceled";
      job.cancelRequestedAt = NOW;
      job.updatedAt = NOW;
      job.finishedAt = NOW;
      return { data: job, etag: null, replayed: false };
    },
  };

  const jobsApi: PreviewAdminServices["jobs"] = {
    async get(jobId) {
      const exportJob = [...exports.values()].find((entry) => entry.taskJobId === jobId);
      if (exportJob) {
        // 导出任务进度由轮询推进：queued → processing 40% → ready 100%。
        const next =
          exportJob.status === "queued"
            ? { status: "processing" as const, progress: 40 }
            : exportJob.status === "processing"
              ? { status: "ready" as const, progress: 100 }
              : { status: exportJob.status, progress: exportJob.progress };
        const updated = ExportJobResponse.parse({
          ...exportJob,
          status: next.status,
          progress: next.progress,
          stage: next.status,
          downloadUrl: next.status === "ready" ? "/dev-preview/exports/preview.csv" : null,
          rowCount: next.status === "ready" ? 5 : null,
        });
        exports.set(updated.exportJobId, updated);
        const jobEntry = jobs.find((entry) => entry.id === jobId);
        if (jobEntry) {
          jobEntry.status = next.status === "ready" ? "done" : next.status === "processing" ? "running" : "queued";
          jobEntry.progress = next.progress;
          jobEntry.stage = next.status;
          jobEntry.result =
            next.status === "ready" ? { downloadUrl: "/dev-preview/exports/preview.csv" } : null;
        }
      }
      const found = jobs.find((entry) => entry.id === jobId);
      if (!found) {
        throw new AppError({ code: "NOT_FOUND", status: 404, title: "NOT_FOUND", detail: "任务不存在" });
      }
      return {
        data: JobResponse.parse({ job: found }),
        etag: null,
        notModified: false as const,
      };
    },

    async cancel(jobId) {
      const found = jobs.find((entry) => entry.id === jobId);
      if (!found) {
        throw new AppError({ code: "NOT_FOUND", status: 404, title: "NOT_FOUND", detail: "任务不存在" });
      }
      if (found.status !== "queued" && found.status !== "running") {
        throw new AppError({
          code: "JOB_NOT_CANCELABLE",
          status: 409,
          title: "JOB_NOT_CANCELABLE",
          detail: "终态任务不能取消",
        });
      }
      found.status = "canceled";
      found.cancelRequestedAt = NOW;
      found.updatedAt = NOW;
      found.finishedAt = NOW;
      return { data: JobResponse.parse({ job: found }), etag: null, replayed: false };
    },
  };

  const exportJobs: PreviewAdminServices["exportJobs"] = {
    async createFamilyExport(input) {
      exportSequence += 1;
      const taskJobId = `job-preview-family-${exportSequence}`;
      const response = ExportJobResponse.parse({
        taskJobId,
        exportJobId: `export-preview-family-${exportSequence}`,
        format: input.format,
        status: "queued",
        progress: 0,
        stage: "queued",
        downloadUrl: null,
        expiresAt: null,
        rowCount: null,
        error: null,
      });
      exports.set(response.exportJobId, response);
      jobs.unshift(job({ id: taskJobId, type: "media.gc", status: "queued", stage: "queued", updatedAt: NOW }));
      return { data: response, etag: null, replayed: false };
    },

    async getFamilyExport(exportJobId) {
      const found = exports.get(exportJobId);
      if (!found) {
        throw new AppError({ code: "NOT_FOUND", status: 404, title: "NOT_FOUND", detail: "导出任务不存在" });
      }
      return { data: found, etag: null, notModified: false as const };
    },
  };

  return { admin, jobs: jobsApi, exportJobs };
}
