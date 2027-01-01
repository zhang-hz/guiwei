/**
 * 标签实体列表与汇总（`GET /codes`、`GET /codes/summary`）。
 *
 * 职责：实体口径（items ∪ containers，含无码/软删）的筛选、游标分页、summary 分桶与码口径计数；
 * 单次读取家庭标签状态快照后在内存中派生展示状态，保证列表行与 summary 同口径。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §4.9（实体展示状态与汇总口径）、
 * §7.19（实体口径列表与 CodesSummaryView）。
 *
 * 边界：只读；不写记录/码；名称关键词与码串关键词都由本模块统一匹配（码串匹配用码表内存投影）。
 *
 * 关键不变量：
 * - 排序固定 `created_at DESC, id DESC`；游标只跳过严格更小的行（同时间戳不丢/不重）；
 * - 无关键词/展示态过滤时 keyset 分页下推到 DB（limit+1 探测 hasMore）；有过滤时仍全量派生后分页；
 * - 单实体标签行（`entityType+entityId`）按主键直取，不拉全家庭；
 * - `printState` 互斥五项 + `contentUpdated` 叠加；summary 分桶与列表行逐项一致；
 * - 列表不带 total（用 summary）；码口径 counts 是家庭级码行计数（历史/硬删码计入），
 *   与实体口径 scope 筛选无关，契约见 `CodesSummaryView.codes`。
 */
import type {
  CodesSummaryView,
  EntityLabelState,
  LabelEntityListResponse,
  LabelEntityView,
  PrintStateFilter,
} from '@guiwei/shared';

import type { SqlExecutor } from '../../db/query.js';
import { countFamilyCodes, type CodeRow } from './code-repository.js';
import type { LabelEntityReadPort, LabelEntityRow, LabelFamilyReadPort } from './entity-port.js';
import { locationShortOf } from './entity-port.js';
import {
  activeCodeOf,
  displayCodeOf,
  loadFamilyLabelState,
  printStatsOf,
  type FamilyLabelState,
} from './family-label-state.js';
import { deriveEntityLabelState, printSummaryOf, summarizeLabelEntities } from './state.js';
import { entityContentMatchesAnyLocationPrint } from './snapshot.js';
import { decodeLabelCursor, encodeLabelCursor, isAfterLabelCursorText } from './pagination.js';
import { toCodeSummary } from './dto.js';

/** 实体列表查询（与共享 `CodesQuery` 解析结果同形）。 */
export interface LabelEntityListQuery {
  readonly entityType?: 'item' | 'container' | undefined;
  readonly entityId?: string | undefined;
  readonly printState?: PrintStateFilter | undefined;
  readonly contentUpdated?: boolean | undefined;
  readonly roomId?: string | undefined;
  readonly cabinetId?: string | undefined;
  readonly q?: string | undefined;
  readonly cursor?: string | undefined;
  readonly limit: number;
}

/** 汇总查询（与共享 `CodesSummaryQuery` 解析结果同形）。 */
export interface LabelSummaryQuery {
  readonly entityType?: 'item' | 'container' | undefined;
  readonly roomId?: string | undefined;
  readonly cabinetId?: string | undefined;
}

/** 列表/汇总所需的只读依赖。 */
export interface EntityQueryContext {
  /** 只读执行器。 */
  readonly executor: SqlExecutor;
  /** 实体只读端口。 */
  readonly entities: LabelEntityReadPort;
  /** 家庭只读端口（家庭名）。 */
  readonly family: LabelFamilyReadPort;
  /** 服务端时钟。 */
  readonly now: () => Date;
}

/** 单实体派生结果。 */
interface DerivedRow {
  readonly entity: LabelEntityRow;
  readonly activeCode: CodeRow | null;
  readonly displayCode: CodeRow | null;
  readonly printState: EntityLabelState;
  readonly exportCount: number;
  readonly lastExportedAt: Date | null;
  readonly stuckAt: Date | null;
  contentUpdated: boolean;
}

/**
 * 列出实体（实体口径游标分页）。
 *
 * @param context 只读依赖。
 * @param familyId 家庭 id。
 * @param query 筛选/游标/limit。
 * @returns `CursorPage<LabelEntityView>`（不带 total）。
 */
export async function listLabelEntities(
  context: EntityQueryContext,
  familyId: string,
  query: LabelEntityListQuery,
): Promise<LabelEntityListResponse> {
  const cursor = decodeLabelCursor(query.cursor);
  const state = await loadFamilyLabelState(context.executor, familyId);
  const familyName = await context.family.name(familyId);

  // 快路径：无关键词/展示态过滤时把 keyset 分页下推到 DB（按索引取 limit+1 行再归并），
  // 避免万级实体全量载入；单实体标签行（entityId 查询）直接按主键取一行。
  const canPageInDatabase =
    query.q === undefined && query.printState === undefined && query.contentUpdated === undefined;
  if (canPageInDatabase) {
    const rows =
      query.entityId !== undefined
        ? await loadSingleEntityRow(context, familyId, query, cursor)
        : await context.entities.list(familyId, {
            entityType: query.entityType,
            roomId: query.roomId,
            cabinetId: query.cabinetId,
            limit: query.limit + 1,
            ...(cursor === null ? {} : { after: { createdAtText: cursor.createdAtText, id: cursor.id } }),
          });
    const pageRows = rows.slice(0, query.limit);
    const hasMore = rows.length > query.limit;
    const derivedPage = pageRows.map((row) => deriveRow(state, row, familyName, false));
    for (const row of derivedPage) row.contentUpdated = computeContentUpdated(row, familyName, state);
    const last = derivedPage[derivedPage.length - 1];
    return {
      items: derivedPage.map((row) => toEntityView(row)),
      nextCursor:
        hasMore && last !== undefined
          ? encodeLabelCursor(last.entity.createdAtText ?? last.entity.createdAt, last.entity.entityId)
          : null,
      hasMore,
    };
  }

  const rows = await loadEntityRows(context, familyId, state, query);

  // 过滤需要「内容有更新」时对全部候选派生；否则只为当前页派生（页大小 ≤100）。
  const needContentForFilter = query.printState === 'contentUpdated' || query.contentUpdated !== undefined;
  const derivedAll = rows.map((row) => deriveRow(state, row, familyName, needContentForFilter));

  const filtered = derivedAll.filter((row) => {
    if (query.entityId !== undefined && row.entity.entityId !== query.entityId) return false;
    if (query.printState === 'contentUpdated') {
      if (!row.contentUpdated) return false;
    } else if (query.printState !== undefined && row.printState !== query.printState) {
      return false;
    }
    if (query.contentUpdated !== undefined && row.contentUpdated !== query.contentUpdated) return false;
    return true;
  });

  const afterCursor =
    cursor === null
      ? filtered
      : filtered.filter((row) =>
          isAfterLabelCursorText(
            cursor,
            row.entity.createdAtText ?? row.entity.createdAt.toISOString(),
            row.entity.entityId,
          ),
        );
  const page = afterCursor.slice(0, query.limit);
  const hasMore = afterCursor.length > query.limit;
  for (const row of page) {
    if (!row.contentUpdated) {
      row.contentUpdated = computeContentUpdated(row, familyName, state);
    }
  }
  const last = page[page.length - 1];
  return {
    items: page.map((row) => toEntityView(row)),
    nextCursor: hasMore && last !== undefined ? encodeLabelCursor(last.entity.createdAt, last.entity.entityId) : null,
    hasMore,
  };
}

/**
 * 聚合 summary（实体口径分桶 + 码口径计数）。
 *
 * @param context 只读依赖。
 * @param familyId 家庭 id。
 * @param query 类型/房间/柜体筛选。
 * @returns 汇总视图。
 * @remarks 实体分桶与列表同一派生函数；`contentUpdated` 统计全部命中实体。
 */
export async function summarizeLabelEntitiesView(
  context: EntityQueryContext,
  familyId: string,
  query: LabelSummaryQuery,
): Promise<CodesSummaryView> {
  const state = await loadFamilyLabelState(context.executor, familyId);
  const rows = await loadEntityRows(context, familyId, state, query);
  const familyName = await context.family.name(familyId);
  const derived = rows.map((row) => deriveRow(state, row, familyName, true));
  // 码口径是家庭级码行计数（SQL GROUP BY state 真值）：实体 scope 只影响实体分桶，不改码口径，
  // 避免「换新码/硬删后历史 retired 码」被漏计。
  const codeCounts = await countFamilyCodes(context.executor, familyId);
  return summarizeLabelEntities(
    derived.map((row) => ({
      entityType: row.entity.entityType,
      printState: row.printState,
      contentUpdated: row.contentUpdated,
    })),
    codeCounts,
    {
      ...(query.entityType === undefined ? {} : { entityType: query.entityType }),
      ...(query.roomId === undefined ? {} : { roomId: query.roomId }),
      ...(query.cabinetId === undefined ? {} : { cabinetId: query.cabinetId }),
    },
    context.now(),
  );
}

/**
 * 读取基础实体行（类型/房间/柜体过滤；关键词在内存中按名称/码串匹配）。
 *
 * @param context 只读依赖。
 * @param familyId 家庭 id。
 * @param state 家庭标签状态。
 * @param query 过滤条件。
 * @returns 实体行（未分页、已排序）。
 */
async function loadEntityRows(
  context: EntityQueryContext,
  familyId: string,
  state: FamilyLabelState,
  query: Pick<LabelEntityListQuery, 'entityType' | 'roomId' | 'cabinetId' | 'q'>,
): Promise<LabelEntityRow[]> {
  const rows = await context.entities.list(familyId, {
    entityType: query.entityType,
    roomId: query.roomId,
    cabinetId: query.cabinetId,
  });
  const keyword = query.q?.trim().toUpperCase() ?? '';
  if (keyword.length === 0) return rows;
  return rows.filter((row) => {
    if (row.name.toUpperCase().includes(keyword)) return true;
    const displayCode = displayCodeOf(state, row.entityType, row.entityId);
    return displayCode !== null && displayCode.code.includes(keyword);
  });
}

/**
 * 单实体标签行查询（`?entityType&entityId`）：按主键取一行，避免拉全家庭实体。
 *
 * @param context 只读依赖。
 * @param familyId 家庭 id。
 * @param query 含 entityType/entityId 的查询。
 * @param cursor 游标；行不在游标之后时返回空数组。
 * @returns 至多一行的实体行数组（供统一分页逻辑切片）。
 */
async function loadSingleEntityRow(
  context: EntityQueryContext,
  familyId: string,
  query: Pick<LabelEntityListQuery, 'entityType' | 'entityId'>,
  cursor: ReturnType<typeof decodeLabelCursor>,
): Promise<LabelEntityRow[]> {
  const { entityType, entityId } = query;
  if (entityType === undefined || entityId === undefined) return [];
  const row = await context.entities.get(familyId, entityType, entityId);
  if (row === null) return [];
  if (
    cursor !== null &&
    !isAfterLabelCursorText(cursor, row.createdAtText ?? row.createdAt.toISOString(), row.entityId)
  ) {
    return [];
  }
  return [row];
}

/** 派生单个实体的展示状态与打印摘要。 */
function deriveRow(
  state: FamilyLabelState,
  entity: LabelEntityRow,
  familyName: string,
  needContent: boolean,
): DerivedRow {
  const activeCode = activeCodeOf(state, entity.entityType, entity.entityId);
  const displayCode = displayCodeOf(state, entity.entityType, entity.entityId);
  const stats = displayCode === null ? null : printStatsOf(state, displayCode.id);
  const printState = deriveEntityLabelState({
    hasActiveCode: activeCode !== null,
    hasCodeHistory: displayCode !== null,
    lastExportedAt: stats?.lastExportedAt ?? null,
    stuckAt: stats?.stuckAt ?? null,
  });
  const row: DerivedRow = {
    entity,
    activeCode,
    displayCode,
    printState,
    exportCount: stats?.exportCount ?? 0,
    lastExportedAt: stats?.lastExportedAt ?? null,
    stuckAt: stats?.stuckAt ?? null,
    contentUpdated: false,
  };
  if (needContent) row.contentUpdated = computeContentUpdated(row, familyName, state);
  return row;
}

/**
 * 计算「内容有更新」叠加标记。
 *
 * @param row 派生行（需 active 码）。
 * @param familyName 家庭名（item meta）。
 * @param state 家庭标签状态（提供最近导出快照）。
 * @returns 需要补打提示时 true。
 * @remarks 用最近导出记录的模板 spec 重新生成当前快照，隔离「模板尺寸变化」误判。
 * 打印记录不保存位置打印模式；按所有可选模式（auto/off/full/relative）重算当前快照，
 * 任一模式与最近记录内容一致即视为未更新，避免用户以覆盖模式打印后被误报。
 * 边界：历史记录若使用位置打印模式引入前的旧位置文本（例如盒内物品的“房间·柜体·收纳盒”），
 * 当前没有任何模式会再生成该文本，因此会显示“内容有更新”，直到重新打印。
 */
function computeContentUpdated(row: DerivedRow, familyName: string, state: FamilyLabelState): boolean {
  const activeCode = row.activeCode;
  if (activeCode === null) return false;
  const latest = state.latestExports.get(activeCode.id);
  if (latest === undefined) return false;
  return !entityContentMatchesAnyLocationPrint(
    row.entity,
    familyName,
    latest.template_snapshot,
    activeCode.code,
    latest.fields_snapshot,
  );
}

/** 派生行 → 实体视图。 */
function toEntityView(row: DerivedRow): LabelEntityView {
  return {
    entityType: row.entity.entityType,
    entityId: row.entity.entityId,
    entityName: row.entity.name,
    locationShort: locationShortOf(row.entity),
    code: row.displayCode === null ? null : toCodeSummary(row.displayCode),
    printState: row.printState,
    contentUpdated: row.contentUpdated,
    printSummary: printSummaryOf({
      exportCount: row.exportCount,
      lastExportedAt: row.lastExportedAt,
      stuckAt: row.stuckAt,
    }),
    entityCreatedAt: row.entity.createdAt.toISOString(),
    entityDeleted: row.entity.deletedAt !== null,
  };
}
