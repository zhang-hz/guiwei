// @vitest-environment jsdom
/**
 * 收纳盒创建表单颜色字段测试（jsdom）。
 *
 * 覆盖：常驻 8 色与更多颜色分组、收纳盒历史六色继续可选、无任意取色入口、
 * 旧数据米色 #D8C7A4 与未知自定义值的当前槽展示、无颜色与表单补丁联动。
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import type { ContainerCompartmentColumn } from "../../../data/model";
import { ContainerEditorFields } from "./ContainerEditorFields";

afterEach(() => {
  cleanup();
});

const COLUMNS: ContainerCompartmentColumn[] = [
  { id: "c1", widthRatio: 1, rows: [{ id: "r1", heightRatio: 1 }] },
];

function renderFields(color: string) {
  const onChange = vi.fn();
  render(
    <ContainerEditorFields
      value={{
        name: "证件盒",
        kind: "box",
        color,
        stack: 1,
        capacity: "",
        columns: COLUMNS,
      }}
      onChange={onChange}
    />,
  );
  return onChange;
}

describe("收纳盒颜色字段", () => {
  it("常驻 8 色始终可见，默认不展开更多颜色，旧默认浅咖显示中文名", () => {
    renderFields("#C9B6A0");
    const colorRoot = screen.getByTestId("new-container-color");

    expect(screen.getByTestId("new-container-color-current").textContent).toContain("浅咖");
    for (const slug of ["f5f0e6", "d9c6a6", "9a958c", "2b2b2b", "7a5233", "b24c43", "4f7090", "5e7a5a"]) {
      expect(screen.getByTestId(`new-container-color-option-${slug}`), slug).toBeTruthy();
    }
    expect(screen.queryByTestId("new-container-color-more-panel")).toBeNull();
    expect(screen.getByTestId("new-container-color-more").getAttribute("aria-expanded")).toBe(
      "false",
    );
    expect(colorRoot.querySelectorAll("input")).toHaveLength(0);
    expect(screen.queryByTestId("new-container-color-custom")).toBeNull();
  });

  it("展开更多颜色后提供常用色与收纳盒柔和色，历史六色全部可选且只出现一个米色色块", () => {
    const onChange = renderFields("#C9B6A0");

    fireEvent.click(screen.getByTestId("new-container-color-more"));
    expect(screen.getByTestId("new-container-color-more-group-common")).toBeTruthy();
    expect(screen.getByTestId("new-container-color-more-group-container-soft")).toBeTruthy();

    for (const slug of ["f5f0e6", "d9c6a6", "c9b6a0", "b9c3b4", "c08479", "8fa2b8", "c2b49a"]) {
      expect(screen.getByTestId(`new-container-color-option-${slug}`), slug).toBeTruthy();
    }
    expect(
      screen
        .getByTestId("new-container-color")
        .querySelectorAll('[data-testid^="new-container-color-option-"]'),
    ).toHaveLength(19);
    expect(screen.queryByTestId("new-container-color-option-7d8f72")).toBeNull();
    expect(screen.getAllByRole("button", { name: "颜色 米色" })).toHaveLength(1);
    expect(screen.getByTestId("new-container-color-option-c9b6a0").getAttribute("aria-pressed")).toBe(
      "true",
    );

    fireEvent.click(screen.getByTestId("new-container-color-option-c08479"));
    expect(onChange).toHaveBeenLastCalledWith({ color: "#C08479" });
    fireEvent.click(screen.getByTestId("new-container-color-option-f5f0e6"));
    expect(onChange).toHaveBeenLastCalledWith({ color: "#F5F0E6" });
  });

  it("旧数据米色 #D8C7A4 显示米色但不误选常驻米色，且保留提交值", () => {
    renderFields("#D8C7A4");
    const current = screen.getByTestId("new-container-color-current");

    expect(current.textContent).toContain("米色");
    expect(current.textContent).not.toContain("#D8C7A4");
    expect(screen.getByTestId("new-container-color-option-d9c6a6").getAttribute("aria-pressed")).toBe(
      "false",
    );
    expect(screen.getByTestId("new-container-color").getAttribute("data-value")).toBe("#D8C7A4");
  });

  it("未知旧自定义值显示「自定义颜色」，不提供任意取色入口", () => {
    renderFields("#123456");
    const current = screen.getByTestId("new-container-color-current");
    const colorRoot = screen.getByTestId("new-container-color");

    expect(current.textContent).toContain("自定义颜色");
    expect(current.textContent).not.toContain("#123456");
    expect(colorRoot.getAttribute("data-value")).toBe("#123456");
    expect(colorRoot.querySelectorAll("input")).toHaveLength(0);
    expect(screen.queryByRole("button", { name: "自定义颜色" })).toBeNull();
  });

  it("无颜色状态可用且无颜色按钮回调空颜色", () => {
    const onChange = renderFields("");

    expect(screen.getByTestId("new-container-color-current").textContent).toContain("无颜色");
    expect(screen.getByTestId("new-container-color-none").getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByTestId("new-container-color-none"));
    expect(onChange).toHaveBeenLastCalledWith({ color: "" });
  });
});
