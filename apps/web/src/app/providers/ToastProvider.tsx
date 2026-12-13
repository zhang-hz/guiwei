/**
 * 轻提示（Toast）服务。
 *
 * 约束：
 * - 提示是短生命周期的 UI 反馈，不承载业务状态；成功/失败语义由调用方（feature 命令）决定，
 *   需要用户处理的信息必须同时落通知中心/任务卡/行内，不能只靠 Toast；
 * - 生命周期按通道约定 2.6s（成功）/3.6s（失败），自动消失且不进入历史；
 * - 视觉宿主由壳层渲染（必须位于 `.app` 内部，玻璃材质与定位依赖应用容器），
 *   本 Provider 只提供 `show`/`clear` 命令接口；
 * - 现有页面仍通过客户端 store 触发提示，因此默认实现桥接该通道；等页面命令迁入
 *   `features/*` 后，只需替换本模块默认实现的存储，调用点与视觉宿主不变。
 */
import { createContext, useContext, useMemo, type ReactNode } from "react";

import { useApp, type ToastOptions } from "../../store";

interface ToastContextValue {
  /** 显示一条短提示；同一时刻只保留最新一条。 */
  show: (text: string, options?: ToastOptions) => void;
  /** 主动收起当前提示。 */
  clear: () => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const showToast = useApp((state) => state.showToast);
  const clearToast = useApp((state) => state.clearToast);
  const value = useMemo<ToastContextValue>(
    () => ({ show: showToast, clear: clearToast }),
    [showToast, clearToast],
  );
  return <ToastContext.Provider value={value}>{children}</ToastContext.Provider>;
}

/** 读取提示命令；只能在 `ToastProvider` 内使用。 */
export function useToast(): ToastContextValue {
  const value = useContext(ToastContext);
  if (!value) throw new Error("useToast 必须在 ToastProvider 内使用");
  return value;
}
