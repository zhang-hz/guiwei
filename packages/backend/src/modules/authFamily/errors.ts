import { ERROR_CATALOG, type ChallengeState, type ErrorCode } from '@guiwei/shared';

/**
 * 认证与家庭域的领域错误。
 *
 * 职责：把领域失败语义（凭证无效、挑战过期、邀请不可用、角色冲突等）映射到共享错误码，
 * 由 API 层统一转换成 Problem+JSON；服务层不依赖 Fastify。
 *
 * 边界：消息面向调用方但不泄露秘密（不包含 token/恢复码/密码）；跨家庭资源统一按不存在处理。
 */
export class AuthFamilyError extends Error {
  /** 与错误码注册表一致的 HTTP 状态码（供 API 错误映射结构识别）。 */
  readonly statusCode: number;
  /** 可读详情（API Problem 的 detail）。 */
  readonly detail: string;
  /** Problem 扩展字段（如 409 的 current/currentVersion，§6.4）。 */
  readonly extension: Record<string, unknown>;
  /**
   * 结构化日志用的内部诊断原因（如 WebAuthn 具体失败分类）。
   *
   * @remarks 不进入 Problem 响应；API 错误处理器只把它写入服务端日志。
   */
  readonly diagnostic: string | undefined;

  /**
   * @param code 共享稳定错误码。
   * @param message 面向调用方的错误说明（不得包含秘密）。
   * @param status HTTP 状态码（409/401/403 等由错误码决定时为默认值）。
   * @param extension Problem 扩展字段（默认空）。
   * @param diagnostic 内部诊断原因（默认未提供；不得包含秘密）。
   */
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly status: number = ERROR_CATALOG[code]!.httpStatus,
    extension: Record<string, unknown> = {},
    diagnostic?: string,
  ) {
    super(message);
    this.name = 'AuthFamilyError';
    this.statusCode = status;
    this.detail = message;
    this.extension = extension;
    this.diagnostic = diagnostic;
  }
}

/** 凭证无效：登录标识、密码或恢复码错误统一使用该错误（不区分用户是否存在）。 */
export function invalidCredentials(): AuthFamilyError {
  return new AuthFamilyError('INVALID_CREDENTIALS', '登录信息无效');
}

/**
 * WebAuthn 挑战无效/过期/已消费。
 *
 * @param reason 面向调用方的非泄露短语（保持既有契约文案）。
 * @param state 为 `AUTH_CHALLENGE_INVALID` 附加的失败分类（前端判断是否可重试）。
 * @param diagnostic 内部诊断原因（进入结构化日志；不得包含挑战/凭据原文）。
 */
export function challengeInvalid(
  reason = '挑战无效或已过期，请重新开始',
  state?: ChallengeState,
  diagnostic?: string,
): AuthFamilyError {
  return new AuthFamilyError(
    'AUTH_CHALLENGE_INVALID',
    reason,
    undefined,
    state === undefined ? {} : { challengeState: state },
    diagnostic,
  );
}

/**
 * 登录标识已存在（注册 finish / 邀请接受 / 管理台添加用户时）。
 *
 * `details.hint = 'invite_existing_account'` 是可恢复提示：同名账号可能只是尚未加入本家庭，
 * 客户端应引导 owner 改用「邀请已有账号」入口，而不是反复重试添加（不泄露账号是否存在）。
 */
export function loginIdTaken(): AuthFamilyError {
  return new AuthFamilyError('CONFLICT', '登录标识已被占用', undefined, {
    hint: 'invite_existing_account',
  });
}

/** 恢复码无效或已使用（注册新 Passkey 的 begin 校验）。 */
export function recoveryCodeInvalid(): AuthFamilyError {
  return new AuthFamilyError('RECOVERY_CODE_INVALID', '恢复码无效或已使用');
}

/** 邀请 token 不可用（不存在/过期/撤销/用尽）。 */
export function invitationInvalid(reason = '邀请不可用'): AuthFamilyError {
  return new AuthFamilyError('INVITE_INVALID', reason);
}

/** 邀请使用次数已用尽（预览时用 valid=false + reason）。 */
export function invitationExhausted(): AuthFamilyError {
  return new AuthFamilyError('INVITE_INVALID', '邀请使用次数已用尽');
}

/** 家庭已存在（注册后已加入家庭又调用 POST /family）。 */
export function familyExists(): AuthFamilyError {
  return new AuthFamilyError('FAMILY_EXISTS', '当前账号已属于家庭');
}

/** 家庭不存在（跨家庭访问统一按不存在处理）。 */
export function familyNotFound(): AuthFamilyError {
  return new AuthFamilyError('NOT_FOUND', '家庭不存在');
}

/** 角色不允许该操作（服务层二次校验，与路由标签双保险）。 */
export function roleForbidden(message = '当前角色不允许该操作'): AuthFamilyError {
  return new AuthFamilyError('FORBIDDEN', message);
}

/** 资源不存在（成员/邀请等；跨家庭不泄露存在性）。 */
export function resourceNotFound(message = '资源不存在'): AuthFamilyError {
  return new AuthFamilyError('NOT_FOUND', message);
}

/** 乐观锁冲突：If-Match 版本与当前家庭版本不一致（附当前版本与资源摘要，§6.4）。 */
export function versionConflict(currentVersion?: number, current?: unknown): AuthFamilyError {
  return new AuthFamilyError('CONFLICT', '家庭版本已变化，请刷新后重试', undefined, {
    ...(currentVersion === undefined ? {} : { currentVersion }),
    ...(current === undefined ? {} : { current }),
  });
}

/** 领域约束冲突（如 owner 不能移除）。 */
export function domainConflict(message: string): AuthFamilyError {
  return new AuthFamilyError('CONFLICT', message);
}

/** 部署已完成初始化后，无邀请注册被拒绝（403 BOOTSTRAP_CLOSED）。 */
export function bootstrapClosed(): AuthFamilyError {
  return new AuthFamilyError('BOOTSTRAP_CLOSED', '部署已有家庭，注册需要有效邀请');
}

/** 会话已吊销或过期（401 SESSION_REVOKED）；客户端应清除 Cookie 重新登录。 */
export function sessionRevoked(reason = '会话已失效，请重新登录'): AuthFamilyError {
  return new AuthFamilyError('SESSION_REVOKED', reason);
}

/** 认证入口限流/临时锁定（429 RATE_LIMITED，附建议等待秒数）。 */
export function rateLimited(retryAfterSeconds: number, message = '登录尝试过多，请稍后重试'): AuthFamilyError {
  return new AuthFamilyError('RATE_LIMITED', message, undefined, {
    retryAfter: Math.max(1, Math.ceil(retryAfterSeconds)),
  });
}

/** 配对票据不可用（不存在/secret 不匹配/用户码不匹配）；统一按 404 处理，避免枚举。 */
export function pairInvalid(message = '配对请求无效或已失效'): AuthFamilyError {
  return new AuthFamilyError('PAIR_INVALID', message);
}

/** 配对票据已过期（410 PAIR_EXPIRED）；PC 必须重新生成二维码。 */
export function pairExpired(): AuthFamilyError {
  return new AuthFamilyError('PAIR_EXPIRED', '二维码已过期，请在电脑上重新生成');
}

/** 手机已拒绝本次登录（403 PAIR_DENIED）。 */
export function pairDenied(): AuthFamilyError {
  return new AuthFamilyError('PAIR_DENIED', '手机已拒绝本次登录');
}

/** 配对票据已被消费（409 PAIR_CONSUMED）；同一票据不能再次兑换会话。 */
export function pairConsumed(): AuthFamilyError {
  return new AuthFamilyError('PAIR_CONSUMED', '该登录请求已被使用，请重新生成二维码');
}

/** 账号没有可用于扫码批准的 Passkey（422 PAIR_STEPUP_REQUIRED）。 */
export function pairStepUpRequired(): AuthFamilyError {
  return new AuthFamilyError(
    'PAIR_STEPUP_REQUIRED',
    '当前账号没有可用的 Passkey，无法完成手机批准；请先在手机上设置 Passkey 或改用恢复码',
  );
}

/** 家庭最后一个 owner 不可降级/移除（409 LAST_OWNER_REQUIRED）。 */
export function lastOwnerRequired(message = '家庭至少需要一个 owner'): AuthFamilyError {
  return new AuthFamilyError('LAST_OWNER_REQUIRED', message);
}
