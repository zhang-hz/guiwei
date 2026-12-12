// @vitest-environment jsdom
/**
 * Segmented 测试：tablist 语义、键盘切换与宽度策略。
 *
 * 断言口径来自 `docs/design/components.md`：分段控件默认收在内容宽（`data-align="start"`），
 * 只有显式 `align="stretch"` 才占满容器；选中态只用 `aria-selected` 表达。
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import { Segmented } from "./Segmented";

afterEach(cleanup);

const OPTIONS = [
  { value: "catalog", label: "目录" },
  { value: "workbench", label: "工作台" },
] as const;

describe("Segmented", () => {
  it("默认 align=start：不把容器拉成整行空药丸", () => {
    render(
      <Segmented
        options={OPTIONS}
        value="catalog"
        onChange={() => undefined}
        ariaLabel="模型页签"
      />,
    );

    const tablist = screen.getByRole("tablist", { name: "模型页签" });
    expect(tablist.getAttribute("data-align")).toBe("start");
    expect(screen.getAllByRole("tab")).toHaveLength(2);
    expect(screen.getByRole("tab", { name: "目录" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByRole("tab", { name: "工作台" }).getAttribute("aria-selected")).toBe("false");
  });

  it("align=stretch 显式占满容器", () => {
    render(
      <Segmented
        options={OPTIONS}
        value="catalog"
        align="stretch"
        onChange={() => undefined}
        ariaLabel="视图切换"
      />,
    );

    expect(screen.getByRole("tablist").getAttribute("data-align")).toBe("stretch");
  });

  it("方向键在组内循环并切换选中值（自动激活）", () => {
    const onChange = vi.fn();
    render(
      <Segmented
        options={OPTIONS}
        value="catalog"
        onChange={onChange}
        ariaLabel="模型页签"
      />,
    );

    const tablist = screen.getByRole("tablist");
    fireEvent.keyDown(tablist, { key: "ArrowRight" });
    expect(onChange).toHaveBeenCalledWith("workbench");

    fireEvent.keyDown(tablist, { key: "End" });
    expect(onChange).toHaveBeenLastCalledWith("workbench");

    fireEvent.keyDown(tablist, { key: "Home" });
    expect(onChange).toHaveBeenLastCalledWith("catalog");
  });

  it("roving tabindex：只有当前项进入 Tab 序列", () => {
    render(
      <Segmented options={OPTIONS} value="workbench" onChange={() => undefined} ariaLabel="模型页签" />,
    );

    expect(screen.getByRole("tab", { name: "目录" }).getAttribute("tabindex")).toBe("-1");
    expect(screen.getByRole("tab", { name: "工作台" }).getAttribute("tabindex")).toBe("0");
  });
});
