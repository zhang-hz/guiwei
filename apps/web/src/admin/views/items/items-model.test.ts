/**
 * 物品/低库存视图纯逻辑测试：URL 状态往返、游标栈、查询参数映射与展示格式化。
 *
 * 覆盖点：非法参数回落、低库存作用域固定筛选、游标栈前进/返回、
 * 位置树投影（含缺失与待归位）、库存/状态/时间文案。
 */
import { describe, expect, it } from "vitest";

import type { LocationTreeResponse } from "@guiwei/shared";

import {
  EMPTY_ITEM_CREATE_DRAFT,
  ITEMS_COLUMN_META,
  ITEM_CREATE_LIMITS,
  buildItemsSearchParams,
  buildLocationIndex,
  canGoPrev,
  categoryLeaf,
  clearItemsFilters,
  defaultItemsState,
  formatUpdatedAt,
  hasActiveItemsFilters,
  isItemsDensity,
  isItemsFilter,
  isItemsSort,
  isSortableItemsColumn,
  itemCreateRequestFromDraft,
  itemStatusBadge,
  itemStockView,
  itemThumbUrl,
  itemsQueryFromState,
  nextPage,
  parseItemsUrlState,
  prevPage,
  resolveItemLocation,
  setFilter,
  setLimit,
  setLocationFilters,
  setSearch,
  setSelectedItem,
  setSort,
  sortDirectionOf,
} from "./items-model";

function parse(query: string): URLSearchParams {
  return new URLSearchParams(query);
}

describe("parseItemsUrlState", () => {
  it("空参数返回默认状态", () => {
    const state = parseItemsUrlState(parse(""));
    expect(state).toEqual({
      q: "",
      filter: "",
      sort: "updatedAt",
      density: null,
      limit: 50,
      item: null,
      room: null,
      category: null,
      categoryId: null,
      tag: null,
      tagId: null,
      status: null,
      favorite: false,
      borrowed: false,
      trash: false,
      cursor: null,
      prev: [],
    });
  });

  it("解析合法参数", () => {
    const state = parseItemsUrlState(
      parse("q=护照&filter=low&sort=name&density=compact&limit=25&item=item-1&room=room-1&category=证件"),
    );
    expect(state).toMatchObject({
      q: "护照",
      filter: "low",
      sort: "name",
      density: "compact",
      limit: 25,
      item: "item-1",
      room: "room-1",
      category: "证件",
    });
  });

  it("非法参数回落默认值而不是渲染错误状态", () => {
    const state = parseItemsUrlState(
      parse("filter=trash&sort=price&density=huge&limit=999&q=%20%20"),
    );
    expect(state.filter).toBe("");
    expect(state.sort).toBe("updatedAt");
    expect(state.density).toBeNull();
    expect(state.limit).toBe(50);
    expect(state.q).toBe("");
  });

  it("低库存作用域固定 filter=low，忽略其它筛选值", () => {
    expect(parseItemsUrlState(parse("filter=inbox"), "low-stock").filter).toBe("low");
    expect(parseItemsUrlState(parse(""), "low-stock").filter).toBe("low");
  });

  it("关键词超长时截断到 200 字符", () => {
    const state = parseItemsUrlState(parse(`q=${"a".repeat(300)}`));
    expect(state.q).toHaveLength(200);
  });

  it("解析游标与返回栈", () => {
    const state = parseItemsUrlState(parse("cursor=c2&prev=c0,c1"));
    expect(state.cursor).toBe("c2");
    expect(state.prev).toEqual(["c0", "c1"]);
  });
});

describe("buildItemsSearchParams", () => {
  it("只写非默认值", () => {
    const params = buildItemsSearchParams(defaultItemsState());
    expect(params.toString()).toBe("");
  });

  it("低库存作用域显式写 filter=low", () => {
    const params = buildItemsSearchParams(defaultItemsState("low-stock"), "low-stock");
    expect(params.get("filter")).toBe("low");
  });

  it("解析 → 序列化往返保持语义", () => {
    const params = parse(
      "q=电池&filter=inbox&sort=createdAt&density=comfortable&limit=100&item=it-9&room=r1&category=数码&cursor=c4&prev=c0,c2",
    );
    const state = parseItemsUrlState(params);
    const roundTrip = buildItemsSearchParams(state);
    expect(roundTrip.get("q")).toBe("电池");
    expect(roundTrip.get("filter")).toBe("inbox");
    expect(roundTrip.get("sort")).toBe("createdAt");
    expect(roundTrip.get("density")).toBe("comfortable");
    expect(roundTrip.get("limit")).toBe("100");
    expect(roundTrip.get("item")).toBe("it-9");
    expect(roundTrip.get("room")).toBe("r1");
    expect(roundTrip.get("category")).toBe("数码");
    expect(roundTrip.get("cursor")).toBe("c4");
    expect(roundTrip.get("prev")).toBe("c0,c2");
  });
});

describe("itemsQueryFromState", () => {
  it("映射筛选到服务端参数且不伪造方向", () => {
    const state = {
      ...defaultItemsState(),
      q: "电池",
      filter: "low" as const,
      room: "room-1",
      category: "数码",
    };
    expect(itemsQueryFromState(state)).toEqual({
      limit: 50,
      sort: "updatedAt",
      q: "电池",
      filter: "low",
      roomId: "room-1",
      category: "数码",
    });
  });

  it("低库存作用域把固定筛选传给服务端", () => {
    const state = parseItemsUrlState(parse(""), "low-stock");
    expect(itemsQueryFromState(state).filter).toBe("low");
  });
});

describe("筛选与游标栈", () => {
  it("任何筛选变化都清空游标栈", () => {
    const base = {
      ...defaultItemsState(),
      cursor: "c5",
      prev: ["c0", "c2"],
    };
    for (const next of [setSearch(base, "电池"), setFilter(base, "low"), setSort(base, "name")]) {
      expect(next.cursor).toBeNull();
      expect(next.prev).toEqual([]);
    }
  });

  it("相同排序不重置游标", () => {
    const base = { ...defaultItemsState(), cursor: "c5", prev: ["c0"] };
    expect(setSort(base, "updatedAt")).toBe(base);
  });

  it("游标前置/返回形成栈", () => {
    const first = { ...defaultItemsState(), cursor: "c1", prev: [""] };
    const second = nextPage(first, "c2");
    expect(second.cursor).toBe("c2");
    expect(second.prev).toEqual(["", "c1"]);
    const back = prevPage(second);
    expect(back.cursor).toBe("c1");
    expect(back.prev).toEqual([""]);
    const toFirst = prevPage(back);
    expect(toFirst.cursor).toBeNull();
    expect(toFirst.prev).toEqual([]);
    expect(canGoPrev(toFirst)).toBe(false);
  });

  it("没有下一页时保持状态", () => {
    const state = defaultItemsState();
    expect(nextPage(state, null)).toBe(state);
  });

  it("URL 往返保留「回到第一页」的游标栈（prev= 空串不丢失）", () => {
    const second = nextPage(defaultItemsState(), "c1");
    expect(canGoPrev(second)).toBe(true);
    const params = buildItemsSearchParams(second);
    // 第一页起点序列化为空字符串；必须能被解析回来，否则「上一页」永远不可用。
    expect(params.get("prev")).toBe("");
    const roundTripped = parseItemsUrlState(params);
    expect(canGoPrev(roundTripped)).toBe(true);
    const back = prevPage(roundTripped);
    expect(back.cursor).toBeNull();
    expect(back.prev).toEqual([]);
  });

  it("每页条数只接受契约允许值", () => {
    expect(setLimit(defaultItemsState(), 100).limit).toBe(100);
    expect(setLimit(defaultItemsState(), 10).limit).toBe(50);
  });

  it("清除筛选保留排序、密度与每页条数", () => {
    const state = {
      ...defaultItemsState(),
      q: "电池",
      filter: "low" as const,
      room: "r1",
      category: "数码",
      sort: "name" as const,
      density: "compact" as const,
      limit: 25,
      cursor: "c9",
      prev: ["c0"],
    };
    expect(clearItemsFilters(state)).toMatchObject({
      q: "",
      filter: "",
      room: null,
      category: null,
      sort: "name",
      density: "compact",
      limit: 25,
      cursor: null,
      prev: [],
    });
  });

  it("活跃筛选判定包含总览跳转参数", () => {
    expect(hasActiveItemsFilters(defaultItemsState())).toBe(false);
    expect(hasActiveItemsFilters(defaultItemsState("low-stock"), "low-stock")).toBe(false);
    expect(hasActiveItemsFilters(setLocationFilters(defaultItemsState(), { room: "r1" }))).toBe(true);
    expect(hasActiveItemsFilters(setFilter(defaultItemsState(), "inbox"))).toBe(true);
  });

  it("选中项只改 item 字段", () => {
    const state = setSelectedItem(defaultItemsState(), "it-1");
    expect(state.item).toBe("it-1");
    expect(state.cursor).toBeNull();
  });
});

describe("取值判定", () => {
  it("筛选/排序/密度白名单", () => {
    expect(isItemsFilter("low")).toBe(true);
    expect(isItemsFilter("trash")).toBe(false);
    expect(isItemsSort("name")).toBe(true);
    expect(isItemsSort("price")).toBe(false);
    expect(isItemsDensity("compact")).toBe(true);
    expect(isItemsDensity("huge")).toBe(false);
  });

  it("排序展示方向：名称升序，时间倒序", () => {
    expect(sortDirectionOf("name")).toBe("asc");
    expect(sortDirectionOf("updatedAt")).toBe("desc");
    expect(sortDirectionOf("createdAt")).toBe("desc");
  });
});

describe("列定义", () => {
  it("列顺序、对齐与宽度符合设计契约", () => {
    expect(ITEMS_COLUMN_META.map((column) => column.id)).toEqual([
      "name",
      "category",
      "location",
      "stock",
      "status",
      "updatedAt",
      "actions",
    ]);
    expect(ITEMS_COLUMN_META.find((column) => column.id === "stock")?.align).toBe("right");
    expect(ITEMS_COLUMN_META.find((column) => column.id === "name")?.minWidth).toBe(200);
    // 1440 宽 + Inspector 常驻时表格可用宽度约 784px，全部列合计需 ≤ 776px 避免出现横向滚动。
    const totalWidth = ITEMS_COLUMN_META.reduce(
      (sum, column) => sum + (column.width ?? column.minWidth ?? 0),
      0,
    );
    expect(totalWidth).toBeLessThanOrEqual(776);
  });

  it("窄档只隐藏分类与更新时间两个低优先列", () => {
    expect(
      ITEMS_COLUMN_META.filter((column) => column.priority === "low").map((column) => column.id),
    ).toEqual(["category", "updatedAt"]);
  });

  it("只有服务端白名单列可排序", () => {
    expect(ITEMS_COLUMN_META.filter((column) => column.sortable).map((column) => column.id)).toEqual([
      "name",
      "updatedAt",
    ]);
    expect(isSortableItemsColumn("name")).toBe(true);
    expect(isSortableItemsColumn("updatedAt")).toBe(true);
    expect(isSortableItemsColumn("stock")).toBe(false);
    expect(isSortableItemsColumn("unknown")).toBe(false);
  });
});

describe("展示格式化", () => {
  const now = Date.parse("2026-11-10T12:00:00Z");
  it("更新时间按 7 天窗口切换相对时间与日期", () => {
    expect(formatUpdatedAt("2026-11-10T11:59:30Z", now)).toBe("刚刚");
    expect(formatUpdatedAt("2026-11-10T11:30:00Z", now)).toBe("30 分钟前");
    expect(formatUpdatedAt("2026-11-10T09:00:00Z", now)).toBe("3 小时前");
    expect(formatUpdatedAt("2026-11-08T12:00:00Z", now)).toBe("2 天前");
    // 记录型时间统一为 `YYYY-MM-DD HH:mm`（不显示秒），不再只给日期。
    expect(formatUpdatedAt("2026-10-01T00:00:00Z", now)).toMatch(
      /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/u,
    );
  });

  it("非法时间原样返回", () => {
    expect(formatUpdatedAt("not-a-time", now)).toBe("not-a-time");
  });

  it("分类路径取叶子节点", () => {
    expect(categoryLeaf("厨房 / 清洁")).toBe("清洁");
    expect(categoryLeaf("数码")).toBe("数码");
    expect(categoryLeaf(null)).toBe("未分类");
  });

  it("库存型展示剩余量、百分比与低库存", () => {
    const view = itemStockView({
      quantity: 4,
      unit: "瓶",
      inventory: {
        itemId: "i1",
        total: 12,
        remaining: 3,
        unit: "瓶",
        lowThreshold: 4,
        effectiveThreshold: 4,
        low: true,
        version: 1,
        updatedAt: "2026-11-10T00:00:00Z",
      },
    });
    expect(view).toEqual({
      kind: "inventory",
      remaining: 3,
      total: 12,
      unit: "瓶",
      percent: 25,
      low: true,
      threshold: 4,
    });
  });

  it("非库存型只展示数量", () => {
    expect(itemStockView({ quantity: 2, unit: "件", inventory: null })).toEqual({
      kind: "quantity",
      quantity: 2,
      unit: "件",
    });
  });

  it("状态徽标映射语义色调", () => {
    expect(itemStatusBadge("stored")).toEqual({ label: "在库", tone: "ok" });
    expect(itemStatusBadge("lost")).toEqual({ label: "遗失", tone: "danger" });
    expect(itemStatusBadge("lent").tone).toBe("warn");
    expect(itemStatusBadge("unknown-status").tone).toBe("muted");
  });

  it("缩略图主图优先，其次模型缩略", () => {
    expect(
      itemThumbUrl({
        photos: [
          {
            id: "p1",
            fileId: "file-1",
            url: "/p1.jpg",
            thumbUrl: "/p1-thumb.jpg",
            isPrimary: true,
            sortOrder: 0,
            width: null,
            height: null,
          },
        ],
        model: null,
      }),
    ).toBe("/p1-thumb.jpg");
    expect(
      itemThumbUrl({
        photos: [],
        model: { modelId: "m", modelName: "示例", scope: null, revisionDigest: null, currentRevisionDigest: null, thumbUrl: "/m.png", manifestUrl: null, overrides: {}, resolvedStatus: "unavailable", unavailableReason: "asset_missing" },
      }),
    ).toBe("/m.png");
    expect(itemThumbUrl({ photos: [], model: null })).toBeNull();
  });
});

describe("位置投影", () => {
  const tree = {
    rooms: [
      {
        id: "room-1",
        name: "书房",
        sortOrder: 0,
        cabinets: [
          {
            id: "cab-1",
            name: "抽屉柜",
            template: "drawer",
            structureRevision: 1,
            cells: [
              {
                key: "cell-1",
                label: "中区 · 抽屉 3",
                containers: [
                  {
                    id: "container-1",
                    name: "电池盒",
                    depth: 0,
                    itemCount: 2,
                    children: [
                      { id: "container-2", name: "分隔层", depth: 1, itemCount: 1 },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
    inbox: { itemCount: 0, containerCount: 0 },
  } as unknown as LocationTreeResponse;

  it("格位内物品投影为房间 · 柜子 / 格位", () => {
    const index = buildLocationIndex(tree);
    const view = resolveItemLocation({ cellKey: "cell-1", containerId: null }, index);
    expect(view.primary).toBe("书房 · 抽屉柜");
    expect(view.secondary).toBe("中区 · 抽屉 3");
    expect(view.inbox).toBe(false);
    expect(view.missing).toBe(false);
  });

  it("收纳盒内物品补充容器名", () => {
    const index = buildLocationIndex(tree);
    const view = resolveItemLocation({ cellKey: "cell-1", containerId: "container-1" }, index);
    expect(view.secondary).toBe("中区 · 抽屉 3 · 电池盒");
    expect(view.containerName).toBe("电池盒");
  });

  it("子盒内物品补充父盒与子盒名称", () => {
    const index = buildLocationIndex(tree);
    const view = resolveItemLocation({ cellKey: null, containerId: "container-2" }, index);
    expect(view.secondary).toBe("中区 · 抽屉 3 · 电池盒 / 分隔层");
    expect(view.containerName).toBe("电池盒 / 分隔层");
    expect(view.missing).toBe(false);
  });

  it("无位置的物品显式标记待归位", () => {
    const index = buildLocationIndex(tree);
    const view = resolveItemLocation({ cellKey: null, containerId: null }, index);
    expect(view.inbox).toBe(true);
    expect(view.primary).toBe("待归位");
  });

  it("位置树里找不到的格位标记已删除而不是空白", () => {
    const index = buildLocationIndex(tree);
    const view = resolveItemLocation({ cellKey: "cell-gone", containerId: null }, index);
    expect(view.primary).toBe("位置已删除");
    expect(view.missing).toBe(true);
  });

  it("位置树未加载时给出解析中状态", () => {
    const view = resolveItemLocation({ cellKey: "cell-1", containerId: null }, undefined);
    expect(view.primary).toBe("位置解析中…");
  });
});

describe("新建物品", () => {
  it("默认草稿：数量 1、单位件、未分类", () => {
    expect(EMPTY_ITEM_CREATE_DRAFT).toMatchObject({
      name: "",
      categoryId: null,
      tagIds: [],
      quantity: "1",
      unit: "件",
      brand: "",
      purchaseDate: "",
      warrantyUntil: "",
      expiresAt: "",
      description: "",
    });
  });

  it("最小合法输入映射为待归位创建请求", () => {
    const validation = itemCreateRequestFromDraft({
      ...EMPTY_ITEM_CREATE_DRAFT,
      name: "  折叠水桶  ",
    });
    expect(validation.ok).toBe(true);
    if (!validation.ok) return;
    expect(validation.request).toEqual({
      name: "折叠水桶",
      description: null,
      categoryId: null,
      tagIds: [],
      quantity: 1,
      unit: "件",
      brand: null,
      specs: [],
      attributes: {},
      purchaseDate: null,
      warrantyUntil: null,
      expiresAt: null,
      placement: { inbox: true },
      photoFileIds: [],
      lots: [],
    });
  });

  it("完整输入：分类/标签写实体关联，日期写入 PATCH 字段", () => {
    const validation = itemCreateRequestFromDraft({
      ...EMPTY_ITEM_CREATE_DRAFT,
      name: "  户外头灯 ",
      categoryId: "category-1",
      tagIds: ["tag-1", "tag-2"],
      quantity: "2",
      unit: "个",
      brand: "  山野 ",
      purchaseDate: "2026-01-02",
      warrantyUntil: "2027-01-02",
      expiresAt: "2027-06-30",
      description: "  常用露营装备  ",
    });
    expect(validation.ok).toBe(true);
    if (!validation.ok) return;
    expect(validation.request).toMatchObject({
      name: "户外头灯",
      description: "常用露营装备",
      quantity: 2,
      unit: "个",
      brand: "山野",
      categoryId: "category-1",
      tagIds: ["tag-1", "tag-2"],
      purchaseDate: "2026-01-02",
      warrantyUntil: "2027-01-02",
      expiresAt: "2027-06-30",
      placement: { inbox: true },
      specs: [],
      attributes: {},
    });
  });

  it("名称为空或超长时报错", () => {
    const empty = itemCreateRequestFromDraft({ ...EMPTY_ITEM_CREATE_DRAFT, name: "   " });
    expect(empty.ok).toBe(false);
    if (!empty.ok) expect(empty.errors.join()).toContain("请填写物品名称");

    const tooLong = itemCreateRequestFromDraft({
      ...EMPTY_ITEM_CREATE_DRAFT,
      name: "名".repeat(ITEM_CREATE_LIMITS.name + 1),
    });
    expect(tooLong.ok).toBe(false);
  });

  it.each(["0", "1.5", "abc", "10000", ""])("数量 %s 非法", (quantity) => {
    const validation = itemCreateRequestFromDraft({ ...EMPTY_ITEM_CREATE_DRAFT, name: "水杯", quantity });
    expect(validation.ok).toBe(false);
  });

  it("数量边界 1 与 9999 合法", () => {
    expect(itemCreateRequestFromDraft({ ...EMPTY_ITEM_CREATE_DRAFT, name: "水杯", quantity: "1" }).ok).toBe(true);
    expect(itemCreateRequestFromDraft({ ...EMPTY_ITEM_CREATE_DRAFT, name: "水杯", quantity: "9999" }).ok).toBe(true);
  });

  it("单位为空或超长时报错", () => {
    expect(itemCreateRequestFromDraft({ ...EMPTY_ITEM_CREATE_DRAFT, name: "水杯", unit: "" }).ok).toBe(false);
    expect(
      itemCreateRequestFromDraft({
        ...EMPTY_ITEM_CREATE_DRAFT,
        name: "水杯",
        unit: "单".repeat(ITEM_CREATE_LIMITS.unit + 1),
      }).ok,
    ).toBe(false);
  });

  it("品牌与描述超长时报错，边界长度合法", () => {
    expect(
      itemCreateRequestFromDraft({
        ...EMPTY_ITEM_CREATE_DRAFT,
        name: "水杯",
        brand: "牌".repeat(ITEM_CREATE_LIMITS.brand + 1),
      }).ok,
    ).toBe(false);
    expect(
      itemCreateRequestFromDraft({
        ...EMPTY_ITEM_CREATE_DRAFT,
        name: "水杯",
        brand: "牌".repeat(ITEM_CREATE_LIMITS.brand),
      }).ok,
    ).toBe(true);
    expect(
      itemCreateRequestFromDraft({
        ...EMPTY_ITEM_CREATE_DRAFT,
        name: "水杯",
        description: "字".repeat(ITEM_CREATE_LIMITS.description + 1),
      }).ok,
    ).toBe(false);
    expect(
      itemCreateRequestFromDraft({
        ...EMPTY_ITEM_CREATE_DRAFT,
        name: "水杯",
        description: "字".repeat(ITEM_CREATE_LIMITS.description),
      }).ok,
    ).toBe(true);
  });

  it("日期格式与标签数量在客户端先校验", () => {
    const badDate = itemCreateRequestFromDraft({
      ...EMPTY_ITEM_CREATE_DRAFT,
      name: "水杯",
      purchaseDate: "2026/01/02",
    });
    expect(badDate.ok).toBe(false);
    if (!badDate.ok) expect(badDate.errors.join()).toContain("YYYY-MM-DD");

    const manyTags = itemCreateRequestFromDraft({
      ...EMPTY_ITEM_CREATE_DRAFT,
      name: "水杯",
      tagIds: Array.from({ length: 21 }, (_, index) => `tag-${index}`),
    });
    expect(manyTags.ok).toBe(false);
    if (!manyTags.ok) expect(manyTags.errors.join()).toContain("标签最多 20 个");
  });
});
