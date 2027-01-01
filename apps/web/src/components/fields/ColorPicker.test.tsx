// @vitest-environment jsdom
/**
 * 共享 ColorPicker 测试（jsdom）。
 *
 * 覆盖：常驻 8 色与更多颜色展开/收起、所有选项中文名、无自定义取色入口、
 * 当前选中态/预填、无颜色、禁用、旧数据米色双值与未知旧自定义值保留。
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import {
  ITEM_DESIGN_COLOR_MORE,
  NAMED_COLOR_COMMON_MORE,
  NAMED_COLOR_PINNED,
} from "@guiwei/shared";

import { ColorPicker } from "./ColorPicker";

afterEach(() => {
  cleanup();
});

const MORE_GROUPS = [
  { id: "common", label: "常用色", entries: NAMED_COLOR_COMMON_MORE },
  { id: "item-design", label: "物品设计色", entries: ITEM_DESIGN_COLOR_MORE },
];

function renderPicker(value: string | null, options: { disabled?: boolean } = {}) {
  const onChange = vi.fn();
  const view = render(
    <ColorPicker
      value={value}
      pinned={NAMED_COLOR_PINNED}
      moreGroups={MORE_GROUPS}
      disabled={options.disabled}
      onChange={onChange}
      testId="picker"
    />,
  );
  return { ...view, onChange };
}

describe("共享 ColorPicker", () => {
  it("默认只渲染常驻 8 色，更多颜色面板收起", () => {
    const { container } = renderPicker("#D9C6A6");

    expect(screen.getByTestId("picker")).toBeTruthy();
    expect(screen.getByTestId("picker-current").textContent).toContain("米色");
    expect(container.querySelectorAll('[data-testid^="picker-option-"]')).toHaveLength(8);
    expect(screen.queryByTestId("picker-more-panel")).toBeNull();
    expect(screen.getByTestId("picker-more").getAttribute("aria-expanded")).toBe("false");
    expect(screen.getByTestId("picker-option-d9c6a6").getAttribute("aria-pressed")).toBe("true");
  });

  it("点击更多颜色展开常用色与物品设计色，再次点击收起", () => {
    const { container } = renderPicker("#D9C6A6");

    fireEvent.click(screen.getByTestId("picker-more"));
    expect(screen.getByTestId("picker-more").getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByTestId("picker-more-panel")).toBeTruthy();
    expect(screen.getByTestId("picker-more-group-common")).toBeTruthy();
    expect(screen.getByTestId("picker-more-group-item-design")).toBeTruthy();
    expect(screen.getByTestId("picker-option-c7712f")).toBeTruthy();
    expect(screen.getByTestId("picker-option-7d8f72")).toBeTruthy();
    expect(container.querySelectorAll('[data-testid^="picker-option-"]')).toHaveLength(22);

    fireEvent.click(screen.getByTestId("picker-more"));
    expect(screen.getByTestId("picker-more").getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByTestId("picker-more-panel")).toBeNull();
    expect(container.querySelectorAll('[data-testid^="picker-option-"]')).toHaveLength(8);
  });

  it("所有可选颜色都有中文名，选项 aria-label 可读", () => {
    const { container } = renderPicker(null);
    fireEvent.click(screen.getByTestId("picker-more"));

    const options = Array.from(
      container.querySelectorAll<HTMLButtonElement>('[data-testid^="picker-option-"]'),
    );
    expect(options).toHaveLength(22);
    for (const option of options) {
      const label = option.getAttribute("aria-label") ?? "";
      expect(label).toMatch(/^颜色 [\u4e00-\u9fff]+$/u);
      expect(option.textContent).not.toContain("#");
      expect(option.getAttribute("data-color")).toMatch(/^#[0-9A-F]{6}$/u);
    }
  });

  it("不再渲染原生颜色输入或任意自定义取色入口", () => {
    const { container } = renderPicker("#123456");

    expect(container.querySelector('input[type="color"]')).toBeNull();
    expect(container.querySelectorAll("input")).toHaveLength(0);
    expect(container.innerHTML).not.toContain('type="color"');
    expect(screen.queryByTestId("picker-custom")).toBeNull();
    expect(screen.queryByRole("button", { name: "自定义颜色" })).toBeNull();
    expect(screen.queryByText("自定义")).toBeNull();
  });

  it("未知旧自定义值显示「自定义颜色」且保留提交值，不回显 hex", () => {
    const { onChange } = renderPicker("#123456");
    const current = screen.getByTestId("picker-current");

    expect(current.textContent).toContain("自定义颜色");
    expect(current.textContent).not.toContain("#123456");
    expect(screen.getByTestId("picker").getAttribute("data-value")).toBe("#123456");
    expect(screen.queryByTestId("picker-option-123456")).toBeNull();
    expect(onChange).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId("picker-option-f5f0e6"));
    expect(onChange).toHaveBeenCalledWith("#F5F0E6");
  });

  it("未知旧颜色名显示「自定义颜色」且不回显原名", () => {
    renderPicker("玫瑰金");
    const current = screen.getByTestId("picker-current");

    expect(current.textContent).toContain("自定义颜色");
    expect(current.textContent).not.toContain("玫瑰金");
    expect(screen.getByTestId("picker").getAttribute("data-value")).toBe("玫瑰金");
  });

  it("预填常驻色、更多色与旧数据色名时正确标记选中", () => {
    renderPicker("#7D8F72");
    expect(screen.getByTestId("picker-current").textContent).toContain("鼠尾草");
    expect(screen.getByTestId("picker-more").getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByTestId("picker-option-7d8f72")).toBeNull();

    fireEvent.click(screen.getByTestId("picker-more"));
    expect(screen.getByTestId("picker-option-7d8f72").getAttribute("aria-pressed")).toBe("true");
    cleanup();

    renderPicker("黑色");
    expect(screen.getByTestId("picker-current").textContent).toContain("黑色");
    expect(screen.getByTestId("picker-option-2b2b2b").getAttribute("aria-pressed")).toBe("true");
  });

  it("旧数据米色 #D8C7A4 显示「米色」但不误选常驻米色", () => {
    renderPicker("#D8C7A4");
    const current = screen.getByTestId("picker-current");

    expect(current.textContent).toContain("米色");
    expect(current.textContent).not.toContain("#D8C7A4");
    expect(screen.getByTestId("picker-option-d9c6a6").getAttribute("aria-pressed")).toBe("false");
    expect(screen.getAllByRole("button", { name: "颜色 米色" })).toHaveLength(1);
    expect(screen.getByTestId("picker").getAttribute("data-value")).toBe("#D8C7A4");
  });

  it("不在当前色板与旧数据兼容标签内的命名颜色显示「自定义颜色」", () => {
    renderPicker("#C9B6A0");
    const current = screen.getByTestId("picker-current");
    expect(current.textContent).toContain("自定义颜色");
    expect(current.textContent).not.toContain("浅咖");
    expect(current.textContent).not.toContain("#C9B6A0");
    expect(screen.getByTestId("picker").getAttribute("data-value")).toBe("#C9B6A0");
    expect(screen.queryByTestId("picker-option-c9b6a0")).toBeNull();
  });

  it("无颜色与清除都回调 null；无颜色时清除按钮不出现", () => {
    const { onChange } = renderPicker(null);
    expect(screen.getByTestId("picker-current").textContent).toContain("无颜色");
    expect(screen.getByTestId("picker-none").getAttribute("aria-pressed")).toBe("true");
    expect(screen.queryByTestId("picker-clear")).toBeNull();

    fireEvent.click(screen.getByTestId("picker-none"));
    expect(onChange).toHaveBeenLastCalledWith(null);
  });

  it("选择常驻色、更多色与清除都上报对应值", () => {
    const { onChange, rerender } = renderPicker("#D9C6A6");

    fireEvent.click(screen.getByTestId("picker-option-f5f0e6"));
    expect(onChange).toHaveBeenLastCalledWith("#F5F0E6");
    fireEvent.click(screen.getByTestId("picker-clear"));
    expect(onChange).toHaveBeenLastCalledWith(null);

    rerender(
      <ColorPicker
        value="#D9C6A6"
        pinned={NAMED_COLOR_PINNED}
        moreGroups={MORE_GROUPS}
        onChange={onChange}
        testId="picker"
      />,
    );
    fireEvent.click(screen.getByTestId("picker-more"));
    fireEvent.click(screen.getByTestId("picker-option-7d8f72"));
    expect(onChange).toHaveBeenLastCalledWith("#7D8F72");
  });

  it("禁用时所有操作按钮不可用", () => {
    const { container } = renderPicker("#D9C6A6", { disabled: true });
    const buttons = Array.from(container.querySelectorAll<HTMLButtonElement>("button"));
    expect(buttons.length).toBeGreaterThan(0);
    for (const button of buttons) {
      expect(button.disabled, button.getAttribute("data-testid") ?? button.textContent ?? "").toBe(true);
    }
    expect(screen.queryByTestId("picker-more-panel")).toBeNull();
  });

  it("分组带可读 aria 标签", () => {
    renderPicker("#D9C6A6");
    expect(screen.getByRole("group", { name: "基础色" })).toBeTruthy();
    expect(screen.getByRole("group", { name: "其它" })).toBeTruthy();
    fireEvent.click(screen.getByTestId("picker-more"));
    expect(screen.getByRole("group", { name: "常用色" })).toBeTruthy();
    expect(screen.getByRole("group", { name: "物品设计色" })).toBeTruthy();
  });
});
