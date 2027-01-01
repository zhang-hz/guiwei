import { describe, expect, it } from "vitest";
import { LocationTreeResponse } from "@guiwei/shared";

import {
  itemDisplayStatus,
  itemLifecycleView,
  itemPlacementReason,
  itemPlacementView,
} from "./display-status";
import { makeItemDTO } from "./test-fixtures";

/** 位置树夹具：一个房间一个柜子一个格位，格位里有一个收纳盒。 */
const TREE = LocationTreeResponse.parse({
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
              key: "cell-1",
              kind: "drawer",
              x: 0,
              y: 0,
              w: 1,
              h: 1,
              capacity: { usedPoints: 1, capacityPoints: 4, over: 0, displayOnly: true },
              itemCount: 1,
              containerCount: 1,
              structureRevision: 1,
              label: "第 1 层",
              containers: [
                {
                  id: "box-1",
                  name: "证件盒",
                  depth: 0,
                  itemCount: 1,
                  children: [{ id: "box-child", name: "分隔层", depth: 1, itemCount: 1 }],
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

describe("位置状态派生", () => {
  it("没有格位与收纳盒的物品是待归位，即使保留了房间上下文", () => {
    const item = makeItemDTO({ cellKey: null, containerId: null, roomId: "room-1" });
    expect(itemPlacementView(item, TREE)).toMatchObject({ kind: "inbox", label: "待归位" });
    expect(itemPlacementView(item, undefined)).toMatchObject({ kind: "inbox", label: "待归位" });
  });

  it("直接放在格位或放在格位上的收纳盒里都是已归位", () => {
    expect(itemPlacementView(makeItemDTO({ cellKey: "cell-1", containerId: null }), TREE)).toMatchObject({
      kind: "placed",
      label: "已归位",
    });
    expect(itemPlacementView(makeItemDTO({ cellKey: null, containerId: "box-1" }), TREE)).toMatchObject({
      kind: "placed",
      label: "已归位",
    });
  });

  it("子盒内物品按位置树判定为已归位", () => {
    expect(
      itemPlacementView(makeItemDTO({ cellKey: null, containerId: "box-child" }), TREE),
    ).toMatchObject({
      kind: "placed",
      label: "已归位",
    });
  });

  it("位置树已加载但格位不存在时兜底为待归位，与位置文案一致", () => {
    const item = makeItemDTO({ cellKey: "cell-gone", containerId: null });
    expect(itemPlacementView(item, TREE)).toMatchObject({ kind: "inbox", label: "待归位" });
  });

  it("容器不在位置树中按待归位处理，不臆造位置", () => {
    const item = makeItemDTO({ cellKey: null, containerId: "box-inbox" });
    expect(itemPlacementView(item, TREE)).toMatchObject({ kind: "inbox", label: "待归位" });
  });

  it("位置树未加载时容器内物品是「位置确认中」，不提前声称已归位", () => {
    const item = makeItemDTO({ cellKey: null, containerId: "box-1" });
    expect(itemPlacementView(item, undefined)).toMatchObject({
      kind: "resolving",
      label: "位置确认中",
    });
  });
});

describe("物品显示状态", () => {
  it("stored + 待归位显示「待归位」，不再显示「已归位」", () => {
    const view = itemDisplayStatus(makeItemDTO({ cellKey: null, containerId: null }), TREE);
    expect(view.key).toBe("inbox");
    expect(view.label).toBe("待归位");
    expect(view.tone).toBe("warn");
    expect(view.lifecycleLabel).toBe("在库");
    // 徽标只给结论；解释徽标含义的 caption 不再存在（避免界面出现开发文档语言）。
    expect(Object.keys(view)).not.toContain("caption");
  });

  it("stored + 格位显示「已归位」，生命周期仍为「在库」", () => {
    const view = itemDisplayStatus(makeItemDTO({ cellKey: "cell-1" }), TREE);
    expect(view.key).toBe("placed");
    expect(view.label).toBe("已归位");
    expect(view.lifecycleLabel).toBe("在库");
  });

  it("借出/遗失/丢弃/捐出/愿望优先于位置文案", () => {
    expect(itemDisplayStatus(makeItemDTO({ status: "lent", cellKey: "cell-1" }), TREE).label).toBe(
      "借出中",
    );
    expect(itemDisplayStatus(makeItemDTO({ status: "lost", cellKey: "cell-1" }), TREE).label).toBe(
      "遗失",
    );
    expect(
      itemDisplayStatus(makeItemDTO({ status: "discarded", cellKey: null }), TREE).label,
    ).toBe("已丢弃");
    expect(itemDisplayStatus(makeItemDTO({ status: "donated" }), TREE).tone).toBe("muted");
    expect(itemDisplayStatus(makeItemDTO({ status: "wishlist" }), TREE).tone).toBe("accent");
  });

  it("遗失但位置仍在时，位置状态单独保留为已归位", () => {
    const view = itemDisplayStatus(makeItemDTO({ status: "lost", cellKey: "cell-1" }), TREE);
    expect(view.label).toBe("遗失");
    expect(view.placement).toMatchObject({ kind: "placed", label: "已归位" });
    expect(Object.keys(view.placement)).not.toContain("caption");
  });

  it("生命周期文案未知值原样展示", () => {
    expect(itemLifecycleView("mystery")).toEqual({ label: "mystery", tone: "muted" });
  });
});

describe("归位入口禁用原因", () => {
  it("权限、离线与回收站都给出可读原因", () => {
    expect(itemPlacementReason(makeItemDTO(), false, true)).toContain("只读");
    expect(itemPlacementReason(makeItemDTO(), true, false)).toContain("离线");
    expect(
      itemPlacementReason(makeItemDTO({ deletedAt: "2026-01-01T00:00:00Z" }), true, true),
    ).toContain("回收站");
    expect(itemPlacementReason(makeItemDTO(), true, true)).toBeNull();
  });
});
