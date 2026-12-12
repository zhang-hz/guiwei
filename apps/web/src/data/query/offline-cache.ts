/**
 * 离线只读缓存接口与内存实现。
 *
 * 权威依据：`frontend.md` §6.6「离线只读缓存」。
 *
 * 约束：
 * - 缓存内容来自最近一次成功的只读查询（数据 + ETag），按查询键存储；
 * - 只读：写操作在离线时一律禁用，本模块不提供写合并或排队；
 * - 会话与隐私：登出/401/切换家庭由会话层调用 `clear()`，不在键里携带家庭信息；
 * - 生产持久化实现（IndexedDB）属于后续 PWA 任务；本模块先固定接口与内存实现，
 *   让查询层与测试可以完全不依赖浏览器存储。
 */
import type { ReadResult } from "../http/types";
import type { QueryKey } from "./query-keys";

/** 缓存的只读快照。 */
export interface ReadSnapshot<T> {
  data: T;
  etag: string | null;
  /** 写入时间（毫秒时间戳），用于 7 天保留与 LRU 淘汰。 */
  storedAt: number;
}

/** 只读快照存储接口；生产实现为 IndexedDB，测试/首版为内存实现。 */
export interface ReadSnapshotStore {
  get<T>(key: QueryKey): Promise<ReadSnapshot<T> | null>;
  set<T>(key: QueryKey, snapshot: { data: T; etag: string | null }): Promise<void>;
  remove(key: QueryKey): Promise<void>;
  clear(): Promise<void>;
  /** 按保留期与容量上限淘汰旧快照。 */
  prune(options?: { maxEntries?: number; maxAgeMs?: number }): Promise<void>;
}

/** 最多保留的快照条数（frontend §6.6）。 */
export const SNAPSHOT_MAX_ENTRIES = 200;
/** 快照最长保留时间：7 天。 */
export const SNAPSHOT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
/** 快照存储键（带版本，整代淘汰）。 */
export const SNAPSHOT_STORAGE_KEY = "guiwei.read-snapshots.v1";
/** 快照信封版本。 */
export const SNAPSHOT_STORAGE_VERSION = 1;
/** localStorage 快照容量上限（字符数近似字节）。 */
export const SNAPSHOT_MAX_BYTES = 1_500_000;

/** 把查询键序列化为稳定字符串；键只允许 JSON 可序列化的纯数据。 */
export function serializeQueryKey(key: QueryKey): string {
  return JSON.stringify(key);
}

export interface MemorySnapshotStoreOptions {
  now?: () => number;
  maxEntries?: number;
  maxAgeMs?: number;
}

/**
 * 内存实现：按插入顺序维护 LRU，超过容量淘汰最旧条目。
 * 数据进程内有效，刷新即丢失；用于首版查询层与单元测试。
 */
export function createMemorySnapshotStore(options: MemorySnapshotStoreOptions = {}): ReadSnapshotStore {
  const now = options.now ?? Date.now;
  const maxEntries = options.maxEntries ?? SNAPSHOT_MAX_ENTRIES;
  const maxAgeMs = options.maxAgeMs ?? SNAPSHOT_MAX_AGE_MS;
  const entries = new Map<string, ReadSnapshot<unknown>>();

  const pruneInternal = (entriesLimit: number, ageLimit: number): void => {
    const deadline = now() - ageLimit;
    for (const [serialized, snapshot] of entries) {
      if (snapshot.storedAt < deadline) entries.delete(serialized);
    }
    while (entries.size > entriesLimit) {
      const oldest = entries.keys().next();
      if (oldest.done) break;
      entries.delete(oldest.value);
    }
  };

  return {
    async get<T>(key: QueryKey): Promise<ReadSnapshot<T> | null> {
      const snapshot = entries.get(serializeQueryKey(key));
      if (!snapshot) return null;
      // 读取即刷新 LRU 顺序：先删后插。
      entries.delete(serializeQueryKey(key));
      entries.set(serializeQueryKey(key), snapshot);
      return snapshot as ReadSnapshot<T>;
    },
    async set<T>(key: QueryKey, snapshot: { data: T; etag: string | null }): Promise<void> {
      const serialized = serializeQueryKey(key);
      entries.delete(serialized);
      entries.set(serialized, { data: snapshot.data, etag: snapshot.etag, storedAt: now() });
      pruneInternal(maxEntries, maxAgeMs);
    },
    async remove(key: QueryKey): Promise<void> {
      entries.delete(serializeQueryKey(key));
    },
    async clear(): Promise<void> {
      entries.clear();
    },
    async prune(pruneOptions: { maxEntries?: number; maxAgeMs?: number } = {}): Promise<void> {
      pruneInternal(pruneOptions.maxEntries ?? maxEntries, pruneOptions.maxAgeMs ?? maxAgeMs);
    },
  };
}

/** localStorage 最小接口；测试注入内存实现。 */
export interface SnapshotStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

interface StoredSnapshot {
  key: QueryKey;
  data: unknown;
  etag: string | null;
  storedAt: number;
}

interface SnapshotEnvelope {
  version: number;
  entries: StoredSnapshot[];
}

/** 解析存储信封；版本不匹配或结构非法时返回 null。 */
function parseSnapshotEnvelope(serialized: string | null): SnapshotEnvelope | null {
  if (!serialized) return null;
  try {
    const parsed = JSON.parse(serialized) as Partial<SnapshotEnvelope>;
    if (parsed.version !== SNAPSHOT_STORAGE_VERSION || !Array.isArray(parsed.entries)) return null;
    const entries = parsed.entries.filter((entry): entry is StoredSnapshot => {
      if (typeof entry !== "object" || entry === null) return false;
      const candidate = entry as Partial<StoredSnapshot>;
      return (
        Array.isArray(candidate.key) &&
        typeof candidate.storedAt === "number" &&
        candidate.data !== undefined
      );
    });
    return { version: SNAPSHOT_STORAGE_VERSION, entries };
  } catch {
    return null;
  }
}

export interface LocalStorageSnapshotStoreOptions {
  /** 存储实现；默认浏览器 localStorage（不可用时退化为进程内存储）。 */
  storage?: SnapshotStorage;
  now?: () => number;
  maxEntries?: number;
  maxAgeMs?: number;
  maxBytes?: number;
}

/**
 * localStorage 快照存储。
 *
 * 与查询缓存持久化同代：版本化信封、7 天保留、条数与字节上限；读写失败不抛出，
 * 避免离线缓存问题阻断页面渲染。浏览器 localStorage 不可用时退化为内存实现。
 */
export function createLocalStorageSnapshotStore(
  options: LocalStorageSnapshotStoreOptions = {},
): ReadSnapshotStore {
  const now = options.now ?? Date.now;
  const maxEntries = options.maxEntries ?? SNAPSHOT_MAX_ENTRIES;
  const maxAgeMs = options.maxAgeMs ?? SNAPSHOT_MAX_AGE_MS;
  const maxBytes = options.maxBytes ?? SNAPSHOT_MAX_BYTES;
  const storage = options.storage ?? defaultSnapshotStorage();
  if (!storage) return createMemorySnapshotStore({ now, maxEntries, maxAgeMs });

  const readEntries = (): Map<string, StoredSnapshot> => {
    const envelope = parseSnapshotEnvelope(storage.getItem(SNAPSHOT_STORAGE_KEY));
    const entries = new Map<string, StoredSnapshot>();
    if (!envelope) return entries;
    const deadline = now() - maxAgeMs;
    for (const entry of envelope.entries) {
      if (entry.storedAt < deadline) continue;
      entries.set(serializeQueryKey(entry.key), entry);
    }
    return entries;
  };

  const write = (entries: Map<string, StoredSnapshot>): void => {
    const sorted = [...entries.values()].sort((a, b) => b.storedAt - a.storedAt);
    const kept: StoredSnapshot[] = [];
    let bytes = 0;
    for (const entry of sorted.slice(0, maxEntries)) {
      let size = 0;
      try {
        size = JSON.stringify(entry).length;
      } catch {
        continue;
      }
      if (kept.length > 0 && bytes + size > maxBytes) continue;
      kept.push(entry);
      bytes += size;
    }
    if (kept.length === 0) {
      try {
        storage.removeItem(SNAPSHOT_STORAGE_KEY);
      } catch {
        // 存储不可用：忽略。
      }
      return;
    }
    try {
      storage.setItem(
        SNAPSHOT_STORAGE_KEY,
        JSON.stringify({ version: SNAPSHOT_STORAGE_VERSION, entries: kept }),
      );
    } catch {
      try {
        storage.removeItem(SNAPSHOT_STORAGE_KEY);
      } catch {
        // 配额不足或存储被禁用：放弃持久化，不影响内存态。
      }
    }
  };

  return {
    async get<T>(key: QueryKey): Promise<ReadSnapshot<T> | null> {
      const entries = readEntries();
      const snapshot = entries.get(serializeQueryKey(key));
      if (!snapshot) return null;
      return { data: snapshot.data as T, etag: snapshot.etag, storedAt: snapshot.storedAt };
    },
    async set<T>(key: QueryKey, snapshot: { data: T; etag: string | null }): Promise<void> {
      const entries = readEntries();
      const serialized = serializeQueryKey(key);
      entries.set(serialized, { key, data: snapshot.data, etag: snapshot.etag, storedAt: now() });
      write(entries);
    },
    async remove(key: QueryKey): Promise<void> {
      const entries = readEntries();
      entries.delete(serializeQueryKey(key));
      write(entries);
    },
    async clear(): Promise<void> {
      try {
        storage.removeItem(SNAPSHOT_STORAGE_KEY);
      } catch {
        // 存储不可用：忽略。
      }
    },
    async prune(pruneOptions: { maxEntries?: number; maxAgeMs?: number } = {}): Promise<void> {
      if (pruneOptions.maxAgeMs !== undefined && pruneOptions.maxAgeMs !== maxAgeMs) {
        // 自定义保留期：按传入值过滤后写回，不影响构造参数。
        const entries = readEntries();
        const deadline = now() - pruneOptions.maxAgeMs;
        for (const [key, entry] of entries) {
          if (entry.storedAt < deadline) entries.delete(key);
        }
        write(entries);
        return;
      }
      write(readEntries());
    },
  };
}

/** 默认浏览器存储；不可用（SSR/隐私模式）时返回 null。 */
function defaultSnapshotStorage(): SnapshotStorage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** 读缓存与网络读合并后的结果；`fromCache` 为真表示当前展示的是离线快照。 */export interface CachedReadResult<T> {
  data: T;
  etag: string | null;
  /** 数据来自缓存（网络不可用或 304 复用）。 */
  fromCache: boolean;
}

/**
 * 条件读 + 快照兜底。
 *
 * 流程：带缓存 ETag 请求 → 200 更新缓存；304 复用缓存；网络失败且有缓存时
 * 返回缓存并标记 `fromCache`（页面据此展示 offline-readonly）；无缓存时抛原错误。
 *
 * @param store 只读快照存储。
 * @param key 查询键。
 * @param read 单次网络读（通常为 DataSource 读方法）。
 */
export async function readWithSnapshot<T>(
  store: ReadSnapshotStore,
  key: QueryKey,
  read: (etag: string | null) => Promise<ReadResult<T>>,
): Promise<CachedReadResult<T>> {
  const cached = await store.get<T>(key);
  try {
    const result = await read(cached?.etag ?? null);
    if (result.notModified) {
      if (!cached) {
        throw new Error("内容已是最新，但本机没有可显示的数据，请联网后刷新");
      }
      return { data: cached.data, etag: result.etag ?? cached.etag, fromCache: true };
    }
    await store.set(key, { data: result.data, etag: result.etag });
    return { data: result.data, etag: result.etag, fromCache: false };
  } catch (error) {
    if (cached) return { data: cached.data, etag: cached.etag, fromCache: true };
    throw error;
  }
}
