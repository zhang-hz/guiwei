/**
 * 导出仓储：`export_jobs` 生命周期、导出只读投影与家庭导出内容读取。
 *
 * 职责：为导出服务提供导出任务行 CRUD（本模块自有表）与家庭/管理台导出的只读投影；
 * 归档产物登记已迁移到 media 的 `MediaArchivePort`（本文件不写 files/file_refs）。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §7.2、§7.16、§4.7（DDL）；
 * ADR-151（导出为后台任务）、ADR-162（管理台跨模块只读聚合例外）。
 *
 * 边界（BIM-4 例外）：对 items/categories/rooms/cabinets/containers/families 的 SELECT 属管理台**只读聚合
 * 读模型**——不写他模块业务状态、不参与其写事务、不复制其业务不变量；仅用于导出/统计投影。
 * 新增跨模块读取需评审；能经既有 service/端口时不得直接 SQL。
 *
 * 维护归属：管理与运维。
 */
import { randomUUID } from 'node:crypto';

import type { SqlExecutor } from '../../db/query.js';
import type { ExportJobRow, FamilyExportData } from './types.js';

/** `export_jobs` 数据库行（filters/error 为 jsonb，snake_case 与 DDL 对齐）。 */
interface ExportJobDbRow {
  readonly id: string;
  readonly family_id: string;
  readonly format: 'csv' | 'json_zip';
  readonly filters: unknown;
  readonly status: ExportJobRow['status'];
  readonly progress: number;
  readonly file_id: string | null;
  readonly row_count: number | null;
  readonly error: unknown;
  readonly created_by: string | null;
  readonly created_at: Date;
  readonly finished_at: Date | null;
  readonly expires_at: Date | null;
}
/**
 * 创建导出任务行。
 *
 * @param executor 事务执行器。
 * @param input 家庭、格式、筛选、创建者。
 * @returns 新行。
 */
export async function insertExportJob(
  executor: SqlExecutor,
  input: {
    readonly familyId: string;
    readonly format: 'csv' | 'json_zip';
    readonly filters: Readonly<Record<string, unknown>>;
    readonly createdBy: string | null;
  },
): Promise<ExportJobRow> {
  const result = await executor.query<ExportJobDbRow>(
    `INSERT INTO export_jobs (id, family_id, format, filters, status, progress, created_by)
     VALUES ($1, $2, $3, $4::jsonb, 'queued', 0, $5)
     RETURNING *`,
    [randomUUID(), input.familyId, input.format, JSON.stringify(input.filters), input.createdBy],
  );
  const row = result.rows[0];
  if (row === undefined) {
    throw new Error('export_jobs INSERT 未返回行');
  }
  return mapExportJob(row);
}

/** 导出任务行映射。 */
function mapExportJob(row: ExportJobDbRow): ExportJobRow {
  return {
    id: row.id,
    family_id: row.family_id,
    format: row.format,
    filters:
      typeof row.filters === 'object' && row.filters !== null
        ? (row.filters as Record<string, unknown>)
        : {},
    status: row.status,
    progress: row.progress,
    file_id: row.file_id,
    row_count: row.row_count,
    error: row.error,
    created_by: row.created_by,
    created_at: row.created_at,
    finished_at: row.finished_at,
    expires_at: row.expires_at,
  };
}

/**
 * 读取导出任务（家庭内）。
 *
 * @param executor 事务/池执行器。
 * @param familyId 家庭 id。
 * @param exportJobId 导出任务 id。
 * @returns 行或 null。
 */
export async function selectExportJob(
  executor: SqlExecutor,
  familyId: string,
  exportJobId: string,
): Promise<ExportJobRow | null> {
  const result = await executor.query<ExportJobDbRow>(
    `SELECT * FROM export_jobs WHERE id = $1 AND family_id = $2`,
    [exportJobId, familyId],
  );
  const row = result.rows[0];
  return row === undefined ? null : mapExportJob(row);
}

/** 更新导出任务进度的补丁。 */
export interface ExportJobPatch {
  readonly status?: ExportJobRow['status'];
  readonly progress?: number;
  readonly fileId?: string | null;
  readonly rowCount?: number | null;
  readonly error?: Readonly<Record<string, unknown>> | null;
  readonly finishedAt?: Date | null;
  readonly expiresAt?: Date | null;
}

/**
 * 更新导出任务（状态/进度/产物/错误）。
 *
 * @param executor 事务执行器。
 * @param exportJobId 导出任务 id。
 * @param patch 更新字段。
 * @returns 更新后的行或 null。
 */
export async function updateExportJob(
  executor: SqlExecutor,
  exportJobId: string,
  patch: ExportJobPatch,
): Promise<ExportJobRow | null> {
  const sets: string[] = [];
  const params: unknown[] = [exportJobId];
  const push = (column: string, value: unknown, cast = ''): void => {
    params.push(value);
    sets.push(`${column} = $${params.length}${cast}`);
  };
  if (patch.status !== undefined) push('status', patch.status);
  if (patch.progress !== undefined) push('progress', patch.progress);
  if (patch.fileId !== undefined) push('file_id', patch.fileId);
  if (patch.rowCount !== undefined) push('row_count', patch.rowCount);
  if (patch.error !== undefined) {
    push('error', patch.error === null ? null : JSON.stringify(patch.error), '::jsonb');
  }
  if (patch.finishedAt !== undefined) push('finished_at', patch.finishedAt);
  if (patch.expiresAt !== undefined) push('expires_at', patch.expiresAt);
  if (sets.length === 0) {
    return selectExportJob(executor, '', exportJobId);
  }
  const result = await executor.query<ExportJobDbRow>(
    `UPDATE export_jobs SET ${sets.join(', ')} WHERE id = $1 RETURNING *`,
    params,
  );
  const row = result.rows[0];
  return row === undefined ? null : mapExportJob(row);
}

/**
 * 查询导出任务对应的进度任务 id（`jobs.payload->>'exportJobId'`）。
 *
 * @param executor 事务/池执行器。
 * @param exportJobId 导出任务 id。
 * @returns 任务 id 或 null。
 */
export async function selectExportTaskJobId(
  executor: SqlExecutor,
  exportJobId: string,
): Promise<string | null> {
  const result = await executor.query<{ id: string }>(
    `SELECT id FROM jobs WHERE payload->>'exportJobId' = $1 ORDER BY created_at DESC LIMIT 1`,
    [exportJobId],
  );
  return result.rows[0]?.id ?? null;
}

/**
 * 读取导出用物品行（只读投影；CSV/JSON 导出与管理台导入共用字段口径）。
 *
 * @param executor 事务/池执行器。
 * @param familyId 家庭 id。
 * @param limit 行数上限（防止单次导出过大）。
 * @returns 物品行（按创建时间）。
 */
export async function selectItemsForExport(
  executor: SqlExecutor,
  familyId: string,
  limit: number,
): Promise<Record<string, unknown>[]> {
  const result = await executor.query<Record<string, unknown>>(
    `SELECT i.id, i.name, i.description, c.name AS category, i.quantity, i.unit, i.status,
            i.brand, i.barcode, i.color, i.material, i.dimensions_cm, i.expires_at,
            i.cell_id, i.container_id, i.updated_at, i.created_at
       FROM items i
       LEFT JOIN categories c ON c.id = i.category_id
      WHERE i.family_id = $1 AND i.deleted_at IS NULL
      ORDER BY i.created_at, i.id
      LIMIT $2`,
    [familyId, limit],
  );
  return result.rows;
}

/**
 * 读取家庭导出内容（只读投影；照片以 fileId 引用导出，不内嵌字节）。
 *
 * @param executor 事务/池执行器。
 * @param familyId 家庭 id。
 * @returns 导出内容。
 */
export async function selectFamilyExportData(
  executor: SqlExecutor,
  familyId: string,
): Promise<FamilyExportData> {
  const [family, rooms, cabinets, containers, items] = await Promise.all([
    executor.query<{ id: string; name: string; settings: unknown; timezone: string | null }>(
      `SELECT id, name, settings FROM families WHERE id = $1`,
      [familyId],
    ),
    executor.query<Record<string, unknown>>(
      `SELECT id, name, icon, color, sort_order, note, version, created_at, updated_at
         FROM rooms WHERE family_id = $1 AND deleted_at IS NULL ORDER BY sort_order, name`,
      [familyId],
    ),
    executor.query<Record<string, unknown>>(
      `SELECT id, room_id, name, template, structure_revision, generator_version, sort_order, note,
              version, created_at, updated_at
         FROM cabinets WHERE family_id = $1 AND deleted_at IS NULL ORDER BY sort_order, name`,
      [familyId],
    ),
    executor.query<Record<string, unknown>>(
      `SELECT id, cabinet_id, cell_id, parent_container_id, kind, name, color, capacity_points,
              compartments, placement_layer, placement_column, placement_units, depth, sort_order,
              version, created_at, updated_at
         FROM containers WHERE family_id = $1 AND deleted_at IS NULL ORDER BY cabinet_id, sort_order, id`,
      [familyId],
    ),
    executor.query<Record<string, unknown>>(
      `SELECT id, name, description, category_id, quantity, unit, status, brand, barcode, color,
              material, dimensions_cm, attributes, packaging, specs, purchase_date, purchase_price_cents,
              currency, warranty_until, expires_at, model_id, model_revision, model_override,
              last_used_at, last_moved_at, version, created_at, updated_at, deleted_at
         FROM items WHERE family_id = $1 AND deleted_at IS NULL ORDER BY created_at, id`,
      [familyId],
    ),
  ]);
  const settings =
    typeof family.rows[0]?.settings === 'object' && family.rows[0]?.settings !== null
      ? (family.rows[0]?.settings as Record<string, unknown>)
      : {};
  const timezone = typeof settings['timezone'] === 'string' ? (settings['timezone'] as string) : 'Asia/Shanghai';
  return {
    family: { id: familyId, name: family.rows[0]?.name ?? '家庭', timezone },
    rooms: rooms.rows,
    cabinets: cabinets.rows,
    containers: containers.rows,
    items: items.rows,
  };
}

