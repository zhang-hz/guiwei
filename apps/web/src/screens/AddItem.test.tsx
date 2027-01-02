import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { ItemListResponse, LocationTreeResponse } from "@guiwei/shared";
import type { CatalogProduct, ItemDTO } from "@guiwei/shared";

import { createAppQueryClient } from "../data/query/query-client";
import { QK } from "../data/query/query-keys";
import { createMemoryDataSource } from "../data/datasource/memory-datasource";
import { DataSourceProvider } from "../data/datasource/context";
import { SessionProvider } from "../app/providers/SessionProvider";
import { PlatformProvider } from "../platform/PlatformContext";
import { AddItemScreen } from "./AddItem";
import { makeItemDTO } from "../features/item/test-fixtures";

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
              containerCount: 1,
              structureRevision: 1,
              label: "第 1 层",
              containers: [
                {
                  id: "cont-1",
                  name: "零件盒",
                  depth: 0,
                  itemCount: 0,
                  children: [{ id: "cont-child", name: "分隔格", depth: 1, itemCount: 0 }],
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

const recent = ItemListResponse.parse({
  items: [],
  nextCursor: null,
  hasMore: false,
});

/** 扫码交接的商品夹具：名称/品牌/厂家齐全，验证目录预填不依赖请求。 */
function catalogProduct(): CatalogProduct {
  return {
    id: "product-1",
    scope: "system",
    name: "山力士露营头灯",
    brand: "山力士",
    manufacturer: "山力士照明有限公司",
    description: "户外头灯",
    category: "户外 / 照明",
    specs: [{ label: "亮度", value: "400lm" }],
    packaging: null,
    color: "#C9805C",
    sizeCm: [6, 5, 3],
    suggestedStock: 2,
    suggestedPlace: "次卧衣柜",
    tags: ["户外"],
    barcodes: ["6901028089296"],
    status: "active",
    mergedIntoId: null,
    version: 1,
  };
}

/** 组件测试：预置位置树与内存 DataSource，不启动后端。 */
function renderAdd(
  entry: string | { pathname: string; search?: string; state?: unknown },
  options: { item?: ItemDTO } = {},
) {
  const queryClient = createAppQueryClient();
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
    },
  });
  return renderToStaticMarkup(
    <MemoryRouter initialEntries={[entry as never]}>
      <QueryClientProvider client={queryClient}>
        <DataSourceProvider dataSource={dataSource}>
          <SessionProvider>
            <PlatformProvider kind="iphone">
              <AddItemScreen />
            </PlatformProvider>
          </SessionProvider>
        </DataSourceProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

describe("添加物品页", () => {
  it("入口阶段保留拍照、相册、扫码与手动填写四个入口", () => {
    const html = renderAdd("/add");

    expect(html).toContain("拍一张照片");
    expect(html).toContain("从相册选择");
    expect(html).toContain("扫商品条码");
    expect(html).toContain("手动填写");
    expect(html).toContain('data-testid="add-ai-status"');
  });

  it("新建表单底部是明确卡片操作区：无阶段回退、保存归位", () => {
    const html = renderAdd("/add?stage=form&cell=s0:r0:c0");

    expect(html).toContain('data-testid="add-save-dock"');
    expect(html).not.toContain("add-save-dock-surface");
    expect(html).toContain('data-testid="add-save-bar"');
    expect(html).toContain("保存并归位");
    // 新建物品不是分步流程：不再出现「返回上一步」，导航返回仍由脚手架提供。
    expect(html).not.toContain("返回上一步");
    expect(html).not.toContain('data-testid="add-cancel"');
    // 正常未填写/未修改状态不再常驻小字；只有真正 blocking 原因才显示。
    expect(html).not.toContain("还没有填写内容");
    expect(html).not.toContain("有未保存的修改");
    expect(html).not.toContain('data-testid="add-form-feedback"');
  });

  it("表单分组卡片化，并显示可选模型选择行", () => {
    const html = renderAdd("/add?stage=form&cell=s0:r0:c0");

    expect(html).toContain('data-testid="add-form-groups"');
    expect(html).toContain('data-testid="add-model-section"');
    expect(html).toContain('data-testid="add-model-row"');
    expect(html).toContain('data-testid="add-model-empty"');
    expect(html).toContain('data-testid="add-model-select"');
    expect(html).toContain("未选择");
    expect(html).toContain("保存后，物品详情会显示这个模型的 3D 外观；之后可随时更换。");
    expect(html).not.toContain('data-testid="add-model-bind"');
  });

  it("从格位参数进入表单时展示位置树中的可读路径", () => {
    const html = renderAdd("/add?stage=form&cell=s0:r0:c0");

    expect(html).toContain("保存并归位");
    expect(html).toContain("物品名称");
    expect(html).toContain("书房 / 抽屉柜 / 第 1 层");
    expect(html).toContain("手动填写");
  });

  it("从收纳盒参数进入表单时路径包含收纳盒", () => {
    const html = renderAdd("/add?stage=form&container=cont-1");

    expect(html).toContain("书房 / 抽屉柜 / 第 1 层 / 零件盒");
  });

  it("从子盒参数进入表单时路径包含父盒与子盒", () => {
    const html = renderAdd("/add?stage=form&container=cont-child");

    expect(html).toContain("书房 / 抽屉柜 / 第 1 层 / 零件盒 / 分隔格");
  });

  it("默认位置为待归位，不凭空落位", () => {
    const html = renderAdd("/add?stage=form");

    // 位置行只有唯一入口与事实文案：未选择时显示「待归位」，不伪造任何柜体/格位路径。
    expect(html).toContain('data-testid="add-location"');
    expect(html).toContain("待归位");
    expect(html).not.toContain("书房 /");
  });

  it("新建表单提供本地照片管理（新增/删除/排序/设主图）", () => {
    const html = renderAdd("/add?stage=form");

    expect(html).toContain('data-testid="add-photo-manager"');
    expect(html).toContain('data-mode="draft"');
    expect(html).toContain('data-testid="add-photo-add"');
    expect(html).toContain('data-testid="add-photo-count"');
  });

  it("扫码页转交 photo fileId 时先进入识别阶段，不假装已经识别成功", () => {
    const html = renderAdd("/add?stage=form&photo=fil_scan_1");

    expect(html).toContain('data-stage="recognizing"');
    expect(html).toContain("正在识别…");
    expect(html).not.toContain("AI 识别 · 92%");
  });

  it("扫码交接命中商品时直接进表单并带入目录字段，不进入识别阶段", () => {
    const html = renderAdd({
      pathname: "/add",
      search: "?barcode=6901028089296",
      state: {
        barcode: "6901028089296",
        lookup: "hit",
        product: catalogProduct(),
      },
    });

    expect(html).toContain('data-stage="form"');
    expect(html).not.toContain("正在识别…");
    expect(html).toContain('value="山力士露营头灯"');
    expect(html).toContain("6901028089296");
    expect(html).not.toContain("AI 识别 · 92%");
  });

  it("扫码交接未命中时保留条码并进入空表单", () => {
    const html = renderAdd({
      pathname: "/add",
      search: "?barcode=6900000000000",
      state: { barcode: "6900000000000", lookup: "miss", product: null },
    });

    expect(html).toContain('data-stage="form"');
    expect(html).toContain("6900000000000");
    expect(html).toContain("物品名称");
    expect(html).not.toContain('value="山力士露营头灯"');
  });
});

describe("编辑物品页（?edit=:id）", () => {
  const item = makeItemDTO({
    specs: [
      { label: "分类", value: "厨房" },
      { label: "标签", value: "常备" },
      { label: "容量", value: "500ml" },
    ],
    attributes: { materialLabel: "316 不锈钢", categoryLabel: "厨房", tagLabels: ["常备"] },
  });

  it("标题为「编辑物品」并直接进入表单", () => {
    const html = renderAdd("/add?edit=item-1", { item });

    expect(html).toContain('data-edit="1"');
    expect(html).toContain('data-stage="form"');
    expect(html).toContain("编辑物品");
    // 导航只保留任务名（不再写说明句副标题）；说明落在身份块内，避免三行页头错觉。
    expect(html).toContain("点击名称可直接修改");
    expect(html).not.toContain("修改后保存，回到物品详情");
    expect(html).not.toContain("拍一张照片");
  });

  it("从物品回填名称、备注、分类、标签与位置", () => {
    const html = renderAdd("/add?edit=item-1", { item });

    expect(html).toContain('value="保温杯"');
    expect(html).toContain("放在上层");
    expect(html).toContain("书房 / 抽屉柜 / 第 1 层");
    expect(html).toContain("容量");
    expect(html).toContain("500ml");
  });

  it("保存按钮文案为「保存修改」，位置只读并指向详情页，底部不重复取消", () => {
    const html = renderAdd("/add?edit=item-1", { item });

    expect(html).toContain("保存修改");
    expect(html).not.toContain("保存并归位");
    expect(html).toContain('data-testid="add-location-locked"');
    expect(html).toContain("详情页调整");
    expect(html).not.toContain("取消编辑");
    expect(html).not.toContain('data-testid="add-cancel"');
  });

  it("编辑表单的照片管理写服务端照片", () => {
    const html = renderAdd("/add?edit=item-1", { item });

    expect(html).toContain('data-testid="add-photo-manager"');
    expect(html).toContain('data-mode="server"');
    expect(html).toContain('data-testid="add-photo-tile-photo-1"');
  });
});
