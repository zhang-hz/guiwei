import { describe, expect, it, vi } from "vitest";

import { createAppQueryClient, STALE_TIMES } from "./query-client";
import { matchesKeyPrefix, QK } from "./query-keys";
import { createMemorySnapshotStore, readWithSnapshot, serializeQueryKey } from "./offline-cache";

describe("查询键工厂", () => {
  it("按资源前缀可整组失效", () => {
    expect(matchesKeyPrefix(QK.items.detail("a"), ["item", "a"])).toBe(true);
    expect(matchesKeyPrefix(QK.items.history("a"), ["item", "a"])).toBe(true);
    expect(matchesKeyPrefix(QK.items.detail("b"), ["item", "a"])).toBe(false);
    expect(matchesKeyPrefix(QK.items.list({ inbox: true }), ["items", "list"])).toBe(true);
  });

  it("场景键区分 summary/full 两档", () => {
    expect(QK.cabinets.scene("cab-1", "summary")).not.toEqual(QK.cabinets.scene("cab-1", "full"));
    expect(serializeQueryKey(QK.rooms)).toBe('["rooms"]');
  });

  it("列表键：不传参数返回稳定前缀，传参返回完整键", () => {
    // 无参形态必须是完整键的前缀，否则用它做失效过滤器会 no-op（无参键 no-op 根因）。
    expect(QK.items.list()).toEqual(["items", "list"]);
    expect(QK.locations.tree()).toEqual(["locations", "tree"]);
    expect(QK.containers.list()).toEqual(["containers", "list"]);
    expect(QK.models.list()).toEqual(["models", "list"]);
    expect(QK.admin.items()).toEqual(["admin", "items"]);
    expect(QK.items.list({ inbox: true })).toEqual(["items", "list", { inbox: true }]);
    for (const full of [
      QK.items.list({ inbox: true }),
      QK.locations.tree({ withContainers: true }),
      QK.containers.list({ cabinetId: "cab-1" }),
      QK.models.list({ scope: "system" }),
      QK.admin.items({ limit: 20 }),
    ]) {
      expect(matchesKeyPrefix(full, full.slice(0, -1))).toBe(true);
    }
  });

  it("域根常量是资源前缀（失效矩阵唯一引用来源）", () => {
    expect(matchesKeyPrefix(QK.cabinets.scene("cab-1", "full"), QK.roots.cabinet)).toBe(true);
    expect(matchesKeyPrefix(QK.items.detail("item-1"), QK.roots.item)).toBe(true);
    expect(matchesKeyPrefix(QK.search.text("牛奶"), QK.roots.search)).toBe(true);
    expect(matchesKeyPrefix(QK.ai.search("牛奶"), QK.roots.aiSearch)).toBe(true);
    expect(matchesKeyPrefix(QK.codes.byEntity("item", "item-1"), QK.roots.codes)).toBe(true);
    expect(matchesKeyPrefix(QK.trash.containers, QK.roots.trash)).toBe(true);
  });
});

describe("查询客户端", () => {
  it("默认新鲜度与配置生效", () => {
    const client = createAppQueryClient();
    expect(client.getDefaultOptions().queries?.staleTime).toBe(STALE_TIMES.items);
    expect(STALE_TIMES.session).toBe(300_000);
    // 核心可变资源挂载即校验；低变更资源保留显式失效 + 较长新鲜度。
    expect(STALE_TIMES.items).toBe(0);
    expect(STALE_TIMES.cabinets).toBe(0);
    expect(STALE_TIMES.scene).toBe(0);
    expect(STALE_TIMES.locations).toBe(0);
    expect(STALE_TIMES.taxonomy).toBe(120_000);
    client.clear();
  });

  it("查询错误为 401 时触发未授权回调", async () => {
    const onUnauthorized = vi.fn();
    const client = createAppQueryClient({ onUnauthorized });
    const { AppError } = await import("../http/app-error");
    const failure = new AppError({ code: "AUTH_REQUIRED", status: 401, title: "需要登录" });

    await client
      .fetchQuery({
        queryKey: QK.session,
        queryFn: async () => {
          throw failure;
        },
        retry: false,
      })
      .catch(() => undefined);

    await vi.waitFor(() => expect(onUnauthorized).toHaveBeenCalled());
    client.clear();
  });
});

describe("离线只读快照", () => {
  it("200 写入缓存，304 复用缓存数据", async () => {
    const store = createMemorySnapshotStore();
    const first = await readWithSnapshot(store, QK.rooms, async () => ({
      data: ["room-1"],
      etag: 'W/"1"',
      notModified: false,
    }));
    expect(first.fromCache).toBe(false);

    const second = await readWithSnapshot(store, QK.rooms, async (etag) => {
      expect(etag).toBe('W/"1"');
      return { data: null, etag: 'W/"1"', notModified: true };
    });
    expect(second).toEqual({ data: ["room-1"], etag: 'W/"1"', fromCache: true });
  });

  it("网络失败且有缓存时返回缓存并标记 fromCache", async () => {
    const store = createMemorySnapshotStore();
    await readWithSnapshot(store, QK.home.summary, async () => ({
      data: { counts: { items: 3 } },
      etag: null,
      notModified: false,
    }));

    const fallback = await readWithSnapshot(store, QK.home.summary, async () => {
      throw new Error("offline");
    });
    expect(fallback.fromCache).toBe(true);
    expect(fallback.data).toEqual({ counts: { items: 3 } });
  });

  it("无缓存时网络失败原样抛错", async () => {
    const store = createMemorySnapshotStore();
    await expect(
      readWithSnapshot(store, QK.rooms, async () => {
        throw new Error("offline");
      }),
    ).rejects.toThrow("offline");
  });

  it("按容量上限淘汰最旧快照", async () => {
    const store = createMemorySnapshotStore({ maxEntries: 2 });
    await store.set(QK.rooms, { data: 1, etag: null });
    await store.set(QK.family.settings, { data: 2, etag: null });
    await store.set(QK.home.summary, { data: 3, etag: null });
    expect(await store.get(QK.rooms)).toBeNull();
    expect(await store.get(QK.home.summary)).not.toBeNull();
  });
});
