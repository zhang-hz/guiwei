import { describe, expect, it } from "vitest";
import { LocationTreeResponse } from "@guiwei/shared";

import { AppError } from "../../data/http/app-error";
import {
  EMPTY_CONTAINER_ACTION,
  EMPTY_PLACEMENT_ACTION,
  EMPTY_PLACEMENT_TITLE,
  countPlacementTargets,
  describePlacementError,
  filterPlacementTargets,
  findPlacementOption,
  flattenPlacementTargets,
  hasPlacementTargets,
  isInboxSelection,
  placementConfirmLabel,
  placementSelectionKey,
  placementSelectionLabel,
  placementSelectionShortLabel,
  placementTargetKey,
  placementTargetLabel,
} from "./model";

/** 位置树夹具：一个房间一个柜子，两个格位含一个收纳盒及一个子盒。 */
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
              itemCount: 1,
              containerCount: 1,
              structureRevision: 1,
              label: "第 1 层",
              containers: [
                {
                  id: "cont-1",
                  name: "零件盒",
                  depth: 0,
                  itemCount: 2,
                  children: [{ id: "child-1", name: "小格", depth: 1, itemCount: 1 }],
                },
              ],
            },
            {
              key: "s0:r1:c0",
              kind: "shelf",
              x: 0,
              y: 1,
              w: 1,
              h: 1,
              capacity: { usedPoints: 0, capacityPoints: 6, over: 0, displayOnly: true },
              itemCount: 0,
              containerCount: 0,
              structureRevision: 1,
              label: "第 2 层",
              containers: [],
            },
          ],
        },
      ],
    },
  ],
  inbox: { itemCount: 0, containerCount: 0 },
});

describe("位置选择器模型", () => {
  it("空位置树（含 rooms 为空）判定为没有可用目标", () => {
    expect(hasPlacementTargets(undefined)).toBe(false);
    expect(hasPlacementTargets(tree)).toBe(true);
    expect(countPlacementTargets(tree)).toBe(4);
    const empty = LocationTreeResponse.parse({ rooms: [], inbox: { itemCount: 0, containerCount: 0 } });
    expect(hasPlacementTargets(empty)).toBe(false);
    expect(countPlacementTargets(empty)).toBe(0);
  });

  it("空态文案与行动文案与交互规格一致", () => {
    expect(EMPTY_PLACEMENT_TITLE).toBe("还没有可用的格位。先新建柜子，或把物品放进收纳盒。");
    expect(EMPTY_PLACEMENT_ACTION).toBe("去新建柜子");
  });

  it("目标可读路径覆盖格位、收纳盒与子盒", () => {
    expect(placementTargetLabel({ cellKey: "s0:r0:c0" }, tree)).toBe("书房 / 抽屉柜 / 第 1 层");
    expect(placementTargetLabel({ containerId: "cont-1" }, tree)).toBe(
      "书房 / 抽屉柜 / 第 1 层 / 零件盒",
    );
    expect(placementTargetLabel({ containerId: "child-1" }, tree)).toBe(
      "书房 / 抽屉柜 / 第 1 层 / 零件盒 / 小格",
    );
    expect(placementTargetLabel({ cellKey: "missing" }, tree)).toBe("位置已变化");
    expect(placementTargetLabel({ containerId: "missing" }, tree)).toBe("位置已变化");
    expect(placementTargetLabel({ cellKey: "s0:r0:c0" }, undefined)).toBe("已选位置");
  });
});

describe("位置目标展平与搜索", () => {
  const options = flattenPlacementTargets(tree);

  it("展平顺序为格位在前、父盒之后紧跟其子盒，并给出件位展示", () => {
    expect(options.map((option) => option.path)).toEqual([
      "书房 / 抽屉柜 / 第 1 层",
      "书房 / 抽屉柜 / 第 1 层 / 零件盒",
      "书房 / 抽屉柜 / 第 1 层 / 零件盒 / 小格",
      "书房 / 抽屉柜 / 第 2 层",
    ]);
    expect(options[0]).toMatchObject({
      kind: "cell",
      capacityText: "1/4 件位",
      itemCount: 1,
      cellLabel: "第 1 层",
    });
    expect(options[1]).toMatchObject({
      kind: "container",
      capacityText: "已放 2 件",
      containerId: "cont-1",
      cellKey: "s0:r0:c0",
      parentContainerId: null,
      parentContainerName: null,
    });
    expect(options[2]).toMatchObject({
      kind: "container",
      capacityText: "已放 1 件",
      containerId: "child-1",
      containerName: "小格",
      cellKey: "s0:r0:c0",
      parentContainerId: "cont-1",
      parentContainerName: "零件盒",
      itemCount: 1,
    });
  });

  it("搜索按完整路径分词匹配，空查询返回全部", () => {
    expect(filterPlacementTargets(options, "  ")).toHaveLength(4);
    expect(filterPlacementTargets(options, "零件")).toHaveLength(2);
    expect(filterPlacementTargets(options, "小格")).toHaveLength(1);
    expect(filterPlacementTargets(options, "书房 零件 小格")).toHaveLength(1);
    expect(filterPlacementTargets(options, "书房 第 2 层")).toHaveLength(1);
    expect(filterPlacementTargets(options, "书房 零件")).toHaveLength(2);
    expect(filterPlacementTargets(options, "不存在")).toHaveLength(0);
  });

  it("选择键、短标签与失效目标", () => {
    const cell = { cellKey: "s0:r0:c0" };
    const container = { containerId: "cont-1" };
    const child = { containerId: "child-1" };
    expect(placementTargetKey(cell)).toBe("cell:s0:r0:c0");
    expect(placementTargetKey(container)).toBe("container:cont-1");
    expect(placementTargetKey(child)).toBe("container:child-1");
    expect(placementSelectionKey({ inbox: true })).toBe("inbox");
    expect(isInboxSelection({ inbox: true })).toBe(true);
    expect(isInboxSelection(cell)).toBe(false);
    expect(placementSelectionLabel({ inbox: true }, tree)).toBe("待归位");
    expect(placementSelectionLabel(cell, tree)).toBe("书房 / 抽屉柜 / 第 1 层");
    expect(placementSelectionLabel(child, tree)).toBe(
      "书房 / 抽屉柜 / 第 1 层 / 零件盒 / 小格",
    );
    expect(placementSelectionShortLabel(cell, options)).toBe("第 1 层");
    expect(placementSelectionShortLabel(container, options)).toBe("零件盒");
    expect(placementSelectionShortLabel(child, options)).toBe("小格");
    expect(placementConfirmLabel(null, options)).toBe("选择位置后确认");
    expect(placementConfirmLabel({ inbox: true }, options)).toBe("确认移到待归位");
    expect(placementConfirmLabel(container, options)).toBe("确认归位到「零件盒」");
    expect(placementConfirmLabel(child, options)).toBe("确认归位到「小格」");
    expect(findPlacementOption(options, container)?.cellKey).toBe("s0:r0:c0");
    expect(findPlacementOption(options, child)?.parentContainerName).toBe("零件盒");
    expect(findPlacementOption(options, child)?.cellKey).toBe("s0:r0:c0");
    expect(findPlacementOption(options, { cellKey: "gone" })).toBeUndefined();
    expect(findPlacementOption(options, { containerId: "gone" })).toBeUndefined();
  });

  it("收纳盒引导文案可复用", () => {
    expect(EMPTY_CONTAINER_ACTION).toContain("收纳盒");
  });
});

describe("归位失败文案", () => {
  it("409/403/网络与字段错误都可读", () => {
    expect(
      describePlacementError(new AppError({ code: "CONFLICT", status: 409, title: "冲突" })),
    ).toContain("家人刚修改");
    expect(
      describePlacementError(new AppError({ code: "FORBIDDEN", status: 403, title: "无权限" })),
    ).toContain("权限");
    expect(
      describePlacementError(new AppError({ code: "INTERNAL", status: 0, title: "网络" })),
    ).toContain("网络");
    const validation = new AppError({
      code: "UNPROCESSABLE",
      status: 422,
      title: "校验失败",
      fieldErrors: [{ path: "to.cellKey", message: "格位不存在" }],
    });
    expect(describePlacementError(validation)).toBe("格位不存在");
    expect(describePlacementError(new Error("boom"))).toContain("稍后");
  });
});
