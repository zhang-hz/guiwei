// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import {
  ItemListResponse,
  LocationTreeResponse,
  type CreateItemRequest,
  type ItemDTO,
  type PatchItemRequest,
} from "@guiwei/shared";

import { createAppQueryClient } from "../../data/query/query-client";
import { QK } from "../../data/query/query-keys";
import { createMemoryDataSource, createSessionFixture } from "../../data/datasource/memory-datasource";
import { DataSourceProvider } from "../../data/datasource/context";
import type { ItemsApi } from "../../data/datasource/types";
import { SessionProvider } from "../../app/providers/SessionProvider";
import { ToastProvider } from "../../app/providers/ToastProvider";
import { PlatformProvider } from "../../platform/PlatformContext";
import { AddItemScreen } from "../../screens/AddItem";
import { makeItemDTO } from "./test-fixtures";

vi.mock("../../components/ItemPreview", () => ({
  ItemPreview: () => <span data-testid="item-preview">3D 预览</span>,
}));

const tree = LocationTreeResponse.parse({
  rooms: [],
  inbox: { itemCount: 0, containerCount: 0 },
});

const recent = ItemListResponse.parse({
  items: [],
  nextCursor: null,
  hasMore: false,
});

/** 会话来源：viewer 用于验证只读成员不渲染批次编辑区。 */
const viewerSource = { load: async () => createSessionFixture("viewer") };

/** 渲染添加页：预置位置树与最近物品，写操作由测试断言。 */
function renderAdd(options: {
  entry: string;
  item?: ItemDTO;
  create?: ItemsApi["create"];
  patch?: ItemsApi["patch"];
  viewer?: boolean;
}) {
  const queryClient = createAppQueryClient({ persistence: false });
  queryClient.setQueryData(QK.locations.tree({ withContainers: true }), tree);
  if (options.item) {
    queryClient.setQueryData(QK.items.detail(options.item.id), { item: options.item });
  }
  const dataSource = createMemoryDataSource({
    cabinets: {
      getLocationTree: async () => ({ data: tree, etag: null, notModified: false }),
    },
    items: {
      list: async () => ({ data: recent, etag: null, notModified: false }),
      get: async (itemId: string) => ({
        data: { item: options.item ?? makeItemDTO({ id: itemId }) },
        etag: null,
        notModified: false,
      }),
      ...(options.create ? { create: options.create } : {}),
      ...(options.patch ? { patch: options.patch } : {}),
    },
  });
  return render(
    <MemoryRouter initialEntries={[options.entry]}>
      <QueryClientProvider client={queryClient}>
        <DataSourceProvider dataSource={dataSource}>
          <SessionProvider source={options.viewer ? viewerSource : undefined}>
            <PlatformProvider kind="iphone">
              <ToastProvider>
                <AddItemScreen />
              </ToastProvider>
            </PlatformProvider>
          </SessionProvider>
        </DataSourceProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

afterEach(() => {
  cleanup();
});

describe("/add 批次提交链路", () => {
  it("新建时把批次与初始库存一起提交，成功后进入成功页", async () => {
    const inputs: CreateItemRequest[] = [];
    const create: ItemsApi["create"] = async (input) => {
      inputs.push(input);
      return {
        data: {
          item: makeItemDTO({
            id: "item-new",
            name: input.name,
            quantity: input.quantity,
            inventory: {
              itemId: "item-new",
              total: 1,
              remaining: 1,
              unit: "件",
              lowThreshold: null,
              effectiveThreshold: 0,
              low: false,
              version: 1,
              updatedAt: "2026-01-01T00:00:00Z",
            },
            lots: [
              {
                id: "lot-new",
                batchNo: "2026-11-A",
                expiresAt: "2026-12-01",
                quantity: 1,
                note: null,
                version: 1,
                createdAt: "2026-01-01T00:00:00Z",
                updatedAt: "2026-01-01T00:00:00Z",
              },
            ],
          }),
        },
        etag: null,
        replayed: false,
      };
    };

    renderAdd({ entry: "/add?stage=form", create });

    fireEvent.change(screen.getByTestId("add-name"), { target: { value: "咖啡豆" } });
    const quantityInput = screen.getByTestId("add-lot-quantity-0");
    const quantityShell = quantityInput.closest(".field-affix");
    expect(quantityShell?.querySelector(".field-affix__suffix")?.textContent).toBe("件");
    expect(quantityInput.getAttribute("aria-describedby")).toBe("add-lot-quantity-0-unit");
    fireEvent.change(screen.getByTestId("add-lot-batch-no-0"), {
      target: { value: "2026-11-A" },
    });
    fireEvent.change(screen.getByTestId("add-lot-expires-at-0"), {
      target: { value: "2026-12-01" },
    });
    fireEvent.click(screen.getByTestId("add-save"));

    await waitFor(() => expect(inputs).toHaveLength(1));
    const input = inputs[0]!;
    expect(input.lots).toEqual([
      { batchNo: "2026-11-A", expiresAt: "2026-12-01", quantity: 1, note: null },
    ]);
    expect(input.inventory).toEqual({ total: 1, unit: "件" });
    expect(input.quantity).toBe(1);
    await screen.findByText("已放入待归位");
  });

  it("改物品数量时默认批次数量跟随，提交时合计一致", async () => {
    const inputs: CreateItemRequest[] = [];
    const create: ItemsApi["create"] = async (input) => {
      inputs.push(input);
      return {
        data: { item: makeItemDTO({ id: "item-new", name: input.name }) },
        etag: null,
        replayed: false,
      };
    };

    renderAdd({ entry: "/add?stage=form", create });
    fireEvent.change(screen.getByTestId("add-name"), { target: { value: "咖啡豆" } });
    // 数量步进器：从 1 加到 3，默认批次行应随物品数量变化后再填写批次信息。
    fireEvent.click(screen.getByLabelText("增加数量"));
    fireEvent.click(screen.getByLabelText("增加数量"));
    fireEvent.change(screen.getByTestId("add-lot-batch-no-0"), { target: { value: "A" } });
    fireEvent.click(screen.getByTestId("add-save"));

    await waitFor(() => expect(inputs).toHaveLength(1));
    const input = inputs[0]!;
    expect(input.quantity).toBe(3);
    expect(input.lots).toEqual([{ batchNo: "A", expiresAt: null, quantity: 3, note: null }]);
    expect(input.inventory).toEqual({ total: 3, unit: "件" });
  });

  it("viewer 不渲染批次编辑区", async () => {
    renderAdd({ entry: "/add?stage=form", viewer: true });

    await screen.findByTestId("add-form");
    await waitFor(() => expect(screen.queryByTestId("add-lots")).toBeNull());
  });

  it("编辑模式只读展示批次，PATCH 不提交批次覆盖", async () => {
    const item = makeItemDTO({
      id: "item-1",
      inventory: {
        itemId: "item-1",
        total: 2,
        remaining: 2,
        unit: "件",
        lowThreshold: null,
        effectiveThreshold: 1,
        low: false,
        version: 2,
        updatedAt: "2026-01-01T00:00:00Z",
      },
      lots: [
        {
          id: "lot-1",
          batchNo: "2026-11-A",
          expiresAt: "2026-12-01",
          quantity: 2,
          note: null,
          version: 1,
          createdAt: "2026-01-01T00:00:00Z",
          updatedAt: "2026-01-01T00:00:00Z",
        },
      ],
    });
    const patches: { itemId: string; input: PatchItemRequest }[] = [];
    const patch: ItemsApi["patch"] = async (itemId, input) => {
      patches.push({ itemId, input });
      return {
        data: { item: makeItemDTO({ ...item, version: 4 }) },
        etag: null,
        replayed: false,
      };
    };

    renderAdd({ entry: "/add?edit=item-1", item, patch });
    await screen.findByTestId("add-lots-readonly");

    expect(screen.getByTestId("add-lots-readonly-row-0").textContent).toContain("2026-11-A");
    expect(screen.getByTestId("add-lots-readonly").textContent).toContain("合计 2 件");
    expect(screen.getByTestId("add-lots-readonly-hint").textContent).toContain(
      "批次在详情页库存卡调整",
    );
    expect(screen.getByTestId("add-quantity-locked")).toBeTruthy();
    expect(screen.queryByTestId("add-lots-add")).toBeNull();

    // 编辑态未修改时保存被禁用（操作区给出「没有需要保存的修改」原因）：先改一个字段再保存。
    fireEvent.change(screen.getByTestId("add-note"), { target: { value: "露营打包用" } });
    fireEvent.click(screen.getByTestId("add-save"));
    await waitFor(() => expect(patches).toHaveLength(1));

    const patchInput = patches[0]!.input;
    expect(patchInput.description).toBe("露营打包用");
    expect(patchInput).not.toHaveProperty("lots");
    expect(patchInput).not.toHaveProperty("inventory");
    expect(patchInput.quantity).toBeUndefined();
  });
});
