/**
 * 标签扫码本地预检测试（不发起网络请求）。
 *
 * 覆盖 AC2/AC16：非本站域名、错路径、query/fragment、非法码串一律本地拒绝；
 * 手输规范化（O→0、I/L→1、去空白连字符）后校验位。
 */
import { describe, expect, it } from "vitest";

import { preflightManualCode, preflightScannedText } from "./preflight";

const ORIGIN = "https://ab.invalid";
const ITEM_CODE = "GW-0123-1000123-0";
const CONTAINER_CODE = "GW-0001-2000001-3";

describe("扫码原文本地预检", () => {
  it("本站 /s/ 路径且码串合法时接受", () => {
    expect(preflightScannedText(`${ORIGIN}/s/${ITEM_CODE}`, ORIGIN)).toEqual({
      kind: "label",
      code: ITEM_CODE,
    });
    expect(preflightScannedText(`  ${ORIGIN}/s/${CONTAINER_CODE}  `, ORIGIN)).toEqual({
      kind: "label",
      code: CONTAINER_CODE,
    });
  });

  it("外站域名/其他路径/带 query 或 fragment 时本地拒绝", () => {
    for (const raw of [
      "https://evil.example/s/GW-0123-1000123-0",
      `${ORIGIN}/pair/GW-0123-1000123-0`,
      `${ORIGIN}/s/${ITEM_CODE}?x=1`,
      `${ORIGIN}/s/${ITEM_CODE}#top`,
      `${ORIGIN}/s/${ITEM_CODE}/extra`,
      "https://user:pass@ab.invalid/s/GW-0123-1000123-0",
    ]) {
      const result = preflightScannedText(raw, ORIGIN);
      expect(result.kind).toBe("not_label");
    }
  });

  it("合法 URL 但码串校验位错误时拒绝（不触发 resolve）", () => {
    expect(preflightScannedText(`${ORIGIN}/s/GW-0123-1000123-9`, ORIGIN).kind).toBe("not_label");
    expect(preflightScannedText("Wi-Fi:S:home;T:WPA", ORIGIN).kind).toBe("not_label");
    expect(preflightScannedText("", ORIGIN).kind).toBe("not_label");
  });
});

describe("手输标签码预检", () => {
  it("规范化空白/连字符/小写/易混字符后接受", () => {
    expect(preflightManualCode(" gw 0123-1000123-0 ")).toEqual({
      kind: "label",
      code: ITEM_CODE,
    });
    // 易混字符向量：0→O、1→I（与 canonical `GW-0123-1000123-0` 逐位对应）。
    expect(preflightManualCode("GW-O123-IOOO123-O")).toEqual({
      kind: "label",
      code: ITEM_CODE,
    });
  });

  it("长度/校验位错误时给可读拒绝，不提示成功", () => {
    const short = preflightManualCode("GW-0123-1000");
    expect(short.kind).toBe("not_label");
    if (short.kind === "not_label") expect(short.reason).toBe("invalid");

    const checksum = preflightManualCode("GW-0123-1000123-9");
    expect(checksum.kind).toBe("not_label");
  });
});
