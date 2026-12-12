/**
 * 家庭标签状态快照（码/绑定/打印聚合的内存投影）。
 *
 * 职责：一次性读取单家庭全部码、绑定、打印摘要与最近导出快照，供实体列表、summary、详情与
 * 记录列表在同一请求内派生展示状态、内容更新与打印摘要；避免逐实体 N+1 查询。
 *
 * 权威文档：`docs/progress/code-feature-design-final-v2.1.md` §5.6（派生状态）、
 * §6.9（单家庭万级规模：列表按索引取数后内存归并）。
 *
 * 边界：只读、单家庭；不做过滤/分页（服务层负责）；不缓存跨请求（单家庭万级读取可接受）。
 *
 * 关键不变量：
 * - 每码最多一个开放绑定（部分唯一索引）；`latestByEntity` 按 `bound_at DESC, id DESC` 取最近一条；
 * - 打印摘要缺省为零值；`latestExports` 每个码至多一条（最近导出/分享）。
 */
import type { LabelEntityType } from '@guiwei/shared';

import type { SqlExecutor } from '../../db/query.js';
import {
  listFamilyBindings,
  listFamilyCodes,
  type BindingRow,
  type CodeRow,
} from './code-repository.js';
import {
  listFamilyPrintAggregates,
  listLatestExportSnapshots,
  type LatestExportSnapshotRow,
  type PrintAggregateRow,
} from './print-repository.js';

/** 码打印摘要（缺省零值）。 */
export interface CodePrintStats {
  /** 导出/分享次数。 */
  readonly exportCount: number;
  /** 最近导出/分享时间。 */
  readonly lastExportedAt: Date | null;
  /** 最近贴好时间。 */
  readonly stuckAt: Date | null;
}

/** 家庭标签状态快照。 */
export interface FamilyLabelState {
  /** 码 id → 码行。 */
  readonly codes: Map<string, CodeRow>;
  /** 码 id → 绑定历史（按 bound_at DESC,id DESC）。 */
  readonly bindingsByCode: Map<string, BindingRow[]>;
  /** 实体键 → 最近一次绑定（含已关闭；用于展示 retired 码）。 */
  readonly latestByEntity: Map<string, BindingRow>;
  /** 实体键 → 当前开放绑定（有码）。 */
  readonly openByEntity: Map<string, BindingRow>;
  /** 码 id → 打印摘要。 */
  readonly printStats: Map<string, CodePrintStats>;
  /** 码 id → 最近一条导出/分享快照。 */
  readonly latestExports: Map<string, LatestExportSnapshotRow>;
}

/** 实体键（类型 + 实体 id）。 */
export function entityKey(entityType: LabelEntityType, entityId: string): string {
  return `${entityType}:${entityId}`;
}

/**
 * 读取家庭标签状态快照。
 *
 * @param executor 池执行器（只读）。
 * @param familyId 家庭 id。
 * @returns 状态快照。
 */
export async function loadFamilyLabelState(executor: SqlExecutor, familyId: string): Promise<FamilyLabelState> {
  const [codes, bindings, aggregates, latestExports] = await Promise.all([
    listFamilyCodes(executor, familyId),
    listFamilyBindings(executor, familyId),
    listFamilyPrintAggregates(executor, familyId),
    listLatestExportSnapshots(executor, familyId),
  ]);

  const codeMap = new Map<string, CodeRow>();
  for (const code of codes) codeMap.set(code.id, code);

  const bindingsByCode = new Map<string, BindingRow[]>();
  const latestByEntity = new Map<string, BindingRow>();
  const openByEntity = new Map<string, BindingRow>();
  for (const binding of bindings) {
    const list = bindingsByCode.get(binding.code_id) ?? [];
    list.push(binding);
    bindingsByCode.set(binding.code_id, list);
    const key = entityKey(binding.entity_type, binding.entity_id);
    if (!latestByEntity.has(key)) {
      // 查询已按 bound_at DESC,id DESC 排序，首个即最近绑定。
      latestByEntity.set(key, binding);
    }
    if (binding.unbound_at === null) {
      openByEntity.set(key, binding);
    }
  }

  const printStats = new Map<string, CodePrintStats>();
  for (const aggregate of aggregates) {
    printStats.set(aggregate.code_id, printStatsOfRow(aggregate));
  }
  const latestExportMap = new Map<string, LatestExportSnapshotRow>();
  for (const row of latestExports) latestExportMap.set(row.code_id, row);

  return {
    codes: codeMap,
    bindingsByCode,
    latestByEntity,
    openByEntity,
    printStats,
    latestExports: latestExportMap,
  };
}

/** 聚合行 → 打印摘要。 */
function printStatsOfRow(row: PrintAggregateRow): CodePrintStats {
  return {
    exportCount: Number(row.export_count),
    lastExportedAt: row.last_exported_at,
    stuckAt: row.stuck_at,
  };
}

/**
 * 读取实体当前码（优先开放绑定；否则最近绑定的 retired 码）。
 *
 * @param state 家庭状态快照。
 * @param entityType 实体类型。
 * @param entityId 实体 id。
 * @returns 展示码行；无码历史 null。
 */
export function displayCodeOf(
  state: FamilyLabelState,
  entityType: LabelEntityType,
  entityId: string,
): CodeRow | null {
  const key = entityKey(entityType, entityId);
  const open = state.openByEntity.get(key);
  const binding = open ?? state.latestByEntity.get(key);
  if (binding === undefined) return null;
  const code = state.codes.get(binding.code_id);
  if (code === undefined) return null;
  // 转移后原实体的绑定是 closed(transferred)，码仍在别处 active：该实体应显示「无码」，
  // 仅当最近码本身已 retired 时才展示「已停用」历史码（设计 §5.6）。
  if (open === undefined && code.state !== 'retired') return null;
  return code;
}

/**
 * 读取实体当前开放绑定对应的 active 码。
 *
 * @param state 家庭状态快照。
 * @param entityType 实体类型。
 * @param entityId 实体 id。
 * @returns active 码行；无码 null。
 */
export function activeCodeOf(
  state: FamilyLabelState,
  entityType: LabelEntityType,
  entityId: string,
): CodeRow | null {
  const binding = state.openByEntity.get(entityKey(entityType, entityId));
  if (binding === undefined) return null;
  const code = state.codes.get(binding.code_id);
  return code === undefined || code.state !== 'active' ? null : code;
}

/**
 * 读取实体最近一次绑定（含已关闭）。
 *
 * @param state 家庭状态快照。
 * @param entityType 实体类型。
 * @param entityId 实体 id。
 * @returns 绑定行；无历史 null。
 */
export function latestBindingOf(
  state: FamilyLabelState,
  entityType: LabelEntityType,
  entityId: string,
): BindingRow | null {
  return state.latestByEntity.get(entityKey(entityType, entityId)) ?? null;
}

/**
 * 读取码打印摘要。
 *
 * @param state 家庭状态快照。
 * @param codeId 码 id。
 * @returns 摘要（无记录零值）。
 */
export function printStatsOf(state: FamilyLabelState, codeId: string): CodePrintStats {
  return state.printStats.get(codeId) ?? { exportCount: 0, lastExportedAt: null, stuckAt: null };
}
