/**
 * User-Agent 语义摘要（浏览器与服务端共用的纯函数）。
 *
 * 职责：把不可读的 User-Agent 字符串压缩为「浏览器 · 系统」摘要与稳定设备类型，
 * 供登录设备列表、扫码登录上下文与会话标签写入共用；不保存/返回原始 UA。
 *
 * 边界：不做指纹识别、不做能力探测、不读取 navigator；只解析传入字符串。
 * 依赖方向：本模块位于 `@guiwei/shared/pure`，不得依赖 Zod/数据库/React/浏览器 API。
 *
 * 关键不变量：
 * - 未提供 UA 时摘要固定为「未知设备」，调用方必须据此走「无法识别」文案，而不是展示该短语；
 * - 设备类型只取 phone/tablet/desktop/unknown 四档，供图标与分组使用；
 * - 已由服务端写入的友好设备名（如用户标签）优先于 UA 摘要，原始 UA 永不作为展示名。
 */

/** 设备类型；只用于分组与图标语义，不参与权限判定。 */
export type DeviceKind = 'phone' | 'tablet' | 'desktop' | 'unknown';

/** 未提供 UA 时的稳定摘要，调用方不得把该值当作设备名直接展示。 */
export const UNKNOWN_DEVICE_SUMMARY = '未知设备';

/** 无法从旧会话推断设备时的展示名（与「未知设备」区分：这是面向用户的失败文案）。 */
export const UNRECOGNIZED_DEVICE_NAME = '无法识别的设备（较早登录）';

/** 原始 UA 的启发式识别：包含 Mozilla/ 或明显 product token 形状。 */
const RAW_UA_PATTERN = /Mozilla\/|AppleWebKit\/|Gecko\/\d|Chrome\/\d|Version\/\d/u;

/**
 * 判断字符串是否像原始 User-Agent（用于拒绝把旧会话的 UA 当设备名展示）。
 *
 * @param value 待判断字符串。
 * @returns 形如 UA 时 true。
 */
export function looksLikeRawUserAgent(value: string | null | undefined): boolean {
  return typeof value === 'string' && RAW_UA_PATTERN.test(value);
}

/**
 * 从 User-Agent 提取「浏览器 · 系统」摘要。
 *
 * @param userAgent 原始 User-Agent（可为空）。
 * @returns 形如 `Chrome · Windows` 的摘要；缺失/空串返回 {@link UNKNOWN_DEVICE_SUMMARY}。
 */
export function summarizeUserAgent(userAgent: string | null | undefined): string {
  if (userAgent === null || userAgent === undefined || userAgent.trim().length === 0) {
    return UNKNOWN_DEVICE_SUMMARY;
  }
  const ua = userAgent;
  const browser = /Edg\//u.test(ua)
    ? 'Edge'
    : /OPR\//u.test(ua)
      ? 'Opera'
      : /CriOS\//u.test(ua)
        ? 'Chrome'
        : /FxiOS\//u.test(ua)
          ? 'Firefox'
          : /Chrome\//u.test(ua)
            ? 'Chrome'
            : /Firefox\//u.test(ua)
              ? 'Firefox'
              : /Safari\//u.test(ua)
                ? 'Safari'
                : '浏览器';
  const system = /iPhone|iPod/u.test(ua)
    ? 'iOS'
    : /iPad/u.test(ua)
      ? 'iPadOS'
      : /Android/u.test(ua)
        ? 'Android'
        : /Windows/u.test(ua)
          ? 'Windows'
          : /Macintosh|Mac OS X/u.test(ua)
            ? 'macOS'
            : /Linux/u.test(ua)
              ? 'Linux'
              : '未知系统';
  return `${browser} · ${system}`;
}

/**
 * 从 User-Agent 判断设备类型。
 *
 * @param userAgent 原始 User-Agent（可为空）。
 * @returns 设备类型；无法判断为 unknown。
 */
export function deviceKindOfUserAgent(userAgent: string | null | undefined): DeviceKind {
  if (userAgent === null || userAgent === undefined || userAgent.trim().length === 0) {
    return 'unknown';
  }
  if (/iPhone|iPod|Android.*Mobile|Windows Phone/u.test(userAgent)) return 'phone';
  if (/iPad|Tablet|Android(?!.*Mobile)/u.test(userAgent)) return 'tablet';
  if (/Windows|Macintosh|Mac OS X|Linux|CrOS/u.test(userAgent)) return 'desktop';
  return 'unknown';
}

/**
 * 根据设备名文案推断设备类型（无 UA 时的兜底，如用户自定义标签「书房的 Windows」）。
 *
 * @param label 设备名/标签。
 * @returns 设备类型；无法判断为 unknown。
 */
export function deviceKindOfLabel(label: string | null | undefined): DeviceKind {
  if (typeof label !== 'string' || label.trim().length === 0) return 'unknown';
  if (/iPad|平板/u.test(label)) return 'tablet';
  if (/iPhone|手机|iPod/u.test(label)) return 'phone';
  if (/Windows|Mac|电脑|桌面|Chrome|Edge|Firefox|Safari/u.test(label)) return 'desktop';
  return 'unknown';
}

/** 会话可选的展示来源字段（与 `SessionListResponse` / `AccountResponse.sessions` 对齐）。 */
export interface SessionDeviceInput {
  /** 服务端生成或用户命名的友好设备名。 */
  deviceName?: string | null;
  /** 兼容字段：旧会话可能是原始 UA 前 120 字符。 */
  deviceLabel?: string | null;
  /** 兼容字段：原始 User-Agent。 */
  userAgent?: string | null;
}

/**
 * 计算会话的展示设备名（回退链：服务端友好名 → 非 UA 标签 → UA 摘要 → 无法识别）。
 *
 * @param input 会话设备字段。
 * @returns 可直接展示的设备名，绝不返回原始 UA。
 */
export function sessionDeviceName(input: SessionDeviceInput): string {
  const name = input.deviceName?.trim();
  if (name !== undefined && name.length > 0 && !looksLikeRawUserAgent(name)) return name;
  const label = input.deviceLabel?.trim();
  if (label !== undefined && label.length > 0 && !looksLikeRawUserAgent(label)) return label;
  // 旧会话的 `deviceLabel` 就是原始 UA（前 120 字符）：把它当 UA 摘要来源，
  // 而不是直接展示或判定为「无法识别」。
  const uaSource =
    input.userAgent ??
    (label !== undefined && label.length > 0 && looksLikeRawUserAgent(label) ? label : undefined);
  const summary = summarizeUserAgent(uaSource);
  return summary === UNKNOWN_DEVICE_SUMMARY ? UNRECOGNIZED_DEVICE_NAME : summary;
}

/**
 * 计算会话设备类型（优先 UA；无 UA 时从展示名推断）。
 *
 * @param input 会话设备字段。
 * @returns 设备类型。
 */
export function sessionDeviceKind(input: SessionDeviceInput): DeviceKind {
  const fromUa = deviceKindOfUserAgent(input.userAgent);
  if (fromUa !== 'unknown') return fromUa;
  return deviceKindOfLabel(input.deviceName ?? input.deviceLabel);
}
