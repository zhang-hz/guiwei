// @vitest-environment jsdom
/**
 * 管理台本机偏好：默认值、脏数据回退、合并写入、外观 dataset 映射。
 *
 * localStorage 键 `guiwei-admin` 是管理台与客户端隔离的唯一持久化入口；
 * 读取失败/脏数据必须回退默认值而不是让工作台崩溃。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  ADMIN_PREFERENCES_KEY,
  DEFAULT_ADMIN_PREFERENCES,
  applyAdminAppearance,
  readAdminPreferences,
  subscribeAdminPreferences,
  updateAdminPreferences,
} from "./admin-preferences";

describe("管理台本机偏好", () => {
  beforeEach(() => {
    window.localStorage.clear();
    document.documentElement.removeAttribute("data-mood");
    document.documentElement.removeAttribute("data-glass");
    document.documentElement.removeAttribute("data-still");
    updateAdminPreferences(DEFAULT_ADMIN_PREFERENCES);
    window.localStorage.clear();
  });

  it("没有存储时返回默认偏好（不抛错）", () => {
    expect(readAdminPreferences()).toEqual(DEFAULT_ADMIN_PREFERENCES);
    expect(window.localStorage.getItem(ADMIN_PREFERENCES_KEY)).toBeNull();
  });

  it("脏数据/旧版本字段逐项回退，未知字段被忽略", async () => {
    window.localStorage.setItem(
      ADMIN_PREFERENCES_KEY,
      JSON.stringify({
        density: "huge",
        pageSize: 9999,
        inspectorDefaultOpen: "yes",
        appearance: { mood: "neon", glass: "opaque", reduceMotion: "reduce" },
        legacyField: true,
      }),
    );
    // 模块内缓存已初始化；重置模块得到“冷启动读存储”的真实路径。
    vi.resetModules();
    const fresh = await import("./admin-preferences");
    const parsed = fresh.readAdminPreferences();
    expect(parsed.density).toBe(DEFAULT_ADMIN_PREFERENCES.density);
    // 已删除的死配置字段不会再被读入/暴露。
    expect(parsed).not.toHaveProperty("pageSize");
    expect(parsed).not.toHaveProperty("inspectorDefaultOpen");
    // 合法字段保留，非法 mood 回退 null（跟随启动外观）。
    expect(parsed.appearance.mood).toBeNull();
    expect(parsed.appearance.glass).toBe("opaque");
    expect(parsed.appearance.reduceMotion).toBe("reduce");
    expect(parsed).not.toHaveProperty("legacyField");
  });

  it("合并写入：只改传入字段，appearance 支持部分合并", () => {
    updateAdminPreferences({ density: "compact", appearance: { mood: "dusk" } });
    const stored = JSON.parse(
      window.localStorage.getItem(ADMIN_PREFERENCES_KEY) ?? "{}",
    ) as Record<string, unknown>;
    expect(stored.density).toBe("compact");
    expect(stored).not.toHaveProperty("pageSize");
    expect(stored.appearance).toMatchObject({
      mood: "dusk",
      glass: null,
      reduceMotion: "system",
    });

    updateAdminPreferences({ appearance: { reduceMotion: "reduce" } });
    const preferences = readAdminPreferences();
    expect(preferences.appearance.mood).toBe("dusk");
    expect(preferences.appearance.reduceMotion).toBe("reduce");
    expect(preferences.density).toBe("compact");
  });

  it("appearance 写 dataset：设置后生效，取消后回收", () => {
    updateAdminPreferences({
      appearance: { mood: "studio", glass: "reduced", reduceMotion: "reduce" },
    });
    expect(document.documentElement.dataset.mood).toBe("studio");
    expect(document.documentElement.dataset.glass).toBe("reduced");
    expect(document.documentElement.dataset.still).toBe("1");

    updateAdminPreferences({ appearance: { mood: null, glass: null, reduceMotion: "system" } });
    expect(document.documentElement.dataset.mood).toBeUndefined();
    expect(document.documentElement.dataset.glass).toBeUndefined();
    expect(document.documentElement.dataset.still).toBeUndefined();
  });

  it("applyAdminAppearance 未设置字段时不覆盖启动期外观", () => {
    document.documentElement.dataset.mood = "porcelain";
    applyAdminAppearance(DEFAULT_ADMIN_PREFERENCES);
    expect(document.documentElement.dataset.mood).toBe("porcelain");
  });

  it("写入后通知订阅者，可取消订阅", () => {
    const listener = vi.fn();
    const unsubscribe = subscribeAdminPreferences(listener);
    updateAdminPreferences({ density: "comfortable" });
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
    updateAdminPreferences({ density: "standard" });
    expect(listener).toHaveBeenCalledTimes(1);
  });
});
