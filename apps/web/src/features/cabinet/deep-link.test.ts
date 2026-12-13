import { describe, expect, it } from "vitest";

import {
  CABINET_DEEP_LINK_PARAMS,
  addItemPathForCabinet,
  cabinetFocusPath,
  parseCabinetDeepLink,
} from "./deep-link";

describe("柜体页深链参数契约", () => {
  it("只解析契约内的 cell/focus/open/still", () => {
    const link = parseCabinetDeepLink(
      "?cell=cab-1-s0%3Ar0%3Ac0&focus=item-1&open=box-1&still=1",
    );
    expect(link).toEqual({
      cellKey: "cab-1-s0:r0:c0",
      focusItemId: "item-1",
      openContainerId: "box-1",
      still: true,
    });
    expect(CABINET_DEEP_LINK_PARAMS).toEqual(["cell", "focus", "open", "still"]);
  });

  it("忽略其他页面的查询参数（device/room/stage/q 不构成柜体契约）", () => {
    const link = parseCabinetDeepLink(
      "?device=ipad&room=room-1&stage=form&q=电池&cabinet=cab-1&container=box-1",
    );
    expect(link).toEqual({
      cellKey: null,
      focusItemId: null,
      openContainerId: null,
      still: false,
    });
  });

  it("空白、超长与非法 still 值按缺省处理，不把任意字符串塞进 DOM", () => {
    expect(parseCabinetDeepLink("?cell=%20%20&focus=&open=&still=0")).toEqual({
      cellKey: null,
      focusItemId: null,
      openContainerId: null,
      still: false,
    });
    expect(parseCabinetDeepLink(`?cell=${"x".repeat(201)}`).cellKey).toBeNull();
  });

  it("找物链接只携带 cell 与 focus；添加链接携带柜子/格位/容器上下文", () => {
    expect(cabinetFocusPath("cab 1", { cellKey: "s0:r0:c0", itemId: "item 1" })).toBe(
      "/cabinets/cab%201?cell=s0%3Ar0%3Ac0&focus=item+1",
    );
    expect(
      addItemPathForCabinet({ cabinetId: "cab-1", cellKey: "s0:r0:c0", containerId: "box-1" }),
    ).toBe("/add?cabinet=cab-1&cell=s0%3Ar0%3Ac0&container=box-1");
    expect(addItemPathForCabinet({ cabinetId: "cab-1" })).toBe("/add?cabinet=cab-1");
  });
});
