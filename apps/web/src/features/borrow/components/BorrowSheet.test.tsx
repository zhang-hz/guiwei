// @vitest-environment jsdom
/**
 * 借出登记 Sheet 的数量单位测试。
 *
 * 守边界：数量单位来自物品 `unit`（框内后缀且读屏可得），上限提示使用同一单位；
 * 提交给借出端点的仍是数字数量，单位不进入请求。
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { BorrowResponse, type BorrowRequest, type Member } from "@guiwei/shared";

import { SessionProvider } from "../../../app/providers/SessionProvider";
import { DataSourceProvider } from "../../../data/datasource/context";
import { createMemoryDataSource } from "../../../data/datasource/memory-datasource";
import { createAppQueryClient } from "../../../data/query/query-client";
import { makeItemDTO } from "../../item/test-fixtures";
import { BorrowSheet } from "./BorrowSheet";

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
  localStorage.clear();
  sessionStorage.clear();
});

const MEMBERS: Member[] = [
  {
    id: "member-1",
    userId: "user-1",
    displayName: "林太",
    nickname: null,
    role: "owner",
    aiEnabled: true,
    isSelf: true,
    joinedAt: "2026-01-01T00:00:00Z",
    initial: "林",
    color: "#bc6034",
  },
];

const ITEM = makeItemDTO({
  id: "item-borrow",
  name: "保鲜盒",
  quantity: 5,
  unit: "盒",
  status: "stored",
  deletedAt: null,
});

const BORROWED = BorrowResponse.parse({
  item: ITEM,
  borrowRecord: {
    id: "borrow-1",
    outAt: "2026-12-25T00:00:00Z",
    dueAt: null,
    borrowerMemberId: null,
    borrowerName: "邻居王阿姨",
  },
});

function renderSheet() {
  const borrow = vi.fn(async (_itemId: string, _input: BorrowRequest) => ({
    data: BORROWED,
    etag: null,
    replayed: false,
  }));
  const dataSource = createMemoryDataSource({
    items: { borrow: borrow as never },
    family: {
      listMembers: async () => ({
        data: { items: MEMBERS },
        etag: null,
        notModified: false,
      }),
    },
  });
  const queryClient = createAppQueryClient({
    persistence: false,
    overrides: { defaultOptions: { queries: { retry: false } } },
  });
  const app = document.createElement("div");
  app.className = "app";
  document.body.appendChild(app);
  const onClose = vi.fn();
  const onBorrowed = vi.fn();

  render(
    <QueryClientProvider client={queryClient}>
      <DataSourceProvider dataSource={dataSource}>
        <SessionProvider>
          <BorrowSheet
            open
            item={ITEM}
            online
            canWrite
            onClose={onClose}
            onBorrowed={onBorrowed}
          />
        </SessionProvider>
      </DataSourceProvider>
    </QueryClientProvider>,
    { container: app },
  );

  return { borrow, onClose, onBorrowed };
}

describe("借出登记 Sheet 数量单位", () => {
  it("数量单位在框内显示、读屏可得，提示随物品单位变化", async () => {
    renderSheet();
    await screen.findByTestId("borrow-sheet");

    const quantity = screen.getByTestId("borrow-quantity") as HTMLInputElement;
    const shell = quantity.closest(".field-affix");
    const suffix = shell?.querySelector(".field-affix__suffix");
    expect(shell).not.toBeNull();
    expect(suffix?.textContent).toBe("盒");
    expect(suffix?.getAttribute("aria-hidden")).toBeNull();
    expect(suffix?.id).toBeTruthy();
    expect(quantity.getAttribute("aria-describedby")).toBe(suffix?.id);
    expect(screen.getByLabelText("数量")).toBe(quantity);
    expect(screen.getByText("最多 5 盒")).toBeTruthy();
    expect(screen.queryByText("最多 5 件")).toBeNull();
  });

  it("提交请求仍只携带数字数量，不写入单位", async () => {
    const { borrow, onClose } = renderSheet();
    await screen.findByTestId("borrow-sheet");

    fireEvent.click(screen.getByTestId("borrow-mode-external"));
    fireEvent.change(screen.getByTestId("borrow-borrower-name"), {
      target: { value: "邻居王阿姨" },
    });
    fireEvent.change(screen.getByTestId("borrow-quantity"), { target: { value: "3" } });
    fireEvent.click(screen.getByTestId("borrow-submit"));

    await waitFor(() => expect(borrow).toHaveBeenCalledTimes(1));
    expect(borrow).toHaveBeenCalledWith("item-borrow", {
      borrowerName: "邻居王阿姨",
      quantity: 3,
    });
    expect(borrow.mock.calls[0]?.[1]).not.toHaveProperty("unit");
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });
});
