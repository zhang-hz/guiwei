/**
 * 标签展示状态派生与汇总分桶（纯函数，无 I/O）。
 *
 * 职责：实现实体/码口径的展示状态判定（互斥优先级 `retired > stuck > exported > unprinted > noCode`）、
 * 「内容有更新」叠加标记的判定入口，以及 `GET /codes/summary` 的实体口径分桶与码口径计数聚合。
 *
 * 权威文档：`docs/progress/code-feature-design-final-v2.1.md` §5.6（派生展示状态表）、
 * §7.3（CodesSummaryView）、AC22（summary 与列表一致）。
 *
 * 边界：只做纯计算；时间比较由调用方提供（服务端时钟统一），不读库、不做日历时区换算。
 *
 * 关键不变量：
 * - 实体状态互斥且五项之和 = 实体总数；`contentUpdated` 是叠加计数，不参与互斥分桶；
 * - `retired` 判定优先于打印记录：有码历史但当前无 active 码即为 retired（即使曾经 stuck）；
 * - 「已贴好」只在 stuck 记录晚于最近一次导出/分享时成立；stuck 不参与 contentUpdated 判定。
 */
import type {
  CodesSummaryView,
  EntityLabelState,
  LabelEntityType,
  LabelFieldsSnapshot,
  LabelPrintSummary,
} from '@guiwei/shared';

import { sameFieldContent } from './fields.js';

/** 派生状态输入（码/打印记录的聚合结果）。 */
export interface LabelStateInput {
  /** 是否存在当前 active 码（开放绑定）。 */
  readonly hasActiveCode: boolean;
  /** 是否存在任何码历史（含 retired）。 */
  readonly hasCodeHistory: boolean;
  /** 最近一次导出/分享时间（无记录为 null）。 */
  readonly lastExportedAt: Date | null;
  /** 最近一次「已贴好」确认时间（无记录为 null）。 */
  readonly stuckAt: Date | null;
}

/**
 * 判断 stuck 记录是否晚于最近一次导出/分享。
 *
 * @param lastExportedAt 最近导出/分享时间。
 * @param stuckAt 最近贴好时间。
 * @returns 无贴好记录返回 false；无导出记录（异常数据）返回 true。
 */
export function isStuckNewer(lastExportedAt: Date | null, stuckAt: Date | null): boolean {
  if (stuckAt === null) return false;
  if (lastExportedAt === null) return true;
  return stuckAt.getTime() > lastExportedAt.getTime();
}

/**
 * 派生实体展示状态（互斥）。
 *
 * @param input active 码/码历史/最近导出/最近贴好。
 * @returns 实体展示状态。
 */
export function deriveEntityLabelState(input: LabelStateInput): EntityLabelState {
  if (!input.hasActiveCode) {
    return input.hasCodeHistory ? 'retired' : 'noCode';
  }
  if (isStuckNewer(input.lastExportedAt, input.stuckAt)) return 'stuck';
  if (input.lastExportedAt !== null) return 'exported';
  return 'unprinted';
}

/**
 * 派生码口径展示状态（`CodeView.printSummary.state`；无 noCode）。
 *
 * @param input 码是否退役/最近导出/最近贴好。
 * @returns `unprinted`/`exported`/`stuck`/`retired`。
 */
export function deriveCodePrintState(input: LabelStateInput & { readonly retired: boolean }): 'unprinted' | 'exported' | 'stuck' | 'retired' {
  if (input.retired) return 'retired';
  if (isStuckNewer(input.lastExportedAt, input.stuckAt)) return 'stuck';
  if (input.lastExportedAt !== null) return 'exported';
  return 'unprinted';
}

/**
 * 判定「内容有更新」叠加标记。
 *
 * @param lastExportedRecord 最近一条导出/分享记录的字段快照（无记录返回 null）。
 * @param currentSnapshot 用该记录模板 spec 重新生成的当前字段快照。
 * @param hasActiveCode 是否当前有 active 码（reired 实体不叠加）。
 * @returns 需要补打提示时 true。
 * @remarks 用历史记录的模板 spec 生成当前快照，避免「模板尺寸变化」被误判为内容更新；
 * stuck 记录不参与判定（设计 §5.6）。
 */
export function deriveContentUpdated(
  lastExportedRecord: { readonly fieldsSnapshot: LabelFieldsSnapshot } | null,
  currentSnapshot: LabelFieldsSnapshot | null,
  hasActiveCode: boolean,
): boolean {
  if (!hasActiveCode || lastExportedRecord === null || currentSnapshot === null) return false;
  return !sameFieldContent(lastExportedRecord.fieldsSnapshot, currentSnapshot);
}

/** 空分桶。 */
function emptyBucket(): { noCode: number; unprinted: number; exported: number; stuck: number; retired: number } {
  return { noCode: 0, unprinted: 0, exported: 0, stuck: 0, retired: 0 };
}

/**
 * 聚合 summary 分桶。
 *
 * @param rows 实体口径行（类型/状态/内容有更新）。
 * @param codes 码口径计数（本家庭码行按 state 计数）。
 * @param scope 回显的筛选口径。
 * @param generatedAt 生成时间。
 * @returns `CodesSummaryView`。
 */
export function summarizeLabelEntities(
  rows: readonly {
    readonly entityType: LabelEntityType;
    readonly printState: EntityLabelState;
    readonly contentUpdated: boolean;
  }[],
  codes: { readonly active: number; readonly retired: number },
  scope: CodesSummaryView['scope'],
  generatedAt: Date,
): CodesSummaryView {
  const entities = emptyBucket();
  const contentUpdated = { item: 0, container: 0 } as Record<LabelEntityType, number>;
  const byType: Record<LabelEntityType, ReturnType<typeof emptyBucket> & { total: number; contentUpdated: number }> = {
    item: { ...emptyBucket(), total: 0, contentUpdated: 0 },
    container: { ...emptyBucket(), total: 0, contentUpdated: 0 },
  };
  for (const row of rows) {
    entities[row.printState] += 1;
    byType[row.entityType][row.printState] += 1;
    byType[row.entityType].total += 1;
    if (row.contentUpdated) {
      byType[row.entityType].contentUpdated += 1;
      contentUpdated[row.entityType] += 1;
    }
  }
  const total = rows.length;
  return {
    scope,
    total,
    entities,
    contentUpdated: contentUpdated.item + contentUpdated.container,
    codes,
    byType,
    generatedAt: generatedAt.toISOString(),
  };
}

/**
 * 空打印摘要。
 *
 * @returns 零值摘要（无任何记录）。
 */
export function emptyPrintSummary(): LabelPrintSummary {
  return { exportCount: 0, lastExportedAt: null, stuckAt: null };
}

/**
 * 由时间与计数构造打印摘要。
 *
 * @param input 导出次数/最近导出/最近贴好。
 * @returns 共享 DTO 结构（ISO-8601 字符串）。
 */
export function printSummaryOf(input: {
  readonly exportCount: number;
  readonly lastExportedAt: Date | null;
  readonly stuckAt: Date | null;
}): LabelPrintSummary {
  return {
    exportCount: input.exportCount,
    lastExportedAt: input.lastExportedAt === null ? null : input.lastExportedAt.toISOString(),
    stuckAt: input.stuckAt === null ? null : input.stuckAt.toISOString(),
  };
}

/**
 * 按码/实体记录聚合打印摘要。
 *
 * @param rows 记录行（action/createdAt），按码分组。
 * @returns 每个码的导出次数、最近导出与最近贴好。
 */
export function aggregatePrintRows(
  rows: readonly { readonly codeId: string; readonly action: 'exported' | 'shared' | 'stuck'; readonly createdAt: Date }[],
): Map<string, { exportCount: number; lastExportedAt: Date | null; stuckAt: Date | null }> {
  const result = new Map<string, { exportCount: number; lastExportedAt: Date | null; stuckAt: Date | null }>();
  for (const row of rows) {
    const current = result.get(row.codeId) ?? { exportCount: 0, lastExportedAt: null, stuckAt: null };
    if (row.action === 'stuck') {
      if (current.stuckAt === null || row.createdAt.getTime() > current.stuckAt.getTime()) {
        current.stuckAt = row.createdAt;
      }
    } else {
      current.exportCount += 1;
      if (current.lastExportedAt === null || row.createdAt.getTime() > current.lastExportedAt.getTime()) {
        current.lastExportedAt = row.createdAt;
      }
    }
    result.set(row.codeId, current);
  }
  return result;
}
