/**
 * Clay 模型域审计写入：与业务写同事务追加 `audit_logs`（不写产品可见历史）。
 *
 * 职责：为保留的生成/渲染内部路径提供统一审计端口实现（原位于已删除的旧目录仓储）。
 *
 * 边界：只追加 `audit_logs`；不读写模型库/目录/发布表；失败随调用方事务回滚。
 * 依赖方向：`db/query` 执行器与随机 id；禁止依赖 HTTP/生成内部服务。
 *
 * 关键不变量：审计与业务写同一事务；摘要不含 Source/资产字节/敏感路径。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §4.7；ADR-151（P1 审计边界）。
 */
import { randomUUID } from 'node:crypto';

import type { SqlExecutor } from '../../db/query.js';

/**
 * 审计写入（与业务写同事务）。
 *
 * @param executor 事务执行器。
 * @param input 家庭/执行者/动作/实体与摘要。
 */
export async function insertClayAudit(
  executor: SqlExecutor,
  input: {
    readonly familyId: string | null;
    readonly actorUserId: string | null;
    readonly action: string;
    readonly entityType: string;
    readonly entityId: string;
    readonly requestId: string | null;
    readonly summary: Readonly<Record<string, unknown>>;
  },
): Promise<void> {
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
