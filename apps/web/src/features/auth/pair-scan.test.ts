/**
 * 手机扫码登录二维码解析测试。
 *
 * 覆盖：本站 `/pair#s=&c=` 接受；跨 origin、错误路径、缺失/过短 secret、非 URL 文本拒绝。
 * 这些是不依赖相机/DOM 的纯函数约束，用于保证应用内扫码不会把凭证送进仿冒页面。
 */
import { describe, expect, it } from "vitest";

import { describePairQrRejection, parsePairQrPayload } from "./pair-scan";

const ORIGIN = "https://guiwei.example";
const SECRET = "0123456789abcdefghijklmnopqrstuvwxyzABCD";
const USER_CODE = "ABCD-EFGH";

/** 构造服务端同款二维码 URL。 */
function payload(origin = ORIGIN, hash = `#s=${SECRET}&c=${USER_CODE}`): string {
  return `${origin}/pair${hash}`;
}

describe("parsePairQrPayload", () => {
  it("接受本站 /pair 的完整凭证", () => {
    expect(parsePairQrPayload(payload(), ORIGIN)).toEqual({
      ok: true,
      pair: { qrSecret: SECRET, userCode: USER_CODE },
    });
  });

  it("接受编码后的用户码并忽略无关查询参数", () => {
    const raw = `${ORIGIN}/pair?from=pc#s=${encodeURIComponent(SECRET)}&c=AB%2DCD`;
    expect(parsePairQrPayload(raw, `${ORIGIN}/`)).toEqual({
      ok: true,
      pair: { qrSecret: SECRET, userCode: "AB-CD" },
    });
  });

  it("拒绝其他 origin 的二维码", () => {
    const result = parsePairQrPayload(
      payload("https://evil.example"),
      ORIGIN,
    );
    expect(result).toEqual({ ok: false, reason: "foreign-origin" });
  });

  it("拒绝协议或端口不同的同域地址", () => {
    expect(parsePairQrPayload(payload("http://guiwei.example"), ORIGIN)).toEqual({
      ok: false,
      reason: "foreign-origin",
    });
    expect(parsePairQrPayload(payload("https://guiwei.example:8443"), ORIGIN)).toEqual({
      ok: false,
      reason: "foreign-origin",
    });
  });

  it("拒绝非 /pair 路径（含尾斜杠与子路径）", () => {
    for (const path of ["/pair/", "/pair/extra", "/pairing", "/"]) {
      const raw = `${ORIGIN}${path}#s=${SECRET}&c=${USER_CODE}`;
      expect(parsePairQrPayload(raw, ORIGIN)).toEqual({ ok: false, reason: "wrong-path" });
    }
  });

  it("拒绝缺失或过短的 secret", () => {
    expect(parsePairQrPayload(`${ORIGIN}/pair#c=${USER_CODE}`, ORIGIN)).toEqual({
      ok: false,
      reason: "credentials",
    });
    expect(parsePairQrPayload(`${ORIGIN}/pair#s=short&c=${USER_CODE}`, ORIGIN)).toEqual({
      ok: false,
      reason: "credentials",
    });
  });

  it("拒绝非 URL 文本、空文本与超长文本", () => {
    expect(parsePairQrPayload("", ORIGIN)).toEqual({ ok: false, reason: "empty" });
    expect(parsePairQrPayload("classic ean barcode 6901234567892", ORIGIN)).toEqual({
      ok: false,
      reason: "not-url",
    });
    expect(parsePairQrPayload(`https://guiwei.example/pair#${"x".repeat(4096)}`, ORIGIN)).toEqual({
      ok: false,
      reason: "not-url",
    });
  });
});

describe("describePairQrRejection", () => {
  it("跨站与错误路径给出可操作提示，且不回显二维码内容", () => {
    const foreign = describePairQrRejection("foreign-origin");
    const wrongPath = describePairQrRejection("wrong-path");
    expect(foreign).toContain("地址与当前页面不一致");
    expect(wrongPath).toContain("不是电脑登录页的二维码");
    expect(foreign).not.toContain(SECRET);
    expect(foreign).not.toContain(ORIGIN);
  });
});
