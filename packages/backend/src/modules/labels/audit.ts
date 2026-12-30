/**
 * 标签域审计写入（audit_logs 只追加投影）。
 *
 * 职责：为发码/转移/退役/模板写操作写可筛审计行（`codes.issue` / `codes.transfer` / `codes.retire` /
 * `labels.template.*`），与业务写入同事务；审计失败即回滚业务。
 *
 * 权威文档：`docs/architecture/implementation/backend.md` §6.1（labels 写路径与审计动作）。
 *
 * 边界：只写 `audit_logs`，不读写其它业务表；打印/导出/贴好不写审计（写 `label_prints`）。
 *
 * 关键不变量：
 * - `action` 使用稳定点号命名；`entity_type` 取 `code`/`label_template`；
 * - `summary` 只含 uuid/码/原因/结果，不含二维码原文或密钥；
 * - 必须在家庭作用域事务内调用（`familyId` 显式传入，兼容系统事务的补码场景）。
 */
import { randomUUID } from 'node:crypto';

import type { SqlExecutor } from '../../db/query.js';

/** 标签域审计动作。 */
export type LabelAuditAction =
  | 'codes.issue'
  | 'codes.transfer'
  | 'codes.retire'
  | 'labels.template.create'
  | 'labels.template.update'
  | 'labels.template.delete'
  | 'labels.template.set_default';

/** 审计输入。 */
export interface LabelAuditInput {
  /** 家庭 id。 */
  readonly familyId: string;
  /** 操作者用户 id（系统补码/触发器为 null）。 */
  readonly actorUserId: string | null;
  /** 稳定动作名。 */
  readonly action: LabelAuditAction;
  /** 实体类型：`code` / `label_template`。 */
  readonly entityType: 'code' | 'label_template';
  /** 实体 id。 */
  readonly entityId: string;
  /** 请求链路 id（系统任务可为 null）。 */
  readonly requestId: string | null;
  /** 脱敏摘要（uuid/码/原因/结果）。 */
  readonly summary: Readonly<Record<string, unknown>>;
}

/**
 * 写入一条标签域审计（只追加）。
 *
 * @param executor 事务执行器（必须已处于家庭作用域）。
 * @param input 审计内容。
 * @returns 无返回值；数据库错误向上抛出，由调用方事务回滚。
 */
export async function insertLabelAudit(executor: SqlExecutor, input: LabelAuditInput): Promise<void> {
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
