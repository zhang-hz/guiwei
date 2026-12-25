// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Input } from "./Input";

afterEach(cleanup);

describe("共享 Input", () => {
  it("无 unit 时保持原生 form-input DOM 与错误关联", () => {
    const { container } = render(
      <Input label="家庭名" value="测试家庭" onChange={() => undefined} testId="name" />,
    );
    const input = screen.getByLabelText("家庭名") as HTMLInputElement;
    expect(input.className).toBe("form-input");
    expect(input.getAttribute("data-testid")).toBe("name");
    expect(container.querySelector(".field-affix")).toBeNull();
    expect(input.getAttribute("aria-describedby")).toBeNull();
  });

  it("unit 为空白字符串时不渲染空后缀，也不改变原生输入 DOM", () => {
    const { container } = render(
      <Input label="重量" value="12" unit="   " onChange={() => undefined} testId="weight" />,
    );
    const input = screen.getByLabelText("重量") as HTMLInputElement;
    expect(input.className).toBe("form-input");
    expect(container.querySelector(".field-affix")).toBeNull();
    expect(container.querySelector(".field-affix__suffix")).toBeNull();
    expect(input.getAttribute("aria-describedby")).toBeNull();
  });

  it("unit 显示为框内后缀并通过 aria-describedby 可读", () => {
    const onChange = vi.fn();
    const { container } = render(
      <Input label="重量" value="12" unit="kg" readOnly onChange={onChange} testId="weight" />,
    );
    const input = screen.getByLabelText("重量") as HTMLInputElement;
    const shell = container.querySelector(".field-affix");
    const suffix = container.querySelector(".field-affix__suffix");
    expect(shell).toBeTruthy();
    expect(shell?.getAttribute("data-invalid")).toBe("0");
    expect(shell?.getAttribute("data-disabled")).toBe("0");
    expect(input.className).toBe("field-affix__input");
    expect(input.readOnly).toBe(true);
    expect(input.getAttribute("data-testid")).toBe("weight");
    expect(suffix?.textContent).toBe("kg");
    expect(suffix?.getAttribute("aria-hidden")).toBeNull();
    expect(input.getAttribute("aria-describedby")).toBe(suffix?.id);

    fireEvent.change(input, { target: { value: "15" } });
    expect(onChange).toHaveBeenCalledWith("15");
  });

  it("错误与禁用态标记外壳，错误说明与单位同时关联到输入", () => {
    const { container } = render(
      <Input
        label="重量"
        value=""
        unit="kg"
        error="请填写重量"
        disabled
        onChange={() => undefined}
        testId="weight"
      />,
    );
    const input = screen.getByLabelText("重量") as HTMLInputElement;
    const shell = container.querySelector(".field-affix");
    expect(shell?.getAttribute("data-invalid")).toBe("1");
    expect(shell?.getAttribute("data-disabled")).toBe("1");
    expect(input.disabled).toBe(true);
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(input.getAttribute("aria-describedby")).toBe(`${input.id}-error ${input.id}-unit`);
    expect(document.getElementById(`${input.id}-error`)?.textContent).toBe("请填写重量");
    expect(document.getElementById(`${input.id}-unit`)?.textContent).toBe("kg");
  });
});
