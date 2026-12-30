/**
 * 标签域错误与校验结果（服务端唯一实现）。
 *
 * 职责：把码/模板/记录写路径的领域失败收敛为可映射 Problem+JSON 的 `LabelDomainError`
 * （`{code, statusCode, detail, extension.errors[]}`），并为 422 领域校验提供「聚合全部阻断项」
 * 的统一结构；路由层不再重复构造错误码。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §8（错误码注册表）、
 * §6.2（Problem+JSON 与 errors[]）。
 *
 * 边界：不依赖 Fastify；HTTP 状态码与共享 `ERROR_CATALOG` 保持一致（`ERROR_CATALOG[code].httpStatus`）。
 * 不负责把错误渲染为响应体（API 错误插件负责）。
 *
 * 关键不变量：
 * - 错误码只能取共享注册表中已登记的标签域/复用码，禁止自造字符串；
 * - `errors[]` 是字段级阻断列表，至少一条，顺序稳定（按校验执行顺序）；
 * - 跨家庭一律 404（`CODE_NOT_FOUND`/`NOT_FOUND`），不泄露存在性。
 */
import { ERROR_CATALOG, type ErrorCode } from '@guiwei/shared';

/** 422 领域校验的字段级阻断项（映射 Problem.errors[] 与批量逐项 errors[]）。 */
export interface LabelFieldIssue {
  /** 稳定阻断码（LABEL_* / CODE_* 之一）。 */
  readonly code: ErrorCode;
  /** 关联字段/槽位或 `codeIds[i]` 路径；无关联时省略。 */
  readonly field?: string;
  /** 中文说明；用户可见，不含内部标识。 */
  readonly message: string;
}

/**
 * 标签域错误：可被 API 全局错误处理器映射为 Problem+JSON。
 *
 * @remarks `extension.errors` 为字段级阻断列表（422 聚合）；其余扩展字段按错误码可选。
 */
export class LabelDomainError extends Error {
  /** 稳定错误码。 */
  readonly code: ErrorCode;

  /** 与共享注册表一致的 HTTP 状态码。 */
  readonly statusCode: number;

  /** 可读详情。 */
  readonly detail: string;

  /** Problem 扩展字段（`errors[]`/`retryAfter` 等）。 */
  readonly extension: Record<string, unknown>;

  /**
   * @param code 稳定错误码（必须在共享注册表登记）。
   * @param detail 可读详情。
   * @param extension Problem 扩展字段（422 领域校验用 `errors`）。
   */
  constructor(code: ErrorCode, detail: string, extension: Record<string, unknown> = {}) {
    super(`${code}: ${detail}`);
    this.name = 'LabelDomainError';
    this.code = code;
    this.statusCode = ERROR_CATALOG[code].httpStatus;
    this.detail = detail;
    this.extension = extension;
  }
}

/**
 * 构造 422 聚合校验错误。
 *
 * @param issues 阻断项（至少一条）；`errors[]` 全部返回，不只首条。
 * @returns 错误码取首条阻断项的 `code`，`errors` 为 `{path,message}` 映射。
 */
export function validationFailed(issues: readonly LabelFieldIssue[]): LabelDomainError {
  const first = issues[0];
  const code = first?.code ?? 'VALIDATION_FAILED';
  return new LabelDomainError(code, first?.message ?? '标签参数校验失败', {
    errors: issues.map((issue) => ({
      path: issue.field ?? '',
      message: issue.message,
      code: issue.code,
    })),
  });
}

/**
 * 模板/尺寸/字段校验失败（422）：阻断项可能混合多个错误码，响应 `code` 取首条。
 *
 * @param issues 至少一条阻断项。
 * @returns 标签域错误。
 */
export function labelValidationFailed(issues: readonly LabelFieldIssue[]): LabelDomainError {
  if (issues.length === 0) {
    return new LabelDomainError('VALIDATION_FAILED', '标签参数校验失败', { errors: [] });
  }
  return validationFailed(issues);
}

/** 码不存在/跨家庭（404，统一文案）。 */
export function codeNotFound(): LabelDomainError {
  return new LabelDomainError('CODE_NOT_FOUND', '标签码不存在');
}

/** 码已退役（409，终态不可逆）。 */
export function codeRetired(): LabelDomainError {
  return new LabelDomainError('CODE_RETIRED', '标签码已停用');
}

/** 为已有开放绑定的实体补发码（409）。 */
export function codeAlreadyBound(): LabelDomainError {
  return new LabelDomainError('CODE_ALREADY_BOUND', '该实体已有编码');
}

/** 转移目标/模板种类与码类型不一致（422）。 */
export function codeTypeMismatch(): LabelDomainError {
  return new LabelDomainError('CODE_TYPE_MISMATCH', '标签码类型与目标实体类型不一致');
}

/** 家庭该类型序列耗尽（409，不回绕）。 */
export function codeSpaceExhausted(): LabelDomainError {
  return new LabelDomainError('CODE_SPACE_EXHAUSTED', '编码空间已用尽');
}

/** 码域异常数据（409；提示运行 reconcile，不猜修复）。 */
export function codeInconsistent(): LabelDomainError {
  return new LabelDomainError('CODE_INCONSISTENT', '标签数据异常');
}

/** 渲染键过期（409；模板/内容已更新，不写记录）。 */
export function renderKeyStale(): LabelDomainError {
  return new LabelDomainError('LABEL_RENDER_KEY_STALE', '标签内容已更新，请重新生成');
}

/** 未导出/分享即确认贴好（422）。 */
export function exportRequired(): LabelDomainError {
  return new LabelDomainError('LABEL_EXPORT_REQUIRED', '先导出或分享一次，才能确认贴好');
}

/** 渲染器未装配/渲染失败（500）。 */
export function renderFailed(detail: string): LabelDomainError {
  return new LabelDomainError('LABEL_RENDER_FAILED', detail);
}

/** 实体/模板/记录目标缺失（404）。 */
export function labelTargetNotFound(detail: string): LabelDomainError {
  return new LabelDomainError('NOT_FOUND', detail);
}

/** 系统模板只读（403）。 */
export function systemTemplateReadonly(): LabelDomainError {
  return new LabelDomainError('FORBIDDEN', '系统模板只读');
}

/** 模板名家庭内重复（422 VALIDATION_FAILED）。 */
export function templateNameConflict(): LabelDomainError {
  return new LabelDomainError('VALIDATION_FAILED', '模板名称已存在', {
    errors: [{ path: 'name', message: '模板名称已存在' }],
  });
}
