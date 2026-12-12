/**
 * 扫码页隐私脚注的关闭状态与持久化。
 *
 * 权威依据：`04-interaction-spec.md` §2.7（FR-605）——脚注
 * 「条码查询可关闭；照片不上传商品目录」。关闭属于本地 UI 偏好：
 * 不进领域 store、不上传服务端；存储不可用（隐私模式/禁用 localStorage）时
 * 只影响记住偏好，本次会话仍可关闭。
 */
import { useCallback, useState } from "react";

/** 本地偏好键；版本化便于未来调整脚注内容后重新展示。 */
export const SCAN_PRIVACY_STORAGE_KEY = "guiwei.scan.privacy-note-dismissed";

/** 存储最小接口（测试注入内存实现）。 */
export type PrivacyStorage = Pick<Storage, "getItem" | "setItem">;

/** 浏览器存储；不可用（SSR/隐私模式）时返回 null。 */
function browserStorage(): PrivacyStorage | null {
  try {
    if (typeof window === "undefined") return null;
    return window.localStorage;
  } catch {
    return null;
  }
}

/** 读取关闭状态；损坏值/不可读一律按未关闭处理（隐私提示宁多勿少）。 */
export function readScanPrivacyDismissed(
  storage: PrivacyStorage | null = browserStorage(),
): boolean {
  try {
    return storage?.getItem(SCAN_PRIVACY_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

/** 写入关闭状态；存储不可用时静默忽略。 */
export function writeScanPrivacyDismissed(
  storage: PrivacyStorage | null = browserStorage(),
  dismissed = true,
): void {
  try {
    if (!storage) return;
    if (dismissed) storage.setItem(SCAN_PRIVACY_STORAGE_KEY, "1");
    else storage.setItem(SCAN_PRIVACY_STORAGE_KEY, "0");
  } catch {
    // 存储被禁用时只在本次会话生效。
  }
}

/** 扫码页隐私脚注状态；`dismiss` 同时写本地偏好。 */
export function useScanPrivacyNotice(): { dismissed: boolean; dismiss: () => void } {
  const [dismissed, setDismissed] = useState(readScanPrivacyDismissed);

  const dismiss = useCallback(() => {
    setDismissed(true);
    writeScanPrivacyDismissed();
  }, []);

  return { dismissed, dismiss };
}
