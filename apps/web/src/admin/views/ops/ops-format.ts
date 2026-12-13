/**
 * 管理台「运维中心」时间与数值格式：相对时间、计划任务时间、耗时、百分比、RPO、
 * 短哈希、备份 ID 与快照新鲜度。
 *
 * 职责：全页唯一的时间/数值文案口径；快照年龄是唯一允许客户端派生的规则。
 * 边界：不发起请求、不读角色；未知/非法输入返回「未知/—」而不是 0。
 * 依赖方向：仅依赖共享日期格式化与契约类型；不依赖视图。
 */
import type { AdminOpsAction } from "@guiwei/shared";

import { formatDateTime } from "../../../features/admin/model";
import { formatClock, formatWeekday } from "../../../lib/datetime";

/**
 * 相对时间文案（页面统一口径）：45 秒内「刚刚」，1 小时内「N 分钟前/后」，
 * 1 天内「N 小时前/后」，30 天内「N 天前/后」，更早直接给日期。
 *
 * @param iso ISO 时间；null/非法返回「未知」。
 * @param nowMs 当前时间毫秒（测试注入，默认系统时钟）。
 */
export function formatRelativeTime(iso: string | null, nowMs = Date.now()): string {
  if (!iso) return "未知";
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) return "未知";
  const diff = nowMs - time;
  const future = diff < 0;
  const abs = Math.abs(diff);
  if (abs < 45_000) return "刚刚";
  const minutes = Math.round(abs / 60_000);
  if (minutes < 60) return future ? `${minutes} 分钟后` : `${minutes} 分钟前`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return future ? `${hours} 小时后` : `${hours} 小时前`;
  const days = Math.round(hours / 24);
  if (days < 31) return future ? `${days} 天后` : `${days} 天前`;
  return formatDateTime(iso);
}

/**
 * 计划任务时间文案：今天/明天/后天用「HH:mm」，一周内用「周X HH:mm」，
 * 更远直接给日期时间。避免把「明天 03:30」渲染成「14 小时后」。
 *
 * @param iso 下次执行时间（ISO）；null/非法返回「未知」。
 * @param nowMs 当前时间毫秒。
 */
export function formatScheduleTime(iso: string | null, nowMs = Date.now()): string {
  if (!iso) return "未知";
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) return "未知";
  const target = new Date(time);
  const now = new Date(nowMs);
  const startOfDay = (date: Date) =>
    new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const dayDiff = Math.round((startOfDay(target) - startOfDay(now)) / 86_400_000);
  const clock = formatClock(target);
  if (dayDiff === 0) return `今天 ${clock}`;
  if (dayDiff === 1) return `明天 ${clock}`;
  if (dayDiff === 2) return `后天 ${clock}`;
  if (dayDiff > 2 && dayDiff < 7) {
    return `${formatWeekday(target)} ${clock}`;
  }
  return formatDateTime(iso);
}

/** 秒数文案（RTO / 解冻 / 耗时）。 */
export function formatSeconds(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds) || seconds < 0) return "—";
  if (seconds < 60) return `${Math.round(seconds)} 秒`;
  const minutes = Math.floor(seconds / 60);
  const rest = Math.round(seconds % 60);
  return `${minutes} 分 ${rest} 秒`;
}

/** 两个 ISO 时间之间的耗时；任一非法或倒序返回 null。 */
export function opsDurationBetween(startIso: string | null, endIso: string | null): string | null {
  if (!startIso || !endIso) return null;
  const start = Date.parse(startIso);
  const end = Date.parse(endIso);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return null;
  return formatSeconds(Math.round((end - start) / 1000));
}

/**
 * 一键操作耗时：优先 startedAt→finishedAt（纯执行耗时），
 * 没有 startedAt 时退化为 requestedAt→finishedAt（含排队，界面会说明）。
 */
export function opsActionDurationText(
  action: Pick<AdminOpsAction, "requestedAt" | "startedAt" | "finishedAt">,
): string | null {
  const precise = opsDurationBetween(action.startedAt, action.finishedAt);
  if (precise) return precise;
  return opsDurationBetween(action.requestedAt, action.finishedAt);
}

/** 0–100 百分比文案（保留一位小数，整数不补 `.0`）。 */
export function formatPercentValue(value: number): string {
  if (!Number.isFinite(value)) return "—";
  const clamped = Math.min(100, Math.max(0, value));
  const rounded = Math.round(clamped * 10) / 10;
  return `${Number.isInteger(rounded) ? rounded : rounded.toFixed(1)}%`;
}

/** RPO 文案（小时）。 */
export function formatRpoHours(hours: number | null): string {
  if (hours === null || !Number.isFinite(hours) || hours < 0) return "未设置";
  return `${hours} 小时`;
}

/** SHA/提交号短码：合法十六进制时取前 8 位；不合法显示「—」。 */
export function opsShortHash(value: string | null): string {
  if (!value || !/^[0-9a-f]{7,64}$/iu.test(value)) return "—";
  return `${value.slice(0, 8)}…`;
}

/** 文本截断（列表消息用，避免撑破布局）。 */
export function truncateOpsText(text: string, maxLength = 80): string {
  return text.length > maxLength ? `${text.slice(0, maxLength - 1)}…` : text;
}

/** OSS 对象 URI 的末尾备份 ID；缺失返回「—」。 */
export function backupIdFromRemoteDir(remoteDir: string | null): string {
  if (!remoteDir) return "—";
  const segments = remoteDir.split("/").filter((segment) => segment.length > 0);
  return segments.length > 0 ? segments[segments.length - 1] : "—";
}

/** 退出码文案；缺失返回 null。 */
export function opsExitCodeText(exitCode: number | null): string | null {
  return exitCode === null ? null : `退出码 ${exitCode}`;
}

/* ------------------------------ 快照新鲜度 ------------------------------ */

/** 快照超过该分钟数视为「可能已过期」（黄）。 */
export const OPS_STALE_AFTER_MINUTES = 15;
/** 快照超过该分钟数视为「已过期」（红）。 */
export const OPS_EXPIRED_AFTER_MINUTES = 60;
/** 本机时间与快照时间偏差超过该分钟数视为本机时钟异常。 */
export const OPS_CLOCK_SKEW_MINUTES = 10;

/** 快照新鲜度状态。 */
export type OpsSnapshotState = "fresh" | "stale" | "expired" | "unknown" | "clock-skew";

/** 快照新鲜度（客户端唯一允许派生的规则）。 */
export interface OpsSnapshotFreshness {
  state: OpsSnapshotState;
  /** 快照年龄（分钟）；未知为 null。 */
  minutes: number | null;
  /** 结论条右侧文案：`快照 2 分钟前`。 */
  label: string;
  /** 过期/时钟异常时的原因说明；正常为 null。 */
  detail: string | null;
}

/**
 * 计算快照新鲜度。未知不等于正常：时间缺失/非法返回 `unknown`。
 *
 * @param generatedAt 服务端状态生成时间。
 * @param nowMs 当前时间毫秒（测试注入）。
 */
export function opsSnapshotFreshness(generatedAt: string | null, nowMs = Date.now()): OpsSnapshotFreshness {
  if (!generatedAt) {
    return { state: "unknown", minutes: null, label: "快照时间未知", detail: "状态文件没有生成时间，无法判断数据新鲜度" };
  }
  const time = Date.parse(generatedAt);
  if (!Number.isFinite(time)) {
    return { state: "unknown", minutes: null, label: "快照时间未知", detail: "状态生成时间非法，无法判断数据新鲜度" };
  }
  const ageMinutes = (nowMs - time) / 60_000;
  if (ageMinutes < -OPS_CLOCK_SKEW_MINUTES) {
    return {
      state: "clock-skew",
      minutes: Math.round(Math.abs(ageMinutes)),
      label: "本机时间异常",
      detail: "快照时间晚于本机时间 10 分钟以上，请检查本机时间同步",
    };
  }
  const minutes = Math.max(0, Math.round(ageMinutes));
  if (minutes > OPS_EXPIRED_AFTER_MINUTES) {
    return {
      state: "expired",
      minutes,
      label: `快照 ${minutes} 分钟前`,
      detail: "状态已超过 1 小时未更新，请检查状态刷新定时任务",
    };
  }
  if (minutes > OPS_STALE_AFTER_MINUTES) {
    return {
      state: "stale",
      minutes,
      label: `快照 ${minutes} 分钟前`,
      detail: "状态超过 15 分钟未更新，可能已过期",
    };
  }
  return { state: "fresh", minutes, label: `快照 ${formatRelativeTime(generatedAt, nowMs)}`, detail: null };
}
