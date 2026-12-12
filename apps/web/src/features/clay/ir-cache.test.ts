/**
 * ir-cache 单元测试（纯逻辑，node 环境）。
 */

import { CLAY_KIT_VERSION } from "@guiwei/shared";
import { describe, expect, it } from "vitest";

import {
  IR_CACHE_MAX_ENTRIES,
  createIrCache,
  irCacheKey,
  irRevisionKey,
  type IrCachePersistence,
} from "./ir-cache";
import type { ClayIR } from "./types";

const ir = (label: string): ClayIR =>
  ({
    format: "guiwei.clay.scene",
    version: 2,
    kitVersion: CLAY_KIT_VERSION,
    units: "cm",
    palette: { primary: "#C9805C" },
    root: { kind: "group", transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] }, children: [] },
    label,
  }) as unknown as ClayIR;

const entry = (hash: string, label: string) => ({
  key: irCacheKey(hash, CLAY_KIT_VERSION),
  irHash: hash,
  kitVersion: CLAY_KIT_VERSION,
  ir: ir(label),
  stats: null,
  paletteRemap: [],
  etag: `etag-${hash}`,
  storedAt: 1,
});

describe("ir-cache", () => {
  it("LRU 淘汰最久未用条目并统计命中/未命中", () => {
    const cache = createIrCache({ maxEntries: 2 });
    cache.set(entry("a", "a"));
    cache.set(entry("b", "b"));
    expect(cache.get(irCacheKey("a", CLAY_KIT_VERSION))).toBeDefined();
    cache.set(entry("c", "c")); // b 最久未用 → 淘汰
    expect(cache.get(irCacheKey("b", CLAY_KIT_VERSION))).toBeUndefined();
    expect(cache.get(irCacheKey("a", CLAY_KIT_VERSION))).toBeDefined();
    expect(cache.get(irCacheKey("c", CLAY_KIT_VERSION))).toBeDefined();
    const stats = cache.stats();
    expect(stats.size).toBe(2);
    expect(stats.maxEntries).toBe(2);
    expect(stats.evictions).toBe(1);
    expect(stats.hits).toBeGreaterThanOrEqual(2);
    expect(stats.misses).toBe(1);
  });

  it("默认容量常量为 64", () => {
    expect(IR_CACHE_MAX_ENTRIES).toBe(64);
  });

  it("持久化：写入后可 hydrate 恢复；损坏信封安全忽略", () => {
    let stored: string | null = null;
    const persistence: IrCachePersistence = {
      load: () => stored,
      save: (serialized) => {
        stored = serialized;
        return true;
      },
      clear: () => {
        stored = null;
      },
    };
    const first = createIrCache({ persistence });
    first.set(entry("a", "a"));
    expect(stored).not.toBeNull();

    const restored = createIrCache({ persistence });
    const hydrated = restored.get(irCacheKey("a", CLAY_KIT_VERSION));
    expect(hydrated?.irHash).toBe("a");
    expect(restored.stats().persistence).toBe("active");

    stored = "{not-json";
    const broken = createIrCache({ persistence });
    expect(broken.stats().size).toBe(0);
  });

  it("持久化写入失败时静默禁用，不影响内存缓存", () => {
    const persistence: IrCachePersistence = {
      load: () => null,
      save: () => false,
      clear: () => undefined,
    };
    const cache = createIrCache({ persistence });
    cache.set(entry("a", "a"));
    expect(cache.stats().persistence).toBe("disabled");
    expect(cache.get(irCacheKey("a", CLAY_KIT_VERSION))?.irHash).toBe("a");
  });

  it("修订键辅助函数稳定", () => {
    expect(irRevisionKey("m1", 3)).toBe("m1:3");
  });
});
