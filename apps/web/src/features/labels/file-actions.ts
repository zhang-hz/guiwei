/**
 * 标签文件动作：平台判定、下载保存、Web Share 可用性判定与分享结果分类。
 *
 * 职责：把下载、分享前能力判定与取消/失败分类收敛到一处，供单件标签 Sheet 与批量页共用。
 *
 * 边界：
 * - 不写打印记录（记录由调用方在真实动作成功后写入）；
 * - 不伪造成功：取消返回 `cancelled`，不支持或分享失败返回 `blocked`；
 * - 只有 `navigator.share` 缺失或 `navigator.canShare` 明确拒绝 files 才判定为不支持；
 *   `canShare` 不可用或抛错不算明确拒绝，交由分享调用按失败处理。
 */
import type { LabelRenderDownload } from "../../data/datasource/types";

/** 当前平台是否 Apple 移动端（iOS/iPadOS 分享优先）。 */
export function isAppleMobile(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent;
  if (/iPad|iPhone|iPod/u.test(ua)) return true;
  // iPadOS 13+ 桌面模式：Macintosh UA + 多点触控。
  return /Macintosh/u.test(ua) && navigator.maxTouchPoints > 1;
}

/** 触发浏览器下载（Blob → 临时对象 URL）。 */
export function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = "noopener";
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** 把渲染下载转为可分享文件。 */
export function downloadFile(download: LabelRenderDownload): File {
  return new File([download.blob], download.filename, {
    type: download.contentType || "application/octet-stream",
  });
}

/** 分享结果分类。 */
export type ShareOutcome = "shared" | "cancelled" | "blocked";

/**
 * 判定当前浏览器能否分享给定文件。
 *
 * @param files 1 个或多个标签文件。
 * @returns 仅当 Web Share 不存在或 `canShare` 明确拒绝 files 时为 false；
 *   `canShare` 不可用或抛错时返回 true，交由 {@link shareFiles} 按分享失败处理。
 */
export function canShareFiles(files: File[]): boolean {
  if (typeof navigator === "undefined" || typeof navigator.share !== "function") return false;
  if (typeof navigator.canShare !== "function") return true;
  try {
    return navigator.canShare({ files });
  } catch {
    // 判定本身抛错不代表浏览器明确不能分享文件，不据此降级下载。
    return true;
  }
}

/**
 * 在用户手势内分享文件。
 *
 * @param files 1 个或多个标签文件。
 * @returns 分享成功 / 用户取消 / 浏览器不支持或手势失效。
 */
export async function shareFiles(files: File[]): Promise<ShareOutcome> {
  if (
    typeof navigator === "undefined" ||
    typeof navigator.share !== "function" ||
    !canShareFiles(files)
  ) {
    return "blocked";
  }
  try {
    await navigator.share({ files });
    return "shared";
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") return "cancelled";
    return "blocked";
  }
}
