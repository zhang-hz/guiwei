// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";

import styles from "../../components/surfaces/cabinet/CabinetLayoutDesigner.module.css";
import { CabinetLayoutDesigner } from "./CabinetLayoutDesigner";
import type { CabinetRowConfig, CabinetSectionConfig } from "./model";

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

function makeRow(overrides: Partial<CabinetRowConfig> = {}): CabinetRowConfig {
  return { kind: "shelf", slots: 2, heightRatio: 1, ...overrides };
}

function makeSection(
  id: string,
  rows: CabinetRowConfig[],
  widthRatio: number,
): CabinetSectionConfig {
  return { id, widthRatio, rows };
}

function sections(): CabinetSectionConfig[] {
  return [
    {
      id: "s1",
      widthRatio: 0.5,
      rows: [
        { id: "r1", kind: "shelf", slots: 2, heightRatio: 0.5 },
        { id: "r2", kind: "drawer", slots: 1, heightRatio: 0.5 },
      ],
    },
    {
      id: "s2",
      widthRatio: 0.5,
      rows: [{ id: "r3", kind: "shelf", slots: 3, heightRatio: 1 }],
    },
  ];
}

function rows(count: number, overrides: Partial<CabinetRowConfig> = {}): CabinetRowConfig[] {
  return Array.from({ length: count }, (_, index) =>
    makeRow({ id: `r${index}`, heightRatio: 1 / count, ...overrides }),
  );
}

function Harness({
  onChange,
  initial,
  widthCm = 180,
  heightCm = 220,
}: {
  onChange?: (next: CabinetSectionConfig[]) => void;
  initial?: CabinetSectionConfig[];
  widthCm?: number;
  heightCm?: number;
}) {
  const [value, setValue] = useState(() => initial ?? sections());
  return (
    <CabinetLayoutDesigner
      sections={value}
      widthCm={widthCm}
      heightCm={heightCm}
      onChange={(next) => {
        setValue(next);
        onChange?.(next);
      }}
    />
  );
}

/** 读取 NumberStepper 根节点内可访问的数字输入。 */
function stepperInput(testId: string): HTMLInputElement {
  const root = screen.getByTestId(testId);
  return within(root).getByRole("spinbutton") as HTMLInputElement;
}

function ratioSum(entries: CabinetSectionConfig[]): number {
  return entries.reduce((sum, entry) => sum + entry.widthRatio, 0);
}

describe("柜体结构视觉编辑器", () => {
  it("预设使用共享选择胶囊，分区操作保留按钮行为，两组经共享 Stack 同左缘排布", () => {
    render(<Harness initial={[makeSection("s1", rows(1), 1)]} />);
    expect(screen.getByText("结构视觉编辑")).toBeTruthy();
    const presets = screen.getByRole("group", { name: "结构预设" });
    expect(within(presets).getAllByRole("button")).toHaveLength(4);
    expect(
      within(presets).getByRole("button", { name: "对称" }).getAttribute("aria-pressed"),
    ).toBe("true");
    expect(screen.queryByTestId("cabinet-remove-section")).toBeNull();
    const add = screen.getByRole("button", { name: "加分区" }) as HTMLButtonElement;
    expect(add.disabled).toBe(false);
    expect(add.getAttribute("data-variant")).toBe("tint");

    // 预设组与操作组是同一外层 Stack 的直接子项，均可换行且都由左缘起排。
    const actionGroup = add.parentElement;
    const outer = presets.parentElement;
    expect(outer).not.toBeNull();
    expect(actionGroup?.parentElement).toBe(outer);
    for (const node of [presets, actionGroup, outer]) {
      expect(node?.getAttribute("data-direction")).toBe("horizontal");
      expect(node?.getAttribute("data-wrap")).toBe("1");
    }

    fireEvent.click(within(presets).getByRole("button", { name: "左宽右窄" }));
    expect(
      within(presets).getByRole("button", { name: "左宽右窄" }).getAttribute("aria-pressed"),
    ).toBe("true");
    expect(
      within(presets).getByRole("button", { name: "对称" }).getAttribute("aria-pressed"),
    ).toBe("false");
    const remove = screen.getByRole("button", { name: "删当前分区" });
    expect(remove.getAttribute("data-variant")).toBe("secondary");
    fireEvent.click(remove);
    expect(screen.queryByTestId("cabinet-remove-section")).toBeNull();
    fireEvent.click(add);
    expect(screen.getByRole("button", { name: "删当前分区" })).toBeTruthy();
  });

  it("四种预设可切换且分区宽度/层结构随之重建", () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    fireEvent.click(screen.getByTestId("cabinet-preset-mixed"));
    const mixed = onChange.mock.calls.at(-1)?.[0] as CabinetSectionConfig[];
    expect(mixed).toHaveLength(3);
    expect(mixed.every((section) => section.rows.length > 0)).toBe(true);

    fireEvent.click(screen.getByTestId("cabinet-preset-left-wide"));
    const leftWide = onChange.mock.calls.at(-1)?.[0] as CabinetSectionConfig[];
    expect(leftWide[0]!.widthRatio).toBeGreaterThan(leftWide[1]!.widthRatio);
  });

  it("分区添加上限为共享契约的 4；达到上限时禁用并给出原因", () => {
    render(<Harness />);
    const add = screen.getByTestId("cabinet-add-section") as HTMLButtonElement;
    fireEvent.click(add);
    fireEvent.click(add);
    expect(add.disabled).toBe(true);
    expect(add.title).toContain("分区最多 4 个");
    expect(screen.getAllByTestId(/cabinet-section-tab-/)).toHaveLength(4);
    fireEvent.click(screen.getByTestId("cabinet-remove-section"));
    expect(screen.getAllByTestId(/cabinet-section-tab-/)).toHaveLength(3);
  });

  it("选中层可改类型、增删隔板；格位数上限为共享契约的 4", () => {
    render(<Harness />);
    fireEvent.click(screen.getByTestId("cabinet-row-1-0"));
    fireEvent.click(screen.getByTestId("cabinet-kind-drawer"));
    expect(screen.getByTestId("cabinet-row-1-0").textContent).toContain("抽屉");

    fireEvent.click(screen.getByTestId("cabinet-row-0-0"));
    const plus = screen.getByTestId("cabinet-slots-plus") as HTMLButtonElement;
    fireEvent.click(plus);
    fireEvent.click(plus);
    expect(screen.getByTestId("cabinet-row-0-0").textContent).toContain("4 格");
    expect(plus.disabled).toBe(true);
    expect(plus.title).toContain("每层最多 4 格");
    fireEvent.click(plus);
    expect(screen.getByTestId("cabinet-row-0-0").textContent).toContain("4 格");

    const before = screen.getAllByRole("button", { name: /第 \d+ 层/ }).length;
    fireEvent.click(screen.getByTestId("cabinet-add-shelf"));
    expect(screen.getAllByRole("button", { name: /第 \d+ 层/ }).length).toBe(before + 1);
    fireEvent.click(screen.getByTestId("cabinet-remove-shelf"));
    expect(screen.getAllByRole("button", { name: /第 \d+ 层/ }).length).toBe(before);
  });

  it("每分区 12 层、总层数 20 时禁用加隔板并给出原因", () => {
    render(
      <Harness initial={[makeSection("s1", rows(12), 1)]} widthCm={180} heightCm={220} />,
    );
    const addShelf = screen.getByTestId("cabinet-add-shelf") as HTMLButtonElement;
    expect(addShelf.disabled).toBe(true);
    expect(addShelf.title).toContain("每分区最多 12 层");

    cleanup();
    render(
      <Harness
        initial={[
          makeSection("s1", rows(10), 0.5),
          makeSection("s2", rows(10), 0.5),
        ]}
      />,
    );
    const totalRowsAdd = screen.getByTestId("cabinet-add-shelf") as HTMLButtonElement;
    expect(totalRowsAdd.disabled).toBe(true);
    expect(totalRowsAdd.title).toContain("总层数上限 20 层");
  });

  it("总格位超过 200 时禁用加格位（防御夹具，正常规模下总层数先受限）", () => {
    render(<Harness initial={[makeSection("s1", rows(70, { slots: 3 }), 1)]} />);
    fireEvent.click(screen.getByTestId("cabinet-row-0-0"));
    const plus = screen.getByTestId("cabinet-slots-plus") as HTMLButtonElement;
    expect(plus.disabled).toBe(true);
    expect(plus.title).toContain("格位总数上限 200 个");
  });

  it("行容量覆盖可编辑、上限 20、可恢复默认", () => {
    render(<Harness />);
    fireEvent.click(screen.getByTestId("cabinet-row-0-0"));
    const input = screen.getByTestId("cabinet-row-capacity-input") as HTMLInputElement;
    expect(input.min).toBe("1");
    expect(input.max).toBe("20");
    const capacityField = screen.getByTestId("cabinet-row-capacity");
    expect(capacityField.textContent).toContain("件位/格");
    expect(within(capacityField).getByTestId("cabinet-row-capacity-input")).toBe(input);
    const trailing = capacityField.querySelector(`.${styles.capacityTrailing}`);
    expect(trailing).not.toBeNull();
    expect(trailing?.textContent).toContain("件位/格");
    expect(trailing?.querySelector("input")).toBeNull();
    expect(screen.queryByTestId("cabinet-row-capacity-reset")).toBeNull();

    fireEvent.change(input, { target: { value: "30" } });
    expect(input.value).toBe("30");
    fireEvent.blur(input);
    expect((screen.getByTestId("cabinet-row-capacity-input") as HTMLInputElement).value).toBe("20");
    const reset = screen.getByTestId("cabinet-row-capacity-reset");
    expect(reset.getAttribute("aria-label")).toBe("恢复默认容量");
    expect(trailing?.contains(reset)).toBe(true);
    fireEvent.click(reset);
    expect((screen.getByTestId("cabinet-row-capacity-input") as HTMLInputElement).value).toBe("");
  });

  it("拖动竖隔板/横隔板与方向键都会提交新布局，且不低于最小比例", () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    const vertical = screen.getByRole("separator", { name: /竖隔板/ });
    fireEvent.pointerDown(vertical, { clientX: 100 });
    fireEvent.pointerMove(window, { clientX: 100_000 });
    fireEvent.pointerUp(window);
    expect(onChange).toHaveBeenCalled();
    const dragged = onChange.mock.calls.at(-1)?.[0] as CabinetSectionConfig[];
    expect(ratioSum(dragged)).toBeCloseTo(1, 9);
    expect(dragged[0]!.widthRatio).toBeCloseTo(0.9, 9);
    expect(dragged[1]!.widthRatio).toBeCloseTo(0.1, 9);
    expect(dragged.map((entry) => entry.id)).toEqual(["s1", "s2"]);

    const callsBefore = onChange.mock.calls.length;
    fireEvent.keyDown(vertical, { key: "ArrowRight" });
    expect(onChange.mock.calls.length).toBeGreaterThan(callsBefore);

    const horizontal = screen.getByRole("separator", { name: /第 1 层隔板/ });
    const beforeRows = onChange.mock.calls.length;
    fireEvent.keyDown(horizontal, { key: "ArrowDown" });
    expect(onChange.mock.calls.length).toBeGreaterThan(beforeRows);
    const resized = onChange.mock.calls.at(-1)?.[0] as CabinetSectionConfig[];
    expect(resized[0]!.rows.reduce((sum, row) => sum + row.heightRatio, 0)).toBeCloseTo(1, 9);
    expect(resized[0]!.rows.every((row) => row.heightRatio >= 0.08 - 1e-9)).toBe(true);
  });
});

describe("分区宽/层高数值输入", () => {
  it("渲染厘米直接输入字段：受控值、min/max、单位与范围提示", () => {
    render(<Harness widthCm={180} heightCm={220} />);
    const widthRoot = screen.getByTestId("cabinet-section-width-input");
    const widthInput = within(widthRoot).getByRole("spinbutton") as HTMLInputElement;
    expect(widthInput.value).toBe("90");
    expect(widthInput.getAttribute("aria-valuemin")).toBe("18");
    expect(widthInput.getAttribute("aria-valuemax")).toBe("162");
    expect(widthInput.getAttribute("aria-valuetext")).toBe("90 cm");
    const widthHint = document.getElementById(
      widthInput.getAttribute("aria-describedby") ?? "",
    );
    expect(widthHint?.textContent).toContain("范围 18–162 cm");
    const widthUnit = widthRoot.querySelector(".field-affix__suffix");
    expect(widthUnit?.textContent).toBe("cm");
    expect(widthUnit?.getAttribute("aria-hidden")).toBe("true");
    // 单位只存在于 NumberStepper 框内：夹具包装层不再并列外置 cm。
    expect(widthRoot.parentElement?.children).toHaveLength(1);
    expect(widthRoot.parentElement?.firstElementChild).toBe(widthRoot);

    const heightRoot = screen.getByTestId("cabinet-row-height-input");
    const heightInput = within(heightRoot).getByRole("spinbutton") as HTMLInputElement;
    expect(heightInput.value).toBe("110");
    const heightUnit = heightRoot.querySelector(".field-affix__suffix");
    expect(heightUnit?.textContent).toBe("cm");
    expect(heightRoot.parentElement?.children).toHaveLength(1);
    const heightHint = document.getElementById(
      heightInput.getAttribute("aria-describedby") ?? "",
    );
    expect(heightHint?.textContent).toContain("范围 18–202 cm");
    expect(screen.getByTestId("cabinet-sizing").textContent).toContain("cm");
  });

  it("修改分区宽/层高调用 onChange，比例和为 1 且保留既有 id", () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} widthCm={180} heightCm={220} />);
    const widthInput = stepperInput("cabinet-section-width-input");
    fireEvent.change(widthInput, { target: { value: "1" } });
    fireEvent.change(widthInput, { target: { value: "12" } });
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.change(widthInput, { target: { value: "120" } });
    expect(widthInput.value).toBe("120");
    const widthChanged = onChange.mock.calls.at(-1)?.[0] as CabinetSectionConfig[];
    expect(widthChanged[0]!.widthRatio).toBeCloseTo(120 / 180, 9);
    expect(widthChanged[1]!.widthRatio).toBeCloseTo(60 / 180, 9);
    expect(ratioSum(widthChanged)).toBeCloseTo(1, 9);
    expect(widthChanged.map((entry) => entry.id)).toEqual(["s1", "s2"]);
    expect(widthChanged[0]!.rows.map((row) => row.id)).toEqual(["r1", "r2"]);

    fireEvent.change(stepperInput("cabinet-row-height-input"), {
      target: { value: "132" },
    });
    const heightChanged = onChange.mock.calls.at(-1)?.[0] as CabinetSectionConfig[];
    expect(heightChanged[0]!.rows[0]!.heightRatio).toBeCloseTo(0.6, 9);
    expect(heightChanged[0]!.rows[1]!.heightRatio).toBeCloseTo(0.4, 9);
    expect(heightChanged[0]!.rows.map((row) => row.id)).toEqual(["r1", "r2"]);
  });

  it("输入越界时钳制到整数 min/max，直接输入不渲染步进按钮", () => {
    render(<Harness widthCm={180} heightCm={220} />);
    const widthInput = stepperInput("cabinet-section-width-input");
    fireEvent.focus(widthInput);
    fireEvent.change(widthInput, { target: { value: "999" } });
    expect(widthInput.value).toBe("999");
    expect(screen.queryByTestId("cabinet-section-width-input-increment")).toBeNull();
    fireEvent.blur(widthInput);
    expect(widthInput.value).toBe("162");
    fireEvent.focus(widthInput);
    fireEvent.change(widthInput, { target: { value: "1" } });
    expect(widthInput.value).toBe("1");
    fireEvent.blur(widthInput);
    expect(widthInput.value).toBe("18");
    expect(screen.queryByTestId("cabinet-section-width-input-decrement")).toBeNull();
  });

  it("只有一个分区或一层时输入禁用并说明不可编辑", () => {
    render(
      <Harness
        initial={[makeSection("s1", [makeRow({ id: "r1" })], 1)]}
        widthCm={180}
        heightCm={220}
      />,
    );
    const widthInput = stepperInput("cabinet-section-width-input");
    const heightInput = stepperInput("cabinet-row-height-input");
    expect(widthInput.disabled).toBe(true);
    expect(heightInput.disabled).toBe(true);
    const widthHint = document.getElementById(
      widthInput.getAttribute("aria-describedby") ?? "",
    );
    const heightHint = document.getElementById(
      heightInput.getAttribute("aria-describedby") ?? "",
    );
    expect(widthHint?.textContent).toContain("不可编辑");
    expect(heightHint?.textContent).toContain("不可编辑");
  });
});
