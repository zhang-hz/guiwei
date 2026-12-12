import { QueryClient } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { DataSource } from "../datasource/types";
import type { ReadResult } from "../http/types";
import {
  prefetchIntentPageQueries,
  prefetchPushPageQueries,
  prefetchTabQueries,
  shouldDeferWarmup,
} from "./prefetch";
import { QK } from "./query-keys";

/** 构造成功的读结果：预热不携带 ETag，成功路径固定 notModified=false。 */
function ok<T>(data: T): ReadResult<T> {
  return { data, etag: null, notModified: false };
}

interface FakeReads {
  homeSummary: ReturnType<typeof vi.fn>;
  rooms: ReturnType<typeof vi.fn>;
  cabinets: ReturnType<typeof vi.fn>;
  family: ReturnType<typeof vi.fn>;
  members: ReturnType<typeof vi.fn>;
  preferences: ReturnType<typeof vi.fn>;
  locationTree: ReturnType<typeof vi.fn>;
  itemsList: ReturnType<typeof vi.fn>;
  itemGet: ReturnType<typeof vi.fn>;
  itemHistory: ReturnType<typeof vi.fn>;
  notifyList: ReturnType<typeof vi.fn>;
  reminders: ReturnType<typeof vi.fn>;
}

/** 只实现预热用到的端口；其余 DataSource 能力由类型断言省略（不参与被测逻辑）。 */
function createFakeDataSource(): { dataSource: DataSource; reads: FakeReads } {
  const reads: FakeReads = {
    homeSummary: vi.fn(async () => ok({ counts: { items: 1 } })),
    rooms: vi.fn(async () => ok({ items: [{ id: "room-1" }] })),
    cabinets: vi.fn(async () => ok({ items: [{ id: "cab-1" }] })),
    family: vi.fn(async () => ok({ family: { id: "family-1" } })),
    members: vi.fn(async () => ok({ items: [{ id: "member-1" }] })),
    preferences: vi.fn(async () => ok({ preferences: { mutedKinds: [] } })),
    locationTree: vi.fn(async () => ok({ rooms: [], inbox: { itemCount: 0, containerCount: 0 } })),
    itemsList: vi.fn(async () => ok({ items: [{ id: "item-1" }], hasMore: false, nextCursor: null })),
    itemGet: vi.fn(async () => ok({ item: { id: "item-1" } })),
    itemHistory: vi.fn(async () => ok({ items: [], hasMore: false, nextCursor: null })),
    notifyList: vi.fn(async () => ok({ items: [], unreadCount: 0, hasMore: false, nextCursor: null })),
    reminders: vi.fn(async () => ok({ items: [] })),
  };
  const dataSource = {
    home: { summary: reads.homeSummary },
    rooms: { list: reads.rooms },
    cabinets: { list: reads.cabinets, getLocationTree: reads.locationTree },
    family: {
      get: reads.family,
      listMembers: reads.members,
      getPreferences: reads.preferences,
    },
    items: {
      list: reads.itemsList,
      get: reads.itemGet,
      history: reads.itemHistory,
    },
    notify: {
      list: reads.notifyList,
      listReminders: reads.reminders,
    },
  } as unknown as DataSource;
  return { dataSource, reads };
}

function createQueryClient(): QueryClient {
  // 测试里关闭重试：失败路径应为「静默且立即返回」，重试只会拖慢断言。
  return new QueryClient({ defaultOptions: { queries: { retry: false } } });
}

/** 页面使用的待归位查询键（必须与 features/item/queries 一致，预热才有意义）。 */
const INBOX_KEY = [
  ...QK.items.list({ key: "inbox", inbox: true, limit: 20, sort: "updatedAt" }),
  "infinite",
];
/** 页面使用的通知列表查询键（默认「全部」筛选）。 */
const NOTIFY_KEY = [...QK.notify.list({ filter: "all", kind: "all" }), "infinite"];
/** 物品历史查询键（分页）。 */
const HISTORY_KEY = [...QK.items.history("item-1"), "infinite"];

describe("预取网络门控", () => {
  it("未提供网络提示时按不限流处理", () => {
    expect(shouldDeferWarmup(undefined)).toBe(false);
    expect(shouldDeferWarmup(null)).toBe(false);
    expect(shouldDeferWarmup({})).toBe(false);
  });

  it("saveData 与 2G/慢 2G 时推迟预取", () => {
    expect(shouldDeferWarmup({ saveData: true })).toBe(true);
    expect(shouldDeferWarmup({ effectiveType: "slow-2g" })).toBe(true);
    expect(shouldDeferWarmup({ effectiveType: "2g" })).toBe(true);
  });

  it("3G/4G 与明确关闭省流时照常预取", () => {
    expect(shouldDeferWarmup({ effectiveType: "3g" })).toBe(false);
    expect(shouldDeferWarmup({ effectiveType: "4g", saveData: false })).toBe(false);
  });
});

describe("Tab 固定查询预热", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("空闲预热写入与页面相同的查询键，并使页面查询命中缓存", async () => {
    const client = createQueryClient();
    const { dataSource, reads } = createFakeDataSource();

    await prefetchTabQueries(client, dataSource);

    expect(reads.homeSummary).toHaveBeenCalledTimes(1);
    expect(reads.rooms).toHaveBeenCalledTimes(1);
    expect(reads.cabinets).toHaveBeenCalledTimes(1);
    expect(reads.family).toHaveBeenCalledTimes(1);
    expect(reads.members).toHaveBeenCalledTimes(1);

    expect(client.getQueryData(QK.home.summary)).toEqual({ counts: { items: 1 } });
    expect(client.getQueryData(QK.rooms)).toEqual({ items: [{ id: "room-1" }] });
    expect(client.getQueryData(QK.cabinets.list)).toEqual({ items: [{ id: "cab-1" }] });
    expect(client.getQueryData(QK.family.settings)).toEqual({ family: { id: "family-1" } });
    expect(client.getQueryData(QK.family.members)).toEqual({ items: [{ id: "member-1" }] });
  });

  it("核心可变资源（staleTime=0）二次预热会重新校验；低变更资源命中新鲜缓存不重复请求", async () => {
    const client = createQueryClient();
    const { dataSource, reads } = createFakeDataSource();
    await prefetchTabQueries(client, dataSource);
    await prefetchTabQueries(client, dataSource);
    // 首页/房间/柜体属于「挂载即校验」的核心可变资源：预热语义与页面一致，每次都向服务端校验。
    expect(reads.homeSummary).toHaveBeenCalledTimes(2);
    expect(reads.rooms).toHaveBeenCalledTimes(2);
    expect(reads.cabinets).toHaveBeenCalledTimes(2);
    // 家庭设置/成员保留 60s 新鲜度：预热两次只读一次。
    expect(reads.family).toHaveBeenCalledTimes(1);
    expect(reads.members).toHaveBeenCalledTimes(1);
  });

  it("单个查询失败时静默返回，其余查询仍写入缓存，不产生 console.error", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const client = createQueryClient();
    const { dataSource, reads } = createFakeDataSource();
    reads.members.mockRejectedValueOnce(new Error("家庭成员读取失败"));

    await expect(prefetchTabQueries(client, dataSource)).resolves.toBeUndefined();

    expect(client.getQueryData(QK.home.summary)).toBeDefined();
    expect(client.getQueryData(QK.family.members)).toBeUndefined();
    expect(consoleError).not.toHaveBeenCalled();
  });

  it("全部查询失败也不会向外抛错（预取是纯优化）", async () => {
    const client = createQueryClient();
    const { dataSource, reads } = createFakeDataSource();
    const failure = new Error("离线");
    for (const read of Object.values(reads)) read.mockRejectedValueOnce(failure);

    await expect(prefetchTabQueries(client, dataSource)).resolves.toBeUndefined();
    expect(client.getQueryData(QK.home.summary)).toBeUndefined();
  });
});

describe("推入页基础查询预热", () => {
  it("位置树/待归位/通知/提醒以页面相同的缓存形状写入", async () => {
    const client = createQueryClient();
    const { dataSource, reads } = createFakeDataSource();

    await prefetchPushPageQueries(client, dataSource);

    expect(client.getQueryData(QK.locations.tree({ withContainers: true }))).toEqual({
      rooms: [],
      inbox: { itemCount: 0, containerCount: 0 },
    });
    expect(client.getQueryData(QK.notify.reminders)).toEqual({ items: [] });
    expect(client.getQueryData(QK.me.preferences)).toEqual({ preferences: { mutedKinds: [] } });
    // 分页查询必须是 useInfiniteQuery 期望的 { pages, pageParams } 形状。
    expect(client.getQueryData(INBOX_KEY)).toEqual({
      pages: [{ items: [{ id: "item-1" }], hasMore: false, nextCursor: null }],
      pageParams: [null],
    });
    expect(client.getQueryData(NOTIFY_KEY)).toEqual({
      pages: [{ items: [], unreadCount: 0, hasMore: false, nextCursor: null }],
      pageParams: [null],
    });
    expect(reads.itemsList).toHaveBeenCalledTimes(1);
    expect(reads.notifyList).toHaveBeenCalledTimes(1);
  });

  it("分页查询失败静默，其它基础查询仍然写入", async () => {
    const client = createQueryClient();
    const { dataSource, reads } = createFakeDataSource();
    reads.itemsList.mockRejectedValueOnce(new Error("离线"));
    reads.notifyList.mockRejectedValueOnce(new Error("离线"));

    await expect(prefetchPushPageQueries(client, dataSource)).resolves.toBeUndefined();

    expect(client.getQueryData(INBOX_KEY)).toBeUndefined();
    expect(client.getQueryData(QK.locations.tree({ withContainers: true }))).toBeDefined();
  });
});

describe("交互意图预取", () => {
  it("/items/:id 预取详情、位置树与历史首页（历史使用分页缓存形状）", async () => {
    const client = createQueryClient();
    const { dataSource, reads } = createFakeDataSource();

    await prefetchIntentPageQueries(client, dataSource, "/items/item-1");

    expect(reads.itemGet).toHaveBeenCalledWith("item-1", expect.anything());
    expect(client.getQueryData(QK.items.detail("item-1"))).toEqual({ item: { id: "item-1" } });
    expect(client.getQueryData(QK.locations.tree({ withContainers: true }))).toBeDefined();
    expect(client.getQueryData(HISTORY_KEY)).toEqual({
      pages: [{ items: [], hasMore: false, nextCursor: null }],
      pageParams: [null],
    });
  });

  it("/inbox 预取待归位首屏与位置树", async () => {
    const client = createQueryClient();
    const { dataSource, reads } = createFakeDataSource();
    await prefetchIntentPageQueries(client, dataSource, "/inbox");
    expect(client.getQueryData(INBOX_KEY)).toBeDefined();
    expect(client.getQueryData(QK.locations.tree({ withContainers: true }))).toBeDefined();
    expect(reads.itemsList).toHaveBeenCalledTimes(1);
  });

  it("/notifications 预取通知首屏、提醒规则与通知偏好", async () => {
    const client = createQueryClient();
    const { dataSource } = createFakeDataSource();
    await prefetchIntentPageQueries(client, dataSource, "/notifications");
    expect(client.getQueryData(NOTIFY_KEY)).toBeDefined();
    expect(client.getQueryData(QK.notify.reminders)).toBeDefined();
    expect(client.getQueryData(QK.me.preferences)).toBeDefined();
  });

  it("不在预取范围内的路径不发起请求", async () => {
    const client = createQueryClient();
    const { dataSource, reads } = createFakeDataSource();
    await prefetchIntentPageQueries(client, dataSource, "/spaces");
    await prefetchIntentPageQueries(client, dataSource, "/cabinets/cab-1");
    expect(reads.itemsList).not.toHaveBeenCalled();
    expect(reads.itemGet).not.toHaveBeenCalled();
    expect(reads.notifyList).not.toHaveBeenCalled();
  });

  it("详情读取失败时静默返回，不产生未处理 rejection 或 console.error", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const client = createQueryClient();
    const { dataSource, reads } = createFakeDataSource();
    reads.itemGet.mockRejectedValueOnce(new Error("离线"));
    reads.itemHistory.mockRejectedValueOnce(new Error("离线"));

    await expect(
      prefetchIntentPageQueries(client, dataSource, "/items/item-1"),
    ).resolves.toBeUndefined();
    expect(consoleError).not.toHaveBeenCalled();
    consoleError.mockRestore();
  });
});
