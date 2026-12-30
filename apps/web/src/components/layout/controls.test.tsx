// @vitest-environment jsdom
/// <reference types="node" />
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { useState } from "react";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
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
  appearance,
  unit,
  onValueChange,
}: {
  initial?: number;
  min?: number;
  max?: number;
  step?: number;
  disabled?: boolean;
  appearance?: "stepper" | "field";
  unit?: string;
  onValueChange?: (value: number) => void;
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
      unit={unit}
      appearance={appearance}
      disabled={disabled}
      testId="stepper"
      onChange={(next) => {
        setValue(next);
        onValueChange?.(next);
      }}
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

  it("单位在默认 stepper 的框内后缀，aria-valuetext 仍含单位", () => {
    render(<StepperHost initial={5} unit="天" />);
    const root = screen.getByTestId("stepper");
    const input = within(root).getByRole("spinbutton") as HTMLInputElement;
    const suffix = root.querySelector(".field-affix__suffix");
    expect(suffix?.textContent).toBe("天");
    expect(suffix?.getAttribute("aria-hidden")).toBe("true");
    expect(input.getAttribute("aria-valuetext")).toBe("5 天");
    expect(root.querySelectorAll(".field-affix__suffix")).toHaveLength(1);
    expect(input.parentElement).not.toBe(root);
  });

  it("无单位时不渲染单位节点且保持原 DOM 结构", () => {
    render(<StepperHost initial={3} />);
    const root = screen.getByTestId("stepper");
    const input = within(root).getByRole("spinbutton");
    expect(root.querySelector(".field-affix__suffix")).toBeNull();
    expect(input.parentElement).toBe(root);
    expect(input.getAttribute("aria-valuetext")).toBeNull();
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

  it("min>0 时逐位输入保留草稿，达到合法区间才上报", () => {
    const onValueChange = vi.fn();
    render(
      <StepperHost initial={30} min={30} max={180} unit="cm" onValueChange={onValueChange} />,
    );
    const input = screen.getByRole("spinbutton") as HTMLInputElement;

    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "1" } });
    expect(input.value).toBe("1");
    fireEvent.change(input, { target: { value: "12" } });
    expect(input.value).toBe("12");
    expect(onValueChange).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: "120" } });
    expect(input.value).toBe("120");
    expect(onValueChange).toHaveBeenLastCalledWith(120);
    expect(input.getAttribute("aria-valuetext")).toBe("120 cm");
  });

  it("清空后失焦回落受控值，再输入可重新提交", () => {
    const onValueChange = vi.fn();
    render(
      <StepperHost initial={30} min={30} max={180} unit="cm" onValueChange={onValueChange} />,
    );
    const input = screen.getByRole("spinbutton") as HTMLInputElement;

    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "" } });
    expect(input.value).toBe("");
    expect(onValueChange).not.toHaveBeenCalled();

    fireEvent.blur(input);
    expect(input.value).toBe("30");

    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "4" } });
    fireEvent.change(input, { target: { value: "45" } });
    expect(onValueChange).toHaveBeenLastCalledWith(45);
    fireEvent.blur(input);
    expect(input.value).toBe("45");
  });

  it("越界草稿在失焦或 Enter 时收敛并回显边界值", () => {
    const onValueChange = vi.fn();
    render(
      <StepperHost initial={30} min={30} max={180} unit="cm" onValueChange={onValueChange} />,
    );
    const input = screen.getByRole("spinbutton") as HTMLInputElement;

    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "999" } });
    expect(input.value).toBe("999");
    expect(input.getAttribute("aria-valuetext")).toBe("30 cm");
    fireEvent.blur(input);
    expect(input.value).toBe("180");
    expect(onValueChange).toHaveBeenLastCalledWith(180);
    expect(input.getAttribute("aria-valuetext")).toBe("180 cm");

    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "1" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(input.value).toBe("30");
    expect(onValueChange).toHaveBeenLastCalledWith(30);
  });

  it("键入只丢弃非法字符，负号仅在 min<0 时保留", () => {
    const onValueChange = vi.fn();
    render(
      <StepperHost initial={0} min={-100} max={100} unit="‰" onValueChange={onValueChange} />,
    );
    const input = screen.getByRole("spinbutton") as HTMLInputElement;

    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "-" } });
    expect(input.value).toBe("-");
    expect(onValueChange).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: "-50" } });
    expect(input.value).toBe("-50");
    expect(onValueChange).toHaveBeenLastCalledWith(-50);
  });

  it("编辑中的外部 prop 变化不覆盖草稿，非编辑态则同步", () => {
    const onChange = vi.fn();
    const base = { min: 0, max: 999, label: "件位", testId: "stepper", onChange };
    const { rerender } = render(<NumberStepper {...base} value={5} />);
    const input = screen.getByRole("spinbutton") as HTMLInputElement;
    rerender(<NumberStepper {...base} value={9} />);
    expect(input.value).toBe("9");

    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "12" } });
    expect(input.value).toBe("12");
    rerender(<NumberStepper {...base} value={20} />);
    expect(input.value).toBe("12");

    fireEvent.blur(input);
    expect(onChange).toHaveBeenLastCalledWith(12);
    expect(input.value).toBe("12");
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

  it("直接输入外观 field 不渲染步进按钮，输入/钳制/blur 回落/单位与默认外观一致", () => {
    render(<StepperHost initial={5} min={5} max={180} unit="cm" appearance="field" />);
    expect(screen.queryByTestId("stepper-increment")).toBeNull();
    expect(screen.queryByTestId("stepper-decrement")).toBeNull();
    const root = screen.getByTestId("stepper");
    expect(root.getAttribute("data-appearance")).toBe("field");
    expect(within(root).getAllByRole("spinbutton")).toHaveLength(1);
    expect(within(root).queryAllByRole("button")).toHaveLength(0);
    expect(root.querySelector(".field-affix__suffix")?.textContent).toBe("cm");
    expect(root.querySelector(".field-affix__suffix")?.getAttribute("aria-hidden")).toBe("true");
    const input = within(root).getByRole("spinbutton") as HTMLInputElement;
    expect(input.value).toBe("5");
    expect(input.type).toBe("text");
    expect(input.getAttribute("aria-valuemin")).toBe("5");
    expect(input.getAttribute("aria-valuemax")).toBe("180");
    expect(input.getAttribute("aria-valuetext")).toBe("5 cm");

    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "999" } });
    expect(input.value).toBe("999");
    expect(input.getAttribute("aria-valuetext")).toBe("5 cm");
    fireEvent.blur(input);
    expect(input.value).toBe("180");
    expect(input.getAttribute("aria-valuetext")).toBe("180 cm");

    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "1" } });
    expect(input.value).toBe("1");
    fireEvent.blur(input);
    expect(input.value).toBe("5");

    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "abc" } });
    expect(input.value).toBe("");
    fireEvent.blur(input);
    expect(input.value).toBe("5");
  });

  it("直接输入外观 field 禁用时输入框不可用且没有步进按钮", () => {
    render(<StepperHost initial={4} disabled appearance="field" />);
    expect((screen.getByRole("spinbutton") as HTMLInputElement).disabled).toBe(true);
    expect(screen.queryByTestId("stepper-increment")).toBeNull();
    expect(screen.queryByTestId("stepper-decrement")).toBeNull();
  });
});

describe("NumberStepper 视觉契约", () => {
  it("field 外观数值以整框居中，单位后缀绝对定位且不拦截点击", () => {
    const css = readFileSync(resolve(import.meta.dirname, "NumberStepper.module.css"), "utf8")
      .replace(/\/\*[\s\S]*?\*\//gu, "");
    const fieldRoot = /\.root\[data-appearance="field"\] \{([^}]*)\}/u.exec(css)?.[1] ?? "";
    const fieldInput =
      /\.root\[data-appearance="field"\] \.input \{([^}]*)\}/u.exec(css)?.[1] ?? "";
    const fieldSuffix =
      /\.root\[data-appearance="field"\] :global\(\.field-affix__suffix\) \{([^}]*)\}/u.exec(
        css,
      )?.[1] ?? "";

    expect(css).toMatch(/\.root \.input \{[^}]*text-align: center;/u);
    expect(fieldRoot).toContain("position: relative");
    expect(fieldInput).toContain("width: 100%");
    expect(fieldInput).toContain("text-align: center");
    expect(fieldInput).not.toContain("text-align: left");
    expect(fieldSuffix).toContain("position: absolute");
    expect(fieldSuffix).toContain("right: var(--sp-3)");
    expect(fieldSuffix).toContain("pointer-events: none");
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
