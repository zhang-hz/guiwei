import { describe, expect, it } from "vitest";
import { WARNING_CODES } from "@guiwei/shared/error-codes";

import {
  GLOBAL_WARNING_CODES,
  isGlobalWarning,
  warningScope,
  type WarningScope,
} from "./warning-scope";

/** 期望的警告作用域映射（与策略表逐条对齐；新增码时先改策略再改这里）。 */
const EXPECTED_SCOPES: Readonly<Record<string, WarningScope>> = {
  CAPACITY_CHANGE: "cabinet",
  STACK_STABILITY: "cabinet",
  READABILITY: "cabinet",
  MODEL_FALLBACK_PREVIOUS: "model",
  CATALOG_DEGRADED: "global",
  AI_DEGRADED: "global",
  LABEL_TEXT_TRUNCATED: "labels",
  LABEL_TEXT_HIDDEN: "labels",
  LABEL_FONT_TOO_SMALL: "labels",
  LABEL_FAMILY_NAME_VISIBLE: "labels",
};

describe("警告作用域策略", () => {
  it("已登记警告码全部归类，且与期望映射一致", () => {
    for (const code of WARNING_CODES) {
      expect(warningScope(code)).toBe(EXPECTED_SCOPES[code]);
    }
    expect(Object.keys(EXPECTED_SCOPES).sort()).toEqual([...WARNING_CODES].sort());
  });

  it("标签类警告归属于标签功能区，不进入全局", () => {
    for (const code of [
      "LABEL_TEXT_TRUNCATED",
      "LABEL_TEXT_HIDDEN",
      "LABEL_FONT_TOO_SMALL",
      "LABEL_FAMILY_NAME_VISIBLE",
    ] as const) {
      expect(warningScope(code)).toBe("labels");
      expect(isGlobalWarning(code)).toBe(false);
    }
  });

  it("柜体结构警告归属于柜体功能区，不进入全局", () => {
    for (const code of ["CAPACITY_CHANGE", "STACK_STABILITY", "READABILITY"] as const) {
      expect(warningScope(code)).toBe("cabinet");
      expect(isGlobalWarning(code)).toBe(false);
    }
  });

  it("模型回退警告归属于模型功能区，不进入全局", () => {
    expect(warningScope("MODEL_FALLBACK_PREVIOUS")).toBe("model");
    expect(isGlobalWarning("MODEL_FALLBACK_PREVIOUS")).toBe(false);
  });

  it("全局通道只包含跨功能区的服务降级提示", () => {
    expect(new Set(GLOBAL_WARNING_CODES)).toEqual(new Set(["CATALOG_DEGRADED", "AI_DEGRADED"]));
    for (const code of GLOBAL_WARNING_CODES) {
      expect(warningScope(code)).toBe("global");
      expect(isGlobalWarning(code)).toBe(true);
    }
  });

  it("未知码（含原型链属性）不属于任何可见作用域", () => {
    for (const code of ["", "SERVICE_NOTE", "LABEL_UNKNOWN", "toString", "__proto__"]) {
      expect(warningScope(code)).toBe("none");
      expect(isGlobalWarning(code)).toBe(false);
    }
  });
});
