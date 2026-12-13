// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";

import { CabinetLayoutDesigner } from "./CabinetLayoutDesigner";
import type { CabinetSectionConfig } from "./model";

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

function sections(): CabinetSectionConfig[] {
  return [
    {
      id: "s1",
      widthRatio: 0.5,
      rows: [
        { kind: "shelf", slots: 2, heightRatio: 0.5 },
        { kind: "drawer", slots: 1, heightRatio: 0.5 },
      ],
    },
    {
      id: "s2",
      widthRatio: 0.5,
      rows: [{ kind: "shelf", slots: 3, heightRatio: 1 }],
    },
  ];
}

function Harness({ onChange }: { onChange?: (next: CabinetSectionConfig[]) => void }) {
  const [value, setValue] = useState(sections);
  return (
    <CabinetLayoutDesigner
      sections={value}
      onChange={(next) => {
        setValue(next);
        onChange?.(next);
      }}
    />
  );
}

describe("柜体结构视觉编辑器", () => {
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

  it("分区添加上限 6、可删除当前分区；每列层结构独立", () => {
    render(<Harness />);
    const add = screen.getByTestId("cabinet-add-section") as HTMLButtonElement;
    for (let index = 0; index < 4; index += 1) fireEvent.click(add);
    expect(add.disabled).toBe(true);
    expect(screen.getAllByTestId(/cabinet-section-tab-/)).toHaveLength(6);
    fireEvent.click(screen.getByTestId("cabinet-remove-section"));
    expect(screen.getAllByTestId(/cabinet-section-tab-/)).toHaveLength(5);
  });

  it("选中层可改类型、增删隔板；格位数上限为共享契约的 4", () => {
    render(<Harness />);
    fireEvent.click(screen.getByTestId("cabinet-row-1-0"));
    fireEvent.click(screen.getByTestId("cabinet-kind-drawer"));
    expect(screen.getByTestId("cabinet-row-1-0").textContent).toContain("抽屉");

    fireEvent.click(screen.getByTestId("cabinet-row-0-0"));
    fireEvent.click(screen.getByTestId("cabinet-slots-plus"));
    fireEvent.click(screen.getByTestId("cabinet-slots-plus"));
    expect(screen.getByTestId("cabinet-row-0-0").textContent).toContain("4 格");
    fireEvent.click(screen.getByTestId("cabinet-slots-plus"));
    expect(screen.getByTestId("cabinet-row-0-0").textContent).toContain("4 格");

    const before = screen.getAllByRole("button", { name: /第 \d+ 层/ }).length;
    fireEvent.click(screen.getByTestId("cabinet-add-shelf"));
    expect(screen.getAllByRole("button", { name: /第 \d+ 层/ }).length).toBe(before + 1);
    fireEvent.click(screen.getByTestId("cabinet-remove-shelf"));
    expect(screen.getAllByRole("button", { name: /第 \d+ 层/ }).length).toBe(before);
  });

  it("行容量覆盖可编辑、上限 20、可恢复默认", () => {
    render(<Harness />);
    fireEvent.click(screen.getByTestId("cabinet-row-0-0"));
    const input = screen.getByTestId("cabinet-row-capacity-input") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "30" } });
    expect((screen.getByTestId("cabinet-row-capacity-input") as HTMLInputElement).value).toBe("20");
    fireEvent.click(screen.getByTestId("cabinet-row-capacity-reset"));
    expect((screen.getByTestId("cabinet-row-capacity-input") as HTMLInputElement).value).toBe("");
  });

  it("拖动竖隔板/横隔板与方向键都会提交新布局", () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    const vertical = screen.getByRole("separator", { name: /竖隔板/ });
    fireEvent.pointerDown(vertical, { clientX: 100 });
    fireEvent.pointerMove(window, { clientX: 140 });
    fireEvent.pointerUp(window);
    expect(onChange).toHaveBeenCalled();

    const callsBefore = onChange.mock.calls.length;
    fireEvent.keyDown(vertical, { key: "ArrowRight" });
    expect(onChange.mock.calls.length).toBeGreaterThan(callsBefore);

    const horizontal = screen.getByRole("separator", { name: /第 1 层隔板/ });
    const beforeRows = onChange.mock.calls.length;
    fireEvent.keyDown(horizontal, { key: "ArrowDown" });
    expect(onChange.mock.calls.length).toBeGreaterThan(beforeRows);
  });
});
