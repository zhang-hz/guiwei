import { describe, expect, it } from "vitest";
import { LocationTreeResponse } from "@guiwei/shared";

import {
  isRawCellLabel,
  labelFromCellKey,
  normalizeLocationText,
  normalizeLocationTreeLabels,
  readableCellLabel,
} from "./location-label";

/** 最小位置树：label 故意塞入 raw key，模拟服务端历史投影。 */
function treeWithRawLabel(): LocationTreeResponse {
  return LocationTreeResponse.parse({
    rooms: [
      {
        id: "room-1",
        name: "书房",
        sortOrder: 0,
        cabinets: [
          {
            id: "cab-1",
            name: "衣柜",
            template: "wardrobe",
            structureRevision: 1,
            cells: [
              {
                key: "cab-0193a1f2-s0:r0:c0",
                kind: "shelf",
                x: 0,
                y: 0,
                w: 1,
                h: 1,
                capacity: { usedPoints: 0, capacityPoints: 4, over: 0, displayOnly: true },
                itemCount: 0,
                containerCount: 0,
                structureRevision: 1,
                label: "衣柜 · r0:c0",
                containers: [],
              },
            ],
          },
        ],
      },
    ],
    inbox: { itemCount: 0, containerCount: 0 },
  });
}

describe("格位标签归一", () => {
  it("识别 raw key，并从完整 key 生成共享中文标签", () => {
    expect(isRawCellLabel("cab-0193a1f2-s0:r2:c1")).toBe(true);
    expect(isRawCellLabel("衣柜 · r0:c0")).toBe(true);
    expect(isRawCellLabel("第 2 层 · 左")).toBe(false);
    expect(labelFromCellKey("cab-0193a1f2-s0:r2:c1")).toBe("第 3 层 · 右");
    expect(labelFromCellKey("r0:c0")).toBe("第 1 层");
  });

  it("可读标签原样保留，raw label 用 key 覆盖", () => {
    expect(readableCellLabel("第 2 层 · 左", "cab-1-s0:r1:c0")).toBe("第 2 层 · 左");
    expect(readableCellLabel("衣柜 · r0:c0", "cab-1-s0:r2:c1")).toBe("第 3 层 · 右");
    expect(readableCellLabel(null, "s0:r1:c0")).toBe("第 2 层");
    expect(readableCellLabel("r0:c0")).toBe("第 1 层");
    expect(readableCellLabel(null, null)).toBe("第 1 格");
  });

  it("位置树归一只替换 label，不改 key/容器", () => {
    const tree = normalizeLocationTreeLabels(treeWithRawLabel());
    const cell = tree?.rooms[0]?.cabinets[0]?.cells[0];
    expect(cell?.key).toBe("cab-0193a1f2-s0:r0:c0");
    expect(cell?.label).toBe("第 1 层");
    expect(cell?.label).not.toContain("衣柜");
    expect(cell?.label).not.toContain(":r");
    expect(cell?.containers).toEqual([]);
    expect(normalizeLocationTreeLabels(undefined)).toBeUndefined();
  });

  it("已拼接的位置文案只替换 raw 段", () => {
    expect(normalizeLocationText("书房 / 衣柜 / 衣柜 · r0:c1")).toBe(
      "书房 / 衣柜 / 衣柜 · 第 1 层 · 右",
    );
    expect(normalizeLocationText("书房 / 衣柜 / 第 1 层")).toBe("书房 / 衣柜 / 第 1 层");
    expect(normalizeLocationText("待归位")).toBe("待归位");
  });
});
