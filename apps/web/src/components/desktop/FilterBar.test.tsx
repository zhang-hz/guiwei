// @vitest-environment jsdom
/// <reference types="node" />
/**
 * FilterBar 测试：控件描边契约、生效筛选可移除 chips 与唯一清除入口。
 *
 * 断言口径来自 `docs/design/components.md` 与模型工作台设计：
 * - 搜索框/下拉描边消费 `--field-border`（对比度 ≥3:1），不再用分隔线色伪装输入框；
 * - 生效筛选以可移除 chip 展示，chips 从筛选维度当前值派生，也可由视图显式提供；
 * - 无生效筛选时「清除筛选」隐藏，全栏只有一个全量清除入口。
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import { FilterBar, type FilterBarActiveFilter, type FilterBarFilter } from "./FilterBar";

afterEach(cleanup);

/** 构造一个受控的房间筛选维度。 */
function roomFilter(value: string, onChange = vi.fn()): FilterBarFilter {
  return {
    id: "room",
    label: "房间",
    value,
    options: [
      { value: "", label: "全部房间" },
      { value: "room-bed", label: "次卧" },
    ],
    onChange,
  };
}

describe("FilterBar 生效筛选", () => {
  it("从筛选维度当前值派生可移除 chips，点击移除回到默认值", () => {
    const onChange = vi.fn();
    render(
      <FilterBar
        filters={[roomFilter("room-bed", onChange)]}
        onReset={() => undefined}
        resetDisabled={false}
      />,
    );

    const active = screen.getByTestId("admin-filter-active");
    expect(active.getAttribute("aria-label")).toBe("生效筛选");
    const chip = screen.getByTestId("admin-filter-active-room");
    expect(chip.textContent).toContain("房间：次卧");
    expect(chip.getAttribute("aria-label")).toBe("移除筛选：房间：次卧");

    fireEvent.click(chip);
    expect(onChange).toHaveBeenCalledWith("");
  });

  it("显式 activeFilters 覆盖自动派生，并回传自己的移除动作", () => {
    const onRemove = vi.fn();
    const activeFilters: FilterBarActiveFilter[] = [
      { id: "q", label: "搜索：台灯", onRemove },
    ];
    render(
      <FilterBar
        filters={[roomFilter("room-bed")]}
        activeFilters={activeFilters}
        onReset={() => undefined}
      />,
    );

    expect(screen.queryByTestId("admin-filter-active-room")).toBeNull();
    const chip = screen.getByTestId("admin-filter-active-q");
    fireEvent.click(chip);
    expect(onRemove).toHaveBeenCalledTimes(1);
  });

  it("无生效筛选时不渲染 chips 行", () => {
    render(
      <FilterBar filters={[roomFilter("")]} onReset={() => undefined} resetDisabled />,
    );

    expect(screen.queryByTestId("admin-filter-active")).toBeNull();
  });
});

describe("FilterBar 清除入口", () => {
  it("无筛选时隐藏「清除筛选」，只有一个全量清除入口", () => {
    render(
      <FilterBar filters={[roomFilter("")]} onReset={() => undefined} resetDisabled />,
    );

    expect(screen.queryByTestId("admin-filter-clear")).toBeNull();
  });

  it("存在生效筛选时显示唯一的「清除筛选」", () => {
    render(
      <FilterBar
        filters={[roomFilter("room-bed")]}
        onReset={() => undefined}
        resetDisabled={false}
      />,
    );

    expect(screen.getAllByTestId("admin-filter-clear")).toHaveLength(1);
    expect(screen.getByText("清除筛选")).toBeTruthy();
  });

  it("搜索词非空时显示清除入口（搜索也是生效条件）", () => {
    render(
      <FilterBar
        search={{ value: "台灯", onChange: () => undefined }}
        onReset={() => undefined}
        resetDisabled
      />,
    );

    expect(screen.getByTestId("admin-filter-clear")).toBeTruthy();
  });

  it("resetDisabled=false 视为存在筛选态（URL 深链筛选不再被隐藏）", () => {
    render(
      <FilterBar filters={[roomFilter("")]} onReset={() => undefined} resetDisabled={false} />,
    );

    expect(screen.getByTestId("admin-filter-clear")).toBeTruthy();
  });

  it("hasActiveFilters 显式覆盖推导结果", () => {
    render(
      <FilterBar
        filters={[roomFilter("room-bed")]}
        hasActiveFilters={false}
        onReset={() => undefined}
      />,
    );

    expect(screen.queryByTestId("admin-filter-clear")).toBeNull();
  });
});

describe("FilterBar 视觉契约", () => {
  it("搜索框与下拉描边消费 --field-border（≥3:1），hover 用 --field-border-hover", () => {
    const css = readFileSync(resolve(import.meta.dirname, "FilterBar.module.css"), "utf8");
    const fieldBorderUses = css.match(/inset 0 0 0 1px var\(--field-border\)/gu) ?? [];
    const fieldBorderHoverUses = css.match(/inset 0 0 0 1px var\(--field-border-hover\)/gu) ?? [];

    expect(fieldBorderUses).toHaveLength(2);
    expect(fieldBorderHoverUses).toHaveLength(2);
    // 控件边框不得再退回分隔线色（对比度不足），focus 环仍由 accent 承担。
    expect(css).not.toContain("inset 0 0 0 1px var(--separator)");
  });
});
