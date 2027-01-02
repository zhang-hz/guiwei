/**
 * 标签二维码载荷与几何常量（纯函数，无 I/O）。
 *
 * 职责：`url-v1` 是唯一二维码 profile：载荷 = `https://{origin}/s/{CODE}`。
 * 客户端 `/scan/code` 本地预检与服务端 `POST /codes/resolve` 共用本模块解析，
 * QR profile 常量（固定 v5、纠错 Q、37 模块 + 每边 2 模块静区、载荷上限 60 字节）与
 * 按标签尺寸适配的单模块点径（40×30 为 3 dots、60×40 为 5 dots）也在此冻结，
 * 渲染与断言只消费这里。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §4.9（标签域）、§7.19（标签与码）。
 *
 * 边界：不发起网络请求、不打开链接、不记录原文；不信任客户端分片；
 * 只做 URL/路径/码串校验，实体归属与生命周期由服务端查库判定。
 */

import { parseLabelCode, type LabelCodeParseErrorCode } from './label-code.js';

/** 载荷文本字节上限（ASCII 可打印）：生产 origin 49 字节；v5-Q 的最大字节容量即 60 字节。 */
export const QR_PAYLOAD_MAX_BYTES = 60;

/** 扫码原文长度上限（字节）；超过直接判 `CODE_INVALID`，不尝试解析。 */
export const SCAN_RAW_MAX_BYTES = 512;

/** 固定 QR 版本（url-v1）：v5-Q 在 37 模块下提供 60 字节容量。 */
export const QR_VERSION = 5;

/** 固定纠错级别（url-v1）：Q 级在 v5 的 37 模块下提供 60 字节容量。 */
export const QR_ERROR_CORRECTION = 'Q';

/** 版本 5 的模块数（不含静区）。 */
export const QR_MODULE_COUNT = 37;

/** 静区模块数（每边 2 模块；贴边布局的独立边距由渲染常量补齐）。 */
export const QR_QUIET_ZONE_MODULES = 2;

/** 含静区的总模块数：37 + 2×2 = 41。 */
export const QR_TOTAL_MODULES = QR_MODULE_COUNT + QR_QUIET_ZONE_MODULES * 2;

/**
 * 标签画布（`widthxheight` dots）→ QR 单模块 dots。
 *
 * @remarks 仅支持的两种标签尺寸有条目：40×30 用 3 dots（0.375mm），60×40 用 5 dots（0.625mm）；
 * 两个尺寸共用同一 v5-Q profile 与每边 2 模块静区，只按画布适配模块点径，不改变版本/纠错/容量。
 */
const QR_MODULE_DOTS_BY_LABEL_SIZE: Readonly<Record<string, number>> = Object.freeze({
  '320x240': 3,
  '480x320': 5,
});

/** 标签尺寸对应的 QR 几何（dots/mm）。 */
export interface LabelQrGeometry {
  /** 单模块 dots。 */
  readonly moduleDots: number;
  /** 每边静区 dots（2 模块）。 */
  readonly quietZoneDots: number;
  /** 含静区总模块数（41）。 */
  readonly totalModules: number;
  /** 含静区盒边长 dots。 */
  readonly boxDots: number;
  /** 含静区盒边长 mm（203dpi = 8 dots/mm）。 */
  readonly boxMm: number;
}

/**
 * 按标签画布尺寸解析 QR 几何。
 *
 * @param widthDots 标签宽（dots）。
 * @param heightDots 标签高（dots）。
 * @returns 该尺寸的 QR 几何；非支持尺寸返回 `null`。
 * @remarks 40×30 → 3 dots/模块、盒 123 dots；60×40 → 5 dots/模块、盒 205 dots。
 * 载荷上限、版本与纠错级别不随尺寸变化（v5-Q / 60 字节）。
 */
export function labelQrGeometryForSize(widthDots: number, heightDots: number): LabelQrGeometry | null {
  const moduleDots = QR_MODULE_DOTS_BY_LABEL_SIZE[`${widthDots}x${heightDots}`];
  if (moduleDots === undefined) return null;
  const quietZoneDots = QR_QUIET_ZONE_MODULES * moduleDots;
  const boxDots = QR_TOTAL_MODULES * moduleDots;
  return {
    moduleDots,
    quietZoneDots,
    totalModules: QR_TOTAL_MODULES,
    boxDots,
    boxMm: boxDots / 8,
  };
}

/** 公开壳路径前缀；唯一接受 `/s/{CODE}` 形态。 */
export const PUBLIC_CODE_PATH_PREFIX = '/s/';

/** 载荷解析失败原因：码串问题沿用码解析错误码，URL 形态问题统一 `CODE_INVALID`。 */
export type QrPayloadParseErrorCode = LabelCodeParseErrorCode;

/** 载荷解析成功结果。 */
export interface ParsedCodeQrPayload {
  /** 固定为 `true`。 */
  readonly ok: true;
  /** 解析出的 canonical 码串。 */
  readonly code: string;
}

/** 载荷解析失败结果。 */
export interface CodeQrPayloadParseFailure {
  /** 固定为 `false`。 */
  readonly ok: false;
  /** 稳定错误码：422 `CODE_INVALID` / 422 `CODE_CHECKSUM_FAILED`。 */
  readonly code: QrPayloadParseErrorCode;
  /** 中文说明；不含原始 URL 全文（日志与响应均不回显原文）。 */
  readonly message: string;
}

/** 载荷解析结果。 */
export type CodeQrPayloadParseResult = ParsedCodeQrPayload | CodeQrPayloadParseFailure;

/** 规范化后的公开 origin。 */
export interface NormalizedPublicOrigin {
  /** 规范化 origin：`https://host[:port]`，无尾斜杠、无路径/query/fragment。 */
  readonly origin: string;
}

/**
 * 解析部署 origin（服务端 `PUBLIC_ORIGIN` 与客户端 `location.origin` 共用口径）。
 *
 * @param value 配置或运行时 origin，例如 `https://abcde.example.invalid`。
 * @returns 规范化 origin；非法时返回 `null`。
 * @remarks 只接受 `http:`/`https:`、无路径（或仅根路径 `/`）、无 query/fragment/userinfo；
 * 生产必须 `https:` 由部署预检断言，本函数不区分环境。
 */
export function normalizePublicOrigin(value: string): NormalizedPublicOrigin | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return null;
  }
  if (url.username !== '' || url.password !== '') {
    return null;
  }
  if (url.pathname !== '/' || url.search !== '' || url.hash !== '') {
    return null;
  }
  return { origin: url.origin };
}

/**
 * 组装二维码载荷（`url-v1`）。
 *
 * @param origin 部署 PUBLIC_ORIGIN（可带尾斜杠；内部规范化）。
 * @param code canonical 码串；调用方须先通过 {@link parseLabelCode}。
 * @returns `https://{origin}/s/{CODE}`。
 * @throws RangeError origin 非法或码串非法（编程错误，不应出现在合法请求路径）。
 */
export function formatCodeQrPayload(origin: string, code: string): string {
  const normalized = normalizePublicOrigin(origin);
  if (normalized === null) {
    throw new RangeError('PUBLIC_ORIGIN 非法：必须是无路径/query/fragment 的 http(s) origin');
  }
  if (!parseLabelCode(code).ok) {
    throw new RangeError('二维码载荷只能编码合法标签码');
  }
  return `${normalized.origin}${PUBLIC_CODE_PATH_PREFIX}${code}`;
}

/** 把文本编码为 UTF-8 字节长度；不依赖 Node Buffer（浏览器与 Node 共用）。 */
function utf8ByteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

/** 判断文本是否全部为可打印 ASCII（载荷/原文只接受可打印字符）。 */
function isPrintableAscii(text: string): boolean {
  return /^[\x20-\x7e]+$/u.test(text);
}

/**
 * 解析二维码载荷（服务端权威 + 客户端本地预检共用）。
 *
 * @param raw 扫码原文或手输文本（本函数按 URL 形态解析；手输分支由调用方直接走码解析）。
 * @param expectedOrigin 期望 origin：客户端传 `location.origin`，服务端传 `PUBLIC_ORIGIN`。
 * @returns 成功返回 canonical 码串；失败返回稳定错误码。
 * @remarks 严格条件：trim 后 ≤512 字节且全可打印；`url.origin` 与 expected 完全相等；
 * pathname 严格匹配 `^/s/(CODE)$`；无 query/fragment/userinfo；CODE 正则 + 校验位。
 * 不跟随链接、不发起请求、不记录原文。
 */
export function parseCodeQrPayload(raw: string, expectedOrigin: string): CodeQrPayloadParseResult {
  const trimmed = raw.trim();
  if (trimmed.length === 0 || utf8ByteLength(trimmed) > SCAN_RAW_MAX_BYTES) {
    return { ok: false, code: 'CODE_INVALID', message: '不是归位标签' };
  }
  if (!isPrintableAscii(trimmed)) {
    return { ok: false, code: 'CODE_INVALID', message: '不是归位标签' };
  }
  const normalized = normalizePublicOrigin(expectedOrigin);
  if (normalized === null) {
    return { ok: false, code: 'CODE_INVALID', message: '部署地址无效' };
  }
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return { ok: false, code: 'CODE_INVALID', message: '不是归位标签' };
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    return { ok: false, code: 'CODE_INVALID', message: '不是归位标签' };
  }
  if (url.username !== '' || url.password !== '') {
    return { ok: false, code: 'CODE_INVALID', message: '不是归位标签' };
  }
  if (url.origin !== normalized.origin) {
    return { ok: false, code: 'CODE_INVALID', message: '不是归位标签' };
  }
  if (url.search !== '' || url.hash !== '') {
    return { ok: false, code: 'CODE_INVALID', message: '不是归位标签' };
  }
  const prefix = `${PUBLIC_CODE_PATH_PREFIX}`;
  if (!url.pathname.startsWith(prefix)) {
    return { ok: false, code: 'CODE_INVALID', message: '不是归位标签' };
  }
  const code = url.pathname.slice(prefix.length);
  if (code.includes('/')) {
    return { ok: false, code: 'CODE_INVALID', message: '不是归位标签' };
  }
  const parsed = parseLabelCode(code);
  if (!parsed.ok) {
    return { ok: false, code: parsed.code, message: parsed.message };
  }
  return { ok: true, code: parsed.code };
}
