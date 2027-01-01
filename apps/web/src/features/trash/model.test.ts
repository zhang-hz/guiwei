import { describe, expect, it } from "vitest";
import { LocationTreeResponse } from "@guiwei/shared";

import { AppError } from "../../data/http/app-error";
import {
  cabinetOriginalLocation,
  containerOriginalLocation,
  containerRestoredToInbox,
  describeTrashError,
  itemOriginalLocation,
  itemRestoredToInbox,
  matchesConfirmWord,
  parseTrashTab,
  partitionExpired,
  purgeConfirmWord,
  trashDaysText,
  trashExpiryText,
  trashRetention,
  trashTabEmptyCopy,
  trashTimingText,
  type TrashTiming,
} from "./model";

const NOW = new Date("2026-06-01T00:00:00Z");
const DAY = 24 * 60 * 60 * 1000;

/** ISO 偏移夹具。 */
function offset(days: number): string {
  return new Date(NOW.getTime() + days * DAY).toISOString();
}

/** 位置树夹具：含一个格位与一个收纳盒。 */
const tree = LocationTreeResponse.parse({
  rooms: [
    {
      id: "room-1",
      name: "书房",
      sortOrder: 0,
      cabinets: [
        {
          id: "cab-1",
          name: "抽屉柜",
          template: "drawer_unit",
          structureRevision: 1,
          cells: [
            {
              key: "s0:r0:c0",
              kind: "drawer",
              x: 0,
              y: 0,
              w: 1,
              h: 1,
              capacity: { usedPoints: 1, capacityPoints: 4, over: 0, displayOnly: true },
              itemCount: 0,
              containerCount: 1,
              structureRevision: 1,
              label: "第 1 层",
              containers: [
                {
                  id: "cont-1",
                  name: "零件盒",
                  depth: 0,
                  itemCount: 0,
                  children: [{ id: "cont-child", name: "分隔格", depth: 1, itemCount: 0 }],
                },
              ],
            },
          ],
        },
      ],
    },
  ],
  inbox: { itemCount: 0, containerCount: 0 },
});

describe("回收站保留期", () => {
  it("优先使用服务端 purgeAt 计算剩余天数", () => {
    const retention = trashRetention("2026-05-20T00:00:00Z", offset(10), NOW);
    expect(retention.daysLeft).toBe(10);
    expect(retention.warning).toBe(false);
    expect(retention.expired).toBe(false);
    expect(retention.deadline).toBe(offset(10));
  });

  it("purgeAt 缺失时按 deletedAt + 30 天推导", () => {
    const retention = trashRetention(offset(-25), null, NOW);
    expect(retention.daysLeft).toBe(5);
    expect(retention.warning).toBe(true);
  });

  it("剩余 ≤7 天转警示；8 天不警示", () => {
    expect(trashRetention(null, offset(7), NOW).warning).toBe(true);
    expect(trashRetention(null, offset(8), NOW).warning).toBe(false);
  });

  it("到期后不可恢复：daysLeft 归零且不再警示", () => {
    const retention = trashRetention(offset(-31), null, NOW);
    expect(retention.expired).toBe(true);
    expect(retention.daysLeft).toBe(0);
    expect(retention.warning).toBe(false);
    expect(trashDaysText(retention)).toBe("已到期");
    expect(trashExpiryText(retention)).toContain("不可恢复");
  });

  it("时间字段不可解析时返回未知而不是伪造天数", () => {
    expect(trashRetention(null, null, NOW)).toEqual({
      deadline: null,
      daysLeft: null,
      expired: false,
      warning: false,
    });
    expect(trashRetention("not-a-date", "also-bad", NOW).daysLeft).toBeNull();
    expect(trashDaysText(trashRetention(null, null, NOW))).toBeNull();
    expect(trashTimingText(trashRetention(null, null, NOW), null)).toContain("删除时间未知");
  });

  it("行内文案同时包含剩余天数与到期说明", () => {
    const retention = trashRetention(null, offset(5), NOW);
    expect(trashDaysText(retention)).toBe("剩余 5 天");
    expect(trashTimingText(retention, "2026-05-27T00:00:00Z")).toContain("到期后自动清理");
  });
});

describe("到期隐藏", () => {
  it("拆分可见项与已到期项，保留原始顺序", () => {
    const entries: (TrashTiming & { id: string })[] = [
      { id: "a", deletedAt: offset(-2), purgeAt: offset(28) },
      { id: "b", deletedAt: offset(-31), purgeAt: offset(-1) },
      { id: "c", deletedAt: offset(-10), purgeAt: null },
    ];
    const partition = partitionExpired(entries, NOW);
    expect(partition.visible.map((entry) => entry.id)).toEqual(["a", "c"]);
    expect(partition.expired.map((entry) => entry.id)).toEqual(["b"]);
  });
});

describe("原位置文案", () => {
  it("物品按位置树解析格位/收纳盒，原位置缺失时明确说明", () => {
    expect(itemOriginalLocation({ cellKey: "s0:r0:c0", containerId: null }, tree)).toBe(
      "书房 / 抽屉柜 / 第 1 层",
    );
    expect(itemOriginalLocation({ cellKey: null, containerId: "cont-1" }, tree)).toBe(
      "书房 / 抽屉柜 / 第 1 层",
    );
    expect(itemOriginalLocation({ cellKey: null, containerId: "cont-child" }, tree)).toBe(
      "书房 / 抽屉柜 / 第 1 层",
    );
    expect(itemOriginalLocation({ cellKey: "gone", containerId: null }, tree)).toBe("原位置已不存在");
    expect(itemOriginalLocation({ cellKey: null, containerId: null }, tree)).toBe("原位置已不存在");
    expect(itemOriginalLocation({ cellKey: "s0:r0:c0", containerId: null }, undefined)).toContain("解析中");
  });

  it("柜子显示房间名，收纳盒优先使用服务端聚合字段", () => {
    expect(cabinetOriginalLocation({ roomId: "room-1" }, new Map([["room-1", "书房"]]))).toBe(
      "书房 / 柜子",
    );
    expect(cabinetOriginalLocation({ roomId: "gone" }, new Map())).toBe("原房间已不存在");
    expect(containerOriginalLocation({ cabinetName: "玄关柜", cellLabel: "第 2 层" })).toBe(
      "玄关柜 / 第 2 层",
    );
    expect(containerOriginalLocation({})).toBe("原位置已不存在");
  });
});

describe("空态与确认词", () => {
  it("三个 tab 的空态独立，并说明内容物进入待归位", () => {
    expect(trashTabEmptyCopy("items").title).toBe("回收站是空的");
    expect(trashTabEmptyCopy("cabinets").description).toContain("进入待归位");
    expect(trashTabEmptyCopy("containers").title).toBe("回收站里没有收纳盒");
  });

  it("单件确认词为记录名称，批量为「删除」；忽略首尾空白", () => {
    expect(purgeConfirmWord("旧书柜", false)).toBe("旧书柜");
    expect(purgeConfirmWord("旧书柜", true)).toBe("删除");
    expect(matchesConfirmWord(" 删除 ", "删除")).toBe(true);
    expect(matchesConfirmWord("删", "删除")).toBe(false);
  });

  it("tab 解析对未知值回退物品", () => {
    expect(parseTrashTab("cabinets")).toBe("cabinets");
    expect(parseTrashTab("containers")).toBe("containers");
    expect(parseTrashTab("unknown")).toBe("items");
    expect(parseTrashTab(null)).toBe("items");
  });
});

describe("恢复结果判定", () => {
  it("无格位/容器视为改为待归位", () => {
    expect(itemRestoredToInbox({ cellKey: null, containerId: null })).toBe(true);
    expect(itemRestoredToInbox({ cellKey: "s0:r0:c0", containerId: null })).toBe(false);
    expect(itemRestoredToInbox({ cellKey: null, containerId: "cont-1" })).toBe(false);
    expect(containerRestoredToInbox({ cellKey: null })).toBe(true);
    expect(containerRestoredToInbox({ cellKey: "s0:r0:c0" })).toBe(false);
  });
});

describe("写失败文案", () => {
  it("403/404/409 与彻底删除失败的重试提示", () => {
    const forbidden = new AppError({ code: "FORBIDDEN", status: 403, title: "无权" });
    expect(describeTrashError(forbidden, "purge")).toContain("彻底删除");
    expect(describeTrashError(forbidden, "restore")).toContain("恢复");

    const missing = new AppError({ code: "NOT_FOUND", status: 404, title: "不存在" });
    expect(describeTrashError(missing, "restore")).toContain("不在回收站");

    const conflict = new AppError({ code: "CONFLICT", status: 409, title: "冲突" });
    expect(describeTrashError(conflict, "purge")).toContain("内容物引用");
    expect(describeTrashError(conflict, "restore")).toContain("冲突");

    const cleanup = new AppError({ code: "INTERNAL", status: 500, title: "失败" });
    expect(describeTrashError(cleanup, "purge")).toBe("清理未完成，稍后会自动重试。");
    expect(describeTrashError(new Error("网络中断"), "restore")).toContain("网络中断");
  });
});
