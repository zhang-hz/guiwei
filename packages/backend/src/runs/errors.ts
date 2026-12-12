import { ERROR_CATALOG, type ErrorCode } from '@guiwei/shared';

/**
 * Run 领域错误。
 *
 * 职责：把 Run 状态机违规表达为稳定错误码 + HTTP 语义，由 API 错误映射层转成 Problem+JSON；
 * 人工闸门动作在 Run 不处于 `waiting_human` 时必须返回 409 `RUN_NOT_WAITING_HUMAN`。
 *
 * 权威文档：`docs/architecture/implementation/backend.md` §8.2、§8.3。
 */
export class RunDomainError extends Error {
  /** 稳定错误码（共享注册表）。 */
  readonly code: ErrorCode;
  /** 对应 HTTP 状态码。 */
  readonly statusCode: number;
  /** 可读详情。 */
  readonly detail: string;

  /**
   * @param code 稳定错误码。
   * @param detail 详情说明。
   */
  constructor(code: ErrorCode, detail: string) {
    super(`${code}: ${detail}`);
    this.name = 'RunDomainError';
    this.code = code;
    this.statusCode = ERROR_CATALOG[code].httpStatus;
    this.detail = detail;
  }
}

/**
 * Run 不处于等待人工状态（人工闸门动作被拒绝）。
 *
 * @returns Run 领域错误。
 */
export function runNotWaitingHumanError(): RunDomainError {
  return new RunDomainError('RUN_NOT_WAITING_HUMAN', 'Run 不处于 waiting_human，无法执行人工闸门动作');
}

/**
 * Run 状态机违约（内部不变量被破坏，不应由用户输入直接触发）。
 *
 * @remarks 映射为 500 `INTERNAL`；出现即表示 service 编排或代码有缺陷，需修复而不是降级。
 */
export class RunStateError extends Error {
  /** 内部错误标识。 */
  readonly code = 'RUN_STATE_INVALID';

  /**
   * @param message 违约说明（含 Run 状态与目标状态）。
   */
  constructor(message: string) {
    super(message);
    this.name = 'RunStateError';
  }
}
