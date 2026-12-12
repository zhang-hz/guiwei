/**
 * 总览纯逻辑测试：KPI 派生、分布条宽度/占比、模型/存储摘要、深链与空家庭判定。
 */
import { describe, expect, it } from "vitest";

import type { AdminStatsResponse } from "@guiwei/shared";

import {
  adminHref,
  buildCategoryDistribution,
  buildModelSummary,
  buildOverviewKpis,
  buildRoomDistribution,
  buildStorageSummary,
  expiringRows,
  generatedAtText,
  isOverviewEmpty,
  itemsHref,
  categoryTarget,
  lowStockQuantityText,
  lowStockRows,
  roomTarget,
} from "./overview-model";

const EMPTY_ITEM_SUMMARY: AdminStatsResponse["lowStock"][number] = {
  id: "item-1",
  name: "5 号电池",
  categoryPath: "数码 / 电池",
  quantity: 4,
  unit: "节",
  status: "stored",
  cellKey: "cell-1",
  containerId: null,
  photos: [],
  model: null,
  isFavorite: false,
  inventory: {
    itemId: "item-1",
    total: 6,
    remaining: 4,
    unit: "节",
    lowThreshold: null,
    effectiveThreshold: 4,
    low: true,
    version: 1,
    updatedAt: "2026-11-10T00:00:00Z",
  },
  deletedAt: null,
  purgeAt: null,
  deletedBy: null,
  version: 3,
  updatedAt: "2026-11-10T00:00:00Z",
};

const STATS: AdminStatsResponse = {
  counts: {
    rooms: 4,
    cabinets: 5,
    items: 91,
    inboxItems: 0,
    inboxContainers: 1,
    lowStock: 3,
    expiring: 2,
  },
  byCategory: [
    { category: "厨房", count: 19 },
    { category: "衣物", count: 13 },
    { category: "书籍", count: 10 },
    { category: "家居", count: 9 },
    { category: "鞋包", count: 9 },
    { category: "其它", count: 31 },
  ],
  byRoom: [
    { roomId: "room-1", roomName: "玄关", itemCount: 12, cabinetCount: 1 },
    { roomId: "room-2", roomName: "厨房", itemCount: 21, cabinetCount: 2 },
    { roomId: "room-3", roomName: "书房", itemCount: 39, cabinetCount: 2 },
  ],
  lowStock: [EMPTY_ITEM_SUMMARY],
  expiring: [EMPTY_ITEM_SUMMARY],
  model: { entries: 12, byStatus: { published: 7, draft: 5 }, placeholderRate: 0.25, coverage: 0.5 },
  storage: { mediaBytes: 2048, fileCount: 12, diskUsedRatio: 0.42 },
  updatedAt: "2026-11-10T10:30:00Z",
};

describe("深链构造", () => {
  it("只保留有值参数且带 /admin 前缀", () => {
    expect(itemsHref()).toBe("/admin/items");
    expect(itemsHref({ filter: "inbox", q: null, room: "" })).toBe("/admin/items?filter=inbox");
    expect(itemsHref({ filter: "low", item: "it-1" })).toBe("/admin/items?filter=low&item=it-1");
  });

  it("路径可带查询参数", () => {
    expect(adminHref("/admin/low-stock", { q: "电池" })).toBe(
      "/admin/low-stock?q=%E7%94%B5%E6%B1%A0",
    );
  });

  it("房间/分类跳转进入物品视图筛选", () => {
    expect(roomTarget("room-2")).toBe("/admin/items?room=room-2");
    expect(categoryTarget("厨房")).toBe("/admin/items?category=%E5%8E%A8%E6%88%BF");
  });
});

describe("buildOverviewKpis", () => {
  it("KPI 顺序、单位与跳转目标符合信息架构", () => {
    const kpis = buildOverviewKpis(STATS);
    expect(kpis.map((kpi) => kpi.id)).toEqual([
      "items",
      "rooms",
      "cabinets",
      "inbox",
      "low-stock",
      "expiring",
    ]);
    expect(kpis[0]).toMatchObject({ value: 91, unit: "件", target: "/admin/items" });
    expect(kpis[3].target).toBe("/admin/items?filter=inbox");
    expect(kpis[4].target).toBe("/admin/low-stock");
    expect(kpis[5].target).toBe("/admin/items?filter=expiring");
  });

  it("待归位与低库存为 0 时给出事实文案", () => {
    const kpis = buildOverviewKpis({
      ...STATS,
      counts: { ...STATS.counts, inboxItems: 0, lowStock: 0, expiring: 0 },
    });
    expect(kpis[3].hint).toBe("全部已归位");
    expect(kpis[4].hint).toBe("全部高于补货线");
    expect(kpis[5].hint).toBe("暂无临期物品");
  });
});

describe("分布条", () => {
  it("房间分布按最大房间换算宽度并给出占比", () => {
    const rows = buildRoomDistribution(STATS);
    expect(rows).toHaveLength(3);
    expect(rows[2]).toMatchObject({ id: "room-3", label: "书房", count: 39, percent: 100 });
    expect(rows[0].percent).toBe(Math.max(4, Math.round((12 / 39) * 100)));
    expect(rows[0].shareText).toMatch(/%$/u);
  });

  it("房间分布支持条数限制", () => {
    expect(buildRoomDistribution(STATS, 2)).toHaveLength(2);
  });

  it("分类分布把前 N 类之外聚合为其他", () => {
    const { rows, otherCount, totalCategories } = buildCategoryDistribution(STATS, 5);
    expect(totalCategories).toBe(6);
    expect(otherCount).toBe(31);
    expect(rows).toHaveLength(6);
    expect(rows[5]).toMatchObject({ id: "__other__", label: "其他", count: 31 });
  });

  it("分类不超过上限时不追加其他行", () => {
    const { rows, otherCount } = buildCategoryDistribution(STATS, 10);
    expect(rows).toHaveLength(6);
    expect(otherCount).toBe(0);
  });
});

describe("摘要", () => {
  it("模型摘要复用服务端字段", () => {
    expect(buildModelSummary(STATS)).toEqual({
      entries: 12,
      placeholderRateText: "25%",
      coverageText: "50%",
      publishedCount: 7,
    });
  });

  it("覆盖率为空时显示占位符", () => {
    const summary = buildModelSummary({
      ...STATS,
      model: { ...STATS.model, coverage: null },
    });
    expect(summary.coverageText).toBe("—");
  });

  it("存储摘要做字节格式化", () => {
    expect(buildStorageSummary(STATS)).toEqual({
      mediaBytesText: "2.0 KB",
      fileCount: 12,
      diskUsedText: "42%",
    });
  });

  it("生成时间可展示", () => {
    expect(generatedAtText("2026-11-10T10:30:00Z")).not.toBe("—");
  });
});

describe("列表与空态", () => {
  it("空家庭判定", () => {
    expect(isOverviewEmpty(STATS)).toBe(false);
    expect(
      isOverviewEmpty({
        ...STATS,
        counts: { ...STATS.counts, rooms: 0, cabinets: 0, items: 0 },
      }),
    ).toBe(true);
  });

  it("低库存/临期列表直接消费服务端结果", () => {
    expect(lowStockRows(STATS)).toHaveLength(1);
    expect(expiringRows(STATS)).toHaveLength(1);
  });

  it("低库存数量文案", () => {
    expect(lowStockQuantityText(EMPTY_ITEM_SUMMARY)).toBe("剩余 4/6 节");
    expect(lowStockQuantityText({ ...EMPTY_ITEM_SUMMARY, inventory: null })).toBe("4 节");
  });
});
