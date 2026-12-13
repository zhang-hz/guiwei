/**
 * 标签渲染结果 LRU 缓存（进程内、容量受限、不落盘、不入 DB）。
 *
 * 职责：按 renderKey 缓存渲染字节与响应元数据（warnings/尺寸），降低重复导出与预览的 CPU 开销；
 * 容量按条目数（≤64）与字节数（≤32MB）双限，超限淘汰最久未使用项；重启即失效（设计 §8.6）。
 *
 * 边界：不做单飞（渲染器负责）、不做持久化、不感知介质/校准（renderKey 已排除 media）。
 * 依赖方向：只依赖 Buffer/Map；渲染器依赖本模块，本模块不反向依赖渲染实现。
 *
 * 关键不变量：
 * - 缓存键必须是 renderKey（同键必同字节）；命中返回的字节副本，防止调用方修改污染缓存；
 * - 插入/命中都把条目移到 Map 尾部（LRU 顺序）；总字节数始终 ≤ maxBytes（单条目超限时不缓存）；
 * - 统计 `hits/misses/entries/bytes/evictions` 供性能自测断言。
 */
import type { LabelRenderWarning } from '../render-port.js';

/** 缓存条目（响应头所需元数据与字节一起缓存，保证命中/未命中元数据一致）。 */
export interface LabelCacheEntry {
  /** 输出字节（PNG/PDF）。 */
  readonly bytes: Buffer;
  /** MIME。 */
  readonly contentType: 'image/png' | 'application/pdf';
  /** 输出宽（logs dots）。 */
  readonly widthDots: number;
  /** 输出高（dots）。 */
  readonly heightDots: number;
  /** 不阻断警告。 */
  readonly warnings: readonly LabelRenderWarning[];
}

/** 缓存统计。 */
export interface LabelCacheStats {
  /** 当前条目数。 */
  readonly entries: number;
  /** 当前字节数。 */
  readonly bytes: number;
  /** 命中次数。 */
  readonly hits: number;
  /** 未命中次数。 */
  readonly misses: number;
  /** 淘汰次数。 */
  readonly evictions: number;
}

/** 缓存配置。 */
export interface LabelCacheOptions {
  /** 最大条目数（默认 64）。 */
  readonly maxEntries?: number;
  /** 最大字节数（默认 32MB）。 */
  readonly maxBytes?: number;
}

/** 默认最大条目数。 */
export const DEFAULT_CACHE_MAX_ENTRIES = 64;

/** 默认最大字节数（32MB）。 */
export const DEFAULT_CACHE_MAX_BYTES = 32 * 1024 * 1024;

/** 标签渲染结果 LRU 缓存。 */
export class LabelRenderCache {
  /** 条目表（Map 顺序即 LRU 顺序，尾部最新）。 */
  private readonly entries = new Map<string, LabelCacheEntry>();
  /** 配置。 */
  private readonly maxEntries: number;
  /** 配置。 */
  private readonly maxBytes: number;
  /** 当前总字节。 */
  private totalBytes = 0;
  /** 命中计数。 */
  private hits = 0;
  /** 未命中计数。 */
  private misses = 0;
  /** 淘汰计数。 */
  private evictions = 0;

  /**
   * @param options 容量配置（条目/字节双限）。
   */
  constructor(options: LabelCacheOptions = {}) {
    this.maxEntries = Math.max(1, options.maxEntries ?? DEFAULT_CACHE_MAX_ENTRIES);
    this.maxBytes = Math.max(0, options.maxBytes ?? DEFAULT_CACHE_MAX_BYTES);
  }

  /**
   * 读取缓存（命中即提升为最新）。
   *
   * @param key renderKey。
   * @returns 命中时返回字节副本；未命中返回 undefined。
   */
  get(key: string): LabelCacheEntry | undefined {
    const entry = this.entries.get(key);
    if (entry === undefined) {
      this.misses += 1;
      return undefined;
    }
    this.hits += 1;
    this.entries.delete(key);
    this.entries.set(key, entry);
    return { ...entry, bytes: Buffer.from(entry.bytes) };
  }

  /**
   * 写入缓存（超限淘汰最久未使用项；单条目超过 maxBytes 时不缓存）。
   *
   * @param key renderKey。
   * @param entry 渲染结果。
   * @returns 是否写入缓存。
   */
  set(key: string, entry: LabelCacheEntry): boolean {
    if (entry.bytes.length > this.maxBytes) return false;
    const existing = this.entries.get(key);
    if (existing !== undefined) {
      this.totalBytes -= existing.bytes.length;
      this.entries.delete(key);
    }
    this.entries.set(key, entry);
    this.totalBytes += entry.bytes.length;
    while (this.entries.size > this.maxEntries || this.totalBytes > this.maxBytes) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey === undefined) break;
      const oldest = this.entries.get(oldestKey);
      this.entries.delete(oldestKey);
      this.totalBytes -= oldest?.bytes.length ?? 0;
      this.evictions += 1;
    }
    return true;
  }

  /** 清空缓存（测试/内存回收用）。 */
  clear(): void {
    this.entries.clear();
    this.totalBytes = 0;
  }

  /** 读取统计。 */
  stats(): LabelCacheStats {
    return {
      entries: this.entries.size,
      bytes: this.totalBytes,
      hits: this.hits,
      misses: this.misses,
      evictions: this.evictions,
    };
  }
}
