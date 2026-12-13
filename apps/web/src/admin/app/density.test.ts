// @vitest-environment jsdom
/**
 * 密度偏好契约：三档标签/行高、文档根 dataset、持久化到 `guiwei-admin`。
 *
 * 密度是表格行高与设置视图的共同来源；DataTable 通过 `html[data-admin-density]`
 * 派生行高，因此 dataset 写入与 token 行高必须一致。
 */
import { beforeEach, describe, expect, it } from "vitest";

import {
  ADMIN_DENSITY_LABELS,
  ADMIN_DENSITY_OPTIONS,
  adminDensityRowHeight,
  applyAdminDensity,
  readAdminDensity,
  setAdminDensity,
} from "./density";
import { ADMIN_PREFERENCES_KEY, DEFAULT_ADMIN_PREFERENCES, readAdminPreferences, updateAdminPreferences } from "./admin-preferences";

describe("表格密度", () => {
  beforeEach(() => {
    window.localStorage.clear();
    updateAdminPreferences(DEFAULT_ADMIN_PREFERENCES);
    window.localStorage.clear();
    delete document.documentElement.dataset.adminDensity;
  });

  it("三档顺序固定：紧凑 / 标准 / 舒适", () => {
    expect(ADMIN_DENSITY_OPTIONS.map((option) => option.value)).toEqual([
      "compact",
      "standard",
      "comfortable",
    ]);
    expect(ADMIN_DENSITY_LABELS.compact).toBe("紧凑");
    expect(ADMIN_DENSITY_LABELS.standard).toBe("标准");
    expect(ADMIN_DENSITY_LABELS.comfortable).toBe("舒适");
  });

  it("行高 36 / 44 / 52 与 admin/app/tokens.css 的 --adm-row-h 一致", () => {
    expect(adminDensityRowHeight("compact")).toBe(36);
    expect(adminDensityRowHeight("standard")).toBe(44);
    expect(adminDensityRowHeight("comfortable")).toBe(52);
  });

  it("写入密度会持久化到 guiwei-admin，并同步 html dataset", () => {
    setAdminDensity("comfortable");
    const stored = JSON.parse(
      window.localStorage.getItem(ADMIN_PREFERENCES_KEY) ?? "{}",
    ) as { density?: string };
    expect(stored.density).toBe("comfortable");
    expect(readAdminDensity()).toBe("comfortable");
    expect(readAdminPreferences().density).toBe("comfortable");

    applyAdminDensity("compact");
    expect(document.documentElement.dataset.adminDensity).toBe("compact");
  });
});
