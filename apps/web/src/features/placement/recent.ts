/**
 * 「最近位置」的本地记忆：让重复归位可以一键选中上次用过的格位/收纳盒。
 *
 * 只保存目标稳定键（`cell:<key>` / `container:<id>`），不保存名称或位置树快照：
 * 名称与有效性每次从服务端位置树重新解析，柜子/格位被删后自动失效。
 *
 * 边界：
 * - localStorage 不可用（隐私模式、配额、SSR）时静默退回空列表，不影响归位主流程；
 * - 只记录已归位的目标，不记录「待归位」；最多 3 条，去重后最近的在前；
 * - 键与家庭无关，但只包含位置标识，不含物品名或成员信息。
 */
import { placementTargetKey, type PlacementSelection, type PlacementTargetOption } from "./model";

/** 最近位置存储键；版本后缀允许未来无损清理旧格式。 */
export const RECENT_PLACEMENT_STORAGE_KEY = "guiwei.recent-placement.v1";

/** 最近位置最多保留条数。 */
export const RECENT_PLACEMENT_LIMIT = 3;

/** localStorage 的最小子集；测试可注入内存实现。 */
export interface PlacementRecentStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** 取浏览器 localStorage；SSR 或禁用时返回 null。 */
export function browserPlacementStorage(): PlacementRecentStorage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** 解析持久化键列表：只接受 `cell:`/`container:` 前缀，去重并截断。 */
export function parseRecentPlacementKeys(raw: string | null | undefined): string[] {
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const keys: string[] = [];
  for (const entry of parsed) {
    if (typeof entry !== "string") continue;
    if (!entry.startsWith("cell:") && !entry.startsWith("container:")) continue;
    if (keys.includes(entry)) continue;
    keys.push(entry);
    if (keys.length >= RECENT_PLACEMENT_LIMIT) break;
  }
  return keys;
}

/** 读取最近位置键；存储不可用或内容损坏时返回空列表。 */
export function readRecentPlacementKeys(
  storage: PlacementRecentStorage | null = browserPlacementStorage(),
): string[] {
  if (!storage) return [];
  try {
    return parseRecentPlacementKeys(storage.getItem(RECENT_PLACEMENT_STORAGE_KEY));
  } catch {
    return [];
  }
}

/** 记住一个已归位目标；返回更新后的键列表。 */
export function rememberPlacementKey(
  key: string,
  storage: PlacementRecentStorage | null = browserPlacementStorage(),
): string[] {
  if (!key.startsWith("cell:") && !key.startsWith("container:")) {
    return readRecentPlacementKeys(storage);
  }
  const next = [key, ...readRecentPlacementKeys(storage).filter((entry) => entry !== key)].slice(
    0,
    RECENT_PLACEMENT_LIMIT,
  );
  if (storage) {
    try {
      storage.setItem(RECENT_PLACEMENT_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // 配额或权限失败不影响本次归位；下一次仍会重新尝试。
    }
  }
  return next;
}

/** 把存储键映射回当前位置树中的目标；失效键直接丢弃。 */
export function recentPlacementOptions(
  options: readonly PlacementTargetOption[],
  keys: readonly string[],
): PlacementTargetOption[] {
  const byKey = new Map(options.map((option) => [placementTargetKey(option.target), option]));
  const recent: PlacementTargetOption[] = [];
  for (const key of keys) {
    const option = byKey.get(key);
    if (!option) continue;
    recent.push(option);
    if (recent.length >= RECENT_PLACEMENT_LIMIT) break;
  }
  return recent;
}

/** 最近位置选择 → 持久化键；待归位不进入最近位置。 */
export function rememberPlacementSelection(
  selection: PlacementSelection,
  storage: PlacementRecentStorage | null = browserPlacementStorage(),
): string[] {
  if ("inbox" in selection) return readRecentPlacementKeys(storage);
  return rememberPlacementKey(placementTargetKey(selection), storage);
}
