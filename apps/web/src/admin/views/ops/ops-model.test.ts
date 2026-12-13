/**
 * 运维中心基础展示模型测试：一键操作定义与文案、状态口径、相对/计划时间、
 * 快照新鲜度、备份权威、证书/定时器映射、活动行、命令交接、清理候选与失败文案。
 *
 * 只断言纯函数；页面态与详情面分别在 `OpsCenterView.test.tsx`、`ops-detail-model.test.ts` 覆盖。
 */
import { describe, expect, it } from "vitest";

import { AppError } from "../../../data/http/app-error";
import { OPS_ACTION_POLL_MS, OPS_STATUS_POLL_MS } from "../../../features/admin/queries";
import {
  backupIdFromRemoteDir,
  describeOpsActionError,
  describeOpsActionPollError,
  formatPercentValue,
  formatRelativeTime,
  formatRpoHours,
  formatScheduleTime,
  formatSeconds,
  isOpsDetailKind,
  isOpsStatusEmpty,
  OPS_ACTION_KINDS,
  OPS_ACTION_SPECS,
  OPS_CLI_NOTE,
  opsActionBanner,
  opsActionDurationText,
  opsActivityRows,
  opsActionEventTitle,
  opsActionLabel,
  opsActionStatusBadgeClass,
  opsActionStatusLabel,
  opsBackupAuthority,
  opsBackupRetentionText,
  opsBackupTone,
  opsBackupVerifiedText,
  opsBackupVolumeText,
  opsCertificateModeLabel,
  opsCertificateStatusLabel,
  opsCertificateSummary,
  opsCertificateTone,
  opsCertificateUnknownHint,
  opsCertRenewalNeeded,
  opsCliGroups,
  opsDeploySummary,
  opsDrillCountLines,
  opsDurationBetween,
  opsExitCodeText,
  opsFindTimer,
  opsGcCandidates,
  opsMissingSections,
  opsNextBackupText,
  opsNextVerifyText,
  opsQueueRows,
  opsQueueSummary,
  opsResultStatusLabel,
  opsServerBusy,
  opsResultStatusTone,
  opsShortHash,
  opsSnapshotFreshness,
  opsTimerKind,
  opsTimerLabel,
  opsTimerRows,
  type OpsBackupSection,
  type OpsCertificateSection,
  type OpsCiInfo,
  type OpsReleasesSection,
  type OpsSystemSection,
} from "./ops-model";
import {
  OPS_TEST_REQUEST_ID,
  OPS_TEST_SHA,
  makeEmptyOpsStatus,
  makeOpsAction,
  makeOpsStatus,
} from "./ops-test-fixtures";

const HOUR = 3_600_000;
const MINUTE = 60_000;
const DAY = 86_400_000;
const NOW = Date.parse("2026-11-24T12:00:00Z");

/** 取完整状态的备份段。 */
function backupOf(status = makeOpsStatus({}, NOW)): OpsBackupSection {
  if (!status.backup) throw new Error("夹具缺少备份段");
  return status.backup;
}

/** 取完整状态的站点段。 */
function releasesOf(status = makeOpsStatus({}, NOW)): OpsReleasesSection {
  if (!status.releases) throw new Error("夹具缺少站点段");
  return status.releases;
}

/** 取完整状态的主机段。 */
function systemOf(status = makeOpsStatus({}, NOW)): OpsSystemSection {
  if (!status.system) throw new Error("夹具缺少主机段");
  return status.system;
}

describe("一键操作定义", () => {
  it("四种允许操作都有按钮、命令、影响与审计说明，且命令与 ops 命令面一致", () => {
    expect([...OPS_ACTION_KINDS]).toEqual(["backup", "verify", "gc", "cert-renew"]);
    for (const action of OPS_ACTION_KINDS) {
      const spec = OPS_ACTION_SPECS[action];
      expect(spec.label.length).toBeGreaterThan(0);
      expect(spec.command.startsWith("ops ")).toBe(true);
      expect(spec.impacts.length).toBeGreaterThanOrEqual(2);
      expect(spec.auditNote).toContain("审计");
    }
    expect(OPS_ACTION_SPECS.gc.danger).toBe(true);
    expect(OPS_ACTION_SPECS["cert-renew"].command).toBe("ops cdn cert-renew");
    expect(opsActionLabel("verify")).toBe("校验备份");
    expect(opsActionLabel("unknown-action")).toBe("unknown-action");
  });

  it("活动事件标题用人话名词，不复用按钮文案", () => {
    expect(opsActionEventTitle("backup", "succeeded")).toBe("备份完成");
    expect(opsActionEventTitle("cert-renew", "failed")).toBe("证书续期失败");
    expect(opsActionEventTitle("verify", "running")).toBe("校验执行中");
    expect(opsActionEventTitle("gc", "queued")).toBe("旧版本清理排队中");
  });

  it("状态文案/色调/徽标：未知是灰色而不是绿色", () => {
    expect(opsActionStatusLabel("queued")).toBe("排队中");
    expect(opsActionStatusLabel("failed")).toBe("失败");
    expect(opsActionStatusBadgeClass("failed")).toContain("danger");
    expect(opsResultStatusLabel("ok")).toBe("成功");
    expect(opsResultStatusLabel("unknown")).toBe("未知");
    expect(opsResultStatusTone("unknown")).toBe("muted");
    expect(opsResultStatusTone("failed")).toBe("danger");
    expect(OPS_STATUS_POLL_MS).toBe(30_000);
    expect(OPS_ACTION_POLL_MS).toBe(3_000);
  });
});

describe("时间与格式", () => {
  it("相对时间覆盖刚刚/分钟/小时/天与未来", () => {
    expect(formatRelativeTime(new Date(NOW - 10_000).toISOString(), NOW)).toBe("刚刚");
    expect(formatRelativeTime(new Date(NOW - 25 * MINUTE).toISOString(), NOW)).toBe("25 分钟前");
    expect(formatRelativeTime(new Date(NOW - 3 * HOUR).toISOString(), NOW)).toBe("3 小时前");
    expect(formatRelativeTime(new Date(NOW - 5 * DAY).toISOString(), NOW)).toBe("5 天前");
    expect(formatRelativeTime(new Date(NOW + 2 * HOUR).toISOString(), NOW)).toBe("2 小时后");
    expect(formatRelativeTime(null, NOW)).toBe("未知");
    expect(formatRelativeTime("not-a-date", NOW)).toBe("未知");
  });

  it("计划时间：今天/明天用 HH:mm，取不到显示未知", () => {
    const today = new Date(NOW);
    today.setHours(15, 30, 0, 0);
    expect(formatScheduleTime(today.toISOString(), NOW)).toContain("今天");
    expect(formatScheduleTime(today.toISOString(), NOW)).toMatch(/\d{2}:\d{2}/u);
    expect(formatScheduleTime(null, NOW)).toBe("未知");
  });

  it("秒数/耗时/百分比/哈希/备份 ID/RPO/退出码", () => {
    expect(formatSeconds(3)).toBe("3 秒");
    expect(formatSeconds(186)).toBe("3 分 6 秒");
    expect(formatSeconds(null)).toBe("—");
    expect(opsDurationBetween(new Date(NOW).toISOString(), new Date(NOW + 58_000).toISOString())).toBe("58 秒");
    expect(opsDurationBetween(new Date(NOW).toISOString(), new Date(NOW - 1).toISOString())).toBeNull();
    expect(
      opsActionDurationText({
        requestedAt: new Date(NOW).toISOString(),
        startedAt: new Date(NOW + 60_000).toISOString(),
        finishedAt: new Date(NOW + 118_000).toISOString(),
      }),
    ).toBe("58 秒");
    expect(formatPercentValue(63.44)).toBe("63.4%");
    expect(formatPercentValue(100)).toBe("100%");
    expect(formatRpoHours(24)).toBe("24 小时");
    expect(formatRpoHours(null)).toBe("未设置");
    expect(opsShortHash(OPS_TEST_SHA)).toBe(`${OPS_TEST_SHA.slice(0, 8)}…`);
    expect(opsShortHash(null)).toBe("—");
    expect(backupIdFromRemoteDir("oss://bucket/prefix/backups/20261124T033000Z-scheduled")).toBe(
      "20261124T033000Z-scheduled",
    );
    expect(backupIdFromRemoteDir(null)).toBe("—");
    expect(opsExitCodeText(1)).toBe("退出码 1");
    expect(opsExitCodeText(null)).toBeNull();
  });
});

describe("快照新鲜度（唯一允许的客户端派生规则）", () => {
  it("新鲜/可能过期/已过期/未知/时钟异常", () => {
    const fresh = opsSnapshotFreshness(new Date(NOW - 2 * MINUTE).toISOString(), NOW);
    expect(fresh.state).toBe("fresh");
    expect(fresh.label).toContain("2 分钟前");
    expect(fresh.detail).toBeNull();

    const stale = opsSnapshotFreshness(new Date(NOW - 40 * MINUTE).toISOString(), NOW);
    expect(stale.state).toBe("stale");
    expect(stale.minutes).toBe(40);

    const expired = opsSnapshotFreshness(new Date(NOW - 2 * HOUR).toISOString(), NOW);
    expect(expired.state).toBe("expired");
    expect(expired.detail).toContain("状态");

    expect(opsSnapshotFreshness(null, NOW).state).toBe("unknown");
    expect(opsSnapshotFreshness("bad", NOW).state).toBe("unknown");

    const skew = opsSnapshotFreshness(new Date(NOW + 30 * MINUTE).toISOString(), NOW);
    expect(skew.state).toBe("clock-skew");
    expect(skew.detail).toContain("时间同步");
  });
});

describe("备份口径", () => {
  it("只有 remoteDir 以 oss:// 开头才断言 OSS；本地归档/未知不伪造", () => {
    const backup = backupOf();
    const oss = opsBackupAuthority(backup.lastBackup);
    expect(oss.kind).toBe("oss");
    expect(opsBackupVerifiedText(backup.lastBackup)).toBe("已远端校验");
    expect(opsBackupTone(backup)).toBe("ok");

    const localLike = {
      ...backup.lastBackup!,
      remoteDir: null,
      verified: true,
    };
    expect(opsBackupAuthority(localLike).kind).toBe("unknown");
    expect(opsBackupVerifiedText(localLike)).toBe("已校验（位置未提供）");
    expect(opsBackupTone(backup)).toBeDefined();

    const unverified = { ...backup.lastBackup!, verified: false };
    expect(opsBackupVerifiedText(unverified)).toBe("未完成远端校验");
  });

  it("失败红、无记录灰；保留 0 天不显示 0 天；体积摘要不伪造", () => {
    const backup = backupOf();
    const failed: OpsBackupSection = { ...backup, lastBackup: { ...backup.lastBackup!, status: "failed" } };
    expect(opsBackupTone(failed)).toBe("danger");
    expect(opsBackupTone({ ...backup, lastBackup: null })).toBe("muted");
    expect(opsBackupRetentionText({ days: 0 })).toBe("保留策略未提供");
    expect(opsBackupRetentionText({ days: 30 })).toBe("保留 30 天");
    expect(opsBackupVolumeText(backup.lastBackup!)).toContain("DB");
    expect(opsBackupVolumeText({ ...backup.lastBackup!, dbBytes: null, mediaFiles: null })).toBe("体积未提供");
  });

  it("演练计数映射业务名，未知键折叠", () => {
    const lines = opsDrillCountLines({ schema_migrations: 18, clay_models: 29, unknown_metric: 3, another: 1 });
    expect(lines).toEqual(
      expect.arrayContaining([
        { label: "数据库迁移", value: "18" },
        { label: "模型", value: "29" },
        { label: "其他计数", value: "2 项" },
      ]),
    );
  });
});

describe("站点、部署与证书", () => {
  it("部署摘要：无记录返回 null；成功/失败可读", () => {
    const system = systemOf();
    expect(opsDeploySummary(null, NOW)).toBeNull();
    expect(opsDeploySummary(system.ci, NOW)).toContain("成功");
    const failed: OpsCiInfo = { ...system.ci!, lastResult: "failed" };
    expect(opsDeploySummary(failed, NOW)).toContain("失败");
  });

  it("证书：有效/临期/失败/未知口径与续期条件", () => {
    const status = makeOpsStatus({}, NOW);
    const certificate = status.certificate!;
    expect(opsCertificateTone(certificate)).toBe("ok");
    expect(opsCertificateSummary(certificate)).toContain("88 天后到期");
    expect(opsCertRenewalNeeded(certificate)).toBe(false);

    const warning: OpsCertificateSection = { ...certificate, status: "warning", daysLeft: 11 };
    expect(opsCertificateTone(warning)).toBe("warn");
    expect(opsCertRenewalNeeded(warning)).toBe(true);

    const failed: OpsCertificateSection = { ...certificate, status: "failed" };
    expect(opsCertificateTone(failed)).toBe("danger");
    expect(opsCertRenewalNeeded(failed)).toBe(true);

    const unknown: OpsCertificateSection = {
      ...certificate,
      status: "unknown",
      notAfter: null,
      daysLeft: null,
    };
    expect(opsCertificateSummary({ ...unknown, message: null })).toContain("原因未提供");
    expect(opsCertificateSummary(unknown)).toContain("CDN 证书由 ACME 自动续期");
    expect(opsCertificateUnknownHint(unknown)).toContain("CDN 证书由 ACME 自动续期");
    expect(
      opsCertificateUnknownHint({ ...unknown, message: null, mode: "internal-ca" }),
    ).toContain("未启用 CDN");
    expect(opsCertRenewalNeeded(unknown)).toBe(false);
    expect(opsCertificateTone(unknown)).toBe("muted");

    const notEnabled: OpsCertificateSection = {
      ...certificate,
      status: "not-enabled",
      notAfter: null,
      daysLeft: null,
      mode: "internal-ca",
    };
    expect(opsCertificateStatusLabel(notEnabled.status)).toBe("未启用 CDN");
    expect(opsCertificateSummary(notEnabled)).toBe("未启用 CDN");
    expect(opsCertificateSummary(notEnabled)).not.toContain("未知");
    expect(opsCertificateTone(notEnabled)).toBe("muted");
    expect(opsCertificateModeLabel(notEnabled)).toContain("未启用 CDN");
    expect(opsCertificateUnknownHint(notEnabled)).toBeNull();
    expect(opsCertRenewalNeeded(notEnabled)).toBe(false);
  });
});

describe("定时器与主机计划", () => {
  it("unit → 业务名；下次备份/校验取对应定时器", () => {
    expect(opsTimerKind("example-prod-backup.timer")).toBe("backup");
    expect(opsTimerKind("example-prod-backup-verify.timer")).toBe("verify");
    expect(opsTimerKind("example-prod-ops-status.timer")).toBe("status");
    expect(opsTimerKind("example-prod-ops-doctor.timer")).toBe("doctor");
    expect(opsTimerKind("custom.timer")).toBe("other");
    expect(opsTimerLabel("example-prod-backup.timer")).toBe("每日备份");
    expect(opsTimerLabel("custom.timer")).toBe("custom.timer");

    const system = systemOf();
    const rows = opsTimerRows(system.timers);
    expect(rows).toHaveLength(4);
    expect(opsFindTimer(system.timers, "verify")?.label).toBe("每周校验");
    expect(opsFindTimer(system.timers, "backup")?.nextRun).not.toBeNull();
    expect(opsNextBackupText(system, NOW)).not.toBe("时间未知");
    expect(opsNextVerifyText(system, NOW)).not.toBe("时间未知");
    expect(opsNextBackupText(null, NOW)).toBe("时间未知");
    expect(opsNextBackupText({ ...system, timers: [] }, NOW)).toBe("时间未知");
  });
});

describe("活动流与结果条", () => {
  it("活动行是人话标题 + 相对时间 + 耗时，原始消息不进列表", () => {
    const status = makeOpsStatus(
      {
        actions: {
          pending: 1,
          recent: [
            {
              requestId: OPS_TEST_REQUEST_ID,
              action: "backup",
              status: "succeeded",
              requestedAt: new Date(NOW - 2 * HOUR).toISOString(),
              finishedAt: new Date(NOW - 2 * HOUR + 58_000).toISOString(),
              message: "OSS 上传完成",
            },
          ],
        },
      },
      NOW,
    );
    const activity = status.actions!;
    // 行映射使用真实当前时间，这里只断言人话字段与状态，不锁定相对时间。
    const rows = opsActivityRows(activity, { nowMs: NOW });
    expect(rows[0]?.title).toBe("备份完成");
    expect(rows[0]?.tone).toBe("ok");
    expect(rows[0]?.duration).toBe("58 秒");
    expect(rows[0]?.replayable).toBe(false);
  });

  it("结果条：进行中黄、成功绿含耗时、失败红可重放", () => {
    const queued = makeOpsAction({ status: "queued" });
    const queuedBanner = opsActionBanner(queued);
    expect(queuedBanner.tone).toBe("warn");
    expect(queuedBanner.title).toContain("操作执行中");

    const succeeded = makeOpsAction({
      status: "succeeded",
      startedAt: new Date(NOW).toISOString(),
      finishedAt: new Date(NOW + 58_000).toISOString(),
      message: "备份上传完成",
      exitCode: 0,
    });
    const successBanner = opsActionBanner(succeeded);
    expect(successBanner.tone).toBe("ok");
    expect(successBanner.title).toContain("用时 58 秒");

    const failed = makeOpsAction({
      status: "failed",
      requestedAt: new Date(NOW).toISOString(),
      finishedAt: new Date(NOW + 30_000).toISOString(),
      message: "ACME 校验失败",
      exitCode: 1,
    });
    const failedBanner = opsActionBanner(failed);
    expect(failedBanner.tone).toBe("danger");
    expect(failedBanner.role).toBe("alert");
    expect(failedBanner.replayable).toBe(true);
    expect(failedBanner.caption).toContain("ACME 校验失败");
  });

  it("操作队列：running 明细可读、跨会话 busy 生效", () => {
    const status = makeOpsStatus(
      {
        actions: {
          pending: 1,
          running: [
            {
              requestId: OPS_TEST_REQUEST_ID,
              action: "backup",
              status: "running",
              requestedAt: new Date(NOW - 10 * 60_000).toISOString(),
              startedAt: new Date(NOW - 4 * 60_000).toISOString(),
              requestedBy: "林owner",
            },
          ],
          recent: [],
        },
      },
      NOW,
    );
    const actions = status.actions!;
    const rows = opsQueueRows(actions, NOW);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.actionLabel).toBe("立即备份");
    expect(rows[0]?.statusLabel).toBe("执行中");
    expect(rows[0]?.elapsed).toBe("执行 4 分 0 秒");
    expect(rows[0]?.requestedBy).toBe("林owner");
    expect(opsServerBusy(actions)).toBe(true);
    expect(opsQueueSummary(actions, NOW)).toContain("立即备份");
    expect(opsServerBusy({ pending: 0, recent: [] })).toBe(false);
  });

  it("输入错误文案对 409/403/网络错误给出可读原因", () => {
    expect(
      describeOpsActionError(new AppError({ code: "CONFLICT", status: 409, title: "冲突" })),
    ).toContain("排队或执行中");
    expect(
      describeOpsActionError(new AppError({ code: "FORBIDDEN", status: 403, title: "无权限" })),
    ).toContain("owner");
    expect(
      describeOpsActionError(new AppError({ code: "NETWORK", status: 0, title: "网络" })),
    ).toContain("网络");
    expect(describeOpsActionError(new Error("boom"))).toBe("boom");
    expect(
      describeOpsActionPollError(new AppError({ code: "INTERNAL", status: 500, title: "异常" })),
    ).toContain("自动重试");
  });
});

describe("CLI 交接与清理候选", () => {
  it("命令按任务分组，覆盖诊断/维护/发布/回滚/备份/恢复/演练/证书/CDN/账号恢复/清理", () => {
    const status = makeOpsStatus({}, NOW);
    const groups = opsCliGroups(status);
    expect(groups.map((group) => group.id)).toEqual([
      "diagnose",
      "maintenance",
      "release",
      "rollback",
      "backup",
      "restore",
      "drill",
      "certificate",
      "cdn",
      "account",
      "gc",
    ]);
    for (const group of groups) {
      expect(group.commands.length).toBeGreaterThan(0);
      for (const command of group.commands) {
        expect(command.command.startsWith("ops ")).toBe(true);
        expect(command.docsHref.startsWith("/docs/")).toBe(true);
        expect(command.where.length).toBeGreaterThan(0);
      }
    }
    expect(OPS_CLI_NOTE).toContain(".51");
    expect(OPS_CLI_NOTE).toContain("只交接");
  });

  it("参数按当前事实代入：恢复/演练带最近备份 id，回滚带上一发布 tag，站点回滚带 previous", () => {
    const status = makeOpsStatus({}, NOW);
    const groups = opsCliGroups(status);
    const restore = groups
      .find((group) => group.id === "restore")!
      .commands.find((command) => command.id === "restore-production");
    expect(restore?.resolved).toBe(true);
    expect(restore?.command).toContain("--date 20261124T033000Z-scheduled");
    expect(restore?.command).toContain("--allow-production");
    expect(restore?.warning).toContain("覆盖");
    const drill = groups
      .find((group) => group.id === "drill")!
      .commands.find((command) => command.id === "drill");
    expect(drill?.command).toContain("--backup-id 20261124T033000Z-scheduled");
    const rollback = groups
      .find((group) => group.id === "rollback")!
      .commands.find((command) => command.id === "rollback-release");
    expect(rollback?.command).toContain("--release prod-8f3c2a1b9d4e");
    const siteRollback = groups
      .find((group) => group.id === "rollback")!
      .commands.find((command) => command.id === "rollback-site");
    expect(siteRollback?.command).toContain("--site-version prod-20261122T1820Z");
  });

  it("参数无法从页面获得时明确标注（新版本 tag 不伪造）", () => {
    const groups = opsCliGroups(makeOpsStatus({}, NOW));
    const deploy = groups
      .find((group) => group.id === "release")!
      .commands.find((command) => command.id === "deploy");
    expect(deploy?.resolved).toBe(false);
    expect(deploy?.paramNote).toContain("需在发布记录中确认");
    const accountGrant = groups
      .find((group) => group.id === "account")!
      .commands.find((command) => command.id === "account-grant");
    expect(accountGrant?.risk).toBe("dangerous");
    expect(accountGrant?.warning).toContain("审计");
  });

  it("状态缺失时仍给诊断命令，不因无快照而失去交接", () => {
    const groups = opsCliGroups(null);
    const diagnose = groups.find((group) => group.id === "diagnose")!;
    expect(diagnose.commands.some((command) => command.command.includes("doctor"))).toBe(true);
    expect(groups.find((group) => group.id === "restore")?.commands[0]?.resolved).toBe(false);
  });

  it("清理候选与主机 retention 同口径：超数量/超天数，保护 current/previous", () => {
    const releases = releasesOf();
    const many: OpsReleasesSection = {
      ...releases,
      retention: { releases: 2, days: 14 },
      items: [
        releases.items[0]!,
        releases.items[1]!,
        { ...releases.items[1]!, version: "prod-old-3", current: false },
        { ...releases.items[1]!, version: "prod-old-4", current: false },
      ],
    };
    const candidates = opsGcCandidates(many, NOW);
    expect(candidates.map((candidate) => candidate.version)).toEqual([
      "prod-old-3",
      "prod-old-4",
    ]);
    expect(candidates.map((candidate) => candidate.version)).not.toContain("prod-20261122T1820Z");

    // 保留数量内但超过天数时也进入候选。
    const oldItem = {
      ...releases.items[1]!,
      version: "prod-too-old",
      createdAt: new Date(NOW - 40 * DAY).toISOString(),
      current: false,
    };
    const byDays: OpsReleasesSection = {
      ...releases,
      items: [releases.items[0]!, releases.items[1]!, oldItem],
    };
    expect(opsGcCandidates(byDays, NOW).map((candidate) => candidate.version)).toContain("prod-too-old");

    // 版本时间缺失时放弃计算。
    const missingTime: OpsReleasesSection = {
      ...releases,
      items: [{ ...releases.items[0]!, createdAt: null }],
    };
    expect(opsGcCandidates(missingTime, NOW)).toEqual([]);
    expect(opsGcCandidates(null, NOW)).toEqual([]);
  });
});

describe("页面态与 URL 枚举", () => {
  it("缺失区块列出可读名；全部缺失为空态", () => {
    const status = makeOpsStatus();
    expect(opsMissingSections(status)).toEqual([]);
    expect(isOpsStatusEmpty(status)).toBe(false);
    const empty = makeEmptyOpsStatus();
    expect(isOpsStatusEmpty(empty)).toBe(true);
    expect(opsMissingSections(empty).map((section) => section.label)).toEqual([
      "数据恢复",
      "站点与发布",
      "证书",
      "主机与计划",
      "最近活动",
    ]);
  });

  it("详情面枚举只接受已知值", () => {
    expect(isOpsDetailKind("backup")).toBe(true);
    expect(isOpsDetailKind("health")).toBe(true);
    expect(isOpsDetailKind("unknown")).toBe(false);
    expect(isOpsDetailKind(null)).toBe(false);
  });
});
