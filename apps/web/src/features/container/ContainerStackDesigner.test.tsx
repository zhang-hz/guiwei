// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import { ContainerStackDesigner } from "./ContainerStackDesigner";
import type { Container } from "../../data/model";

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

function box(id: string, name: string, layer: number, column: number, units = 1): Container {
  return {
    id,
    cabinetId: "cab-1",
    cellKey: "cab-1-s0:r0:c0",
    kind: "box",
    name,
    color: "#C9B6A0",
    placement: { layer, column, units },
  };
}

describe("收纳盒叠放视觉编辑器", () => {
  it("按层渲染盒子，空层给出拖入提示，新层始终存在", () => {
    render(
      <ContainerStackDesigner
        containers={[box("b1", "证件盒", 0, 0), box("b2", "杂物盒", 1, 0, 2)]}
        onChange={vi.fn()}
      />,
    );
    expect(screen.getAllByText("证件盒").length).toBe(1);
    expect(screen.getAllByText("杂物盒").length).toBe(1);
    expect(screen.getByText(/2 单位/)).toBeTruthy();
    expect(screen.getByText("拖到这里新开一层")).toBeTruthy();
  });

  it("拖右侧手柄调整占位宽度并按 1–4 收敛", () => {
    const onChange = vi.fn();
    render(<ContainerStackDesigner containers={[box("b1", "证件盒", 0, 0)]} onChange={onChange} />);
    const handle = screen.getByRole("separator", { name: "调整 证件盒 占位" });
    fireEvent.pointerDown(handle, { clientX: 0 });
    fireEvent.pointerMove(window, { clientX: 200 });
    fireEvent.pointerUp(window);
    const updates = onChange.mock.calls.at(-1)?.[0] as { id: string; placement: { units: number } }[];
    expect(updates[0]?.id).toBe("b1");
    expect(updates[0]?.placement.units).toBe(4);
  });

  it("拖动盒子到另一层会提交新的 layer/column", () => {
    const onChange = vi.fn();
    render(
      <ContainerStackDesigner
        containers={[box("b1", "证件盒", 0, 0), box("b2", "杂物盒", 0, 1)]}
        onChange={onChange}
      />,
    );
    const targetLayer = document.querySelector<HTMLElement>('[data-stack-layer="1"]')!;
    Object.defineProperty(targetLayer, "getBoundingClientRect", {
      value: () => ({ left: 0, width: 100, top: 0, height: 40, right: 100, bottom: 40 }),
    });
    const original = document.elementFromPoint;
    document.elementFromPoint = () => targetLayer;
    try {
      fireEvent.pointerDown(screen.getByText("证件盒"), { clientX: 10, clientY: 10 });
      fireEvent.pointerMove(window, { clientX: 60, clientY: 10 });
      fireEvent.pointerUp(window, { clientX: 60, clientY: 10 });
    } finally {
      document.elementFromPoint = original;
    }
    const updates = onChange.mock.calls.at(-1)?.[0] as {
      id: string;
      placement: { layer: number; column: number };
    }[];
    expect(updates[0]?.id).toBe("b1");
    expect(updates[0]?.placement.layer).toBe(1);
  });
});
