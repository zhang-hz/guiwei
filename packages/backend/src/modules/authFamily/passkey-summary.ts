/**
 * Passkey 凭证摘要映射：仓储行 → 客户端摘要（不含公钥）。
 *
 * 职责：统一 `deviceName` 回退链与 `label`/`createdVia` 字段，避免账号摘要、Passkey 列表、
 * 重命名/添加响应各自拼一套回退逻辑而出现「未命名设备」这类失败文案标题。
 *
 * 边界：不读写数据库、不校验归属、不计算 lastUsed；只做纯映射。
 * 依赖方向：本域仓储行类型 + `@guiwei/shared` 契约类型。
 *
 * 关键不变量：`deviceName` 永不为空；未命名时用认证器类型描述（USB 安全密钥等）兜底，
 * 需要用户命名时由前端依据 `label == null` 呈现「命名」动作，而不是让服务端输出失败文案。
 */
import type { PasskeySummary } from '@guiwei/shared';

import type { PasskeySummaryRow } from './repository-auth.js';

/**
 * 认证器类型的中文描述（未命名 Passkey 的兜底展示名）。
 *
 * @param transports WebAuthn transports 列表。
 * @returns 用户可读的类型描述。
 */
export function passkeyTypeLabel(transports: readonly string[]): string {
  if (transports.includes('usb')) return 'USB 安全密钥';
  if (transports.includes('nfc')) return 'NFC 安全密钥';
  if (transports.includes('ble')) return '蓝牙安全密钥';
  if (transports.includes('internal')) return '本机 Passkey（面容或指纹）';
  if (transports.includes('hybrid')) return '手机跨设备 Passkey';
  return '这台设备的 Passkey';
}

/**
 * 计算 Passkey 展示名（用户标签 → 认证器默认名 → 类型描述）。
 *
 * @param label 用户可读标签。
 * @param deviceName 认证器注册时提供的默认名。
 * @param transports 认证器传输方式。
 * @returns 非空展示名。
 */
export function passkeyDisplayName(
  label: string | null | undefined,
  deviceName: string | null | undefined,
  transports: readonly string[],
): string {
  const userLabel = label?.trim();
  if (userLabel !== undefined && userLabel.length > 0) return userLabel;
  const authenticatorName = deviceName?.trim();
  if (authenticatorName !== undefined && authenticatorName.length > 0) return authenticatorName;
  return passkeyTypeLabel(transports);
}

/**
 * 把 Passkey 仓储行映射为客户端摘要。
 *
 * @param row 仓储摘要行。
 * @returns `PasskeySummary` 契约项。
 */
export function toPasskeySummary(row: PasskeySummaryRow): PasskeySummary {
  return {
    id: row.id,
    deviceName: passkeyDisplayName(row.label, row.device_name, row.transports),
    label: row.label,
    createdVia: (row.created_via as PasskeySummary['createdVia']) ?? 'unknown',
    createdAt: row.created_at.toISOString(),
    lastUsedAt: row.last_used_at === null ? null : row.last_used_at.toISOString(),
    transports: row.transports,
    backupEligible: row.backup_eligible,
  };
}
