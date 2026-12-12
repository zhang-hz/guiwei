/**
 * DEV 预览个人偏好端口（仅 DEV）。
 *
 * 用途：`/notifications` 的「偏好」与首页/找物在使用个人偏好端点时不必依赖后端；
 * 只实现 `GET/PATCH /me/preferences` 的通知静音部分，最近搜索保持只读空值。
 *
 * 边界：状态只存在内存；PATCH 按共享契约做部分更新（`notificationPrefs` 整体替换）。
 */
import {
  PreferencesResponse,
  type NotificationKind,
  type PatchPreferencesRequest,
} from "@guiwei/shared";

import type { FamilyApi } from "../types";

/** 预览偏好状态（跨页面共享同一数据源实例）。 */
interface PreviewPreferencesState {
  recentSearches: string[];
  mutedKinds: NotificationKind[];
}

/** 创建预览个人偏好端口。 */
export function createPreviewPreferencesApi(): Pick<FamilyApi, "getPreferences" | "patchPreferences"> {
  const state: PreviewPreferencesState = {
    recentSearches: ["露营灯", "电池"],
    mutedKinds: [],
  };

  const toResponse = (): PreferencesResponse =>
    PreferencesResponse.parse({
      preferences: {
        recentSearches: state.recentSearches,
        notificationPrefs: { mutedKinds: state.mutedKinds },
      },
    });

  return {
    async getPreferences() {
      return { data: toResponse(), etag: null, notModified: false as const };
    },

    async patchPreferences(input: PatchPreferencesRequest) {
      if (input.recentSearches !== undefined) state.recentSearches = input.recentSearches;
      if (input.notificationPrefs !== undefined) state.mutedKinds = input.notificationPrefs.mutedKinds;
      return { data: toResponse(), etag: null, replayed: false };
    },
  };
}
