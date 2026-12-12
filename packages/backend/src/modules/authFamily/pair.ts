/**
 * 手机扫码登录的纯函数与上下文归一化。
 *
 * 职责：生成二维码 payload、规范化用户码、把请求元信息压缩为手机端可读且不含精确 IP 的
 * PC 上下文；这些函数不访问数据库/网络，便于单元测试与复用。
 *
 * 边界：不生成二维码图片（由 API 路由用 `qrcode` 渲染），不签发票据、不做状态迁移。
 *
 * 关键不变量：
 * - 二维码内容固定指向本站 `/pair`，secret 只放在 URL fragment（不发送到服务器/Referer）；
 * - PC 上下文只保存摘要与 IP 的不可逆哈希，不保存原始 UA/IP 明文；
 * - 用户码规范化只用于比对，展示形如 `ABCD-EFGH`。
 */
import { createHash } from 'node:crypto';

import { summarizeUserAgent } from '@guiwei/shared';

import { maskIp } from './support.js';
import { normalizeUserCode } from './types.js';

/** 手机端展示的 PC 上下文（`pc_context` jsonb 形状）。 */
export interface PairPcContextValue {
  /** 用户可读标签（浏览器/系统摘要）。 */
  label: string;
  /** 浏览器/系统摘要。 */
  userAgentSummary: string;
  /** 脱敏 IP 摘要（不展示精确地址）。 */
  ipSummary: string | null;
  /** 发起时间（ISO-8601 UTC）。 */
  requestedAt: string;
  /** IP 的 SHA-256（仅用于“同一来源待批准票据上限”计数，不对外展示）。 */
  ipHash: string;
}

/**
 * 从 User-Agent 提取稳定的浏览器/系统摘要（不保存原始 UA）。
 *
 * 实现位于共享纯函数 `@guiwei/shared/pure`，客户端会话列表与服务端写入共用同一套规则；
 * 这里保留导出以维持扫码登录模块的既有导入路径。
 */
export { summarizeUserAgent };

/**
 * 构造 PC 上下文（手机展示 + 来源计数）。
 *
 * @param input UA、来源 IP、可选客户端标签与时间。
 * @returns 可直接作为 `pc_context` jsonb 写入的值。
 */
export function buildPairPcContext(input: {
  userAgent: string | undefined;
  ip: string | undefined;
  clientLabel?: string | undefined;
  now: Date;
}): PairPcContextValue {
  const userAgentSummary = summarizeUserAgent(input.userAgent);
  const ip = input.ip ?? '';
  return {
    label: input.clientLabel?.trim().slice(0, 60) || userAgentSummary,
    userAgentSummary,
    ipSummary: maskIp(ip === '' ? null : ip),
    requestedAt: input.now.toISOString(),
    ipHash: createHash('sha256').update(ip).digest('base64url'),
  };
}

/**
 * 解析数据库中的 `pc_context`（防御损坏/历史形状，不抛异常）。
 *
 * @param raw jsonb 读出的未知值。
 * @returns 归一化上下文；缺失字段使用安全默认值。
 */
export function parsePairPcContext(raw: unknown): {
  label: string;
  userAgentSummary: string;
  ipSummary: string | null;
  requestedAt: string;
} {
  const record = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  const label = typeof record['label'] === 'string' ? record['label'] : '未知设备';
  const userAgentSummary =
    typeof record['userAgentSummary'] === 'string' ? record['userAgentSummary'] : label;
  const ipSummary = typeof record['ipSummary'] === 'string' ? record['ipSummary'] : null;
  const requestedAt =
    typeof record['requestedAt'] === 'string' ? record['requestedAt'] : new Date(0).toISOString();
  return { label, userAgentSummary, ipSummary, requestedAt };
}

/** 读取上下文中用于来源计数的 IP 哈希（缺失时返回 null）。 */
export function readPairIpHash(raw: unknown): string | null {
  const record = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  return typeof record['ipHash'] === 'string' ? record['ipHash'] : null;
}

/**
 * 构造二维码内容：`<PUBLIC_ORIGIN>/pair#s=<qrSecret>&c=<userCode>`。
 *
 * @param publicOrigin 部署公开来源（配置已校验为 HTTPS 或本机开发地址）。
 * @param qrSecret 32 字节 base64url secret。
 * @param userCode 展示用用户码（`ABCD-EFGH`）。
 * @returns 完整 HTTPS URL；secret 只在 fragment。
 */
export function buildPairQrPayload(
  publicOrigin: string,
  qrSecret: string,
  userCode: string,
): string {
  const origin = publicOrigin.replace(/\/+$/u, '');
  return `${origin}/pair#s=${encodeURIComponent(qrSecret)}&c=${encodeURIComponent(normalizeUserCode(userCode))}`;
}
