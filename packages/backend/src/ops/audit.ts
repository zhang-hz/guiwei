import { randomUUID } from 'node:crypto';

import type { Pool } from 'pg';

/**
 * 离线运维审计写入。
 *
 * 职责：为 CLI 迁移、种子、目录发布等离线操作写 `audit_logs`（backend.md §10.4 要求所有
 * CLI 动作可审计、失败退出码非 0）。离线操作通常没有已登录用户会话，因此：
 * - `actor_user_id` 保留为空（不伪造用户关联）；
 * - 操作者身份写入 `summary.operatorId`，来源为 `--operator` 或 `OPS_OPERATOR_ID`；
 * - `entity_type` 固定为 `ops`，便于管理台按「运维动作」筛选（管理台入口属 P1 边界）。
 *
 * 边界：本函数只写审计行，不做权限校验、不捕获异常（调用方决定「审计失败是否阻断命令」；
 * 迁移成功后的审计写入失败应记为命令失败，避免出现无法追溯的操作）。
 *
 * 权威文档：`docs/architecture/implementation/backend.md` §10.4、§11.1。
 */

/** 运维审计动作结果。 */
export type OpsAuditResult = 'success' | 'failure';

/** 运维审计条目。 */
export interface OpsAuditEntry {
  /** 离线操作者身份（`--operator` 或 `OPS_OPERATOR_ID`）；不得为空。 */
  readonly operatorId: string;
  /** 审计动作名，如 `ops.migrate`、`ops.seed`。 */
  readonly action: string;
  /** 动作结果。 */
  readonly result: OpsAuditResult;
  /** 结构化摘要（命令、版本、档位、计数等）；不得包含连接串、密钥或用户隐私。 */
  readonly summary?: Readonly<Record<string, unknown>>;
  /** 失败时的稳定错误码/原因（不含敏感信息）。 */
  readonly failureCode?: string;
  /** 关联请求标识（离线命令可生成一个便于与其他日志串联）。 */
  readonly requestId?: string;
}

/**
 * 写入一条运维审计记录。
 *
 * @param pool 连接池；调用方需自行确保数据库可用。
 * @param entry 审计条目。
 * @throws 数据库错误向上抛出；调用方应把「审计写入失败」视为命令失败。
 */
export async function recordOpsAudit(pool: Pool, entry: OpsAuditEntry): Promise<void> {
  await pool.query(
    `INSERT INTO audit_logs
       (id, family_id, actor_user_id, session_id, action, entity_type, entity_id,
        result, failure_code, summary, request_id)
     VALUES ($1, NULL, NULL, NULL, $2, 'ops', NULL, $3, $4, $5, $6)`,
    [
      randomUUID(),
      entry.action,
      entry.result,
      entry.failureCode ?? null,
      JSON.stringify({ operatorId: entry.operatorId, ...entry.summary }),
      entry.requestId ?? null,
    ],
  );
}
