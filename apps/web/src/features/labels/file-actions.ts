/**
 * 标签文件动作：平台判定、下载保存与 Web Share 分享。
 *
 * 职责：把「准备 → 用户手势内分享」的两步分享、下载与取消/失败分类收敛到一处，
 * 供单件标签 Sheet 与批量页共用。
 *
 * 边界：
 * - 不写打印记录（记录由调用方在真实动作成功后写入）；
 * - 不伪造成功：取消返回 `cancelled`，浏览器不支持/手势失效返回 `blocked`。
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
 * 在用户手势内分享文件。
 *
 * @param files 1 个或多个标签文件。
 * @returns 分享成功 / 用户取消 / 浏览器不支持或手势失效。
 */
export async function shareFiles(files: File[]): Promise<ShareOutcome> {
  if (typeof navigator === "undefined" || typeof navigator.share !== "function") return "blocked";
  try {
    const canShare = typeof navigator.canShare === "function" ? navigator.canShare({ files }) : true;
    if (!canShare) return "blocked";
    await navigator.share({ files });
    return "shared";
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") return "cancelled";
    return "blocked";
  }
}
