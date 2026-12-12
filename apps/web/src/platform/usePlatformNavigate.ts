import { useCallback } from "react";
import { useNavigate, type NavigateOptions, type To } from "react-router-dom";

import { storePreviewDevice } from "./device";
import { usePlatform } from "./PlatformContext";

/**
 * 平台感知路由：从 PC 管理台等桌面壳层进入共享页面时，先固定桌面预览档，
 * 避免落回手机设备框。所有平台专属页面跨壳层跳转都必须使用它，而不是直接
 * `useNavigate` —— 这是防止「PC 点击跳 iPhone」的架构约束。
 *
 * 与 `useNavigate` 的签名保持兼容（含数字形式的返回上一页），调用方无需区分。
 */
export function usePlatformNavigate() {
  const navigate = useNavigate();
  const { profile } = usePlatform();
  return useCallback(
    (to: To | number, options?: NavigateOptions) => {
      if (profile === "desktop") storePreviewDevice("desktop");
      if (typeof to === "number") navigate(to);
      else navigate(to, options);
    },
    [navigate, profile],
  );
}

/**
 * 平台感知的返回：历史栈有上一页时返回上一页，否则回到 `fallback`。
 * 用于推入页的显式返回按钮——iOS PWA 没有系统边缘返回手势，
 * 从深链/主屏图标直接进入时也必须能回到可继续操作的位置。
 */
export function usePlatformBack(fallback = "/") {
  const platformNavigate = usePlatformNavigate();
  return useCallback(() => {
    const state = window.history.state as { idx?: number } | null;
    const index = typeof state?.idx === "number" ? state.idx : 0;
    if (index > 0) platformNavigate(-1);
    else platformNavigate(fallback, { replace: true });
  }, [platformNavigate, fallback]);
}
