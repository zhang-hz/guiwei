// @vitest-environment jsdom
/**
 * 标签文件动作测试：Web Share 能力判定与分享结果分类。
 *
 * 覆盖：`navigator.share` 缺失或 `canShare` 明确拒绝 files 才判定为不支持；`canShare`
 * 不可用/抛错不算明确拒绝；取消返回 cancelled；其它分享错误返回 blocked，不伪造成功。
 *
 * 边界：只测浏览器能力判定与结果分类，不测文件构造、下载或打印记录写入。
 * 依赖方向：测试仅依赖 `file-actions` 与本测试内的 navigator 桩，不依赖页面或数据层。
 * 关键不变量：只有明确的文件分享能力缺失才返回 false；取消与其它失败不得被当作成功。
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import { canShareFiles, shareFiles } from "./file-actions";

const originalShare = Object.getOwnPropertyDescriptor(navigator, "share");
const originalCanShare = Object.getOwnPropertyDescriptor(navigator, "canShare");

/** 覆盖 navigator.share；undefined 表示移除能力。 */
function setShare(value: unknown): void {
  Object.defineProperty(navigator, "share", { value, configurable: true, writable: true });
}

/** 覆盖 navigator.canShare；undefined 表示移除能力。 */
function setCanShare(value: unknown): void {
  Object.defineProperty(navigator, "canShare", { value, configurable: true, writable: true });
}

/** 恢复浏览器原生分享能力。 */
function restoreShareApi(): void {
  if (originalShare) Object.defineProperty(navigator, "share", originalShare);
  else Reflect.deleteProperty(navigator, "share");
  if (originalCanShare) Object.defineProperty(navigator, "canShare", originalCanShare);
  else Reflect.deleteProperty(navigator, "canShare");
}

const files = [new File(["pdf"], "label.pdf", { type: "application/pdf" })];

afterEach(() => {
  restoreShareApi();
  vi.restoreAllMocks();
});

describe("canShareFiles", () => {
  it("没有 navigator.share 或 canShare 明确拒绝 files 时为不支持", () => {
    setShare(undefined);
    setCanShare(undefined);
    expect(canShareFiles(files)).toBe(false);

    setShare(vi.fn(async () => undefined));
    setCanShare(vi.fn(() => false));
    expect(canShareFiles(files)).toBe(false);
  });

  it("canShare 不可用或抛错不当作明确不支持", () => {
    setShare(vi.fn(async () => undefined));
    setCanShare(undefined);
    expect(canShareFiles(files)).toBe(true);

    setCanShare(
      vi.fn(() => {
        throw new TypeError("无法判定");
      }),
    );
    expect(canShareFiles(files)).toBe(true);
  });
});

describe("shareFiles", () => {
  it("不支持时返回 blocked 且不调用系统分享", async () => {
    const share = vi.fn(async () => undefined);
    setShare(share);
    setCanShare(vi.fn(() => false));
    await expect(shareFiles(files)).resolves.toBe("blocked");
    expect(share).not.toHaveBeenCalled();
  });

  it("成功返回 shared；取消返回 cancelled；其它失败返回 blocked", async () => {
    setCanShare(undefined);
    setShare(vi.fn(async () => undefined));
    await expect(shareFiles(files)).resolves.toBe("shared");

    setShare(vi.fn(async () => Promise.reject(new DOMException("取消", "AbortError"))));
    await expect(shareFiles(files)).resolves.toBe("cancelled");

    setShare(vi.fn(async () => Promise.reject(new DOMException("不允许", "NotAllowedError"))));
    await expect(shareFiles(files)).resolves.toBe("blocked");
  });
});
