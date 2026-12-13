/**
 * 管理台本机偏好存储（localStorage 键 `guiwei-admin`）。
 *
 * 定位：只保存“本机、非业务”的展示偏好——表格密度与外观（mood/glass/减少动态）。
 * 与客户端偏好（zustand persist `guiwei-prototype`）隔离，不写入服务端、不进入领域 store。
 *
 * 边界：
 * - 读写失败（隐私模式、禁用存储、配额不足）回退默认值，不能让管理台不可用；
 * - 读取时逐字段校验，脏数据/旧版本字段被忽略而不是让页面崩溃；
 * - 写入时合并，不覆盖其它模块放在同一 JSON 里的字段；
 * - 外观数据集只在明确设置过对应字段时写入/移除，未设置时不碰启动期由 URL 决定的外观。
 */
import { useSyncExternalStore } from "react";

/** 表格密度三档：紧凑 / 标准 / 舒适。 */
export type AdminDensity = "compact" | "standard" | "comfortable";

/** 减少动态偏好：跟随系统 / 强制减少。 */
export type AdminMotionPreference = "system" | "reduce";

/** 本机外观（mood/glass 关闭时为 null，表示跟随启动参数或系统）。 */
export interface AdminAppearancePreferences {
  mood: "porcelain" | "studio" | "dusk" | null;
  glass: "full" | "reduced" | "opaque" | null;
  reduceMotion: AdminMotionPreference;
}

/** 管理台本机偏好（只保留有 UI/消费者的字段，避免死配置）。 */
export interface AdminPreferences {
  density: AdminDensity;
  appearance: AdminAppearancePreferences;
}

/** 合并补丁：appearance 允许只传要改的字段。 */
export type AdminPreferencesPatch = Partial<Omit<AdminPreferences, "appearance">> & {
  appearance?: Partial<AdminAppearancePreferences>;
};

/** localStorage 键；与客户端偏好隔离。 */
export const ADMIN_PREFERENCES_KEY = "guiwei-admin";

/** 默认偏好：标准密度、外观跟随系统/启动参数。 */
export const DEFAULT_ADMIN_PREFERENCES: AdminPreferences = {
  density: "standard",
  appearance: { mood: null, glass: null, reduceMotion: "system" },
};

const DENSITIES: readonly AdminDensity[] = ["compact", "standard", "comfortable"];
const MOODS: readonly NonNullable<AdminAppearancePreferences["mood"]>[] = [
  "porcelain",
  "studio",
  "dusk",
];
const GLASS_LEVELS: readonly NonNullable<AdminAppearancePreferences["glass"]>[] = [
  "full",
  "reduced",
  "opaque",
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function pickFrom<T extends string | number>(
  value: unknown,
  allowed: readonly T[],
  fallback: T,
): T {
  return allowed.includes(value as T) ? (value as T) : fallback;
}

/** 把任意存储值收敛为合法偏好；未知字段丢弃，缺省字段取默认值。 */
function sanitizePreferences(raw: unknown): AdminPreferences {
  const base = DEFAULT_ADMIN_PREFERENCES;
  if (!isRecord(raw)) return base;
  const appearance = isRecord(raw.appearance) ? raw.appearance : {};
  return {
    density: pickFrom(raw.density, DENSITIES, base.density),
    appearance: {
      mood:
        appearance.mood === null || MOODS.includes(appearance.mood as never)
          ? (appearance.mood as AdminAppearancePreferences["mood"])
          : base.appearance.mood,
      glass:
        appearance.glass === null || GLASS_LEVELS.includes(appearance.glass as never)
          ? (appearance.glass as AdminAppearancePreferences["glass"])
          : base.appearance.glass,
      reduceMotion:
        appearance.reduceMotion === "reduce" || appearance.reduceMotion === "system"
          ? appearance.reduceMotion
          : base.appearance.reduceMotion,
    },
  };
}

const listeners = new Set<() => void>();
/** 缓存已解析偏好；`null` 表示尚未从存储读取。 */
let cache: AdminPreferences | null = null;
/** 已经写入过 dataset 的外观字段，用于“取消设置”时精确回收。 */
const appliedAppearance = new Set<"mood" | "glass" | "still">();

/** 读取偏好（含 localStorage 解析与校验），结果在写入前保持稳定引用。 */
export function readAdminPreferences(): AdminPreferences {
  if (cache) return cache;
  try {
    const text = window.localStorage.getItem(ADMIN_PREFERENCES_KEY);
    cache = sanitizePreferences(text ? (JSON.parse(text) as unknown) : null);
  } catch {
    cache = DEFAULT_ADMIN_PREFERENCES;
  }
  return cache;
}

function notify(): void {
  for (const listener of [...listeners]) listener();
}

/** 订阅偏好变化；返回取消订阅函数。 */
export function subscribeAdminPreferences(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** `useSyncExternalStore` 快照：写入前引用稳定。 */
export function getAdminPreferencesSnapshot(): AdminPreferences {
  return readAdminPreferences();
}

/** 把外观偏好映射到 `html[data-*]`；未设置的字段保持启动期取值不动。 */
export function applyAdminAppearance(preferences: AdminPreferences = readAdminPreferences()): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  const { mood, glass, reduceMotion } = preferences.appearance;
  if (mood) {
    root.dataset.mood = mood;
    appliedAppearance.add("mood");
  } else if (appliedAppearance.delete("mood")) {
    delete root.dataset.mood;
  }
  if (glass) {
    root.dataset.glass = glass;
    appliedAppearance.add("glass");
  } else if (appliedAppearance.delete("glass")) {
    delete root.dataset.glass;
  }
  if (reduceMotion === "reduce") {
    root.dataset.still = "1";
    appliedAppearance.add("still");
  } else if (appliedAppearance.delete("still")) {
    delete root.dataset.still;
  }
}

/**
 * 合并写入偏好并通知订阅者。
 *
 * 存储不可用时只更新内存缓存：本次会话仍生效，刷新后回退默认值（不阻塞操作）。
 */
export function updateAdminPreferences(patch: AdminPreferencesPatch): AdminPreferences {
  const current = readAdminPreferences();
  const next: AdminPreferences = {
    ...current,
    ...patch,
    appearance: { ...current.appearance, ...patch.appearance },
  };
  cache = next;
  try {
    window.localStorage.setItem(ADMIN_PREFERENCES_KEY, JSON.stringify(next));
  } catch {
    // 存储不可用：偏好只在本会话有效。
  }
  applyAdminAppearance(next);
  notify();
  return next;
}

/** React 订阅入口：读取当前偏好，写入走 {@link updateAdminPreferences}。 */
export function useAdminPreferences(): AdminPreferences {
  return useSyncExternalStore(
    subscribeAdminPreferences,
    getAdminPreferencesSnapshot,
    getAdminPreferencesSnapshot,
  );
}
