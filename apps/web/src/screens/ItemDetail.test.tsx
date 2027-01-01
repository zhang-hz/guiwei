// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { HistoryResponse, LocationTreeResponse } from "@guiwei/shared";

import { createAppQueryClient } from "../data/query/query-client";
import { QK } from "../data/query/query-keys";
import { createMemoryDataSource } from "../data/datasource/memory-datasource";
import { DataSourceProvider } from "../data/datasource/context";
import { SessionProvider } from "../app/providers/SessionProvider";
import { ToastProvider } from "../app/providers/ToastProvider";
import { PlatformProvider } from "../platform/PlatformContext";
import { ItemDetailScreen } from "./ItemDetail";
import { makeHistoryEvent, makeItemDTO, makeModelRef, makePhoto } from "../features/item/test-fixtures";
import { HISTORY_EVENT_LABELS } from "../features/item/model";
import { modelEditInitialView } from "../features/item/components/ModelEditSheet";

vi.mock("../components/ItemPreview", () => ({
  ItemPreview: () => <span data-testid="item-preview">3D 预览</span>,
}));

const tree = LocationTreeResponse.parse({
  rooms: [
    {
      id: "room-1",
      name: "书房",
      sortOrder: 0,
      cabinets: [
        {
          id: "cab-1",
          name: "抽屉柜",
          template: "drawer_unit",
          structureRevision: 1,
          cells: [
            {
              key: "s0:r0:c0",
              kind: "drawer",
              x: 0,
              y: 0,
              w: 1,
              h: 1,
              capacity: { usedPoints: 1, capacityPoints: 4, over: 0, displayOnly: true },
              itemCount: 0,
              containerCount: 0,
              structureRevision: 1,
              label: "第 1 层",
              containers: [
                {
                  id: "box-parent",
                  name: "文件盒",
                  depth: 0,
                  itemCount: 1,
                  children: [{ id: "box-child", name: "分隔盒", depth: 1, itemCount: 1 }],
                },
              ],
            },
          ],
        },
      ],
    },
  ],
  inbox: { itemCount: 0, containerCount: 0 },
});

function renderDetail(options: {
  item?: ReturnType<typeof makeItemDTO>;
  history?: ReturnType<typeof HistoryResponse.parse>;
  entry?: string;
  state?: unknown;
  /** false = 不预置详情缓存，用于验证进入页面时的加载态。 */
  withData?: boolean;
} = {}) {
  const item = options.item ?? makeItemDTO();
  const history = options.history ?? HistoryResponse.parse({ items: [], nextCursor: null, hasMore: false });
  const queryClient = createAppQueryClient();
  if (options.withData !== false) {
    queryClient.setQueryData(QK.items.detail(item.id), { item });
  }
  queryClient.setQueryData(QK.locations.tree({ withContainers: true }), tree);
  queryClient.setQueryData([...QK.items.history(item.id), "infinite"], {
    pages: [history],
    pageParams: [null],
  });
  const dataSource = createMemoryDataSource({
    items: {
      get: async () => ({ data: { item }, etag: null, notModified: false }),
      history: async () => ({ data: history, etag: null, notModified: false }),
    },
    cabinets: {
      getLocationTree: async () => ({ data: tree, etag: null, notModified: false }),
    },
  });
  const entry = {
    pathname: options.entry ?? `/items/${item.id}`,
    state: options.state ?? null,
  };
  return renderToStaticMarkup(
    <MemoryRouter initialEntries={[entry]}>
      <QueryClientProvider client={queryClient}>
        <DataSourceProvider dataSource={dataSource}>
          <SessionProvider>
            <PlatformProvider kind="iphone">
              <ToastProvider>
                <Routes>
                  <Route path="/items/:itemId" element={<ItemDetailScreen />} />
                </Routes>
              </ToastProvider>
            </PlatformProvider>
          </SessionProvider>
        </DataSourceProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

/** 挂载可交互详情页：Sheet 通过 portal 挂载到 `.app`，需先准备宿主节点。 */
function mountDetail(item: ReturnType<typeof makeItemDTO>) {
  document.body.innerHTML = '<div class="app"></div>';
  const history = HistoryResponse.parse({ items: [], nextCursor: null, hasMore: false });
  const queryClient = createAppQueryClient();
  queryClient.setQueryData(QK.items.detail(item.id), { item });
  queryClient.setQueryData(QK.locations.tree({ withContainers: true }), tree);
  queryClient.setQueryData([...QK.items.history(item.id), "infinite"], {
    pages: [history],
    pageParams: [null],
  });
  const dataSource = createMemoryDataSource({
    items: {
      get: async () => ({ data: { item }, etag: null, notModified: false }),
      history: async () => ({ data: history, etag: null, notModified: false }),
    },
    cabinets: {
      getLocationTree: async () => ({ data: tree, etag: null, notModified: false }),
    },
  });
  return render(
    <MemoryRouter initialEntries={[{ pathname: `/items/${item.id}`, state: null }]}>
      <QueryClientProvider client={queryClient}>
        <DataSourceProvider dataSource={dataSource}>
          <SessionProvider>
            <PlatformProvider kind="iphone">
              <ToastProvider>
                <Routes>
                  <Route path="/items/:itemId" element={<ItemDetailScreen />} />
                </Routes>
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
  document.body.innerHTML = "";
});

describe("物品详情页", () => {
  it("进入详情的加载态只渲染静默骨架，不出现整页「正在加载」文案", () => {
    const html = renderDetail({ withData: false });

    expect(html).toContain('data-silent="1"');
    expect(html).toContain('aria-busy="true"');
    expect(html).not.toContain("正在加载物品");
    expect(html).not.toContain("内容马上就好");
    // 导航标题与返回入口保留，加载时不丢页面身份。
    expect(html).toContain('class="screen__nav-title">物品');
    expect(html).toContain('aria-label="返回"');
  });

  it("渲染标题、照片主媒体与模型摘要骨架", () => {
    const html = renderDetail();

    expect(html).toContain('data-testid="item-detail"');
    expect(html).toContain('data-testid="item-title"');
    expect(html).toContain("保温杯");
    expect(html).toContain('data-testid="item-location-text"');
    expect(html).toContain("书房 / 抽屉柜 / 第 1 层");
    // 主媒体槽：照片与 3D 共用同一位置，由共享分段控件切换；有照片时默认照片。
    expect(html).toContain('data-testid="item-media"');
    expect(html).toContain('data-testid="item-media-photo"');
    expect(html).toContain('data-testid="item-media-model"');
    expect(html).toContain('data-testid="item-photo-gallery"');
    expect(html).toContain('data-testid="item-photo-manage"');
    // 只有一张照片时不显示多余的缩略条。
    expect(html).not.toContain('data-testid="item-photo-strip"');
    expect(html).toContain("1 / 10 张");
    // 默认照片模式下不挂载 3D，避免两个媒体同时渲染。
    expect(html).not.toContain('data-testid="item-3d-preview"');
    expect(html).not.toContain('data-testid="item-model-media"');
    // 模型摘要只剩只读事实 + 绑定入口；不再内联预览、滑杆、色板与保存按钮。
    expect(html).toContain('data-testid="item-model-panel"');
    expect(html).toContain('data-testid="item-model-manage"');
    expect(html).toContain("绑定模型");
    expect(html).not.toContain('data-testid="item-model-controls"');
    expect(html).not.toContain('data-testid="item-model-save"');
    expect(html).not.toContain('class="model-swatch"');
    expect(html).not.toContain('data-testid="item-model-change"');
    // 主媒体是展示区：只读状态与媒体切换可留，使用/忽略推荐等设置动作不得混入。
    expect(html).not.toContain('data-testid="item-model-use-recommendation"');
    expect(html).not.toContain('data-testid="item-model-dismiss-recommendation"');
    expect(html).toContain('data-testid="item-more"');
    // 全屏唯一主操作是底部悬浮胶囊；操作组只保留「完整编辑」，不重复同一「编辑物品」。
    expect(html).toContain('data-testid="item-action-edit-dock"');
    expect(html).toContain('data-testid="item-action-edit-page"');
    expect(html).not.toContain('data-testid="item-action-edit"');
    expect(html).toContain('data-testid="item-core-info"');
    expect(html).toContain('data-testid="item-attributes"');
    // 历史默认折叠：分区摘要可达，正文不挂载（低频信息不占首屏）。
    expect(html).toContain('data-testid="item-history-section"');
    expect(html).toContain('data-open="0"');
    expect(html).not.toContain('data-testid="item-history"');
    expect(html).toContain('data-testid="item-status"');
    expect(html).toContain('data-testid="item-status-current"');
    expect(html).toContain('data-testid="item-placement"');
    expect(html).toContain('data-state="placed"');
    // 唯一主状态徽标在身份块；位置卡不再重复状态徽标。
    expect(html).toContain('data-testid="item-identity-status">已归位</span>');
    expect(html).not.toContain('data-testid="item-placement-status"');
    expect(html).toContain('data-testid="item-status-current">在库</span>');
    expect(html).toContain('data-testid="item-move-primary"');
    expect(html).toContain('data-testid="item-3d-link"');
    expect(html).toContain("focus=item-1");
    expect(html).toContain("cell=s0%3Ar0%3Ac0");
  });

  it("设置/管理区在展示内容之后：模型管理卡与操作组排在历史之后、危险操作之前", () => {
    const html = renderDetail();
    const history = html.indexOf('data-testid="item-history-section"');
    const management = html.indexOf('data-testid="item-management"');
    const modelSection = html.indexOf('data-testid="item-model-section"');
    const actions = html.indexOf('data-testid="item-actions-section"');
    const danger = html.indexOf('data-testid="item-danger-section"');

    expect(management).toBeGreaterThan(history);
    expect(modelSection).toBeGreaterThan(history);
    expect(actions).toBeGreaterThan(history);
    expect(danger).toBeGreaterThan(management);
    // 首屏展示区（身份/位置/状态）不含模型管理卡。
    expect(modelSection).toBeGreaterThan(html.indexOf('data-testid="item-status-section"'));
  });

  it("待归位物品显示「待归位」而不冒充「已归位」，生命周期仍是「在库」", () => {
    const item = makeItemDTO({ cellKey: null, containerId: null, roomId: "room-1" });
    const html = renderDetail({ item });

    expect(html).toContain('data-state="inbox"');
    expect(html).toContain('data-placement="inbox"');
    expect(html).toContain('data-testid="item-identity-status">待归位</span>');
    expect(html).toContain('data-testid="item-status-current">在库</span>');
    expect(html).toContain('data-testid="item-location-text">待归位</span>');
    expect(html).toContain("归位到格位或收纳盒");
    // 徽标 + 位置 + 主操作已经自解释：不再写「还没有放进格位…归位后才会显示」这类解释。
    expect(html).not.toContain("还没有放进格位或收纳盒");
    expect(html).not.toContain("归位后才会显示");
  });

  it("遗失优先显示生命周期状态，位置仍单独标为已归位", () => {
    const item = makeItemDTO({ status: "lost" });
    const html = renderDetail({ item });

    expect(html).toContain('data-testid="item-identity-status">遗失</span>');
    expect(html).toContain('data-placement="placed"');
    expect(html).toContain('data-testid="item-location-text">书房 / 抽屉柜 / 第 1 层</span>');
    // 位置结论不再附带「位置记录仍保留」这类解释句。
    expect(html).not.toContain("位置记录仍保留");
  });

  it("子盒内物品的位置文案包含父盒与子盒名称", () => {
    const item = makeItemDTO({ cellKey: "s0:r0:c0", containerId: "box-child" });
    const html = renderDetail({ item });

    expect(html).toContain(
      'data-testid="item-location-text">书房 / 抽屉柜 / 第 1 层 / 文件盒 / 分隔盒</span>',
    );
    expect(html).toContain('data-placement="placed"');
  });

  it("已归位页面不再解释已归位，也不出现开发文档语言", () => {
    const html = renderDetail();

    expect(html).toContain('data-testid="item-identity-status">已归位</span>');
    expect(html).not.toContain("已经放进格位或收纳盒");
    expect(html).not.toContain("容量只提示");
    expect(html).not.toContain("换位置会保留历史记录");
    expect(html).not.toContain("item-placement-caption");
    expect(html).not.toContain('class="item-placement__hint"');
  });

  it("首屏顺序：照片 → 标题 → 位置与归位主操作 → 物品状态 → 其余信息", () => {
    const html = renderDetail();
    const title = html.indexOf('data-testid="item-title"');
    const placement = html.indexOf('data-testid="item-placement"');
    const status = html.indexOf('data-testid="item-status"');
    const coreInfo = html.indexOf('data-testid="item-core-info"');

    expect(title).toBeGreaterThan(html.indexOf('data-testid="item-photo-gallery"'));
    expect(placement).toBeGreaterThan(title);
    expect(status).toBeGreaterThan(placement);
    expect(coreInfo).toBeGreaterThan(status);
  });

  it("库存型物品展示库存面板与库存流水区", () => {
    const item = makeItemDTO({
      inventory: {
        itemId: "item-1",
        total: 6,
        remaining: 3,
        unit: "件",
        lowThreshold: null,
        effectiveThreshold: 2,
        low: false,
        version: 1,
        updatedAt: "2026-01-01T00:00:00Z",
      },
    });
    const html = renderDetail({ item });

    expect(html).toContain('data-testid="inventory-panel"');
    expect(html).toContain('data-testid="inventory-history"');
  });

  it("无模型时模型摘要用「未绑定模型」，说明按默认外观展示", () => {
    const html = renderDetail();
    expect(html).toContain('data-status="none"');
    expect(html).toContain("未绑定模型");
    expect(html).not.toContain("系统占位模型");
    expect(html).toContain('data-testid="item-model-note"');
    expect(html).toContain("默认外观");
    // 绑定/生成/回退入口收进模型管理 Sheet，详情页静态结构里不渲染这些按钮。
    expect(html).not.toContain('data-testid="item-model-generate"');
    expect(html).not.toContain('data-testid="item-model-rollback"');
  });

  it("有模型时只展示只读摘要，编辑控件不进入详情页", () => {
    const item = makeItemDTO({
      model: makeModelRef({ overrides: { primaryColor: "#7D8F72", scale: 1.2, rotationY: 30 } }),
    });
    const history = HistoryResponse.parse({
      items: [
        makeHistoryEvent({ id: "e2", data: { modelId: "model-doc-1", revision: 2 } }),
        makeHistoryEvent({ id: "e1", data: { modelId: "model-doc-old", revision: 1 } }),
      ],
      nextCursor: null,
      hasMore: false,
    });
    const html = renderDetail({ item, history });

    expect(html).toContain('data-status="exact"');
    expect(html).toContain('data-testid="item-model-summary-source"');
    expect(html).toContain("系统模型");
    // 已绑定物品的入口保持「模型管理」。
    expect(html).toContain("模型管理");
    expect(html).toContain('data-testid="item-model-summary-color"');
    expect(html).toContain("#7D8F72");
    expect(html).toContain('data-testid="item-model-summary-scale"');
    expect(html).toContain("120%");
    expect(html).toContain('data-testid="item-model-summary-rotation"');
    expect(html).toContain("30°");
    expect(html).not.toContain('data-testid="item-model-controls"');
    // 绑定身份是精确内容摘要：向用户只显示短标签，不暴露接口字段名 revision，也没有历史版本号语义。
    expect(html).toContain("内容 22222222");
    expect(html).not.toContain("revision");
  });

  it("没有照片的物品主媒体默认展示 3D 模型", () => {
    const html = renderDetail({ item: makeItemDTO({ photos: [] }) });

    expect(html).toContain('data-testid="item-media"');
    expect(html).toContain('data-testid="item-3d-preview"');
    expect(html).toContain('data-testid="item-model-media"');
    expect(html).toContain('data-testid="item-3d-placeholder"');
    expect(html).not.toContain('data-testid="item-photo-gallery"');
  });

  it("历史里出现模型变更事件时：折叠摘要计数正确，事件类型有可读文案", () => {
    const history = HistoryResponse.parse({
      items: [
        makeHistoryEvent({ id: "e1", data: { modelId: "model-doc-1", revision: 1 } }),
      ],
      nextCursor: null,
      hasMore: false,
    });
    const html = renderDetail({ history });

    // 折叠态只显示分区摘要；事件正文在展开后才挂载（由 e2e 展开后断言行内容）。
    expect(html).toContain('data-testid="item-history-section"');
    expect(html).toContain("1 条记录");
    // 事件类型的中文摘要由共享映射提供，避免页面写死或暴露接口字段名。
    expect(HISTORY_EVENT_LABELS.model_changed).toBe("模型变更");
  });

  it("编辑页保存后回详情显示「已保存修改」提示", () => {
    const html = renderDetail({ state: { flash: "已保存修改" } });
    expect(html).toContain('data-testid="item-flash"');
    expect(html).toContain("已保存修改");
  });

  it("照片选择器保留主图角标与多张附图", () => {
    const item = makeItemDTO({
      photos: [
        makePhoto(),
        makePhoto({
          id: "photo-2",
          fileId: "file-2",
          sortOrder: 1,
          isPrimary: false,
          url: "https://example.test/photo-2.jpg",
          thumbUrl: "https://example.test/photo-2-thumb.jpg",
        }),
      ],
    });
    const html = renderDetail({ item });

    expect(html).toContain('data-testid="item-photo-thumb-photo-2"');
    expect(html).toContain("2 / 10 张");
    expect(html).toContain("主图");
  });

  it("照片编辑默认折叠：页面上只有管理入口，三个编辑动作收进 Sheet", () => {
    const html = renderDetail();

    expect(html).toContain('data-testid="item-photo-manage"');
    expect(html).toContain('aria-label="管理照片"');
    expect(html).not.toContain('data-testid="item-photo-set-primary"');
    expect(html).not.toContain('data-testid="item-photo-remove"');
    expect(html).not.toContain('data-testid="item-photo-retake"');
    expect(html).not.toContain('data-testid="item-photo-manage-sheet"');
  });

  it("拆分集合：数量单位在输入框内，副标题使用物品单位", async () => {
    mountDetail(makeItemDTO({ quantity: 3, unit: "袋" }));

    fireEvent.click(await screen.findByTestId("item-action-split"));

    const input = await screen.findByRole("spinbutton", { name: /拆出数量/u });
    const shell = input.closest(".field-affix");

    expect(input.getAttribute("id")).toBe("item-split-count");
    expect(input.getAttribute("class")).toBe("field-affix__input");
    expect(shell).not.toBeNull();
    expect(shell?.querySelector(".field-affix__suffix")?.textContent).toBe("袋");
    expect(input.getAttribute("aria-describedby")).toBe("item-split-count-unit");
    expect(document.getElementById("item-split-count-unit")?.textContent).toBe("袋");
    expect(screen.getByText("共 3 袋")).toBeTruthy();
  });

  it("拆分数量逐位输入、清空与越界失焦都保留中间态并按界限收敛", async () => {
    mountDetail(makeItemDTO({ quantity: 5, unit: "袋" }));
    fireEvent.click(await screen.findByTestId("item-action-split"));
    const input = (await screen.findByRole("spinbutton", {
      name: /拆出数量/u,
    })) as HTMLInputElement;

    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "" } });
    expect(input.value).toBe("");
    fireEvent.change(input, { target: { value: "4" } });
    expect(input.value).toBe("4");
    fireEvent.change(input, { target: { value: "9" } });
    expect(input.value).toBe("9");
    fireEvent.blur(input);
    expect(input.value).toBe("4");

    fireEvent.change(input, { target: { value: "0" } });
    expect(input.value).toBe("0");
    fireEvent.blur(input);
    expect(input.value).toBe("1");
  });
});

describe("模型管理 Sheet 默认视图", () => {
  it("未绑定物品默认显示绑定选择器，已绑定物品默认显示设置页", () => {
    expect(modelEditInitialView(false)).toBe("binding");
    expect(modelEditInitialView(true)).toBe("settings");
  });
});
