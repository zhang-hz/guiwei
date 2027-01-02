/**
 * 标签打印记录仓储（label_prints：只追加动作记录）。
 *
 * 职责：写入 exported/shared/stuck 记录、按码/实体/动作/时间范围分页读取、聚合打印摘要、
 * 读取「最近一条导出/分享」快照（stuck 克隆与内容有更新判定）。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §4.9（label_prints）、§7.19（记录端点）；
 * `docs/architecture/implementation/backend.md` §6.1（记录写事务）。
 *
 * 边界：**无 UPDATE/DELETE 代码路径**（记录只追加）；不读模板/码表以外的域；
 * 快照由调用方生成（template_snapshot/fields_snapshot），仓储只原样落库。
 *
 * 关键不变量：
 * - 每行含 `code_id+family_id` 复合外键、`entity_type/entity_id/entity_name_snapshot`；
 * - `action='stuck'` 记录的 variant/renderKey/模板/字段快照由服务端克隆最近导出记录；
 * - 列表默认只列 exported/shared（stuck 不单独成行，状态在码/实体摘要）。
 */
import { randomUUID } from 'node:crypto';

import type {
  LabelFieldsSnapshot,
  LabelPrintAction,
  LabelTemplateSpec,
  LabelVariant,
} from '@guiwei/shared';

import type { SqlExecutor } from '../../db/query.js';
import type { Tx } from '../../db/uow.js';

/** 记录行（含码串与操作者名，列表/详情共用）。 */
export interface PrintRow {
  readonly id: string;
  readonly family_id: string;
  readonly code_id: string;
  readonly code: string;
  readonly template_id: string | null;
  readonly template_name_snapshot: string;
  readonly template_snapshot: LabelTemplateSpec;
  readonly entity_type: 'item' | 'container';
  readonly entity_id: string;
  readonly entity_name_snapshot: string;
  readonly fields_snapshot: LabelFieldsSnapshot;
  readonly action: LabelPrintAction;
  readonly variant: LabelVariant;
  readonly width_dots: number;
  readonly height_dots: number;
  readonly render_key: string;
  readonly renderer_version: string;
  readonly actor_user_id: string | null;
  readonly actor_name: string | null;
  readonly created_at: Date;
  /** created_at 高精度文本（UTC，微秒；游标 keyset 用）。 */
  readonly created_at_exact: string;
}

/** 写记录输入。 */
export interface InsertPrintInput {
  readonly familyId: string;
  readonly codeId: string;
  readonly templateId: string | null;
  readonly templateNameSnapshot: string;
  readonly templateSnapshot: LabelTemplateSpec;
  readonly entityType: 'item' | 'container';
  readonly entityId: string;
  readonly entityNameSnapshot: string;
  readonly fieldsSnapshot: LabelFieldsSnapshot;
  readonly action: LabelPrintAction;
  readonly variant: LabelVariant;
  readonly widthDots: number;
  readonly heightDots: number;
  readonly renderKey: string;
  readonly rendererVersion: string;
  readonly actorUserId: string | null;
}

/** 记录列表筛选。 */
export interface ListPrintsFilter {
  readonly codeId?: string | undefined;
  readonly entityType?: 'item' | 'container' | undefined;
  readonly entityId?: string | undefined;
  readonly action?: 'exported' | 'shared' | undefined;
  /** 时区边界（由服务层按家庭时区计算的 `created_at >=`）。 */
  readonly since?: Date | undefined;
}

/** 记录列表读取结果。 */
export interface ListPrintsResult {
  readonly rows: PrintRow[];
  readonly nextCursor: { createdAtText: string; id: string } | null;
  readonly hasMore: boolean;
  readonly total: number;
}

/** 记录列表 SELECT 列（含码串与操作者名）。 */
const PRINT_SELECT = `SELECT p.*,
         to_char(p.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at_exact,
         c.code,
         u.display_name AS actor_name
  FROM label_prints p
  JOIN codes c ON c.id = p.code_id AND c.family_id = p.family_id
  LEFT JOIN users u ON u.id = p.actor_user_id`;

/**
 * 写入一条记录。
 *
 * @param tx 家庭作用域事务。
 * @param input 完整记录输入（快照已冻结）。
 * @returns 新记录 id 与创建时间。
 * @remarks 记录时间由数据库 `now()` 生成（微秒精度），保证同一毫秒内多次写入的
 * 「最近记录」判定稳定；业务时钟不参与记录时间。
 */
export async function insertPrint(
  tx: Tx,
  input: InsertPrintInput,
): Promise<{ id: string; createdAt: Date }> {
  const id = randomUUID();
  await tx.query(
    `INSERT INTO label_prints
       (id, family_id, code_id, template_id, template_name_snapshot, template_snapshot,
        entity_type, entity_id, entity_name_snapshot, fields_snapshot, action, variant,
        width_dots, height_dots, render_key, renderer_version, actor_user_id, created_at)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9, $10::jsonb, $11, $12, $13, $14, $15, $16, $17, now())`,
    [
      id,
      input.familyId,
      input.codeId,
      input.templateId,
      input.templateNameSnapshot,
      JSON.stringify(input.templateSnapshot),
      input.entityType,
      input.entityId,
      input.entityNameSnapshot,
      JSON.stringify(input.fieldsSnapshot),
      input.action,
      input.variant,
      input.widthDots,
      input.heightDots,
      input.renderKey,
      input.rendererVersion,
      input.actorUserId,
    ],
  );
  return { id, createdAt: new Date() };
}

/**
 * 按 id 读取记录（写入响应回读用；家庭过滤）。
 *
 * @param executor 事务/池执行器。
 * @param familyId 家庭 id。
 * @param printIds 记录 id 列表。
 * @returns 记录行（顺序不保证）。
 */
export async function listPrintsByIds(
  executor: SqlExecutor,
  familyId: string,
  printIds: readonly string[],
): Promise<PrintRow[]> {
  if (printIds.length === 0) return [];
  const result = await executor.query<PrintRow>(
    `${PRINT_SELECT} WHERE p.family_id = $1 AND p.id = ANY($2::uuid[])`,
    [familyId, printIds],
  );
  return result.rows;
}

/**
 * 分页列出记录（`created_at DESC,id DESC` keyset；返回 total）。
 *
 * @param executor 池执行器。
 * @param familyId 家庭 id。
 * @param filter 码/实体/动作/时间过滤。
 * @param cursor 游标（上一页最后一条的 created_at 高精度文本 + id）。
 * @param limit 每页条数（1–100）。
 * @returns 行、下一页游标、hasMore 与筛选总数。
 */
export async function listPrints(
  executor: SqlExecutor,
  familyId: string,
  filter: ListPrintsFilter,
  cursor: { createdAtText: string; id: string } | null,
  limit: number,
): Promise<ListPrintsResult> {
  const values: unknown[] = [familyId];
  const clauses: string[] = ['p.family_id = $1'];
  if (filter.codeId !== undefined) {
    values.push(filter.codeId);
    clauses.push(`p.code_id = $${values.length}`);
  }
  if (filter.entityType !== undefined) {
    values.push(filter.entityType);
    clauses.push(`p.entity_type = $${values.length}`);
  }
  if (filter.entityId !== undefined) {
    values.push(filter.entityId);
    clauses.push(`p.entity_id = $${values.length}`);
  }
  if (filter.action !== undefined) {
    values.push(filter.action);
    clauses.push(`p.action = $${values.length}`);
  } else {
    clauses.push(`p.action IN ('exported', 'shared')`);
  }
  if (filter.since !== undefined) {
    values.push(filter.since);
    clauses.push(`p.created_at >= $${values.length}`);
  }
  const where = clauses.join(' AND ');

  const totalResult = await executor.query<{ count: string }>(
    `SELECT count(*)::text AS count FROM label_prints p WHERE ${where}`,
    values,
  );
  const total = Number(totalResult.rows[0]?.count ?? '0');

  const pageValues = [...values];
  let pageClause = where;
  if (cursor !== null) {
    pageValues.push(cursor.createdAtText, cursor.id);
    pageClause = `${where} AND (p.created_at, p.id) < ($${pageValues.length - 1}::timestamptz, $${pageValues.length}::uuid)`;
  }
  pageValues.push(limit + 1);
  const result = await executor.query<PrintRow>(
    `${PRINT_SELECT} WHERE ${pageClause}
      ORDER BY p.created_at DESC, p.id DESC
      LIMIT $${pageValues.length}`,
    pageValues,
  );
  const rows = result.rows.slice(0, limit);
  const hasMore = result.rows.length > limit;
  const last = rows[rows.length - 1];
  return {
    rows,
    hasMore,
    nextCursor: hasMore && last !== undefined ? { createdAtText: last.created_at_exact, id: last.id } : null,
    total,
  };
}

/**
 * 读取码最近 N 条导出/分享记录（码详情 `recentPrints`，stuck 不单独成行）。
 *
 * @param executor 池执行器。
 * @param familyId 家庭 id。
 * @param codeId 码 id。
 * @param limit 条数（默认 20）。
 * @returns 记录行（倒序）。
 */
export async function listRecentExportsByCode(
  executor: SqlExecutor,
  familyId: string,
  codeId: string,
  limit = 20,
): Promise<PrintRow[]> {
  const result = await executor.query<PrintRow>(
    `${PRINT_SELECT}
      WHERE p.family_id = $1 AND p.code_id = $2 AND p.action IN ('exported', 'shared')
      ORDER BY p.created_at DESC, p.id DESC
      LIMIT $3`,
    [familyId, codeId, limit],
  );
  return result.rows;
}

/**
 * 读取码最近一条导出/分享记录（stuck 克隆与内容有更新判定）。
 *
 * @param executor 事务/池执行器。
 * @param familyId 家庭 id。
 * @param codeId 码 id。
 * @returns 最近记录；无 null。
 */
export async function getLatestExportRecord(
  executor: SqlExecutor,
  familyId: string,
  codeId: string,
): Promise<PrintRow | null> {
  const result = await executor.query<PrintRow>(
    `${PRINT_SELECT}
      WHERE p.family_id = $1 AND p.code_id = $2 AND p.action IN ('exported', 'shared')
      ORDER BY p.created_at DESC, p.id DESC
      LIMIT 1`,
    [familyId, codeId],
  );
  return result.rows[0] ?? null;
}

/**
 * 读取码最近一条记录（贴好幂等判定）。
 *
 * @param executor 事务/池执行器。
 * @param familyId 家庭 id。
 * @param codeId 码 id。
 * @returns 最近记录；无 null。
 */
export async function getLatestPrintRecord(
  executor: SqlExecutor,
  familyId: string,
  codeId: string,
): Promise<PrintRow | null> {
  const result = await executor.query<PrintRow>(
    `${PRINT_SELECT}
      WHERE p.family_id = $1 AND p.code_id = $2
      ORDER BY p.created_at DESC, p.id DESC
      LIMIT 1`,
    [familyId, codeId],
  );
  return result.rows[0] ?? null;
}

/** 单码打印摘要聚合行。 */
export interface PrintAggregateRow {
  readonly code_id: string;
  readonly export_count: string;
  readonly last_exported_at: Date | null;
  readonly stuck_at: Date | null;
}

/**
 * 读取家庭内各码的打印摘要（实体列表/摘要用）。
 *
 * @param executor 池执行器。
 * @param familyId 家庭 id。
 * @returns 每个有记录的码的导出次数/最近导出/最近贴好。
 */
export async function listFamilyPrintAggregates(
  executor: SqlExecutor,
  familyId: string,
): Promise<PrintAggregateRow[]> {
  const result = await executor.query<PrintAggregateRow>(
    `SELECT code_id,
            count(*) FILTER (WHERE action IN ('exported', 'shared'))::text AS export_count,
            max(created_at) FILTER (WHERE action IN ('exported', 'shared')) AS last_exported_at,
            max(created_at) FILTER (WHERE action = 'stuck') AS stuck_at
       FROM label_prints
      WHERE family_id = $1
      GROUP BY code_id`,
    [familyId],
  );
  return result.rows;
}

/**
 * 读取单码打印摘要。
 *
 * @param executor 池执行器。
 * @param familyId 家庭 id。
 * @param codeId 码 id。
 * @returns 导出次数/最近导出/最近贴好；无记录返回零值。
 */
export async function getPrintAggregate(
  executor: SqlExecutor,
  familyId: string,
  codeId: string,
): Promise<{ exportCount: number; lastExportedAt: Date | null; stuckAt: Date | null }> {
  const result = await executor.query<PrintAggregateRow>(
    `SELECT code_id,
            count(*) FILTER (WHERE action IN ('exported', 'shared'))::text AS export_count,
            max(created_at) FILTER (WHERE action IN ('exported', 'shared')) AS last_exported_at,
            max(created_at) FILTER (WHERE action = 'stuck') AS stuck_at
       FROM label_prints
      WHERE family_id = $1 AND code_id = $2
      GROUP BY code_id`,
    [familyId, codeId],
  );
  const row = result.rows[0];
  if (row === undefined) return { exportCount: 0, lastExportedAt: null, stuckAt: null };
  return {
    exportCount: Number(row.export_count),
    lastExportedAt: row.last_exported_at,
    stuckAt: row.stuck_at,
  };
}

/** 家庭最新导出快照（内容有更新判定）。 */
export interface LatestExportSnapshotRow {
  readonly code_id: string;
  readonly created_at: Date;
  readonly fields_snapshot: LabelFieldsSnapshot;
  readonly template_snapshot: LabelTemplateSpec;
}

/**
 * 读取家庭内每个码最近一条导出/分享记录（实体列表 contentUpdated 判定）。
 *
 * @param executor 池执行器。
 * @param familyId 家庭 id。
 * @returns 每个码最近一条导出快照。
 */
export async function listLatestExportSnapshots(
  executor: SqlExecutor,
  familyId: string,
): Promise<LatestExportSnapshotRow[]> {
  const result = await executor.query<LatestExportSnapshotRow>(
    `SELECT DISTINCT ON (p.code_id)
            p.code_id, p.created_at, p.fields_snapshot, p.template_snapshot
       FROM label_prints p
      WHERE p.family_id = $1 AND p.action IN ('exported', 'shared')
      ORDER BY p.code_id, p.created_at DESC, p.id DESC`,
    [familyId],
  );
  return result.rows;
}
