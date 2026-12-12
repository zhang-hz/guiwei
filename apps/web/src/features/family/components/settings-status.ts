/**
 * 设置栏目的行内状态（保存成功 / 冲突 / 失败）。
 *
 * 职责：把「成功提示 2 秒后消失、冲突提示说明后消失、失败提示保持到下次操作」的
 * 计时规则收敛为一个 hook，五个设置栏目共用同一套反馈节奏。
 *
 * 边界：只管理状态与计时，不发请求；不弹全局 Toast（设计明确行内优先）。
 */

import { useCallback, useEffect, useRef, useState } from "react";

/** 行内状态语气；notice 会自动消失，error 保持到下一次状态变更。 */
export type SettingsStatusTone = "notice" | "error";

export interface SettingsStatus {
  tone: SettingsStatusTone;
  text: string;
}

/** 自动消失时长：成功短、冲突说明长一点，失败不自动消失。 */
const NOTICE_TIMEOUT_MS = 2400;
const CONFLICT_TIMEOUT_MS = 4200;

/**
 * 设置栏目的行内状态。
 *
 * @returns 当前状态与两个写入方法；`notice` 的 `holdMs` 可由调用方覆盖
 *          （冲突提示需要比普通成功提示多停留一会儿）。
 */
export function useSettingsStatus() {
  const [status, setStatus] = useState<SettingsStatus | null>(null);
  const timerRef = useRef<number | null>(null);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const showStatus = useCallback(
    (next: SettingsStatus, holdMs?: number) => {
      clearTimer();
      setStatus(next);
      // error 默认保持到下一次操作；成功/冲突按给定时长自动消失。
      const duration = holdMs ?? (next.tone === "error" ? 0 : NOTICE_TIMEOUT_MS);
      if (duration > 0) {
        timerRef.current = window.setTimeout(() => setStatus(null), duration);
      }
    },
    [clearTimer],
  );

  const showConflict = useCallback(
    (text: string) => showStatus({ tone: "notice", text }, CONFLICT_TIMEOUT_MS),
    [showStatus],
  );

  const clearStatus = useCallback(() => {
    clearTimer();
    setStatus(null);
  }, [clearTimer]);

  useEffect(() => clearTimer, [clearTimer]);

  return { status, showStatus, showConflict, clearStatus };
}
