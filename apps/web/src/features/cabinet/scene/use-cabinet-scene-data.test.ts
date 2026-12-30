// @vitest-environment jsdom
/**
 * 柜体页数据 hook 的格位详情键校验测试。
 *
 * 选中格位切换后，上一格的详情响应可能仍留在查询结果中；`pickedCell` 必须校验详情
 * 格位 key 与当前选中一致，否则回退场景快照，不能把上一格的数据展示到当前格位 Sheet。
 */
import { describe, expect, it } from "vitest";

import type { SceneCell } from "./adapter";
import { resolvePickedCell } from "./use-cabinet-scene-data";

/** 只保留 key 的格位夹具，用于断言选中来源。 */
function sceneCell(key: string): SceneCell {
  return { key } as unknown as SceneCell;
}

const model = {
  cellByKey: new Map<string, SceneCell>([
    ["cell-a", sceneCell("cell-a")],
    ["cell-b", sceneCell("cell-b")],
  ]),
};

describe("pickedCell 格位详情键校验", () => {
  it("详情仍属于上一格时回退场景快照，不使用错位详情", () => {
    const picked = resolvePickedCell(
      "cell-b",
      { cell: sceneCell("cell-a") },
      model,
    );
    expect(picked?.key).toBe("cell-b");
    expect(picked).toBe(model.cellByKey.get("cell-b"));
  });

  it("详情格位 key 与当前选中一致时优先使用详情（容量更新更及时）", () => {
    const detailCell = sceneCell("cell-b");
    const picked = resolvePickedCell("cell-b", { cell: detailCell }, model);
    expect(picked).toBe(detailCell);
  });

  it("无选中或详情缺失时按场景快照 / undefined 返回", () => {
    expect(resolvePickedCell(null, { cell: sceneCell("cell-a") }, model)).toBeUndefined();
    expect(resolvePickedCell("cell-missing", null, model)).toBeUndefined();
  });
});
