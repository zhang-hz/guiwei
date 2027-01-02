import { describe, expect, it } from "vitest";
import { ItemDTO, type ItemDTO as ItemDTOType, type RecognizedDraft } from "@guiwei/shared";

import { AppError } from "../../data/http/app-error";
import {
  appendLotDraft,
  applyRecognizedDraft,
  cabinetIdForLocation,
  draftPhotoFileIds,
  modelPreselectFromSuggestion,
  createdItemPaths,
  createAddItemDraft,
  isAddItemDraftDirty,
  createLotDraft,
  describeCreateItemError,
  draftFromItem,
  locationFromSearch,
  locationLabel,
  lotExpiryError,
  lotsDraftTotal,
  orderedPhotoFileIds,
  placementFor,
  removeLotDraft,
  resolveLocation,
  syncLotsQuantity,
  toCreateItemRequest,
  toCreateLotInputs,
  toPatchItemRequest,
  updateLotDraft,
  withCatalogPhoto,
  validateAddItemDraft,
  validateLotsDraft,
  type AddItemLotDraft,
  type LocationTreeLike,
} from "./add-model";

const tree: LocationTreeLike = {
  rooms: [
    {
      id: "room-1",
      name: "书房",
      cabinets: [
        {
          id: "cab-1",
          name: "抽屉柜",
          cells: [
            {
              key: "s0:r0:c0",
              label: "第 1 层",
              containers: [{ id: "cont-1", name: "零件盒", children: [{ id: "cont-child", name: "分隔格" }] }],
            },
          ],
        },
      ],
    },
  ],
};

const recognized: RecognizedDraft = {
  name: "保温杯",
  category: "厨房",
  color: "#C9805C",
  sizeCm: [7, 22, 7],
  specs: [{ label: "容量", value: "500ml" }],
  packaging: null,
  tags: ["常备", "出门"],
  confidence: 0.88,
  locationSuggestion: null,
  warnings: [],
};

describe("添加物品草稿", () => {
  it("AI 草稿覆盖可填字段并保留已有名称", () => {
    const base = createAddItemDraft({ name: "用户已填" });
    const merged = applyRecognizedDraft(base, { ...recognized, name: null });

    expect(merged.name).toBe("用户已填");
    expect(merged.category).toBe("厨房");
    expect(merged.color).toBe("#C9805C");
    expect(merged.tags).toEqual(["常备", "出门"]);
    expect(merged.specs).toEqual([{ label: "容量", value: "500ml" }]);
    expect(merged.sizeCm).toEqual([7, 22, 7]);
  });

  it("AI 色名归一为 hex，未知色名保留 trim 原文，跳过的字段不变", () => {
    const base = createAddItemDraft();
    expect(applyRecognizedDraft(base, { ...recognized, color: "黑色" }).color).toBe("#2B2B2B");
    expect(applyRecognizedDraft(base, { ...recognized, color: " 玫瑰金 " }).color).toBe("玫瑰金");

    const skipped = applyRecognizedDraft(
      createAddItemDraft({ color: "#7D8F72" }),
      { ...recognized, color: "黑色" },
      { skipFields: new Set(["color"]) },
    );
    expect(skipped.color).toBe("#7D8F72");
  });

  it("校验名称、数量与位置缺失", () => {
    const empty = validateAddItemDraft(createAddItemDraft());
    expect(empty.name).toBe("请填写物品名称");

    const quantity = validateAddItemDraft(createAddItemDraft({ name: "杯子", quantity: 0 }));
    expect(quantity.quantity).toContain("1–9999");

    const cell = validateAddItemDraft(
      createAddItemDraft({ name: "杯子", location: { kind: "cell", cellKey: "" } }),
    );
    expect(cell.placement).toContain("格位");
  });
});

describe("位置选择单一路径", () => {
  it("待归位、格位、收纳盒各只产生一个位置键", () => {
    const inbox = placementFor({ kind: "inbox" });
    expect(inbox).toEqual({ inbox: true });
    expect(Object.keys(inbox)).toHaveLength(1);

    const cell = placementFor({ kind: "cell", cellKey: "s0:r0:c0" });
    expect(cell).toEqual({ cellKey: "s0:r0:c0" });
    expect(Object.keys(cell)).toHaveLength(1);

    const container = placementFor({
      kind: "container",
      containerId: "cont-1",
      cellKey: "s0:r0:c0",
    });
    expect(container).toEqual({ containerId: "cont-1" });
    expect(Object.keys(container)).toHaveLength(1);
  });

  it("位置树解析出可读路径与柜体 id", () => {
    const location = { kind: "container" as const, containerId: "cont-1" };
    expect(resolveLocation(location, tree)?.cellLabel).toBe("第 1 层");
    expect(locationLabel(location, tree)).toBe("书房 / 抽屉柜 / 第 1 层 / 零件盒");
    expect(cabinetIdForLocation(location, tree)).toBe("cab-1");
    expect(locationLabel({ kind: "inbox" }, tree)).toBe("待归位");
  });

  it("子盒位置解析出父盒与子盒名称", () => {
    const location = { kind: "container" as const, containerId: "cont-child" };
    expect(resolveLocation(location, tree)).toMatchObject({
      cellKey: "s0:r0:c0",
      cellLabel: "第 1 层",
      containerId: "cont-child",
      containerName: "零件盒 / 分隔格",
    });
    expect(locationLabel(location, tree)).toBe("书房 / 抽屉柜 / 第 1 层 / 零件盒 / 分隔格");
  });

  it("从查询参数恢复位置：容器优先于格位", () => {
    expect(locationFromSearch(new URLSearchParams("cell=s0:r0:c0"))).toEqual({
      kind: "cell",
      cellKey: "s0:r0:c0",
    });
    expect(
      locationFromSearch(new URLSearchParams("cell=s0:r0:c0&container=cont-1")),
    ).toEqual({ kind: "container", containerId: "cont-1" });
    expect(locationFromSearch(new URLSearchParams("container=cont-child"))).toEqual({
      kind: "container",
      containerId: "cont-child",
    });
    expect(locationFromSearch(new URLSearchParams())).toEqual({ kind: "inbox" });
  });
});

describe("创建请求映射", () => {
  it("只提交一个位置，并带上照片与自由分类/标签", () => {
    const draft = createAddItemDraft({
      name: "  保温杯  ",
      category: "厨房",
      quantity: 2,
      tags: ["常备", "出门"],
      note: "放上层",
      color: "#7D8F72",
      barcode: "6901234567890",
      location: { kind: "cell", cellKey: "s0:r0:c0" },
      photoFileIds: ["file_1"],
    });

    const request = toCreateItemRequest(draft);

    expect(request.name).toBe("保温杯");
    expect(request.quantity).toBe(2);
    expect(request.placement).toEqual({ cellKey: "s0:r0:c0" });
    expect(request.photoFileIds).toEqual(["file_1"]);
    expect(request.description).toBe("放上层");
    expect(request.lots).toEqual([]);
    // 创建请求的 attributes 只承载旧文字回退（分类/标签），不写已删除的扩展键。
    expect(request.attributes).toEqual({
      categoryLabel: "厨房",
      tagLabels: ["常备", "出门"],
    });
    expect(request.specs).toEqual(
      expect.arrayContaining([
        { label: "分类", value: "厨房" },
        { label: "标签", value: "常备、出门" },
      ]),
    );
  });

  it("收纳盒位置不携带格位键，空备注提交 null", () => {
    const request = toCreateItemRequest(
      createAddItemDraft({
        name: "零件",
        location: { kind: "container", containerId: "cont-1", cellKey: "s0:r0:c0" },
      }),
    );
    expect(request.placement).toEqual({ containerId: "cont-1" });
    expect(request.description).toBeNull();
    expect(request.photoFileIds).toEqual([]);

    const childRequest = toCreateItemRequest(
      createAddItemDraft({
        name: "小格零件",
        location: { kind: "container", containerId: "cont-child", cellKey: "s0:r0:c0" },
      }),
    );
    expect(childRequest.placement).toEqual({ containerId: "cont-child" });
  });
});

/** 批次草稿夹具：默认一行空白批次，按需覆盖字段。 */
function lotDraft(overrides: Partial<AddItemLotDraft> = {}): AddItemLotDraft {
  return {
    key: "lot-1",
    batchNo: "",
    expiresAt: "",
    quantity: "1",
    note: "",
    ...overrides,
  };
}

describe("库存批次草稿与创建映射", () => {
  it("默认一条空白批次行；不登记批次时不提交 lots 与 inventory", () => {
    const draft = createAddItemDraft({ quantity: 3 });

    expect(draft.lots).toHaveLength(1);
    expect(draft.lots[0]?.quantity).toBe("3");
    expect(draft.trackInventory).toBe(true);

    const request = toCreateItemRequest(draft);
    expect(request.lots).toEqual([]);
    expect(request.inventory).toBeUndefined();
  });

  it("填写批次后映射契约字段，并携带与批次合计一致的初始库存", () => {
    const draft = createAddItemDraft({
      name: "咖啡豆",
      quantity: 3,
      lots: [
        lotDraft({
          key: "lot-1",
          batchNo: "  2026-11-A  ",
          expiresAt: "2026-12-01",
          quantity: "2",
          note: "  山姆  ",
        }),
        lotDraft({ key: "lot-2", quantity: "1" }),
      ],
    });

    const request = toCreateItemRequest(draft);

    expect(request.quantity).toBe(3);
    expect(request.lots).toEqual([
      { batchNo: "2026-11-A", expiresAt: "2026-12-01", quantity: 2, note: "山姆" },
      { batchNo: null, expiresAt: null, quantity: 1, note: null },
    ]);
    expect(request.inventory).toEqual({ total: 3, unit: "件" });
  });

  it("未填写任何批次字段的默认行不进入请求", () => {
    const draft = createAddItemDraft({
      quantity: 2,
      lots: [lotDraft({ quantity: "2" })],
    });

    expect(toCreateLotInputs(draft.lots)).toEqual([]);
    expect(toCreateItemRequest(draft).lots).toEqual([]);
  });

  it("关闭库存记录时只提交批次，物品保持非库存型（ADR-140）", () => {
    const draft = createAddItemDraft({
      name: "咖啡豆",
      quantity: 2,
      trackInventory: false,
      lots: [lotDraft({ batchNo: "A", quantity: "2" })],
    });

    const request = toCreateItemRequest(draft);
    expect(request.lots).toEqual([
      { batchNo: "A", expiresAt: null, quantity: 2, note: null },
    ]);
    expect(request.inventory).toBeUndefined();
  });

  it("批次合计必须等于物品数量", () => {
    const draft = createAddItemDraft({
      name: "咖啡豆",
      quantity: 3,
      lots: [
        lotDraft({ key: "lot-1", batchNo: "A", quantity: "2" }),
        lotDraft({ key: "lot-2", quantity: "2" }),
      ],
    });

    const errors = validateAddItemDraft(draft);
    expect(errors.lots).toBe("批次合计 4，与物品数量 3 不一致");
    expect(validateLotsDraft(draft.lots, 4)).not.toHaveProperty("lots");
  });

  it("数量非正、到期日非法与批次号重复给出内联错误", () => {
    const draft = createAddItemDraft({
      name: "咖啡豆",
      quantity: 2,
      lots: [
        lotDraft({ key: "lot-1", batchNo: "A", expiresAt: "2026-02-30", quantity: "0" }),
        lotDraft({ key: "lot-2", batchNo: "a", expiresAt: "2026/01/01", quantity: "2" }),
      ],
    });

    const errors = validateAddItemDraft(draft);
    expect(errors["lots.lot-1.quantity"]).toContain("大于 0");
    expect(errors["lots.lot-1.expiresAt"]).toContain("有效日期");
    expect(errors["lots.lot-2.expiresAt"]).toContain("YYYY-MM-DD");
    expect(errors["lots.lot-2.batchNo"]).toContain("重复");
    expect(errors["lots.lot-2.batchNo"]).toContain("第 1 行");
  });

  it("到期日校验接受空值与真实日历日", () => {
    expect(lotExpiryError("")).toBeNull();
    expect(lotExpiryError("2026-12-01")).toBeNull();
    expect(lotExpiryError("2026-2-1")).toContain("YYYY-MM-DD");
    expect(lotExpiryError("2026-02-30")).toContain("有效日期");
  });

  it("增删批次行保持 1–50 条，默认行数量跟随物品数量", () => {
    const base = createAddItemDraft({ quantity: 4 });
    const added = appendLotDraft(base.lots, 4);
    expect(added).toHaveLength(2);
    expect(added[1]?.quantity).toBe("");

    expect(removeLotDraft(added, added[1]!.key)).toHaveLength(1);
    expect(removeLotDraft(base.lots, "lot-1")).toHaveLength(1);

    expect(syncLotsQuantity(base.lots, 6)[0]?.quantity).toBe("6");
    const detailed = updateLotDraft(base.lots, "lot-1", { batchNo: "A" });
    expect(syncLotsQuantity(detailed, 6)[0]?.quantity).toBe("4");

    let many = [createLotDraft(1)];
    for (let index = 0; index < 60; index += 1) many = appendLotDraft(many, 1);
    expect(many).toHaveLength(50);

    const overLimit = Array.from({ length: 51 }, (_, index) =>
      lotDraft({ key: `lot-${index + 1}` }),
    );
    expect(validateLotsDraft(overLimit, 51).lots).toContain("最多 50 条");
  });

  it("拆分批次后按行键修改与删除，不误改其他行", () => {
    const lots = [
      lotDraft({ key: "lot-1", quantity: "1" }),
      lotDraft({ key: "lot-2", quantity: "1" }),
    ];
    const updated = updateLotDraft(lots, "lot-2", { note: "临期先用" });
    expect(updated[0]).toEqual(lots[0]);
    expect(updated[1]?.note).toBe("临期先用");
    expect(removeLotDraft(updated, "lot-1").map((lot) => lot.key)).toEqual(["lot-2"]);
    expect(lotsDraftTotal(updated)).toBe(2);
  });
});

describe("创建失败与成功动作", () => {
  it("422 字段错误映射到表单并给可读总提示", () => {
    const view = describeCreateItemError(
      new AppError({
        code: "VALIDATION_FAILED",
        status: 422,
        title: "校验失败",
        fieldErrors: [
          { path: "name", message: "名称不能为空" },
          { path: "placement", message: "位置无效" },
        ],
      }),
    );

    expect(view.message).toContain("没有通过校验");
    expect(view.fieldErrors.name).toBe("名称不能为空");
    expect(view.fieldErrors.placement).toBe("位置无效");
  });

  it("权限与网络失败给出不同文案", () => {
    const forbidden = describeCreateItemError(
      new AppError({ code: "FORBIDDEN", status: 403, title: "没有权限" }),
    );
    expect(forbidden.message).toContain("没有添加物品的权限");

    const offline = describeCreateItemError(
      new AppError({ code: "INTERNAL", status: 0, title: "网络连接失败" }),
    );
    expect(offline.message).toContain("网络连接失败");
  });

  it("创建成功后的物品与柜体路径", () => {
    expect(createdItemPaths({ id: "item-1", cabinetId: "cab-1" })).toEqual({
      item: "/items/item-1",
      cabinet: "/cabinets/cab-1",
    });
    expect(createdItemPaths({ id: "item-2", cabinetId: null })).toEqual({
      item: "/items/item-2",
      cabinet: null,
    });
  });
});

/** 编辑回填夹具：服务端物品（分类/标签写在属性里，照片两张）。 */
function serverItem(overrides: Partial<ItemDTOType> = {}): ItemDTOType {
  return ItemDTO.parse({
    id: "item-1",
    cabinetId: "cab-1",
    roomId: "room-1",
    cellKey: "s0:r0:c0",
    containerId: null,
    name: "保温杯",
    description: "放在上层",
    categoryId: null,
    categoryPath: "厨房 / 杯具",
    tags: [{ id: "tag-1", name: "常备", color: null }],
    quantity: 2,
    unit: "件",
    status: "stored",
    brand: null,
    barcode: "6901234567890",
    color: "#7D8F72",
    material: null,
    dimensionsCm: { w: 7, h: 22, d: 7 },
    attributes: { materialLabel: "316 不锈钢", categoryLabel: "厨房", tagLabels: ["常备", "出门"] },
    packaging: null,
    specs: [
      { label: "分类", value: "厨房" },
      { label: "标签", value: "常备、出门" },
      { label: "容量", value: "500ml" },
    ],
    purchaseDate: null,
    purchasePriceCents: null,
    currency: null,
    warrantyUntil: null,
    expiresAt: null,
    model: null,
    photos: [
      {
        id: "photo-2",
        fileId: "file-2",
        sortOrder: 1,
        isPrimary: false,
        url: "/p2.jpg",
        thumbUrl: "/p2-thumb.jpg",
        width: 100,
        height: 100,
      },
      {
        id: "photo-1",
        fileId: "file-1",
        sortOrder: 0,
        isPrimary: true,
        url: "/p1.jpg",
        thumbUrl: "/p1-thumb.jpg",
        width: 100,
        height: 100,
      },
    ],
    isFavorite: false,
    inventory: null,
    lots: [],
    lastUsedAt: null,
    lastMovedAt: null,
    splitFromItemId: null,
    deletedAt: null,
    purgeAt: null,
    deletedBy: null,
    version: 6,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    ...overrides,
  });
}

describe("编辑模式回填", () => {
  it("从服务端物品还原名称/分类/标签/位置/照片顺序", () => {
    const draft = draftFromItem(serverItem());

    expect(draft.name).toBe("保温杯");
    expect(draft.category).toBe("厨房");
    expect(draft.tags).toEqual(["常备", "出门"]);
    expect(draft.note).toBe("放在上层");
    expect(draft.color).toBe("#7D8F72");
    expect(draft.barcode).toBe("6901234567890");
    expect(draft.sizeCm).toEqual([7, 22, 7]);
    expect(draft.quantity).toBe(2);
    expect(draft.location).toEqual({ kind: "cell", cellKey: "s0:r0:c0" });
    expect(draft.photoFileIds).toEqual(["file-1", "file-2"]);
  });

  it("规格里的分类/标签行不重复回填，照片按主图优先排序", () => {
    const draft = draftFromItem(serverItem());

    expect(draft.specs).toEqual([{ label: "容量", value: "500ml" }]);
    expect(
      orderedPhotoFileIds(
        serverItem().photos.map((photo) => ({ ...photo, isPrimary: photo.id === "photo-2" })),
      ),
    ).toEqual(["file-2", "file-1"]);
  });

  it("收纳盒位置优先于格位，未归位物品回填为待归位", () => {
    const draft = draftFromItem(
      serverItem({ containerId: "cont-1", cellKey: "s0:r0:c0", photos: [], attributes: {} }),
    );
    expect(draft.location).toEqual({ kind: "container", containerId: "cont-1", cellKey: "s0:r0:c0" });
    expect(draftFromItem(serverItem({ cellKey: null, containerId: null })).location).toEqual({ kind: "inbox" });
  });

  it("历史色名回填归一为 hex，未知色名保留原文", () => {
    expect(draftFromItem(serverItem({ color: "黑色" })).color).toBe("#2B2B2B");
    expect(draftFromItem(serverItem({ color: "玫瑰金" })).color).toBe("玫瑰金");
  });
});

describe("编辑 PATCH 映射", () => {
  it("以服务端属性为基底合并表单字段，保留未知属性", () => {
    const draft = createAddItemDraft({
      name: "  保温杯  ",
      categoryId: "cat-kitchen",
      tagIds: ["tag-1"],
      note: "  ",
      color: "#C9805C",
      barcode: "",
      quantity: 3,
      sizeCm: [7, 22, 7],
      specs: [{ label: "容量", value: "500ml" }],
    });

    const patch = toPatchItemRequest(draft, { materialLabel: "316 不锈钢", customFlag: true });

    expect(patch.name).toBe("保温杯");
    expect(patch.description).toBeNull();
    expect(patch.barcode).toBeNull();
    expect(patch.quantity).toBe(3);
    expect(patch.categoryId).toBe("cat-kitchen");
    expect(patch.tagIds).toEqual(["tag-1"]);
    // 服务端扩展属性原样保留（分类/标签改用实体字段后删除旧文字键）。
    expect(patch.attributes).toEqual({ materialLabel: "316 不锈钢", customFlag: true });
    expect(patch.specs).toEqual([{ label: "容量", value: "500ml" }]);
  });

  it("空分类/标签时删除对应属性，库存型物品可跳过数量", () => {
    const patch = toPatchItemRequest(
      createAddItemDraft({ name: "零件", quantity: 5 }),
      { materialLabel: "316 不锈钢", categoryLabel: "旧分类", tagLabels: ["旧"] },
      { includeQuantity: false },
    );

    expect(patch.categoryId).toBeNull();
    expect(patch.tagIds).toEqual([]);
    expect(patch.attributes).toEqual({ materialLabel: "316 不锈钢" });
    expect(patch.quantity).toBeUndefined();
    // 分类/标签改用实体字段后，旧文字规格行不再生成（空数组明确清空）。
    expect(patch.specs).toEqual([]);
  });

  it("编辑草稿仍然通过同一套必填校验", () => {
    const errors = validateAddItemDraft(draftFromItem(serverItem({ name: "" })));
    expect(errors.name).toBe("请填写物品名称");
  });

  it("编辑模式不把已有批次或库存写进 PATCH，也不会覆盖服务端批次", () => {
    const item = serverItem({
      inventory: {
        itemId: "item-1",
        total: 3,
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
    const draft = draftFromItem(item);

    expect(draft.lots).toEqual([]);
    const patch = toPatchItemRequest(draft, item.attributes);
    expect(patch).not.toHaveProperty("lots");
    expect(patch).not.toHaveProperty("inventory");
  });
});

describe("手动扩展字段（厂家/型号/价格/尺寸/规格）", () => {
  const info = {
    brand: "清风",
    manufacturer: "清风纸业",
    modelName: "3 层 100 抽",
    priceYuan: "29.90",
  };

  it("创建请求映射品牌/厂家/型号/价格（元→分）与手动尺寸/规格", () => {
    const request = toCreateItemRequest(
      createAddItemDraft({
        name: "抽纸",
        barcode: "6901234567890",
        info,
        sizeText: ["20", "10", "5"],
        specs: [{ label: "层数", value: "3" }],
      }),
    );

    expect(request.brand).toBe("清风");
    expect(request.manufacturer).toBe("清风纸业");
    expect(request.modelName).toBe("3 层 100 抽");
    expect(request.purchasePriceCents).toBe(2990);
    expect(request.currency).toBe("CNY");
    expect(request.dimensionsCm).toEqual({ w: 20, h: 10, d: 5 });
    expect(request.specs).toContainEqual({ label: "层数", value: "3" });
  });

  it("PATCH 携带手动字段；清空价格时同步清空币种", () => {
    const patch = toPatchItemRequest(
      createAddItemDraft({ name: "抽纸", info, sizeText: ["20", "10", "5"] }),
      {},
    );
    expect(patch.manufacturer).toBe("清风纸业");
    expect(patch.modelName).toBe("3 层 100 抽");
    expect(patch.purchasePriceCents).toBe(2990);
    expect(patch.currency).toBe("CNY");

    const cleared = toPatchItemRequest(
      createAddItemDraft({
        name: "抽纸",
        info: { brand: "", manufacturer: "", modelName: "", priceYuan: "" },
        sizeText: ["", "", ""],
      }),
      {},
    );
    expect(cleared.brand).toBeNull();
    expect(cleared.manufacturer).toBeNull();
    expect(cleared.modelName).toBeNull();
    expect(cleared.purchasePriceCents).toBeNull();
    expect(cleared.currency).toBeNull();
    expect(cleared.dimensionsCm).toBeNull();
  });

  it("校验价格、条码、尺寸与半填规格", () => {
    const errors = validateAddItemDraft(
      createAddItemDraft({
        name: "抽纸",
        barcode: "12345",
        info: { ...info, manufacturer: "m".repeat(81), priceYuan: "-1" },
        sizeText: ["7", "", "7"],
        specs: [{ label: "容量", value: "" }],
      }),
    );

    expect(errors.barcode).toContain("8、12、13 或 14");
    expect(errors.manufacturer).toContain("80");
    expect(errors.purchasePriceCents).toContain("不小于 0");
    expect(errors.dimensionsCm).toContain("完整");
    expect(errors["specs.0.value"]).toContain("请填写规格值");
  });

  it("编辑模式回填手动字段，AI 预填不覆盖已填写内容", () => {
    const item = serverItem({
      brand: "清风",
      manufacturer: "清风纸业",
      modelName: "3 层 100 抽",
      purchasePriceCents: 2990,
      currency: "CNY",
    });
    const draft = draftFromItem(item);
    expect(draft.info).toEqual({
      brand: "清风",
      manufacturer: "清风纸业",
      modelName: "3 层 100 抽",
      priceYuan: "29.90",
    });
    expect(draft.sizeText).toBeNull();
    expect(draft.sizeCm).toEqual([7, 22, 7]);

    const merged = applyRecognizedDraft(draft, recognized);
    expect(merged.info).toEqual(draft.info);
  });

  it("未保存判定：默认草稿不脏，修改名称/照片/数量后变脏", () => {
    const base = createAddItemDraft();
    expect(isAddItemDraftDirty(base, createAddItemDraft())).toBe(false);
    expect(isAddItemDraftDirty({ ...base, name: "头灯" }, createAddItemDraft())).toBe(true);
    expect(
      isAddItemDraftDirty({ ...base, photoFileIds: ["file-1"] }, createAddItemDraft()),
    ).toBe(true);
    expect(isAddItemDraftDirty({ ...base, quantity: 3 }, createAddItemDraft())).toBe(true);
    expect(
      isAddItemDraftDirty({ ...base, catalogPhotoFileId: "file-product" }, createAddItemDraft()),
    ).toBe(true);
  });
});

describe("条码商品图在照片序列中的位置", () => {
  it("商品图固定最后：用户照片在前，创建请求拼接后提交", () => {
    const draft = createAddItemDraft({
      name: "头灯",
      photoFileIds: ["file-user-1", "file-user-2"],
      catalogPhotoFileId: "file-product",
    });

    expect(draftPhotoFileIds(draft)).toEqual([
      "file-user-1",
      "file-user-2",
      "file-product",
    ]);
    expect(toCreateItemRequest(draft).photoFileIds).toEqual([
      "file-user-1",
      "file-user-2",
      "file-product",
    ]);
  });

  it("商品图计入 10 张上限，用户已满 10 张时不加入", () => {
    const full = createAddItemDraft({
      name: "头灯",
      photoFileIds: Array.from({ length: 10 }, (_, index) => `file-${index}`),
    });
    expect(withCatalogPhoto(full, "file-product").added).toBe(false);
    expect(withCatalogPhoto(full, "file-product").draft.catalogPhotoFileId).toBeNull();

    const nine = createAddItemDraft({
      name: "头灯",
      photoFileIds: Array.from({ length: 9 }, (_, index) => `file-${index}`),
    });
    const added = withCatalogPhoto(nine, "file-product");
    expect(added.added).toBe(true);
    expect(toCreateItemRequest(added.draft).photoFileIds).toHaveLength(10);
  });

  it("重复设置同一商品图不改变草稿", () => {
    const draft = createAddItemDraft({
      name: "头灯",
      catalogPhotoFileId: "file-product",
    });
    const result = withCatalogPhoto(draft, "file-product");
    expect(result.added).toBe(true);
    expect(result.draft).toBe(draft);
  });
});

describe("AI 识别保留用户已编辑字段", () => {
  it("skipFields 中的字段保持当前值，其余字段继续填充", () => {
    const base = createAddItemDraft({
      name: "用户命名",
      category: "用户分类",
      color: "#123456",
      sizeCm: [1, 2, 3],
      tags: ["用户标签"],
    });
    const edited = new Set(["name", "category", "color", "sizeCm", "tags"] as const);
    const merged = applyRecognizedDraft(base, recognized, { skipFields: edited });

    expect(merged.name).toBe("用户命名");
    expect(merged.category).toBe("用户分类");
    expect(merged.color).toBe("#123456");
    expect(merged.sizeCm).toEqual([1, 2, 3]);
    expect(merged.tags).toEqual(["用户标签"]);
    // 未编辑的规格仍由 AI 补全。
    expect(merged.specs).toEqual(recognized.specs);
  });
});

describe("模型建议转预选", () => {
  it("保留服务端作用域与精确 revision", () => {
    expect(
      modelPreselectFromSuggestion({
        modelId: "model-1",
        modelName: "木盒",
        scope: "family",
        revisionDigest: "sha256:abc",
        confidence: 0.8,
        reason: "相近",
      }),
    ).toEqual({
      modelId: "model-1",
      modelName: "木盒",
      scope: "family",
      revisionDigest: "sha256:abc",
    });
    expect(modelPreselectFromSuggestion(null)).toBeNull();
  });
});
