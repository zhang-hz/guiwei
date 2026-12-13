/**
 * 运维中心测试夹具（仅测试使用，不进入生产代码路径）。
 *
 * 职责：用共享 Zod 契约构造经过校验的状态/动作对象，供模型、视图与详情面测试复用；
 * 时间字段相对"当前时刻"生成，避免相对时间断言随真实日期漂移。
 *
 * 边界：不在生产视图里 import；不包含主机路径、bucket 前缀或密钥。
 */
import {
  AdminOpsAction,
  AdminOpsStatus,
  type AdminOpsAction as AdminOpsActionDTO,
  type AdminOpsStatus as AdminOpsStatusDTO,
} from "@guiwei/shared";

/** 备份 SHA（64 位小写十六进制）。 */
export const OPS_TEST_SHA =
  "9b687b72a1c4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e";

/** 历史版本 SHA。 */
export const OPS_TEST_RELEASE_SHA =
  "1f2e3d4c5b6a798807162534435261708192a3b4c5d6e7f8091a2b3c4d5e6f70";

/** 部署提交 SHA（40 位）。 */
export const OPS_TEST_CI_SHA = "8f3c2a1b9d4e5f60718293a4b5c6d7e8f90a1b2c";

/** 操作请求 id（合法 UUID 形态）。 */
export const OPS_TEST_REQUEST_ID = "11111111-1111-4111-8111-111111111111";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/**
 * 生成一条完整运维状态。
 *
 * @param overrides 顶层/嵌套覆盖字段（按契约解析前合并）。
 * @param nowMs 相对时间基准（默认当前时间）。
 */
export function makeOpsStatus(
  overrides: Partial<AdminOpsStatusDTO> = {},
  nowMs = Date.now(),
): AdminOpsStatusDTO {
  const iso = (offsetMs: number) => new Date(nowMs + offsetMs).toISOString();
  return AdminOpsStatus.parse({
    generatedAt: iso(-2 * MINUTE),
    backup: {
      lastBackup: {
        at: iso(-2 * HOUR),
        status: "ok",
        label: "scheduled",
        remoteDir: "oss://example-backup/example-prod/backups/20261124T033000Z-scheduled",
        dbSha256: OPS_TEST_SHA,
        dbBytes: 2_411_724,
        mediaFiles: 255,
        mediaBytes: 1_083_647_232,
        ossObjects: 7,
        ossBytes: 1_086_058_956,
        verified: true,
      },
      lastVerify: {
        at: iso(-2 * DAY),
        status: "ok",
        objects: 7,
        actualObjects: 7,
        remoteDir: "oss://example-backup/example-prod/backups/20261124T033000Z-scheduled",
      },
      lastDrill: {
        at: iso(-30 * DAY),
        status: "ok",
        rtoSeconds: 186,
        thawSeconds: 61,
        counts: { schema_migrations: 18, clay_models: 29, families: 2 },
      },
      lastVerifyFailure: null,
      lastFailure: null,
      lastRestore: {
        at: iso(-30 * DAY),
        status: "ok",
        backupId: "20261124T033000Z-scheduled",
        rtoSeconds: 186,
        message: null,
      },
      authority: "oss",
      history: [
        {
          backupId: "20261124T033000Z-scheduled",
          at: iso(-2 * HOUR),
          status: "ok",
          remoteDir: "oss://example-backup/example-prod/backups/20261124T033000Z-scheduled",
          dbBytes: 2_411_724,
          mediaFiles: 255,
          verified: true,
        },
        {
          backupId: "20261123T033000Z-scheduled",
          at: iso(-26 * HOUR),
          status: "ok",
          remoteDir: "oss://example-backup/example-prod/backups/20261123T033000Z-scheduled",
          dbBytes: 2_398_112,
          mediaFiles: 251,
          verified: true,
        },
      ],
      retention: { days: 30, keep: 30 },
      rpoHours: 24,
    },
    releases: {
      current: "prod-20261123T0715Z",
      previous: "prod-20261122T1820Z",
      cdnBase: "https://cdn.abcde.example.invalid/",
      updatedAt: iso(-2 * DAY),
      retention: { releases: 5, days: 14 },
      items: [
        {
          version: "prod-20261123T0715Z",
          createdAt: iso(-2 * DAY),
          indexSha256: OPS_TEST_SHA,
          fileCount: 214,
          bytes: 18_874_368,
          cdnBase: "https://cdn.abcde.example.invalid/",
          current: true,
        },
        {
          version: "prod-20261122T1820Z",
          createdAt: iso(-3 * DAY),
          indexSha256: OPS_TEST_RELEASE_SHA,
          fileCount: 211,
          bytes: 18_612_992,
          cdnBase: "https://cdn.abcde.example.invalid/",
          current: false,
        },
      ],
    },
    certificate: {
      domain: "cdn.abcde.example.invalid",
      status: "ok",
      notAfter: iso(88 * DAY),
      daysLeft: 88,
      lastCheckedAt: iso(-10 * MINUTE),
      message: "CDN 证书由 ACME 自动续期",
      mode: "acme",
    },
    system: {
      diskUsedPercent: 63.4,
      diskAvailableBytes: 28_000_000_000,
      timers: [
        { unit: "example-prod-backup.timer", nextRun: iso(15 * HOUR), active: true },
        { unit: "example-prod-backup-verify.timer", nextRun: iso(2 * DAY), active: true },
        { unit: "example-prod-ops-status.timer", nextRun: iso(3 * MINUTE), active: true },
        { unit: "example-prod-ops-doctor.timer", nextRun: iso(20 * HOUR), active: true },
      ],
      ci: { lastSha: OPS_TEST_CI_SHA, lastResult: "success", at: iso(-2 * DAY), tag: "prod-8f3c2a1b9d4e" },
      deploy: {
        sha: OPS_TEST_CI_SHA,
        tag: "prod-8f3c2a1b9d4e",
        result: "success",
        at: iso(-2 * DAY),
        failureReason: null,
      },
      deployHistory: [
        {
          tag: "prod-8f3c2a1b9d4e",
          sha: OPS_TEST_CI_SHA,
          result: "success",
          at: iso(-2 * DAY),
          failureReason: null,
        },
        {
          tag: "prod-1a2b3c4d5e6f",
          sha: "1a2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c4d",
          result: "success",
          at: iso(-5 * DAY),
          failureReason: null,
        },
      ],
      services: [
        { name: "postgres", status: "ok", message: null, checkedAt: iso(-10 * MINUTE) },
        { name: "api", status: "ok", message: null, checkedAt: iso(-10 * MINUTE) },
        { name: "worker", status: "ok", message: null, checkedAt: iso(-10 * MINUTE) },
        { name: "renderer", status: "ok", message: null, checkedAt: iso(-10 * MINUTE) },
      ],
      maintenance: { active: false, since: null, reason: null },
      doctor: { status: "ok", checkedAt: iso(-10 * MINUTE), failingChecks: 0, message: null },
      cdn: { enabled: true, status: "ok", checkedAt: iso(-10 * MINUTE), message: null },
    },
    actions: {
      pending: 0,
      running: [],
      recent: [],
    },
    warnings: [],
    ...overrides,
  });
}

/** 状态文件缺失（全部业务段为 null）。 */
export function makeEmptyOpsStatus(): AdminOpsStatusDTO {
  return AdminOpsStatus.parse({
    generatedAt: new Date().toISOString(),
    backup: null,
    releases: null,
    certificate: null,
    system: null,
    actions: null,
    warnings: ["运维状态文件缺失：无法确认备份/发布/证书/系统状态"],
  });
}

/** 生成一条一键操作状态。 */
export function makeOpsAction(overrides: Partial<AdminOpsActionDTO> = {}): AdminOpsActionDTO {
  return AdminOpsAction.parse({
    requestId: OPS_TEST_REQUEST_ID,
    action: "backup",
    status: "queued",
    requestedAt: new Date().toISOString(),
    startedAt: null,
    finishedAt: null,
    message: null,
    exitCode: null,
    ...overrides,
  });
}
