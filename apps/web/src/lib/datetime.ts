/**
 * 展示层时间格式化（客户端唯一实现）。
 *
 * 职责：把服务端 UTC ISO 时间按家庭时区渲染为唯一的一组形态（详见《UI 文案与术语规范》
 * 的时间矩阵）：
 * - 完整绝对时间：`2026年11月22日 19:25`（账号/资料/到期）；
 * - 紧凑绝对时间：`11月22日 19:25` / `2025年11月22日 19:25`（列表行的创建/加入时间）；
 * - 记录型绝对时间：`2026-01-04 08:00`（审计/会话/专业表格，逐行对齐扫描）；
 * - 相对时间：`刚刚 / N 分钟前 / 今天 19:25 / 昨天 09:10 / 11月22日 / 2025年11月22日`；
 * - 日期：`11月22日` / `2025年11月22日`；带星期：`11月26日 · 周三`。
 * 所有形态都按传入时区计算，且不显示秒。
 *
 * 边界：不解析业务含义（如「上次登录」定义由页面模型决定）；不改变时区；
 * 不依赖 React；非法/缺失时间统一返回「时间未知」。
 *
 * 依赖方向：仅标准库 `Intl`；可被任意 feature/screen 导入，不得反向依赖页面。
 *
 * 关键不变量：
 * - 输出与浏览器 locale 无关（固定中文格式），换 locale 不出现 AM/PM；
 * - 任何形态都不显示秒；
 * - 「今天/昨天」按传入时区的日历日判断，而不是本地时区。
 */

/** 相对时间的渲染选项。 */
export interface RelativeTimeOptions {
  /** 参照时间（毫秒时间戳）；默认 `Date.now()`，测试注入固定值。 */
  now?: number;
  /** 家庭 IANA 时区；缺省时使用浏览器时区。 */
  timeZone?: string;
}

/** 时区日历日与时刻部件。 */
interface ZoneParts {
  year: string;
  month: string;
  day: string;
  hour: string;
  minute: string;
}

/** 解析 ISO/Date；非法值返回 null（调用方映射「时间未知」）。 */
function toDate(value: string | Date | null | undefined): Date | null {
  if (value === null || value === undefined) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** 解析家庭时区；未配置时用浏览器时区。 */
function resolveZone(timeZone: string | undefined): string {
  return timeZone && timeZone.length > 0
    ? timeZone
    : Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/** 取指定时区的年/月/日/时/分部件；时区非法时回退浏览器时区。 */
function zoneParts(date: Date, timeZone: string): ZoneParts | null {
  try {
    const formatter = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
    const map: Record<string, string> = {};
    for (const part of formatter.formatToParts(date)) {
      if (part.type !== "literal") map[part.type] = part.value;
    }
    const { year, month, day, hour, minute } = map;
    if (!year || !month || !day || !hour || !minute) return null;
    return { year, month, day, hour, minute };
  } catch {
    if (timeZone === Intl.DateTimeFormat().resolvedOptions().timeZone) return null;
    return zoneParts(date, Intl.DateTimeFormat().resolvedOptions().timeZone);
  }
}

/** 同年日期：`11月22日`；跨年：`2025年11月22日`。 */
function shortDate(parts: ZoneParts, now?: number, timeZone?: string): string {
  const currentYear = zoneParts(new Date(now ?? Date.now()), resolveZone(timeZone))?.year;
  return parts.year === currentYear
    ? `${Number(parts.month)}月${Number(parts.day)}日`
    : `${parts.year}年${Number(parts.month)}月${Number(parts.day)}日`;
}

/**
 * 绝对时间：`2026年11月22日 19:25`（家庭时区、24 小时制、不显示秒）。
 *
 * @param value ISO 字符串或 Date。
 * @param timeZone 家庭时区（IANA 名）；缺省用浏览器时区。
 * @returns 可读绝对时间；非法/缺失返回「时间未知」。
 */
export function formatDateTime(value: string | Date | null | undefined, timeZone?: string): string {
  const date = toDate(value);
  if (!date) return "时间未知";
  const parts = zoneParts(date, resolveZone(timeZone));
  if (!parts) return "时间未知";
  return `${parts.year}年${Number(parts.month)}月${Number(parts.day)}日 ${parts.hour}:${parts.minute}`;
}

/**
 * 日期（只到天）：同年 `11月22日`，跨年 `2025年11月22日`。
 *
 * @param value ISO 字符串或 Date。
 * @param options.now 参照时间（判断是否跨年）；默认当前时间。
 * @param options.timeZone 家庭时区；缺省用浏览器时区。
 * @returns 可读日期；非法/缺失返回「时间未知」。
 */
export function formatDate(
  value: string | Date | null | undefined,
  options: { now?: number; timeZone?: string } = {},
): string {
  const date = toDate(value);
  if (!date) return "时间未知";
  const parts = zoneParts(date, resolveZone(options.timeZone));
  if (!parts) return "时间未知";
  return shortDate(parts, options.now, options.timeZone);
}

/**
 * 时刻：`19:25`（家庭时区、24 小时制）。
 *
 * @param date 时间。
 * @param timeZone 家庭时区。
 * @returns 时刻文本；非法时为空串。
 */
export function formatClock(date: Date, timeZone?: string): string {
  const parts = zoneParts(date, resolveZone(timeZone));
  return parts ? `${parts.hour}:${parts.minute}` : "";
}

/**
 * 相对时间：`刚刚 / N 分钟前 / 今天 19:25 / 昨天 09:10 / 11月22日 / 2025年11月22日`。
 *
 * 规则依据账号页时间矩阵：1 分钟内「刚刚」；1 小时内「N 分钟前」；
 * 同一家庭时区日历日「今天 HH:mm」；昨日「昨天 HH:mm」；更早按日期。
 *
 * @param value ISO 字符串或 Date。
 * @param options 参照时间与家庭时区。
 * @returns 相对时间；非法/缺失返回「时间未知」。
 */
export function formatRelativeTime(
  value: string | Date | null | undefined,
  options: RelativeTimeOptions = {},
): string {
  const date = toDate(value);
  if (!date) return "时间未知";
  const now = options.now ?? Date.now();
  const timeZone = resolveZone(options.timeZone);
  const diffMs = now - date.getTime();
  if (diffMs < 0) return formatDateTime(date, timeZone);
  if (diffMs < 60_000) return "刚刚";
  if (diffMs < 3_600_000) return `${Math.max(1, Math.floor(diffMs / 60_000))} 分钟前`;

  const today = zoneParts(new Date(now), timeZone);
  const target = zoneParts(date, timeZone);
  if (today && target) {
    if (target.year === today.year && target.month === today.month && target.day === today.day) {
      return `今天 ${target.hour}:${target.minute}`;
    }
    const yesterday = new Date(now);
    yesterday.setDate(yesterday.getDate() - 1);
    const last = zoneParts(yesterday, timeZone);
    if (last && target.year === last.year && target.month === last.month && target.day === last.day) {
      return `昨天 ${target.hour}:${target.minute}`;
    }
  }
  return formatDate(date, { now, timeZone });
}

/**
 * 最近时间（带时刻）：`刚刚 / N 分钟前 / 今天 19:25 / 昨天 09:10 / 11月20日 14:30 / 2025年11月20日 14:30`。
 *
 * 用途：7 天内仍需保留「几点」的任务/模型/审计行；与 `formatRelativeTime` 的差别是
 * 第 2 天之后仍显示时刻，超过 7 天按年份规则只给日期（信息密度与扫描效率折中）。
 *
 * @param value ISO 字符串或 Date。
 * @param options 参照时间与家庭时区。
 * @returns 可读时间；非法/缺失返回「时间未知」。
 */
export function formatRecentDateTime(
  value: string | Date | null | undefined,
  options: RelativeTimeOptions = {},
): string {
  const date = toDate(value);
  if (!date) return "时间未知";
  const now = options.now ?? Date.now();
  const timeZone = resolveZone(options.timeZone);
  const diffMs = now - date.getTime();
  if (diffMs >= 0 && diffMs < 3_600_000) return formatRelativeTime(date, options);
  const today = zoneParts(new Date(now), timeZone);
  const target = zoneParts(date, timeZone);
  if (today && target && diffMs >= 0) {
    const dayDiff = calendarDayDifference(today, target);
    if (dayDiff === 0) return `今天 ${target.hour}:${target.minute}`;
    if (dayDiff === 1) return `昨天 ${target.hour}:${target.minute}`;
    if (dayDiff <= 7) {
      return `${Number(target.month)}月${Number(target.day)}日 ${target.hour}:${target.minute}`;
    }
  }
  const compact = formatCompactDateTime(date, options);
  return compact === "时间未知" ? compact : compact;
}

/** 两个时区日历日之间的整天差（target 相对 today；today - target）。 */
function calendarDayDifference(today: ZoneParts, target: ZoneParts): number {
  const todayUtc = Date.UTC(Number(today.year), Number(today.month) - 1, Number(today.day));
  const targetUtc = Date.UTC(Number(target.year), Number(target.month) - 1, Number(target.day));
  return Math.round((todayUtc - targetUtc) / 86_400_000);
}

/**
 * 相对时间 + 绝对时间（供 `title` 提示；屏幕阅读器可读完整事实）。
 *
 * @param value ISO 字符串或 Date。
 * @param options 参照时间与家庭时区。
 * @returns 形如「今天 19:25（2026年11月26日 19:25）」；非法时「时间未知」。
 */
export function formatRelativeWithAbsolute(
  value: string | Date | null | undefined,
  options: RelativeTimeOptions = {},
): string {
  const absolute = formatDateTime(value, options.timeZone);
  if (absolute === "时间未知") return absolute;
  return `${formatRelativeTime(value, options)}（${absolute}）`;
}

/**
 * 列表/资料区的紧凑绝对时间：同年 `11月22日 19:25`，往年 `2025年11月22日 19:25`。
 *
 * 用途：会话/邀请/成员等列表行的「创建时间/加入时间」，与相对时间并列时给完整事实。
 *
 * @param value ISO 字符串或 Date。
 * @param options.now 参照时间（判断是否同年）；默认当前时间。
 * @param options.timeZone 家庭时区；缺省用浏览器时区。
 * @returns 紧凑绝对时间；非法/缺失返回「时间未知」。
 */
export function formatCompactDateTime(
  value: string | Date | null | undefined,
  options: { now?: number; timeZone?: string } = {},
): string {
  const date = toDate(value);
  if (!date) return "时间未知";
  const timeZone = resolveZone(options.timeZone);
  const parts = zoneParts(date, timeZone);
  if (!parts) return "时间未知";
  const currentYear = zoneParts(new Date(options.now ?? Date.now()), timeZone)?.year;
  const datePart =
    parts.year === currentYear
      ? `${Number(parts.month)}月${Number(parts.day)}日`
      : `${parts.year}年${Number(parts.month)}月${Number(parts.day)}日`;
  return `${datePart} ${parts.hour}:${parts.minute}`;
}

/**
 * 审计/记录型绝对时间：`2026-01-04 08:00`（家庭时区、24 小时制、不显示秒）。
 *
 * 用途：管理台审计、任务、会话记录等需要逐行对齐扫描的专业表格；时钟部分不放秒。
 *
 * @param value ISO 字符串或 Date。
 * @param timeZone 家庭时区；缺省用浏览器时区。
 * @returns 记录型时间；非法/缺失返回「时间未知」。
 */
export function formatRecordDateTime(
  value: string | Date | null | undefined,
  timeZone?: string,
): string {
  const date = toDate(value);
  if (!date) return "时间未知";
  const parts = zoneParts(date, resolveZone(timeZone));
  if (!parts) return "时间未知";
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`;
}

/**
 * 带星期的日期：`11月26日 · 周三`（首页页头日期）。
 *
 * @param value ISO 字符串或 Date。
 * @param timeZone 家庭时区；缺省用浏览器时区。
 * @returns 日期 + 星期；非法/缺失返回「时间未知」。
 */
export function formatWeekdayDate(
  value: string | Date | null | undefined,
  timeZone?: string,
): string {
  const date = toDate(value);
  if (!date) return "时间未知";
  try {
    const formatter = new Intl.DateTimeFormat("zh-CN", {
      timeZone: resolveZone(timeZone),
      month: "numeric",
      day: "numeric",
      weekday: "short",
    });
    const map: Record<string, string> = {};
    for (const part of formatter.formatToParts(date)) {
      if (part.type !== "literal") map[part.type] = part.value;
    }
    if (!map.month || !map.day || !map.weekday) return "时间未知";
    return `${map.month} 月 ${map.day} 日 · ${map.weekday}`;
  } catch {
    return "时间未知";
  }
}

/**
 * 完整日期（始终带年份）：`2026年1月1日`。
 *
 * 用途：创建时间、加入时间等需要「不会因跨年产生歧义」的只读元信息。
 *
 * @param value ISO 字符串或 Date。
 * @param timeZone 家庭时区；缺省用浏览器时区。
 * @returns 完整日期；非法/缺失返回「时间未知」。
 */
export function formatAbsoluteDate(
  value: string | Date | null | undefined,
  timeZone?: string,
): string {
  const date = toDate(value);
  if (!date) return "时间未知";
  const parts = zoneParts(date, resolveZone(timeZone));
  if (!parts) return "时间未知";
  return `${parts.year}年${Number(parts.month)}月${Number(parts.day)}日`;
}

/**
 * 星期短名：`周三`。
 *
 * @param value ISO 字符串或 Date。
 * @param timeZone 家庭时区；缺省用浏览器时区。
 * @returns 星期短名；非法/缺失返回空串。
 */
export function formatWeekday(value: string | Date | null | undefined, timeZone?: string): string {
  const date = toDate(value);
  if (!date) return "";
  try {
    const formatter = new Intl.DateTimeFormat("zh-CN", {
      timeZone: resolveZone(timeZone),
      weekday: "short",
    });
    return formatter.format(date);
  } catch {
    return "";
  }
}

/**
 * 「最近活跃」的相对时间 + 绝对时间说明，用于会话/成员/任务行。
 *
 * @param value ISO 字符串或 Date。
 * @param options 参照时间与家庭时区。
 * @returns 相对时间；不超过 7 天也给绝对时间作为 `title` 提示文案。
 */
export function formatRecentActivity(
  value: string | Date | null | undefined,
  options: RelativeTimeOptions = {},
): { text: string; title: string } {
  return {
    text: formatRelativeTime(value, options),
    title: formatDateTime(value, options.timeZone),
  };
}
