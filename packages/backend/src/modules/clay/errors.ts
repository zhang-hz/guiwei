/**
 * Clay 模型域错误：稳定错误码、HTTP 状态映射与 Problem 形状辅助。
 *
 * 职责：service 在无 API 层依赖的前提下抛领域错误；路由层捕获后映射为 RFC 9457 Problem+JSON。
 * 新 `CLAY_*` 错误码在共享错误码注册表（packages/shared/src/error-codes.ts）补齐前先在本文件登记；
 * 复用码（NOT_FOUND/CONFLICT/PUBLISH_CONFLICT/...）与既有注册表语义一致。
 *
 * 权威文档：docs/progress/ai-clay-codegen/implementation/02-data-and-api.md §5（错误码）、
 * 07-backend-and-admin.md §4.5（HTTP 领域码 → Problem）。
 *
 * 约束：`detail` 不得含文件路径、源码正文、Prompt、Provider 原文或其他家庭信息。
 */

/** 本模块使用的错误码（新 CLAY_* + 复用既有码）。 */
export type ClayErrorCode =
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'MODEL_NAME_CONFLICT'
  | 'VALIDATION_FAILED'
  | 'FORBIDDEN'
  | 'INVALID_CURSOR'
  | 'PUBLISH_CONFLICT'
  | 'PREVIEW_CONFIRM_REQUIRED'
  | 'MODEL_NOT_REVIEWABLE'
  | 'MODEL_BUDGET_EXCEEDED'
  | 'CLAY_COMPILE_FAILED'
  | 'CLAY_GATE_FAILED'
  | 'CLAY_SOURCE_REJECTED'
  | 'CLAY_SOURCE_TOO_LARGE'
  | 'CLAY_IR_TOO_LARGE'
  | 'CLAY_REVISION_CONFLICT'
  | 'CLAY_REVISION_DUPLICATE'
  | 'CLAY_REVISION_UNAVAILABLE'
  | 'CLAY_ACTIVE_JOB'
  | 'CLAY_ASSET_MISSING'
  | 'CLAY_SOURCE_MISMATCH'
  | 'CLAY_MODEL_BINDING_INVALID'
  | 'CLAY_NOT_AUTHORABLE';

/** 错误码 → HTTP 状态码。 */
export const CLAY_ERROR_HTTP_STATUS: Readonly<Record<ClayErrorCode, number>> = Object.freeze({
  NOT_FOUND: 404,
  CONFLICT: 409,
  MODEL_NAME_CONFLICT: 409,
  VALIDATION_FAILED: 422,
  FORBIDDEN: 403,
  INVALID_CURSOR: 400,
  PUBLISH_CONFLICT: 409,
  PREVIEW_CONFIRM_REQUIRED: 409,
  MODEL_NOT_REVIEWABLE: 409,
  MODEL_BUDGET_EXCEEDED: 429,
  CLAY_COMPILE_FAILED: 422,
  CLAY_GATE_FAILED: 422,
  CLAY_SOURCE_REJECTED: 422,
  CLAY_SOURCE_TOO_LARGE: 413,
  CLAY_IR_TOO_LARGE: 413,
  CLAY_REVISION_CONFLICT: 409,
  CLAY_REVISION_DUPLICATE: 409,
  CLAY_REVISION_UNAVAILABLE: 422,
  CLAY_ACTIVE_JOB: 409,
  CLAY_ASSET_MISSING: 409,
  CLAY_SOURCE_MISMATCH: 422,
  CLAY_MODEL_BINDING_INVALID: 422,
  CLAY_NOT_AUTHORABLE: 409,
});

/** 结构化 issue（编译/门禁错误；写入 Problem.errors）。 */
export interface ClayIssue {
  /** 细码（如 CLAY_IMPORT_FORBIDDEN）。 */
  readonly code: string;
  /** 字段/行列路径。 */
  readonly path: string;
  /** 中文说明。 */
  readonly message: string;
  /** 修复提示（工具给 AI 用）。 */
  readonly hint?: string;
}

/** Clay 模型域错误（可跨 service 抛出，不依赖 HTTP 层）。 */
export class ClayDomainError extends Error {
  /** 稳定错误码。 */
  public readonly code: ClayErrorCode;
  /** 对应 HTTP 状态码。 */
  public readonly statusCode: number;
  /** 可展示中文详情。 */
  public readonly detail: string;
  /** 机器可读补充信息（errors/current/currentVersion 等）。 */
  public readonly details: Readonly<Record<string, unknown>>;

  /**
   * @param code 稳定错误码。
   * @param detail 中文详情。
   * @param details 机器可读补充信息。
   */
  public constructor(
    code: ClayErrorCode,
    detail: string,
    details: Readonly<Record<string, unknown>> = {},
  ) {
    super(`${code}: ${detail}`);
    this.name = 'ClayDomainError';
    this.code = code;
    this.statusCode = CLAY_ERROR_HTTP_STATUS[code];
    this.detail = detail;
    this.details = details;
  }
}

/**
 * 判断任意值是否为 Clay 领域错误。
 *
 * @param value 待判断值。
 * @returns 是则返回 true（跨 VM/序列化不稳定场景可用 code 判断）。
 */
export function isClayDomainError(value: unknown): value is ClayDomainError {
  return value instanceof ClayDomainError;
}

/** 资源不存在（跨家庭统一 404，不泄露存在性）。 */
export function clayResourceNotFound(what: string): ClayDomainError {
  return new ClayDomainError('NOT_FOUND', `${what}不存在`);
}

/** 通用状态冲突（条目状态不允许当前操作）。 */
export function clayConflict(detail: string): ClayDomainError {
  return new ClayDomainError('CONFLICT', detail);
}

/**
 * 同家庭模型同名（`uq_clay_models_family_name` 唯一索引冲突）。
 *
 * @returns 稳定 `MODEL_NAME_CONFLICT`（409）；前端据此给出可执行文案（改名或复用原模型），
 *   不再泛化为“家人刚更新过这个模型”的版本冲突。
 */
export function clayModelNameConflict(): ClayDomainError {
  return new ClayDomainError('MODEL_NAME_CONFLICT', '同一家庭已存在同名模型', {
    reason: 'name_exists',
  });
}

/** 入参/业务引用非法（schema 之外的状态/引用校验）。 */
export function clayValidationFailed(
  detail: string,
  issues: readonly ClayIssue[] = [],
): ClayDomainError {
  return new ClayDomainError('VALIDATION_FAILED', detail, {
    errors: issues.slice(0, 20).map((issue) => ({ code: issue.code, path: issue.path, message: issue.message })),
  });
}

/** 游标损坏或与筛选不匹配。 */
export function clayInvalidCursor(): ClayDomainError {
  return new ClayDomainError('INVALID_CURSOR', '游标非法或已过期，请刷新列表');
}

/** 当前角色不允许操作（管理端源码模式等）。 */
export function clayForbidden(detail: string): ClayDomainError {
  return new ClayDomainError('FORBIDDEN', detail);
}

/** 生成/修订预算耗尽。 */
export function clayBudgetExceeded(detail: string): ClayDomainError {
  return new ClayDomainError('MODEL_BUDGET_EXCEEDED', detail);
}

/** 编译失败（AST/求值/规范化；issues 为 05 章细码）。 */
export function clayCompileFailed(
  stage: string,
  issues: readonly ClayIssue[],
): ClayDomainError {
  return new ClayDomainError('CLAY_COMPILE_FAILED', `Clay 编译失败（${stage}）`, {
    stage,
    errors: issues.slice(0, 20),
  });
}

/** 硬门禁失败（几何/接触/颜色/尺寸/cue；issues 为 05 章细码）。 */
export function clayGateFailed(issues: readonly ClayIssue[]): ClayDomainError {
  return new ClayDomainError('CLAY_GATE_FAILED', 'Clay 模型未通过硬门禁', {
    errors: issues.slice(0, 20),
  });
}

/** source 被 AST 白名单拒绝。 */
export function claySourceRejected(issues: readonly ClayIssue[]): ClayDomainError {
  return new ClayDomainError('CLAY_SOURCE_REJECTED', '源码不满足受限 TSX 白名单', {
    errors: issues.slice(0, 20),
  });
}

/** source 超过 48KB。 */
export function claySourceTooLarge(bytes: number): ClayDomainError {
  return new ClayDomainError('CLAY_SOURCE_TOO_LARGE', 'source 超过 48KB 上限', { bytes });
}

/** IR 序列化超过 256KB。 */
export function clayIrTooLarge(bytes: number): ClayDomainError {
  return new ClayDomainError('CLAY_IR_TOO_LARGE', 'IR 超过 256KB 上限', { bytes });
}

/** 修订基线 revision 已过期。 */
export function clayRevisionConflict(current: {
  readonly modelId: string;
  readonly latestRevision: number | null;
  readonly activeJobId: string | null;
}): ClayDomainError {
  return new ClayDomainError(
    'CLAY_REVISION_CONFLICT',
    current.activeJobId === null
      ? '基线 revision 已过期，请刷新后重试'
      : '该模型已有进行中的生成任务，请等待完成',
    { current },
  );
}

/** 同内容 revision 已存在（revisionHash 去重）。 */
export function clayRevisionDuplicate(current: {
  readonly modelId: string;
  readonly revision: number;
  readonly revisionHash: string;
}): ClayDomainError {
  return new ClayDomainError('CLAY_REVISION_DUPLICATE', '相同内容的 revision 已存在', { current });
}

/** revision 不可用（未编译完成/已归档/不属于该模型）。 */
export function clayRevisionUnavailable(detail: string): ClayDomainError {
  return new ClayDomainError('CLAY_REVISION_UNAVAILABLE', detail);
}

/** 同模型已有进行中的生成/发布任务（单写者）。 */
export function clayActiveJob(jobId: string): ClayDomainError {
  return new ClayDomainError('CLAY_ACTIVE_JOB', '该模型已有进行中的任务', { jobId });
}

/** 发布前置资产缺失（缩略图/hero/4 技术视角/IR）。 */
export function clayAssetMissing(detail: string): ClayDomainError {
  return new ClayDomainError('CLAY_ASSET_MISSING', detail);
}

/** 发布并发冲突。 */
export function clayPublishConflict(detail: string): ClayDomainError {
  return new ClayDomainError('PUBLISH_CONFLICT', detail);
}

/** 家庭模型未完成预览确认即发布。 */
export function clayPreviewConfirmRequired(): ClayDomainError {
  return new ClayDomainError('PREVIEW_CONFIRM_REQUIRED', '家庭模型发布前必须完成预览确认');
}

/** 系统模型不允许家庭写入口操作。 */
export function clayNotAuthorable(): ClayDomainError {
  return new ClayDomainError('CLAY_NOT_AUTHORABLE', '系统模型不提供家庭生成/修订入口');
}

/** 系统模型审查/发布仅部署级 CLI。 */
export function clayModelNotReviewable(): ClayDomainError {
  return new ClayDomainError('MODEL_NOT_REVIEWABLE', '系统模型不提供家庭审查与发布入口');
}
