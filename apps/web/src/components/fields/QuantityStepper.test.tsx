import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

import { QuantityStepper } from "./QuantityStepper";

describe("共享 QuantityStepper", () => {
  it("非库存型渲染 stepper 与单位", () => {
    const html = renderToStaticMarkup(
      <QuantityStepper value={3} onChange={() => undefined} unit="个" testId="qty" />,
    );
    expect(html).toContain('data-testid="qty"');
    expect(html).toContain('data-testid="qty-control"');
    expect(html).toContain("个");
    expect(html).not.toContain("库存卡");
  });

  it("库存型只读并引导到库存卡调整", () => {
    const html = renderToStaticMarkup(
      <QuantityStepper value={5} onChange={() => undefined} trackInventory unit="瓶" testId="qty" />,
    );
    expect(html).toContain('data-readonly="1"');
    expect(html).toContain("库存卡调整");
    expect(html).not.toContain('data-testid="qty-control"');
  });
});
