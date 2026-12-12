import { describe, expect, it } from "vitest";

import {
  createLocalStorageSnapshotStore,
  readWithSnapshot,
  SNAPSHOT_STORAGE_KEY,
  SNAPSHOT_STORAGE_VERSION,
  type ReadSnapshotStore,
  type SnapshotStorage,
} from "./offline-cache";

function createMemoryStorage(initial?: string): SnapshotStorage {
  let value: string | null = initial ?? null;
  return {
    getItem: () => value,
    setItem: (_key, next) => {
      value = next;
    },
    removeItem: () => {
      value = null;
    },
  };
}

describe("localStorage 只读快照", () => {
  it("写入并读回数据与 ETag", async () => {
    const store = createLocalStorageSnapshotStore({
      storage: createMemoryStorage(),
      now: () => 1_000,
    });
    await store.set(["item", "item-1"], { data: { name: "护照" }, etag: 'W/"3"' });

    const snapshot = await store.get<{ name: string }>(["item", "item-1"]);
    expect(snapshot?.data.name).toBe("护照");
    expect(snapshot?.etag).toBe('W/"3"');
    expect(snapshot?.storedAt).toBe(1_000);
  });

  it("超过保留期或版本不匹配时不返回旧数据", async () => {
    const storage = createMemoryStorage(
      JSON.stringify({
        version: SNAPSHOT_STORAGE_VERSION,
        entries: [
          { key: ["rooms"], data: { stale: true }, etag: null, storedAt: 1 },
          { key: ["items", "list", null], data: { fresh: true }, etag: null, storedAt: 999 },
        ],
      }),
    );
    const store = createLocalStorageSnapshotStore({ storage, now: () => 1_000, maxAgeMs: 100 });
    expect(await store.get(["rooms"])).toBeNull();
    expect(await store.get<{ fresh: boolean }>(["items", "list", null])).not.toBeNull();

    const mismatch = createLocalStorageSnapshotStore({
      storage: createMemoryStorage(JSON.stringify({ version: 99, entries: [] })),
    });
    expect(await mismatch.get(["rooms"])).toBeNull();
  });

  it("按条数上限淘汰最旧条目", async () => {
    let clock = 1;
    const storage = createMemoryStorage();
    const store = createLocalStorageSnapshotStore({
      storage,
      now: () => clock,
      maxEntries: 2,
    });
    await store.set(["rooms"], { data: { index: 0 }, etag: null });
    clock += 1;
    await store.set(["items", "list", null], { data: { index: 1 }, etag: null });
    clock += 1;
    await store.set(["catalog", "resolve", "123"], { data: { index: 2 }, etag: null });

    expect(await store.get(["rooms"])).toBeNull();
    expect(await store.get(["items", "list", null])).not.toBeNull();
    expect(await store.get(["catalog", "resolve", "123"])).not.toBeNull();
  });

  it("清除后不反序列化旧信封", async () => {
    const storage = createMemoryStorage();
    const store = createLocalStorageSnapshotStore({ storage });
    await store.set(["rooms"], { data: [], etag: null });
    await store.clear();
    expect(await store.get(["rooms"])).toBeNull();
    expect(storage.getItem(SNAPSHOT_STORAGE_KEY)).toBeNull();
  });
});

describe("readWithSnapshot 与持久化存储", () => {
  function storeWithSnapshot(): ReadSnapshotStore {
    return createLocalStorageSnapshotStore({ storage: createMemoryStorage(), now: () => 1_000 });
  }

  it("304 复用快照并标记 fromCache", async () => {
    const store = storeWithSnapshot();
    await store.set(["items", "item-1"], { data: { name: "护照" }, etag: 'W/"3"' });
    const result = await readWithSnapshot(store, ["items", "item-1"], async (etag) => {
      expect(etag).toBe('W/"3"');
      return { data: null, etag: 'W/"3"', notModified: true };
    });
    expect(result.fromCache).toBe(true);
    expect(result.data).toEqual({ name: "护照" });
  });

  it("网络失败时返回缓存，无缓存时抛原错误", async () => {
    const store = storeWithSnapshot();
    await store.set(["rooms"], { data: { items: [] }, etag: null });
    const cached = await readWithSnapshot(store, ["rooms"], async () => {
      throw new Error("offline");
    });
    expect(cached.fromCache).toBe(true);

    await expect(
      readWithSnapshot(store, ["cabinets"], async () => {
        throw new Error("offline");
      }),
    ).rejects.toThrow("offline");
  });
});
