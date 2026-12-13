import { describe, expect, it, vi } from "vitest";
import type { ItemSummaryDTO } from "@guiwei/shared";

import { AppError } from "../../data/http/app-error";
import { inboxItemsById, moveInboxBatch } from "./model";

/** 最小物品摘要夹具（批量归位只消费 id/name/version）。 */
function item(id: string, name = `物品 ${id}`): ItemSummaryDTO {
  return {
    id,
    name,
    categoryPath: null,
    quantity: 1,
    unit: "件",
    status: "stored",
    cellKey: null,
    containerId: null,
    photos: [],
    model: null,
    isFavorite: false,
    inventory: null,
    deletedAt: null,
    purgeAt: null,
    deletedBy: null,
    version: 1,
    updatedAt: "2026-01-01T00:00:00Z",
  };
}

describe("待归位批量归位", () => {
  it("逐项移动并保持输入顺序；单行 404 映射为可读失败原因", async () => {
    const move = vi.fn(async (entry: ItemSummaryDTO) => {
      if (entry.id === "b") {
        throw new AppError({ code: "NOT_FOUND", status: 404, title: "不存在" });
      }
      return { ok: true };
    });
    const results = await moveInboxBatch([item("a"), item("b"), item("c")], { cellKey: "s0:r0:c0" }, move);
    expect(results.map((result) => [result.id, result.status])).toEqual([
      ["a", "success"],
      ["b", "error"],
      ["c", "success"],
    ]);
    expect(results[1]?.message).toContain("不在列表");
    expect(move).toHaveBeenCalledTimes(3);
  });

  it("权限失败映射为只读原因，便于结果面板说明", async () => {
    const results = await moveInboxBatch([item("a")], { containerId: "cont-1" }, async () => {
      throw new AppError({ code: "FORBIDDEN", status: 403, title: "无权" });
    });
    expect(results[0]?.status).toBe("error");
    expect(results[0]?.message).toContain("没有执行该操作的权限");
  });

  it("按当前列表顺序取回重试项，忽略已不在列表的 id", () => {
    const items = [item("a"), item("b"), item("c")];
    expect(inboxItemsById(items, ["c", "a", "gone"]).map((entry) => entry.id)).toEqual(["a", "c"]);
  });
});
