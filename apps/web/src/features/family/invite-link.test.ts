/**
 * 邀请链接纯函数测试：链接拼接、token 编码与剪贴板复制失败降级。
 *
 * 这两个函数是客户端与管理台共用的唯一实现；测试守住“不硬编码域名”与“失败不抛出”。
 */
import { describe, expect, it, vi, afterEach } from "vitest";

import { copyToClipboard, inviteLinkForToken } from "./invite-link";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("inviteLinkForToken", () => {
  it("使用站点 origin 与 /join/<token> 拼接", () => {
    expect(inviteLinkForToken("abc123", "https://ab.invalid")).toBe(
      "https://ab.invalid/join/abc123",
    );
  });

  it("token 做 URL 编码，避免特殊字符破坏路径", () => {
    expect(inviteLinkForToken("a b/c?d", "https://example.com")).toBe(
      "https://example.com/join/a%20b%2Fc%3Fd",
    );
  });
});

describe("copyToClipboard", () => {
  it("复制成功返回 true", async () => {
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    await expect(copyToClipboard("https://example.com/join/x")).resolves.toBe(true);
    expect(writeText).toHaveBeenCalledWith("https://example.com/join/x");
  });

  it("剪贴板不可用或拒绝时返回 false，不抛异常", async () => {
    const writeText = vi.fn(async () => {
      throw new Error("denied");
    });
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    await expect(copyToClipboard("link")).resolves.toBe(false);

    vi.stubGlobal("navigator", {});
    await expect(copyToClipboard("link")).resolves.toBe(false);
  });
});
