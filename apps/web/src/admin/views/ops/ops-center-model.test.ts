/**
 * 运维中心值班台模型测试：运行结论（M0）降级规则、数据恢复（M1）恢复就绪状态机、
 * 站点与发布（M2）状态卡、主机与计划（M3）横带与 primary 动作选择。
 *
 * 重点覆盖「未知/失败不等于正常」与「可恢复三者缺一不可」：
 * 校验失败必须压过旧的成功校验；证书/部署/服务未知不得显示绿色正常。
 */
import { describe, expect, it } from "vitest";

import {
  opsBackupCard,
  opsHealthSummary,
  opsHostStrip,
  opsMaintenanceBanner,
  opsMissingText,
  opsPrimaryActionModel,
  opsSiteCard,
  opsSupportingFacts,
} from "./ops-center-model";
import { opsCertificateStatusLabel } from "./ops-model";
import { makeEmptyOpsStatus, makeOpsStatus } from "./ops-test-fixtures";

const MINUTE = 60_000;
const HOUR = 3_600_000;
const NOW = Date.parse("2026-11-24T12:00:00Z");

/** 带指定生成时间的状态。 */
function statusAt(offsetMs: number) {
  return makeOpsStatus({ generatedAt: new Date(NOW + offsetMs).toISOString() }, NOW);
}

describe("M0 运行结论", () => {
  it("快照新鲜且无告警/无缺失时为正常（绿）；支撑摘要包含备份/证书/磁盘", () => {
    const summary = opsHealthSummary(statusAt(-2 * MINUTE), NOW);
    expect(summary.tone).toBe("ok");
    expect(summary.title).toBe("系统运行正常");
    expect(summary.issues).toEqual([]);
    expect(summary.freshness.state).toBe("fresh");
    expect(summary.supporting).toContain("最近备份");
    expect(summary.supporting).toContain("证书 88 天后到期");
    expect(summary.supporting).toContain("磁盘 63.4%");
    expect(summary.empty).toBe(false);
  });

  it("有主机提示时结论是「有 N 项需要关注」，逐条保留服务端原文", () => {
    const status = makeOpsStatus(
      {
        warnings: [
          "最近一次备份失败：请检查 OSS 上传与远端校验日志",
          "已有一键操作在排队：请等待完成",
        ],
      },
      NOW,
    );
    const summary = opsHealthSummary(status, NOW);
    expect(summary.tone).toBe("warn");
    expect(summary.title).toBe("有 2 项需要关注");
    expect(summary.issues.some((issue) => issue.message.includes("最近一次备份失败"))).toBe(true);
    expect(summary.issues.every((issue) => issue.source === "主机提示")).toBe(true);
  });

  it("关注项最多 3 条，其余以「还有 N 项」表达", () => {
    const status = makeOpsStatus(
      {
        warnings: ["告警一", "告警二", "告警三", "告警四"],
      },
      NOW,
    );
    const summary = opsHealthSummary(status, NOW);
    expect(summary.issues).toHaveLength(3);
    expect(summary.hiddenIssueCount).toBe(1);
  });

  it("快照过期/可能过期是一等状态，优先级高于主机提示", () => {
    const stale = opsHealthSummary(statusAt(-40 * MINUTE), NOW);
    expect(stale.tone).toBe("warn");
    expect(stale.title).toBe("状态可能已过期");
    expect(stale.freshness.detail).not.toBeNull();

    const expired = opsHealthSummary(statusAt(-2 * HOUR), NOW);
    expect(expired.tone).toBe("danger");
    expect(expired.title).toBe("状态已过期");

    const skew = opsHealthSummary(statusAt(30 * MINUTE), NOW);
    expect(skew.title).toBe("本机时间异常");
  });

  it("全部段缺失时为「无法确认系统状态」（灰），不显示正常", () => {
    const summary = opsHealthSummary(makeEmptyOpsStatus(), NOW);
    expect(summary.empty).toBe(true);
    expect(summary.tone).toBe("muted");
    expect(summary.title).toBe("无法确认系统状态");
    expect(summary.issues.some((issue) => issue.source === "缺失区块")).toBe(true);
  });

  it("部分区块缺失时为「部分状态不可用」，缺失区块进入关注项", () => {
    const base = makeOpsStatus({}, NOW);
    const status = makeOpsStatus(
      {
        generatedAt: base.generatedAt,
        certificate: null,
        actions: null,
      },
      NOW,
    );
    const summary = opsHealthSummary(status, NOW);
    expect(summary.tone).toBe("warn");
    expect(summary.title).toBe("部分状态不可用");
    expect(opsMissingText(status)).toContain("证书");
    expect(opsMissingText(status)).toContain("最近活动");
  });

  it("支撑摘要跳过缺失段，不显示 0", () => {
    const status = makeOpsStatus(
      {
        generatedAt: new Date(NOW).toISOString(),
        backup: null,
        certificate: null,
        system: null,
      },
      NOW,
    );
    const facts = opsSupportingFacts(status, NOW);
    expect(facts).toContain("备份状态缺失");
    expect(facts).toContain("证书未采集");
    expect(facts).toContain("磁盘未采集");
    expect(facts).not.toContain("0");
  });
});

describe("M1 数据恢复卡", () => {
  it("正常：备份成功 + 校验通过 + 近期演练才显示「可恢复」；指标含恢复点，脚注含 RPO/保留/下次备份", () => {
    const status = makeOpsStatus({}, NOW);
    const card = opsBackupCard(status.backup, status.system, NOW);
    expect(card.tone).toBe("ok");
    expect(card.statusLabel).toBe("可恢复");
    expect(card.headline).toContain("已校验");
    expect(card.headline).toContain("已演练");
    expect(card.metrics.map((metric) => metric.label)).toEqual(["备份内容", "校验", "演练", "恢复点"]);
    expect(card.footnote).toContain("RPO 24 小时");
    expect(card.footnote).toContain("保留 30 天");
    expect(card.footnote).toContain("下次自动备份");
    expect(card.actions).toEqual(["backup", "verify"]);
  });

  it("校验失败压过旧的成功校验：不允许显示「可恢复」，给失败原因与下一步", () => {
    const base = makeOpsStatus({}, NOW);
    const backup = {
      ...base.backup!,
      lastVerifyFailure: {
        at: new Date(NOW - 30 * MINUTE).toISOString(),
        message: "远端对象缺失 2 个",
        remoteDir: null,
      },
    };
    const card = opsBackupCard(backup, base.system, NOW);
    expect(card.statusLabel).toBe("校验失败");
    expect(card.tone).toBe("danger");
    expect(card.footnote).toContain("校验失败");
    expect(card.footnote).toContain("远端对象缺失");
  });

  it("演练失败时不得显示「可恢复」，结论降级为演练失败", () => {
    const base = makeOpsStatus({}, NOW);
    const backup = {
      ...base.backup!,
      lastDrill: {
        ...base.backup!.lastDrill!,
        status: "failed" as const,
        rtoSeconds: null,
        message: "隔离实例恢复超时",
      },
    };
    const card = opsBackupCard(backup, base.system, NOW);
    expect(card.statusLabel).toBe("演练失败");
    expect(card.tone).toBe("danger");
    expect(card.footnote).toContain("隔离实例恢复超时");
  });

  it("只有最近备份失败记录时也降级：以 lastFailure.message 为准", () => {
    const base = makeOpsStatus({}, NOW);
    const backup = {
      ...base.backup!,
      lastBackup: { ...base.backup!.lastBackup!, status: "failed" as const },
      lastFailure: {
        at: new Date(NOW - 5 * HOUR).toISOString(),
        message: "OSS 上传失败（连接超时）",
      },
    };
    const card = opsBackupCard(backup, base.system, NOW);
    expect(card.tone).toBe("danger");
    expect(card.footnote).toContain("OSS 上传失败");
  });

  it("备份失败：红色 + 失败原因直接出现在脚注，校验/演练仍可读", () => {
    const base = makeOpsStatus({}, NOW);
    const backup = {
      ...base.backup!,
      lastBackup: { ...base.backup!.lastBackup!, status: "failed" as const, error: "OSS 上传失败" },
    };
    const card = opsBackupCard(backup, base.system, NOW);
    expect(card.tone).toBe("danger");
    expect(card.statusLabel).toBe("备份失败");
    expect(card.footnote).toContain("OSS 上传失败");
  });

  it("无备份记录时只保留「立即备份」动作，不显示校验", () => {
    const base = makeOpsStatus({}, NOW);
    const backup = { ...base.backup!, lastBackup: null };
    const card = opsBackupCard(backup, base.system, NOW);
    expect(card.headline).toBe("尚无备份记录");
    expect(card.actions).toEqual(["backup"]);
  });

  it("本地隔离归档（开发口径）不冒充 OSS：脚注标注口径偏差", () => {
    const base = makeOpsStatus({}, NOW);
    const backup = {
      ...base.backup!,
      lastBackup: { ...base.backup!.lastBackup!, remoteDir: null, verified: true },
      authority: "local-archive-deviation" as const,
      retention: { days: 0 },
    };
    const card = opsBackupCard(backup, base.system, NOW);
    expect(card.footnote).toContain("本地隔离归档");
    expect(card.footnote).not.toContain("OSS 远端备份");
    expect(card.footnote).toContain("保留策略未提供");
  });

  it("备份段缺失：不给 0/绿，给出原因与诊断", () => {
    const card = opsBackupCard(null, null, NOW);
    expect(card.unavailable).toContain("ops status --json");
    expect(card.metrics).toEqual([]);
    expect(card.actions).toEqual([]);
  });
});

describe("M2 站点与发布卡", () => {
  it("正常：当前站点版本 + 上次部署/回滚点/证书指标 + CDN 脚注", () => {
    const status = makeOpsStatus({}, NOW);
    const card = opsSiteCard(status.releases, status.certificate, status.system, NOW);
    expect(card.headline).toContain("prod-20261123T0715Z");
    expect(card.metrics.map((metric) => metric.label)).toEqual(["上次部署", "回滚点", "证书", "部署历史"]);
    expect(card.metrics[0]?.value).toContain("成功");
    expect(card.metrics[1]?.value).toBe("上一版可用");
    expect(card.metrics[2]?.value).toContain("88 天后到期");
    expect(card.footnote).toContain("CDN");
    expect(card.tone).toBe("ok");
    expect(card.actions).toEqual([]);
  });

  it("证书临期时出现证书续期动作（不出现清理动作）", () => {
    const status = makeOpsStatus({}, NOW);
    const certificate = { ...status.certificate!, status: "warning" as const, daysLeft: 11 };
    const card = opsSiteCard(status.releases, certificate, status.system, NOW);
    expect(card.tone).toBe("warn");
    expect(card.actions).toContain("cert-renew");
  });

  it("证书未知时给原因口径，不自动建议续期（灰/黄，不红）", () => {
    const status = makeOpsStatus({}, NOW);
    const certificate = {
      ...status.certificate!,
      status: "unknown" as const,
      daysLeft: null,
      notAfter: null,
      message: null,
      mode: null,
    };
    const card = opsSiteCard(status.releases, certificate, status.system, NOW);
    expect(card.metrics[2]?.value).toContain("原因未提供");
    expect(card.actions).not.toContain("cert-renew");
    expect(opsCertificateStatusLabel(certificate.status)).toBe("未知");
  });

  it("证书未知但主机给出 message/mode 时展示原因，不吞掉主机事实", () => {
    const status = makeOpsStatus({}, NOW);
    const certificate = {
      ...status.certificate!,
      status: "unknown" as const,
      daysLeft: null,
      notAfter: null,
      message: "本地未找到 CDN 证书文件",
      mode: "internal-ca" as const,
    };
    const card = opsSiteCard(status.releases, certificate, status.system, NOW);
    expect(card.metrics[2]?.value).toContain("本地未找到 CDN 证书文件");
    expect(card.footnote).toContain("未启用 CDN");
  });

  it("证书未启用 CDN 时展示未启用，不进入未知关注项", () => {
    const base = makeOpsStatus({}, NOW);
    const status = makeOpsStatus(
      {
        certificate: {
          ...base.certificate!,
          status: "not-enabled",
          notAfter: null,
          daysLeft: null,
          message: "dev 未启用 CDN；入口证书由宿主 Caddy 承载",
          mode: "internal-ca",
        },
      },
      NOW,
    );
    const card = opsSiteCard(status.releases, status.certificate, status.system, NOW);
    expect(card.metrics[2]?.value).toBe("未启用 CDN");
    expect(card.footnote).toContain("未启用 CDN");
    expect(card.footnote).not.toContain("未知");
    expect(card.actions).not.toContain("cert-renew");
    const summary = opsHealthSummary(status, NOW);
    expect(summary.issues.some((issue) => issue.id === "certificate")).toBe(false);
    expect(opsSupportingFacts(status, NOW)).not.toContain("证书状态未知");
  });

  it("部署失败时模块为异常，并在上次部署指标与脚注体现失败原因", () => {
    const status = makeOpsStatus({}, NOW);
    const system = {
      ...status.system!,
      deploy: {
        sha: "8f3c2a1b9d4e5f60718293a4b5c6d7e8f90a1b2c",
        tag: "prod-8f3c2a1b9d4e",
        result: "failed" as const,
        at: new Date(NOW - 60 * 60_000).toISOString(),
        failureReason: "迁移 0026 失败",
      },
    };
    const card = opsSiteCard(status.releases, status.certificate, system, NOW);
    expect(card.tone).toBe("danger");
    expect(card.metrics[0]?.value).toContain("失败");
    expect(card.footnote).toContain("迁移 0026 失败");
  });

  it("部署结果未知时模块不得显示正常（灰/黄）", () => {
    const status = makeOpsStatus({}, NOW);
    const system = {
      ...status.system!,
      deploy: {
        sha: null,
        tag: "prod-8f3c2a1b9d4e",
        result: "unknown" as const,
        at: null,
        failureReason: null,
      },
    };
    const card = opsSiteCard(status.releases, status.certificate, system, NOW);
    expect(card.tone).toBe("warn");
    expect(card.metrics[0]?.value).toContain("未知");
  });

  it("部署历史未采集时明确说明，不显示「上次部署成功」", () => {
    const status = makeOpsStatus({}, NOW);
    const { deployHistory: _history, ...systemRest } = status.system!;
    const system = { ...systemRest, ci: null, deploy: null };
    const card = opsSiteCard(status.releases, status.certificate, system, NOW);
    expect(card.metrics[0]?.value).toBe("部署历史未采集");
    expect(card.footnote).toContain("部署历史未采集");
  });

  it("站点段缺失：不可用说明 + 无动作", () => {
    const card = opsSiteCard(null, null, null, NOW);
    expect(card.unavailable).toContain("releases.json");
    expect(card.actions).toEqual([]);
  });
});

describe("M3 主机与计划横带", () => {
  it("正常：磁盘百分比/剩余、计划任务 4/4、下次备份与校验", () => {
    const status = makeOpsStatus({}, NOW);
    const strip = opsHostStrip(status.system, NOW);
    expect(strip.available).toBe(true);
    expect(strip.diskPercent).toBe(63.4);
    expect(strip.diskText).toContain("63.4%");
    expect(strip.timersText).toBe("4/4 正常");
    expect(strip.nextText).toContain("备份");
    expect(strip.nextText).toContain("校验");
    expect(strip.alert).toBeNull();
    expect(strip.diskTone).toBe("ok");
    expect(strip.servicesText).toBe("4/4 正常");
    expect(strip.servicesTone).toBe("ok");
    expect(strip.doctorText).toContain("自检通过");
  });

  it("磁盘高压/定时器停用给人话提醒", () => {
    const status = makeOpsStatus({}, NOW);
    const system = {
      ...status.system!,
      diskUsedPercent: 92.4,
      timers: status.system!.timers.map((timer, index) => ({ ...timer, active: index !== 2 })),
    };
    const strip = opsHostStrip(system, NOW);
    expect(strip.diskTone).toBe("danger");
    expect(strip.alert).toContain("磁盘空间紧张");
    expect(strip.alert).toContain("计划任务未启用");
    expect(strip.timersText).toBe("3/4 正常");
  });

  it("主机段缺失：明确不可用，不显示 0%", () => {
    const strip = opsHostStrip(null, NOW);
    expect(strip.available).toBe(false);
    expect(strip.diskText).toBe("磁盘状态不可用");
    expect(strip.alert).toContain("ops status --json");
  });
});

describe("M0 关键事实未知与失败（未知不等于正常）", () => {
  it("证书未知时不得显示「系统运行正常」，关注项给原因与下一步", () => {
    const status = makeOpsStatus(
      {
        certificate: {
          domain: "cdn.abcde.example.invalid",
          status: "unknown",
          notAfter: null,
          daysLeft: null,
          lastCheckedAt: new Date(NOW - 10 * MINUTE).toISOString(),
          message: null,
          mode: null,
        },
      },
      NOW,
    );
    const summary = opsHealthSummary(status, NOW);
    expect(summary.tone).toBe("warn");
    expect(summary.title).not.toBe("系统运行正常");
    expect(summary.title).toBe("部分关键状态未知");
    const certIssue = summary.issues.find((issue) => issue.id === "certificate");
    expect(certIssue?.message).toContain("证书状态未知");
    expect(certIssue?.hint).toBeTruthy();
  });

  it("部署结果未知时不得显示正常", () => {
    const status = makeOpsStatus(
      {
        system: {
          ...makeOpsStatus({}, NOW).system!,
          deploy: {
            sha: null,
            tag: "prod-8f3c2a1b9d4e",
            result: "unknown",
            at: null,
            failureReason: null,
          },
        },
      },
      NOW,
    );
    const summary = opsHealthSummary(status, NOW);
    expect(summary.title).not.toBe("系统运行正常");
    expect(summary.issues.some((issue) => issue.id === "deploy-unknown")).toBe(true);
  });

  it("服务异常/维护态/自检失败都进入关注项并影响结论", () => {
    const base = makeOpsStatus({}, NOW);
    const status = makeOpsStatus(
      {
        system: {
          ...base.system!,
          services: base.system!.services!.map((service) =>
            service.name === "worker" ? { ...service, status: "failed" as const, message: "容器未运行" } : service,
          ),
          maintenance: {
            active: true,
            since: new Date(NOW - 15 * MINUTE).toISOString(),
            reason: "数据库恢复演练",
          },
          doctor: {
            status: "failed",
            checkedAt: new Date(NOW - 10 * MINUTE).toISOString(),
            failingChecks: 2,
            message: "postgres 健康检查失败",
          },
        },
      },
      NOW,
    );
    const summary = opsHealthSummary(status, NOW);
    expect(summary.tone).toBe("danger");
    expect(summary.title).toContain("需要立即处理");
    expect(summary.issues.some((issue) => issue.id === "services-failed")).toBe(true);
    expect(summary.issues.some((issue) => issue.id === "maintenance")).toBe(true);
    const banner = opsMaintenanceBanner(status);
    expect(banner?.title).toBe("系统处于维护态");
    expect(banner?.caption).toContain("maintenance resume");
  });
});

describe("primary 动作选择", () => {
  it("备份失败优先「立即备份」；校验失败优先「校验备份」", () => {
    const base = makeOpsStatus({}, NOW);
    const backupFailed = makeOpsStatus(
      {
        backup: {
          ...base.backup!,
          lastBackup: { ...base.backup!.lastBackup!, status: "failed" },
          lastFailure: { at: new Date(NOW - 60_000).toISOString(), message: "上传失败" },
        },
      },
      NOW,
    );
    expect(opsPrimaryActionModel(backupFailed, true, NOW).action).toBe("backup");
    const verifyFailed = makeOpsStatus(
      {
        backup: {
          ...base.backup!,
          lastVerifyFailure: {
            at: new Date(NOW - 60_000).toISOString(),
            message: "对象缺失",
            remoteDir: null,
          },
        },
      },
      NOW,
    );
    expect(opsPrimaryActionModel(verifyFailed, true, NOW).action).toBe("verify");
  });

  it("证书临期优先于备份；非 owner 没有 primary", () => {
    const status = makeOpsStatus(
      {
        certificate: {
          domain: "cdn.abcde.example.invalid",
          status: "warning",
          notAfter: new Date(NOW + 7 * 86_400_000).toISOString(),
          daysLeft: 7,
          lastCheckedAt: new Date(NOW - 10 * MINUTE).toISOString(),
          message: null,
          mode: "acme",
        },
      },
      NOW,
    );
    expect(opsPrimaryActionModel(status, true, NOW).action).toBe("cert-renew");
    expect(opsPrimaryActionModel(status, false, NOW).action).toBeNull();
  });
});
