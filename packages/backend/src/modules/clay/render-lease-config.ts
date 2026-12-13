/**
 * 客户端优先渲染协调器配置与错误（P0）：灰度/租约参数解析 + 稳定细码错误。
 *
 * 从 `render-lease.ts` 拆出的纯配置/错误层（单文件规模约束），不依赖 DB/HTTP/浏览器。
 *
 * 权威设计：`docs/progress/clay-client-model-system-design.md` §5。
 */

/** 灰度/租约配置。 */
export interface ClayRenderLeaseConfig {
  /** 总开关（默认 false：全部走服务端渲染）。 */
  readonly enabled: boolean;
  /** 硬 kill switch（true 时即使总开关打开也全部走服务端，并让客户端 revoke）。 */
  readonly killSwitch?: boolean;
  /** 家庭 allowlist；null 表示开关打开后全量放开。 */
  readonly familyAllowlist: ReadonlySet<string> | null;
  /** 客户端心跳 TTL（毫秒）。 */
  readonly heartbeatTtlMs: number;
  /** 单任务租约 TTL（毫秒）。 */
  readonly leaseTtlMs: number;
  /** model_render 任务截止时间（毫秒）。 */
  readonly modelRenderDeadlineMs: number;
  /** authoring 技术图截止时间（毫秒；超时立即服务端渲染，不阻塞生成）。 */
  readonly authoringDeadlineMs: number;
  /** 任务最大尝试次数（超过后兜底服务端渲染）。 */
  readonly maxAttempts: number;
}

/** 默认配置（环境变量可覆盖；见 `readClayRenderLeaseConfig`）。 */
export const CLAY_RENDER_LEASE_DEFAULTS: ClayRenderLeaseConfig = Object.freeze({
  enabled: false,
  killSwitch: false,
  familyAllowlist: null,
  // 心跳 TTL 覆盖空闲 10s 心跳；渲染中客户端 2–5s 心跳并续租。
  heartbeatTtlMs: 30_000,
  leaseTtlMs: 120_000,
  // 最终五视图 120s；作者自检 30s（超时立即服务端兜底，不阻塞生成）。
  modelRenderDeadlineMs: 120_000,
  authoringDeadlineMs: 30_000,
  maxAttempts: 10,
});

/** 读取正整数 env（非法回退默认值，启动不因单个变量崩溃）。 */
function intEnv(env: NodeJS.ProcessEnv, name: string, fallback: number, min: number, max: number): number {
  const raw = env[name];
  if (raw === undefined || raw.trim().length === 0) return fallback;
  const value = Number(raw);
  return Number.isInteger(value) && value >= min && value <= max ? value : fallback;
}

/**
 * 从环境变量读取租约配置（只读；不写 env）。
 *
 * @param env 环境变量（缺省 `process.env`，测试注入）。
 * @returns 校验后的配置。
 */
export function readClayRenderLeaseConfig(env: NodeJS.ProcessEnv = process.env): ClayRenderLeaseConfig {
  const families = (env['CLAY_CLIENT_RENDER_FAMILIES'] ?? '')
    .split(',')
    .map((value) => value.trim())
    .filter((value) => value.length > 0);
  return {
    enabled: env['CLAY_CLIENT_RENDER_ENABLED'] === '1',
    killSwitch: env['CLAY_CLIENT_RENDER_KILL_SWITCH'] === '1',
    familyAllowlist: families.length === 0 ? null : new Set(families),
    heartbeatTtlMs: intEnv(env, 'CLAY_CLIENT_RENDER_HEARTBEAT_TTL_MS', CLAY_RENDER_LEASE_DEFAULTS.heartbeatTtlMs, 5_000, 300_000),
    leaseTtlMs: intEnv(env, 'CLAY_CLIENT_RENDER_LEASE_TTL_MS', CLAY_RENDER_LEASE_DEFAULTS.leaseTtlMs, 10_000, 1_800_000),
    modelRenderDeadlineMs: intEnv(env, 'CLAY_CLIENT_RENDER_MODEL_DEADLINE_MS', CLAY_RENDER_LEASE_DEFAULTS.modelRenderDeadlineMs, 10_000, 1_800_000),
    authoringDeadlineMs: intEnv(env, 'CLAY_CLIENT_RENDER_AUTHORING_DEADLINE_MS', CLAY_RENDER_LEASE_DEFAULTS.authoringDeadlineMs, 3_000, 600_000),
    maxAttempts: intEnv(env, 'CLAY_CLIENT_RENDER_MAX_ATTEMPTS', CLAY_RENDER_LEASE_DEFAULTS.maxAttempts, 1, 10),
  };
}

/** 协调器错误码（稳定细码；HTTP 状态由 API 层映射）。 */
export type ClayRenderLeaseErrorCode =
  | 'CLAY_RENDER_CLIENT_DISABLED'
  | 'CLAY_RENDER_CLIENT_NOT_FOUND'
  | 'CLAY_RENDER_CLIENT_OFFLINE'
  | 'CLAY_RENDER_CLIENT_BUSY'
  | 'CLAY_RENDER_TASK_NOT_FOUND'
  | 'CLAY_RENDER_TASK_CONFLICT'
  | 'CLAY_RENDER_TASK_CANCELED'
  | 'CLAY_RENDER_TASK_DEADLINE_EXCEEDED'
  | 'CLAY_RENDER_LEASE_EXPIRED'
  | 'CLAY_RENDER_LEASE_MISMATCH'
  | 'CLAY_RENDER_UPLOAD_INVALID'
  | 'CLAY_RENDER_VERSION_MISMATCH';

/** 协调器领域错误（可跨 service 抛出；不含 HTTP 依赖）。 */
export class ClayRenderLeaseError extends Error {
  public readonly code: ClayRenderLeaseErrorCode;
  public readonly httpStatus: 404 | 409 | 422 | 403;
  public readonly details: Readonly<Record<string, unknown>>;

  /**
   * @param code 稳定细码。
   * @param message 中文可读消息（不含源码/凭证）。
   * @param details 机器可读补充（不含媒体正文）。
   * @param httpStatus 建议 HTTP 状态。
   */
  public constructor(
    code: ClayRenderLeaseErrorCode,
    message: string,
    details: Readonly<Record<string, unknown>> = {},
    httpStatus: 404 | 409 | 422 | 403 = 422,
  ) {
    super(`${code}: ${message}`);
    this.name = 'ClayRenderLeaseError';
    this.code = code;
    this.details = details;
    this.httpStatus = httpStatus;
  }
}
