/**
 * 端入口重定向（`/m`、`/pad`、`/pc`、`/admin`）。
 *
 * 时序约束：设备档必须在会话重定向之前落定。会话门在未认证时会把任意受保护路径替换成
 * `/onboarding?next=...`；若入口重定向放在会话门之后，`/pad` 会在设备档写入前被替换掉，
 * 导致回落桌面档。因此本组件位于 `SessionGate` 之外：先固定设备档，再替换入口路径。
 *
 * 入口只记住设备档、不改写 URL（`?device=` 仅用于开发预览切换），由 `useDeviceKind`
 * 的 `applyEntryDevice` 统一实现，避免壳层与入口两处各自推断设备。
 */
import { useEffect, type ReactNode } from "react";
import { Navigate, useLocation } from "react-router-dom";

import type { DeviceKind } from "../../platform/device";
import { resolveEntryRedirect } from "./route-table";

export function EntryRoute({
  onEntryDevice,
  children,
}: {
  onEntryDevice: (kind: DeviceKind) => void;
  children: ReactNode;
}) {
  const location = useLocation();
  const entry = resolveEntryRedirect(location.pathname);
  const entryDevice = entry?.device;
  const entryTo = entry?.to;

  useEffect(() => {
    if (entryDevice) onEntryDevice(entryDevice);
  }, [entryDevice, onEntryDevice]);

  if (entryTo) return <Navigate to={entryTo} replace />;
  return <>{children}</>;
}
