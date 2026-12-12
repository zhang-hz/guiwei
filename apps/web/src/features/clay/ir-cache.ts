/**
 * IR 内存 LRU 缓存（features/clay）。
 *
 * 职责：
 * - 以 `irHash|kitVersion` 为键缓存**不可变**的 Clay IR（revision 内容身份），客户端重挂载/滚动复用；
 * - 容量 64（`IR_CACHE_MAX_ENTRIES`），超限按 LRU 淘汰并回收引用；
 * - 提供命中/未命中/淘汰统计，供管理台卡片与性能门禁采样；
 * - 提供可选持久化接口：浏览器 localStorage 实现（配额/隐私模式失败时**静默禁用**，不抛错）。
 *
 * 与查询缓存的分工：TanStack Query 负责网络/持久化，本缓存负责「同页多实例高频读取」，
 * 二者以 `irHash|kitVersion` 对齐；IR 不可变，因此不做 TTL（登出/家庭切换由调用方 `clear()`）。
 *
 * 权威文档：`docs/progress/ai-clay-codegen/implementation/04-render-and-client.md` §6.2。
 */

import type { ClayColorRemapEntry, ClayIR, ClayIRStats } from "./types";

/** 默认最大条目数（04 §6.2：IR LRU 64）。 */
export const IR_CACHE_MAX_ENTRIES = 64;

/** 本地持久化信封版本；不兼容时整代丢弃。 */
export const IR_CACHE_PERSIST_VERSION = 1;

/** 默认 localStorage 键。 */
export const IR_CACHE_STORAGE_KEY = "guiwei.clay.ir-cache.v1";

/** 持久化内容上限（字符近似字节，为 localStorage 5MB 配额留余量）。 */
export const IR_CACHE_PERSIST_MAX_BYTES = 1_000_000;

/** 一条缓存记录。 */
export interface IrCacheEntry {
  /** 键：`irHash|kitVersion`。 */
  readonly key: string;
  readonly irHash: string;
  readonly kitVersion: string;
  readonly ir: ClayIR;
  readonly stats: ClayIRStats | null;
  readonly paletteRemap: readonly ClayColorRemapEntry[];
  /** 服务端 ETag（用于 304 复用；可空）。 */
  readonly etag: string | null;
  readonly storedAt: number;
}

/** 缓存统计（不可变快照）。 */
export interface IrCacheStats {
  readonly size: number;
  readonly maxEntries: number;
  readonly hits: number;
  readonly misses: number;
  readonly puts: number;
  readonly evictions: number;
  /** 持久化状态：inactive=未配置；active=可用；disabled=localStorage 不可用/失败后禁用。 */
  readonly persistence: "inactive" | "active" | "disabled";
}

/** 持久化适配器（同步实现；失败由实现方吞掉并禁用）。 */
export interface IrCachePersistence {
  /** 读取序列化信封；不可用返回 null。 */
  load(): string | null;
  /** 写入序列化信封；失败返回 false（缓存会转为 disabled）。 */
  save(serialized: string): boolean;
  /** 清除。 */
  clear(): void;
}

/** 可持久化记录（不含运行时字段）。 */
interface PersistedEntry {
  readonly key: string;
  readonly irHash: string;
  readonly kitVersion: string;
  readonly ir: ClayIR;
  readonly stats: ClayIRStats | null;
  readonly paletteRemap: readonly ClayColorRemapEntry[];
  readonly etag: string | null;
  readonly storedAt: number;
}

interface PersistedEnvelope {
  readonly version: number;
  readonly entries: readonly PersistedEntry[];
}

/** IR 缓存接口。 */
export interface IrCache {
  /** 读取（命中会刷新 LRU 顺序）。 */
  get(key: string): IrCacheEntry | undefined;
  /** 写入（同键覆盖）。 */
  set(entry: IrCacheEntry): void;
  /** 统计快照。 */
  stats(): IrCacheStats;
  /** 全部键（按 LRU 从新到旧）。 */
  keys(): string[];
  /** 清空内存（可选同时清持久化）。 */
  clear(options?: { readonly persistent?: boolean }): void;
  /** 尝试把内存内容写入持久化；无持久化时 no-op。 */
  persist(): void;
  /** 从持久化恢复（创建时自动调用一次；返回恢复条数）。 */
  hydrate(): number;
}

/** 生成缓存键：`irHash|kitVersion`（同内容不同 kit 版本不得复用）。 */
export function irCacheKey(irHash: string, kitVersion: string): string {
  return `${irHash}|${kitVersion}`;
}

/** 生成「模型修订 → 缓存键」的辅助键（hook 内部使用；etag/回退用）。 */
export function irRevisionKey(modelId: string, revision: number): string {
  return `${modelId}:${revision}`;
}

/** 判断值是否像持久化信封（避免脏数据导致崩溃）。 */
function parseEnvelope(serialized: string | null): readonly PersistedEntry[] {
  if (serialized === null || serialized.length === 0) return [];
  try {
    const parsed = JSON.parse(serialized) as Partial<PersistedEnvelope>;
    if (parsed.version !== IR_CACHE_PERSIST_VERSION || !Array.isArray(parsed.entries)) return [];
    return parsed.entries.filter((entry): entry is PersistedEntry => {
      if (entry === null || typeof entry !== "object") return false;
      const candidate = entry as Partial<PersistedEntry>;
      return (
        typeof candidate.key === "string" &&
        typeof candidate.irHash === "string" &&
        typeof candidate.kitVersion === "string" &&
        typeof candidate.storedAt === "number" &&
        candidate.ir !== undefined &&
        candidate.ir !== null
      );
    });
  } catch {
    return [];
  }
}

/** 序列化内存条目并裁剪到字节上限。 */
function serializeEntries(entries: readonly IrCacheEntry[], maxBytes: number): string {
  const kept: PersistedEntry[] = [];
  let bytes = 0;
  for (const entry of entries) {
    const persisted: PersistedEntry = {
      key: entry.key,
      irHash: entry.irHash,
      kitVersion: entry.kitVersion,
      ir: entry.ir,
      stats: entry.stats,
      paletteRemap: entry.paletteRemap,
      etag: entry.etag,
      storedAt: entry.storedAt,
    };
    let size = 0;
    try {
      size = JSON.stringify(persisted).length;
    } catch {
      continue;
    }
    if (kept.length > 0 && bytes + size > maxBytes) continue;
    kept.push(persisted);
    bytes += size;
  }
  return JSON.stringify({ version: IR_CACHE_PERSIST_VERSION, entries: kept } satisfies PersistedEnvelope);
}

/** 浏览器 localStorage 最小接口（测试可注入内存实现）。 */
export interface IrCacheStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/**
 * 创建 localStorage 持久化适配器。
 *
 * @param options 存储实现/键名/字节上限。
 * @returns 适配器；浏览器存储不可用（SSR/隐私模式）时返回 null。
 */
export function createLocalStorageIrPersistence(options: {
  readonly storage?: IrCacheStorage;
  readonly storageKey?: string;
  readonly maxBytes?: number;
} = {}): IrCachePersistence | null {
  const storageKey = options.storageKey ?? IR_CACHE_STORAGE_KEY;
  const maxBytes = options.maxBytes ?? IR_CACHE_PERSIST_MAX_BYTES;
  let storage: IrCacheStorage | null = options.storage ?? null;
  if (storage === null) {
    if (typeof window === "undefined") return null;
    try {
      storage = window.localStorage;
    } catch {
      return null;
    }
  }
  let disabled = false;
  const activeStorage = storage;
  void maxBytes;
  return {
    load() {
      if (disabled) return null;
      try {
        return activeStorage.getItem(storageKey);
      } catch {
        disabled = true;
        return null;
      }
    },
    save(serialized) {
      if (disabled) return false;
      try {
        activeStorage.setItem(storageKey, serialized);
        return true;
      } catch {
        // 配额不足/隐私模式：静默禁用持久化，内存缓存继续工作。
        disabled = true;
        return false;
      }
    },
    clear() {
      if (disabled) return;
      try {
        activeStorage.removeItem(storageKey);
      } catch {
        disabled = true;
      }
    },
  };
}

/**
 * 创建 IR LRU 缓存。
 *
 * @param options 容量/持久化/时间源（测试注入）。
 * @returns 缓存实例。
 */
export function createIrCache(options: {
  readonly maxEntries?: number;
  readonly persistence?: IrCachePersistence | null;
  readonly now?: () => number;
  readonly persistMaxBytes?: number;
} = {}): IrCache {
  const maxEntries = Math.max(1, options.maxEntries ?? IR_CACHE_MAX_ENTRIES);
  const persistence = options.persistence ?? null;
  const now = options.now ?? Date.now;
  const persistMaxBytes = options.persistMaxBytes ?? IR_CACHE_PERSIST_MAX_BYTES;
  /** Map 插入序 = LRU 顺序（新→旧从尾部读）。 */
  const entries = new Map<string, IrCacheEntry>();
  let hits = 0;
  let misses = 0;
  let puts = 0;
  let evictions = 0;
  let persistenceState: IrCacheStats["persistence"] = persistence === null ? "inactive" : "active";

  const touch = (key: string, entry: IrCacheEntry): void => {
    entries.delete(key);
    entries.set(key, entry);
  };

  const evictOverflow = (): void => {
    while (entries.size > maxEntries) {
      const oldest = entries.keys().next();
      if (oldest.done === true) break;
      entries.delete(oldest.value);
      evictions += 1;
    }
  };

  const cache: IrCache = {
    get(key) {
      const entry = entries.get(key);
      if (entry === undefined) {
        misses += 1;
        return undefined;
      }
      hits += 1;
      touch(key, entry);
      return entry;
    },
    set(entry) {
      puts += 1;
      touch(entry.key, entry);
      evictOverflow();
      cache.persist();
    },
    stats() {
      return {
        size: entries.size,
        maxEntries,
        hits,
        misses,
        puts,
        evictions,
        persistence: persistenceState,
      };
    },
    keys() {
      return [...entries.keys()];
    },
    clear(clearOptions) {
      entries.clear();
      if (clearOptions?.persistent === true && persistence !== null) {
        persistence.clear();
      }
    },
    persist() {
      if (persistence === null || persistenceState === "disabled") return;
      const serialized = serializeEntries([...entries.values()], persistMaxBytes);
      const ok = persistence.save(serialized);
      if (!ok) persistenceState = "disabled";
    },
    hydrate() {
      if (persistence === null || persistenceState === "disabled") return 0;
      const raw = persistence.load();
      const persisted = parseEnvelope(raw);
      if (persisted.length === 0) return 0;
      let restored = 0;
      for (const entry of persisted) {
        if (entries.has(entry.key)) continue;
        entries.set(entry.key, { ...entry, storedAt: entry.storedAt || now() });
        restored += 1;
      }
      evictOverflow();
      return restored;
    },
  };

  cache.hydrate();
  return cache;
}

/** 模块级共享缓存（页面内单例；测试可自行创建隔离实例）。 */
let sharedCache: IrCache | null = null;

/**
 * 获取模块级共享 IR 缓存（默认带 localStorage 持久化；不可用时自动禁用）。
 *
 * @returns 单例缓存。
 */
export function getSharedIrCache(): IrCache {
  if (sharedCache === null) {
    sharedCache = createIrCache({ persistence: createLocalStorageIrPersistence() });
  }
  return sharedCache;
}

/** 清空模块级共享缓存（登出/切换家庭时调用）。 */
export function clearSharedIrCache(options: { readonly persistent?: boolean } = {}): void {
  if (sharedCache === null) return;
  sharedCache.clear({ persistent: options.persistent ?? true });
}

/** 当前时间（给外部构造 entry 用）。 */
export function nowMs(): number {
  return Date.now();
}
