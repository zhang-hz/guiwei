// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { DimensionGroup } from "./DimensionGroup";

afterEach(cleanup);

const SIDES = ["长", "宽", "高"] as const;

describe("共享 DimensionGroup", () => {
  it("长宽高各自在框内显示 cm，没有行尾共用单位", () => {
    const { container } = render(
      <DimensionGroup value={["", "", ""]} testIdPrefix="size" onChange={() => undefined} />,
    );
    const inputs = screen.getAllByRole("textbox") as HTMLInputElement[];
    expect(inputs).toHaveLength(3);
    inputs.forEach((input, index) => {
      const shell = input.closest(".field-affix");
      expect(shell).toBeTruthy();
      expect(shell?.querySelector(".field-affix__suffix")?.textContent).toBe("cm");
      expect(input.className).toBe("field-affix__input");
      expect(input.getAttribute("aria-label")).toBe(`尺寸${SIDES[index]}（cm）`);
    });

    const standaloneCm = Array.from(container.querySelectorAll("*")).filter(
      (node) => node.children.length === 0 && node.textContent === "cm",
    );
    expect(standaloneCm).toHaveLength(3);
    standaloneCm.forEach((node) => {
      expect(node.classList.contains("field-affix__suffix")).toBe(true);
    });
  });

  it("只替换变化的一边并保持受控回调", () => {
    const onChange = vi.fn();
    render(<DimensionGroup value={["10", "20", "30"]} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText("尺寸宽（cm）"), { target: { value: "25" } });
    expect(onChange).toHaveBeenCalledWith(["10", "25", "30"]);
  });

  it("禁用时三个输入与外壳同步进入禁用态", () => {
    const { container } = render(
      <DimensionGroup value={["1", "2", "3"]} disabled onChange={() => undefined} />,
    );
    const inputs = screen.getAllByRole("textbox") as HTMLInputElement[];
    inputs.forEach((input) => expect(input.disabled).toBe(true));
    container.querySelectorAll(".field-affix").forEach((shell) => {
      expect(shell.getAttribute("data-disabled")).toBe("1");
    });
  });

  it("错误态在三个外壳标记 invalid 并展示错误文案", () => {
    const { container } = render(
      <DimensionGroup value={["1", "", ""]} error="三边需同时填写" onChange={() => undefined} />,
    );
    expect(screen.getByRole("alert").textContent).toBe("三边需同时填写");
    container.querySelectorAll(".field-affix").forEach((shell) => {
      expect(shell.getAttribute("data-invalid")).toBe("1");
    });
    screen.getAllByRole("textbox").forEach((input) => {
      expect(input.getAttribute("aria-invalid")).toBe("true");
    });
  });
});
