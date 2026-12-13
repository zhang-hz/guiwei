/**
 * 导入导出纯逻辑测试：导出筛选/任务下载态、CSV 预检与预览/应用门禁、逐行结果摘要。
 *
 * 重点守边界：上传前本地校验类型/大小/指纹；预览有错误不得应用；下载地址只在任务结果就绪后出现；
 * 幂等重放、失败行与回滚跳过必须显式展示，不能静默合并。
 */
import { describe, expect, it } from "vitest";
import type { ExportJobResponse, Job } from "@guiwei/shared";

import {
  buildItemsExportQuery,
  canApplyPreview,
  canRollbackImport,
  checkImportFile,
  csvPrecheckSummary,
  deriveExportJobState,
  EMPTY_ITEMS_EXPORT_FILTERS,
  formatBytes,
  EXPORT_LINK_TTL_TEXT,
  exportDownloadHint,
  exportExpiryText,
  exportKindLabel,
  exportStatusLabel,
  exportTrackingKey,
  initialExportJob,
  importApplySummary,
  importPhaseText,
  importPreviewSummary,
  importResultText,
  importRollbackText,
  importStepOf,
  importUploadProgressText,
  isExportActive,
  isSha256Hex,
  parseExportTasks,
  readCsvPrecheck,
  verifyUploadedFile,
  readExchangeTab,
  readItemsExportFilters,
  serializeExportTasks,
  EXPORT_TRACKING_LIMIT,
  type PersistedExportTask,
} from "./model";

/** 合法 sha256 夹具（64 位小写十六进制）。 */
const HASH = "a".repeat(64);

/** 导出响应夹具。 */
function makeExport(overrides: Partial<ExportJobResponse> = {}): ExportJobResponse {
  return {
    taskJobId: "job-export-1",
    exportJobId: "export-1",
    format: "csv",
    status: "queued",
    progress: 0,
    stage: "queued",
    downloadUrl: null,
    expiresAt: null,
    rowCount: null,
    error: null,
    ...overrides,
  };
}

/** 任务夹具。 */
function makeJob(overrides: Partial<Job> = {}): Job {
  return {
    id: "job-export-1",
    type: "export.family",
    status: "running",
    stage: "exporting",
    progress: 40,
    message: null,
    runId: null,
    waitingHuman: false,
    runStatus: null,
    waitingReason: null,
    result: null,
    error: null,
    attempts: 1,
    maxAttempts: 3,
    cancelRequestedAt: null,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:30Z",
    finishedAt: null,
    ...overrides,
  };
}

describe("物品导出筛选", () => {
  it("URL 状态缺省回落默认（更新时间倒序、全部物品）", () => {
    expect(readItemsExportFilters(new URLSearchParams())).toEqual(EMPTY_ITEMS_EXPORT_FILTERS);
  });

  it("URL 状态读取合法值并丢弃非法值", () => {
    expect(
      readItemsExportFilters(new URLSearchParams("q=护照&filter=low&sort=name&dir=asc")),
    ).toEqual({ q: "护照", filter: "low", sort: "name", dir: "asc" });
    expect(
      readItemsExportFilters(new URLSearchParams("filter=unknown&sort=price&dir=sideways")),
    ).toEqual(EMPTY_ITEMS_EXPORT_FILTERS);
  });

  it("导出请求：关键词去空白，筛选/排序始终提交，空关键词不提交", () => {
    expect(
      buildItemsExportQuery(
        { q: "  护照  ", filter: "inbox", sort: "createdAt", dir: "asc" },
        "json_zip",
      ),
    ).toEqual({
      format: "json_zip",
      filters: { q: "护照", filter: "inbox", sort: "createdAt", dir: "asc" },
    });
    expect(
      buildItemsExportQuery(
        { q: "  ", filter: "", sort: "updatedAt", dir: "desc" },
        "csv",
      ),
    ).toEqual({ format: "csv", filters: { sort: "updatedAt", dir: "desc" } });
  });
});

describe("导出任务状态合并", () => {
  it("只有初始响应时保持排队态、无下载入口", () => {
    const state = deriveExportJobState(makeExport(), undefined);
    expect(state).toMatchObject({
      status: "queued",
      statusLabel: "排队中",
      progress: 0,
      downloadUrl: null,
      canDownload: false,
      expired: false,
    });
    expect(exportDownloadHint(state)).toContain("任务完成后");
  });

  it("进行中任务映射为“正在导出”并采用任务进度", () => {
    const state = deriveExportJobState(makeExport(), makeJob({ progress: 40 }));
    expect(state.status).toBe("processing");
    expect(state.statusLabel).toBe("正在导出");
    expect(state.progress).toBe(40);
    expect(isExportActive(state.status)).toBe(true);
    expect(exportDownloadHint(state)).toContain("任务完成后");
  });

  it("任务完成时从 result 提取下载地址/行数/过期时间", () => {
    const job = makeJob({
      status: "done",
      progress: 100,
      finishedAt: "2026-01-01T00:01:00Z",
      result: {
        downloadUrl: "/dev-preview/exports/preview.csv",
        expiresAt: "2026-01-08T00:00:00Z",
        rowCount: 5,
      },
    });
    const state = deriveExportJobState(makeExport(), job, Date.parse("2026-01-02T00:00:00Z"));
    expect(state).toMatchObject({
      status: "ready",
      statusLabel: "可下载",
      progress: 100,
      downloadUrl: "/dev-preview/exports/preview.csv",
      rowCount: 5,
      canDownload: true,
      expired: false,
    });
    expect(exportExpiryText(state)).toContain("链接有效期至");
    expect(exportDownloadHint(state)).toBe(EXPORT_LINK_TTL_TEXT);
  });

  it("过期时间已过时不可下载并提示重新导出", () => {
    const job = makeJob({
      status: "done",
      progress: 100,
      result: { downloadUrl: "/x.csv", expiresAt: "2026-01-02T00:00:00Z" },
    });
    const state = deriveExportJobState(makeExport(), job, Date.parse("2026-02-01T00:00:00Z"));
    expect(state.expired).toBe(true);
    expect(state.canDownload).toBe(false);
    expect(exportDownloadHint(state)).toContain("已过期");
    expect(exportExpiryText(state)).toBe("链接已过期");
  });

  it("取消/失败终态不展示下载入口，失败原因可读", () => {
    const canceled = deriveExportJobState(makeExport(), makeJob({ status: "canceled" }));
    expect(canceled.status).toBe("canceled");
    expect(canceled.statusLabel).toBe("已取消");
    expect(canceled.canDownload).toBe(false);

    const failed = deriveExportJobState(
      makeExport(),
      makeJob({ status: "dead", error: { code: "EXPORT_FAILED", message: "磁盘空间不足", stage: "pack" } }),
    );
    expect(failed.status).toBe("failed");
    expect(failed.failure).toBe("磁盘空间不足");
    expect(exportDownloadHint(failed)).toContain("导出失败");
  });

  it("初始状态已是失败/过期时不被任务 done 覆盖", () => {
    expect(
      deriveExportJobState(makeExport({ status: "failed", error: { code: "X", message: "失败" } }), makeJob({ status: "done" })).status,
    ).toBe("failed");
    expect(
      deriveExportJobState(makeExport({ status: "expired" }), makeJob({ status: "done" })).expired,
    ).toBe(true);
  });

  it("状态文案含全部导出状态", () => {
    expect(exportStatusLabel("queued")).toBe("排队中");
    expect(exportStatusLabel("processing")).toBe("正在导出");
    expect(exportStatusLabel("ready")).toBe("可下载");
    expect(exportStatusLabel("failed")).toBe("导出失败");
    expect(exportStatusLabel("expired")).toBe("已过期");
    expect(exportStatusLabel("canceled")).toBe("已取消");
    expect(isExportActive("ready")).toBe(false);
  });
});

describe("导入上传门禁与本地校验", () => {
  it("sha256 校验只接受 64 位小写十六进制", () => {
    expect(isSha256Hex(HASH)).toBe(true);
    expect(isSha256Hex("A".repeat(64))).toBe(false);
    expect(isSha256Hex("a".repeat(63))).toBe(false);
    expect(isSha256Hex("g".repeat(64))).toBe(false);
  });

  it("本地文件校验：CSV 扩展名/类型、空文件与 100 MiB 上限", () => {
    expect(checkImportFile({ name: "items.csv", type: "text/csv", size: 128 })).toEqual({
      ok: true,
      reason: null,
      looseType: false,
    });
    expect(
      checkImportFile({ name: "items.csv", type: "", size: 128 }),
    ).toMatchObject({ ok: true, looseType: true });
    expect(checkImportFile({ name: "items.xlsx", type: "text/csv", size: 128 })).toMatchObject({ ok: true });
    expect(checkImportFile({ name: "items.txt", type: "text/plain", size: 128 })).toEqual({
      ok: false,
      reason: "只支持 CSV 文件（扩展名 .csv 或类型 text/csv）。",
      looseType: false,
    });
    expect(checkImportFile({ name: "items.csv", type: "text/csv", size: 0 })).toMatchObject({ ok: false });
    expect(
      checkImportFile({ name: "items.csv", type: "text/csv", size: 101 * 1024 * 1024 }),
    ).toMatchObject({ ok: false, reason: expect.stringContaining("MiB") });
  });

  it("上传完成校验哈希与大小；不一致时阻止应用", () => {
    const ok = verifyUploadedFile({
      localHash: HASH,
      localSize: 100,
      fileName: "items.csv",
      uploaded: { contentHash: HASH, sizeBytes: 100 },
    });
    expect(ok).toEqual({ ok: true, reason: null });
    expect(
      verifyUploadedFile({
        localHash: HASH,
        localSize: 100,
        fileName: "items.csv",
        uploaded: { contentHash: "b".repeat(64), sizeBytes: 100 },
      }),
    ).toMatchObject({ ok: false, reason: expect.stringContaining("指纹") });
    expect(
      verifyUploadedFile({
        localHash: HASH,
        localSize: 100,
        fileName: "items.csv",
        uploaded: { contentHash: HASH, sizeBytes: 99 },
      }),
    ).toMatchObject({ ok: false, reason: expect.stringContaining("大小") });
    expect(
      verifyUploadedFile({
        localHash: HASH,
        localSize: 100,
        fileName: "items.csv",
        uploaded: { contentHash: "bad", sizeBytes: 100 },
      }),
    ).toMatchObject({ ok: false, reason: expect.stringContaining("指纹格式") });
  });

  it("上传进度按字节/百分比展示，未知总量时只显示已上传", () => {
    expect(importUploadProgressText(0, 0)).toBe("已上传 0 B");
    expect(importUploadProgressText(512, 1024)).toBe("已上传 512 B / 1.0 KiB（50%）");
    expect(formatBytes(5 * 1024 * 1024)).toBe("5.00 MiB");
  });

  it("阶段文案与步骤条进度", () => {
    expect(importPhaseText("uploading")).toContain("上传");
    expect(importStepOf("idle", false)).toBe(1);
    expect(importStepOf("uploading", false)).toBe(2);
    expect(importStepOf("previewed", true)).toBe(3);
    expect(importStepOf("applied", true)).toBe(4);
  });

  it("应用预览门禁：无预览/有字段错误/无有效行时阻止", () => {
    expect(canApplyPreview(null)).toMatchObject({ ok: false, reason: expect.stringContaining("预览") });
    const base = {
      rowCount: 2,
      errors: [],
      diff: {},
      contentHash: HASH,
      validRows: 2,
      invalidRows: 0,
      columns: ["name"],
      mapping: [],
      sampleRows: [],
      warnings: [],
    };
    expect(canApplyPreview(base).ok).toBe(true);
    expect(
      canApplyPreview({ ...base, errors: [{ row: 1, field: "name", message: "名称不能为空" }] }),
    ).toMatchObject({ ok: false, reason: expect.stringContaining("字段错误") });
    expect(canApplyPreview({ ...base, validRows: 0 })).toMatchObject({ ok: false });
    expect(canApplyPreview({ ...base, contentHash: "bad" })).toMatchObject({ ok: false });
  });

  it("回滚门禁：需要批次、在线且不在提交中", () => {
    expect(canRollbackImport({ batchId: null, online: true, pending: false })).toMatchObject({
      ok: false,
      reason: expect.stringContaining("批次"),
    });
    expect(canRollbackImport({ batchId: "batch-1", online: false, pending: false })).toMatchObject({
      ok: false,
      reason: expect.stringContaining("联网"),
    });
    expect(canRollbackImport({ batchId: "batch-1", online: true, pending: true }).ok).toBe(false);
    expect(canRollbackImport({ batchId: "batch-1", online: true, pending: false })).toEqual({
      ok: true,
      reason: null,
    });
  });
});

describe("CSV 客户端预检映射", () => {
  it("解析表头/行数并映射预检摘要（BOM 被剥离）", () => {
    const text = "\uFEFFname,quantity\n露营头灯,2\n";
    const { header, check } = readCsvPrecheck(text);
    expect(header).toEqual(["name", "quantity"]);
    expect(csvPrecheckSummary(check, header)).toEqual({
      rowCount: 1,
      header: ["name", "quantity"],
      issueCount: 0,
      usable: true,
    });
  });

  it("缺 name 表头与非法数量被标出，不可用于预览", () => {
    const missing = readCsvPrecheck("title\na\n");
    expect(missing.check.usable).toBe(false);
    expect(missing.check.issues[0]?.field).toBe("name");

    const badQuantity = readCsvPrecheck("name,quantity\n帐篷,abc\n");
    expect(badQuantity.check.usable).toBe(false);
    expect(badQuantity.check.issues[0]?.field).toBe("quantity");
  });
});

describe("预览与应用结果摘要", () => {
  it("预览摘要保留行数/错误/警告与有效行", () => {
    const summary = importPreviewSummary({
      rowCount: 3,
      errors: [{ row: 2, field: "quantity", message: "数量必须为正整数" }],
      diff: { created: 2, invalid: 1, note: "dry-run" },
      contentHash: "a".repeat(64),
      validRows: 2,
      invalidRows: 1,
      columns: ["name", "quantity"],
      mapping: [{ source: "name", target: "name", note: null }],
      sampleRows: [{ name: "帐篷", quantity: "2" }],
      warnings: [{ row: 3, field: "unit", message: "单位缺省为「件」" }],
    });
    expect(summary.rowCount).toBe(3);
    expect(summary.errorCount).toBe(1);
    expect(summary.warningCount).toBe(1);
    expect(summary.validRows).toBe(2);
    expect(summary.warningLines[0]).toContain("unit");
  });

  it("应用摘要列出失败行与批次，重复提交显式标记", () => {
    const summary = importApplySummary({
      replayed: true,
      data: {
        requestId: "req-1",
        total: 2,
        succeeded: 1,
        failed: 1,
        batchId: "batch-1",
        contentHash: HASH,
        items: [
          { index: 0, itemId: "item-1", ok: true, code: null, message: null, version: 1 },
          {
            index: 1,
            itemId: "item-2",
            ok: false,
            code: "VALIDATION",
            message: "名称不能为空",
            version: null,
          },
        ],
      },
    });
    expect(summary).toMatchObject({ total: 2, succeeded: 1, failed: 1, replayed: true, batchId: "batch-1" });
    expect(summary.failedRows).toEqual([
      { index: 1, itemId: "item-2", code: "VALIDATION", message: "名称不能为空" },
    ]);
    expect(importResultText(summary)).toContain("重复提交");
  });

  it("结果结论文案覆盖全部成功 / 部分成功 / 全部失败", () => {
    const base = { total: 3, replayed: false, failedRows: [], failed: 0, succeeded: 3, batchId: "batch-1" };
    expect(importResultText(base)).toBe("导入完成：成功 3 / 3 行。");
    expect(
      importResultText({ ...base, succeeded: 2, failed: 1 }),
    ).toBe("部分成功：成功 2 行，失败 1 行。");
    expect(
      importResultText({ ...base, succeeded: 0, failed: 3 }),
    ).toBe("导入失败：3 / 3 行未写入。");
  });
});

describe("回滚结果文案", () => {
  it("回滚成功/部分回滚说明回滚与跳过数量", () => {
    expect(
      importRollbackText({
        batchId: "batch-1",
        requestId: "req-1",
        status: "rolled_back",
        total: 3,
        rolledBack: 3,
        skipped: 0,
        items: [],
      }),
    ).toContain("已回滚：回滚 3 / 3 件");
    expect(
      importRollbackText({
        batchId: "batch-1",
        requestId: "req-1",
        status: "partially_rolled_back",
        total: 3,
        rolledBack: 2,
        skipped: 1,
        items: [],
      }),
    ).toContain("跳过 1 件");
  });
});

describe("导出任务卡的会话级恢复", () => {
  const task: PersistedExportTask = {
    exportJobId: "export-1",
    taskJobId: "job-export-1",
    format: "csv",
    kind: "items",
  };

  it("按家庭命名空间隔离，不把任务写在全局同一个键", () => {
    expect(exportTrackingKey("fam-1")).toBe("guiwei-admin:exports:fam-1");
    expect(exportTrackingKey(null)).toBe("guiwei-admin:exports:no-family");
    expect(exportTrackingKey("fam-1")).not.toBe(exportTrackingKey("fam-2"));
  });

  it("序列化只保留 id/类型/格式，不持久化下载地址", () => {
    const raw = serializeExportTasks([task]);
    expect(raw).not.toContain("http");
    expect(raw).not.toContain("downloadUrl");
    expect(parseExportTasks(raw)).toEqual([task]);
  });

  it("解析脏数据：非法 JSON/非数组/缺字段/非法枚举逐项丢弃", () => {
    expect(parseExportTasks(null)).toEqual([]);
    expect(parseExportTasks("{bad json")).toEqual([]);
    expect(parseExportTasks(JSON.stringify({ items: [] }))).toEqual([]);
    expect(
      parseExportTasks(
        JSON.stringify([
          task,
          { exportJobId: "e2" },
          { ...task, exportJobId: "e3", format: "pdf" },
          { ...task, exportJobId: "e4", kind: "other" },
          { ...task, exportJobId: "e5", taskJobId: "" },
          "nope",
        ]),
      ),
    ).toEqual([task]);
  });

  it("数量超过上限时只保留前 N 个", () => {
    const many = Array.from({ length: EXPORT_TRACKING_LIMIT + 5 }, (_, index) => ({
      ...task,
      exportJobId: `export-${index}`,
      taskJobId: `job-${index}`,
    }));
    expect(parseExportTasks(serializeExportTasks(many))).toHaveLength(EXPORT_TRACKING_LIMIT);
  });

  it("恢复的初始响应为排队态，下载信息等待轮询补齐", () => {
    const initial = initialExportJob(task);
    expect(initial).toMatchObject({
      taskJobId: "job-export-1",
      exportJobId: "export-1",
      format: "csv",
      status: "queued",
      progress: 0,
      downloadUrl: null,
      expiresAt: null,
    });
    expect(exportKindLabel(task.kind)).toBe("物品表格导出");
  });
});

describe("导入导出页签", () => {
  it("默认导出；import 与 system（系统集）按 URL 还原", () => {
    expect(readExchangeTab(new URLSearchParams(""))).toBe("export");
    expect(readExchangeTab(new URLSearchParams("tab=import"))).toBe("import");
    expect(readExchangeTab(new URLSearchParams("tab=system"))).toBe("system");
    // 未知值回落默认导出，不产生空白页。
    expect(readExchangeTab(new URLSearchParams("tab=library"))).toBe("export");
  });
});
