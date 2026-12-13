/**
 * 管理台多选纯逻辑：桌面 Shift 范围、⌘/Ctrl 追加、J/K 行导航。
 *
 * 约束：选择集合只包含当前页签可见行；选中项不跨页/跨视图持久（ui-contract §18）。
 * 不依赖 React/网络，便于单元测试。
 */

/** 切换一个 id 的选中态。 */
export function toggleSelected(
  selected: ReadonlySet<string>,
  id: string,
): Set<string> {
  const next = new Set(selected);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

/**
 * Shift 范围选择：从锚点行到目标行（含两端），并与既有选择合并。
 *
 * 目标/锚点不在当前列表时退回只选目标行，避免产生不可见的选中项。
 */
export function selectRange(
  orderedIds: readonly string[],
  anchorId: string | null,
  targetId: string,
  current: ReadonlySet<string>,
): Set<string> {
  const anchorIndex = anchorId ? orderedIds.indexOf(anchorId) : -1;
  const targetIndex = orderedIds.indexOf(targetId);
  if (targetIndex < 0) return new Set(current);
  if (anchorIndex < 0) {
    const next = new Set(current);
    next.add(targetId);
    return next;
  }
  const start = Math.min(anchorIndex, targetIndex);
  const end = Math.max(anchorIndex, targetIndex);
  const next = new Set(current);
  for (const id of orderedIds.slice(start, end + 1)) next.add(id);
  return next;
}

/** 全选/取消全选当前列表；只影响传入的可见 id。 */
export function toggleAllSelected(
  orderedIds: readonly string[],
  selected: ReadonlySet<string>,
): Set<string> {
  if (orderedIds.length === 0) return new Set(selected);
  const all = orderedIds.every((id) => selected.has(id));
  if (all) {
    const next = new Set(selected);
    for (const id of orderedIds) next.delete(id);
    return next;
  }
  return new Set([...selected, ...orderedIds]);
}

/** 判断可见行是否全部选中（空列表返回 false）。 */
export function areAllSelected(
  orderedIds: readonly string[],
  selected: ReadonlySet<string>,
): boolean {
  return orderedIds.length > 0 && orderedIds.every((id) => selected.has(id));
}

/**
 * J/K 行导航：返回下一个行索引。
 *
 * 未选中任何行时，J 落到第一行、K 落到最后一行；到边界时保持当前位置。
 */
export function nextActiveIndex(
  currentIndex: number,
  delta: -1 | 1,
  length: number,
): number {
  if (length <= 0) return -1;
  if (currentIndex < 0 || currentIndex >= length) {
    return delta > 0 ? 0 : length - 1;
  }
  return Math.min(length - 1, Math.max(0, currentIndex + delta));
}

/** 批量结果摘要文案：成功/失败逐项统计。 */
export function bulkResultSummary(result: {
  total: number;
  succeeded: number;
  failed: number;
}): string {
  if (result.failed === 0) return `全部完成：${result.succeeded}/${result.total} 项成功`;
  if (result.succeeded === 0) return `全部失败：${result.failed}/${result.total} 项未完成`;
  return `部分成功：${result.succeeded} 项成功 · ${result.failed} 项失败`;
}
