#!/usr/bin/env node
/**
 * UI 框架硬门禁 · CSS 规则层（层权、分层完整性、页面层属性白名单）。
 *
 * 职责：对 `apps/web/src/**\/*.css` 执行纯静态规则，产出可攒基线、可按文件/规则计数的
 * 违规列表：级联层顺序声明、未分层规则、分层归属与文件头声明一致、页面层禁用属性
 * （视觉/间距/层级/安全区）、`!important`、猜值回退、入口文件不得含规则、
 * 构建期层顺序兜底与 `styles/layers.css` 一致。
 *
 * 边界：不解析 TSX、不读取组件注册表、不判断视觉正确性；不修改任何文件（写基线/报告
 * 由入口 `ui-framework-check.mjs` 负责）；不依赖网络、浏览器或测试框架。
 *
 * 依赖方向：只依赖 Node 内置模块、`../css-ownership-css.mjs` 的 CSS 解析工具与
 * `./css-properties.mjs` 的归属/属性数据；禁止依赖 `apps/web` 源码模块、CI 入口或适配器注册表。
 *
 * 关键不变量：
 * - 层顺序唯一权威是 `styles/layers.css`，构建插件声明必须与它逐字一致；
 * - 页面层（pages）属性白名单只含布局/交互结构属性；视觉、字排、间距、层级、安全区
 *   一律违规，不因“看起来只是 1px”而降级；
 * - 每条违规带稳定 key（文件 + 规则 + 属性/选择器），基线按文件/规则计数冻结存量；
 * - 规则函数是纯函数，供 `--selftest` 用内存夹具验证。
 */

import { readFileSync } from "node:fs";
import path from "node:path";

import { parseRules, stripComments, walkCss } from "../css-ownership-css.mjs";
import {
  classifyCssFile,
  isForbiddenPageProperty,
  isPageLayerFile,
  LAYER_DECLARATION,
  LAYER_ORDER,
  PAGE_LAYOUT_PROPERTIES,
  SAFE_AREA_RE,
  VAR_FALLBACK_RE,
} from "./css-properties.mjs";

export { classifyCssFile, isForbiddenPageProperty, isPageLayerFile, LAYER_DECLARATION, LAYER_ORDER };

/** 规则 id：稳定字符串，进入基线与报告，不随文案变化。 */
export const CSS_RULES = Object.freeze({
  LAYER_ORDER: "CSS-01",
  UNLAYERED: "CSS-02",
  LAYER_OWNERSHIP: "CSS-03",
  LAYER_HEADER: "CSS-04",
  PAGE_FORBIDDEN: "CSS-05",
  PAGE_NON_LAYOUT: "CSS-06",
  PAGE_SAFE_AREA: "CSS-07",
  IMPORTANT: "CSS-08",
  VAR_FALLBACK: "CSS-09",
  ENTRY_RULES: "CSS-10",
  BUILD_ORDER: "CSS-11",
});

/**
 * 计算索引所在行号（从 1 开始）。
 *
 * @param {string} source 文本。
 * @param {number} index 字符下标。
 * @returns {number} 行号。
 */
function lineAt(source, index) {
  let line = 1;
  for (let cursor = 0; cursor < index && cursor < source.length; cursor += 1) {
    if (source[cursor] === "\n") line += 1;
  }
  return line;
}

/**
 * 找到与 `open` 处左花括号匹配的右花括号。
 *
 * @param {string} source 文本（注释已替换为空白）。
 * @param {number} open 左花括号下标。
 * @returns {number} 右花括号下标；未闭合时返回文本长度。
 */
function matchingBrace(source, open) {
  let depth = 0;
  let quote = "";
  for (let index = open; index < source.length; index += 1) {
    const char = source[index];
    if (quote) {
      if (char === quote) quote = "";
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      continue;
    }
    if (char === "{") depth += 1;
    if (char === "}") {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return source.length;
}

/**
 * 扫描 CSS 分层结构：顶层 `@layer`、其内部规则、以及任何未分层样式规则。
 *
 * @param {string} text CSS 源文本（可含注释）。
 * @returns {{
 *   layers: Array<{name: string, line: number}>,
 *   unlayered: Array<{selector: string, line: number, start: number, end: number}>,
 *   ruleCount: number,
 *   topStatements: string[],
 * }}
 */
export function analyzeLayering(text) {
  const source = stripComments(text);
  const layers = [];
  const unlayered = [];
  const topStatements = [];
  let ruleCount = 0;

  /**
   * 在 [from, to) 内查找字符，避免跨越当前扫描区间。
   *
   * @param {string} char 目标字符。
   * @param {number} from 起始下标。
   * @param {number} to 结束下标（不含）。
   * @returns {number} 下标；未找到返回 -1。
   */
  function findChar(char, from, to) {
    for (let index = from; index < to; index += 1) {
      if (source[index] === char) return index;
    }
    return -1;
  }

  /**
   * 递归扫描一段区间。
   *
   * @param {number} from 起始下标。
   * @param {number} to 结束下标。
   * @param {string | null} layerName 当前所在层名；null 表示未分层。
   * @param {boolean} top 是否顶层。
   */
  function scan(from, to, layerName, top) {
    let cursor = from;
    while (cursor < to) {
      const brace = findChar("{", cursor, to);
      const semi = findChar(";", cursor, to);
      const next = brace === -1 ? Infinity : brace;
      const nextSemi = semi === -1 ? Infinity : semi;
      if (next === Infinity && nextSemi === Infinity) break;
      if (nextSemi < next) {
        const statement = source.slice(cursor, nextSemi).replace(/\s+/gu, " ").trim();
        if (top && statement.length > 0) topStatements.push(statement);
        cursor = nextSemi + 1;
        continue;
      }
      const prelude = source.slice(cursor, next).replace(/\s+/gu, " ").trim();
      const close = matchingBrace(source, next);
      if (prelude.startsWith("@layer")) {
        const names = prelude
          .slice("@layer".length)
          .split(",")
          .map((part) => part.trim())
          .filter(Boolean);
        if (names.length > 0) {
          for (const name of names) layers.push({ name, line: lineAt(source, next) });
          scan(next + 1, close, names[0], false);
        } else {
          scan(next + 1, close, layerName, false);
        }
      } else if (
        prelude.startsWith("@media") ||
        prelude.startsWith("@container") ||
        prelude.startsWith("@supports") ||
        prelude.startsWith("@starting-style") ||
        prelude.startsWith("@scope")
      ) {
        scan(next + 1, close, layerName, false);
      } else if (prelude.startsWith("@")) {
        // @font-face / @keyframes / @property 等不参与层叠，不算未分层样式规则。
      } else {
        ruleCount += 1;
        if (layerName === null) {
          unlayered.push({
            selector: prelude.split(",")[0]?.trim() ?? prelude,
            line: lineAt(source, cursor),
            start: cursor,
            end: close,
          });
        }
      }
      cursor = close + 1;
    }
  }

  scan(0, source.length, null, true);
  return { layers, unlayered, ruleCount, topStatements };
}

/**
 * 读取文件头声明的层归属（约定格式：`层：pages（已收层）｜owner：...`）。
 *
 * @param {string} text 文件文本。
 * @returns {string | null} 声明的层名；未声明时返回 null。
 */
export function declaredLayerOf(text) {
  const head = text.split("\n").slice(0, 30).join("\n");
  const match = head.match(/层[:：]\s*([a-zA-Z]+)(?:\s*\+\s*([a-zA-Z]+))?/u);
  if (!match) return null;
  return match[2] ? `${match[1]} + ${match[2]}` : match[1];
}

/**
 * 分析单个 CSS 文件（纯函数）。
 *
 * @param {string} rel 相对 `apps/web/src` 的 POSIX 路径。
 * @param {string} text 文件文本。
 * @returns {Array<{rule: string, file: string, key: string, detail: string, line?: number}>} 违规列表。
 */
export function analyzeCssSource(rel, text) {
  const violations = [];
  const meta = classifyCssFile(rel);
  const push = (rule, key, detail, line) => {
    violations.push({ rule, file: rel, key, detail, line });
  };

  const clean = stripComments(text);
  if (clean.includes("!important")) {
    const index = clean.indexOf("!important");
    push(CSS_RULES.IMPORTANT, "!important", "禁止 !important（层权已反转，不得靠强制覆盖）", lineAt(clean, index));
  }

  const layering = analyzeLayering(text);
  if (layering.unlayered.length > 0) {
    for (const entry of layering.unlayered) {
      push(
        CSS_RULES.UNLAYERED,
        entry.selector,
        `未分层规则（未包在 8 个级联层内）：${entry.selector}`,
        entry.line,
      );
    }
  }

  if (meta.headerRequired) {
    const declared = declaredLayerOf(text);
    if (declared === null) {
      push(CSS_RULES.LAYER_HEADER, "missing-header", "文件头缺少「层：」归属声明");
    } else if (meta.allowedLayers) {
      const declaredNames = declared.split(" + ").map((name) => name.trim());
      for (const name of declaredNames) {
        if (!meta.allowedLayers.has(name)) {
          push(
            CSS_RULES.LAYER_OWNERSHIP,
            `declared:${name}`,
            `声明的层 ${name} 不属于 ${rel} 的允许层 {${[...meta.allowedLayers].join(", ")}}`,
          );
        }
      }
    }
  }

  if (meta.allowedLayers && layering.layers.length > 0) {
    const actual = new Set(layering.layers.map((layer) => layer.name));
    for (const name of actual) {
      if (!meta.allowedLayers.has(name)) {
        push(
          CSS_RULES.LAYER_OWNERSHIP,
          `actual:${name}`,
          `实际使用的层 ${name} 不属于 ${rel} 的允许层 {${[...meta.allowedLayers].join(", ")}}`,
        );
      }
    }
  }

  if (meta.kind === "entry" && layering.ruleCount > 0) {
    push(
      CSS_RULES.ENTRY_RULES,
      "entry-rules",
      "聚合入口文件只允许 @import 与层声明，不得直接写样式规则",
    );
  }

  const rules = parseRules(text);
  if (isPageLayerFile(rel)) {
    for (const rule of rules) {
      const property = rule.property;
      if (property.startsWith("--")) continue;
      if (isForbiddenPageProperty(property)) {
        push(
          CSS_RULES.PAGE_FORBIDDEN,
          property,
          `页面层禁止声明 ${property}（视觉/间距/层级/安全区一律归 components 层）`,
          rule.line,
        );
      } else if (!PAGE_LAYOUT_PROPERTIES.has(property)) {
        push(
          CSS_RULES.PAGE_NON_LAYOUT,
          property,
          `页面层只允许布局属性；${property} 不在白名单内`,
          rule.line,
        );
      }
      if (SAFE_AREA_RE.test(rule.value)) {
        push(
          CSS_RULES.PAGE_SAFE_AREA,
          property,
          `页面层禁止直接消费 env(safe-area-*)：安全区由壳层/脚手架统一承担（${property}）`,
          rule.line,
        );
      }
      if (VAR_FALLBACK_RE.test(rule.value)) {
        push(
          CSS_RULES.VAR_FALLBACK,
          property,
          `禁止 var(--token, 字面值) 猜值回退（${property}: ${rule.value.slice(0, 80)}）`,
          rule.line,
        );
      }
    }
  }

  return violations;
}

/**
 * 校验唯一层顺序声明与构建期兜底是否一致。
 *
 * @param {{layersCss: string, viteConfig: string}} sources 两个权威源文本。
 * @returns {Array<{rule: string, file: string, key: string, detail: string}>} 违规列表。
 */
export function checkLayerOrderDeclaration(sources) {
  const violations = [];
  const normalizedLayers = sources.layersCss.replace(/\s+/gu, " ");
  if (!normalizedLayers.includes(LAYER_DECLARATION)) {
    violations.push({
      rule: CSS_RULES.LAYER_ORDER,
      file: "styles/layers.css",
      key: "layer-declaration",
      detail: `styles/layers.css 必须包含唯一顺序声明：${LAYER_DECLARATION}`,
    });
  }
  const layersRules = parseRules(sources.layersCss);
  if (layersRules.length > 0) {
    violations.push({
      rule: CSS_RULES.LAYER_ORDER,
      file: "styles/layers.css",
      key: "layer-declaration-rules",
      detail: "styles/layers.css 只允许层顺序声明，不得包含样式规则",
    });
  }
  const buildMatch = sources.viteConfig.match(/const layerOrder = "([^"]*)";/u);
  const buildOrder = buildMatch?.[1]?.replace(/\\n/gu, "").trim() ?? "";
  if (buildOrder !== LAYER_DECLARATION) {
    violations.push({
      rule: CSS_RULES.BUILD_ORDER,
      file: "vite.config.ts",
      key: "build-layer-order",
      detail: `构建期层顺序兜底必须与 styles/layers.css 一致：期望 ${LAYER_DECLARATION}，实际 ${buildOrder || "未找到"}`,
    });
  }
  return violations;
}

/**
 * 枚举 `apps/web/src` 下全部 CSS 文件。
 *
 * @param {string} webSrc `apps/web/src` 绝对路径。
 * @returns {Array<{rel: string, text: string}>} 文件列表（rel 为 POSIX 相对路径）。
 */
export function collectCssSources(webSrc) {
  return walkCss(webSrc)
    .map((file) => ({
      rel: path.relative(webSrc, file).split(path.sep).join("/"),
      text: readFileSync(file, "utf8"),
    }))
    .sort((left, right) => left.rel.localeCompare(right.rel));
}

/**
 * 运行全部 CSS 规则。
 *
 * @param {string} webSrc `apps/web/src` 绝对路径。
 * @returns {Array<{rule: string, file: string, key: string, detail: string, line?: number}>} 违规列表。
 */
export function runCssGate(webSrc) {
  const violations = [];
  for (const source of collectCssSources(webSrc)) {
    violations.push(...analyzeCssSource(source.rel, source.text));
  }
  const repoRoot = path.resolve(webSrc, "..", "..", "..");
  const layerSources = {
    layersCss: readFileSync(path.join(webSrc, "styles", "layers.css"), "utf8"),
    viteConfig: readFileSync(path.join(repoRoot, "apps", "web", "vite.config.ts"), "utf8"),
  };
  violations.push(...checkLayerOrderDeclaration(layerSources));
  return violations;
}

/**
 * 自检：用内存夹具验证 CSS 规则能命中预期违规且不误伤。
 *
 * @returns {{passed: number, failed: Array<{case: string, detail: string}>}} 自检结果。
 */
export function selftestCssGate() {
  const failed = [];
  let passed = 0;
  /** 断言一组违规中命中指定规则数量。 */
  const expectRule = (label, violations, rule, count) => {
    const actual = violations.filter((item) => item.rule === rule).length;
    if (actual === count) {
      passed += 1;
      return;
    }
    failed.push({ case: label, detail: `规则 ${rule} 期望 ${count} 条，实际 ${actual} 条` });
  };

  const pageGood = `/* 层：pages（已收层）｜owner：页面 */
@layer pages {
  .page {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    max-width: var(--measure-page);
    position: relative;
    inset: 0;
    aspect-ratio: 4 / 3;
    overflow: clip;
    container-type: inline-size;
  }
}`;
  const good = analyzeCssSource("styles/fixture-page.css", pageGood);
  expectRule("页面布局白名单放行", good, CSS_RULES.PAGE_FORBIDDEN, 0);
  expectRule("页面布局白名单不误报", good, CSS_RULES.PAGE_NON_LAYOUT, 0);
  expectRule("已分层无未分层违规", good, CSS_RULES.UNLAYERED, 0);

  const pageBad = `/* 层：pages（已收层）｜owner：页面 */
@layer pages {
  .page {
    color: red;
    font-size: 13px;
    padding: 8px;
    margin: 4px;
    gap: 8px;
    z-index: 3;
    env: env(safe-area-inset-bottom);
    background: var(--x, #fff);
  }
}`;
  const bad = analyzeCssSource("styles/fixture-page.css", pageBad);
  expectRule("页面视觉属性违规", bad, CSS_RULES.PAGE_FORBIDDEN, 7);
  expectRule("页面安全区违规", bad, CSS_RULES.PAGE_SAFE_AREA, 1);
  expectRule("页面猜值回退违规", bad, CSS_RULES.VAR_FALLBACK, 1);

  const unlayered = ".diy { display: flex; }\n@layer pages { .ok { display: grid; } }";
  const unlayeredViolations = analyzeCssSource("features/demo/demo.css", unlayered);
  expectRule("未分层规则被捕获", unlayeredViolations, CSS_RULES.UNLAYERED, 1);
  expectRule("未分层规则不误报层归属", unlayeredViolations, CSS_RULES.LAYER_OWNERSHIP, 0);

  const wrongLayer = `/* 层：components（已收层）｜owner：组件 */
@layer components { .x { display: flex; } }`;
  const wrong = analyzeCssSource("styles/fixture-page.css", wrongLayer);
  expectRule("页面文件声明 components 层被拒绝（声明+实际各一条）", wrong, CSS_RULES.LAYER_OWNERSHIP, 2);

  const missingHeader = `@layer pages { .x { display: flex; } }`;
  const noHeader = analyzeCssSource("styles/fixture-page.css", missingHeader);
  expectRule("缺少层归属声明被拒绝", noHeader, CSS_RULES.LAYER_HEADER, 1);

  const important = `/* 层：pages（已收层）｜owner：页面 */
@layer pages { .x { display: flex !important; } }`;
  const importantViolations = analyzeCssSource("styles/fixture-page.css", important);
  expectRule("!important 被拒绝", importantViolations, CSS_RULES.IMPORTANT, 1);

  const layerOrder = checkLayerOrderDeclaration({
    layersCss: "@layer reset, tokens, base, layout, pages, components, responsive, utilities;",
    viteConfig: 'const layerOrder = "@layer reset, tokens, base, layout, pages, components, responsive, utilities;\\n";',
  });
  expectRule("层顺序声明一致放行", layerOrder, CSS_RULES.LAYER_ORDER, 0);
  expectRule("构建期层顺序一致放行", layerOrder, CSS_RULES.BUILD_ORDER, 0);

  const staleOrder = checkLayerOrderDeclaration({
    layersCss: "@layer reset, tokens, base, layout, components, pages, responsive, utilities;",
    viteConfig: 'const layerOrder = "@layer reset, tokens, base, layout, components, pages, responsive, utilities;\\n";',
  });
  expectRule("旧层顺序被拒绝", staleOrder, CSS_RULES.LAYER_ORDER, 1);
  expectRule("旧构建期顺序被拒绝", staleOrder, CSS_RULES.BUILD_ORDER, 1);

  return { passed, failed };
}
