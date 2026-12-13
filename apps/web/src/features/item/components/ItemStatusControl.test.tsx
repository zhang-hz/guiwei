// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import type { ItemStatus, PatchItemRequest } from "@guiwei/shared";

import { createAppQueryClient } from "../../../data/query/query-client";
import { createMemoryDataSource } from "../../../data/datasource/memory-datasource";
import { DataSourceProvider } from "../../../data/datasource/context";
import { AppError } from "../../../data/http/app-error";
import { makeItemDTO } from "../test-fixtures";
import { ItemStatusControl } from "./ItemStatusControl";

beforeEach(() => {
  document.body.innerHTML = '<div class="app"></div>';
});

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

function renderControl(
  options: { status?: ItemStatus; canWrite?: boolean; online?: boolean; failStatus?: number } = {},
) {
  const item = makeItemDTO({ status: options.status ?? "stored" });
  const patch = vi.fn(async (_itemId: string, input: PatchItemRequest) => {
    if (options.failStatus) {
      throw new AppError({ code: "CONFLICT", status: options.failStatus, title: "版本冲突" });
    }
    return {
      data: {
        item: makeItemDTO({
          status: (input.status ?? "stored") as ItemStatus,
          version: item.version + 1,
        }),
      },
      etag: null,
      notModified: false as const,
      replayed: false,
    };
  });
  const dataSource = createMemoryDataSource({ items: { patch } });
  const queryClient = createAppQueryClient({ persistence: false });
  render(
    <QueryClientProvider client={queryClient}>
      <DataSourceProvider dataSource={dataSource}>
        <ItemStatusControl
          item={item}
          canWrite={options.canWrite ?? true}
          online={options.online ?? true}
        />
      </DataSourceProvider>
    </QueryClientProvider>,
  );
  return { patch, item };
}

describe("物品状态控件", () => {
  it("展示当前状态；只读成员入口禁用并解释", () => {
    renderControl({ canWrite: false });

    expect(screen.getByTestId("item-status-current").textContent).toBe("在库");
    expect((screen.getByTestId("item-status-open") as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByTestId("item-status-reason").textContent).toContain("只读");
  });

  it("终态与离线各自禁用并解释", () => {
    renderControl({ status: "discarded" });
    expect(screen.getByTestId("item-status-reason").textContent).toContain("终态");
    cleanup();

    renderControl({ online: false });
    expect(screen.getByTestId("item-status-reason").textContent).toContain("离线");
  });

  it("遗失需要二次确认，确认后带 If-Match 提交并给出成功反馈", async () => {
    const { patch } = renderControl();

    fireEvent.click(screen.getByTestId("item-status-open"));
    fireEvent.click(await screen.findByTestId("item-status-option-lost"));
    expect(screen.getByTestId("item-status-confirm").textContent).toContain("位置记录仍保留");

    fireEvent.click(screen.getByTestId("item-status-confirm-button"));
    await waitFor(() =>
      expect(patch).toHaveBeenCalledWith("item-1", { status: "lost" }, { ifMatch: 3 }),
    );
    await waitFor(() => expect(screen.getByTestId("item-status-feedback").textContent).toContain("遗失"));
  });

  it("找回（lost → stored）不需要二次确认，直接提交", async () => {
    const { patch } = renderControl({ status: "lost" });

    fireEvent.click(screen.getByTestId("item-status-open"));
    fireEvent.click(await screen.findByTestId("item-status-option-stored"));

    await waitFor(() =>
      expect(patch).toHaveBeenCalledWith("item-1", { status: "stored" }, { ifMatch: 3 }),
    );
  });

  it("409 冲突提示已重新加载，并关闭使用过期版本的弹层", async () => {
    renderControl({ failStatus: 409 });

    fireEvent.click(screen.getByTestId("item-status-open"));
    fireEvent.click(await screen.findByTestId("item-status-option-lost"));
    fireEvent.click(screen.getByTestId("item-status-confirm-button"));

    await waitFor(() => expect(screen.getByTestId("item-status-feedback").textContent).toContain("重新加载"));
    await waitFor(() => expect(screen.queryByTestId("item-status-confirm")).toBeNull());
  });
});
