/**
 * 运维中心详情面模型测试：数据恢复 / 站点与发布 / 主机与计划 / 操作详情 / 关注项
 * 五个 Inspector 面的分区、未采集字段口径与失败历史。
 */
import { describe, expect, it } from "vitest";

import {
  activityDetailFromAction,
  activityDetailFromRecent,
  opsActivityDetail,
  opsBackupDetail,
  opsDetailUnavailable,
  opsHealthDetail,
  opsHostDetail,
  opsSiteDetail,
} from "./ops-detail-model";
import { makeEmptyOpsStatus, makeOpsAction, makeOpsStatus } from "./ops-test-fixtures";

const DAY = 86_400_000;
const NOW = Date.parse("2026-11-24T12:00:00Z");

describe("数据恢复详情", () => {
  it("列出最近备份/内容/校验/演练；演练计数映射业务名", () => {
    const status = makeOpsStatus({}, NOW);
    const detail = opsBackupDetail(status.backup, NOW);
    expect(detail.unavailable).toBeNull();
    expect(detail.sections.map((section) => section.id)).toEqual(
      expect.arrayContaining([
        "readiness",
        "last-backup",
        "backup-content",
        "verify",
        "drill",
        "history",
      ]),
    );
    const readiness = detail.sections.find((section) => section.id === "readiness");
    expect(readiness?.statusLabel).toBe("可恢复");
    const history = detail.sections.find((section) => section.id === "history");
    expect(history?.table?.rows.length).toBe(2);
    const drill = detail.sections.find((section) => section.id === "drill");
    const labels = drill?.lines.map((line) => line.label) ?? [];
    expect(labels).toContain("模型");
    expect(labels).toContain("家庭");
    expect(labels).not.toContain("clay_models");
    expect(detail.actions).toEqual(["backup", "verify"]);
  });

  it("备份失败/校验失败时给出失败历史分区", () => {
    const status = makeOpsStatus({}, NOW);
    const backup = {
      ...status.backup!,
      lastBackup: { ...status.backup!.lastBackup!, status: "failed" as const, error: "OSS 上传失败" },
      lastVerify: { ...status.backup!.lastVerify!, status: "failed" as const, message: "远端对象缺失" },
    };
    const detail = opsBackupDetail(backup, NOW);
    const failures = detail.sections.find((section) => section.id === "failures");
    expect(failures?.lines.map((line) => line.value).join(" ")).toContain("OSS 上传失败");
    expect(failures?.lines.map((line) => line.value).join(" ")).toContain("远端对象缺失");
  });

  it("备份段缺失时返回不可用说明与诊断命令", () => {
    const detail = opsBackupDetail(null, NOW);
    expect(detail.unavailable).toContain("ops status --json");
    expect(detail.sections).toEqual([]);
    expect(detail.actions).toEqual([]);
  });
});

describe("站点与发布详情", () => {
  it("版本、版本清单、部署历史、证书、CDN 分区齐全；无长值进首屏", () => {
    const status = makeOpsStatus({}, NOW);
    const detail = opsSiteDetail(status.releases, status.certificate, status.system, NOW);
    expect(detail.sections.map((section) => section.id)).toEqual(
      expect.arrayContaining(["versions", "release-list", "deploy-history", "certificate", "cdn"]),
    );
    const list = detail.sections.find((section) => section.id === "release-list");
    expect(list?.table?.headers.length).toBeGreaterThan(0);
    const deploy = detail.sections.find((section) => section.id === "deploy-history");
    expect(deploy?.lines.map((line) => line.label)).toContain("版本 tag");
    expect(deploy?.table?.rows.length).toBe(2);
    const certSection = detail.sections.find((section) => section.id === "certificate");
    expect(certSection?.lines.map((line) => line.value).join(" ")).toContain("88");
  });

  it("部署历史未采集时明确说明，不伪造成功记录", () => {
    const status = makeOpsStatus({}, NOW);
    const { deployHistory: _history, ...systemRest } = status.system!;
    const detail = opsSiteDetail(
      status.releases,
      status.certificate,
      { ...systemRest, ci: null, deploy: null },
      NOW,
    );
    const deploy = detail.sections.find((section) => section.id === "deploy-history");
    expect(deploy?.note).toContain("部署历史未采集");
    expect(deploy?.lines[0]?.value).toBe("部署历史未采集");
  });

  it("证书未知时优先展示主机 message/mode，不伪造到期时间", () => {
    const status = makeOpsStatus({}, NOW);
    const certificate = {
      ...status.certificate!,
      status: "unknown" as const,
      notAfter: null,
      daysLeft: null,
      message: "本地未找到 CDN 证书文件",
      mode: "internal-ca" as const,
    };
    const detail = opsSiteDetail(status.releases, certificate, status.system, NOW);
    const certSection = detail.sections.find((section) => section.id === "certificate");
    expect(certSection?.note).toContain("本地未找到 CDN 证书文件");
    expect(certSection?.lines.find((line) => line.label === "到期时间")?.value).toBe("—");
    expect(certSection?.lines.find((line) => line.label === "证书模式")?.value).toContain("未启用 CDN");
    const noMessage = opsSiteDetail(
      status.releases,
      { ...certificate, message: null, mode: null },
      status.system,
      NOW,
    );
    const fallback = noMessage.sections.find((section) => section.id === "certificate");
    expect(fallback?.note).toContain("主机未提供证书状态原因");
  });

  it("站点段缺失时返回不可用说明，证书段可选保留", () => {
    const status = makeOpsStatus({}, NOW);
    const detail = opsSiteDetail(null, status.certificate, status.system, NOW);
    expect(detail.unavailable).toContain("releases.json");
    expect(detail.sections.map((section) => section.id)).toContain("certificate");
  });
});

describe("主机与计划详情", () => {
  it("磁盘阈值、计划任务表（业务名 + unit）、快照与诊断命令", () => {
    const status = makeOpsStatus({}, NOW);
    const detail = opsHostDetail(status.system, status.generatedAt, NOW);
    expect(detail.sections.map((section) => section.id)).toEqual(
      expect.arrayContaining(["disk", "timers", "snapshot", "services", "maintenance", "doctor", "cdn"]),
    );
    const services = detail.sections.find((section) => section.id === "services");
    expect(
      services?.table?.rows.some((row) => row.some((cell) => cell.includes("数据库"))),
    ).toBe(true);
    const timers = detail.sections.find((section) => section.id === "timers");
    expect(timers?.table?.rows.some((row) => row.includes("每日备份"))).toBe(true);
    expect(timers?.table?.rows.some((row) => row.includes("example-prod-backup.timer"))).toBe(true);
    const snapshot = detail.sections.find((section) => section.id === "snapshot");
    expect(snapshot?.lines.find((line) => line.label === "诊断命令")?.value).toBe("ops status --json");
  });

  it("快照过期在详情里给原因", () => {
    const status = makeOpsStatus({ generatedAt: new Date(NOW - 2 * DAY).toISOString() }, NOW);
    const detail = opsHostDetail(status.system, status.generatedAt, NOW);
    const snapshot = detail.sections.find((section) => section.id === "snapshot");
    expect(snapshot?.lines.find((line) => line.label === "诊断命令")).toBeTruthy();
  });

  it("主机段缺失时返回不可用说明", () => {
    const detail = opsHostDetail(null, null, NOW);
    expect(detail.unavailable).toContain("ops status --json");
  });
});

describe("操作详情", () => {
  it("概要/结果分区；原始消息只出现在详情；失败可重放", () => {
    const action = makeOpsAction({
      status: "failed",
      requestedAt: new Date(NOW - DAY).toISOString(),
      finishedAt: new Date(NOW - DAY + 30_000).toISOString(),
      message: "ACME 校验未通过",
      exitCode: 1,
    });
    const detail = opsActivityDetail(activityDetailFromAction(action), NOW);
    expect(detail.sections.map((section) => section.id)).toEqual(["summary", "result"]);
    const result = detail.sections.find((section) => section.id === "result");
    expect(result?.lines.map((line) => line.value).join(" ")).toContain("ACME 校验未通过");
    expect(result?.lines.map((line) => line.value)).toContain("1");
    expect(detail.actions).toEqual(["backup"]);
  });

  it("最近活动记录（无 startedAt/exitCode）也能展示，不伪造退出码", () => {
    const status = makeOpsStatus(
      {
        actions: {
          pending: 0,
          recent: [
            {
              requestId: "22222222-2222-4222-8222-222222222222",
              action: "verify",
              status: "succeeded",
              requestedAt: new Date(NOW - 2 * DAY).toISOString(),
              finishedAt: new Date(NOW - 2 * DAY + 12_000).toISOString(),
              message: "校验通过",
            },
          ],
        },
      },
      NOW,
    );
    const row = status.actions!.recent[0]!;
    const detail = opsActivityDetail(activityDetailFromRecent(row), NOW);
    const result = detail.sections.find((section) => section.id === "result");
    expect(result?.lines.map((line) => line.label)).not.toContain("退出码");
    expect(detail.actions).toEqual([]);
  });

  it("缺失操作记录给统一说明", () => {
    expect(opsDetailUnavailable("activity")).toContain("最近 10 条");
  });
});

describe("关注项详情", () => {
  it("列出全部主机提示与缺失区块，结论条只显示前 3 条", () => {
    const status = makeOpsStatus(
      { warnings: ["告警一", "告警二", "告警三", "告警四"], actions: null, certificate: null },
      NOW,
    );
    const detail = opsHealthDetail(status, NOW);
    const issues = detail.sections.find((section) => section.id === "issues");
    expect(issues?.lines.length).toBeGreaterThanOrEqual(5);
    expect(issues?.lines.some((line) => line.value === "告警四")).toBe(true);
    expect(issues?.lines.some((line) => line.value.includes("证书"))).toBe(true);
  });

  it("空态时给出降级说明", () => {
    const detail = opsHealthDetail(makeEmptyOpsStatus(), NOW);
    expect(detail.unavailable).toContain("降级");
  });
});
