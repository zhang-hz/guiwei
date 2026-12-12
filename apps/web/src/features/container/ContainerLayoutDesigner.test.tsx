// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";

import { ContainerLayoutDesigner } from "./ContainerLayoutDesigner";
import { containerLayoutPreset } from "./layout";
import type { ContainerCompartmentColumn } from "../../data/model";

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

function Harness({ onChange }: { onChange?: (next: ContainerCompartmentColumn[]) => void }) {
  const [columns, setColumns] = useState(() => containerLayoutPreset("two"));
  return (
    <ContainerLayoutDesigner
      columns={columns}
      onChange={(next) => {
        setColumns(next);
        onChange?.(next);
      }}
    />
  );
}

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);

describe("收纳盒内部隔板编辑器", () => {
  it("四种预设可切换，列宽/行高保持归一化", () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    for (const [label, count] of [
      ["单格", 1],
      ["两格", 2],
      ["不对称", 2],
      ["四格", 2],
    ] as const) {
      fireEvent.click(screen.getByText(label));
      const next = onChange.mock.calls.at(-1)?.[0] as ContainerCompartmentColumn[];
      expect(next).toHaveLength(count);
      expect(sum(next.map((column) => column.widthRatio))).toBeCloseTo(1, 6);
    }
  });

  it("加列上限 4、删当前列保底；加/删隔板更新行高", () => {
    render(<Harness />);
    const addColumn = screen.getByText("加一列").closest("button") as HTMLButtonElement;
    fireEvent.click(addColumn);
    fireEvent.click(addColumn);
    expect(addColumn.disabled).toBe(true);
    expect(screen.getAllByRole("button", { name: /第 \d+ 列第 \d+ 格/ })).toHaveLength(4);

    fireEvent.click(screen.getByText("删当前列"));
    expect(screen.getAllByRole("button", { name: /第 \d+ 列第 \d+ 格/ })).toHaveLength(3);

    const before = screen.getAllByRole("button", { name: /第 \d+ 列第 \d+ 格/ }).length;
    fireEvent.click(screen.getByText("加隔板"));
    expect(screen.getAllByRole("button", { name: /第 \d+ 列第 \d+ 格/ }).length).toBe(before + 1);
    fireEvent.click(screen.getByText("删隔板"));
    expect(screen.getAllByRole("button", { name: /第 \d+ 列第 \d+ 格/ }).length).toBe(before);
  });

  it("拖动竖隔板/横隔板提交归一化布局", () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    const vertical = screen.getByRole("separator", { name: "竖直隔板" });
    fireEvent.pointerDown(vertical, { clientX: 100 });
    fireEvent.pointerMove(window, { clientX: 130 });
    fireEvent.pointerUp(window);
    const afterWidth = onChange.mock.calls.at(-1)?.[0] as ContainerCompartmentColumn[];
    expect(sum(afterWidth.map((column) => column.widthRatio))).toBeCloseTo(1, 6);

    fireEvent.click(screen.getByText("四格"));
    const horizontal = screen.getAllByRole("separator", { name: "水平隔板" })[0]!;
    fireEvent.pointerDown(horizontal, { clientY: 100 });
    fireEvent.pointerMove(window, { clientY: 130 });
    fireEvent.pointerUp(window);
    const afterHeight = onChange.mock.calls.at(-1)?.[0] as ContainerCompartmentColumn[];
    for (const column of afterHeight) {
      expect(sum(column.rows.map((row) => row.heightRatio))).toBeCloseTo(1, 6);
    }
  });
});
