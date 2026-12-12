import { describe, expect, it } from "vitest";
import type { UnitChain } from "@guiwei/shared";

import {
  EMPTY_PACKAGING_DRAFT,
  packagingDraftFromItem,
  parsePackagingDraft,
  packagingEquals,
} from "./packaging";

const CHAIN: UnitChain = { outer: "箱", inner: "包", base: "个", perOuter: 6, perInner: 2, level: "base" };

describe("包装计量链草稿", () => {
  it("从服务端回填与空值", () => {
    expect(packagingDraftFromItem(CHAIN)).toEqual({
      outer: "箱",
      inner: "包",
      base: "个",
      perOuter: "6",
      perInner: "2",
      level: "base",
    });
    expect(packagingDraftFromItem(null)).toEqual(EMPTY_PACKAGING_DRAFT);
  });

  it("全空 → null（清空语义）；合法值 → UnitChain", () => {
    expect(parsePackagingDraft(EMPTY_PACKAGING_DRAFT)).toEqual({ ok: true, value: null });
    expect(parsePackagingDraft({
      outer: "箱",
      inner: "包",
      base: "个",
      perOuter: "6",
      perInner: "2",
      level: "base",
    })).toEqual({ ok: true, value: CHAIN });
  });

  it("单位/换算/基准校验错误", () => {
    const base = {
      outer: "箱",
      inner: "包",
      base: "个",
      perOuter: "6",
      perInner: "2",
      level: "base" as const,
    };
    expect(parsePackagingDraft({ ...base, outer: "" })).toMatchObject({ ok: false });
    expect(parsePackagingDraft({ ...base, outer: "x".repeat(11) })).toMatchObject({ ok: false });
    expect(parsePackagingDraft({ ...base, perOuter: "0" })).toMatchObject({ ok: false });
    expect(parsePackagingDraft({ ...base, perInner: "10001" })).toMatchObject({ ok: false });
    expect(parsePackagingDraft({ ...base, perOuter: "1.5" })).toMatchObject({ ok: false });
    expect(parsePackagingDraft({ ...base, level: "" as never })).toMatchObject({ ok: false });
  });

  it("稳定比较：null/undefined 归一，字段差异判不等", () => {
    expect(packagingEquals(null, undefined)).toBe(true);
    expect(packagingEquals(CHAIN, { ...CHAIN })).toBe(true);
    expect(packagingEquals(CHAIN, null)).toBe(false);
    expect(packagingEquals(CHAIN, { ...CHAIN, perOuter: 7 })).toBe(false);
  });
});
