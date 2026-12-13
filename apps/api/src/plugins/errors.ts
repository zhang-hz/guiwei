import {
  ERROR_CATALOG,
  ErrorCode as ErrorCodeSchema,
  PROBLEM_CONTENT_TYPE,
  type ChallengeState,
  type ErrorCode,
  type FieldError,
  type Problem,
} from '@guiwei/shared';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { ZodError } from 'zod';

import { getRequestContext } from '@guiwei/backend';

/**
 * Problem+JSON 错误映射。
 *
 * 职责：把领域错误、入参校验错误与未预期异常统一映射为 RFC 9457 `application/problem+json`
 * （data-and-api §6.2）：`code` 来自共享错误码注册表，`status` 与注册表一致，`requestId` 由
 * 请求上下文注入；5xx 只记录到日志，响应不含堆栈、SQL 与供应商原文。
 *
 * 约定：
 * - 领域错误只需在对象上提供 `{ statusCode, code, detail }` 结构（如 JobDomainError/RunDomainError），
 *   本模块不直接依赖业务模块类型；
 * - 错误码未登记、状态码不一致视为实现缺陷，映射为 500 `INTERNAL` 并记录。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §6.2、§8。
 */

/** Problem 扩展字段（按错误码按需携带）。 */
export interface ProblemExtension {
  /** 字段级错误（VALIDATION_FAILED/领域 422）；与共享 Problem schema 的可变数组类型对齐。 */
  readonly errors?: FieldError[];
  /** 409 CONFLICT 的当前资源摘要。 */
  readonly current?: unknown;
  /** 409 CONFLICT 的当前版本。 */
  readonly currentVersion?: number;
  /** 库存不足的剩余量。 */
  readonly remaining?: number;
  /** 库存不足的请求量。 */
  readonly requested?: number;
  /** 降级出口提示（manual/keyword/basic_stats）。 */
  readonly fallback?: 'manual' | 'keyword' | 'basic_stats';
  /** 限流/配额后的建议等待秒数。 */
  readonly retryAfter?: number;
  /** 挑战失败分类；仅 401 `AUTH_CHALLENGE_INVALID`，前端据此决定是否换新挑战重试。 */
  readonly challengeState?: ChallengeState;
  /** 发行链/Profile 缺口清单；导出缺口与 preflight 缺口携带。 */
  readonly gaps?: {
    kind: string;
    modelId?: string;
    fromDigest?: string;
    itemId?: string;
    detail: string;
  }[];
  /** 模型库导入冲突清单；仅 `MODEL_RELEASE_CONFLICT` 携带。 */
  readonly conflicts?: {
    kind: string;
    modelId?: string;
    itemId?: string;
    detail: string;
  }[];
}

/** 可安全映射为 Problem 的应用错误。 */
export class HttpError extends Error {
  /** 稳定错误码。 */
  readonly code: ErrorCode;
  /** 与错误码注册表一致的 HTTP 状态码。 */
  readonly statusCode: number;
  /** 可读详情（仅开发与兜底）。 */
  readonly detail: string;
  /** 扩展字段。 */
  readonly extension: ProblemExtension;

  /**
   * @param code 稳定错误码。
   * @param detail 详情说明。
   * @param extension 扩展字段。
   */
  constructor(code: ErrorCode, detail: string, extension: ProblemExtension = {}) {
    super(`${code}: ${detail}`);
    this.name = 'HttpError';
    this.code = code;
    this.statusCode = ERROR_CATALOG[code].httpStatus;
    this.detail = detail;
    this.extension = extension;
  }
}

/** 数据库约束错误映射结果。 */
export interface MappedDatabaseError {
  /** 映射后的稳定错误码。 */
  readonly code: ErrorCode;
  /** 对外可读详情（不含 SQL/表名/约束名）。 */
  readonly detail: string;
}

/**
 * 把 PostgreSQL 约束违反映射为稳定 Problem 错误。
 *
 * @param error 任意错误值。
 * @returns 可映射时返回错误码/详情；非 PostgreSQL 约束错误或其它约束返回 null。
 * @remarks
 * 删除模型/发行物时应用层引用守卫已覆盖绑定、未终结 target 与活跃 run；若并发写入或软删物品
 * 使守卫漏判，数据库外键 RESTRICT（23503）是最后防线。这里映射为 409 `MODEL_IN_USE` 而不是
 * 500，保持删除冲突语义稳定。其它约束（唯一/CHECK 等）继续走各自的领域映射或 500。
 */
export function mapDatabaseConstraintError(error: unknown): MappedDatabaseError | null {
  if (typeof error !== 'object' || error === null) {
    return null;
  }
  const code = (error as { code?: unknown }).code;
  if (code !== '23503') {
    return null;
  }
  return {
    code: 'MODEL_IN_USE',
    detail: '删除前仍存在外部引用（物品绑定或关联记录），请刷新后重试',
  };
}

/** 判断错误对象是否具备领域 Problem 形状（由业务模块错误类提供）。 */
interface DomainProblemError {
  readonly statusCode: number;
  readonly code: string;
  readonly detail: string;
}

/**
 * 判断是否为可映射的领域错误。
 *
 * @param error 任意错误值。
 * @returns 具备 `{statusCode, code, detail}` 且 code 已登记时返回 true。
 */
function isDomainProblemError(error: unknown): error is DomainProblemError {
  if (typeof error !== 'object' || error === null) {
    return false;
  }
  const candidate = error as { statusCode?: unknown; code?: unknown; detail?: unknown };
  return (
    typeof candidate.statusCode === 'number' &&
    typeof candidate.code === 'string' &&
    typeof candidate.detail === 'string' &&
    ErrorCodeSchema.safeParse(candidate.code).success
  );
}

/**
 * 构造 Problem 对象。
 *
 * @param code 错误码。
 * @param detail 详情。
 * @param requestId 请求标识。
 * @param extension 扩展字段。
 * @param instance 可选实例 URI（请求路径）。
 * @returns Problem+JSON 结构。
 */
export function buildProblem(
  code: ErrorCode,
  detail: string,
  requestId: string,
  extension: ProblemExtension = {},
  instance?: string,
): Problem {
  return {
    type: `https://ab.invalid/errors/${code}`,
    title: code,
    status: ERROR_CATALOG[code].httpStatus,
    code,
    detail,
    requestId,
    ...(instance === undefined ? {} : { instance }),
    ...extension,
  };
}

/**
 * 发送 Problem+JSON 响应。
 *
 * @param reply Fastify 响应对象。
 * @param problem Problem 结构。
 */
export function sendProblem(reply: FastifyReply, problem: Problem): void {
  // 配额/限流 429 必须携带 Retry-After（§6.7）；配额缺省按 60s 建议，优先使用流程给出的 retryAfter。
  if (problem.code === 'QUOTA_EXCEEDED' || problem.code === 'RATE_LIMITED') {
    const retryAfter = (problem as { readonly retryAfter?: unknown }).retryAfter;
    reply.header('retry-after', String(typeof retryAfter === 'number' && retryAfter > 0 ? Math.ceil(retryAfter) : 60));
  }
  reply
    .code(problem.status)
    .type(`${PROBLEM_CONTENT_TYPE}; charset=utf-8`)
    .header('cache-control', 'no-store')
    .send(problem);
}

/**
 * 注册全局错误处理器与 404 处理器。
 *
 * @param app Fastify 实例。
 */
export function registerErrorHandler(app: FastifyInstance): void {
  app.setNotFoundHandler((request, reply) => {
    const requestId = getRequestContext()?.requestId ?? request.id;
    sendProblem(
      reply,
      buildProblem('NOT_FOUND', '请求的资源不存在', requestId, {}, request.url),
    );
  });

  app.setErrorHandler((error, request, reply) => {
    const requestId = getRequestContext()?.requestId ?? request.id;

    if (error instanceof HttpError) {
      sendProblem(
        reply,
        buildProblem(error.code, error.detail, requestId, error.extension, request.url),
      );
      return;
    }

    if (error instanceof ZodError) {
      const fieldErrors = error.issues.map((issue) => ({
        path: issue.path.join('.'),
        message: issue.message,
      }));
      sendProblem(
        reply,
        buildProblem('VALIDATION_FAILED', '请求参数校验失败', requestId, { errors: fieldErrors }, request.url),
      );
      return;
    }

    if (isDomainProblemError(error)) {
      const code = error.code as ErrorCode;
      const extension = (error as { extension?: ProblemExtension }).extension ?? {};
      if (code === 'AUTH_CHALLENGE_INVALID') {
        // 挑战失败按原因留痕：state 为对外分类，diagnostic 为内部细分（不含挑战/凭据原文）。
        const diagnostic = (error as { diagnostic?: unknown }).diagnostic;
        app.deps.logger.warn(
          {
            requestId,
            method: request.method,
            route: request.url,
            challengeState: (extension as { challengeState?: unknown }).challengeState,
            challengeReason: typeof diagnostic === 'string' ? diagnostic : undefined,
          },
          '认证挑战校验失败',
        );
      }
      sendProblem(reply, buildProblem(code, error.detail, requestId, extension, request.url));
      return;
    }

    const fastifyError = error as { code?: unknown; message?: unknown };
    const errorCode = typeof fastifyError.code === 'string' ? fastifyError.code : '';
    if (errorCode === 'FST_ERR_CTP_BODY_TOO_LARGE') {
      sendProblem(reply, buildProblem('PAYLOAD_TOO_LARGE', '请求体超过大小上限', requestId));
      return;
    }
    if (errorCode === 'FST_ERR_CTP_INVALID_MEDIA_TYPE' || errorCode === 'FST_ERR_CTP_INVALID_CONTENT_LENGTH') {
      sendProblem(reply, buildProblem('UNSUPPORTED_FORMAT', '不支持的请求内容类型或长度', requestId));
      return;
    }
    if (errorCode === 'FST_ERR_CTP_EMPTY_JSON_BODY') {
      sendProblem(reply, buildProblem('VALIDATION_FAILED', 'JSON 请求体为空或无法解析', requestId));
      return;
    }
    // parser 层客户端错误统一映射为 4xx Problem，绝不落 500：JSON 非法（Fastify 自带 statusCode=400）
    // 本项目统一用 VALIDATION_FAILED（注册表 httpStatus=422，语义为请求体校验失败），不新增/篡改错误码。
    if (errorCode === 'FST_ERR_CTP_INVALID_JSON_BODY') {
      sendProblem(reply, buildProblem('VALIDATION_FAILED', 'JSON 请求体不是合法 JSON', requestId));
      return;
    }
    // 兜底：Fastify 内容类型解析器的其它 4xx（未来版本新增 FST_ERR_CTP_*）同样按请求体校验失败处理，
    // 避免客户端错误被误报为服务端 500；仅在已知专用映射之后生效。
    if (errorCode.startsWith('FST_ERR_CTP_')) {
      sendProblem(reply, buildProblem('VALIDATION_FAILED', '请求体无法解析或格式不符合要求', requestId));
      return;
    }

    const databaseProblem = mapDatabaseConstraintError(error);
    if (databaseProblem !== null) {
      app.deps.logger.warn(
        { requestId, method: request.method, route: request.url },
        '数据库外键约束拒绝（删除守卫防御映射）',
      );
      sendProblem(
        reply,
        buildProblem(databaseProblem.code, databaseProblem.detail, requestId, {}, request.url),
      );
      return;
    }

    app.deps.logger.error(
      { err: error, method: request.method, route: request.url, requestId },
      '未预期异常',
    );
    sendProblem(reply, buildProblem('INTERNAL', '服务内部错误，请稍后用 requestId 排查', requestId));
  });
}
