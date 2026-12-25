// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";

import { createMemoryDataSource } from "../../../data/datasource/memory-datasource";
import { DataSourceProvider } from "../../../data/datasource/context";
import { createAppQueryClient } from "../../../data/query/query-client";
import { NewItemDialog } from "./NewItemDialog";

beforeEach(() => {
  document.body.innerHTML = '<div data-admin-console></div>';
});

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

function renderDialog() {
  render(
    <QueryClientProvider client={createAppQueryClient({ persistence: false })}>
      <DataSourceProvider dataSource={createMemoryDataSource({})}>
        <NewItemDialog open online onClose={vi.fn()} onCreated={vi.fn()} />
      </DataSourceProvider>
    </QueryClientProvider>,
  );
}

describe("管理台新建物品数量单位", () => {
  it("数量输入框内显示当前单位并保留 testid 与范围提示", () => {
    renderDialog();

    const input = screen.getByTestId("admin-item-create-quantity");
    const shell = input.closest(".field-affix");

    expect(shell).not.toBeNull();
    expect(input.getAttribute("class")).toBe("field-affix__input");
    expect(shell?.querySelectorAll("input")).toHaveLength(1);
    expect(shell?.querySelector(".field-affix__suffix")?.textContent).toBe("件");
    expect(input.getAttribute("aria-describedby")).toBe("adm-new-item-quantity-unit");
    expect(document.getElementById("adm-new-item-quantity-unit")?.textContent).toBe("件");
    expect(input.getAttribute("min")).toBe("1");
    expect(input.getAttribute("max")).toBe("9999");
    expect(screen.getByText("1–9999 的整数")).toBeTruthy();
  });

  it("修改单位后数量框内后缀跟随", () => {
    renderDialog();

    fireEvent.change(screen.getByTestId("admin-item-create-unit"), { target: { value: "袋" } });

    expect(document.getElementById("adm-new-item-quantity-unit")?.textContent).toBe("袋");
  });
});
