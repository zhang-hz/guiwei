// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { ContainerDTO, type ContainerDTO as Container } from "@guiwei/shared";

import { DataSourceProvider } from "../../../data/datasource/context";
import { createMemoryDataSource } from "../../../data/datasource/memory-datasource";
import type { CabinetsApi, ContainersApi } from "../../../data/datasource/types";
import { createAppQueryClient } from "../../../data/query/query-client";
import ContainersView from "./ContainersView";

afterEach(cleanup);

/** 收纳盒夹具。 */
function container(overrides: Record<string, unknown> = {}): Container {
  return ContainerDTO.parse({
    id: "con-1",
    cabinetId: "cab-1",
    cabinetName: "次卧衣柜",
    cellKey: "cab-1-s0:r0:c0",
    cellLabel: "第 1 层 · 左",
    parentContainerId: null,
    kind: "box",
    name: "证件盒",
    color: null,
    capacity: { usedPoints: 3, capacityPoints: 4, over: 0, displayOnly: true },
    compartments: {},
    placement: { layer: 0, column: 0, units: 1 },
    depth: 0,
    version: 2,
    itemCount: 3,
    childCount: 0,
    deletedAt: null,
    ...overrides,
  });
}

/** 渲染收纳盒视图。 */
function renderView(containers: Container[]) {
  const dataSource = createMemoryDataSource({
    cabinets: {
      list: async () => ({
        data: {
          items: [
            {
              id: "cab-1",
              roomId: "room-bed",
              name: "次卧衣柜",
              template: "wardrobe",
              structure: {
                schema: "guiwei.cabinet/2",
                generatorVersion: 1,
                template: "wardrobe",
                dimsCm: { w: 180, h: 220, d: 60 },
                sections: [
                  {
                    id: "s1",
                    widthRatio: 1,
                    rows: [{ id: "r1", heightRatio: 1, kind: "shelf", slots: 1 }],
                  },
                ],
                doors: { type: "none", count: 1, handle: "edge" },
                material: { carcass: "cream", front: "cream", handle: "metal" },
                options: { showBackPanel: true, skirtingCm: 0 },
              },
              structureRevision: 1,
              generatorVersion: 1,
              version: 1,
              coverFileId: null,
              sortOrder: 0,
              note: null,
              deletedAt: null,
              createdAt: "2026-01-01T00:00:00Z",
              updatedAt: "2026-01-01T00:00:00Z",
            },
          ],
        },
        etag: null,
      }),
    } as unknown as Partial<CabinetsApi>,
    containers: {
      list: async () => ({ data: { items: containers }, etag: null }),
      remove: async () => ({ data: undefined, etag: null, replayed: false }),
    } as unknown as Partial<ContainersApi>,
  });
  // 测试注入内存数据源：关闭跨文件查询缓存恢复，避免其他用例的持久化查询快照串入。
  const queryClient = createAppQueryClient({ persistence: false });
  render(
    <QueryClientProvider client={queryClient}>
      <DataSourceProvider dataSource={dataSource}>
        <MemoryRouter initialEntries={["/admin/containers"]}>
          <ContainersView />
        </MemoryRouter>
      </DataSourceProvider>
    </QueryClientProvider>,
  );
}

describe("收纳盒视图", () => {
  it("渲染根锚点、容量只展示文案与行操作", async () => {
    renderView([container()]);

    expect(screen.getByTestId("admin-view-containers")).toBeTruthy();
    const row = await screen.findByTestId("admin-row-con-1");
    expect(row.textContent).toContain("证件盒");
    expect(row.textContent).toContain("3/4 件位");
    expect(screen.getByTestId("admin-filter-count").textContent).toContain("共 1 个收纳盒");
  });

  it("点击行先打开 Inspector（含容量/坐标/动作），不直接弹布局对话框", async () => {
    renderView([container()]);

    const row = await screen.findByTestId("admin-row-con-1");
    fireEvent.click(row);

    const inspector = await screen.findByTestId("admin-inspector");
    expect(inspector.textContent).toContain("证件盒");
    expect(screen.getByTestId("admin-inspector-capacity").textContent).toContain("3/4 件位");
    expect(screen.getByTestId("admin-inspector-capacity").textContent).toContain("编辑收纳盒");
    expect(screen.getByTestId("admin-inspector-placement").textContent).toContain("第 1 层");
    expect(screen.getByTestId("admin-inspector-action-edit")).toBeTruthy();
    expect(screen.getByTestId("admin-inspector-action-stack")).toBeTruthy();
    expect(screen.getByTestId("admin-inspector-action-move")).toBeTruthy();
    expect(screen.getByTestId("admin-inspector-action-delete")).toBeTruthy();
    expect(screen.getByTestId("admin-inspector-action-3d")).toBeTruthy();
    expect(screen.queryByTestId("admin-container-layout-dialog")).toBeNull();
  });

  it("点「编辑」打开编辑收纳盒对话框并预填当前字段", async () => {
    renderView([container()]);

    fireEvent.click(await screen.findByTestId("admin-container-edit-con-1"));
    const dialog = await screen.findByTestId("admin-container-edit-dialog");
    expect(
      (within(dialog).getByTestId("admin-edit-container-name") as HTMLInputElement).value,
    ).toBe("证件盒");
  });

  it("子盒行提供编辑入口但不提供叠放入口", async () => {
    renderView([container({ parentContainerId: "con-parent", depth: 1 })]);

    const row = await screen.findByTestId("admin-row-con-1");
    expect(within(row).getByTestId("admin-container-edit-con-1")).toBeTruthy();
    expect(within(row).queryByTestId("admin-container-stack-con-1")).toBeNull();
  });

  it("点「叠放」打开叠放布局对话框（只编辑叠放坐标，不含隔板编辑器）", async () => {
    renderView([container()]);

    fireEvent.click(await screen.findByTestId("admin-container-stack-con-1"));
    expect(await screen.findByTestId("admin-container-layout-dialog")).toBeTruthy();
    expect(screen.queryByTestId("admin-container-layout-tab-inner")).toBeNull();
    expect(screen.queryByTestId("admin-container-layout-tab-stack")).toBeNull();
    expect(screen.queryByRole("button", { name: "加一列" })).toBeNull();
    expect(screen.getByTestId("admin-container-layer")).toBeTruthy();
  });

  it("叠放布局对话框的坐标保留草稿，失焦后收敛到整数范围", async () => {
    renderView([container()]);
    fireEvent.click(await screen.findByTestId("admin-container-stack-con-1"));
    await screen.findByTestId("admin-container-layout-dialog");

    const layer = screen.getByTestId("admin-container-layer") as HTMLInputElement;
    fireEvent.focus(layer);
    fireEvent.change(layer, { target: { value: "" } });
    expect(layer.value).toBe("");
    fireEvent.change(layer, { target: { value: "12" } });
    expect(layer.value).toBe("12");
    fireEvent.blur(layer);
    expect(layer.value).toBe("12");

    const units = screen.getByTestId("admin-container-units") as HTMLInputElement;
    fireEvent.focus(units);
    fireEvent.change(units, { target: { value: "9" } });
    expect(units.value).toBe("9");
    fireEvent.blur(units);
    expect(units.value).toBe("4");
  });

  it("点「删除」打开策略选择对话框，默认上移父级", async () => {
    renderView([container()]);

    fireEvent.click(await screen.findByTestId("admin-container-delete-con-1"));
    const dialog = await screen.findByTestId("admin-container-delete-dialog");
    expect(dialog.textContent).toContain("内容物去向");
    expect(dialog.textContent).toContain("上移到所在格位/父级");
    const radios = screen.getAllByRole("radio") as HTMLInputElement[];
    expect(radios).toHaveLength(2);
    expect(radios[0]?.checked).toBe(true);
  });

  it("子盒删除对话框说明盒内物品回到父盒", async () => {
    renderView([container({ id: "con-child", name: "子盒", parentContainerId: "parent-1" })]);

    fireEvent.click(await screen.findByTestId("admin-container-delete-con-child"));
    const dialog = await screen.findByTestId("admin-container-delete-dialog");
    expect(dialog.textContent).toContain("回到父盒");
    expect(dialog.textContent).toContain("盒内物品回到父盒");
    expect(dialog.textContent).not.toContain("所在格位/父级");
    expect(dialog.textContent).not.toContain("当前格位");
    expect(screen.getByTestId("admin-dialog").textContent).toContain("30 天");
  });

  it("子盒删除成功提示说明内容物已回到父盒", async () => {
    renderView([container({ id: "con-child", name: "子盒", parentContainerId: "parent-1" })]);

    fireEvent.click(await screen.findByTestId("admin-container-delete-con-child"));
    await screen.findByTestId("admin-container-delete-dialog");
    fireEvent.click(screen.getByTestId("admin-container-delete-confirm"));
    expect((await screen.findByTestId("admin-feedback")).textContent).toContain(
      "内容物已回到父盒",
    );
  });

  it("页头「新建收纳盒」主按钮打开新建对话框", async () => {
    renderView([]);

    fireEvent.click(await screen.findByTestId("admin-containers-create"));
    expect(await screen.findByTestId("admin-new-container-form")).toBeTruthy();
    expect(screen.getByTestId("admin-new-container-cabinet")).toBeTruthy();
  });

  it("空态 CTA 打开同一个新建对话框", async () => {
    renderView([]);

    fireEvent.click(await screen.findByTestId("admin-containers-create-empty"));
    expect(await screen.findByTestId("admin-new-container-form")).toBeTruthy();
  });
});
