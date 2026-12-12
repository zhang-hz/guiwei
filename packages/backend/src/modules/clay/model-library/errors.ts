/**
 * 模型库领域错误：稳定错误码 + HTTP 状态 + Problem 扩展字段。
 *
 * 职责：把失败矩阵（`docs/architecture/implementation/model-library.md` §12）固化为单一错误类型，
 * 供服务层抛出、API 错误处理器按 `{statusCode, code, detail, extension}` 映射为 Problem+JSON。
 *
 * 边界：不依赖 Fastify、不构造响应；错误码必须是共享注册表中已登记的 `MODEL_*`/通用码。
 * 禁止：未登记码、HTTP 500 包装、泄露 SQL/堆栈/存储路径/其他家庭标识。
 *
 * 权威文档：`docs/architecture/implementation/model-library.md` §11.7、§12；
 * `docs/architecture/implementation/data-and-api.md` §8。
 */
import { ERROR_CODES, ERROR_CATALOG, type ErrorCodeValue } from '@guiwei/shared';

/** 模型库 Problem 扩展字段（与 API 错误处理器共享形状）。 */
export interface ModelLibraryErrorExtension {
  /** 字段级错误（VALIDATION_FAILED/领域 422）。 */
  readonly errors?: readonly { readonly path: string; readonly message: string }[];
  /** 409 CONFLICT 的当前资源摘要。 */
  readonly current?: unknown;
  /** 409 CONFLICT 的当前实体版本。 */
  readonly currentVersion?: number;
  /** MODEL_IN_USE 的引用计数。 */
  readonly references?: {
    readonly bindings: number;
    readonly activeTargets: number;
    readonly activeRuns: number;
  };
  /** MODEL_RELEASE_CONFLICT 的冲突清单。 */
  readonly conflicts?: readonly {
    readonly kind: string;
    readonly modelId?: string;
    readonly itemId?: string;
    readonly detail: string;
  }[];
  /** MODEL_REVISION_NOT_PUBLISHABLE 导出缺口与 preflight 缺口清单。 */
  readonly gaps?: readonly {
    readonly kind: string;
    readonly modelId?: string;
    readonly fromDigest?: string;
    readonly itemId?: string;
    readonly detail: string;
  }[];
}

/**
 * 模型库领域错误。
 *
 * @remarks API 错误处理器按 `{statusCode, code, detail, extension}` 结构识别领域错误，
 * 因此本类不继承任何传输层类型。`statusCode` 恒由共享错误码注册表推导，避免同一码多状态。
 */
export class ModelLibraryError extends Error {
  /** 稳定错误码（已登记）。 */
  public readonly code: ErrorCodeValue;
  /** 与错误码注册表一致的 HTTP 状态码。 */
  public readonly statusCode: number;
  /** 可读详情（不含敏感信息）。 */
  public readonly detail: string;
  /** Problem 扩展字段。 */
  public readonly extension: ModelLibraryErrorExtension;

  /**
   * @param code 已登记错误码。
   * @param detail 可读详情。
   * @param extension Problem 扩展字段。
   */
  public constructor(code: ErrorCodeValue, detail: string, extension: ModelLibraryErrorExtension = {}) {
    super(`${code}: ${detail}`);
    this.name = 'ModelLibraryError';
    this.code = code;
    this.statusCode = ERROR_CATALOG[code].httpStatus;
    this.detail = detail;
    this.extension = extension;
  }
}

/**
 * 判断错误码是否已登记。
 *
 * @param code 候选错误码。
 * @returns 已登记返回 true。
 */
export function isRegisteredModelLibraryErrorCode(code: string): code is ErrorCodeValue {
  return (ERROR_CODES as readonly string[]).includes(code);
}

/** 模型不存在或对执行者不可见（跨家庭统一 404）。 */
export function modelNotFound(): ModelLibraryError {
  return new ModelLibraryError('NOT_FOUND', '模型不存在或不可见');
}

/** revision 不存在或不属于该模型。 */
export function revisionNotFound(): ModelLibraryError {
  return new ModelLibraryError('NOT_FOUND', 'revision 不存在或不属于该模型');
}

/** 资产不存在或对执行者不可见。 */
export function assetNotFound(): ModelLibraryError {
  return new ModelLibraryError('NOT_FOUND', '资产不存在或不可见');
}

/** target 不存在或不属于该模型。 */
export function targetNotFound(): ModelLibraryError {
  return new ModelLibraryError('NOT_FOUND', 'target 不存在或不属于该模型');
}

/** batch 不存在或不可见。 */
export function batchNotFound(): ModelLibraryError {
  return new ModelLibraryError('NOT_FOUND', '批次不存在或不可见');
}

/** run 不存在或不可见。 */
export function runNotFound(): ModelLibraryError {
  return new ModelLibraryError('NOT_FOUND', 'run 不存在或不可见');
}

/** 管理命令无权限。 */
export function forbidden(detail: string): ModelLibraryError {
  return new ModelLibraryError('FORBIDDEN', detail);
}

/** 作用域与家庭/命令不匹配。 */
export function scopeInvalid(detail: string): ModelLibraryError {
  return new ModelLibraryError('MODEL_SCOPE_INVALID', detail);
}

/** 实体版本前置失败（`If-Match` 不匹配），携带当前版本。 */
export function versionConflict(currentVersion: number): ModelLibraryError {
  return new ModelLibraryError('CONFLICT', '资源版本已变化，请刷新后重试', { currentVersion });
}

/** 同模型已有未终结 target / target 已有 run / 状态不允许。 */
export function targetConflict(detail: string): ModelLibraryError {
  return new ModelLibraryError('MODEL_TARGET_CONFLICT', detail);
}

/** Run 已进入不可取消的终态。 */
export function runNotCancelable(): ModelLibraryError {
  return new ModelLibraryError('MODEL_RUN_NOT_CANCELABLE', 'Run 已进入终态，不可取消');
}

/** 审核状态前置不满足或并发审核后到者。 */
export function reviewConflict(detail: string): ModelLibraryError {
  return new ModelLibraryError('MODEL_REVIEW_CONFLICT', detail);
}

/** 发布门禁不满足。 */
export function revisionNotPublishable(detail: string): ModelLibraryError {
  return new ModelLibraryError('MODEL_REVISION_NOT_PUBLISHABLE', detail);
}

/** 提升前置不满足。 */
export function notPromotable(detail: string): ModelLibraryError {
  return new ModelLibraryError('MODEL_NOT_PROMOTABLE', detail);
}

/** 硬删除命中引用。 */
export function modelInUse(references: {
  readonly bindings: number;
  readonly activeTargets: number;
  readonly activeRuns: number;
}): ModelLibraryError {
  return new ModelLibraryError(
    'MODEL_IN_USE',
    '模型仍有物品绑定或活跃工作台记录，需先解绑/取消后再删除',
    { references },
  );
}

/** 资产摘要/大小/校验不一致或 revision 资产缺失。 */
export function assetInvalid(detail: string): ModelLibraryError {
  return new ModelLibraryError('MODEL_ASSET_INVALID', detail);
}

/** 依赖尚未就绪（内容链端口/绑定物理列等）。 */
export function notReady(detail: string): ModelLibraryError {
  return new ModelLibraryError('NOT_READY', detail);
}

/** 分页游标损坏或与筛选组合不匹配。 */
export function invalidCursor(): ModelLibraryError {
  return new ModelLibraryError('INVALID_CURSOR', '分页游标损坏或与当前筛选组合不匹配');
}

/** 请求语义非法（作用域外的参数组合等）。 */
export function validationFailed(detail: string): ModelLibraryError {
  return new ModelLibraryError('VALIDATION_FAILED', detail);
}

/** 发行物格式版本、manifest 摘要、结构或资产校验失败（422）。 */
export function releaseInvalid(detail: string): ModelLibraryError {
  return new ModelLibraryError('MODEL_RELEASE_INVALID', detail);
}

/** 发行物导入冲突（整包失败，附冲突清单）。 */
export function releaseConflict(
  conflicts: readonly {
    readonly kind: string;
    readonly modelId?: string;
    readonly itemId?: string;
    readonly detail: string;
  }[],
): ModelLibraryError {
  return new ModelLibraryError(
    'MODEL_RELEASE_CONFLICT',
    '发行物与目标环境存在冲突，整包不应用；请先处置冲突后重新预演',
    { conflicts },
  );
}

/** apply 前目标状态变化，计划摘要不一致。 */
export function releasePlanStale(): ModelLibraryError {
  return new ModelLibraryError(
    'MODEL_RELEASE_PLAN_STALE',
    '目标环境状态已变化，导入计划摘要不匹配；请重新预演',
  );
}

/** 全局模型库写锁被其他导入/切换占用。 */
export function releaseLocked(): ModelLibraryError {
  return new ModelLibraryError(
    'MODEL_RELEASE_LOCKED',
    '模型库环境级写操作正在进行，请稍后重试',
  );
}

/** RuntimeProfile cutover 存在缺口。 */
export function profilePreflightGap(
  gaps: readonly {
    readonly kind: string;
    readonly modelId?: string;
    readonly fromDigest?: string;
    readonly itemId?: string;
    readonly detail: string;
  }[],
): ModelLibraryError {
  return new ModelLibraryError(
    'MODEL_PROFILE_PREFLIGHT_GAP',
    'RuntimeProfile 升级存在缺口，补齐内容或映射后重新 preflight',
    { gaps },
  );
}

/** cutover 计划摘要或映射与当前状态不一致。 */
export function profilePlanStale(): ModelLibraryError {
  return new ModelLibraryError(
    'MODEL_PROFILE_PLAN_STALE',
    'RuntimeProfile 计划摘要或映射与当前状态不一致；请重新 preflight',
  );
}

/** 导出前置不满足（当前 revision 缺失/非当前 profile/资产缺失），附缺口清单。 */
export function revisionNotPublishableWithGaps(
  gaps: readonly {
    readonly kind: string;
    readonly modelId?: string;
    readonly fromDigest?: string;
    readonly detail: string;
  }[],
): ModelLibraryError {
  return new ModelLibraryError(
    'MODEL_REVISION_NOT_PUBLISHABLE',
    '当前系统集存在不可导出的模型；请补齐审核、RuntimeProfile 或资产后重试',
    { gaps },
  );
}
