/**
 * TanStack Query 只读缓存持久化（localStorage）。
 *
 * 定位：把成功返回的只读查询数据写入带版本的 localStorage 信封，应用启动时先回填
 * QueryCache，再让页面照常订阅查询。这样断网冷启动仍能渲染最近一次内容。
 *
 * 约束：
 * - 只持久化白名单资源（首页/空间/物品/批次/检索/目录/模型/通知），不持久化会话、
 *   邀请、家庭成员、AI 用量、管理台与任务等敏感或实时数据；
 * - 版本不匹配、超过 7 天、超过条数/字节上限的条目在恢复与写入时淘汰；
 * - 恢复的数据 `dataUpdatedAt` 置 0（视为过期），在线时页面挂载即重取校验，
 *   离线时 TanStack 保持已有数据并暂停请求；
 * - 登出/401 由会话层调用 `queryClient.clear()`；`createAppQueryClient` 会把该调用
 *   同时转成持久化清理，避免把上一个会话的内容留给下一个用户。
 */
import type { QueryClient } from "@tanstack/react-query";

import { serializeQueryKey } from "./offline-cache";
import type { QueryKey } from "./query-keys";

/** localStorage 存储键；版本同时写入键名与信封，便于整代淘汰。 */
export const QUERY_CACHE_STORAGE_KEY = "guiwei.query-cache.v1";
/** 信封版本；不兼容的结构直接丢弃。 */
export const QUERY_CACHE_VERSION = 1;
/** 最多持久化的查询条数。 */
export const QUERY_CACHE_MAX_ENTRIES = 100;
/** 保留时长：7 天（与离线快照一致）。 */
export const QUERY_CACHE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
/** localStorage 信封容量上限（字符数近似字节，留出浏览器 5MB 配额余量）。 */
export const QUERY_CACHE_MAX_BYTES = 1_500_000;

/** 可持久化的资源根前缀：都是只读、跨会话无权限副作用的数据。 */
const PERSISTABLE_ROOTS = new Set([
  "home",
  "rooms",
  "locations",
  "cabinets",
  "cabinet",
  "containers",
  "container",
  "items",
  "item",
  "trash",
  "search",
  "catalog",
  "models",
  "model",
  "notify",
  "ai",
  "codes",
]);

/** 最小 Storage 接口，测试可注入内存实现。 */
export interface QueryCacheStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** 单条持久化查询。 */
export interface PersistedQueryEntry {
  key: QueryKey;
  data: unknown;
  /** 数据成功写入的时间（毫秒）。 */
  updatedAt: number;
}

interface PersistedQueryEnvelope {
  version: number;
  savedAt: number;
  entries: PersistedQueryEntry[];
}

/** 查询键是否允许持久化。 */
export function isPersistableQueryKey(key: QueryKey): boolean {
  const root = key[0];
  if (typeof root !== "string" || !PERSISTABLE_ROOTS.has(root)) return false;
  // AI 只缓存找物结果，不缓存用量等家庭敏感读数。
  if (root === "ai") return key[1] === "search";
  // 标签码只缓存 resolve 解析结果（扫码离线只读）；实体列表/详情/汇总不持久化。
  if (root === "codes") return key[1] === "resolve";
  return true;
}

export interface QueryCachePersistenceOptions {
  storage: QueryCacheStorage;
  now?: () => number;
  maxEntries?: number;
  maxAgeMs?: number;
  maxBytes?: number;
}

export interface QueryCachePersistence {
  /** 把持久化数据回填到 QueryCache；返回恢复条数。 */
  restore(client: QueryClient): number;
  /** 订阅查询成功事件并写入存储；返回取消订阅函数。 */
  attach(client: QueryClient): () => void;
  /** 立即写盘（测试与页面隐藏时使用）。 */
  flush(): void;
  /** 清空内存与存储（登出/401 时由 QueryClient.clear 转调）。 */
  clear(): void;
}

/** 从 JSON 解析结果中剔除非法条目；不抛错。 */
function parseEnvelope(serialized: string | null): PersistedQueryEnvelope | null {
  if (!serialized) return null;
  try {
    const parsed = JSON.parse(serialized) as Partial<PersistedQueryEnvelope>;
    if (parsed.version !== QUERY_CACHE_VERSION || !Array.isArray(parsed.entries)) return null;
    const entries = parsed.entries.filter((entry): entry is PersistedQueryEntry => {
      if (typeof entry !== "object" || entry === null) return false;
      const candidate = entry as Partial<PersistedQueryEntry>;
      return (
        Array.isArray(candidate.key) &&
        typeof candidate.updatedAt === "number" &&
        candidate.data !== undefined
      );
    });
    return {
      version: QUERY_CACHE_VERSION,
      savedAt: typeof parsed.savedAt === "number" ? parsed.savedAt : 0,
      entries,
    };
  } catch {
    return null;
  }
}

/** 读取并过滤持久化条目（供恢复与测试使用）。 */
export function readPersistedQueryEntries(
  storage: QueryCacheStorage,
  options: { now?: () => number; maxAgeMs?: number; maxEntries?: number } = {},
): PersistedQueryEntry[] {
  const now = options.now ?? Date.now;
  const maxAgeMs = options.maxAgeMs ?? QUERY_CACHE_MAX_AGE_MS;
  const maxEntries = options.maxEntries ?? QUERY_CACHE_MAX_ENTRIES;
  const envelope = parseEnvelope(storage.getItem(QUERY_CACHE_STORAGE_KEY));
  if (!envelope) return [];
  const deadline = now() - maxAgeMs;
  return envelope.entries
    .filter((entry) => entry.updatedAt >= deadline && isPersistableQueryKey(entry.key))
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, maxEntries);
}

/**
 * 创建持久化控制器。
 *
 * @param options 存储与容量参数；默认使用浏览器 localStorage。
 */
export function createQueryCachePersistence(
  options: QueryCachePersistenceOptions,
): QueryCachePersistence {
  const { storage } = options;
  const now = options.now ?? Date.now;
  const maxEntries = options.maxEntries ?? QUERY_CACHE_MAX_ENTRIES;
  const maxAgeMs = options.maxAgeMs ?? QUERY_CACHE_MAX_AGE_MS;
  const maxBytes = options.maxBytes ?? QUERY_CACHE_MAX_BYTES;
  const entries = new Map<string, PersistedQueryEntry>();
  let unsubscribe: (() => void) | null = null;

  const load = (): void => {
    entries.clear();
    for (const entry of readPersistedQueryEntries(storage, { now, maxAgeMs, maxEntries })) {
      entries.set(serializeQueryKey(entry.key), entry);
    }
  };

  const prune = (): PersistedQueryEntry[] => {
    const deadline = now() - maxAgeMs;
    const sorted = [...entries.values()]
      .filter((entry) => entry.updatedAt >= deadline)
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, maxEntries);
    const kept: PersistedQueryEntry[] = [];
    let bytes = 0;
    for (const entry of sorted) {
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
    entries.clear();
    for (const entry of kept) entries.set(serializeQueryKey(entry.key), entry);
    return kept;
  };

  const write = (): void => {
    const kept = prune();
    if (kept.length === 0) {
      try {
        storage.removeItem(QUERY_CACHE_STORAGE_KEY);
      } catch {
        // 存储不可用时保持内存态，不影响查询本身。
      }
      return;
    }
    const envelope: PersistedQueryEnvelope = {
      version: QUERY_CACHE_VERSION,
      savedAt: now(),
      entries: kept,
    };
    try {
      storage.setItem(QUERY_CACHE_STORAGE_KEY, JSON.stringify(envelope));
    } catch {
      // 配额不足：保留较新的一半再试一次；仍失败则放弃持久化，查询本身不受影响。
      try {
        const half = kept.slice(0, Math.max(1, Math.floor(kept.length / 2)));
        storage.setItem(
          QUERY_CACHE_STORAGE_KEY,
          JSON.stringify({ ...envelope, entries: half }),
        );
        entries.clear();
        for (const entry of half) entries.set(serializeQueryKey(entry.key), entry);
      } catch {
        try {
          storage.removeItem(QUERY_CACHE_STORAGE_KEY);
        } catch {
          // 存储完全不可用：静默放弃。
        }
      }
    }
  };

  load();

  return {
    restore(client) {
      let restored = 0;
      for (const entry of entries.values()) {
        if (!isPersistableQueryKey(entry.key)) continue;
        // dataUpdatedAt=0：恢复数据一律视为过期；在线挂载立即重取，离线保持可读。
        client.setQueryData(entry.key, entry.data, { updatedAt: 0 });
        restored += 1;
      }
      return restored;
    },
    attach(client) {
      unsubscribe?.();
      const detach = client.getQueryCache().subscribe((event) => {
        if (event.type !== "updated" || event.action.type !== "success") return;
        const key = event.query.queryKey;
        if (!isPersistableQueryKey(key) || event.action.data === undefined) return;
        entries.set(serializeQueryKey(key), {
          key,
          data: event.action.data,
          updatedAt: now(),
        });
        write();
      });
      unsubscribe = detach;
      return () => {
        detach();
        if (unsubscribe === detach) unsubscribe = null;
      };
    },
    flush: write,
    clear() {
      entries.clear();
      try {
        storage.removeItem(QUERY_CACHE_STORAGE_KEY);
      } catch {
        // 存储不可用：内存已清空，不影响登出。
      }
    },
  };
}

/** 浏览器 localStorage 是否可用（隐私模式/被禁用时返回 null）。 */
function browserStorage(): QueryCacheStorage | null {
  if (typeof window === "undefined") return null;
  try {
    const storage = window.localStorage;
    const probe = "__guiwei_query_cache_probe__";
    storage.setItem(probe, "1");
    storage.removeItem(probe);
    return storage;
  } catch {
    return null;
  }
}

/** 创建浏览器持久化；不可用时返回 null（应用回退为纯内存查询缓存）。 */
export function createBrowserQueryCachePersistence(): QueryCachePersistence | null {
  const storage = browserStorage();
  return storage ? createQueryCachePersistence({ storage }) : null;
}
