import type { FastifyInstance } from 'fastify';

import { applyRateLimitHeaders } from '../plugins/rate-limit.js';
import { resolveClientIp } from '../plugins/client-ip.js';
import { HttpError } from '../plugins/errors.js';
import {
  CSP_REPORT_CONTENT_TYPES,
  CSP_REPORT_PATH,
  parseContentType,
} from '../plugins/request-security.js';
import { recordSecurityEvent } from '../plugins/security-audit.js';

/**
 * 内容安全策略（CSP）违规报告接收端点。
 *
 * 职责：接收浏览器按 CSP `report-uri` 发送的违规报告（经典 `application/csp-report` 与
 * Reporting API `application/reports+json`），把脱敏后的指令、被拦截资源路径与文档路径写入
 * `audit_logs`（`security.csp.violation`）并记录一条结构化日志，供报告模式收集与强制后的
 * 运行观察使用。
 *
 * 安全边界：
 * - 端点不鉴权、不改变业务状态，因此不受写请求 Origin 校验约束；由本路由按来源 IP 限流，
 *   并限制请求体大小（16KB）与单批报告数；
 * - 只保留路径部分（丢弃 query/fragment、控制字符与脚本样本），不记录 Cookie、请求体原文或
 *   `script-sample`，报告内容不能成为新的注入面；
 * - 审计写入失败只记日志，响应仍为 204（浏览器不重试报告）。
 *
 * 依赖方向：只依赖共享 API 基路径、传输层限流/错误/来源与审计插件；不依赖业务模块。
 *
 * 权威文档：`docs/architecture/backend/auth-and-security.md` §9.3；
 * `docs/architecture/operations/runtime-security-design.md` §2.1。
 */

/** 报告接收端点单请求体上限（字节）。 */
export const CSP_REPORT_MAX_BYTES = 16 * 1024;

/** 每来源每窗口允许的报告请求数。 */
export const CSP_REPORT_RATE_LIMIT = 30;

/** 报告限流窗口（毫秒）。 */
export const CSP_REPORT_WINDOW_MS = 60_000;

/** 单请求最多处理的违规报告数。 */
const MAX_REPORTS_PER_REQUEST = 10;

/** 单个引用字段落库最大长度。 */
const MAX_REFERENCE_LENGTH = 256;

/** 单行最多保留的指令/资源样本数。 */
const MAX_SAMPLES = 5;

/** 脱敏后的 CSP 违规报告。 */
interface CspViolation {
  /** 生效指令（`effective-directive` 优先，回退 `violated-directive`）。 */
  readonly directive: string;
  /** 被拦截资源引用（只保留路径）。 */
  readonly blockedUri: string;
  /** 触发违规的文档路径。 */
  readonly documentUri: string;
  /** 来源文件路径。 */
  readonly sourceFile: string;
  /** 浏览器处置：`enforce` 或 `report`。 */
  readonly disposition: 'enforce' | 'report' | 'unknown';
}

/** 截断字符串。 */
function truncate(value: string, maxLength: number): string {
  return value.length <= maxLength ? value : value.slice(0, maxLength);
}

/** 去掉控制字符，避免审计/日志出现换行注入。 */
function stripControl(value: string): string {
  let output = '';
  for (const character of value) {
    const code = character.codePointAt(0) ?? 0;
    if (code >= 0x20 && code !== 0x7f) {
      output += character;
    }
  }
  return output;
}

/**
 * 把浏览器给出的引用收敛为安全路径。
 *
 * @param value 原始字段（通常为绝对 URL，也可能是 `inline`/`eval`/`data` 等关键字）。
 * @returns 去 query/fragment、去控制字符并截断后的字符串；非字符串返回空串。
 */
export function sanitizeCspReference(value: unknown): string {
  if (typeof value !== 'string') {
    return '';
  }
  const withoutQuery = value.split('?')[0]?.split('#')[0] ?? '';
  return truncate(stripControl(withoutQuery).trim(), MAX_REFERENCE_LENGTH);
}

/** 指令名只接受 CSP 指令字符集。 */
function sanitizeDirective(value: unknown): string {
  if (typeof value !== 'string') {
    return 'unknown';
  }
  const first = value.trim().split(/\s+/u)[0] ?? '';
  return /^[a-z0-9-]{1,64}$/iu.test(first) ? first.toLowerCase() : 'unknown';
}

/** 处置只接受浏览器定义的两种值。 */
function sanitizeDisposition(value: unknown): CspViolation['disposition'] {
  return value === 'enforce' || value === 'report' ? value : 'unknown';
}

/** 把单条报告对象收敛为 {@link CspViolation}；非对象返回 null。 */
function toViolation(input: unknown): CspViolation | null {
  if (typeof input !== 'object' || input === null) {
    return null;
  }
  const record = input as Record<string, unknown>;
  const body =
    typeof record['body'] === 'object' && record['body'] !== null
      ? (record['body'] as Record<string, unknown>)
      : record;
  const directive = sanitizeDirective(body['effective-directive'] ?? body['violated-directive']);
  const blockedUri = sanitizeCspReference(body['blocked-uri']);
  const documentUri = sanitizeCspReference(body['document-uri']);
  const sourceFile = sanitizeCspReference(body['source-file']);
  const disposition = sanitizeDisposition(body['disposition']);
  if (directive === 'unknown' && blockedUri === '' && documentUri === '') {
    return null;
  }
  return { directive, blockedUri, documentUri, sourceFile, disposition };
}

/**
 * 解析并脱敏 CSP 报告请求体。
 *
 * @param body Fastify 已解析的报告体（字符串或对象）。
 * @returns 最多 {@link MAX_REPORTS_PER_REQUEST} 条违规；无法识别时为空数组。
 */
export function parseCspReportPayload(body: unknown): CspViolation[] {
  let payload: unknown = body;
  if (typeof body === 'string') {
    try {
      payload = JSON.parse(body) as unknown;
    } catch {
      return [];
    }
  }
  const candidates: unknown[] = [];
  if (Array.isArray(payload)) {
    for (const item of payload) {
      if (
        typeof item === 'object' &&
        item !== null &&
        (item as Record<string, unknown>)['type'] === 'csp-violation'
      ) {
        candidates.push(item);
      }
    }
  } else if (typeof payload === 'object' && payload !== null) {
    const legacy = (payload as Record<string, unknown>)['csp-report'];
    candidates.push(legacy ?? payload);
  }
  const violations: CspViolation[] = [];
  for (const candidate of candidates.slice(0, MAX_REPORTS_PER_REQUEST)) {
    const violation = toViolation(candidate);
    if (violation !== null) {
      violations.push(violation);
    }
  }
  return violations;
}

/** 去重后截断样本列表。 */
function uniqueSamples(values: readonly string[]): string[] {
  return [...new Set(values.filter((value) => value !== ''))].slice(0, MAX_SAMPLES);
}

/**
 * 注册 CSP 报告接收路由。
 *
 * @param app Fastify 实例。
 */
export function registerSecurityRoutes(app: FastifyInstance): void {
  for (const contentType of CSP_REPORT_CONTENT_TYPES) {
    app.addContentTypeParser(contentType, { parseAs: 'string', bodyLimit: CSP_REPORT_MAX_BYTES }, (_request, body, done) => {
      done(null, body);
    });
  }

  app.post(CSP_REPORT_PATH, { bodyLimit: CSP_REPORT_MAX_BYTES }, async (request, reply) => {
    const ip = resolveClientIp(request) ?? 'unknown';
    const decision = app.deps.rateLimiter.consume(
      `security.csp-report:${ip}`,
      CSP_REPORT_RATE_LIMIT,
      CSP_REPORT_WINDOW_MS,
    );
    applyRateLimitHeaders(reply, decision, CSP_REPORT_RATE_LIMIT);
    if (!decision.allowed) {
      throw new HttpError('RATE_LIMITED', 'CSP 报告过于频繁，请稍后重试', {
        retryAfter: decision.retryAfterSeconds,
      });
    }

    const contentTypeHeader = request.headers['content-type'];
    const mime = typeof contentTypeHeader === 'string' ? parseContentType(contentTypeHeader)?.mime : undefined;
    if (mime === undefined || !(CSP_REPORT_CONTENT_TYPES as readonly string[]).includes(mime)) {
      throw new HttpError('UNSUPPORTED_FORMAT', 'CSP 报告端点只接受浏览器报告内容类型');
    }

    const violations = parseCspReportPayload(request.body);
    if (violations.length > 0) {
      const directives = uniqueSamples(violations.map((violation) => violation.directive));
      const blockedUris = uniqueSamples(violations.map((violation) => violation.blockedUri));
      const documentUris = uniqueSamples(violations.map((violation) => violation.documentUri));
      const dispositions = uniqueSamples(violations.map((violation) => violation.disposition));
      app.deps.logger.warn(
        {
          event: 'security.csp.violation',
          requestId: request.id,
          reportCount: violations.length,
          directives,
          blockedUris,
          documentUris,
          dispositions,
        },
        '内容安全策略违规报告',
      );
      await recordSecurityEvent(app.deps, request, {
        action: 'security.csp.violation',
        result: 'failure',
        failureCode: 'CSP_VIOLATION',
        summary: {
          reportCount: violations.length,
          directives,
          blockedUris,
          documentUris,
          dispositions,
        },
      });
    }

    reply.code(204).header('cache-control', 'no-store').send();
  });
}
