/**
 * 创建路径接入端口（`labels.tx.*`）：物品/收纳盒/家庭在自己事务内调用。
 *
 * 职责：把「发码并绑定」与「确保家庭命名空间」暴露给 items/spaces/authFamily 的**调用方事务**，
 * 复用 labels 模块唯一发码内核；业务模块不复制码表 SQL。
 *
 * 权威文档：`docs/progress/code-feature-design-final-v2.1.md` §5.2（创建即发码，失败整体回滚）、
 * §5.10（模块方向：items/spaces/authFamily 在自己事务内调用 labels.tx.*）。
 *
 * 边界：不做实体存在性校验（调用方刚插入/已持有实体行锁）；不解码 HTTP 输入；不开启事务。
 *
 * 关键不变量：调用方事务回滚时码/绑定/审计一并回滚，禁止「实体创建成功但无码」；
 * 同一事务内锁序由调用方保证（实体行 → 命名空间计数器 → 码行）。
 */
import type { Tx } from '../../db/uow.js';
import { ensureNamespaceInTx, issueAndBindInTx, type LabelIssueSource } from './issue.js';

/** 创建路径发码输入。 */
export interface LabelsIssueAndBindInput {
  /** 家庭 id。 */
  readonly familyId: string;
  /** 实体类型。 */
  readonly entityType: 'item' | 'container';
  /** 实体 id（调用方刚插入或已锁定）。 */
  readonly entityId: string;
  /** 实体名称（绑定快照）。 */
  readonly entityName: string;
  /** 发码来源（审计摘要）：创建路径为 `create`。 */
  readonly source: LabelIssueSource;
  /** 请求链路 id（审计）。 */
  readonly requestId: string | null;
  /** 操作者用户 id。 */
  readonly actorUserId: string | null;
}

/** 创建路径接入端口。 */
export interface LabelsTxPort {
  /**
   * 在调用方事务内发码并绑定（唯一发码内核）。
   *
   * @param tx 调用方事务。
   * @param input 家庭/实体/来源/操作者。
   * @returns 新码 id 与码串。
   * @throws LabelDomainError 409 `CODE_SPACE_EXHAUSTED`：序列耗尽（调用方事务回滚）。
   */
  issueAndBind(tx: Tx, input: LabelsIssueAndBindInput): Promise<{ codeId: string; code: string; serial: number }>;

  /**
   * 在调用方事务内确保家庭命名空间（新建家庭）。
   *
   * @param tx 调用方事务（家庭创建为系统作用域）。
   * @param familyId 家庭 id。
   * @returns 家庭 4 位前缀。
   */
  ensureNamespace(tx: { query: Tx['query'] }, familyId: string): Promise<{ prefix: string }>;
}

/**
 * 创建标签创建路径端口。
 *
 * @returns 仅含发码/命名空间能力的端口实现（由 API 组合根注入 items/spaces/authFamily）。
 */
export function createLabelsTxPort(): LabelsTxPort {
  return {
    issueAndBind: (tx, input) => issueAndBindInTx(tx, input),
    ensureNamespace: (tx, familyId) => ensureNamespaceInTx(tx, familyId),
  };
}
