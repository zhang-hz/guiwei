/**
 * 写后失效矩阵契约测试。
 *
 * 目的：用真实 `QueryClient` 预置**页面真实查询键**（与 features 读取端一致），断言写后
 * 失效矩阵确实命中这些键；防止再次出现「矩阵用无参工厂生成的尾部 null 键 → 全部 no-op，
 * 测试却绿」的实现漂移。
 *
 * 断言分三层：
 * 1. 命中：每类写必须让所有依赖它的页面查询 `isInvalidated === true`；
 * 2. 不误伤：无关资源根不得被全库式清空；
 * 3. 结构回归：任何失效过滤器都不得以 `null` 结尾（无参键 no-op 的精确形态）。
 */
import { QueryClient } from "@tanstack/react-query";
import { beforeEach, describe, expect, it } from "vitest";
import type { SceneResponse, SceneSummaryResponse } from "@guiwei/shared";

import {
  invalidateCabinetWrite,
  invalidateCatalogWrite,
  invalidateContainerWrite,
  invalidateFavoriteWrite,
  invalidateInventoryWrite,
  invalidateItemWrite,
  invalidateModelWrite,
  invalidatePhotoWrite,
  invalidateRoomWrite,
} from "./invalidation";
import {
  clearSceneConditionalCache,
  peekSceneConditionalCache,
  rememberScene,
} from "./conditional-scene-cache";
import { QK, type QueryKey } from "./query-keys";

/** 最小场景夹具（仅测试条件缓存清空，不参与渲染）。 */
const SCENE_FIXTURE = { cabinet: { id: "cab-1" }, cells: [], containers: [], items: [] } as unknown as SceneResponse;
const SUMMARY_FIXTURE = { cabinet: { id: "cab-1" }, cells: [], counts: {} } as unknown as SceneSummaryResponse;

/** 预置两档场景条件缓存。 */
function seedSceneConditionalCache(): void {
  rememberScene("cab-1", "full", { etag: 'W/"full-1"', data: SCENE_FIXTURE });
  rememberScene("cab-1", "summary", { etag: 'W/"summary-1"', data: SUMMARY_FIXTURE });
}

/** 物品列表真实键：待归位 / 物品中心 / 柜内列表 / 模型绑定候选。 */
const INBOX_LIST_KEY = [
  ...QK.items.list({ key: "inbox", inbox: true, limit: 20, sort: "updatedAt" }),
  "infinite",
];
const CENTER_LIST_KEY = [
  ...QK.items.list({ key: "center", limit: 20, sort: "updatedAt" }),
  "infinite",
];
const CABINET_ITEMS_KEY = [
  ...QK.items.list({ cabinetId: "cab-1", limit: 100, sort: "updatedAt" }),
  "infinite",
];
const MODEL_BIND_ITEMS_KEY = QK.items.list({ scope: "model-bind", limit: 20, sort: "updatedAt" });

/** 位置树两档参数（物品详情/移动选择器与批量打印各用一档）。 */
const LOCATION_TREE_WITH_CONTAINERS = QK.locations.tree({ withContainers: true });
const LOCATION_TREE_WITHOUT_CONTAINERS = QK.locations.tree({ withContainers: false });

/** 柜体场景两档 + 格位详情（挂在 `["cabinet", id]` 前缀下的派生读）。 */
const SCENE_FULL_KEY = QK.cabinets.scene("cab-1", "full");
const SCENE_SUMMARY_KEY = QK.cabinets.scene("cab-1", "summary");
const CELL_DETAIL_KEY = [...QK.cabinets.detail("cab-1"), "cell", "cab-1:r0:c0"];

/** 管理台容器列表（真实页面键带查询参数）。 */
const CONTAINER_LIST_KEY = QK.containers.list({ cabinetId: "cab-1" });

/** 模型目录/匹配两套真实键（参数对象不同）。 */
const MODEL_MATCH_KEY = QK.models.list({ match: { name: "木箱", category: "收纳" } });
const MODEL_CATALOG_KEY = QK.models.list({
  limit: 24,
  reviewStatus: "published",
  scope: "system",
});

/** 管理台物品表与标签中心真实键。 */
const ADMIN_ITEMS_KEY = [...QK.admin.items({ sort: "updatedAt", limit: 20 }), "infinite"];
const CODES_LIST_KEY = [...QK.codes.list({ limit: 20, status: "unbound" }), "infinite"];
const CODES_BY_ENTITY_KEY = QK.codes.byEntity("item", "item-1");

/** 检索/借还/通知真实键。 */
const SEARCH_KEY = [...QK.search.text("牛奶"), "infinite"];
const AI_SEARCH_KEY = QK.ai.search("牛奶");
const BORROW_LIST_KEY = [...QK.borrows.list({ status: "active" }), "infinite"];
const NOTIFY_LIST_KEY = [...QK.notify.list({ filter: "unread", kind: "all" }), "infinite"];

/** 物品详情族真实键。 */
const ITEM_DETAIL_KEY = QK.items.detail("item-1");
const ITEM_INVENTORY_KEY = QK.items.inventory("item-1");
const ITEM_LOTS_KEY = QK.items.lots("item-1");
const ITEM_FEFO_KEY = QK.items.fefo("item-1", 2);

/** 无关资源（负面断言）：目录/标签印刷记录/分类目录。 */
const LABEL_PRINTS_KEY = [...QK.labels.prints({ limit: 20 }), "infinite"];
const CATALOG_PRODUCTS_KEY = [...QK.catalog.products({ limit: 20 }), "infinite"];
const CATALOG_RESOLVE_KEY = QK.catalog.resolve("6901234567890");
const TAXONOMY_CATEGORIES_KEY = QK.taxonomy.categories;

/** 预置全部真实键的查询客户端。 */
function createSeededClient(): QueryClient {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const keys: QueryKey[] = [
    INBOX_LIST_KEY,
    CENTER_LIST_KEY,
    CABINET_ITEMS_KEY,
    MODEL_BIND_ITEMS_KEY,
    LOCATION_TREE_WITH_CONTAINERS,
    LOCATION_TREE_WITHOUT_CONTAINERS,
    SCENE_FULL_KEY,
    SCENE_SUMMARY_KEY,
    CELL_DETAIL_KEY,
    CONTAINER_LIST_KEY,
    MODEL_MATCH_KEY,
    MODEL_CATALOG_KEY,
    ADMIN_ITEMS_KEY,
    CODES_LIST_KEY,
    CODES_BY_ENTITY_KEY,
    SEARCH_KEY,
    AI_SEARCH_KEY,
    BORROW_LIST_KEY,
    NOTIFY_LIST_KEY,
    ITEM_DETAIL_KEY,
    ITEM_INVENTORY_KEY,
    ITEM_LOTS_KEY,
    ITEM_FEFO_KEY,
    LABEL_PRINTS_KEY,
    CATALOG_PRODUCTS_KEY,
    CATALOG_RESOLVE_KEY,
    TAXONOMY_CATEGORIES_KEY,
    QK.rooms,
    QK.cabinets.list,
    QK.home.summary,
    QK.admin.stats,
    QK.trash.items,
    QK.trash.cabinets,
    QK.trash.containers,
  ];
  for (const [index, key] of keys.entries()) {
    client.setQueryData(key, { seed: index });
  }
  return client;
}

/** 断言一组真实页面键都被标记为失效。 */
function expectInvalidated(client: QueryClient, keys: readonly QueryKey[]): void {
  for (const key of keys) {
    expect(client.getQueryState(key)?.isInvalidated, `应有失效：${JSON.stringify(key)}`).toBe(true);
  }
}

/** 断言一组无关资源没有被误失效。 */
function expectUntouched(client: QueryClient, keys: readonly QueryKey[]): void {
  for (const key of keys) {
    expect(client.getQueryState(key)?.isInvalidated, `不应失效：${JSON.stringify(key)}`).toBe(false);
  }
}

/** 记录一次失效调用的过滤器键。 */
async function collectFilters(run: (client: QueryClient) => Promise<void>): Promise<QueryKey[]> {
  const client = new QueryClient();
  const filters: QueryKey[] = [];
  const original = client.invalidateQueries.bind(client);
  client.invalidateQueries = ((filter?: { queryKey?: QueryKey }, options?: unknown) => {
    if (filter?.queryKey) filters.push(filter.queryKey);
    return original(filter as never, options as never);
  }) as typeof client.invalidateQueries;
  await run(client);
  return filters;
}

beforeEach(() => {
  clearSceneConditionalCache();
});

describe("失效矩阵命中真实页面键", () => {
  it("房间写：位置树两档、柜体列表、物品列表、空间页与检索都失效", async () => {
    const client = createSeededClient();
    await invalidateRoomWrite(client);
    expectInvalidated(client, [
      QK.rooms,
      LOCATION_TREE_WITH_CONTAINERS,
      LOCATION_TREE_WITHOUT_CONTAINERS,
      QK.cabinets.list,
      QK.home.summary,
      QK.admin.stats,
      INBOX_LIST_KEY,
      CENTER_LIST_KEY,
      CABINET_ITEMS_KEY,
      MODEL_BIND_ITEMS_KEY,
      SEARCH_KEY,
      CODES_LIST_KEY,
    ]);
    expectUntouched(client, [LABEL_PRINTS_KEY, CATALOG_PRODUCTS_KEY]);
  });

  it("柜体写：场景两档/格位详情、物品列表、容器列表、回收站容器、位置树、检索都失效", async () => {
    const client = createSeededClient();
    await invalidateCabinetWrite(client, { cabinetIds: ["cab-1"] });
    expectInvalidated(client, [
      QK.cabinets.list,
      SCENE_FULL_KEY,
      SCENE_SUMMARY_KEY,
      CELL_DETAIL_KEY,
      INBOX_LIST_KEY,
      CENTER_LIST_KEY,
      CABINET_ITEMS_KEY,
      MODEL_BIND_ITEMS_KEY,
      CONTAINER_LIST_KEY,
      QK.trash.cabinets,
      QK.trash.containers,
      LOCATION_TREE_WITH_CONTAINERS,
      LOCATION_TREE_WITHOUT_CONTAINERS,
      ITEM_DETAIL_KEY,
      QK.home.summary,
      QK.admin.stats,
      ADMIN_ITEMS_KEY,
      SEARCH_KEY,
      CODES_LIST_KEY,
      CODES_BY_ENTITY_KEY,
    ]);
    expectUntouched(client, [LABEL_PRINTS_KEY, CATALOG_PRODUCTS_KEY]);
  });

  it("容器写：场景、容器列表、物品列表、位置树、回收站容器、检索都失效", async () => {
    const client = createSeededClient();
    await invalidateContainerWrite(client, { cabinetIds: ["cab-1"] });
    expectInvalidated(client, [
      SCENE_FULL_KEY,
      SCENE_SUMMARY_KEY,
      CELL_DETAIL_KEY,
      CONTAINER_LIST_KEY,
      INBOX_LIST_KEY,
      CENTER_LIST_KEY,
      CABINET_ITEMS_KEY,
      QK.trash.containers,
      LOCATION_TREE_WITH_CONTAINERS,
      LOCATION_TREE_WITHOUT_CONTAINERS,
      QK.home.summary,
      QK.admin.stats,
      ADMIN_ITEMS_KEY,
      SEARCH_KEY,
      CODES_LIST_KEY,
      CODES_BY_ENTITY_KEY,
    ]);
    expectUntouched(client, [LABEL_PRINTS_KEY, CATALOG_PRODUCTS_KEY, TAXONOMY_CATEGORIES_KEY]);
  });

  it("物品写：跨柜体场景、全部物品列表、位置树、检索/AI 找物、标签、借还、通知都失效", async () => {
    const client = createSeededClient();
    await invalidateItemWrite(client, { itemId: "item-1", cabinetIds: ["cab-1"] });
    expectInvalidated(client, [
      INBOX_LIST_KEY,
      CENTER_LIST_KEY,
      CABINET_ITEMS_KEY,
      MODEL_BIND_ITEMS_KEY,
      ITEM_DETAIL_KEY,
      ITEM_INVENTORY_KEY,
      ITEM_LOTS_KEY,
      ITEM_FEFO_KEY,
      QK.trash.items,
      SCENE_FULL_KEY,
      SCENE_SUMMARY_KEY,
      CELL_DETAIL_KEY,
      LOCATION_TREE_WITH_CONTAINERS,
      LOCATION_TREE_WITHOUT_CONTAINERS,
      QK.home.summary,
      QK.admin.stats,
      ADMIN_ITEMS_KEY,
      SEARCH_KEY,
      AI_SEARCH_KEY,
      BORROW_LIST_KEY,
      NOTIFY_LIST_KEY,
      CODES_LIST_KEY,
      CODES_BY_ENTITY_KEY,
    ]);
    expectUntouched(client, [TAXONOMY_CATEGORIES_KEY, LABEL_PRINTS_KEY, CATALOG_PRODUCTS_KEY]);
  });

  it("库存写：物品详情族、物品列表、柜体场景、首页、通知、管理台都失效", async () => {
    const client = createSeededClient();
    await invalidateInventoryWrite(client, "item-1");
    expectInvalidated(client, [
      ITEM_DETAIL_KEY,
      ITEM_INVENTORY_KEY,
      ITEM_LOTS_KEY,
      ITEM_FEFO_KEY,
      INBOX_LIST_KEY,
      CENTER_LIST_KEY,
      CABINET_ITEMS_KEY,
      SCENE_FULL_KEY,
      SCENE_SUMMARY_KEY,
      QK.home.summary,
      NOTIFY_LIST_KEY,
      QK.admin.stats,
      ADMIN_ITEMS_KEY,
    ]);
  });

  it("照片写：物品详情与列表、管理台物品、柜体场景都失效", async () => {
    const client = createSeededClient();
    await invalidatePhotoWrite(client, "item-1", { cabinetIds: ["cab-1"] });
    expectInvalidated(client, [
      ITEM_DETAIL_KEY,
      INBOX_LIST_KEY,
      CENTER_LIST_KEY,
      ADMIN_ITEMS_KEY,
      SCENE_FULL_KEY,
      SCENE_SUMMARY_KEY,
    ]);
  });

  it("收藏写：只影响物品详情与列表，不失效柜体场景/管理台", async () => {
    const client = createSeededClient();
    await invalidateFavoriteWrite(client, "item-1");
    expectInvalidated(client, [ITEM_DETAIL_KEY, INBOX_LIST_KEY, CENTER_LIST_KEY]);
    expectUntouched(client, [SCENE_FULL_KEY, ADMIN_ITEMS_KEY, QK.admin.stats]);
  });

  it("模型写：模型目录两套键、物品详情、柜体场景、管理台都失效", async () => {
    const client = createSeededClient();
    await invalidateModelWrite(client, { itemId: "item-1", cabinetIds: ["cab-1"] });
    expectInvalidated(client, [
      MODEL_MATCH_KEY,
      MODEL_CATALOG_KEY,
      ITEM_DETAIL_KEY,
      SCENE_FULL_KEY,
      SCENE_SUMMARY_KEY,
      QK.admin.stats,
      ADMIN_ITEMS_KEY,
    ]);
  });

  it("商品目录写：目录列表、扫码解析与管理台失效，物品快照不失效", async () => {
    const client = createSeededClient();
    await invalidateCatalogWrite(client);
    expectInvalidated(client, [CATALOG_PRODUCTS_KEY, CATALOG_RESOLVE_KEY, QK.admin.stats]);
    expectUntouched(client, [ITEM_DETAIL_KEY, INBOX_LIST_KEY]);
  });
});

describe("失效过滤器结构回归（无参键 no-op 根因锁）", () => {
  it("矩阵产生的过滤器键不以 null 结尾（无参键 no-op 形态）", async () => {
    const writeRuns: Array<(client: QueryClient) => Promise<void>> = [
      (client) => invalidateRoomWrite(client),
      (client) => invalidateCabinetWrite(client, { cabinetIds: ["cab-1"] }),
      (client) => invalidateContainerWrite(client, { cabinetIds: ["cab-1"] }),
      (client) => invalidateItemWrite(client, { itemId: "item-1" }),
      (client) => invalidateInventoryWrite(client, "item-1"),
      (client) => invalidatePhotoWrite(client, "item-1"),
      (client) => invalidateFavoriteWrite(client, "item-1"),
      (client) => invalidateModelWrite(client, { itemId: "item-1" }),
      (client) => invalidateCatalogWrite(client),
    ];
    for (const run of writeRuns) {
      const filters = await collectFilters(run);
      expect(filters.length).toBeGreaterThan(0);
      for (const filter of filters) {
        expect(filter.at(-1)).not.toBeNull();
        expect(filter.at(-1)).not.toBeUndefined();
      }
    }
  });
});

describe("场景条件读缓存写后清理", () => {
  it("柜体/容器/房间/物品/库存/照片/模型写后清空两档场景条件缓存（不得再用旧 ETag 换 304）", async () => {
    const writes: Array<(client: QueryClient) => Promise<void>> = [
      (client) => invalidateCabinetWrite(client),
      (client) => invalidateContainerWrite(client),
      (client) => invalidateRoomWrite(client),
      (client) => invalidateItemWrite(client, { itemId: "item-1" }),
      (client) => invalidateInventoryWrite(client, "item-1"),
      (client) => invalidatePhotoWrite(client, "item-1"),
      (client) => invalidateModelWrite(client, { itemId: "item-1" }),
    ];
    for (const write of writes) {
      seedSceneConditionalCache();
      expect(peekSceneConditionalCache("cab-1", "full")).toBeDefined();
      expect(peekSceneConditionalCache("cab-1", "summary")).toBeDefined();
      await write(new QueryClient());
      expect(peekSceneConditionalCache("cab-1", "full")).toBeUndefined();
      expect(peekSceneConditionalCache("cab-1", "summary")).toBeUndefined();
    }
  });

  it("收藏写不改场景内容，不清空条件缓存（避免无谓 200 全量）", async () => {
    seedSceneConditionalCache();
    await invalidateFavoriteWrite(new QueryClient(), "item-1");
    expect(peekSceneConditionalCache("cab-1", "full")).toBeDefined();
    expect(peekSceneConditionalCache("cab-1", "summary")).toBeDefined();
  });
});
