/**
 * 应用级设备档状态。
 *
 * 职责：把「设备档判定」收敛为一处状态，供壳层、平台上下文与开发预览共同消费；
 * 判定规则本身在 `platform/device`，本模块只负责生命周期与持久化。
 *
 * 三个入口语义：
 * - 启动：解析 `?device=` → 本会话记忆 → 真实设备推断；
 * - 入口重定向（`/m`、`/pad`、`/pc`、`/admin`）：强制对应设备档并记住，不改写 URL；
 * - 开发预览切换：固定设备档并写入 `?device=`，刷新后保持（仅开发构建可达）。
 *
 * 跨壳层跳转（PC 管理台 → 共享页面）由 `usePlatformNavigate` 写入桌面档，
 * 回到共享页面时由 {@link DeviceController.syncStoredPreview} 恢复，避免落回手机外框。
 */
import { useCallback, useEffect, useRef, useState } from "react";

import {
  detectTabletKind,
  deviceKindFromParam,
  readPreviewDevice,
  resolveInitialDevice,
  storePreviewDevice,
  type DeviceKind,
} from "../../platform/device";

export interface DeviceController {
  /** 当前设备档。 */
  kind: DeviceKind;
  /** 开发预览切换：固定设备档、记住并写入 URL 参数。 */
  setPreviewDevice: (kind: DeviceKind) => void;
  /** 端入口重定向：固定并记住设备档，不写入 URL（入口路径随后被替换）。 */
  applyEntryDevice: (kind: DeviceKind) => void;
  /** 从会话记忆恢复设备档（跨壳层返回共享页面时调用）。 */
  syncStoredPreview: () => void;
}

/** 把 `?device=` 写成当前地址的查询参数；使用 replaceState 不产生额外历史记录。 */
function writePreviewParam(kind: DeviceKind): void {
  const url = new URL(window.location.href);
  url.searchParams.set("device", kind);
  window.history.replaceState(window.history.state, "", url);
}

export function useDeviceKind(): DeviceController {
  const [state, setState] = useState(() => resolveInitialDevice());
  // 显式选择（URL/入口/预览切换）后固定设备档：窗口尺寸变化不得覆盖用户选择。
  const pinnedRef = useRef(state.pinned);

  const apply = useCallback((kind: DeviceKind, options: { writeUrl: boolean }) => {
    pinnedRef.current = true;
    storePreviewDevice(kind);
    setState((previous) =>
      previous.kind === kind ? previous : { kind, pinned: true },
    );
    if (options.writeUrl) writePreviewParam(kind);
  }, []);

  const setPreviewDevice = useCallback(
    (kind: DeviceKind) => apply(kind, { writeUrl: true }),
    [apply],
  );

  const applyEntryDevice = useCallback(
    (kind: DeviceKind) => apply(kind, { writeUrl: false }),
    [apply],
  );

  const syncStoredPreview = useCallback(() => {
    // 当前 URL 已显式声明设备档时以 URL 为准：显式深链接/预览分享优先级最高。
    if (deviceKindFromParam(new URLSearchParams(window.location.search).get("device"))) return;
    const stored = readPreviewDevice();
    if (!stored) return;
    setState((previous) => {
      if (previous.kind === stored) return previous;
      pinnedRef.current = true;
      return { kind: stored, pinned: true };
    });
  }, []);

  // 真实平板旋转/Stage Manager 改尺寸时横竖屏自适应；显式固定或桌面/手机档不参与。
  useEffect(() => {
    if (pinnedRef.current) return;
    if (state.kind === "desktop" || state.kind === "iphone") return;
    const sync = () => {
      if (pinnedRef.current) return;
      const detected = detectTabletKind();
      if (detected && detected !== state.kind) {
        setState({ kind: detected, pinned: false });
      }
    };
    window.addEventListener("resize", sync);
    window.addEventListener("orientationchange", sync);
    return () => {
      window.removeEventListener("resize", sync);
      window.removeEventListener("orientationchange", sync);
    };
  }, [state.kind]);

  // 记住当前设备档，保证从 PC 管理台回到共享页面时仍使用同一壳层。
  useEffect(() => {
    storePreviewDevice(state.kind);
  }, [state.kind]);

  return {
    kind: state.kind,
    setPreviewDevice,
    applyEntryDevice,
    syncStoredPreview,
  };
}
