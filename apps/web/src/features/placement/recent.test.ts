import { describe, expect, it } from "vitest";
import { LocationTreeResponse } from "@guiwei/shared";

import {
  RECENT_PLACEMENT_LIMIT,
  parseRecentPlacementKeys,
  readRecentPlacementKeys,
  recentPlacementOptions,
  rememberPlacementKey,
  rememberPlacementSelection,
  type PlacementRecentStorage,
} from "./recent";
import { flattenPlacementTargets } from "./model";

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
                  children: [{ id: "box-child", name: "小格", depth: 1, itemCount: 1 }],
                },
              ],
            },
            {
              key: "cell-2",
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

/** 内存存储：验证读写与损坏内容，不触碰真实 localStorage。 */
function memoryStorage(initial: string | null = null): PlacementRecentStorage & { value: string | null } {
  return {
    value: initial,
    getItem() {
      return this.value;
    },
    setItem(_key, value) {
      this.value = value;
    },
  };
}

describe("最近位置记忆", () => {
  it("解析时只保留合法键、去重并截断", () => {
    expect(
      parseRecentPlacementKeys(
        JSON.stringify([
          "cell:cell-1",
          "container:box-1",
          "inbox",
          "cell:cell-1",
          "bogus",
          "cell:cell-2",
          "cell:cell-3",
        ]),
      ),
    ).toEqual(["cell:cell-1", "container:box-1", "cell:cell-2"]);
    expect(parseRecentPlacementKeys("not json")).toEqual([]);
    expect(parseRecentPlacementKeys(JSON.stringify({}))).toEqual([]);
  });

  it("记住目标时最近的在前、去重且最多三条", () => {
    const storage = memoryStorage();
    rememberPlacementKey("cell:cell-1", storage);
    rememberPlacementKey("container:box-1", storage);
    const keys = rememberPlacementKey("cell:cell-1", storage);
    expect(keys).toEqual(["cell:cell-1", "container:box-1"]);
    rememberPlacementKey("cell:cell-2", storage);
    expect(rememberPlacementKey("cell:cell-3", storage)).toHaveLength(RECENT_PLACEMENT_LIMIT);
    expect(readRecentPlacementKeys(storage)).toEqual([
      "cell:cell-3",
      "cell:cell-2",
      "cell:cell-1",
    ]);
  });

  it("待归位与非法键不写入最近位置", () => {
    const storage = memoryStorage(JSON.stringify(["cell:cell-1"]));
    expect(rememberPlacementSelection({ inbox: true }, storage)).toEqual(["cell:cell-1"]);
    expect(rememberPlacementKey("inbox", storage)).toEqual(["cell:cell-1"]);
    expect(rememberPlacementKey("bogus", storage)).toEqual(["cell:cell-1"]);
  });

  it("失效目标不会出现在最近位置", () => {
    const options = flattenPlacementTargets(TREE);
    expect(
      recentPlacementOptions(options, ["cell:cell-2", "cell:gone", "container:box-1"]).map(
        (option) => option.path,
      ),
    ).toEqual(["书房 / 抽屉柜 / 第 2 层", "书房 / 抽屉柜 / 第 1 层 / 证件盒"]);
  });

  it("子盒目标可记忆并按完整路径恢复", () => {
    const storage = memoryStorage();
    expect(rememberPlacementSelection({ containerId: "box-child" }, storage)).toEqual([
      "container:box-child",
    ]);
    const options = flattenPlacementTargets(TREE);
    const restored = recentPlacementOptions(options, ["container:box-child"]);
    expect(restored).toHaveLength(1);
    expect(restored[0]).toMatchObject({
      containerId: "box-child",
      containerName: "小格",
      parentContainerName: "证件盒",
      path: "书房 / 抽屉柜 / 第 1 层 / 证件盒 / 小格",
    });
  });

  it("存储不可用时安静退回空列表", () => {
    expect(readRecentPlacementKeys(null)).toEqual([]);
    // 无持久化时返回本次内存结果，但不会抛错；下一次读取仍为空。
    expect(rememberPlacementKey("cell:cell-1", null)).toEqual(["cell:cell-1"]);
  });
});
