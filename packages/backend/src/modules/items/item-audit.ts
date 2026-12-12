/**
 * 物品域审计写入（`audit_logs` 只追加投影）。
 *
 * 职责：为分类/标签目录与借还动作写管理台可筛的审计行；与业务写入同事务，审计失败即回滚业务。
 *
 * 边界：只写 `audit_logs`，不读写其他模块业务表；不做脱敏之外的格式化（摘要由调用方构造，
 * 不得包含密码、令牌、完整请求体或跨家庭数据）。
 *
 * 依赖方向：只依赖 `SqlExecutor` 与 Node 内置能力；禁止依赖 admin 模块（避免 items → admin 反向依赖）。
 *
 * 关键不变量：`action` 使用稳定点号命名（如 `item.borrow`）、`entity_type` 使用领域名
 * （`item`/`category`/`tag`/`import_batch`）、`request_id` 与请求链路一致；调用方必须在家庭作用域事务内调用。
 */
import { randomUUID } from 'node:crypto';

import type { SqlExecutor } from '../../db/query.js';

/** 单条物品域审计输入。 */
export interface ItemAuditInput {
  /** 家庭 id。 */
  readonly familyId: string;
  /** 操作者用户 id（可空：系统动作）。 */
  readonly actorUserId: string | null;
  /** 稳定动作名（如 `item.borrow`）。 */
  readonly action: string;
  /** 实体类型（`item`/`category`/`tag`/`import_batch`）。 */
  readonly entityType: string;
  /** 实体 id。 */
  readonly entityId: string;
  /** 请求链路 id。 */
  readonly requestId: string | null;
  /** 脱敏摘要（不得含凭据/完整请求体）。 */
  readonly summary: Readonly<Record<string, unknown>>;
}

/**
 * 写入一条成功审计（只追加）。
 *
 * @param executor 事务执行器（必须已处于家庭作用域）。
 * @param input 审计内容。
 * @returns 无返回值；数据库错误向上抛出，由调用方事务回滚。
 */
export async function insertItemAudit(executor: SqlExecutor, input: ItemAuditInput): Promise<void> {
  await executor.query(
    `INSERT INTO audit_logs
       (id, family_id, actor_user_id, action, entity_type, entity_id, result, summary, request_id)
     VALUES ($1, $2, $3, $4, $5, $6, 'success', $7::jsonb, $8)`,
    [
      randomUUID(),
      input.familyId,
      input.actorUserId,
      input.action,
      input.entityType,
      input.entityId,
      JSON.stringify(input.summary),
      input.requestId,
    ],
  );
}
