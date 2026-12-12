// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import type { CabinetScreenState } from "../useCabinetScreenState";
import { ItemGroupSheet } from "./ItemGroupSheet";

beforeEach(() => {
  document.body.innerHTML = '<div class="app"></div>';
});

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

function Harness({ canWrite = true }: { canWrite?: boolean } = {}) {
  const split = vi.fn(async () => 3);
  const state = {
    navigate: vi.fn(),
    canWrite,
    splitCollectionItem: split,
    splitPending: false,
    collectionItemVersion: 2,
    collectionItemId: "item-1",
    setCollectionItemId: vi.fn(),
    collectionItem: {
      id: "item-1",
      name: "电池",
      category: "数码",
      quantity: 3,
      unit: "节",
    },
  } as unknown as CabinetScreenState;
  render(<ItemGroupSheet state={state} />);
  return state;
}

describe("物品集合 Sheet", () => {
  it("逐件列出集合内容，拆分与进入详情可用", () => {
    const state = Harness();
    const sheet = screen.getByTestId("item-group-sheet");
    expect(sheet.textContent).toContain("电池 · 第 3 件");
    fireEvent.click(screen.getByText("拆分为独立物品"));
    expect(state.splitCollectionItem).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByText("进入物品详情"));
    expect(state.navigate).toHaveBeenCalledWith("/items/item-1");
  });

  it("只读成员可以查看，拆分按钮禁用并解释", () => {
    Harness({ canWrite: false });
    expect((screen.getByText("拆分为独立物品").closest("button") as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect(screen.getByText(/拆分为独立物品需要编辑权限/)).toBeTruthy();
  });
});
