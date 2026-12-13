/**
 * 运维视图纯逻辑测试：任务筛选/详情/重试可用性、审计服务端筛选、存储水位告警。
 *
 * 断言只覆盖纯函数（不渲染组件），重点守住契约边界：
 * 类型前缀必须以 `.` 结尾、审计筛选全部映射为服务端参数、重试仅 dead 可用。
 */
import { describe, expect, it } from "vitest";
import type { AdminAuditEntry, Job, StorageStatsResponse } from "@guiwei/shared";

import {
  AUDIT_CLIENT_FILTER_BOUNDARY,
  AUDIT_DEFAULT_TIME_RANGE,
  AUDIT_TIME_RANGE_OPTIONS,
  auditDetailLines,
  auditRangeStart,
  parseAuditTimeRange,
  auditSummaryLines,
  buildAuditQuery,
  buildJobsQuery,
  clampPercent,
  EMPTY_AUDIT_FILTERS,
  filterAuditRows,
  JOB_STATUS_FILTER_OPTIONS,
  JOB_TYPE_LABELS,
  jobCancelAvailability,
  jobDetailLines,
  jobDurationText,
  jobErrorCode,
  jobErrorHint,
  jobErrorSummary,
  jobRetryAvailability,
  jobSourceHref,
  jobStageLabel,
  jobTypeFilterValue,
  jobTypeLabel,
  parseJobTypeFilter,
  parseJobsFilterState,
  storageAlerts,
  storageMetrics,
  storageQuotaRatio,
  storageQuotaRemaining,
  STORAGE_QUOTA_DANGER_RATIO,
  STORAGE_QUOTA_WARN_RATIO,
  truncateText,
} from "./model";

/** 任务夹具：默认进行中，便于覆盖终态与错误分支。 */
function makeJob(overrides: Partial<Job> = {}): Job {
  return {
    id: "job-1",
    type: "model.generate",
    status: "running",
    stage: "authoring",
    progress: 42,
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
    updatedAt: "2026-01-01T00:01:30Z",
    finishedAt: null,
    ...overrides,
  };
}

/** 审计夹具。 */
function makeAudit(overrides: Partial<AdminAuditEntry> = {}): AdminAuditEntry {
  return {
    id: "audit-1",
    action: "item.create",
    actorName: "林太",
    entityType: "item",
    entityId: "item-1",
    result: "success",
    failureCode: null,
    summary: { name: "露营头灯" },
    requestId: "req-1",
    createdAt: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

/** 存储夹具。 */
function makeStorage(overrides: Partial<StorageStatsResponse> = {}): StorageStatsResponse {
  return {
    mediaBytes: 1024,
    fileCount: 4,
    exportBytes: 512,
    diskUsedRatio: 0.12,
    mediaQuotaBytes: 10240,
    ...overrides,
  };
}

describe("clampPercent / 任务类型筛选", () => {
  it("进度收窄到 0–100 的整数", () => {
    expect(clampPercent(-5)).toBe(0);
    expect(clampPercent(42.6)).toBe(43);
    expect(clampPercent(300)).toBe(100);
    expect(clampPercent(Number.NaN)).toBe(0);
  });

  it("状态筛选项含全部状态且首项为全部", () => {
    expect(JOB_STATUS_FILTER_OPTIONS[0]).toEqual({ value: "", label: "全部状态" });
    expect(JOB_STATUS_FILTER_OPTIONS.map((option) => option.value)).toEqual([
      "",
      "queued",
      "running",
      "done",
      "dead",
      "canceled",
    ]);
  });

  it("解析前缀筛选并要求以 . 结尾", () => {
    expect(parseJobTypeFilter("prefix:model.")).toEqual({ typePrefix: "model." });
    expect(parseJobTypeFilter("prefix:model")).toEqual({});
    expect(parseJobTypeFilter("prefix:.")).toEqual({});
    expect(parseJobTypeFilter("")).toEqual({});
  });

  it("解析精确类型筛选，未知类型回落为空", () => {
    expect(parseJobTypeFilter("export.family")).toEqual({ type: "export.family" });
    expect(parseJobTypeFilter("unknown.job")).toEqual({});
  });

  it("类型值编码可往返", () => {
    expect(jobTypeFilterValue({ typePrefix: "model." })).toBe("prefix:model.");
    expect(jobTypeFilterValue({ type: "export.family" })).toBe("export.family");
    expect(jobTypeFilterValue({})).toBe("");
  });

  it("URL 状态解析：非法状态回落全部、非法类型清空", () => {
    const params = new URLSearchParams("status=dead&type=prefix%3Amodel.");
    expect(parseJobsFilterState(params)).toEqual({ status: "dead", type: "prefix:model." });
    const invalid = new URLSearchParams("status=unknown&type=prefix:bad");
    expect(parseJobsFilterState(invalid)).toEqual({ status: "", type: "" });
  });

  it("构建任务查询：空筛选不携带可选字段，类型前缀原样透传", () => {
    expect(buildJobsQuery({ status: "", type: "" })).toEqual({ limit: 50 });
    expect(buildJobsQuery({ status: "running", type: "prefix:model." })).toEqual({
      limit: 50,
      status: "running",
      typePrefix: "model.",
    });
    expect(buildJobsQuery({ status: "", type: "export.family" }, 20)).toEqual({
      limit: 20,
      type: "export.family",
    });
  });

  it("任务类型可读名兜底原样展示", () => {
    expect(jobTypeLabel("model.generate")).toBe(JOB_TYPE_LABELS["model.generate"]);
    expect(jobTypeLabel("third.party")).toBe("third.party");
  });
});

describe("任务详情与耗时", () => {
  it("重试只对 dead 任务可用；取消对 queued/running 可用", () => {
    const dead = makeJob({
      status: "dead",
      error: { code: "INTERNAL", message: "失败", stage: "reindex" },
    });
    expect(jobRetryAvailability(dead).available).toBe(true);
    expect(jobRetryAvailability(makeJob({ status: "running" })).available).toBe(false);
    expect(jobRetryAvailability(makeJob({ status: "done" })).reason).toContain("死信");
    expect(jobCancelAvailability(makeJob({ status: "queued" })).available).toBe(true);
    expect(jobCancelAvailability(makeJob({ status: "running" })).reason).toContain("检查点");
    expect(jobCancelAvailability(makeJob({ status: "done" })).available).toBe(false);
  });

  it("阶段可读名与错误建议；未知阶段/错误码原样兜底", () => {
    expect(jobStageLabel("reindex")).toBe("重建索引");
    expect(jobStageLabel("third-stage")).toBe("third-stage");
    expect(jobStageLabel(null)).toBe("—");
    expect(jobErrorHint("INTERNAL")).toContain("重试");
    expect(jobErrorHint("UNKNOWN_CODE")).toContain("未知错误");
    expect(jobErrorHint(null)).toBeNull();
  });

  it("来源视图只给可靠深链：clay 任务指向模型工作室，系统任务给说明", () => {
    expect(jobSourceHref(makeJob({ type: "clay.generate" }))?.href).toBe("/admin/models");
    expect(jobSourceHref(makeJob({ type: "media.thumbnail" }))).toBeNull();
  });

  it("进行中任务按当前时间计算耗时", () => {
    const job = makeJob({ createdAt: "2026-01-01T00:00:00Z" });
    expect(jobDurationText(job, Date.parse("2026-01-01T00:01:30Z"))).toBe("1 分 30 秒");
    expect(jobDurationText(job, Date.parse("2026-01-01T00:00:05Z"))).toBe("5 秒");
    expect(jobDurationText(job, Date.parse("2026-01-01T02:00:00Z"))).toBe("2 小时 0 分");
    expect(jobDurationText(job, Date.parse("2026-01-03T05:00:00Z"))).toBe("2 天 5 小时");
  });

  it("终态任务优先用结束时间，非法时间返回占位", () => {
    const done = makeJob({
      status: "done",
      finishedAt: "2026-01-01T00:00:30Z",
      updatedAt: "2026-01-01T00:00:40Z",
    });
    expect(jobDurationText(done, Date.parse("2030-01-01T00:00:00Z"))).toBe("30 秒");
    const invalid = makeJob({ createdAt: "not-a-date" });
    expect(jobDurationText(invalid)).toBe("—");
  });

  it("错误摘要与错误码", () => {
    expect(jobErrorSummary(makeJob())).toBeNull();
    expect(jobErrorCode(makeJob())).toBe("—");
    const failed = makeJob({
      status: "dead",
      error: { code: "INTERNAL", message: "索引服务暂时不可用", stage: "reindex" },
    });
    expect(jobErrorSummary(failed)).toBe("INTERNAL · 索引服务暂时不可用");
    expect(jobErrorCode(failed)).toBe("INTERNAL");
  });

  it("详情行含状态/进度/错误与取消请求时间", () => {
    const job = makeJob({
      status: "dead",
      progress: 100,
      attempts: 3,
      error: { code: "INTERNAL", message: "失败", stage: "reindex" },
      cancelRequestedAt: "2026-01-01T00:00:20Z",
    });
    const lines = jobDetailLines(job);
    const labels = lines.map((line) => line.label);
    expect(labels).toContain("状态");
    expect(labels).toContain("进度");
    expect(labels).toContain("错误");
    expect(labels).toContain("取消请求");
    expect(lines.find((line) => line.label === "进度")?.value).toBe("100%");
    expect(lines.find((line) => line.label === "尝试次数")?.value).toBe("3 / 3");
    expect(lines.find((line) => line.label === "错误")?.value).toContain("INTERNAL");
  });
});

describe("审计筛选与详情", () => {
  const now = Date.parse("2026-01-10T00:00:00Z");

  it("审计默认时间范围为最近 30 天（URL 无参数回落；全部时间仍可显式切换）", () => {
    expect(AUDIT_DEFAULT_TIME_RANGE).toBe("30d");
    expect(parseAuditTimeRange(null)).toBe("30d");
    expect(parseAuditTimeRange("")).toBe("30d");
    expect(parseAuditTimeRange("bad")).toBe("30d");
    expect(parseAuditTimeRange("all")).toBe("all");
    expect(parseAuditTimeRange("7d")).toBe("7d");
    // 「全部时间」保留为显式选项，默认值不删功能。
    expect(AUDIT_TIME_RANGE_OPTIONS.map((option) => option.value)).toContain("all");
    expect(auditRangeStart(parseAuditTimeRange(null), now)).toBe(now - 30 * 24 * 60 * 60 * 1000);
  });

  it("时间范围起点换算", () => {
    expect(auditRangeStart("", now)).toBeNull();
    expect(auditRangeStart("1h", now)).toBe(now - 60 * 60 * 1000);
    expect(auditRangeStart("24h", now)).toBe(now - 24 * 60 * 60 * 1000);
    expect(auditRangeStart("7d", now)).toBe(now - 7 * 24 * 60 * 60 * 1000);
    expect(auditRangeStart("30d", now)).toBe(now - 30 * 24 * 60 * 60 * 1000);
    expect(auditRangeStart("bad", now)).toBeNull();
  });

  it("已加载行过滤：结果 + 时间范围", () => {
    const rows = [
      makeAudit({ id: "a", createdAt: "2026-01-09T23:00:00Z", result: "success" }),
      makeAudit({ id: "b", createdAt: "2026-01-08T00:00:00Z", result: "failure" }),
      makeAudit({ id: "c", createdAt: "not-a-date", result: "failure" }),
    ];
    expect(filterAuditRows(rows, { result: "", range: "all" }, now).map((row) => row.id)).toEqual([
      "a",
      "b",
      "c",
    ]);
    expect(filterAuditRows(rows, { result: "failure", range: "all" }, now).map((row) => row.id)).toEqual([
      "b",
      "c",
    ]);
    expect(filterAuditRows(rows, { result: "", range: "24h" }, now).map((row) => row.id)).toEqual([
      "a",
    ]);
    expect(
      filterAuditRows(rows, { result: "failure", range: "24h" }, now).map((row) => row.id),
    ).toEqual([]);
  });

  it("审计筛选全部映射为服务端参数：动作/实体/结果/时间范围", () => {
    expect(
      buildAuditQuery(
        { ...EMPTY_AUDIT_FILTERS, action: " item.create ", actorId: " " },
        50,
        now,
      ),
    ).toEqual({ limit: 50, action: "item.create" });
    expect(
      buildAuditQuery(
        {
          ...EMPTY_AUDIT_FILTERS,
          actionPrefix: "admin.user.",
          entityType: "user",
          entityId: "11111111-1111-4111-8111-111111111111",
          result: "failure",
          range: "7d",
        },
        100,
        now,
      ),
    ).toEqual({
      limit: 100,
      actionPrefix: "admin.user.",
      entityType: "user",
      entityId: "11111111-1111-4111-8111-111111111111",
      result: "failure",
      createdFrom: new Date(now - 7 * 24 * 60 * 60 * 1000).toISOString(),
    });
    // 精确动作优先于前缀，两者不同时提交。
    const both = buildAuditQuery(
      { ...EMPTY_AUDIT_FILTERS, action: "family.member.remove", actionPrefix: "admin.user." },
      50,
      now,
    );
    expect(both.action).toBe("family.member.remove");
    expect(both.actionPrefix).toBeUndefined();
    // 只有实体 id 没有实体类型时不提交（避免无效查询）。
    const idOnly = buildAuditQuery(
      { ...EMPTY_AUDIT_FILTERS, entityId: "11111111-1111-4111-8111-111111111111" },
      50,
      now,
    );
    expect(idOnly.entityId).toBeUndefined();
  });

  it("筛选边界文案说明服务端筛选", () => {
    expect(AUDIT_CLIENT_FILTER_BOUNDARY).toContain("服务端");
    expect(AUDIT_CLIENT_FILTER_BOUNDARY).toContain("时间范围");
  });

  it("摘要逐行序列化：文本/对象/空值/截断", () => {
    expect(auditSummaryLines({ name: "露营头灯", count: 2, ok: true, extra: null })).toEqual([
      "name: 露营头灯",
      "count: 2",
      "ok: true",
      "extra: —",
    ]);
    expect(auditSummaryLines({ nested: { a: 1 } })).toEqual(['nested: {"a":1}']);
    expect(truncateText("x".repeat(100), 10)).toBe(`${"x".repeat(9)}…`);
  });

  it("详情行含错误码与请求 id，不包含敏感字段", () => {
    const lines = auditDetailLines(
      makeAudit({ result: "failure", failureCode: "CONFLICT" }),
    );
    const labels = lines.map((line) => line.label);
    expect(labels).toEqual(
      expect.arrayContaining(["审计 id", "动作", "操作者", "结果", "实体", "时间", "错误码", "请求 id"]),
    );
    expect(lines.find((line) => line.label === "错误码")?.value).toBe("状态冲突（CONFLICT）");
    expect(lines.some((line) => /token|password|ip/iu.test(line.label))).toBe(false);
  });
});

describe("存储指标与告警", () => {
  it("配额比例与剩余量", () => {
    expect(storageQuotaRatio(makeStorage())).toBeCloseTo(0.1);
    expect(storageQuotaRemaining(makeStorage())).toBe(9216);
    expect(storageQuotaRatio(makeStorage({ mediaQuotaBytes: 0 }))).toBe(0);
    expect(storageQuotaRatio(makeStorage({ mediaBytes: 20480 }))).toBe(1);
    expect(storageQuotaRemaining(makeStorage({ mediaBytes: 20480 }))).toBe(0);
  });

  it("低水位无告警", () => {
    expect(storageAlerts(makeStorage())).toEqual([]);
  });

  it("配额达到提醒/危险阈值分别告警", () => {
    const warn = storageAlerts(
      makeStorage({ mediaBytes: Math.round(10240 * STORAGE_QUOTA_WARN_RATIO) }),
    );
    expect(warn).toHaveLength(1);
    expect(warn[0]).toMatchObject({ id: "quota", tone: "warn" });
    expect(warn[0]?.text).toContain("提醒线");

    const danger = storageAlerts(
      makeStorage({ mediaBytes: Math.round(10240 * STORAGE_QUOTA_DANGER_RATIO) }),
    );
    expect(danger[0]).toMatchObject({ id: "quota", tone: "danger" });
  });

  it("磁盘水位告警独立于配额", () => {
    const alerts = storageAlerts(makeStorage({ diskUsedRatio: 0.92 }));
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({ id: "disk", tone: "danger" });
  });

  it("指标卡数值来自 DTO 且含五项", () => {
    const metrics = storageMetrics(makeStorage());
    expect(metrics.map((metric) => metric.id)).toEqual([
      "media",
      "files",
      "exports",
      "quota",
      "disk",
    ]);
    expect(metrics.find((metric) => metric.id === "files")?.value).toBe("4");
    expect(metrics.find((metric) => metric.id === "quota")?.hint).toContain("10 KB");
  });
});
