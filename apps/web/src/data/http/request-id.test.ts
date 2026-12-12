import { describe, expect, it } from "vitest";

import { createIdempotencyKey, createUlid } from "./request-id";

describe("createUlid", () => {
  it("生成 26 位 Crockford Base32 字符串", () => {
    const ulid = createUlid();
    expect(ulid).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/u);
  });

  it("时间戳固定时单调递增", () => {
    const random = () => 41;
    const now = () => 1_760_000_000_000;
    const first = createUlid({ now, random });
    const second = createUlid({ now, random });
    expect(first.slice(0, 10)).toBe(second.slice(0, 10));
    expect(second > first).toBe(true);
  });

  it("时间戳变化时重新取随机部分", () => {
    let timestamp = 1_760_000_000_000;
    let randomValue = 7;
    const first = createUlid({ now: () => timestamp, random: () => randomValue });
    timestamp += 1;
    randomValue = 8;
    const second = createUlid({ now: () => timestamp, random: () => randomValue });
    expect(first.slice(0, 10) < second.slice(0, 10)).toBe(true);
    expect(first).not.toBe(second);
  });

  it("幂等键同样满足请求 id 格式约束", () => {
    const key = createIdempotencyKey();
    expect(key.length).toBeGreaterThanOrEqual(16);
    expect(key.length).toBeLessThanOrEqual(128);
  });
});
