/**
 * DEV 预览：运维中心状态与一键操作队列（仅 DEV）。
 *
 * 用途：`/admin/ops/center` 在没有后端时验证值班台的信息架构与交互：
 * - 状态聚合（运行结论/数据恢复/站点与发布/主机与计划/最近活动）与预览态
 *   （`?ops=normal|warn|empty|stale|local`）；
 * - 一键操作入队（POST）→ 轮询推进（queued → running → succeeded/failed）的完整交互；
 *   `?ops-action=fail` 让终态为失败，便于验证 message/exitCode 展示；
 * - 同 action 排队/执行中返回 409（与真实 host agent 的串行口径一致）。
 *
 * 夹具时间相对"当前时间"生成，保证预览/截图里快照新鲜、相对时间可读；
 * `stale` 态生成时间固定为 40 分钟前，用于验证"可能已过期"的一等状态；
 * `local` 态模拟开发环境本地隔离归档 + 内部 CA（无 OSS 权威、CDN 证书未启用）。
 *
 * 边界：夹具只用于开发预览与组件测试；不触网、不写任何真实主机状态，也不包含主机路径/密钥。
 */
import {
  AdminOpsAction,
  AdminOpsStatus,
  type AdminOpsActionRequest,
} from "@guiwei/shared";

import { AppError } from "../../http/app-error";
import type { AdminApi } from "../types";

/** 预览运维服务集合。 */
export type PreviewOpsServices = Pick<AdminApi, "opsStatus" | "opsAction" | "opsActionRequest">;

/** 运维中心状态预览态：正常 / 失败告警 / 状态缺失 / 快照过期 / 本地归档 / 队列运行 / 校验失败。 */
type PreviewOpsMode =
  | "normal"
  | "warn"
  | "empty"
  | "stale"
  | "local"
  | "queue"
  | "verify-fail";

/** 从 URL 读取预览态，便于截图与手工验证页面态。 */
function previewOpsMode(): PreviewOpsMode {
  if (typeof window === "undefined") return "normal";
  const mode = new URLSearchParams(window.location.search).get("ops");
  return mode === "warn" ||
    mode === "empty" ||
    mode === "stale" ||
    mode === "local" ||
    mode === "queue" ||
    mode === "verify-fail"
    ? mode
    : "normal";
}

/** 一键操作终态：`?ops-action=fail` 让轮询以失败结束，便于验证失败展示。 */
function previewOpsActionFails(): boolean {
  if (typeof window === "undefined") return false;
  return new URLSearchParams(window.location.search).get("ops-action") === "fail";
}

/** 分钟/小时/天 → ISO（相对当前时刻，保证预览数据可读）。 */
function isoFromNow(offsetMs: number): string {
  return new Date(Date.now() + offsetMs).toISOString();
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** 备份 SHA 夹具（64 位十六进制，满足契约）。 */
const PREVIEW_BACKUP_SHA =
  "9b687b72a1c4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e";

/** 部署提交 SHA 夹具（40 位十六进制）。 */
const PREVIEW_CI_SHA = "8f3c2a1b9d4e5f60718293a4b5c6d7e8f90a1b2c";

/** 历史版本 SHA 夹具。 */
const PREVIEW_RELEASE_SHA_2 =
  "1f2e3d4c5b6a798807162534435261708192a3b4c5d6e7f8091a2b3c4d5e6f70";
const PREVIEW_RELEASE_SHA_3 =
  "2a3b4c5d6e7f8091a2b3c4d5e6f70819a2b3c4d5e6f70819a2b3c4d5e6f70819";

/** 预览动作请求 id：契约要求 uuid 形态，用稳定序号生成合法 UUID。 */
function previewActionId(sequence: number): string {
  return `00000000-0000-4000-8000-${String(sequence).padStart(12, "0")}`;
}

/** 静态版本清单夹具：当前版本 + 两个历史版本（保留策略内，不触发清理按钮）。 */
function previewReleases() {
  return [
    {
      version: "prod-20261123T0715Z",
      createdAt: isoFromNow(-2 * DAY),
      indexSha256: PREVIEW_BACKUP_SHA,
      fileCount: 214,
      bytes: 18_874_368,
      cdnBase: "https://cdn.abcde.example.invalid/",
      current: true,
    },
    {
      version: "prod-20261122T1820Z",
      createdAt: isoFromNow(-3 * DAY),
      indexSha256: PREVIEW_RELEASE_SHA_2,
      fileCount: 211,
      bytes: 18_612_992,
      cdnBase: "https://cdn.abcde.example.invalid/",
      current: false,
    },
    {
      version: "prod-20261121T0930Z",
      createdAt: isoFromNow(-5 * DAY),
      indexSha256: PREVIEW_RELEASE_SHA_3,
      fileCount: 209,
      bytes: 18_534_400,
      cdnBase: null,
      current: false,
    },
  ];
}

/** 状态文件 actions.recent 的条目类型（从共享契约派生，避免另写一套字段）。 */
type PreviewRecentAction = NonNullable<AdminOpsStatus["actions"]>["recent"][number];

/** 历史一键操作（状态文件 actions.recent 的夹具；人话消息，无原始 CLI 输出）。 */
function previewRecentHistory(): PreviewRecentAction[] {
  return [
    {
      requestId: "11111111-1111-4111-8111-111111111111",
      action: "backup",
      status: "succeeded",
      requestedAt: isoFromNow(-2 * HOUR),
      finishedAt: isoFromNow(-2 * HOUR + 58_000),
      message: "备份上传完成并通过远端校验",
    },
    {
      requestId: "22222222-2222-4222-8222-222222222222",
      action: "verify",
      status: "succeeded",
      requestedAt: isoFromNow(-2 * DAY),
      finishedAt: isoFromNow(-2 * DAY + 12_000),
      message: "校验通过：远端清单与摘要一致",
    },
    {
      requestId: "44444444-4444-4444-8444-444444444444",
      action: "gc",
      status: "succeeded",
      requestedAt: isoFromNow(-5 * DAY),
      finishedAt: isoFromNow(-5 * DAY + 8_000),
      message: "已清理超出保留策略的站点版本",
    },
  ];
}

/** 状态文件缺失预览态：各段为 null，原因只放 warnings。 */
function previewEmptyOpsStatus(): AdminOpsStatus {
  return AdminOpsStatus.parse({
    generatedAt: new Date().toISOString(),
    backup: null,
    releases: null,
    certificate: null,
    system: null,
    actions: null,
    warnings: [
      "运维状态文件缺失：无法确认备份/发布/证书/系统状态，请检查主机 ops status 定时器与只读挂载",
      "运维操作队列不可读：无法确认排队中的一键操作",
    ],
  });
}

/** 运维中心状态夹具；动作历史与 pending 由运行期动作队列合并。 */
function previewOpsStatus(
  mode: PreviewOpsMode,
  recent: PreviewRecentAction[],
  pending: number,
): AdminOpsStatus {
  if (mode === "empty") return previewEmptyOpsStatus();

  const failed = mode === "warn";
  const local = mode === "local";
  const verifyFailed = mode === "verify-fail";
  const queued = mode === "queue";
  const generatedAt = mode === "stale" ? isoFromNow(-40 * MINUTE) : isoFromNow(-2 * MINUTE);
  const history = failed
    ? [
        {
          requestId: "33333333-3333-4333-8333-333333333333",
          action: "verify" as const,
          status: "failed" as const,
          requestedAt: isoFromNow(-2 * HOUR),
          finishedAt: isoFromNow(-2 * HOUR + 40_000),
          message: "远端对象校验失败：SHA256SUMS 与对象摘要不一致",
        },
        ...previewRecentHistory(),
      ]
    : previewRecentHistory();

  const backupId = "20261124T033000Z-scheduled";
  return AdminOpsStatus.parse({
    generatedAt,
    backup: {
      lastBackup: {
        at: isoFromNow(-2 * HOUR),
        status: failed ? "failed" : "ok",
        label: failed ? "manual" : "scheduled",
        remoteDir: local
          ? null
          : failed
            ? "oss://example-backup/example-prod/backups/20261124T033000Z-manual"
            : "oss://example-backup/example-prod/backups/20261124T033000Z-scheduled",
        dbSha256: failed ? null : PREVIEW_BACKUP_SHA,
        dbBytes: failed ? null : 2_411_724,
        mediaFiles: failed ? null : 255,
        mediaBytes: failed ? null : 1_083_647_232,
        ossObjects: local || failed ? null : 7,
        ossBytes: local || failed ? null : 1_086_058_956,
        verified: !failed,
        ...(failed ? { error: "ossutil 上传失败：远端对象与本地清单不一致" } : {}),
      },
      lastVerify: {
        at: isoFromNow(-2 * DAY),
        status: failed ? "failed" : "ok",
        objects: 7,
        actualObjects: failed ? 5 : 7,
        remoteDir: local ? null : "oss://example-backup/example-prod/backups/20261124T033000Z-scheduled",
        ...(failed ? { message: "远端对象校验发现 2 个不一致" } : {}),
      },
      lastDrill: {
        at: isoFromNow(-30 * DAY),
        status: local ? "unknown" : failed ? "unknown" : "ok",
        rtoSeconds: local || failed ? null : 186,
        thawSeconds: local || failed ? null : 61,
        counts:
          local || failed ? {} : { schema_migrations: 18, clay_models: 29, families: 2 },
        ...(failed ? { message: "最近演练失败：隔离库恢复未通过计数对账" } : {}),
      },
      lastVerifyFailure: verifyFailed || failed
        ? {
            at: isoFromNow(-30 * MINUTE),
            message: "远端对象缺失 2 个：SHA256SUMS 与对象清单不一致",
            remoteDir: local ? null : `oss://example-backup/example-prod/backups/${backupId}`,
          }
        : null,
      lastFailure: failed
        ? { at: isoFromNow(-2 * HOUR), message: "ossutil 上传失败：远端对象与本地清单不一致" }
        : null,
      lastRestore: local || failed
        ? null
        : {
            at: isoFromNow(-30 * DAY),
            status: "ok" as const,
            backupId,
            rtoSeconds: 186,
            message: null,
          },
      authority: local ? ("local-archive-deviation" as const) : ("oss" as const),
      history: local
        ? []
        : [
            {
              backupId,
              at: isoFromNow(-2 * HOUR),
              status: failed ? ("failed" as const) : ("ok" as const),
              remoteDir: `oss://example-backup/example-prod/backups/${backupId}`,
              dbBytes: failed ? null : 2_411_724,
              mediaFiles: failed ? null : 255,
              verified: !failed,
            },
            {
              backupId: "20261123T033000Z-scheduled",
              at: isoFromNow(-26 * HOUR),
              status: "ok" as const,
              remoteDir: "oss://example-backup/example-prod/backups/20261123T033000Z-scheduled",
              dbBytes: 2_398_112,
              mediaFiles: 251,
              verified: true,
            },
            {
              backupId: "20261122T033000Z-scheduled",
              at: isoFromNow(-50 * HOUR),
              status: "ok" as const,
              remoteDir: "oss://example-backup/example-prod/backups/20261122T033000Z-scheduled",
              dbBytes: 2_390_004,
              mediaFiles: 249,
              verified: true,
            },
          ],
      retention: local ? { days: 0 } : { days: 30, keep: 30 },
      rpoHours: failed ? null : 24,
    },
    releases: {
      current: failed ? "prod-20261121T0930Z" : "prod-20261123T0715Z",
      previous: failed ? null : "prod-20261122T1820Z",
      cdnBase: local ? null : "https://cdn.abcde.example.invalid/",
      updatedAt: isoFromNow(-2 * DAY),
      retention: { releases: 5, days: 14 },
      items: previewReleases(),
    },
    certificate: {
      domain: local ? "ab.invalid" : "cdn.abcde.example.invalid",
      status: local ? "not-enabled" : failed ? "warning" : "ok",
      notAfter: local ? null : isoFromNow((failed ? 11 : 88) * DAY),
      daysLeft: local ? null : failed ? 11 : 88,
      lastCheckedAt: isoFromNow(-10 * MINUTE),
      message: local ? "dev 未启用 CDN；入口证书由宿主 Caddy 承载" : "CDN 证书由 ACME 自动续期",
      mode: local ? "internal-ca" : "acme",
    },
    system: {
      diskUsedPercent: failed ? 92.4 : 63.4,
      diskAvailableBytes: failed ? 3_414_919_168 : 28_000_000_000,
      timers: [
        { unit: "example-prod-backup.timer", nextRun: isoFromNow(15 * HOUR), active: true },
        { unit: "example-prod-backup-verify.timer", nextRun: isoFromNow(2 * DAY), active: true },
        { unit: "example-prod-ops-status.timer", nextRun: isoFromNow(3 * MINUTE), active: !failed },
        { unit: "example-prod-ops-doctor.timer", nextRun: isoFromNow(20 * HOUR), active: true },
      ],
      ci: {
        lastSha: PREVIEW_CI_SHA,
        lastResult: failed ? "failed" : "success",
        at: isoFromNow(-2 * DAY),
        tag: failed ? "prod-1f2e3d4c5b6a" : "prod-8f3c2a1b9d4e",
      },
      deploy: {
        sha: PREVIEW_CI_SHA,
        tag: failed ? "prod-1f2e3d4c5b6a" : "prod-8f3c2a1b9d4e",
        result: failed ? ("failed" as const) : ("success" as const),
        at: isoFromNow(-2 * DAY),
        failureReason: failed ? "健康检查失败：/healthz 返回 503" : null,
      },
      deployHistory: failed
        ? [
            {
              tag: "prod-1f2e3d4c5b6a",
              sha: PREVIEW_CI_SHA,
              result: "failed" as const,
              at: isoFromNow(-2 * DAY),
              failureReason: "健康检查失败：/healthz 返回 503",
            },
            {
              tag: "prod-8f3c2a1b9d4e",
              sha: PREVIEW_CI_SHA,
              result: "success" as const,
              at: isoFromNow(-5 * DAY),
              failureReason: null,
            },
          ]
        : [
            {
              tag: "prod-8f3c2a1b9d4e",
              sha: PREVIEW_CI_SHA,
              result: "success" as const,
              at: isoFromNow(-2 * DAY),
              failureReason: null,
            },
            {
              tag: "prod-1a2b3c4d5e6f",
              sha: PREVIEW_RELEASE_SHA_2,
              result: "success" as const,
              at: isoFromNow(-5 * DAY),
              failureReason: null,
            },
          ],
      services: [
        { name: "postgres", status: "ok" as const, message: null, checkedAt: isoFromNow(-10 * MINUTE) },
        { name: "api", status: failed ? ("failed" as const) : ("ok" as const), message: failed ? "容器退出码 1" : null, checkedAt: isoFromNow(-10 * MINUTE) },
        { name: "worker", status: "ok" as const, message: null, checkedAt: isoFromNow(-10 * MINUTE) },
        { name: "renderer", status: local ? ("unknown" as const) : ("ok" as const), message: local ? "开发环境未启用渲染服务" : null, checkedAt: isoFromNow(-10 * MINUTE) },
      ],
      maintenance: { active: false, since: null, reason: null },
      doctor: failed
        ? { status: "failed" as const, checkedAt: isoFromNow(-10 * MINUTE), failingChecks: 1, message: "api 健康检查失败" }
        : { status: "ok" as const, checkedAt: isoFromNow(-10 * MINUTE), failingChecks: 0, message: null },
      cdn: local
        ? { enabled: false, status: "unknown" as const, checkedAt: isoFromNow(-10 * MINUTE), message: "开发环境未启用 CDN" }
        : { enabled: true, status: "ok" as const, checkedAt: isoFromNow(-10 * MINUTE), message: null },
    },
    actions: {
      pending: queued ? 1 : pending,
      running: queued
        ? [
            {
              requestId: "55555555-5555-4555-8555-555555555555",
              action: "backup" as const,
              status: "running" as const,
              requestedAt: isoFromNow(-4 * MINUTE),
              startedAt: isoFromNow(-2 * MINUTE),
              requestedBy: "林owner",
            },
          ]
        : [],
      recent: [...recent, ...history].slice(0, 10),
    },
    warnings: failed
      ? [
          "最近一次备份失败：请检查 OSS 上传与远端校验日志",
          "最近一次证书检查将在 11 天后到期：请执行证书续期",
          "磁盘水位 92%：请清理站点旧版本或扩容",
          "最近一次部署失败：已自动回滚到上一个版本",
        ]
      : local
        ? ["开发环境未启用 OSS 备份：本地隔离归档不构成生产 RPO/RTO 保证"]
        : [],
  });
}

/**
 * 创建预览运维服务。
 *
 * 内部维护一个内存动作队列：POST 入队（同 action 只允许一个排队/执行中），
 * GET 轮询按 queued → running → 终态推进；终态消息/退出码由 `?ops-action=fail` 决定。
 */
export function createPreviewOpsServices(): PreviewOpsServices {
  const actions: AdminOpsAction[] = [];
  const polls = new Map<string, number>();
  let sequence = 0;

  /** 排队/执行中的动作（与 host agent 的串行口径一致：同 action 只允许一个）。 */
  const running = (): AdminOpsAction[] =>
    actions.filter((action) => action.status === "queued" || action.status === "running");

  /** 运行期操作 → 状态文件的 actions.recent 形状。 */
  const recent = (): PreviewRecentAction[] =>
    [...actions].reverse().map((action) => ({
      requestId: action.requestId,
      action: action.action,
      status: action.status,
      requestedAt: action.requestedAt,
      finishedAt: action.finishedAt,
      message: action.message,
    }));

  return {
    async opsStatus() {
      return {
        data: previewOpsStatus(previewOpsMode(), recent(), running().length),
        etag: null,
        notModified: false as const,
      };
    },

    async opsAction(input: AdminOpsActionRequest) {
      if (input.replayOf !== undefined) {
        const original = actions.find((action) => action.requestId === input.replayOf);
        if (!original) {
          throw new AppError({
            code: "NOT_FOUND",
            status: 404,
            title: "NOT_FOUND",
            detail: "要重放的操作不存在",
          });
        }
        if (original.status !== "failed") {
          throw new AppError({
            code: "CONFLICT",
            status: 409,
            title: "CONFLICT",
            detail: "只能重放已失败的操作",
          });
        }
        if (original.action !== input.action) {
          throw new AppError({
            code: "VALIDATION_FAILED",
            status: 422,
            title: "VALIDATION_FAILED",
            detail: "重放动作必须与原请求一致",
          });
        }
      }
      if (running().some((action) => action.action === input.action)) {
        throw new AppError({
          code: "CONFLICT",
          status: 409,
          title: "CONFLICT",
          detail: "同一操作已在排队或执行中，请等待完成后再试",
        });
      }
      sequence += 1;
      const action = AdminOpsAction.parse({
        requestId: previewActionId(sequence),
        action: input.action,
        status: "queued",
        requestedAt: new Date().toISOString(),
        startedAt: null,
        finishedAt: null,
        message: null,
        exitCode: null,
      });
      actions.push(action);
      return { data: action, etag: null, replayed: false };
    },

    async opsActionRequest(requestId: string) {
      const found = actions.find((action) => action.requestId === requestId);
      if (!found) {
        throw new AppError({
          code: "NOT_FOUND",
          status: 404,
          title: "NOT_FOUND",
          detail: "操作记录不存在",
        });
      }
      const poll = (polls.get(requestId) ?? 0) + 1;
      polls.set(requestId, poll);
      if (found.status === "queued") {
        found.status = "running";
        found.startedAt = new Date().toISOString();
        found.message = "主机正在执行命令";
      } else if (found.status === "running") {
        const failed = previewOpsActionFails();
        found.status = failed ? "failed" : "succeeded";
        found.finishedAt = new Date().toISOString();
        found.exitCode = failed ? 1 : 0;
        found.message = failed
          ? "命令执行失败：请查看主机运维日志核对原因"
          : "命令执行成功";
      }
      return { data: AdminOpsAction.parse({ ...found }), etag: null, notModified: false as const };
    },
  };
}
