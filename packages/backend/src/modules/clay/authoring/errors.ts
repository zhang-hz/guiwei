/**
 * Clay 模型域结构化错误。
 *
 * 职责：定义运行流程/工具/工作区/评价共用的领域错误（稳定 code、issues、retryable、details）。
 * 边界：不依赖数据库/HTTP；错误消息不含源码正文、密钥或堆栈。上层映射为共享错误码。
 *
 * 权威设计：`docs/architecture/implementation/model-harness.md` §10。
 */
import type { ClayCompileIssue } from './ports.js';

/** 领域错误（结构化；上层映射到共享错误码）。 */
export class ClayAuthoringError extends Error {
  /** 稳定错误码。 */
  public readonly code: string;

  /** 结构化 issues。 */
  public readonly issues: readonly ClayCompileIssue[];

  /** 是否可重试。 */
  public readonly retryable: boolean;

  /** 附加详情（不含 Source 正文）。 */
  public readonly details: Readonly<Record<string, unknown>>;

  /**
   * @param code 稳定错误码。
   * @param message 中文可读消息。
   * @param options issues/retryable/details。
   */
  public constructor(
    code: string,
    message: string,
    options: {
      readonly issues?: readonly ClayCompileIssue[];
      readonly retryable?: boolean;
      readonly details?: Readonly<Record<string, unknown>>;
    } = {},
  ) {
    super(message);
    this.name = 'ClayAuthoringError';
    this.code = code;
    this.issues = options.issues ?? [];
    this.retryable = options.retryable ?? false;
    this.details = options.details ?? {};
  }
}
