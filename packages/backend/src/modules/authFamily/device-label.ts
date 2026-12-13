/**
 * 登录会话设备标签：写入与展示的唯一归一化层。
 *
 * 职责：
 * - 新会话写入时把原始 User-Agent 压缩为「浏览器 · 系统」摘要（不保存原始 UA 作为标签）；
 * - 读取会话时把历史标签（可能是原始 UA 前 120 字符）与 UA 归一为友好设备名与设备类型。
 *
 * 边界：不查询数据库、不决定 `current` 标记与排序；不返回原始 UA 作为展示名。
 * 依赖方向：`@guiwei/shared` 的纯函数 + 本域仓储行类型；不依赖 API 路由。
 *
 * 关键不变量：展示名绝不等于原始 UA；无法识别时使用面向用户的失败文案，而不是「未知设备」。
 */
import {
  sessionDeviceKind,
  sessionDeviceName,
  summarizeUserAgent,
  UNKNOWN_DEVICE_SUMMARY,
  type DeviceKind,
} from '@guiwei/shared';

/** 会话行里与设备展示相关的字段。 */
export interface SessionDeviceFields {
  /** 历史设备标签（可能是原始 UA）。 */
  deviceLabel?: string | null;
  /** 原始 User-Agent。 */
  userAgent?: string | null;
}

/** 会话设备展示摘要。 */
export interface SessionDeviceSummary {
  /** 可直接展示的友好设备名。 */
  deviceName: string;
  /** 设备类型。 */
  deviceKind: DeviceKind;
}

/**
 * 把会话行归一为展示摘要（友好名 + 设备类型）。
 *
 * @param fields 历史标签与原始 UA。
 * @returns 展示摘要；无任何可识别信息时为「无法识别的设备（较早登录）」。
 */
export function describeSessionDevice(fields: SessionDeviceFields): SessionDeviceSummary {
  const deviceName = sessionDeviceName({
    deviceLabel: fields.deviceLabel,
    userAgent: fields.userAgent,
  });
  return {
    deviceName,
    deviceKind: sessionDeviceKind({
      deviceName,
      deviceLabel: fields.deviceLabel,
      userAgent: fields.userAgent,
    }),
  };
}

/**
 * 新会话写入时使用的设备标签。
 *
 * @param userAgent 请求 User-Agent（可能缺失）。
 * @returns UA 摘要；缺失或无法解析时返回 null（展示层再回退到「无法识别」文案）。
 */
export function newSessionDeviceLabel(userAgent: string | undefined | null): string | null {
  if (userAgent === null || userAgent === undefined || userAgent.trim().length === 0) {
    return null;
  }
  const summary = summarizeUserAgent(userAgent);
  return summary === UNKNOWN_DEVICE_SUMMARY ? null : summary;
}
