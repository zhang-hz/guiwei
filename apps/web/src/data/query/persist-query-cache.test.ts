import { describe, expect, it, vi } from "vitest";
import { onlineManager, QueryObserver } from "@tanstack/react-query";

import { QK } from "./query-keys";
import type { QueryKey } from "./query-keys";
import { createAppQueryClient } from "./query-client";
import {
  createQueryCachePersistence,
  isPersistableQueryKey,
  QUERY_CACHE_STORAGE_KEY,
  QUERY_CACHE_VERSION,
  readPersistedQueryEntries,
  type QueryCacheStorage,
} from "./persist-query-cache";

/** 内存 Storage 实现，模拟浏览器 localStorage。 */
function createMemoryStorage(initial?: string): QueryCacheStorage & { dump(): string | null } {
  let value: string | null = initial ?? null;
  return {
    getItem: () => value,
    setItem: (_key, next) => {
      value = next;
    },
    removeItem: () => {
      value = null;
    },
    dump: () => value,
  };
}

/** 读取信封中的查询键，便于断言。 */
function persistedKeys(storage: QueryCacheStorage): string[] {
  const raw = storage.getItem(QUERY_CACHE_STORAGE_KEY);
  if (!raw) return [];
  const parsed = JSON.parse(raw) as { entries: { key: QueryKey }[] };
  return parsed.entries.map((entry) => JSON.stringify(entry.key));
}

describe("可持久化查询键", () => {
  it("只允许只读资源，排除会话/家庭/管理台/任务与 AI 用量", () => {
    expect(isPersistableQueryKey(QK.home.summary)).toBe(true);
    expect(isPersistableQueryKey(QK.items.detail("item-1"))).toBe(true);
    expect(isPersistableQueryKey(QK.ai.search("护照"))).toBe(true);
    expect(isPersistableQueryKey(QK.ai.usage)).toBe(false);
    expect(isPersistableQueryKey(QK.session)).toBe(false);
    expect(isPersistableQueryKey(QK.family.members)).toBe(false);
    expect(isPersistableQueryKey(QK.admin.stats)).toBe(false);
    expect(isPersistableQueryKey(QK.jobs.detail("job-1"))).toBe(false);
  });
});

describe("查询缓存持久化", () => {
  it("成功查询写盘，第二个客户端恢复为过期数据", async () => {
    const storage = createMemoryStorage();
    const first = createAppQueryClient({
      persistence: { storage, now: () => 1_000 },
    });
    await first.fetchQuery({
      queryKey: QK.home.summary,
      queryFn: async () => ({ counts: { items: 2 } }),
    });

    // 写入后即便清空内存态，存储仍保留（clear 会主动清理，因此重新用 fetch 验证）。
    const freshStorage = createMemoryStorage();
    const writer = createAppQueryClient({ persistence: { storage: freshStorage, now: () => 1_000 } });
    await writer.fetchQuery({
      queryKey: QK.home.summary,
      queryFn: async () => ({ counts: { items: 2 } }),
    });
    expect(persistedKeys(freshStorage)).toContain(JSON.stringify(QK.home.summary));

    const second = createAppQueryClient({
      persistence: { storage: freshStorage, now: () => 2_000 },
    });
    expect(second.getQueryData(QK.home.summary)).toEqual({ counts: { items: 2 } });
    const state = second.getQueryState(QK.home.summary);
    // 恢复数据一律标记为过期（updatedAt=0），在线挂载会重取校验。
    expect(state?.dataUpdatedAt).toBe(0);
  });

  it("只写白名单查询，不写会话与家庭数据", async () => {
    const storage = createMemoryStorage();
    const client = createAppQueryClient({ persistence: { storage, now: () => 1_000 } });
    await client.fetchQuery({ queryKey: QK.session, queryFn: async () => ({ id: "ses" }) });
    await client.fetchQuery({ queryKey: QK.family.members, queryFn: async () => ({ items: [] }) });
    await client.fetchQuery({ queryKey: QK.items.list(), queryFn: async () => ({ items: [] }) });

    const keys = persistedKeys(storage);
    expect(keys).toContain(JSON.stringify(QK.items.list()));
    expect(keys).not.toContain(JSON.stringify(QK.session));
    expect(keys).not.toContain(JSON.stringify(QK.family.members));
  });

  it("清空 QueryClient 时同步清空持久化（登出/401 语义）", async () => {
    const storage = createMemoryStorage();
    const client = createAppQueryClient({ persistence: { storage, now: () => 1_000 } });
    await client.fetchQuery({ queryKey: QK.rooms, queryFn: async () => ({ items: [] }) });
    expect(storage.getItem(QUERY_CACHE_STORAGE_KEY)).not.toBeNull();

    client.clear();

    expect(storage.getItem(QUERY_CACHE_STORAGE_KEY)).toBeNull();
  });

  it("版本不匹配、损坏 JSON 与过期条目被忽略", () => {
    const mismatched = createMemoryStorage(
      JSON.stringify({ version: QUERY_CACHE_VERSION + 1, savedAt: 0, entries: [] }),
    );
    expect(readPersistedQueryEntries(mismatched, { now: () => 1_000 })).toEqual([]);

    const corrupted = createMemoryStorage("{not-json");
    expect(readPersistedQueryEntries(corrupted, { now: () => 1_000 })).toEqual([]);

    const expired = createMemoryStorage(
      JSON.stringify({
        version: QUERY_CACHE_VERSION,
        savedAt: 0,
        entries: [{ key: QK.home.summary, data: { counts: {} }, updatedAt: 1 }],
      }),
    );
    expect(
      readPersistedQueryEntries(expired, { now: () => 1_000, maxAgeMs: 500 }),
    ).toEqual([]);
  });

  it("按条数上限保留最新条目", () => {
    const entries = Array.from({ length: 5 }, (_, index) => ({
      key: QK.items.detail(`item-${index}`),
      data: { index },
      updatedAt: index,
    }));
    const storage = createMemoryStorage(
      JSON.stringify({ version: QUERY_CACHE_VERSION, savedAt: 0, entries }),
    );
    const restored = readPersistedQueryEntries(storage, { now: () => 100, maxEntries: 2 });
    expect(restored).toHaveLength(2);
    expect(restored[0]?.key).toEqual(QK.items.detail("item-4"));
    expect(restored[1]?.key).toEqual(QK.items.detail("item-3"));
  });

  it("存储写入失败不抛错，查询仍可用", async () => {
    const storage: QueryCacheStorage = {
      getItem: () => null,
      setItem: () => {
        throw new Error("quota exceeded");
      },
      removeItem: () => undefined,
    };
    const persistence = createQueryCachePersistence({ storage });
    const client = createAppQueryClient({ persistence });
    await expect(
      client.fetchQuery({ queryKey: QK.home.summary, queryFn: async () => ({ ok: true }) }),
    ).resolves.toEqual({ ok: true });
    expect(client.getQueryData(QK.home.summary)).toEqual({ ok: true });
  });

  it("离线时写命令在命令层失败并给出可读原因", async () => {
    const client = createAppQueryClient({ persistence: false });
    onlineManager.setOnline(false);
    try {
      const mutation = client.getMutationCache().build(client, {
        mutationFn: async () => "ok",
      });
      await expect(mutation.execute(undefined)).rejects.toMatchObject({
        status: 0,
        title: "当前离线，操作需要联网后再试",
      });
    } finally {
      onlineManager.setOnline(true);
      client.clear();
    }
  });

  it("离线时恢复的数据保持可读，不进入错误态", () => {
    const storage = createMemoryStorage(
      JSON.stringify({
        version: QUERY_CACHE_VERSION,
        savedAt: 1_000,
        entries: [{ key: QK.rooms, data: { items: [{ id: "room-1" }] }, updatedAt: 1_000 }],
      }),
    );
    const client = createAppQueryClient({ persistence: { storage, now: () => 2_000 } });
    const queryFn = vi.fn(async () => ({ items: [] }));

    onlineManager.setOnline(false);
    const observer = new QueryObserver(client, { queryKey: QK.rooms, queryFn });
    const unsubscribe = observer.subscribe(() => undefined);
    try {
      const result = observer.getCurrentResult();
      expect(result.data).toEqual({ items: [{ id: "room-1" }] });
      expect(result.isPending).toBe(false);
      expect(result.isError).toBe(false);
      expect(result.fetchStatus).toBe("paused");
      expect(queryFn).not.toHaveBeenCalled();
    } finally {
      unsubscribe();
      onlineManager.setOnline(true);
      client.clear();
    }
  });
});
