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
import { createMemoryDataSource } from "../../data/datasource/memory-datasource";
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

/** 渲染添加/编辑页；写操作由测试断言，位置树/最近物品预置缓存。 */
function renderAdd(options: {
  entry: string;
  item?: ItemDTO;
  create?: ItemsApi["create"];
  patch?: ItemsApi["patch"];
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
          <SessionProvider>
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

describe("/add 手动扩展字段提交链路", () => {
  it("不依赖 AI：手动填写厂家/型号/价格/条码/尺寸/规格并提交", async () => {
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

    fireEvent.change(screen.getByTestId("add-name"), { target: { value: "抽纸" } });
    fireEvent.change(screen.getByTestId("add-brand"), { target: { value: "清风" } });
    fireEvent.change(screen.getByTestId("add-manufacturer"), { target: { value: "清风纸业" } });
    fireEvent.change(screen.getByTestId("add-model-name"), { target: { value: "3 层 100 抽" } });
    fireEvent.change(screen.getByTestId("add-price"), { target: { value: "29.90" } });
    fireEvent.change(screen.getByTestId("add-barcode"), {
      target: { value: "6901234567890" },
    });
    fireEvent.change(screen.getByTestId("add-size-0"), { target: { value: "20" } });
    fireEvent.change(screen.getByTestId("add-size-1"), { target: { value: "10" } });
    fireEvent.change(screen.getByTestId("add-size-2"), { target: { value: "5" } });
    fireEvent.click(screen.getByTestId("add-spec-add"));
    fireEvent.change(screen.getByTestId("add-spec-label-0"), { target: { value: "层数" } });
    fireEvent.change(screen.getByTestId("add-spec-value-0"), { target: { value: "3" } });
    fireEvent.click(screen.getByTestId("add-save"));

    await waitFor(() => expect(inputs).toHaveLength(1));
    const input = inputs[0]!;
    expect(input.brand).toBe("清风");
    expect(input.manufacturer).toBe("清风纸业");
    expect(input.modelName).toBe("3 层 100 抽");
    expect(input.purchasePriceCents).toBe(2990);
    expect(input.currency).toBe("CNY");
    expect(input.barcode).toBe("6901234567890");
    expect(input.dimensionsCm).toEqual({ w: 20, h: 10, d: 5 });
    expect(input.specs).toContainEqual({ label: "层数", value: "3" });
  });

  it("非法价格/条码/半填尺寸被表单校验拦截，不发起创建", async () => {
    const create = vi.fn(async (_input: CreateItemRequest) => ({
      data: { item: makeItemDTO({ id: "item-new" }) },
      etag: null,
      replayed: false,
    }));

    renderAdd({ entry: "/add?stage=form", create });

    fireEvent.change(screen.getByTestId("add-name"), { target: { value: "抽纸" } });
    fireEvent.change(screen.getByTestId("add-price"), { target: { value: "-1" } });
    fireEvent.change(screen.getByTestId("add-barcode"), { target: { value: "123" } });
    fireEvent.change(screen.getByTestId("add-size-0"), { target: { value: "20" } });
    fireEvent.click(screen.getByTestId("add-save"));

    // 校验失败文案与操作区禁用原因同源：「N 项需要修改：字段」，不再用通用句。
    await screen.findByText("3 项需要修改：价格、条码、尺寸");
    expect(create).not.toHaveBeenCalled();
    expect(screen.getByText("价格需为不小于 0 的数字，最多两位小数")).toBeTruthy();
    expect(screen.getByText("条码应为 8、12、13 或 14 位数字")).toBeTruthy();
    expect(screen.getByText("请填写完整的尺寸（长、宽、高）")).toBeTruthy();
  });

  it("编辑模式回填并 PATCH 修改厂家/型号/价格", async () => {
    const item = makeItemDTO({
      id: "item-1",
      brand: "清风",
      manufacturer: "清风纸业",
      modelName: "3 层 100 抽",
      purchasePriceCents: 2990,
      currency: "CNY",
    });
    const patches: PatchItemRequest[] = [];
    const patch: ItemsApi["patch"] = async (_itemId, input) => {
      patches.push(input);
      return {
        data: { item: makeItemDTO({ ...item, version: 4 }) },
        etag: null,
        replayed: false,
      };
    };

    renderAdd({ entry: "/add?edit=item-1", item, patch });
    await screen.findByTestId("add-form");

    expect((screen.getByTestId("add-manufacturer") as HTMLInputElement).value).toBe("清风纸业");
    expect((screen.getByTestId("add-model-name") as HTMLInputElement).value).toBe("3 层 100 抽");
    expect((screen.getByTestId("add-price") as HTMLInputElement).value).toBe("29.90");

    fireEvent.change(screen.getByTestId("add-manufacturer"), { target: { value: "维达" } });
    fireEvent.change(screen.getByTestId("add-price"), { target: { value: "39.9" } });
    fireEvent.click(screen.getByTestId("add-save"));

    await waitFor(() => expect(patches).toHaveLength(1));
    expect(patches[0]!.manufacturer).toBe("维达");
    expect(patches[0]!.purchasePriceCents).toBe(3990);
    expect(patches[0]!.currency).toBe("CNY");
  });
});
