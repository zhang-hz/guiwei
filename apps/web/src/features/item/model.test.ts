import { describe, expect, it } from "vitest";
import type { ItemDTO, ItemPhoto, LocationTreeResponse } from "@guiwei/shared";

import {
  canSplit,
  cellOptions,
  deletedHint,
  historySummary,
  inventoryPercent,
  isLowStock,
  itemHeroUrl,
  itemLocationText,
  primaryPhoto,
  specRows,
} from "./model";

function item(overrides: Partial<ItemDTO> = {}): ItemDTO {
  return {
    id: "item-1",
    roomId: null,
    cellKey: null,
    containerId: null,
    name: "露营头灯",
    description: null,
    categoryId: null,
    categoryPath: "户外 / 照明",
    tags: [],
    quantity: 1,
    unit: "件",
    status: "stored",
    brand: "山力士",
    barcode: null,
    color: null,
    material: null,
    dimensionsCm: { w: 6, h: 5, d: 3 },
    attributes: {},
    packaging: null,
    specs: [{ label: "亮度", value: "400lm" }],
    purchaseDate: null,
    purchasePriceCents: null,
    currency: null,
    warrantyUntil: null,
    expiresAt: null,
    model: null,
    photos: [],
    isFavorite: false,
    inventory: null,
    lots: [],
    lastUsedAt: null,
    lastMovedAt: null,
    splitFromItemId: null,
    deletedAt: null,
    purgeAt: null,
    deletedBy: null,
    version: 1,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    ...overrides,
  } as ItemDTO;
}

const photo = (id: string, overrides: Partial<ItemPhoto> = {}): ItemPhoto => ({
  id,
  fileId: `file-${id}`,
  sortOrder: 0,
  isPrimary: false,
  url: `https://cdn.local/${id}.jpg`,
  thumbUrl: `https://cdn.local/${id}-thumb.jpg`,
  width: 100,
  height: 100,
  ...overrides,
});

const TREE: LocationTreeResponse = {
  rooms: [
    {
      id: "room-1",
      name: "次卧",
      sortOrder: 1,
      cabinets: [
        {
          id: "cab-1",
          name: "衣柜",
          template: "wardrobe",
          structureRevision: 1,
          cells: [
            {
              key: "cab-ab12-s1:r1:c0",
              label: "第 1 层 · 左",
              sectionIndex: 0,
              rowIndex: 0,
              slotIndex: 0,
              kind: "shelf",
              containers: [
                {
                  id: "box-1",
                  name: "收纳盒 A",
                  depth: 0,
                  itemCount: 2,
                  children: [
                    { id: "box-child", name: "分隔盒 B", depth: 1, itemCount: 1 },
                  ],
                },
              ],
            } as never,
          ],
        },
      ],
    },
  ],
  inbox: { itemCount: 0, containerCount: 0 },
};

describe("物品详情视图模型", () => {
  it("主图优先 isPrimary，其次排序最小；无图时用模型缩略图", () => {
    expect(primaryPhoto([photo("a", { sortOrder: 1 }), photo("b", { isPrimary: true, sortOrder: 2 })])?.id).toBe("b");
    expect(primaryPhoto([])).toBeNull();
    expect(itemHeroUrl(item({ photos: [photo("a")] }))).toBe("https://cdn.local/a.jpg");
    expect(
      itemHeroUrl(item({ model: { thumbUrl: "https://cdn.local/model.png" } as never })),
    ).toBe("https://cdn.local/model.png");
  });

  it("位置文案解析房间/柜体/格位/收纳盒与待归位", () => {
    expect(itemLocationText(item(), TREE)).toBe("待归位");
    expect(
      itemLocationText(item({ roomId: "room-1", cellKey: "cab-ab12-s1:r1:c0" }), TREE),
    ).toBe("次卧 / 衣柜 / 第 1 层 · 左");
    expect(itemLocationText(item({ roomId: "room-1", containerId: "box-1" }), TREE)).toBe(
      "次卧 / 衣柜 / 第 1 层 · 左 / 收纳盒 A",
    );
    expect(itemLocationText(item(), undefined)).toBe("待归位");
    expect(itemLocationText(item({ roomId: "room-1" }), TREE)).toBe("待归位");
    expect(itemLocationText(item({ cellKey: "cab-ab12-s1:r1:c0" }), undefined)).toBe("位置解析中…");
  });

  it("子盒内物品的位置文案包含父盒与子盒名称", () => {
    expect(
      itemLocationText(
        item({ roomId: "room-1", cellKey: "cab-ab12-s1:r1:c0", containerId: "box-child" }),
        TREE,
      ),
    ).toBe("次卧 / 衣柜 / 第 1 层 · 左 / 收纳盒 A / 分隔盒 B");
  });

  it("位置树缺少子盒摘要时仍回落到格位文案，不臆造容器位置", () => {
    expect(
      itemLocationText(
        item({ roomId: "room-1", cellKey: "cab-ab12-s1:r1:c0", containerId: "box-gone" }),
        TREE,
      ),
    ).toBe("次卧 / 衣柜 / 第 1 层 · 左");
    expect(itemLocationText(item({ roomId: "room-1", containerId: "box-gone" }), TREE)).toBe(
      "待归位",
    );
  });

  it("格位选项用于移动目标选择", () => {
    expect(cellOptions(TREE)).toEqual([{ value: "cab-ab12-s1:r1:c0", label: "次卧 / 衣柜 / 第 1 层 · 左" }]);
    expect(cellOptions(undefined)).toEqual([]);
  });

  it("库存只展示派生值：百分比与低库存标记", () => {
    const inventory = { total: 10, remaining: 3, low: true } as never;
    expect(inventoryPercent(item({ inventory }))).toBe(30);
    expect(isLowStock(item({ inventory }))).toBe(true);
    expect(inventoryPercent(item())).toBe(0);
    expect(isLowStock(item())).toBe(false);
  });

  it("拆分规则：集合件且非库存型、未删除", () => {
    expect(canSplit(item({ quantity: 3 }))).toBe(true);
    expect(canSplit(item({ quantity: 3, inventory: { total: 3 } as never }))).toBe(false);
    expect(canSplit(item({ quantity: 1 }))).toBe(false);
    expect(canSplit(item({ quantity: 3, deletedAt: "2026-01-01T00:00:00Z" }))).toBe(false);
  });

  it("规格行只包含有值字段，并追加自定义规格", () => {
    const rows = specRows(item());
    expect(rows.some((row) => row.label === "分类")).toBe(true);
    expect(rows.some((row) => row.label === "尺寸")).toBe(true);
    expect(rows.some((row) => row.label === "亮度" && row.value === "400lm")).toBe(true);
  });

  it("删除提示与历史摘要可读", () => {
    expect(deletedHint(item())).toBeNull();
    expect(
      deletedHint(item({ deletedAt: "2026-01-01T00:00:00Z", purgeAt: "2026-01-31T00:00:00Z", deletedBy: { id: "m", displayName: "林太" } })),
    ).toContain("林太");
    expect(
      historySummary({ id: "e", type: "moved", at: "2026-01-02T00:00:00Z", actor: { memberId: "m", displayName: "林太" }, data: {} } as never),
    ).toContain("移动位置");
  });
});
