/**
 * 前台恢复刷新兜底测试。
 *
 * 覆盖：可见性/pageshow/focus 触发核心资源根失效、隐藏/离线跳过、连发事件去抖、卸载清理。
 * 使用注入的事件源与时间源，不依赖 jsdom 与真实浏览器（单元测试不启动浏览器）。
 */
import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";

import {
  FOREGROUND_REFRESH_MIN_INTERVAL_MS,
  FOREGROUND_REFRESH_ROOTS,
  installForegroundRefresh,
  refreshCoreQueries,
  type ForegroundEventSource,
  type ForegroundVisibilitySource,
} from "./foreground-refresh";

/** 可手动派发事件的假事件源。 */
class FakeEventSource implements ForegroundEventSource {
  private readonly listeners = new Map<string, Set<() => void>>();

  addEventListener(type: string, listener: () => void): void {
    const set = this.listeners.get(type) ?? new Set<() => void>();
    set.add(listener);
    this.listeners.set(type, set);
  }

  removeEventListener(type: string, listener: () => void): void {
    this.listeners.get(type)?.delete(listener);
  }

  dispatch(type: string): void {
    for (const listener of this.listeners.get(type) ?? []) listener();
  }

  get listenerCount(): number {
    let count = 0;
    for (const set of this.listeners.values()) count += set.size;
    return count;
  }
}

/** 带可见性状态的假文档。 */
class FakeDocument extends FakeEventSource implements ForegroundVisibilitySource {
  visibilityState: "visible" | "hidden" | string = "visible";
}

/** 记录失效过滤器的查询客户端替身。 */
function createSpyClient() {
  const client = new QueryClient();
  const invalidateQueries = vi.spyOn(client, "invalidateQueries").mockResolvedValue();
  return { client, invalidateQueries };
}

/** 装配假环境。 */
function setup(options: { now?: () => number; isOnline?: () => boolean } = {}) {
  const documentSource = new FakeDocument();
  const windowSource = new FakeEventSource();
  const { client, invalidateQueries } = createSpyClient();
  const uninstall = installForegroundRefresh(client, {
    document: documentSource,
    window: windowSource,
    now: options.now,
    isOnline: options.isOnline,
  });
  return { documentSource, windowSource, client, invalidateQueries, uninstall };
}

/** 失效函数的最小侦察接口（只读取调用记录，避免依赖 Spy 的泛型展开）。 */
interface InvalidateSpyLike {
  mock: { calls: unknown[][] };
}

/** 取出失效过滤器键（`unknown` → 可比较的普通数组）。 */
function invalidatedKeys(invalidateQueries: InvalidateSpyLike): unknown[][] {
  return invalidateQueries.mock.calls.map((call) => {
    const filters = call[0] as { queryKey: readonly unknown[] } | undefined;
    return filters ? [...filters.queryKey] : [];
  });
}

describe("前台恢复刷新", () => {
  it("可见性恢复可见时失效全部核心资源根", () => {
    const { documentSource, invalidateQueries } = setup();
    documentSource.visibilityState = "visible";
    documentSource.dispatch("visibilitychange");
    const keys = invalidatedKeys(invalidateQueries);
    expect(keys).toHaveLength(FOREGROUND_REFRESH_ROOTS.length);
    for (const root of FOREGROUND_REFRESH_ROOTS) {
      expect(keys).toContainEqual([...root]);
    }
  });

  it("页面隐藏时不发失效（避免后台无意义请求）", () => {
    const { documentSource, invalidateQueries } = setup();
    documentSource.visibilityState = "hidden";
    documentSource.dispatch("visibilitychange");
    expect(invalidateQueries).not.toHaveBeenCalled();
  });

  it("pageshow 与 focus 都触发前台校验（覆盖 iOS PWA 与 bfcache 恢复）", () => {
    let now = 10_000;
    const { windowSource, invalidateQueries } = setup({ now: () => now });
    windowSource.dispatch("pageshow");
    expect(invalidateQueries).toHaveBeenCalledTimes(FOREGROUND_REFRESH_ROOTS.length);
    invalidateQueries.mockClear();
    now += FOREGROUND_REFRESH_MIN_INTERVAL_MS;
    windowSource.dispatch("focus");
    expect(invalidateQueries).toHaveBeenCalledTimes(FOREGROUND_REFRESH_ROOTS.length);
  });

  it("连发事件在去抖窗口内只触发一批失效", () => {
    let now = 1_000;
    const { documentSource, windowSource, invalidateQueries } = setup({ now: () => now });
    documentSource.dispatch("visibilitychange");
    expect(invalidateQueries).toHaveBeenCalledTimes(FOREGROUND_REFRESH_ROOTS.length);

    invalidateQueries.mockClear();
    now += FOREGROUND_REFRESH_MIN_INTERVAL_MS - 1;
    windowSource.dispatch("focus");
    windowSource.dispatch("pageshow");
    expect(invalidateQueries).not.toHaveBeenCalled();

    now += 2;
    windowSource.dispatch("pageshow");
    expect(invalidateQueries).toHaveBeenCalledTimes(FOREGROUND_REFRESH_ROOTS.length);
  });

  it("离线时不触发（读由离线态与持久化缓存处理）", () => {
    const { documentSource, invalidateQueries } = setup({ isOnline: () => false });
    documentSource.dispatch("visibilitychange");
    expect(invalidateQueries).not.toHaveBeenCalled();
  });

  it("卸载后移除全部监听且不再触发", () => {
    const { documentSource, windowSource, invalidateQueries, uninstall } = setup();
    expect(documentSource.listenerCount).toBe(1);
    expect(windowSource.listenerCount).toBe(2);
    uninstall();
    expect(documentSource.listenerCount).toBe(0);
    expect(windowSource.listenerCount).toBe(0);
    documentSource.dispatch("visibilitychange");
    windowSource.dispatch("focus");
    expect(invalidateQueries).not.toHaveBeenCalled();
  });

  it("refreshCoreQueries 对每个域根各失效一次", () => {
    const { client, invalidateQueries } = createSpyClient();
    refreshCoreQueries(client);
    const keys = invalidatedKeys(invalidateQueries);
    expect(keys).toHaveLength(FOREGROUND_REFRESH_ROOTS.length);
    expect(new Set(keys.map((key) => JSON.stringify(key))).size).toBe(keys.length);
  });
});
