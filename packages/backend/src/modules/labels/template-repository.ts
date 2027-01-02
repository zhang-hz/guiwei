/**
 * 标签模板仓储（label_templates：系统模板 family_id=NULL + 家庭模板）。
 *
 * 职责：模板列表/读取/默认解析/写入（创建、原地编辑、删除、设默认）；系统模板只读由服务层保证，
 * 仓储不做权限判断。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §4.9（label_templates）、§7.19（模板端点）。
 *
 * 边界：不解析 spec 业务规则（`spec-policy.ts` 负责）；不访问码/记录表。
 *
 * 关键不变量：
 * - `family_id IS NULL` 为系统模板，只随迁移种子存在，不写/不删；每个 kind 有 40×30（默认解析）
 *   与 60×40（保留）两套，按固定内置名解析，不依赖列表更新时间；
 * - 家庭内名称唯一（`uq_label_templates_family_name` NULLS NOT DISTINCT），每家庭每 kind 至多一个默认；
 * - 删除家庭模板时打印记录 `template_id` 由 FK `ON DELETE SET NULL` 置空、快照保留。
 */
import { randomUUID } from 'node:crypto';

import type { LabelTemplateKind, LabelTemplateSpec } from '@guiwei/shared';

import type { SqlExecutor } from '../../db/query.js';
import type { Tx } from '../../db/uow.js';

/** 系统模板内置名（与迁移种子一致，运行期只读），按尺寸与 kind 索引。 */
export const SYSTEM_TEMPLATE_NAMES_BY_SIZE = Object.freeze({
  '40x30': Object.freeze({
    item: 'item-standard-40x30',
    container: 'container-standard-40x30',
  }),
  '60x40': Object.freeze({
    item: 'item-standard-60x40',
    container: 'container-standard-60x40',
  }),
} as const);

/** 默认解析使用的系统模板内置名（无家庭默认时使用 40×30）。 */
export const SYSTEM_TEMPLATE_NAMES = SYSTEM_TEMPLATE_NAMES_BY_SIZE['40x30'];

/** 模板行。 */
export interface TemplateRow {
  readonly id: string;
  readonly family_id: string | null;
  readonly kind: LabelTemplateKind;
  readonly name: string;
  readonly spec: LabelTemplateSpec;
  readonly is_default: boolean;
  readonly created_by: string | null;
  readonly created_at: Date;
  readonly updated_at: Date;
}

/**
 * 列出家庭可见模板（系统 4 套：每 kind 两尺寸 + 家庭模板；系统在前，家庭按更新时间倒序）。
 *
 * @param executor 池执行器。
 * @param familyId 家庭 id。
 * @param kind 可选种类过滤。
 * @returns 模板行。
 */
export async function listTemplates(
  executor: SqlExecutor,
  familyId: string,
  kind?: LabelTemplateKind,
): Promise<TemplateRow[]> {
  const values: unknown[] = [familyId];
  let kindClause = '';
  if (kind !== undefined) {
    values.push(kind);
    kindClause = ` AND kind = $${values.length}`;
  }
  const result = await executor.query<TemplateRow>(
    `SELECT * FROM label_templates
      WHERE (family_id IS NULL OR family_id = $1)${kindClause}
      ORDER BY (family_id IS NULL) DESC, updated_at DESC, id DESC`,
    values,
  );
  return result.rows;
}

/**
 * 按 id 读取家庭可见模板（系统或本家庭）。
 *
 * @param executor 池执行器。
 * @param familyId 家庭 id。
 * @param templateId 模板 id。
 * @returns 模板行；不存在/跨家庭 null。
 */
export async function getTemplate(
  executor: SqlExecutor,
  familyId: string,
  templateId: string,
): Promise<TemplateRow | null> {
  const result = await executor.query<TemplateRow>(
    'SELECT * FROM label_templates WHERE id = $1 AND (family_id = $2 OR family_id IS NULL)',
    [templateId, familyId],
  );
  return result.rows[0] ?? null;
}

/**
 * 读取系统内置模板。
 *
 * @param executor 池执行器。
 * @param kind 模板种类。
 * @param size 系统模板尺寸（缺省 40×30，即默认解析目标）。
 * @returns 系统模板行；缺失（迁移异常）null。
 */
export async function getSystemTemplate(
  executor: SqlExecutor,
  kind: LabelTemplateKind,
  size: keyof typeof SYSTEM_TEMPLATE_NAMES_BY_SIZE = '40x30',
): Promise<TemplateRow | null> {
  const result = await executor.query<TemplateRow>(
    'SELECT * FROM label_templates WHERE family_id IS NULL AND name = $1',
    [SYSTEM_TEMPLATE_NAMES_BY_SIZE[size][kind]],
  );
  return result.rows[0] ?? null;
}

/**
 * 读取家庭该 kind 的默认模板。
 *
 * @param executor 池执行器。
 * @param familyId 家庭 id。
 * @param kind 模板种类。
 * @returns 默认模板行；无家庭默认 null。
 */
export async function getFamilyDefaultTemplate(
  executor: SqlExecutor,
  familyId: string,
  kind: LabelTemplateKind,
): Promise<TemplateRow | null> {
  const result = await executor.query<TemplateRow>(
    'SELECT * FROM label_templates WHERE family_id = $1 AND kind = $2 AND is_default ORDER BY updated_at DESC LIMIT 1',
    [familyId, kind],
  );
  return result.rows[0] ?? null;
}

/**
 * 按家庭内名称查找模板（唯一性校验）。
 *
 * @param executor 池执行器。
 * @param familyId 家庭 id。
 * @param name 模板名。
 * @returns 模板行；不存在 null。
 */
export async function findTemplateByName(
  executor: SqlExecutor,
  familyId: string,
  name: string,
): Promise<TemplateRow | null> {
  const result = await executor.query<TemplateRow>(
    'SELECT * FROM label_templates WHERE family_id = $1 AND name = $2',
    [familyId, name],
  );
  return result.rows[0] ?? null;
}

/**
 * 插入家庭模板。
 *
 * @param tx 家庭作用域事务。
 * @param input 模板字段。
 * @returns 新模板 id 与时间。
 */
export async function insertTemplate(
  tx: Tx,
  input: {
    readonly familyId: string;
    readonly kind: LabelTemplateKind;
    readonly name: string;
    readonly spec: LabelTemplateSpec;
    readonly createdBy: string | null;
    readonly now: Date;
  },
): Promise<{ id: string; createdAt: Date; updatedAt: Date }> {
  const id = randomUUID();
  await tx.query(
    `INSERT INTO label_templates (id, family_id, kind, name, spec, is_default, created_by, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5::jsonb, false, $6, $7, $7)`,
    [id, input.familyId, input.kind, input.name, JSON.stringify(input.spec), input.createdBy, input.now],
  );
  return { id, createdAt: input.now, updatedAt: input.now };
}

/**
 * 原地更新家庭模板（名称/规格；`kind` 不可改）。
 *
 * @param tx 家庭作用域事务。
 * @param input 模板 id/名称/规格/时间。
 */
export async function updateTemplate(
  tx: Tx,
  input: {
    readonly familyId: string;
    readonly templateId: string;
    readonly name: string | null;
    readonly spec: LabelTemplateSpec | null;
    readonly now: Date;
  },
): Promise<void> {
  await tx.query(
    `UPDATE label_templates
        SET name = COALESCE($3, name),
            spec = COALESCE($4::jsonb, spec),
            updated_at = $5
      WHERE id = $1 AND family_id = $2`,
    [input.templateId, input.familyId, input.name, input.spec === null ? null : JSON.stringify(input.spec), input.now],
  );
}

/**
 * 删除家庭模板。
 *
 * @param tx 家庭作用域事务。
 * @param familyId 家庭 id。
 * @param templateId 模板 id。
 * @returns 是否删除（false=不存在/系统模板）。
 * @remarks 打印记录 `template_id` 由外键 `ON DELETE SET NULL` 置空，快照不受影响。
 */
export async function deleteTemplate(tx: Tx, familyId: string, templateId: string): Promise<boolean> {
  const result = await tx.query('DELETE FROM label_templates WHERE id = $1 AND family_id = $2', [
    templateId,
    familyId,
  ]);
  return (result.rowCount ?? 0) > 0;
}

/**
 * 清除该 kind 的家庭默认标记（设默认/删除默认回退的前置操作）。
 *
 * @param tx 家庭作用域事务。
 * @param familyId 家庭 id。
 * @param kind 模板种类。
 * @param now 更新时间。
 */
export async function clearKindDefault(
  tx: Tx,
  familyId: string,
  kind: LabelTemplateKind,
  now: Date,
): Promise<void> {
  await tx.query(
    `UPDATE label_templates SET is_default = false, updated_at = $3
      WHERE family_id = $1 AND kind = $2 AND is_default`,
    [familyId, kind, now],
  );
}

/**
 * 设置家庭模板为默认（调用方先清除同 kind 旧默认）。
 *
 * @param tx 家庭作用域事务。
 * @param familyId 家庭 id。
 * @param templateId 模板 id。
 * @param now 更新时间。
 * @returns 是否更新（false=不存在/跨家庭）。
 */
export async function setDefaultTemplate(
  tx: Tx,
  familyId: string,
  templateId: string,
  now: Date,
): Promise<boolean> {
  const result = await tx.query(
    'UPDATE label_templates SET is_default = true, updated_at = $3 WHERE id = $1 AND family_id = $2',
    [templateId, familyId, now],
  );
  return (result.rowCount ?? 0) > 0;
}
