/**
 * 管理台运维控制端口：API 与宿主本机控制代理之间的固定契约。
 *
 * 职责：定义公开动作到宿主 operation 的唯一映射、内部 request id 约定、状态/提交/查询
 * 的输入输出形状，以及代理不可用/冲突/不存在三类稳定错误。`OpsService` 只依赖本接口，
 * 不直接读写宿主文件系统；生产实现为 Unix socket 代理（`ops-proxy-host.ts`），测试可注入
 * 内存实现。
 *
 * 边界：不执行命令、不拼接 shell、不决定动作参数；不读取 `process.env`；不把宿主路径、
 * 队列目录或凭据暴露给调用方。发布/回滚/恢复/演练不在本接口内。
 *
 * 依赖方向：共享 Zod 类型 → 本文件 → `ops-proxy-host.ts` / `ops-service.ts`；禁止反向依赖
 * API 路由或宿主脚本。
 *
 * 关键不变量：
 * - 公开 action 白名单固定为 `backup | verify | gc | cert-renew`，与 shared schema 一致；
 * - 内部 request id 固定为 `opreq_<uuid>`，请求者固定为 `usr_<uuid>`；公开 API 只见 UUID；
 * - 宿主请求 TTL 固定不超过 600 秒，parameters 只允许空对象；
 * - 错误分类稳定：unavailable（代理/队列不可用）、conflict（同动作在排队/执行中）、
 *   notFound（确证不存在）。
 */

/** 管理台公开动作类型（与 `AdminOpsActionRequest` 白名单一致）。 */
export type OpsActionKind = 'backup' | 'verify' | 'gc' | 'cert-renew';

/** 宿主内部 operation（队列协议与 agent 白名单）。 */
export type OpsOperation = 'backup.start' | 'backup.verify' | 'ops.gc' | 'certificate.renew';

/** 公开动作 → 宿主 operation；唯一映射来源。 */
export const OPS_ACTION_OPERATIONS: Readonly<Record<OpsActionKind, OpsOperation>> = Object.freeze({
  backup: 'backup.start',
  verify: 'backup.verify',
  gc: 'ops.gc',
  'cert-renew': 'certificate.renew',
});

/** 宿主 operation → 公开动作（用于结果/近期记录回映射）。 */
export const OPS_OPERATION_ACTIONS: Readonly<Record<OpsOperation, OpsActionKind>> = Object.freeze({
  'backup.start': 'backup',
  'backup.verify': 'verify',
  'ops.gc': 'gc',
  'certificate.renew': 'cert-renew',
});

/** 宿主请求有效期（秒）；代理与 agent 都按同一上限校验。 */
export const OPS_REQUEST_TTL_SECONDS = 600;

/** 内部 request id 前缀。 */
export const OPS_REQUEST_ID_PREFIX = 'opreq_';

/** 公开动作白名单（运行时校验用）。 */
export const OPS_ACTIONS: readonly OpsActionKind[] = Object.freeze(['backup', 'verify', 'gc', 'cert-renew']);

/** 宿主请求时间（ISO UTC）。 */
export interface OpsHostRequest {
  /** 内部 request id（`opreq_<uuid>`）。 */
  readonly requestId: string;
  /** 宿主 operation（固定白名单）。 */
  readonly operation: OpsOperation;
  /** 请求者内部标识（`usr_<uuid>`；仅审计投影，不作为宿主操作者身份）。 */
  readonly requestedBy: string;
  /** 请求时间（UTC ISO）。 */
  readonly requestedAt: string;
  /** 固定空参数对象；不允许任意命令/路径。 */
  readonly parameters: Readonly<Record<string, never>>;
  /** 过期时间（UTC ISO，≤ requestedAt + 600s）。 */
  readonly expiresAt: string;
}

/** 宿主状态快照（代理原始投影）。 */
export interface OpsHostStatusSnapshot {
  /** 状态文件是否可读且为对象。 */
  readonly available: boolean;
  /** 不可用原因；可用时为 null。 */
  readonly reason: 'missing' | 'invalid' | null;
  /** 原始状态对象；不可用为 null。 */
  readonly status: unknown;
  /** 排队请求数；队列不可读为 null。 */
  readonly pending: number | null;
  /** 排队/运行中的 operation（用于同动作冲突预检）。 */
  readonly pendingOperations: ReadonlySet<OpsOperation>;
}

/** 提交结果。 */
export interface OpsHostSubmitResult {
  /** 内部 request id。 */
  readonly requestId: string;
  /** 队列状态：新入队或幂等命中既有请求/结果。 */
  readonly state: 'queued' | 'existing';
}

/** 查询命中内容；最多一个字段非空。 */
export interface OpsHostLookup {
  /** 结果文件原始对象。 */
  readonly result: unknown;
  /** 排队请求原始对象。 */
  readonly request: unknown;
  /** 状态快照近期记录原始对象。 */
  readonly recent: unknown;
}

/** 宿主控制端口。 */
export interface OpsHostPort {
  /**
   * 读取只读状态快照与排队统计。
   *
   * @returns 代理投影；代理不可用时抛出 {@link OpsHostUnavailableError}。
   */
  getStatus(): Promise<OpsHostStatusSnapshot>;
  /**
   * 提交固定低风险请求。
   *
   * @param request 已按白名单构造的内部请求。
   * @returns 入队/幂等状态。
   * @throws {OpsHostConflictError} 同 operation 已在排队/执行中。
   * @throws {OpsHostUnavailableError} 代理/队列不可用。
   */
  submit(request: OpsHostRequest): Promise<OpsHostSubmitResult>;
  /**
   * 按内部 request id 查询结果/排队/近期记录。
   *
   * @param requestId 内部 id（`opreq_<uuid>`）。
   * @returns 命中内容。
   * @throws {OpsHostNotFoundError} 确证不存在。
   * @throws {OpsHostUnavailableError} 代理不可用。
   */
  get(requestId: string): Promise<OpsHostLookup>;
}

/** 代理或队列不可用。 */
export class OpsHostUnavailableError extends Error {
  public constructor(message = '运维控制代理不可用') {
    super(message);
    this.name = 'OpsHostUnavailableError';
  }
}

/** 同 operation 已在排队/执行中。 */
export class OpsHostConflictError extends Error {
  public constructor(message = '该动作已在排队或执行中') {
    super(message);
    this.name = 'OpsHostConflictError';
  }
}

/** 确证请求记录不存在。 */
export class OpsHostNotFoundError extends Error {
  public constructor(message = '操作记录不存在') {
    super(message);
    this.name = 'OpsHostNotFoundError';
  }
}

/**
 * 判断代理不可用错误。
 *
 * 同时接受 `instanceof` 与稳定 `name`：API 进程可能从构建产物加载实现，而测试替身从源码
 * 加载，跨包/跨构建的类身份不能作为唯一判据。
 */
export function isOpsHostUnavailableError(value: unknown): value is OpsHostUnavailableError {
  return value instanceof OpsHostUnavailableError || (value instanceof Error && value.name === 'OpsHostUnavailableError');
}

/** 判断代理冲突错误（结构判据同上）。 */
export function isOpsHostConflictError(value: unknown): value is OpsHostConflictError {
  return value instanceof OpsHostConflictError || (value instanceof Error && value.name === 'OpsHostConflictError');
}

/** 判断代理不存在错误（结构判据同上）。 */
export function isOpsHostNotFoundError(value: unknown): value is OpsHostNotFoundError {
  return value instanceof OpsHostNotFoundError || (value instanceof Error && value.name === 'OpsHostNotFoundError');
}

/** 判断公开动作是否在白名单内。 */
export function isOpsActionKind(value: unknown): value is OpsActionKind {
  return typeof value === 'string' && (OPS_ACTIONS as readonly string[]).includes(value);
}

/** 判断宿主 operation 是否在白名单内。 */
export function isOpsOperation(value: unknown): value is OpsOperation {
  return typeof value === 'string' && value in OPS_OPERATION_ACTIONS;
}

/** 公开 UUID → 内部 request id。 */
export function toInternalRequestId(requestId: string): string {
  return `${OPS_REQUEST_ID_PREFIX}${requestId}`;
}

/** 内部 request id → 公开 UUID；非内部形态原样返回（兼容历史记录）。 */
export function toPublicRequestId(requestId: string): string {
  return requestId.startsWith(OPS_REQUEST_ID_PREFIX)
    ? requestId.slice(OPS_REQUEST_ID_PREFIX.length)
    : requestId;
}
