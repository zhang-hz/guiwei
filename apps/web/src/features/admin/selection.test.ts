import { describe, expect, it } from "vitest";

import {
  areAllSelected,
  bulkResultSummary,
  nextActiveIndex,
  selectRange,
  toggleAllSelected,
  toggleSelected,
} from "./selection";

const IDS = ["a", "b", "c", "d", "e"] as const;

describe("管理台多选", () => {
  it("⌘/Ctrl 追加与取消单行", () => {
    const first = toggleSelected(new Set<string>(), "b");
    expect([...first]).toEqual(["b"]);
    const second = toggleSelected(first, "d");
    expect([...second].sort()).toEqual(["b", "d"]);
    const third = toggleSelected(second, "b");
    expect([...third]).toEqual(["d"]);
  });

  it("Shift 选择从锚点到目标行（含两端）并保留既有选择", () => {
    const existing = new Set(["a"]);
    const range = selectRange(IDS, "b", "d", existing);
    expect([...range].sort()).toEqual(["a", "b", "c", "d"]);
    const reverse = selectRange(IDS, "d", "b", new Set());
    expect([...reverse].sort()).toEqual(["b", "c", "d"]);
  });

  it("锚点不在当前列表时只选目标行，不产生幽灵选择", () => {
    const range = selectRange(IDS, "missing", "c", new Set());
    expect([...range]).toEqual(["c"]);
    const missingTarget = selectRange(IDS, "a", "missing", new Set(["b"]));
    expect([...missingTarget]).toEqual(["b"]);
  });

  it("全选/取消全选只影响可见行", () => {
    const partial = new Set(["b"]);
    expect(areAllSelected(IDS, partial)).toBe(false);
    const all = toggleAllSelected(IDS, partial);
    expect(areAllSelected(IDS, all)).toBe(true);
    const cleared = toggleAllSelected(IDS, all);
    expect(cleared.size).toBe(0);
    expect(areAllSelected([], new Set())).toBe(false);
  });

  it("J/K 行导航在边界停住；未选中时 J 到首行、K 到末行", () => {
    expect(nextActiveIndex(-1, 1, 5)).toBe(0);
    expect(nextActiveIndex(-1, -1, 5)).toBe(4);
    expect(nextActiveIndex(2, 1, 5)).toBe(3);
    expect(nextActiveIndex(4, 1, 5)).toBe(4);
    expect(nextActiveIndex(0, -1, 5)).toBe(0);
    expect(nextActiveIndex(0, 1, 0)).toBe(-1);
  });

  it("批量结果摘要区分全部成功/部分成功/全部失败", () => {
    expect(bulkResultSummary({ total: 3, succeeded: 3, failed: 0 })).toContain("全部完成");
    expect(bulkResultSummary({ total: 3, succeeded: 2, failed: 1 })).toContain("部分成功");
    expect(bulkResultSummary({ total: 3, succeeded: 0, failed: 3 })).toContain("全部失败");
  });
});
