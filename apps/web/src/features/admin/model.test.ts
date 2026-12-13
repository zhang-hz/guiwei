import { describe, expect, it } from "vitest";

import { AppError } from "../../data/http/app-error";
import {
  CATALOG_SCOPE_LABELS,
  CATALOG_STATUS_LABELS,
  JOB_STATUS_LABELS,
  MODEL_STATUS_LABELS,
  auditActionLabel,
  auditResultLabel,
  canCancelJob,
  catalogStatusTone,
  describeAdminError,
  formatBytes,
  formatDateTime,
  formatRatio,
  isTerminalJob,
  jobStatusTone,
  modelStatusTone,
} from "./model";

/** 构造最小 Job 对象（管理台只读展示用字段）。 */
function job(status: "queued" | "running" | "done" | "dead" | "canceled") {
  return { id: `job-${status}`, status } as Parameters<typeof canCancelJob>[0];
}

describe("管理台数据展示", () => {
  it("formatBytes 按 1024 进位并保留一位小数", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(Number.NaN)).toBe("0 B");
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(1024)).toBe("1.0 KB");
    expect(formatBytes(1536)).toBe("1.5 KB");
    expect(formatBytes(1024 * 1024 * 5)).toBe("5.0 MB");
    expect(formatBytes(1024 * 1024 * 20)).toBe("20 MB");
  });

  it("formatRatio 输出百分比，非法值显示占位", () => {
    expect(formatRatio(0)).toBe("0%");
    expect(formatRatio(0.426)).toBe("43%");
    expect(formatRatio(1)).toBe("100%");
    expect(formatRatio(Number.POSITIVE_INFINITY)).toBe("—");
  });

  it("formatDateTime 空值与非法值保持原样，合法 ISO 输出本地时间", () => {
    expect(formatDateTime(null)).toBe("—");
    expect(formatDateTime("not-a-date")).toBe("not-a-date");
    expect(formatDateTime("2026-11-10T10:00:00.000Z")).toContain("2026");
  });
});

describe("任务状态文案与能力边界", () => {
  it("任务状态中文名与色调", () => {
    expect(JOB_STATUS_LABELS).toEqual({
      queued: "排队中",
      running: "进行中",
      done: "已完成",
      dead: "失败",
      canceled: "已取消",
    });
    expect(jobStatusTone("done")).toBe("ok");
    expect(jobStatusTone("running")).toBe("warn");
    expect(jobStatusTone("queued")).toBe("warn");
    expect(jobStatusTone("dead")).toBe("danger");
    expect(jobStatusTone("canceled")).toBe("muted");
  });

  it("只有 queued/running 可取消，终态不可取消", () => {
    expect(canCancelJob(job("queued"))).toBe(true);
    expect(canCancelJob(job("running"))).toBe(true);
    expect(canCancelJob(job("done"))).toBe(false);
    expect(canCancelJob(job("dead"))).toBe(false);
    expect(canCancelJob(job("canceled"))).toBe(false);
  });

  it("isTerminalJob 只在终态为真（未知 job 为假）", () => {
    expect(isTerminalJob(undefined)).toBe(false);
    expect(isTerminalJob(job("running"))).toBe(false);
    expect(isTerminalJob(job("done"))).toBe(true);
    expect(isTerminalJob(job("dead"))).toBe(true);
    expect(isTerminalJob(job("canceled"))).toBe(true);
  });
});

describe("目录/模型/审计文案", () => {
  it("商品目录作用域与状态文案", () => {
    expect(CATALOG_SCOPE_LABELS).toEqual({
      system: "系统目录",
      family: "家庭目录",
      third_party_cache: "第三方来源",
    });
    expect(CATALOG_STATUS_LABELS.active).toBe("可用");
    expect(CATALOG_STATUS_LABELS.deprecated).toBe("已停用");
    expect(catalogStatusTone("active")).toBe("ok");
    expect(catalogStatusTone("deprecated")).toBe("warn");
    expect(catalogStatusTone("merged")).toBe("muted");
  });

  it("模型状态文案与色调", () => {
    expect(MODEL_STATUS_LABELS.in_review).toBe("审查中");
    expect(MODEL_STATUS_LABELS.published).toBe("已发布");
    expect(modelStatusTone("published")).toBe("ok");
    expect(modelStatusTone("approved")).toBe("ok");
    expect(modelStatusTone("validated")).toBe("warn");
    expect(modelStatusTone("rejected")).toBe("danger");
    expect(modelStatusTone("archived")).toBe("muted");
  });

  it("审计动作可读名未知时原样展示", () => {
    expect(auditActionLabel("item.create")).toBe("创建物品");
    expect(auditActionLabel("item.bulk.move")).toBe("批量移动");
    expect(auditActionLabel("unknown.action")).toBe("unknown.action");
    expect(auditResultLabel("success")).toBe("成功");
    expect(auditResultLabel("failure")).toBe("失败");
  });
});

describe("describeAdminError 按状态码映射文案", () => {
  function appError(status: number, title = "服务端标题"): AppError {
    return new AppError({ code: "INTERNAL", status, title });
  }

  it("403/404/409/412/428/429/5xx 有各自可读原因", () => {
    expect(describeAdminError(appError(403))).toContain("owner 或 admin");
    expect(describeAdminError(appError(404))).toContain("不存在");
    expect(describeAdminError(appError(409))).toContain("已被其他成员修改");
    expect(describeAdminError(appError(412))).toContain("版本已变化");
    expect(describeAdminError(appError(428))).toContain("缺少版本信息");
    expect(describeAdminError(appError(429))).toContain("频繁");
    expect(describeAdminError(appError(503))).toContain("服务暂时不可用");
  });

  it("422 优先展示服务端标题", () => {
    expect(describeAdminError(appError(422, "CSV 表头不合法"))).toBe("CSV 表头不合法");
  });

  it("非 AppError 使用 Error.message 或兜底文案", () => {
    expect(describeAdminError(new Error("网络断开"))).toBe("网络断开");
    expect(describeAdminError(null)).toBe("操作失败，请稍后重试。");
  });
});
