import pino from 'pino';

import { redactSensitiveText } from './redaction.js';

/**
 * 结构化日志。
 *
 * 职责：创建 pino 日志器并统一注入敏感字段脱敏清单（`LOG_REDACT_PATHS`），
 * 为 API、Worker 与离线 CLI 提供同一日志形态：JSON 行、UTC 毫秒时间、级别与事件名。
 *
 * 约束：
 * - 密钥、Cookie、Authorization、会话/邀请令牌、密码哈希与数据库连接串永不进入日志（BIM/backend.md §11.1）。
 * - 用户内容只记录长度/哈希/ID，不记录全文；错误只记录错误码与 requestId，不记录 SQL/堆栈到响应。
 * - 本模块不读取 `process.env`；级别与脱敏清单由配置注册表注入。
 *
 * 权威文档：`docs/architecture/implementation/backend.md` §11.1。
 */

/** 单条日志的上下文：结构化字段或纯消息（与 pino 的两种调用形态一致）。 */
export type LogContext = Record<string, unknown> | string;

/** 日志器对外接口：只暴露结构化日志所需方法，便于测试注入静默实现。 */
export interface AppLogger {
  fatal(context: LogContext, message?: string): void;
  error(context: LogContext, message?: string): void;
  warn(context: LogContext, message?: string): void;
  info(context: LogContext, message?: string): void;
  debug(context: LogContext, message?: string): void;
  trace(context: LogContext, message?: string): void;
  /** 派生带固定绑定字段的子日志器（如 `{ jobId }`）。 */
  child(bindings: Record<string, unknown>): AppLogger;
}

/** 日志器创建选项。 */
export interface CreateLoggerOptions {
  /** 部署级日志级别；`silent` 仅用于测试。 */
  readonly level: string;
  /** 脱敏字段路径清单；来自配置注册表，禁止在各处重复定义。 */
  readonly redactPaths: readonly string[];
  /** 进程/服务名（写入每条日志，便于多容器检索）。 */
  readonly service: string;
  /** 额外固定字段（如版本号）。 */
  readonly base?: Readonly<Record<string, unknown>>;
}

/**
 * 创建结构化日志器。
 *
 * @param options 级别、脱敏清单与服务名。
 * @returns 满足 {@link AppLogger} 的 pino 实例（结构化字段与父级合并）。
 */
export function createLogger(options: CreateLoggerOptions): AppLogger {
  const logger = pino({
    level: options.level,
    base: {
      service: options.service,
      // 对象展开 undefined 是安全的（无属性），无需回退到空对象。
      ...options.base,
    },
    timestamp: pino.stdTimeFunctions.isoTime,
    serializers: {
      // 错误栈/消息可能包含连接串或供应商原文；保留类型与经过脱敏的消息/栈，
      // 不序列化错误对象上的自定义字段（可能携带请求体或密钥）。
      err(error: unknown) {
        if (error instanceof Error) {
          return {
            type: error.name,
            message: redactSensitiveText(error.message),
            stack: error.stack === undefined ? undefined : redactSensitiveText(error.stack),
          };
        }
        return { message: redactSensitiveText(String(error)) };
      },
    },
    redact: {
      // pino 的路径语法与配置清单一致；不存在的路径不会报错。
      paths: [...options.redactPaths],
      censor: '[REDACTED]',
    },
    formatters: {
      level(label) {
        return { level: label };
      },
      // 消息文本是自由文本：字段级 redact 覆盖不到拼接进 msg 的连接串/令牌，统一再过一次
      // 文本脱敏；不改变结构化字段，避免破坏日志检索契约。
      log(object) {
        if (typeof object.msg === 'string') {
          return { ...object, msg: redactSensitiveText(object.msg) };
        }
        return object;
      },
    },
  });

  return logger as unknown as AppLogger;
}

/**
 * 创建静默日志器（测试/离线只读命令使用）。
 *
 * @returns 丢弃全部日志的 {@link AppLogger}。
 */
export function createSilentLogger(): AppLogger {
  const silent = createLogger({
    level: 'silent',
    redactPaths: [],
    service: 'silent',
  });
  return silent;
}
