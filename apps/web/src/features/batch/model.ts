/**
 * 列表批量操作与多选的纯逻辑。
 *
 * 职责：多选状态迁移（进入/追加/范围/裁剪）、逐项结果汇总与顺序执行器。
 * 约束：不依赖 React 与网络；页面只消费这里的纯函数，批量写由各 feature 的 mutation 注入。
 *
 * 多选语义与交互规格一致：移动端长按进入，桌面 Shift 范围、⌘/Ctrl 追加；
 * 范围以最近一次普通选中行为锚点，裁剪后锚点失效则清空，避免范围落到已消失的行上。
 */

/** 批量执行的逐项状态；`inbox` 表示动作成功但目标改为待归位（回收站恢复语义）。 */
export type BatchItemStatus = "success" | "error" | "inbox";

/** 单行批量结果（id/名称用于失败原因与重试定位）。 */
export interface BatchItemResult {
  /** 资源 id。 */
  id: string;
  /** 展示名称（失败列表可读）。 */
  name: string;
  /** 逐项结果。 */
  status: BatchItemStatus;
  /** 失败或降级原因；成功时省略。 */
  message?: string;
}

/** 批量结果汇总。 */
export interface BatchSummary {
  total: number;
  succeeded: number;
  failed: number;
  movedToInbox: number;
}

/** 汇总逐项结果；部分成功不回滚已成功项。 */
export function summarizeBatch(results: readonly BatchItemResult[]): BatchSummary {
  return {
    total: results.length,
    succeeded: results.filter((result) => result.status === "success").length,
    failed: results.filter((result) => result.status === "error").length,
    movedToInbox: results.filter((result) => result.status === "inbox").length,
  };
}

/** 仅失败项（重试只覆盖失败行）。 */
export function failedResults(results: readonly BatchItemResult[]): BatchItemResult[] {
  return results.filter((result) => result.status === "error");
}

/** 合并同一批次的逐项结果（重试后覆盖同 id 行，其余行保留原结论）。 */
export function mergeBatchResults(
  previous: readonly BatchItemResult[],
  next: readonly BatchItemResult[],
): BatchItemResult[] {
  const merged = new Map(previous.map((result) => [result.id, result]));
  for (const result of next) merged.set(result.id, result);
  return [...merged.values()];
}

/** 多选状态；`anchorId` 是 Shift 范围的起点。 */
export interface SelectionState {
  /** 是否处于多选模式（决定底部操作条与行勾选框的呈现）。 */
  active: boolean;
  /** 已选 id（保持与列表相同的先后顺序）。 */
  ids: readonly string[];
  /** Shift 范围锚点。 */
  anchorId: string | null;
}

/** 初始空选择。 */
export const EMPTY_SELECTION: SelectionState = { active: false, ids: [], anchorId: null };

/** 进入多选模式但不预选任何行（桌面「选择」入口）。 */
export function enterSelectionMode(): SelectionState {
  return { active: true, ids: [], anchorId: null };
}

/** 只选中一行并进入多选模式。 */
export function beginSelection(id: string): SelectionState {
  return { active: true, ids: [id], anchorId: id };
}

/** 是否已选中。 */
export function isSelected(state: SelectionState, id: string): boolean {
  return state.ids.includes(id);
}

/** 已选数量。 */
export function selectionCount(state: SelectionState): number {
  return state.ids.length;
}

/**
 * 普通勾选/取消勾选（⌘/Ctrl 追加也走这里）。
 *
 * 取消最后一项时退出多选模式，避免「已选 0 件」的悬空操作条。
 */
export function toggleSelection(state: SelectionState, id: string): SelectionState {
  if (!state.active) return beginSelection(id);
  const selected = state.ids.includes(id);
  if (selected) {
    const ids = state.ids.filter((entry) => entry !== id);
    if (ids.length === 0) return EMPTY_SELECTION;
    return {
      active: true,
      ids,
      anchorId: state.anchorId === id ? (ids[ids.length - 1] ?? null) : state.anchorId,
    };
  }
  // 追加不移动锚点；锚点缺失时才用当前行兜底。
  return { active: true, ids: [...state.ids, id], anchorId: state.anchorId ?? id };
}

/**
 * Shift 范围选择：从锚点到目标行，按列表当前顺序取闭区间。
 *
 * 锚点不在当前列表（行被批量移除/翻页裁剪）时退化为只选目标行。
 */
export function selectRange(state: SelectionState, id: string, orderedIds: readonly string[]): SelectionState {
  const anchorIndex = state.anchorId === null ? -1 : orderedIds.indexOf(state.anchorId);
  const targetIndex = orderedIds.indexOf(id);
  if (anchorIndex < 0 || targetIndex < 0) return beginSelection(id);
  const start = Math.min(anchorIndex, targetIndex);
  const end = Math.max(anchorIndex, targetIndex);
  return { active: true, ids: orderedIds.slice(start, end + 1), anchorId: state.anchorId };
}

/** 行点击/勾选框的修饰键解析：Shift 范围优先，其次 ⌘/Ctrl 追加，否则普通勾选。 */
export function resolveSelection(
  state: SelectionState,
  id: string,
  orderedIds: readonly string[],
  modifiers: { shift?: boolean; additive?: boolean } = {},
): SelectionState {
  if (modifiers.shift) return selectRange(state, id, orderedIds);
  if (modifiers.additive) return toggleSelection(state, id);
  return toggleSelection(state, id);
}

/** 裁剪到仍然存在的行（批量成功后成功项消失）；空选择自动退出多选模式。 */
export function pruneSelection(state: SelectionState, existingIds: readonly string[]): SelectionState {
  if (!state.active) return state;
  const ids = state.ids.filter((id) => existingIds.includes(id));
  if (ids.length === 0) return EMPTY_SELECTION;
  return {
    active: true,
    ids,
    anchorId: state.anchorId !== null && ids.includes(state.anchorId) ? state.anchorId : ids[0] ?? null,
  };
}

/** 退出多选模式（取消按钮/Esc）。 */
export function exitSelection(): SelectionState {
  return EMPTY_SELECTION;
}

/** 顺序执行器的单行结果。 */
export interface SequentialOutcome<T, R> {
  /** 输入项。 */
  entry: T;
  /** 成功返回值；失败为 null。 */
  value: R | null;
  /** 失败原因（成功为 null）。 */
  error: unknown;
}

/**
 * 顺序执行批量任务。
 *
 * 顺序而非并发：逐项结果需要稳定顺序，且避免一次批量同时压向服务端；
 * 单行失败不中断后续行（部分成功语义），由调用方把 outcome 映射为 BatchItemResult。
 */
export async function runSequential<T, R>(
  entries: readonly T[],
  worker: (entry: T) => Promise<R>,
): Promise<SequentialOutcome<T, R>[]> {
  const outcomes: SequentialOutcome<T, R>[] = [];
  for (const entry of entries) {
    try {
      outcomes.push({ entry, value: await worker(entry), error: null });
    } catch (error) {
      outcomes.push({ entry, value: null, error });
    }
  }
  return outcomes;
}
