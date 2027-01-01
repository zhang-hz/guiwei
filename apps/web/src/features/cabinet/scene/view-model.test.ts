import { describe, expect, it } from "vitest";
import type { Capacity } from "@guiwei/shared";

import { AppError } from "../../../data/http/app-error";
import {
  cabinetReadOnlyReason,
  canWriteCabinet,
  capacityOverText,
  capacityText,
  cellEmptyHint,
  containerDeleteConfirmText,
  containerDeleteResultText,
  containerDeleteStrategyOptions,
  describeCabinetWriteError,
  isCabinetEmpty,
  projectedCapacityText,
  resolveCabinetViewState,
  stackPresetPlacements,
} from "./view-model";

const capacity: Capacity = {
  usedPoints: 7,
  capacityPoints: 6,
  over: 1,
  displayOnly: true,
};

describe("柜体页七态", () => {
  const base = {
    cabinetId: "cab-1",
    scenePending: false,
    sceneError: null as unknown,
    hasScene: true,
    cellCount: 4,
    online: true,
  };

  it("loading：无场景且查询中", () => {
    expect(
      resolveCabinetViewState({ ...base, scenePending: true, hasScene: false }).status,
    ).toBe("loading");
  });

  it("ready：有场景且在线", () => {
    expect(resolveCabinetViewState(base).status).toBe("ready");
  });

  it("empty：缺少 id / 404 / 无格位", () => {
    expect(resolveCabinetViewState({ ...base, cabinetId: undefined }).status).toBe("empty");
    expect(
      resolveCabinetViewState({
        ...base,
        sceneError: new AppError({ code: "NOT_FOUND", status: 404, title: "x" }),
      }).status,
    ).toBe("empty");
    expect(resolveCabinetViewState({ ...base, cellCount: 0 }).status).toBe("empty");
  });

  it("error：非 401/403/404/409 的读失败可重试", () => {
    expect(
      resolveCabinetViewState({
        ...base,
        sceneError: new AppError({ code: "INTERNAL", status: 500, title: "x" }),
      }).status,
    ).toBe("error");
  });

  it("permission-denied：403 不渲染半可用场景", () => {
    expect(
      resolveCabinetViewState({
        ...base,
        sceneError: new AppError({ code: "FORBIDDEN", status: 403, title: "x" }),
      }).status,
    ).toBe("permission-denied");
  });

  it("conflict：409 提供重新加载语义", () => {
    expect(
      resolveCabinetViewState({
        ...base,
        sceneError: new AppError({ code: "CONFLICT", status: 409, title: "x" }),
      }).status,
    ).toBe("conflict");
  });

  it("offline-readonly：有缓存场景但离线", () => {
    expect(resolveCabinetViewState({ ...base, online: false }).status).toBe("offline-readonly");
  });

  it("离线且没有内容：给出「还没有离线内容」而不是「柜子不在了」", () => {
    const view = resolveCabinetViewState({ ...base, online: false, hasScene: false });
    expect(view.status).toBe("offline-readonly");
    expect(view.title).toContain("还没有离线内容");
    expect(view.description).toContain("联网后打开一次");
    // 网络错误不能被误报成服务端错误/空柜。
    const withNetworkError = resolveCabinetViewState({
      ...base,
      online: false,
      hasScene: false,
      sceneError: new AppError({
        code: "INTERNAL",
        status: 0,
        title: "网络错误",
      }),
    });
    expect(withNetworkError.status).toBe("offline-readonly");
    expect(withNetworkError.title).toContain("还没有离线内容");
  });
});

describe("容量与空态文案", () => {
  it("容量只展示：超出给出提示但不禁用", () => {
    expect(capacityText(capacity)).toContain("7 / 6");
    const over = capacityOverText(capacity);
    expect(over).toBe("超出 1 件位");
    expect(capacityOverText({ ...capacity, over: 0, usedPoints: 3 })).toBeNull();
  });

  it("移动目标预览叠加容器占位后只提示超出", () => {
    const result = projectedCapacityText(
      { usedPoints: 5, capacityPoints: 6, over: 0, displayOnly: true },
      2,
    );
    expect(result.text).toBe("7 / 6 件位");
    expect(result.over).toBe(1);
  });

  it("空柜体与空格位提示", () => {
    expect(isCabinetEmpty(0, 0)).toBe(true);
    expect(isCabinetEmpty(1, 0)).toBe(false);
    expect(cellEmptyHint(false)).toContain("还是空的");
    expect(cellEmptyHint(true)).toContain("直接摆放");
  });
});

describe("权限与写失败文案", () => {
  it("viewer 只读，editor 及以上可写", () => {
    expect(canWriteCabinet("viewer")).toBe(false);
    expect(canWriteCabinet("editor")).toBe(true);
    expect(canWriteCabinet("admin")).toBe(true);
    expect(canWriteCabinet(null)).toBe(false);
    expect(cabinetReadOnlyReason("viewer")).toContain("只读");
    expect(cabinetReadOnlyReason("editor")).toBeNull();
  });

  it("409 提示已重新加载，403 说明权限", () => {
    expect(
      describeCabinetWriteError(
        new AppError({ code: "CONFLICT", status: 409, title: "冲突" }),
      ),
    ).toContain("重新加载");
    expect(
      describeCabinetWriteError(
        new AppError({ code: "FORBIDDEN", status: 403, title: "无权限" }),
      ),
    ).toContain("编辑成员");
  });

  it("428 提示重新加载，叠放冲突有独立文案", () => {
    expect(
      describeCabinetWriteError(
        new AppError({ code: "PRECONDITION_REQUIRED", status: 428, title: "缺少版本" }),
      ),
    ).toContain("重新加载");
    expect(
      describeCabinetWriteError(
        new AppError({ code: "STACK_CONFLICT", status: 409, title: "叠放冲突" }),
      ),
    ).toContain("叠放");
  });
});

describe("收纳盒删除策略文案", () => {
  it("两种内容物去向都可见，且说明软删保留 30 天", () => {
    const options = containerDeleteStrategyOptions();
    expect(options.map((option) => option.value)).toEqual(["move_to_parent", "inbox"]);
    expect(options[0]?.description).toContain("柜子里");
    expect(options[0]?.description).toContain("盒内物品与子盒移到当前格位");
    expect(options[1]?.description).toContain("待归位");

    const childOptions = containerDeleteStrategyOptions("parent-1");
    expect(childOptions[0]).toMatchObject({ value: "move_to_parent", label: "回到父盒" });
    expect(childOptions[0]?.description).toContain("盒内物品回到父盒");
    expect(childOptions[0]?.description).not.toContain("当前格位");
    expect(childOptions[0]?.description).not.toContain("父级");
    expect(childOptions[1]?.description).toContain("待归位");

    const moveText = containerDeleteConfirmText({
      name: "证件盒",
      itemCount: 2,
      strategy: "move_to_parent",
    });
    expect(moveText).toContain("证件盒");
    expect(moveText).toContain("2 件物品");
    expect(moveText).toContain("上移到当前格位");
    expect(moveText).toContain("30 天");

    const inboxText = containerDeleteConfirmText({
      name: "证件盒",
      itemCount: 0,
      strategy: "inbox",
    });
    expect(inboxText).toContain("进入待归位");
    expect(inboxText).not.toContain("0 件");

    const childMoveText = containerDeleteConfirmText({
      name: "子盒",
      itemCount: 1,
      strategy: "move_to_parent",
      parentContainerId: "parent-1",
    });
    expect(childMoveText).toContain("盒内物品回到父盒");
    expect(childMoveText).not.toContain("当前格位");
    expect(childMoveText).toContain("30 天");

    const childInboxText = containerDeleteConfirmText({
      name: "子盒",
      itemCount: 1,
      strategy: "inbox",
      parentContainerId: "parent-1",
    });
    expect(childInboxText).toContain("进入待归位");
  });

  it("删除结果只陈述真实计数与去向", () => {
    expect(
      containerDeleteResultText({
        name: "证件盒",
        strategy: "inbox",
        movedItems: 2,
        movedContainers: 1,
      }),
    ).toBe("已删除收纳盒「证件盒」，2 件物品、1 个收纳盒已进入待归位");
    expect(
      containerDeleteResultText({
        name: "证件盒",
        strategy: "move_to_parent",
        movedItems: 0,
        movedContainers: 0,
      }),
    ).toBe("已删除收纳盒「证件盒」");
    expect(
      containerDeleteResultText({
        name: "证件盒",
        strategy: "move_to_parent",
        movedItems: 2,
        movedContainers: 1,
      }),
    ).toBe("已删除收纳盒「证件盒」，2 件物品、1 个收纳盒已上移到当前格位");
    expect(
      containerDeleteResultText({
        name: "子盒",
        strategy: "move_to_parent",
        movedItems: 1,
        movedContainers: 0,
        parentContainerId: "parent-1",
      }),
    ).toBe("已删除收纳盒「子盒」，1 件物品已回到父盒");
  });
});

describe("叠放预设由共享函数生成", () => {
  const box = (id: string, layer: number, column: number, units = 1) => ({
    id,
    placement: { layer, column, units },
  });

  it("并排：全部落在底层，列序按输入顺序", () => {
    expect(stackPresetPlacements([box("a", 0, 0), box("b", 0, 1)], "row")).toEqual([
      { id: "a", placement: { layer: 0, column: 0, units: 1 } },
      { id: "b", placement: { layer: 0, column: 1, units: 1 } },
    ]);
  });

  it("二托一：底层两个单格，上层一个双格", () => {
    expect(
      stackPresetPlacements([box("a", 0, 0), box("b", 1, 0), box("c", 1, 1)], "two-one"),
    ).toEqual([
      { id: "a", placement: { layer: 0, column: 0, units: 1 } },
      { id: "b", placement: { layer: 0, column: 1, units: 1 } },
      { id: "c", placement: { layer: 1, column: 0, units: 2 } },
    ]);
  });

  it("一托二 / 二乘二：按共享预设分层", () => {
    expect(
      stackPresetPlacements([box("a", 0, 0), box("b", 0, 1), box("c", 0, 2)], "one-two"),
    ).toEqual([
      { id: "a", placement: { layer: 0, column: 0, units: 1 } },
      { id: "b", placement: { layer: 1, column: 0, units: 1 } },
      { id: "c", placement: { layer: 1, column: 1, units: 1 } },
    ]);
    expect(
      stackPresetPlacements(
        [box("a", 0, 0), box("b", 0, 1), box("c", 0, 2), box("d", 0, 3)],
        "two-two",
      ),
    ).toEqual([
      { id: "a", placement: { layer: 0, column: 0, units: 1 } },
      { id: "b", placement: { layer: 0, column: 1, units: 1 } },
      { id: "c", placement: { layer: 1, column: 0, units: 1 } },
      { id: "d", placement: { layer: 1, column: 1, units: 1 } },
    ]);
    expect(
      stackPresetPlacements(
        [box("a", 0, 0), box("b", 0, 1), box("c", 0, 2), box("d", 0, 3), box("e", 0, 4)],
        "one-four",
      ),
    ).toEqual([
      { id: "a", placement: { layer: 0, column: 0, units: 1 } },
      { id: "b", placement: { layer: 1, column: 0, units: 1 } },
      { id: "c", placement: { layer: 1, column: 1, units: 1 } },
      { id: "d", placement: { layer: 1, column: 2, units: 1 } },
      { id: "e", placement: { layer: 1, column: 3, units: 1 } },
    ]);
  });
});
