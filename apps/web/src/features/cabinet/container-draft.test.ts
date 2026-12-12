import { describe, expect, it } from "vitest";

import {
  containerDraftFromEditor,
  createContainerRequestFromDraft,
  parseCapacityPoints,
} from "./container-draft";
import type { ContainerCompartmentColumn } from "../../data/model";

const columns: ContainerCompartmentColumn[] = [
  { id: "c1", widthRatio: 1, rows: [{ id: "r1", heightRatio: 1 }] },
];

const base = {
  cellKey: "cab-1-s0:r0:c0",
  kind: "box" as const,
  name: " 证件盒 ",
  color: "#C9B6A0",
  parentContainerId: null,
  stack: 2,
  siblingCount: 3,
  columns,
  capacity: "",
};

describe("收纳盒创建草稿", () => {
  it("顶层盒带叠放坐标：层=叠放层-1、列=同格已有顶层盒数", () => {
    const draft = containerDraftFromEditor(base);
    expect(draft.name).toBe("证件盒");
    expect(draft.placement).toEqual({ layer: 1, column: 3, units: 1 });
    expect(draft.parentContainerId).toBeUndefined();
    expect(draft.capacityPoints).toBeUndefined();
    expect(draft.compartments?.columns).toHaveLength(1);
  });

  it("子盒不带叠放坐标，并保留父容器 id", () => {
    const draft = containerDraftFromEditor({
      ...base,
      parentContainerId: "box-1",
      kind: "divider",
    });
    expect(draft.placement).toBeUndefined();
    expect(draft.parentContainerId).toBe("box-1");
    expect(draft.kind).toBe("divider");
  });

  it("容量输入为空/0/非数字不提交；正整数按契约上限收敛", () => {
    expect(parseCapacityPoints("")).toBeUndefined();
    expect(parseCapacityPoints("  ")).toBeUndefined();
    expect(parseCapacityPoints("0")).toBeUndefined();
    expect(parseCapacityPoints("abc")).toBeUndefined();
    expect(parseCapacityPoints("2.6")).toBe(3);
    expect(parseCapacityPoints("1200")).toBe(999);
    expect(containerDraftFromEditor({ ...base, capacity: "6" }).capacityPoints).toBe(6);
  });

  it("空名称回退默认名；叠放层小于 1 时落到最底层", () => {
    const draft = containerDraftFromEditor({ ...base, name: "   ", stack: 0 });
    expect(draft.name).toBe("收纳盒");
    expect(draft.placement?.layer).toBe(0);
  });

  it("创建请求复用草稿字段，子盒 parentContainerId 显式为 null", () => {
    const draft = containerDraftFromEditor({ ...base, capacity: "6" });
    const request = createContainerRequestFromDraft(draft);
    expect(request).toMatchObject({
      kind: "box",
      name: "证件盒",
      color: "#C9B6A0",
      parentContainerId: null,
      placement: { layer: 1, column: 3, units: 1 },
      capacityPoints: 6,
    });
    expect(
      (request.compartments as { columns?: unknown[] } | undefined)?.columns,
    ).toHaveLength(1);
  });
});
