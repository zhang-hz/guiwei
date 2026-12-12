/**
 * Provider 密钥封装：只允许从环境变量读取，且不可被打印或序列化。
 *
 * 职责：避免密钥进入日志、错误、响应与快照。`Secret` 只能在 Provider 适配器构造请求头时
 * 通过 {@link Secret.reveal} 取出明文；其余序列化路径全部脱敏。
 *
 * 权威文档：`docs/architecture/backend/ai-usage.md` §8「AI 网关」、§11.3「安全」；
 * `docs/architecture/backend/ai-harness.md` §14「安全与可观测」。
 *
 * 约束：
 * - 生产密钥来自进程环境变量（`AI_PRIMARY_API_KEY` / `AI_FALLBACK_API_KEY` 或兼容别名 `AI_API_KEY`），
 *   不得写进仓库、镜像、前端产物或日志。
 * - 本类不提供「读取仓库外 secrets 文件」的能力。
 *
 * 维护归属：AI Harness 与网关（backend-platform）。
 */
import { inspect } from 'node:util';

/** 脱敏占位符；出现在 `String(secret)`、`JSON.stringify`、`util.inspect` 与日志中。 */
const REDACTED = '[REDACTED]';

/**
 * 不可打印的密钥包装。
 *
 * @remarks 明文只在 {@link Secret.reveal} 短暂暴露；该方法只能由 Provider 适配器构造
 * `Authorization` 请求头时调用，禁止把返回值写入错误信息、日志或持久化字段。
 */
export class Secret {
  private readonly value: string;

  private constructor(value: string) {
    this.value = value;
  }

  /**
   * 从环境变量读取密钥。
   *
   * @param env 环境变量表（通常为 `process.env`；测试可传普通对象）。
   * @param name 环境变量名。
   * @returns 非空密钥；变量不存在或为空白时返回 `undefined`（交由配置层决定缺失是否致命）。
   */
  public static fromEnv(env: Readonly<Record<string, string | undefined>>, name: string): Secret | undefined {
    const raw = env[name];
    if (typeof raw !== 'string') {
      return undefined;
    }
    const trimmed = raw.trim();
    return trimmed.length === 0 ? undefined : new Secret(trimmed);
  }

  /**
   * 由已取得的明文构造密钥（部署配置已在启动阶段完成校验时使用）。
   *
   * @param value 明文密钥；不得为空。
   * @returns 密钥包装。
   * @throws {@link Error} 明文为空时抛出（空密钥属于配置错误，快速失败）。
   */
  public static fromValue(value: string): Secret {
    if (value.length === 0) {
      throw new Error('Provider 密钥不能为空');
    }
    return new Secret(value);
  }

  /**
   * 取出明文密钥。
   *
   * @returns 明文密钥；仅供 Provider 适配器在构造请求头时使用。
   * @internal
   */
  public reveal(): string {
    return this.value;
  }

  /** 打印/模板字符串场景固定返回脱敏占位符。 */
  public toString(): string {
    return REDACTED;
  }

  /** JSON 序列化场景固定返回脱敏占位符。 */
  public toJSON(): string {
    return REDACTED;
  }

  /** Node `util.inspect`（console.log/日志格式化）场景固定返回脱敏占位符。 */
  public [inspect.custom](): string {
    return REDACTED;
  }
}
