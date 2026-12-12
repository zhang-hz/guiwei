import { describe, expect, it, vi } from "vitest";

import {
  EMPTY_SELECTION,
  beginSelection,
  enterSelectionMode,
  exitSelection,
  failedResults,
  isSelected,
  mergeBatchResults,
  pruneSelection,
  resolveSelection,
  runSequential,
  selectRange,
  selectionCount,
  summarizeBatch,
  toggleSelection,
  type BatchItemResult,
} from "./model";

/** 列表顺序夹具。 */
const IDS = ["a", "b", "c", "d"];

/** 构造逐项结果。 */
function result(id: string, status: BatchItemResult["status"], message?: string): BatchItemResult {
  return { id, name: `物品 ${id}`, status, ...(message ? { message } : {}) };
}

describe("多选状态", () => {
  it("进入、勾选与取消：取消最后一项时退出多选模式", () => {
    const mode = enterSelectionMode();
    expect(mode.active).toBe(true);
    expect(selectionCount(mode)).toBe(0);

    const one = toggleSelection(mode, "a");
    expect(one.ids).toEqual(["a"]);
    expect(isSelected(one, "a")).toBe(true);

    const none = toggleSelection(one, "a");
    expect(none).toEqual(EMPTY_SELECTION);
  });

  it("Shift 范围按当前列表顺序取闭区间，并保留锚点", () => {
    const selected = beginSelection("b");
    const ranged = selectRange(selected, "d", IDS);
    expect(ranged.ids).toEqual(["b", "c", "d"]);
    expect(ranged.anchorId).toBe("b");
    expect(selectRange(ranged, "a", IDS).ids).toEqual(["a", "b"]);
  });

  it("锚点被裁剪后 Shift 退化为只选目标行，不产生错位范围", () => {
    const selected = beginSelection("x");
    expect(selectRange(selected, "c", IDS)).toEqual(beginSelection("c"));
  });

  it("⌘/Ctrl 追加是切换语义，且不移动锚点", () => {
    const selected = beginSelection("a");
    const added = resolveSelection(selected, "c", IDS, { additive: true });
    expect(added.ids).toEqual(["a", "c"]);
    expect(added.anchorId).toBe("a");
    const removed = resolveSelection(added, "a", IDS, { additive: true });
    expect(removed.ids).toEqual(["c"]);
    expect(removed.anchorId).toBe("c");
  });

  it("裁剪只保留仍存在的行；全部消失时退出多选", () => {
    const selected = { active: true, ids: ["a", "c"], anchorId: "a" as string | null };
    expect(pruneSelection(selected, ["c", "d"]).ids).toEqual(["c"]);
    expect(pruneSelection(selected, ["d"])).toEqual(EMPTY_SELECTION);
    expect(pruneSelection(EMPTY_SELECTION, ["a"])).toEqual(EMPTY_SELECTION);
  });

  it("取消是显式退出", () => {
    expect(exitSelection()).toEqual(EMPTY_SELECTION);
  });
});

describe("批量结果汇总", () => {
  const results = [
    result("a", "success"),
    result("b", "error", "版本冲突"),
    result("c", "inbox", "原位置已不存在"),
    result("d", "success"),
  ];

  it("汇总成功/失败/改为待归位", () => {
    expect(summarizeBatch(results)).toEqual({
      total: 4,
      succeeded: 2,
      failed: 1,
      movedToInbox: 1,
    });
    expect(failedResults(results).map((entry) => entry.id)).toEqual(["b"]);
  });

  it("重试结果覆盖同 id 行，其余行保留", () => {
    const merged = mergeBatchResults(results, [result("b", "success")]);
    expect(merged).toHaveLength(4);
    expect(merged.find((entry) => entry.id === "b")?.status).toBe("success");
    expect(summarizeBatch(merged).failed).toBe(0);
  });
});

describe("顺序执行器", () => {
  it("逐项执行且单行失败不中断后续行", async () => {
    const worker = vi.fn(async (entry: string) => {
      if (entry === "b") throw new Error("失败");
      return entry.toUpperCase();
    });
    const outcomes = await runSequential(["a", "b", "c"], worker);
    expect(outcomes.map((outcome) => outcome.value)).toEqual(["A", null, "C"]);
    expect(outcomes[1]?.error).toBeInstanceOf(Error);
    expect(worker).toHaveBeenCalledTimes(3);
  });
});
