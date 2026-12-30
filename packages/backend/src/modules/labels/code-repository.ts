/**
 * 标签码域仓储（namespaces / codes / code_bindings）。
 *
 * 职责：为发码、转移、退役、resolve 与实体标签列表提供参数化 SQL；所有写路径由调用方事务
 * （`Tx`）驱动，锁序与唯一约束依赖数据库保证（见 `docs/architecture/implementation/backend.md` §6.2）。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §4.9（标签域）、§7.19（端点）；
 * `docs/architecture/implementation/backend.md` §6.1（事务边界）、§6.2（锁序）；
 * `docs/architecture/backend/database-invariants.md` I7。
 *
 * 边界：只访问 `code_namespaces`/`codes`/`code_bindings`/`label_prints` 四张标签域表与
 * `label_templates`（模板由 template-repository 负责）；不 JOIN 业务表（实体/位置经只读端口）。
 *
 * 关键不变量：
 * - 序列只增不复用：`next_*_serial` 由 `UPDATE ... RETURNING` 行锁分配，耗尽返回 null（1000000 哨兵）；
 * - 每码/每实体至多一个开放绑定（部分唯一索引兜底），关闭绑定只写 `unbound_at/close_reason`；
 * - 码状态只 `active → retired`，退役写 `retired_at/retired_reason` 与 `version+1`。
 */
import { randomUUID } from 'node:crypto';

import type { SqlExecutor } from '../../db/query.js';
import type { Tx } from '../../db/uow.js';

/** 序列耗尽哨兵（`next_*_serial` 允许的最大值）。 */
export const SERIAL_EXHAUSTED = 1_000_000;

/** 最大可发序列号。 */
export const MAX_SERIAL = 999_999;

/** 家庭前缀起始值。 */
const PREFIX_START = 1000;

/** 家庭前缀最大值（4 位十进制）。 */
const PREFIX_END = 9999;

/** 码行。 */
export interface CodeRow {
  readonly id: string;
  readonly family_id: string;
  readonly namespace: string;
  readonly type: 1 | 2;
  readonly serial: number;
  readonly code: string;
  readonly state: 'active' | 'retired';
  readonly retired_at: Date | null;
  readonly retired_reason: string | null;
  readonly version: number;
  readonly created_at: Date;
  readonly updated_at: Date;
}

/** 绑定行。 */
export interface BindingRow {
  readonly id: string;
  readonly family_id: string;
  readonly code_id: string;
  readonly entity_type: 'item' | 'container';
  readonly entity_id: string;
  readonly entity_name_snapshot: string;
  readonly bound_at: Date;
  readonly unbound_at: Date | null;
  readonly close_reason: string | null;
  readonly actor_user_id: string | null;
}

/** 开放绑定行（仅当前码）。 */
export interface OpenBindingRow extends BindingRow {
  readonly code: string;
}

/** 发码写入输入。 */
export interface InsertCodeInput {
  /** 家庭 id。 */
  readonly familyId: string;
  /** 家庭前缀（4 位）。 */
  readonly namespace: string;
  /** 类型：1=物品、2=收纳盒。 */
  readonly type: 1 | 2;
  /** 序列号（1–999999）。 */
  readonly serial: number;
  /** canonical 码串。 */
  readonly code: string;
  /** 实体类型。 */
  readonly entityType: 'item' | 'container';
  /** 实体 id。 */
  readonly entityId: string;
  /** 实体名称快照。 */
  readonly entityName: string;
  /** 操作者用户 id（系统补码为 null）。 */
  readonly actorUserId: string | null;
}

/**
 * 读取家庭命名空间。
 *
 * @param executor 事务/池执行器。
 * @param familyId 家庭 id。
 * @returns 前缀与计数器；不存在 null。
 */
export async function getNamespace(
  executor: SqlExecutor,
  familyId: string,
): Promise<{ prefix: string; nextItemSerial: number; nextContainerSerial: number } | null> {
  const result = await executor.query<{
    prefix: string;
    next_item_serial: number;
    next_container_serial: number;
  }>(
    'SELECT prefix, next_item_serial, next_container_serial FROM code_namespaces WHERE family_id = $1',
    [familyId],
  );
  const row = result.rows[0];
  if (row === undefined) return null;
  return {
    prefix: row.prefix,
    nextItemSerial: Number(row.next_item_serial),
    nextContainerSerial: Number(row.next_container_serial),
  };
}

/**
 * 锁定并读取家庭命名空间（`SELECT ... FOR UPDATE`）。
 *
 * @param tx 家庭作用域事务。
 * @param familyId 家庭 id。
 * @returns 前缀；不存在 null。
 */
export async function lockNamespace(
  tx: Tx,
  familyId: string,
): Promise<{ prefix: string } | null> {
  const result = await tx.query<{ prefix: string }>(
    'SELECT prefix FROM code_namespaces WHERE family_id = $1 FOR UPDATE',
    [familyId],
  );
  return result.rows[0] ?? null;
}

/**
 * 创建家庭命名空间（幂等：并发下以唯一约束兜底）。
 *
 * @param tx 事务（家庭创建为系统作用域，也允许）。
 * @param familyId 家庭 id。
 * @returns 家庭前缀；已存在时返回既有前缀。
 * @throws 内部错误：前缀空间（1000–9999）耗尽时抛出。
 */
export async function insertNamespace(tx: Tx | { query: SqlExecutor['query'] }, familyId: string): Promise<{ prefix: string }> {
  const existing = await tx.query<{ prefix: string }>(
    'SELECT prefix FROM code_namespaces WHERE family_id = $1',
    [familyId],
  );
  if (existing.rows[0] !== undefined) return { prefix: existing.rows[0].prefix };

  // 优先取当前最大前缀 +1；回绕时从 1000 起找空洞。并发家庭创建可能竞争同一前缀，
  // 由 uq_code_namespaces_prefix 唯一约束兜底并重试下一个候选。
  const max = await tx.query<{ max_prefix: number | null }>(
    'SELECT MAX(prefix::int) AS max_prefix FROM code_namespaces',
  );
  const start = Math.max(PREFIX_START, Number(max.rows[0]?.max_prefix ?? PREFIX_START - 1) + 1);
  const candidates: number[] = [];
  for (let value = start; value <= PREFIX_END; value += 1) candidates.push(value);
  for (let value = PREFIX_START; value < start; value += 1) candidates.push(value);

  for (const candidate of candidates) {
    const prefix = String(candidate).padStart(4, '0');
    const inserted = await tx.query<{ prefix: string }>(
      `INSERT INTO code_namespaces (id, family_id, prefix)
       VALUES ($1, $2, $3)
       ON CONFLICT DO NOTHING
       RETURNING prefix`,
      [randomUUID(), familyId, prefix],
    );
    if (inserted.rows[0] !== undefined) return { prefix: inserted.rows[0].prefix };
    // 冲突可能来自 family_id（并发创建）或 prefix（被其它家庭占用）：重新检查 family。
    const current = await tx.query<{ prefix: string }>(
      'SELECT prefix FROM code_namespaces WHERE family_id = $1',
      [familyId],
    );
    if (current.rows[0] !== undefined) return { prefix: current.rows[0].prefix };
  }
  throw new Error('家庭前缀空间已用尽（1000–9999）');
}

/**
 * 分配指定类型的下一个序列号（行锁 + 只增）。
 *
 * @param tx 家庭作用域事务。
 * @param familyId 家庭 id。
 * @param type 1=物品、2=收纳盒。
 * @returns 序列号 1–999999；耗尽（计数器=哨兵）返回 null。
 */
export async function allocateSerial(tx: Tx, familyId: string, type: 1 | 2): Promise<number | null> {
  const column = type === 1 ? 'next_item_serial' : 'next_container_serial';
  const result = await tx.query<{ serial: number }>(
    `UPDATE code_namespaces
        SET ${column} = ${column} + 1,
            updated_at = now()
      WHERE family_id = $1
        AND ${column} <= $2
      RETURNING ${column} - 1 AS serial`,
    [familyId, MAX_SERIAL],
  );
  const row = result.rows[0];
  return row === undefined ? null : Number(row.serial);
}

/**
 * 插入码行与开放绑定（同一事务；码串已由调用方按格式函数生成）。
 *
 * @param tx 事务。
 * @param input 发码输入。
 * @returns 新码 id 与绑定 id。
 */
export async function insertCodeAndBinding(
  tx: Tx,
  input: InsertCodeInput,
): Promise<{ codeId: string; bindingId: string; createdAt: Date }> {
  const codeId = randomUUID();
  const inserted = await tx.query<{ created_at: Date }>(
    `INSERT INTO codes (id, family_id, namespace, type, serial, code, state)
     VALUES ($1, $2, $3, $4, $5, $6, 'active')
     RETURNING created_at`,
    [codeId, input.familyId, input.namespace, input.type, input.serial, input.code],
  );
  const bindingId = randomUUID();
  await tx.query(
    `INSERT INTO code_bindings
       (id, family_id, code_id, entity_type, entity_id, entity_name_snapshot, actor_user_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [bindingId, input.familyId, codeId, input.entityType, input.entityId, input.entityName, input.actorUserId],
  );
  return { codeId, bindingId, createdAt: inserted.rows[0]?.created_at ?? new Date() };
}

/** 码查询条件。 */
export interface CodeLookupOptions {
  /** 是否 `FOR UPDATE` 锁定码行（转移/退役）。 */
  readonly forUpdate?: boolean;
}

/**
 * 按 id 读取码（家庭过滤）。
 *
 * @param executor 事务/池执行器。
 * @param familyId 家庭 id。
 * @param codeId 码 id。
 * @param options 锁选项。
 * @returns 码行；不存在/跨家庭 null。
 */
export async function getCodeById(
  executor: SqlExecutor,
  familyId: string,
  codeId: string,
  options: CodeLookupOptions = {},
): Promise<CodeRow | null> {
  const result = await executor.query<CodeRow>(
    `SELECT * FROM codes WHERE id = $1 AND family_id = $2${options.forUpdate === true ? ' FOR UPDATE' : ''}`,
    [codeId, familyId],
  );
  return result.rows[0] ?? null;
}

/**
 * 按码串读取码（全局唯一，resolve 用；不按家庭过滤以便区分「不存在」与「非本家庭」）。
 *
 * @param executor 池执行器（只读）。
 * @param code canonical 码串。
 * @returns 码行；不存在 null。
 */
export async function getCodeByString(executor: SqlExecutor, code: string): Promise<CodeRow | null> {
  const result = await executor.query<CodeRow>('SELECT * FROM codes WHERE code = $1', [code]);
  return result.rows[0] ?? null;
}

/**
 * 读取实体当前的开放绑定（含码串）。
 *
 * @param executor 事务/池执行器。
 * @param familyId 家庭 id。
 * @param entityType 实体类型。
 * @param entityId 实体 id。
 * @returns 开放绑定；无码 null。
 */
export async function findOpenBindingByEntity(
  executor: SqlExecutor,
  familyId: string,
  entityType: 'item' | 'container',
  entityId: string,
): Promise<OpenBindingRow | null> {
  const result = await executor.query<OpenBindingRow>(
    `SELECT b.*, c.code
       FROM code_bindings b JOIN codes c ON c.id = b.code_id AND c.family_id = b.family_id
      WHERE b.family_id = $1 AND b.entity_type = $2 AND b.entity_id = $3 AND b.unbound_at IS NULL`,
    [familyId, entityType, entityId],
  );
  return result.rows[0] ?? null;
}

/**
 * 读取码当前开放绑定。
 *
 * @param executor 事务/池执行器。
 * @param familyId 家庭 id。
 * @param codeId 码 id。
 * @returns 开放绑定；无 null。
 */
export async function findOpenBindingByCode(
  executor: SqlExecutor,
  familyId: string,
  codeId: string,
): Promise<BindingRow | null> {
  const result = await executor.query<BindingRow>(
    'SELECT * FROM code_bindings WHERE code_id = $1 AND family_id = $2 AND unbound_at IS NULL',
    [codeId, familyId],
  );
  return result.rows[0] ?? null;
}

/**
 * 读取码的绑定历史（倒序，含当前）。
 *
 * @param executor 池执行器。
 * @param familyId 家庭 id。
 * @param codeId 码 id。
 * @returns 绑定行列表。
 */
export async function listBindingsByCode(
  executor: SqlExecutor,
  familyId: string,
  codeId: string,
): Promise<BindingRow[]> {
  const result = await executor.query<BindingRow>(
    `SELECT * FROM code_bindings
      WHERE family_id = $1 AND code_id = $2
      ORDER BY bound_at DESC, id DESC`,
    [familyId, codeId],
  );
  return result.rows;
}

/**
 * 读取家庭全部绑定（实体列表/摘要用；单家庭万级可接受）。
 *
 * @param executor 池执行器。
 * @param familyId 家庭 id。
 * @returns 绑定行（按 bound_at DESC,id DESC）。
 */
export async function listFamilyBindings(executor: SqlExecutor, familyId: string): Promise<BindingRow[]> {
  const result = await executor.query<BindingRow>(
    `SELECT * FROM code_bindings
      WHERE family_id = $1
      ORDER BY bound_at DESC, id DESC`,
    [familyId],
  );
  return result.rows;
}

/**
 * 读取家庭全部码行。
 *
 * @param executor 池执行器。
 * @param familyId 家庭 id。
 * @returns 码行。
 */
export async function listFamilyCodes(executor: SqlExecutor, familyId: string): Promise<CodeRow[]> {
  const result = await executor.query<CodeRow>('SELECT * FROM codes WHERE family_id = $1', [familyId]);
  return result.rows;
}

/**
 * 按 id 批量读取码行（家庭过滤）。
 *
 * @param executor 池执行器。
 * @param familyId 家庭 id。
 * @param codeIds 码 id 列表。
 * @returns 码行（顺序不保证）。
 */
export async function listCodesByIds(
  executor: SqlExecutor,
  familyId: string,
  codeIds: readonly string[],
): Promise<CodeRow[]> {
  if (codeIds.length === 0) return [];
  const result = await executor.query<CodeRow>(
    'SELECT * FROM codes WHERE family_id = $1 AND id = ANY($2::uuid[])',
    [familyId, codeIds],
  );
  return result.rows;
}

/**
 * 按码串模式搜索家庭码（`q` 关键词匹配码串用）。
 *
 * @param executor 池执行器。
 * @param familyId 家庭 id。
 * @param pattern `%关键词%`。
 * @returns 匹配码行（最多 200 条）。
 */
export async function searchCodesByPattern(
  executor: SqlExecutor,
  familyId: string,
  pattern: string,
): Promise<CodeRow[]> {
  const result = await executor.query<CodeRow>(
    `SELECT * FROM codes WHERE family_id = $1 AND code ILIKE $2 ORDER BY created_at DESC, id DESC LIMIT 200`,
    [familyId, pattern],
  );
  return result.rows;
}

/**
 * 关闭开放绑定（只写 `unbound_at/close_reason`）。
 *
 * @param tx 事务。
 * @param bindingId 绑定 id。
 * @param closeReason 关闭原因。
 * @param now 发生时间。
 */
export async function closeBinding(
  tx: Tx,
  bindingId: string,
  closeReason: 'transferred' | 'retired' | 'entity_purged',
  now: Date,
): Promise<void> {
  await tx.query(
    `UPDATE code_bindings
        SET unbound_at = $3, close_reason = $2
      WHERE id = $1 AND unbound_at IS NULL`,
    [bindingId, closeReason, now],
  );
}

/**
 * 打开新绑定（快照目标实体名称）。
 *
 * @param tx 事务。
 * @param input 绑定输入。
 * @returns 新绑定 id。
 */
export async function openBinding(
  tx: Tx,
  input: {
    readonly familyId: string;
    readonly codeId: string;
    readonly entityType: 'item' | 'container';
    readonly entityId: string;
    readonly entityName: string;
    readonly actorUserId: string | null;
    readonly now: Date;
  },
): Promise<string> {
  const bindingId = randomUUID();
  await tx.query(
    `INSERT INTO code_bindings
       (id, family_id, code_id, entity_type, entity_id, entity_name_snapshot, bound_at, actor_user_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      bindingId,
      input.familyId,
      input.codeId,
      input.entityType,
      input.entityId,
      input.entityName,
      input.now,
      input.actorUserId,
    ],
  );
  return bindingId;
}

/**
 * 退役码行（条件更新：仅 active 生效）。
 *
 * @param tx 事务。
 * @param input 家庭/码/原因/时间。
 * @returns 是否更新（false=已是 retired）。
 */
export async function retireCode(
  tx: Tx,
  input: {
    readonly familyId: string;
    readonly codeId: string;
    readonly reason: 'label_lost' | 'label_damaged' | 'manual' | 'replaced_by_transfer' | 'entity_purged';
    readonly now: Date;
  },
): Promise<boolean> {
  const result = await tx.query(
    `UPDATE codes
        SET state = 'retired',
            retired_at = $3,
            retired_reason = $4,
            version = version + 1,
            updated_at = $3
      WHERE id = $1 AND family_id = $2 AND state = 'active'`,
    [input.codeId, input.familyId, input.now, input.reason],
  );
  return (result.rowCount ?? 0) > 0;
}

/**
 * 递增码版本（换绑后更新审计计数与更新时间）。
 *
 * @param tx 事务。
 * @param familyId 家庭 id。
 * @param codeId 码 id。
 * @param now 发生时间。
 */
export async function bumpCodeVersion(tx: Tx, familyId: string, codeId: string, now: Date): Promise<void> {
  await tx.query(
    'UPDATE codes SET version = version + 1, updated_at = $3 WHERE id = $1 AND family_id = $2',
    [codeId, familyId, now],
  );
}

/**
 * 按 id 升序锁定多个码行（转移时退役目标旧码，锁序固定避免死锁）。
 *
 * @param tx 事务。
 * @param familyId 家庭 id。
 * @param codeIds 码 id 列表。
 * @returns 码行（按 id 升序）。
 */
export async function lockCodesByIds(
  tx: Tx,
  familyId: string,
  codeIds: readonly string[],
): Promise<CodeRow[]> {
  if (codeIds.length === 0) return [];
  const result = await tx.query<CodeRow>(
    `SELECT * FROM codes
      WHERE family_id = $1 AND id = ANY($2::uuid[])
      ORDER BY id
      FOR UPDATE`,
    [familyId, codeIds],
  );
  return result.rows;
}

/** 家庭码口径计数（summary 用）。 */
export async function countFamilyCodes(
  executor: SqlExecutor,
  familyId: string,
): Promise<{ active: number; retired: number }> {
  const result = await executor.query<{ state: 'active' | 'retired'; count: string }>(
    'SELECT state, count(*)::text AS count FROM codes WHERE family_id = $1 GROUP BY state',
    [familyId],
  );
  let active = 0;
  let retired = 0;
  for (const row of result.rows) {
    if (row.state === 'active') active = Number(row.count);
    else retired = Number(row.count);
  }
  return { active, retired };
}
