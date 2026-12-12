#!/usr/bin/env node
/**
 * CSS 所有权专项审计（L3 页面布局 / L4 功能局部）。
 *
 * 定位：这是人读/JSON 审计工具，不在 ops test 的测试 profile 内，不是验收门禁；
 * `css-ownership.baseline.json` 是历史存量指标快照，不要求只减不增，也不用于冻结增长。
 * 分层规则来源：docs/architecture/implementation/css-ownership.md：
 * - L3/L4 不得声明字体/颜色/背景/玻璃/阴影/圆角/边框/透明度等视觉属性；
 * - 同一页面不得同时存在 `styles/<page>.css`、`features/<page>/<page>.css` 与 `styles/wide-<page>.css`；
 * - 不得新增 `styles/wide-<page>.css`（统一宽屏走 L2 layout-wide）；
 * - 记录重复选择器/重复声明，作为收敛指标。
 *
 * 输出：当前违规清单、重复选择器/重复声明、同页多文件与 per-page wide 统计；
 * `--report` 生成人读审计报告，`--json` 输出机器可读全量。
 *
 * 用法：
 *   node scripts/css-ownership.mjs               # 人读摘要
 *   node scripts/css-ownership.mjs --json        # 机器可读全量
 *   node scripts/css-ownership.mjs --report      # 生成 docs/progress/css-architecture-audit.md
 *   node scripts/css-ownership.mjs --update-baseline   # 迁移后收紧基线（整体必须下降）
 *
 * 新增硬规则 CSS-05：L3/L4（页面/功能）CSS 不得用 `:has()` 反向选择壳层
 * （`.app*` / `.tabbar` / `.fab` / `[data-chrome*]` / `[data-sheet-open]` 等）。
 * 页面改壳层只能通过 AppShell 显式状态属性；组件内部的纯布局 `:has()` 仍允许。
 *
 * 新增硬规则 CSS-06：L2 宽度层不得出现页面/路由选择器（`.home`、`.spaces-*`、
 * `[data-route=...]` 等）。L2 只按组件/内容块/语义布局作用域适配宽度；
 * 页面专属差异应回到组件自身 `@container` 或页面布局文件。
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";

import {
  groupBySelector,
  parseRules,
  walkCss,
} from "./css-ownership-css.mjs";
import { buildReport, inferPage, WIDE_INFRA } from "./css-ownership-report.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const WEB_SRC = path.join(REPO_ROOT, "apps", "web", "src");
const BASELINE_PATH = path.join(REPO_ROOT, "scripts", "css-ownership.baseline.json");
const REPORT_PATH = path.join(REPO_ROOT, "docs", "progress", "css-architecture-audit.md");

const args = new Set(process.argv.slice(2));
const JSON_OUTPUT = args.has("--json");
const REPORT = args.has("--report");
const UPDATE_BASELINE = args.has("--update-baseline");
const FORCE_BASELINE = args.has("--force-baseline");

/** L0：唯一视觉数值来源。 */
const L0_FILES = new Set([
  "styles/tokens.css",
  "styles/tokens/primitives.css",
  "styles/tokens/semantic.css",
  "styles/tokens/themes.css",
  "styles/tokens/components.css",
]);

/** L1：框架/原语/壳层/组件。允许视觉声明；页面只能消费，不得复制。 */
const L1_FILES = new Set([
  "styles/base.css",
  "styles/glass.css",
  "styles/components.css",
  "styles/controls.css",
  "styles/fields.css",
  "styles/feedback.css",
  "styles/navigation.css",
  "styles/overlays.css",
  "styles/primitives.css",
  "styles/shell.css",
  "styles/layout-invariants.css",
  "styles/layout-primitives.css",
  "styles/content-blocks.css",
  "styles/page-head.css",
  "styles/shell-fab.css",
  "styles/pull-refresh.css",
  "styles/perf-hud.css",
  "styles/desktop.css",
  "styles/desktop-table.css",
  "app/styles/app-shell.css",
  "app/states/states.css",
  "app/pwa/update-prompt.css",
  "styles/reduced-motion.css",
  "admin/styles/base.css",
  "admin/styles/shell.css",
  "admin/styles/sidebar.css",
  "admin/styles/primitives.css",
]);

/** L2：唯一允许宽度变体的位置。 */
const L2_FILES = new Set([
  "styles/layout-wide.css",
  "styles/responsive.css",
  "styles/tablet-navigation.css",
  "styles/wide-shell.css",
  "styles/wide-sidebar.css",
  "styles/wide-device-preview.css",
]);

/** 只做 @import 的入口文件：不参与规则统计。 */
const ENTRY_FILES = new Set([
  "styles/components.css",
  "styles/screens.css",
  "styles/scan.css",
  "styles/tokens.css",
  "styles/layers.css",
]);

/**
 * 视觉属性：来自 css-ownership.md §2。
 * 使用前缀匹配覆盖 background-* / border-* 等；布局属性不在其中。
 */
const VISUAL_PROPERTY_RE =
  /^(?:font|font-.+|color|background|background-.+|backdrop-filter|-webkit-backdrop-filter|box-shadow|border|border-.+|border-radius|opacity|filter|text-shadow|fill|stroke|outline|outline-.+|text-decoration|text-decoration-.+|text-transform|letter-spacing|line-height|caret-color|accent-color|mask|mask-.+|mix-blend-mode|-webkit-text-fill-color)$/u;

function toPosix(value) {
  return value.split(path.sep).join("/");
}

function relative(file) {
  return toPosix(path.relative(WEB_SRC, file));
}

function layerOf(rel) {
  if (L0_FILES.has(rel)) return "L0";
  if (L1_FILES.has(rel) || rel.startsWith("components/")) return "L1";
  if (L2_FILES.has(rel)) return "L2";
  if (rel.startsWith("features/")) return "L4";
  return "L3";
}

function normalizeValue(value) {
  return value.replace(/\s+/gu, " ").trim();
}

export function collectFiles() {
  return walkCss(WEB_SRC)
    .map((file) => {
      const rel = relative(file);
      const text = readFileSync(file, "utf8");
      const rules = ENTRY_FILES.has(rel) ? [] : parseRules(text);
      return { file, rel, layer: layerOf(rel), rules, selectors: groupBySelector(rules) };
    })
    .sort((a, b) => a.rel.localeCompare(b.rel));
}

/**
 * 壳层选择目标：页面 CSS 的 `:has()` 命中这些选择器时，说明页面又在从内容结构反推壳层
 * （P-13 / CSS-05）。门禁只查 L3/L4；L1 框架自身的 `:has()` 不受限制。
 */
export const CHROME_SELECTOR_RE =
  /(?:\[data-(?:chrome|chrome-content|chrome-state|fab-state|sheet-open|surface|scaffold-chrome)\b|\.app(?![-\w])|\.app-[\w-]+|\.tabbar\b|\.(?:home|shell)-fab\b|\.fab\b|\.home-indicator\b|\.status-bar\b)/u;

/** 找出页面/功能层「:has() 反选壳层」的规则；返回逐条违规。 */
export function findHasChromeViolations(entries) {
  const violations = [];
  for (const entry of entries) {
    if (entry.layer !== "L3" && entry.layer !== "L4") continue;
    for (const rule of entry.rules) {
      const chromePart = rule.selectorParts.find(
        (part) => /:has\(/iu.test(part) && CHROME_SELECTOR_RE.test(part),
      );
      if (!chromePart) continue;
      violations.push({
        rule: "CSS-05",
        file: entry.rel ?? entry.file,
        selector: rule.selector,
        property: rule.property,
        line: rule.line,
        part: chromePart,
        message:
          "页面 CSS 用 :has() 反选壳层；改用 AppShell 显式状态（data-surface / data-sheet-open / data-chrome-state / data-fab-state）",
      });
    }
  }
  return violations;
}

/**
 * L2 页面/路由选择器：与 `scripts/ui-reuse-audit.mjs` 共用同一套页面名口径。
 * `.home-indicator` 是壳层 Home 指示条，不是首页；保持排除。
 */
const L2_PAGE_CLASS_NAMES = new Set([
  "home",
  "family",
  "find",
  "spaces",
  "rooms",
  "inbox",
  "trash",
  "notifications",
  "scan",
  "onboarding",
  "join",
  "install",
  "add",
  "import",
  "inventory",
  "manage",
]);

function isL2PageClass(name) {
  if (name === "home-indicator") return false;
  if (L2_PAGE_CLASS_NAMES.has(name)) return true;
  return [...L2_PAGE_CLASS_NAMES].some((page) => name.startsWith(`${page}-`));
}

/** 找出 L2 宽度层的页面/路由选择器；返回逐条（按选择器去重）违规。 */
export function findL2PageSelectorViolations(entries) {
  const hits = new Map();
  for (const entry of entries) {
    if (entry.layer !== "L2") continue;
    for (const rule of entry.rules) {
      for (const part of rule.selectorParts) {
        const pageClasses = [...part.matchAll(/\.([a-z][\w-]*)/gu)]
          .map((match) => match[1])
          .filter(isL2PageClass);
        const routeAttr = part.match(/\[(?:data-(?:page|route|path)|href)[^\]]*\]/u);
        if (pageClasses.length === 0 && !routeAttr) continue;
        const key = `${entry.rel}|${rule.selector}`;
        if (hits.has(key)) continue;
        hits.set(key, {
          rule: "CSS-06",
          file: entry.rel,
          selector: rule.selector,
          property: rule.property,
          line: rule.line,
          pageClasses: [...new Set(pageClasses)],
          message:
            "L2 宽度层出现页面/路由选择器；改用组件类、语义布局钩子或组件自身 @container",
        });
      }
    }
  }
  return [...hits.values()];
}

function analyze(files) {
  const visual = [];
  const byFile = [];
  let visualDeclarations = 0;

  for (const entry of files) {
    const scanned = entry.layer === "L3" || entry.layer === "L4";
    const visualRules = scanned
      ? entry.rules.filter((rule) => VISUAL_PROPERTY_RE.test(rule.property))
      : [];
    const props = new Map();
    for (const rule of visualRules) {
      const key = `${entry.rel}|${rule.selector}|${rule.property}`;
      const current = props.get(key) ?? { key, file: entry.rel, selector: rule.selector, property: rule.property, count: 0 };
      current.count += 1;
      props.set(key, current);
    }
    visual.push(...props.values());
    visualDeclarations += visualRules.length;

    const page = inferPage(entry.rel);
    const selectorParts = new Set(entry.rules.flatMap((rule) => rule.selectorParts));
    byFile.push({
      file: entry.rel,
      layer: entry.layer,
      page,
      rules: entry.rules.length,
      selectors: selectorParts.size,
      visualDeclarations: visualRules.length,
      visualSelectors: new Set(visualRules.map((rule) => rule.selector)).size,
      properties: [...new Set(visualRules.map((rule) => rule.property))].sort(),
      sample: visualRules.slice(0, 5).map((rule) => ({
        selector: rule.selector,
        property: rule.property,
        value: rule.value,
        line: rule.line,
      })),
    });
  }

  // 重复选择器：页面/功能层（L3/L4）跨文件出现 ≥2 次；逗号选择器拆开计数。
  // L2 对组件类的宽屏覆盖、L1 的 token/原语定义属于合法分层，不计入「页面 DIY 重复」。
  const pageLayerFiles = files.filter((entry) => entry.layer === "L3" || entry.layer === "L4");
  const selectorFiles = new Map();
  const selectorCount = new Map();
  for (const entry of pageLayerFiles) {
    for (const rule of entry.rules) {
      for (const name of rule.selectorParts) {
        selectorCount.set(name, (selectorCount.get(name) ?? 0) + 1);
        if (!selectorFiles.has(name)) selectorFiles.set(name, new Set());
        selectorFiles.get(name).add(entry.rel);
      }
    }
  }
  const duplicateSelectors = [...selectorFiles.entries()]
    .filter(([, set]) => set.size > 1)
    .map(([selector, set]) => ({
      selector,
      files: [...set].sort(),
      declarations: selectorCount.get(selector) ?? 0,
    }))
    .sort((a, b) => b.files.length - a.files.length || b.declarations - a.declarations || a.selector.localeCompare(b.selector));

  // 重复声明：同一 property:value 在页面/功能层出现 ≥2 次。
  const declarationMap = new Map();
  for (const entry of pageLayerFiles) {
    for (const rule of entry.rules) {
      const key = `${rule.property}: ${normalizeValue(rule.value)}`;
      const current = declarationMap.get(key) ?? { declaration: key, count: 0, files: new Set(), selectors: new Set() };
      current.count += 1;
      current.files.add(entry.rel);
      current.selectors.add(rule.selector);
      declarationMap.set(key, current);
    }
  }
  const duplicateDeclarations = [...declarationMap.values()]
    .filter((item) => item.count > 1)
    .map((item) => ({
      declaration: item.declaration,
      count: item.count,
      files: [...item.files].sort(),
      selectors: [...item.selectors].sort().slice(0, 8),
    }))
    .sort((a, b) => b.count - a.count || a.declaration.localeCompare(b.declaration));

  // 同页多文件：inferPage 归组后，页面级文件数 >1。
  const pageGroups = new Map();
  for (const entry of byFile) {
    if (!entry.page || entry.rules === 0) continue;
    if (!pageGroups.has(entry.page)) pageGroups.set(entry.page, []);
    pageGroups.get(entry.page).push(entry.file);
  }
  const samePageMultiFile = [...pageGroups.entries()]
    .filter(([, group]) => group.length > 1)
    .map(([page, group]) => ({ page, files: group.sort(), key: `${page}|${group.sort().join(",")}` }))
    .sort((a, b) => b.files.length - a.files.length || a.page.localeCompare(b.page));

  // per-page wide：styles/wide-<page>.css（排除 L2 基础设施）。
  const perPageWide = files
    .map((entry) => entry.rel)
    .filter((rel) => {
      const match = rel.match(/^styles\/wide-([a-z0-9-]+)\.css$/u);
      return match && !WIDE_INFRA.has(path.basename(rel));
    })
    .map((file) => ({ file, page: file.replace(/^styles\/wide-|\.css$/gu, "") }));

  const violations = visual.map((item) => ({
    rule: "CSS-01",
    file: item.file,
    selector: item.selector,
    property: item.property,
    count: item.count,
    message: "L3/L4 出现视觉属性；迁移到 L0/L1 公共层",
  }));

  const hasChrome = findHasChromeViolations(files);
  const l2PageSelectors = findL2PageSelectorViolations(files);

  return {
    scannedFiles: files.length,
    filesWithRules: files.filter((entry) => entry.rules.length > 0).length,
    pageFiles: byFile.filter(
      (entry) => (entry.layer === "L3" || entry.layer === "L4") && entry.rules > 0,
    ).length,
    visualDeclarations,
    filesWithVisual: byFile.filter((entry) => entry.visualDeclarations > 0).length,
    duplicateSelectors,
    duplicateDeclarations,
    samePageMultiFile,
    perPageWide,
    visual,
    hasChrome,
    l2PageSelectors,
    violations,
    byFile,
  };
}

function readBaseline() {
  if (!existsSync(BASELINE_PATH)) return null;
  try {
    return JSON.parse(readFileSync(BASELINE_PATH, "utf8"));
  } catch (error) {
    throw new Error(`基线 JSON 无法解析：${BASELINE_PATH}（${error instanceof Error ? error.message : error}）`);
  }
}

function splitVisualBaseline(baseline) {
  const map = new Map();
  for (const item of baseline?.visual ?? []) {
    map.set(item.key, item.count);
  }
  return map;
}

/** 比较当前与基线，返回新违规与回收藏。 */
function compare(current, baseline) {
  const baselineVisual = splitVisualBaseline(baseline);
  const newVisual = [];
  const reducedVisual = [];
  let reclaimed = 0;
  for (const item of current.visual) {
    const allowed = baselineVisual.get(item.key) ?? 0;
    if (item.count > allowed) {
      newVisual.push({ ...item, baselineCount: allowed, delta: item.count - allowed });
    }
    if (allowed > item.count) reclaimed += allowed - item.count;
  }
  for (const [key, count] of baselineVisual) {
    if (!current.visual.some((item) => item.key === key)) reclaimed += count;
  }

  const baselineGroups = new Map((baseline?.samePageMultiFile ?? []).map((item) => [item.page, item.key]));
  const newSamePage = current.samePageMultiFile.filter((item) => baselineGroups.get(item.page) !== item.key);

  const baselineWide = new Set((baseline?.perPageWide ?? []).map((item) => item.file));
  const newWide = current.perPageWide.filter((item) => !baselineWide.has(item.file));

  const totals = baseline?.totals ?? {};
  const totalRegressions = [];
  for (const key of [
    "visualDeclarations",
    "duplicateSelectors",
    "duplicateDeclarations",
    "filesWithVisual",
    "samePageMultiFile",
    "perPageWide",
  ]) {
    const allowed = Number(totals[key] ?? 0);
    const value = current[key];
    if (value > allowed) totalRegressions.push({ key, baseline: allowed, current: value });
  }

  const newCount =
    newVisual.reduce((sum, item) => sum + item.delta, 0) +
    newSamePage.length +
    newWide.length +
    totalRegressions.length +
    current.hasChrome.length +
    current.l2PageSelectors.length;

  return { newVisual, reducedVisual, reclaimed, newSamePage, newWide, totalRegressions, newCount };
}

function totalsOf(current) {
  return {
    visualDeclarations: current.visualDeclarations,
    filesWithVisual: current.filesWithVisual,
    duplicateSelectors: current.duplicateSelectors.length,
    duplicateDeclarations: current.duplicateDeclarations.length,
    samePageMultiFile: current.samePageMultiFile.length,
    perPageWide: current.perPageWide.length,
  };
}

function assertSafeBaselineUpdate(previous, current) {
  if (!previous || FORCE_BASELINE) return [];
  const problems = [];
  const previousTotals = previous.totals ?? {};
  for (const [key, value] of Object.entries(totalsOf(current))) {
    const allowed = Number(previousTotals[key] ?? 0);
    if (value > allowed) problems.push(`${key} 上涨：${allowed} → ${value}`);
  }
  const previousVisual = splitVisualBaseline(previous);
  for (const item of current.visual) {
    const allowed = previousVisual.get(item.key) ?? 0;
    if (item.count > allowed) problems.push(`${item.key} 由 ${allowed} 涨到 ${item.count}`);
  }
  const previousGroups = new Set((previous.samePageMultiFile ?? []).map((item) => item.key));
  for (const item of current.samePageMultiFile) {
    if (!previousGroups.has(item.key)) problems.push(`新增同页文件组：${item.page}（${item.files.join(", ")}）`);
  }
  const previousWide = new Set((previous.perPageWide ?? []).map((item) => item.file));
  for (const item of current.perPageWide) {
    if (!previousWide.has(item.file)) problems.push(`新增 per-page wide：${item.file}`);
  }
  for (const item of current.hasChrome) {
    problems.push(`页面反选壳层：${item.file}  ${item.selector}（CSS-05 不是可棘轮债务，必须先修）`);
  }
  for (const item of current.l2PageSelectors) {
    problems.push(`L2 页面选择器：${item.file}  ${item.selector}（CSS-06 不是可棘轮债务，必须先修）`);
  }
  return problems;
}

function writeBaseline(current) {
  const payload = {
    version: 1,
    generatedAt: new Date().toISOString(),
    description:
      "CSS 所有权棘轮基线：L3/L4 视觉声明、同页多文件、per-page wide 只允许减少；新增会使 test:css:ownership 失败。",
    totals: totalsOf(current),
    visual: current.visual.map((item) => ({
      key: item.key,
      file: item.file,
      selector: item.selector,
      property: item.property,
      count: item.count,
    })),
    samePageMultiFile: current.samePageMultiFile,
    perPageWide: current.perPageWide,
  };
  writeFileSync(BASELINE_PATH, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
}

function main() {
  const files = collectFiles();
  const current = analyze(files);
  let baseline = readBaseline();
  let comparison = compare(current, baseline);

  if (UPDATE_BASELINE) {
    const problems = assertSafeBaselineUpdate(baseline, current);
    if (problems.length > 0) {
      console.error("拒绝收紧基线：以下指标回退或新增（迁移只允许减少）。");
      for (const problem of problems.slice(0, 40)) console.error(`  - ${problem}`);
      if (problems.length > 40) console.error(`  … 其余 ${problems.length - 40} 条见 --json`);
      process.exitCode = 1;
      return;
    }
    writeBaseline(current);
    baseline = readBaseline();
    comparison = compare(current, baseline);
    console.log(`基线已更新：${BASELINE_PATH}`);
    if (!REPORT && !JSON_OUTPUT) {
      const totals = totalsOf(current);
      console.log(
        `L3/L4 视觉声明 ${totals.visualDeclarations}  重复选择器 ${totals.duplicateSelectors}  重复声明 ${totals.duplicateDeclarations}  同页多文件 ${totals.samePageMultiFile}  per-page wide ${totals.perPageWide}`,
      );
      return;
    }
  }

  if (REPORT) {
    const report = buildReport(current, baseline, comparison);
    writeFileSync(REPORT_PATH, report, "utf8");
    console.log(`审计报告已写入：${REPORT_PATH}`);
  }

  if (JSON_OUTPUT) {
    process.stdout.write(
      `${JSON.stringify(
        {
          generatedAt: new Date().toISOString(),
          totals: totalsOf(current),
          baseline: baseline?.totals ?? null,
          comparison: {
            newCount: comparison.newCount,
            reclaimed: comparison.reclaimed,
            newVisual: comparison.newVisual,
            newSamePage: comparison.newSamePage,
            newWide: comparison.newWide,
            totalRegressions: comparison.totalRegressions,
          },
          duplicates: {
            selectors: current.duplicateSelectors,
            declarations: current.duplicateDeclarations,
          },
          samePageMultiFile: current.samePageMultiFile,
          perPageWide: current.perPageWide,
          hasChrome: current.hasChrome,
          l2PageSelectors: current.l2PageSelectors,
          files: current.byFile,
          violations: current.violations,
        },
        null,
        2,
      )}\n`,
    );
  } else {
    const label = "CSS OWNERSHIP  apps/web/src";
    console.log(`${label} (${current.scannedFiles} files, ${current.pageFiles} L3/L4)`);
    console.log("─".repeat(76));
    console.log(
      `L3/L4 视觉声明 ${current.visualDeclarations}（${current.filesWithVisual} 文件）  重复选择器 ${current.duplicateSelectors.length}  重复声明 ${current.duplicateDeclarations.length}  同页多文件 ${current.samePageMultiFile.length}  per-page wide ${current.perPageWide.length}  壳层反选 ${current.hasChrome.length}  L2 页面选择器 ${current.l2PageSelectors.length}`,
    );
    if (baseline) {
      console.log(
        `基线 ${baseline.totals?.visualDeclarations ?? "?"} 条视觉声明；回收 ${comparison.reclaimed}；新增 ${comparison.newCount}`,
      );
    }
    const reported = [
      ...comparison.newVisual.slice(0, 20).map((item) => ({
        tag: "NEW ",
        text: `CSS-01 ${item.file}  ${item.selector} { ${item.property} }  +${item.delta}`,
      })),
      ...comparison.newSamePage.map((item) => ({ tag: "NEW ", text: `CSS-02 同页多文件 ${item.page}: ${item.files.join(", ")}` })),
      ...comparison.newWide.map((item) => ({ tag: "NEW ", text: `CSS-03 per-page wide ${item.file}` })),
      ...comparison.totalRegressions.map((item) => ({
        tag: "NEW ",
        text: `CSS-04 ${item.key} 上涨 ${item.baseline} → ${item.current}`,
      })),
      ...current.hasChrome.map((item) => ({
        tag: "NEW ",
        text: `CSS-05 ${item.file}  ${item.part}`,
      })),
      ...current.l2PageSelectors.map((item) => ({
        tag: "NEW ",
        text: `CSS-06 ${item.file}  ${item.selector}`,
      })),
    ];
    for (const item of reported) console.log(`${item.tag}${item.text}`);
    if (comparison.newCount > reported.length) console.log(`… 其余 ${comparison.newCount - reported.length} 条见 --json`);
    console.log("─".repeat(76));
    console.log(
      `errors ${comparison.newCount}   baseline ${baseline?.totals?.visualDeclarations ?? "none"}   visual ${current.visualDeclarations}   reclaimed ${comparison.reclaimed}`,
    );
  }

  if (!UPDATE_BASELINE && comparison.newCount > 0) process.exitCode = 1;
}

/** 只有直接执行时才跑门禁；被测试 import 时不产生副作用。 */
const invokedDirectly =
  Boolean(process.argv[1]) && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
if (invokedDirectly) main();
