/**
 * 管理台表格密度：紧凑 / 标准 / 舒适三档。
 *
 * 密度是个人偏好而非业务数据，统一存 `localStorage["guiwei-admin"]`（见 admin-preferences），
 * 并写 `html[data-admin-density]` 供壳层样式与 DataTable 读取；与客户端偏好隔离。
 *
 * 边界：读取失败回退标准档；任何视图/设置页都只通过本模块读写，避免同一 JSON 键各写一份。
 */
import { useCallback, useEffect, useMemo } from "react";

import {
  readAdminPreferences,
  updateAdminPreferences,
  useAdminPreferences,
  type AdminDensity,
} from "./admin-preferences";

export type { AdminDensity };

/** 密度展示文案。 */
export const ADMIN_DENSITY_LABELS: Readonly<Record<AdminDensity, string>> = {
  compact: "紧凑",
  standard: "标准",
  comfortable: "舒适",
};

/** Segmented/设置页使用的三档选项（顺序即界面顺序）。 */
export const ADMIN_DENSITY_OPTIONS: readonly { value: AdminDensity; label: string }[] = [
  { value: "compact", label: ADMIN_DENSITY_LABELS.compact },
  { value: "standard", label: ADMIN_DENSITY_LABELS.standard },
  { value: "comfortable", label: ADMIN_DENSITY_LABELS.comfortable },
];

/** 密度对应的表格行高（px）；与 admin/app/tokens.css 的 `--adm-row-h` 保持一致。 */
export function adminDensityRowHeight(density: AdminDensity): number {
  if (density === "compact") return 36;
  if (density === "comfortable") return 52;
  return 44;
}

/** 把密度写到文档根节点；样式与 DataTable 通过 `html[data-admin-density]` 派生行高。 */
export function applyAdminDensity(density: AdminDensity): void {
  if (typeof document === "undefined") return;
  document.documentElement.dataset.adminDensity = density;
}

/** 当前密度（同步读取，不订阅）。 */
export function readAdminDensity(): AdminDensity {
  return readAdminPreferences().density;
}

/** 写入密度（同步，非 React 场景）。 */
export function setAdminDensity(density: AdminDensity): void {
  updateAdminPreferences({ density });
}

/**
 * 密度订阅 hook：壳层头部 Segmented 与设置视图共用。
 *
 * 返回值稳定 pack（只在密度变化时重建），可直接解构。
 */
export function useAdminDensity(): {
  density: AdminDensity;
  setDensity: (density: AdminDensity) => void;
  options: readonly { value: AdminDensity; label: string }[];
} {
  const preferences = useAdminPreferences();
  const density = preferences.density;

  useEffect(() => {
    applyAdminDensity(density);
  }, [density]);

  const setDensity = useCallback((next: AdminDensity) => {
    setAdminDensity(next);
  }, []);

  return useMemo(
    () => ({ density, setDensity, options: ADMIN_DENSITY_OPTIONS }),
    [density, setDensity],
  );
}
