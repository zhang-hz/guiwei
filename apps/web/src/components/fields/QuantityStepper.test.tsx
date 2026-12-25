// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { QuantityStepper } from "./QuantityStepper";

afterEach(cleanup);

describe("共享 QuantityStepper", () => {
  it("非库存型把单位放进 NumberStepper 框内，不再渲染行尾单位", () => {
    const { container } = render(
      <QuantityStepper value={3} onChange={() => undefined} unit="个" testId="qty" />,
    );
    const control = screen.getByTestId("qty-control");
    const input = within(control).getByRole("spinbutton");
    const suffixes = container.querySelectorAll(".field-affix__suffix");

    expect(screen.getByTestId("qty")).toBeTruthy();
    expect(input.getAttribute("aria-valuetext")).toBe("3 个");
    expect(suffixes).toHaveLength(1);
    const suffix = suffixes[0] ?? null;
    expect(suffix).toBeTruthy();
    expect(control.contains(suffix)).toBe(true);
    expect(suffix?.textContent).toBe("个");
  });

  it("库存型只读并引导到库存卡调整，单位保留在只读值里", () => {
    render(
      <QuantityStepper value={5} onChange={() => undefined} trackInventory unit="瓶" testId="qty" />,
    );
    const root = screen.getByTestId("qty");
    expect(root.getAttribute("data-readonly")).toBe("1");
    expect(root.textContent).toContain("5 瓶");
    expect(root.textContent).toContain("库存卡调整");
    expect(screen.queryByTestId("qty-control")).toBeNull();
  });
});
