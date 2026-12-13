/// <reference types="node" />
import { describe, expect, it } from "vitest";

/**
 * 壳层反选门禁（CSS-05）的契约测试。
 *
 * 门禁必须同时满足两件事：
 * 1. 能识别「页面 `:has()` 命中壳层目标」并失败；
 * 2. 不误伤组件内部的纯布局 `:has()`，也不限制 L1 框架自己的选择器。
 *
 * 直接加载 `scripts/css-ownership.mjs` 的导出函数；脚本用 import.meta.url 定位仓库，
 * 因此从仓库根目录或 apps/web 运行测试结果一致。
 */
const SCRIPT_URL = new URL("../../../../scripts/css-ownership.mjs", import.meta.url).href;
const PARSER_URL = new URL("../../../../scripts/css-ownership-css.mjs", import.meta.url).href;

interface ParsedRule {
  selector: string;
  selectorParts: string[];
  property: string;
  line?: number;
}

interface HasChromeViolation {
  rule: string;
  file: string;
  selector: string;
  property: string;
  part: string;
}

interface GateEntry {
  file: string;
  rel: string;
  layer: "L1" | "L3" | "L4";
  rules: ParsedRule[];
}

const gate = (await import(/* @vite-ignore */ SCRIPT_URL)) as {
  CHROME_SELECTOR_RE: RegExp;
  findHasChromeViolations: (entries: GateEntry[]) => HasChromeViolation[];
  collectFiles: () => Array<{ rel: string; layer: string; rules: ParsedRule[] }>;
};

const parser = (await import(/* @vite-ignore */ PARSER_URL)) as {
  parseRules: (css: string) => ParsedRule[];
};

function cssEntry(css: string, layer: GateEntry["layer"] = "L3"): GateEntry {
  return {
    file: "styles/fixture.css",
    rel: "styles/fixture.css",
    layer,
    rules: parser.parseRules(css),
  };
}

describe("CSS-05 页面 CSS 不得用 :has() 反选壳层", () => {
  it("命中 .app / .tabbar / .fab 等壳层目标即失败", () => {
    for (const selector of [
      ".app:has(.sheet) .tabbar",
      ".app:has(.camera-stage) .app-bg",
      ".app:has(.scan-screen) .status-bar",
      ".app:has(.sheet) .shell-fab",
      ".app:has(.sheet) .home-indicator",
      '.app[data-chrome-state="hidden"]:has(.panel)',
    ]) {
      const violations = gate.findHasChromeViolations([
        cssEntry(`${selector} { color: var(--label); }`),
      ]);
      expect(violations, selector).toHaveLength(1);
      expect(violations[0]?.rule).toBe("CSS-05");
      expect(violations[0]?.part).toContain(":has(");
    }
  });

  it("组件内部的纯布局 :has() 仍允许", () => {
    const violations = gate.findHasChromeViolations([
      cssEntry(
        [
          ".card:has(.card__badge) .card__title { padding-inline-end: 8px; }",
          ".list:has(> .list-row.is-active) { border-color: var(--accent); }",
        ].join("\n"),
      ),
    ]);
    expect(violations).toEqual([]);
  });

  it("只查页面/功能层（L3/L4），L1 框架自身不受限制", () => {
    const css = ".app:has(.sheet) .tabbar { opacity: 0; }";
    expect(gate.findHasChromeViolations([cssEntry(css, "L1")])).toEqual([]);
    expect(gate.findHasChromeViolations([cssEntry(css, "L4")])).toHaveLength(1);
  });

  it("注释里的 :has() 不算违规", () => {
    const violations = gate.findHasChromeViolations([
      cssEntry("/* 旧写法 .app:has(.sheet) .tabbar 已删除 */\n.scan-stage { inset: 0; }"),
    ]);
    expect(violations).toEqual([]);
  });

  it("当前仓库 L3/L4 已无 :has() 壳层反选", () => {
    const files = gate
      .collectFiles()
      .filter((entry) => entry.layer === "L3" || entry.layer === "L4")
      .map((entry) => ({
        file: entry.rel,
        rel: entry.rel,
        layer: entry.layer as GateEntry["layer"],
        rules: entry.rules,
      }));
    expect(gate.findHasChromeViolations(files)).toEqual([]);
  });

  it("壳层目标正则覆盖 data-* 状态与旧壳层类名", () => {
    for (const selector of [
      '[data-chrome-state="hidden"]',
      "[data-sheet-open]",
      "[data-surface]",
      "[data-fab-state]",
      ".tabbar",
      ".shell-fab",
      ".app-bg",
      ".app-chrome",
      ".status-bar",
      ".home-indicator",
    ]) {
      expect(gate.CHROME_SELECTOR_RE.test(selector), selector).toBe(true);
    }
    expect(gate.CHROME_SELECTOR_RE.test(".tabbar__item")).toBe(false);
    expect(gate.CHROME_SELECTOR_RE.test(".application")).toBe(false);
  });
});
