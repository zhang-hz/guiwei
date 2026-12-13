// @vitest-environment jsdom
import { useState } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { NumberStepper } from "./NumberStepper";
import { SelectField, type SelectFieldOption } from "./SelectField";
import { SliderField } from "./SliderField";

afterEach(cleanup);

/** 受控宿主：把 onChange 回显到 value，验证「显示值只来自受控值」。 */
function StepperHost({
  initial = 0,
  min = 0,
  max = 999,
  step,
  disabled = false,
}: {
  initial?: number;
  min?: number;
  max?: number;
  step?: number;
  disabled?: boolean;
}) {
  const [value, setValue] = useState(initial);
  return (
    <NumberStepper
      id="stepper-input"
      value={value}
      min={min}
      max={max}
      step={step}
      label="件位"
      disabled={disabled}
      testId="stepper"
      onChange={setValue}
    />
  );
}

describe("NumberStepper", () => {
  it("−/+ 按步长增减，命中区是按钮而不是原生数值微调框", () => {
    render(<StepperHost initial={3} />);
    const input = screen.getByRole("spinbutton") as HTMLInputElement;
    expect(input.value).toBe("3");
    expect(input.type).toBe("text");

    fireEvent.click(screen.getByTestId("stepper-increment"));
    expect(input.value).toBe("4");
    fireEvent.click(screen.getByTestId("stepper-decrement"));
    fireEvent.click(screen.getByTestId("stepper-decrement"));
    expect(input.value).toBe("2");
  });

  it("受控且不可越界：到达上下界后按钮禁用，点击不会提交越界值", () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <NumberStepper value={999} min={0} max={999} label="件位" testId="stepper" onChange={onChange} />,
    );
    const increment = screen.getByTestId("stepper-increment") as HTMLButtonElement;
    expect(increment.disabled).toBe(true);
    fireEvent.click(increment);
    expect(onChange).not.toHaveBeenCalled();

    rerender(
      <NumberStepper value={0} min={0} max={999} label="件位" testId="stepper" onChange={onChange} />,
    );
    const decrement = screen.getByTestId("stepper-decrement") as HTMLButtonElement;
    expect(decrement.disabled).toBe(true);
    fireEvent.click(decrement);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("键入超界数字即时收敛到边界，非数字被丢弃", () => {
    render(<StepperHost initial={5} />);
    const input = screen.getByRole("spinbutton") as HTMLInputElement;

    fireEvent.change(input, { target: { value: "1200" } });
    expect(input.value).toBe("999");

    fireEvent.change(input, { target: { value: "abc" } });
    expect(input.value).toBe("");

    fireEvent.blur(input);
    expect(input.value).toBe("999");
  });

  it("键盘可调：↑/↓ 步进，Home/End 直达边界", () => {
    render(<StepperHost initial={10} max={180} />);
    const input = screen.getByRole("spinbutton") as HTMLInputElement;

    fireEvent.keyDown(input, { key: "ArrowUp" });
    expect(input.value).toBe("11");
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(input.value).toBe("10");
    fireEvent.keyDown(input, { key: "End" });
    expect(input.value).toBe("180");
    fireEvent.keyDown(input, { key: "Home" });
    expect(input.value).toBe("0");
  });

  it("step 大于 1 时按步长网格取值", () => {
    render(<StepperHost initial={0} max={100} step={5} />);
    const input = screen.getByRole("spinbutton") as HTMLInputElement;
    fireEvent.click(screen.getByTestId("stepper-increment"));
    expect(input.value).toBe("5");
    fireEvent.click(screen.getByTestId("stepper-increment"));
    expect(input.value).toBe("10");
  });

  it("禁用时输入框与按钮都不可用", () => {
    render(<StepperHost initial={4} disabled />);
    expect((screen.getByRole("spinbutton") as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByTestId("stepper-increment") as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByTestId("stepper-decrement") as HTMLButtonElement).disabled).toBe(true);
  });
});

function SliderHost({
  initial = 25,
  min = 0,
  max = 100,
  step = 1,
  presets,
}: {
  initial?: number;
  min?: number;
  max?: number;
  step?: number;
  presets?: readonly number[];
}) {
  const [value, setValue] = useState(initial);
  return (
    <SliderField
      id="ratio"
      value={value}
      min={min}
      max={max}
      step={step}
      unit="%"
      presets={presets}
      label="低库存比例"
      testId="ratio"
      onChange={setValue}
    />
  );
}

describe("SliderField", () => {
  it("读数显示数值与单位，滑杆变化写回受控值", () => {
    render(<SliderHost />);
    expect(screen.getByTestId("ratio-value").textContent).toBe("25%");
    const slider = screen.getByRole("slider") as HTMLInputElement;
    expect(slider.type).toBe("range");

    fireEvent.change(slider, { target: { value: "40" } });
    expect(screen.getByTestId("ratio-value").textContent).toBe("40%");
  });

  it("键盘可调：方向键按步长、Home/End 直达边界、PageUp 走大步", () => {
    render(<SliderHost initial={25} />);
    const slider = screen.getByRole("slider") as HTMLInputElement;

    fireEvent.keyDown(slider, { key: "ArrowRight" });
    expect(slider.value).toBe("26");
    fireEvent.keyDown(slider, { key: "ArrowLeft" });
    expect(slider.value).toBe("25");
    fireEvent.keyDown(slider, { key: "PageUp" });
    expect(slider.value).toBe("30");
    fireEvent.keyDown(slider, { key: "End" });
    expect(slider.value).toBe("100");
    fireEvent.keyDown(slider, { key: "Home" });
    expect(slider.value).toBe("0");
  });

  it("越界按键不会提交区间外的值", () => {
    const onChange = vi.fn();
    render(
      <SliderField value={100} min={0} max={100} unit="%" label="比例" onChange={onChange} />,
    );
    fireEvent.keyDown(screen.getByRole("slider"), { key: "ArrowRight" });
    expect(onChange).not.toHaveBeenCalled();
  });

  it("快捷档位一次点击取值，并标记当前档位", () => {
    render(<SliderHost initial={25} presets={[10, 25, 50]} />);
    expect(screen.getByTestId("ratio-preset-25").getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByTestId("ratio-preset-50"));
    expect(screen.getByTestId("ratio-value").textContent).toBe("50%");
    expect(screen.getByTestId("ratio-preset-50").getAttribute("aria-pressed")).toBe("true");
  });
});

const TIMEZONE_OPTIONS: SelectFieldOption[] = [
  { value: "Asia/Shanghai", label: "Asia/Shanghai", hint: "上海", keywords: "上海 shanghai" },
  { value: "Asia/Tokyo", label: "Asia/Tokyo", hint: "东京", keywords: "东京 tokyo" },
  { value: "Europe/London", label: "Europe/London", hint: "伦敦", keywords: "伦敦 london" },
];

function SelectHost({
  initial = "Asia/Shanghai",
  disabled = false,
}: {
  initial?: string;
  disabled?: boolean;
}) {
  const [value, setValue] = useState(initial);
  return (
    <SelectField
      id="timezone"
      value={value}
      options={TIMEZONE_OPTIONS}
      label="家庭时区"
      emptyText="没有匹配的时区"
      disabled={disabled}
      testId="timezone"
      onChange={setValue}
    />
  );
}

describe("SelectField", () => {
  it("触发器显示当前选项，展开后点选才写回受控值", () => {
    render(<SelectHost />);
    const trigger = screen.getByRole("button", { name: "家庭时区" });
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(trigger.textContent).toContain("Asia/Shanghai");

    fireEvent.click(trigger);
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(screen.getByRole("option", { name: /Asia\/Tokyo/ }));

    expect(screen.getByRole("button", { name: "家庭时区" }).textContent).toContain("Asia/Tokyo");
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("任意文本不会被当作取值：无匹配时按 Enter 不提交", () => {
    const onChange = vi.fn();
    render(
      <SelectField
        id="timezone"
        value="Asia/Shanghai"
        options={TIMEZONE_OPTIONS}
        label="家庭时区"
        emptyText="没有匹配的时区"
        onChange={onChange}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "家庭时区" }));
    const search = screen.getByRole("searchbox") as HTMLInputElement;
    fireEvent.change(search, { target: { value: "Mars/Olympus" } });
    expect(screen.getByText("没有匹配的时区")).toBeTruthy();
    fireEvent.keyDown(search, { key: "Enter" });
    expect(onChange).not.toHaveBeenCalled();

    fireEvent.keyDown(search, { key: "Escape" });
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("支持中文关键词搜索与方向键导航确认", () => {
    const onChange = vi.fn();
    render(
      <SelectField
        value="Asia/Shanghai"
        options={TIMEZONE_OPTIONS}
        label="家庭时区"
        onChange={onChange}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "家庭时区" }));
    const search = screen.getByRole("searchbox");
    fireEvent.change(search, { target: { value: "伦敦" } });
    expect(screen.getByRole("option", { name: /Europe\/London/ })).toBeTruthy();
    expect(screen.queryByRole("option", { name: /Asia\/Shanghai/ })).toBeNull();

    fireEvent.keyDown(search, { key: "Enter" });
    expect(onChange).toHaveBeenCalledWith("Europe/London");
  });

  it("当前值不在候选项时仍原样展示，不被静默改写", () => {
    const onChange = vi.fn();
    render(
      <SelectField
        value="Europe/Lisbon"
        options={TIMEZONE_OPTIONS}
        label="家庭时区"
        onChange={onChange}
      />,
    );
    expect(screen.getByRole("button", { name: "家庭时区" }).textContent).toContain("Europe/Lisbon");
    expect(onChange).not.toHaveBeenCalled();
  });

  it("禁用时不可展开", () => {
    render(<SelectHost disabled />);
    const trigger = screen.getByRole("button", { name: "家庭时区" }) as HTMLButtonElement;
    expect(trigger.disabled).toBe(true);
    fireEvent.click(trigger);
    expect(screen.queryByRole("listbox")).toBeNull();
  });
});
