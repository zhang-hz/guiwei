import { describe, expect, it } from "vitest";

import {
  containerEditPatchFromValues,
  containerEditorValuesFromSource,
  containerDraftFromEditor,
  createContainerRequestFromDraft,
  parseCapacityPoints,
  type ContainerEditorSource,
  type ContainerEditorValues,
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

describe("收纳盒编辑表单", () => {
  const source: ContainerEditorSource = {
    name: "证件盒",
    kind: "box",
    color: null,
    capacityPoints: null,
    columns,
  };

  const values: ContainerEditorValues = {
    name: "证件盒",
    kind: "box",
    color: "",
    stack: 1,
    capacity: "",
    columns,
  };

  it("按当前字段预填；容量覆盖为空时不预填", () => {
    const prefilled = containerEditorValuesFromSource({
      ...source,
      color: "#C9B6A0",
      capacityPoints: 8,
    });
    expect(prefilled).toMatchObject({
      name: "证件盒",
      kind: "box",
      color: "#C9B6A0",
      capacity: "8",
    });
    expect(prefilled.columns).toEqual(columns);
    expect(containerEditorValuesFromSource(source)).toMatchObject({
      color: "",
      capacity: "",
    });
  });

  it("只提交相对打开时基线的变更字段，容量清空/0 恢复默认（null）", () => {
    const built = containerEditPatchFromValues(
      { ...source, capacityPoints: 8 },
      { ...values, name: " 新证件盒 ", kind: "basket", color: "#C08479", capacity: "" },
    );
    expect(built.error).toBeNull();
    expect(built.patch).toEqual({
      name: "新证件盒",
      kind: "basket",
      color: "#C08479",
      capacityPoints: null,
    });

    const zero = containerEditPatchFromValues(
      { ...source, capacityPoints: 8 },
      { ...values, capacity: "0" },
    );
    expect(zero.patch).toEqual({ capacityPoints: null });

    const changedToNumber = containerEditPatchFromValues(source, { ...values, capacity: "12" });
    expect(changedToNumber.patch).toEqual({ capacityPoints: 12 });
  });

  it("内部隔板变化整体替换，未变化时无补丁", () => {
    const nextColumns: ContainerCompartmentColumn[] = [
      { id: "c1", widthRatio: 0.6, rows: [{ id: "r1", heightRatio: 1 }] },
      { id: "c2", widthRatio: 0.4, rows: [{ id: "r2", heightRatio: 1 }] },
    ];
    const built = containerEditPatchFromValues(source, { ...values, columns: nextColumns });
    expect(built.error).toBeNull();
    expect(
      (built.patch?.compartments as { columns: ContainerCompartmentColumn[] }).columns,
    ).toHaveLength(2);

    const unchanged = containerEditPatchFromValues(source, values);
    expect(unchanged.patch).toBeNull();
    expect(unchanged.error).toBe("没有需要保存的修改。");
  });

  it("名称为空/超长时拒绝提交并说明原因", () => {
    expect(containerEditPatchFromValues(source, { ...values, name: "   " })).toEqual({
      patch: null,
      error: "名称不能为空。",
    });
    expect(
      containerEditPatchFromValues(source, { ...values, name: "盒".repeat(41) }),
    ).toEqual({
      patch: null,
      error: "名称最多 40 个字符。",
    });
  });
});
