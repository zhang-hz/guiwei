// @vitest-environment node
import { describe, expect, it } from "vitest";
import { ContainerDTO, type ContainerDTO as Container } from "@guiwei/shared";

import {
  canEditPlacement,
  containerCapacityText,
  containerContentText,
  containerEditBlockedReason,
  containerStackEditBlockedReason,
  containerKindLabel,
  containerPlacementText,
  filterContainers,
  isPlacementDirty,
  normalizePlacement,
  normalizeNonNegativeInt,
  normalizeUnits,
  parseContainerViewState,
  stackDesignerContainers,
  withCabinetName,
  writeContainerViewState,
} from "./container-view-model";

/** 收纳盒夹具。 */
function container(overrides: Record<string, unknown> = {}): Container {
  return ContainerDTO.parse({
    id: "con-1",
    cabinetId: "cab-1",
    cabinetName: "次卧衣柜",
    cellKey: "cab-1-s0:r0:c0",
    cellLabel: "第 1 层 · 左",
    parentContainerId: null,
    kind: "box",
    name: "证件盒",
    color: null,
    capacity: { usedPoints: 3, capacityPoints: 4, over: 0, displayOnly: true },
    compartments: {},
    placement: { layer: 0, column: 0, units: 1 },
    depth: 0,
    version: 2,
    itemCount: 3,
    childCount: 0,
    deletedAt: null,
    ...overrides,
  });
}

describe("收纳盒 URL 状态", () => {
  it("解析与写回只保留非默认值", () => {
    expect(parseContainerViewState(new URLSearchParams())).toEqual({
      q: "",
      cabinetId: "",
      detailId: null,
      layoutId: null,
    });
    const parsed = parseContainerViewState(
      new URLSearchParams("q=证件&cabinet=cab-1&layout=con-1&detail=con-2&sort=x"),
    );
    expect(parsed).toEqual({
      q: "证件",
      cabinetId: "cab-1",
      detailId: "con-2",
      layoutId: "con-1",
    });

    const next = writeContainerViewState(new URLSearchParams("sort=x"), parsed);
    expect(next.get("q")).toBe("证件");
    expect(next.get("cabinet")).toBe("cab-1");
    expect(next.get("detail")).toBe("con-2");
    expect(next.get("layout")).toBe("con-1");
    expect(next.get("sort")).toBe("x");

    const cleared = writeContainerViewState(next, {
      q: "",
      cabinetId: "",
      detailId: null,
      layoutId: null,
    });
    expect(cleared.get("q")).toBeNull();
    expect(cleared.get("cabinet")).toBeNull();
    expect(cleared.get("detail")).toBeNull();
    expect(cleared.get("layout")).toBeNull();
  });
});

describe("收纳盒筛选与展示", () => {
  const names = new Map([["cab-1", "次卧衣柜"]]);
  const rows = [
    container(),
    container({
      id: "con-2",
      cabinetId: "cab-2",
      cabinetName: "厨房吊柜",
      cellKey: null,
      cellLabel: null,
      name: "调料篮",
      kind: "basket",
    }),
  ];

  it("按柜子筛选并按名称/柜体/格位搜索", () => {
    expect(
      filterContainers(rows, names, { q: "", cabinetId: "cab-2" }).map((row) => row.id),
    ).toEqual(["con-2"]);
    expect(
      filterContainers(rows, names, { q: "调料", cabinetId: "" }).map((row) => row.id),
    ).toEqual(["con-2"]);
    expect(filterContainers(rows, names, { q: "衣柜", cabinetId: "" })).toHaveLength(1);
    expect(filterContainers(rows, names, { q: "第 1 层", cabinetId: "" })).toHaveLength(1);
  });

  it("位置/叠放/容量/内容文案来源稳定", () => {
    const row = container();
    expect(containerKindLabel(row.kind)).toBe("收纳盒");
    expect(containerPlacementText(row)).toContain("第 1 层");
    expect(containerCapacityText(row)).toBe("3/4 件位");
    expect(containerCapacityText(container({ capacity: null }))).toBe("未配置");
    expect(
      containerCapacityText(
        container({
          capacity: { usedPoints: 5, capacityPoints: 4, over: 1, displayOnly: true },
        }),
      ),
    ).toContain("超出 1");
    expect(containerContentText(row)).toBe("3 件 · 0 子盒");
    expect(containerPlacementText(container({ parentContainerId: "con-0" }))).toContain("子盒");
  });

  it("补全柜体名与编辑/叠放阻断原因", () => {
    const enriched = withCabinetName(container({ cabinetName: undefined }), names);
    expect(enriched.cabinetName).toBe("次卧衣柜");
    expect(canEditPlacement(container())).toBe(true);
    expect(containerEditBlockedReason(container())).toBeNull();
    // 子盒与待归位容器可编辑基本信息与内部隔板，只有叠放/位置受限。
    expect(containerEditBlockedReason(container({ parentContainerId: "con-0" }))).toBeNull();
    expect(containerEditBlockedReason(container({ cellKey: null }))).toBeNull();
    expect(containerStackEditBlockedReason(container({ parentContainerId: "con-0" }))).toContain(
      "子盒",
    );
    expect(containerStackEditBlockedReason(container({ cellKey: null }))).toContain("待归位");
    expect(containerStackEditBlockedReason(container())).toBeNull();
    expect(containerEditBlockedReason(null)).toContain("选中");
  });
});

describe("叠放坐标归一", () => {
  it("层/列收敛为非负整数，占位收敛到 1–4", () => {
    expect(normalizeNonNegativeInt(-3)).toBe(0);
    expect(normalizeNonNegativeInt(2.9)).toBe(2);
    expect(normalizeUnits(0)).toBe(1);
    expect(normalizeUnits(9)).toBe(4);
    expect(normalizePlacement({ layer: -1, column: 2.7, units: 6 })).toEqual({
      layer: 0,
      column: 2,
      units: 4,
    });
  });

  it("判断坐标是否改动", () => {
    const row = container();
    expect(isPlacementDirty(row, { layer: 0, column: 0, units: 1 })).toBe(false);
    expect(isPlacementDirty(row, { layer: 1, column: 0, units: 1 })).toBe(true);
  });

  it("同格位顶层容器映射到共享叠放编辑器", () => {
    const rows = [
      container(),
      container({ id: "con-2", name: "杂物盒", placement: { layer: 1, column: 0, units: 2 } }),
      container({ id: "con-3", parentContainerId: "con-1" }),
    ];
    const mapped = stackDesignerContainers(rows);
    expect(mapped.map((row) => row.id)).toEqual(["con-1", "con-2"]);
    expect(mapped[1]?.placement).toEqual({ layer: 1, column: 0, units: 2 });
  });
});
