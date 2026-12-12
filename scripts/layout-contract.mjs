#!/usr/bin/env node
/**
 * L1 静态布局契约（LAYOUT-001..014）。
 *
 * 目的：阻止「页面各自写死导航留白 / 浮动层 / 第二滚动容器 / 非 token 坐标」继续进入代码。
 * 策略：首次运行生成棘轮基线（scripts/layout-contract.baseline.json），此后只禁止新增；
 * 基线条目只能随页面迁移逐步删除，不能通过改基线「洗白」新违规。
 *
 * 用法：
 *   node scripts/layout-contract.mjs [--json] [--update-baseline]
 *   node scripts/layout-contract.mjs --json | node -e "..."
 *
 * 退出码：存在基线外新违规 → 1；只有基线条目 → 0。
 */
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const WEB_SRC = path.join(REPO_ROOT, "apps", "web", "src");
const BASELINE_PATH = path.join(REPO_ROOT, "scripts", "layout-contract.baseline.json");

const args = new Set(process.argv.slice(2));
const JSON_OUTPUT = args.has("--json");
const UPDATE_BASELINE = args.has("--update-baseline");

/**
 * 壳层/布局层白名单：这些文件负责定义几何、安全区与层叠，允许命中页面级禁止项。
 * 页面 CSS 引用它们提供的 token 与类，但不得复制规则。
 * 管理台是桌面键鼠专属壳层：`admin/styles/`（壳层 + 视图内部桌面布局）与共享桌面组件样式
 * `styles/desktop.css`、`styles/desktop-table.css` 属于布局层，不按设备页面规则约束。
 */
const LAYOUT_LAYER_PREFIXES = [
  "styles/shell.css",
  "styles/shell-fab.css",
  "styles/layout-primitives.css",
  "styles/layout-invariants.css",
  "styles/responsive.css",
  "styles/wide-",
  "styles/tablet-navigation.css",
  "styles/layout-wide.css",
  "styles/overlays.css",
  "styles/tokens.css",
  "styles/tokens/",
  "styles/layers.css",
  "styles/reduced-motion.css",
  "styles/base.css",
  "styles/controls.css",
  "styles/navigation.css",
  "styles/glass.css",
  "styles/components.css",
  "styles/capture-flow.css",
  "styles/cabinet-explorer.css",
  "styles/capacity.css",
  "styles/perf-hud.css",
  "styles/desktop.css",
  "styles/desktop-table.css",
  "admin/styles/",
  "app/styles/app-shell.css",
  "app/pwa/update-prompt.css",
];

/** 布局原语/壳层组件：允许出现导航与 chrome 结构。 */
const TSX_LAYOUT_ALLOWED = new Set([
  "app/shell/DeviceShell.tsx",
  "app/shell/ShellFab.tsx",
  "components/NavBar.tsx",
  "components/layout/ScreenScaffold.tsx",
  "components/layout/Sheet.tsx",
]);

function toPosix(value) {
  return value.split(path.sep).join("/");
}

function walk(dir, files = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "node_modules" || entry.name === "dist") continue;
      walk(full, files);
    } else if (/\.(css|tsx)$/u.test(entry.name)) {
      if (/\.test\.(tsx|ts)$/u.test(entry.name)) continue;
      files.push(full);
    }
  }
  return files;
}

function relative(file) {
  return toPosix(path.relative(WEB_SRC, file));
}

function isLayoutLayer(rel) {
  return LAYOUT_LAYER_PREFIXES.some((prefix) => rel === prefix || rel.startsWith(prefix));
}

/** 取某个字符位置所在的 CSS 规则块（用于「同一规则内是否有省略配套」判断）。 */
function ruleBlockAt(text, index) {
  const open = text.lastIndexOf("{", index);
  if (open < 0) return "";
  const close = text.indexOf("}", index);
  if (close < 0) return text.slice(open + 1);
  return text.slice(open + 1, close);
}

/** 取当前声明所在的规则选择器（从上一个规则结束到当前规则左花括号）。 */
function selectorAt(text, index) {
  const open = text.lastIndexOf("{", index);
  if (open < 0) return "";
  const previousClose = text.lastIndexOf("}", open);
  return text.slice(Math.max(0, previousClose + 1), open).trim();
}

/** 逐行扫描，提供 1-based 行号与原始行文本。 */
function* linesOf(text) {
  const lines = text.split("\n");
  let offset = 0;
  for (let i = 0; i < lines.length; i += 1) {
    yield { line: i + 1, text: lines[i], offset };
    offset += lines[i].length + 1;
  }
}

function makeViolation(rule, rel, line, snippet, message) {
  return { rule, file: rel, line, snippet: snippet.trim().slice(0, 160), message };
}

function scanCss(rel, text, add) {
  const pageCss = !isLayoutLayer(rel);

  for (const entry of linesOf(text)) {
    const { line, text: raw, offset } = entry;
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith("/*") || trimmed.startsWith("*")) continue;

    // LAYOUT-001：页面 CSS 中的 position: fixed。
    if (pageCss && /\bposition\s*:\s*fixed\b/u.test(raw)) {
      add("LAYOUT-001", rel, line, raw, "页面不得使用 position: fixed；浮层走 OverlayRoot，页面结构走脚手架行");
    }

    // LAYOUT-002：页面 CSS 的魔数留白（top ≥ 24px / bottom ≥ 40px）。
    const padTop = raw.match(/\bpadding-top\s*:\s*(\d+)px/u);
    if (pageCss && padTop && Number(padTop[1]) >= 24) {
      add("LAYOUT-002", rel, line, raw, "页面写死 padding-top ≥ 24px；导航留白应由脚手架导航行承担");
    }
    const padBottom = raw.match(/\bpadding-bottom\s*:\s*(\d+)px/u);
    if (pageCss && padBottom && Number(padBottom[1]) >= 40) {
      add("LAYOUT-002", rel, line, raw, "页面写死 padding-bottom ≥ 40px；底部 chrome/安全区由壳层保留带承担");
    }

    // LAYOUT-003：页面直接消费安全区 env()。
    if (pageCss && /env\(\s*safe-area-inset/u.test(raw)) {
      add("LAYOUT-003", rel, line, raw, "页面不得直接读取 env(safe-area-inset-*)；使用 --safe-* 或脚手架行");
    }

    // LAYOUT-004：页面选择器越层修改壳层。
    if (
      pageCss &&
      /(^|[^\w-])\.(app|screen|navbar|tabbar|shell-fab|sheet)(?![\w-])[^{}]*\{/u.test(raw)
    ) {
      add("LAYOUT-004", rel, line, raw, "页面不得选择壳层类（.app/.screen/.navbar/.tabbar/.shell-fab/.sheet）");
    }
    if (pageCss && /:has\(/u.test(raw)) {
      add("LAYOUT-004", rel, line, raw, "页面不得用 :has() 反向修改壳层");
    }

    // LAYOUT-005：裸数字 z-index。
    if (pageCss && /\bz-index\s*:\s*-?\d+\b/u.test(raw)) {
      add("LAYOUT-005", rel, line, raw, "页面不得写裸数字 z-index；使用 --z-* token 或交还壳层");
    }

    // LAYOUT-006：100vh 视口高度。
    if (pageCss && /\b(?:min-)?height\s*:\s*100vh\b/u.test(raw)) {
      add("LAYOUT-006", rel, line, raw, "视口高度使用 --app-h，不写 100vh");
    }

    // LAYOUT-007：页面第二条纵向滚动。
    if (pageCss && /\boverflow(?:-y)?\s*:\s*(?:auto|scroll)\b/u.test(raw)) {
      const block = ruleBlockAt(text, offset);
      const selector = selectorAt(text, offset);
      const allowed =
        /\[data-hscroll\]|sheet__body|admin-main|workspace__main/u.test(selector) ||
        /data-hscroll/u.test(block);
      if (!allowed) {
        add("LAYOUT-007", rel, line, raw, "页面不得新增纵向滚动容器；唯一滚动视口是 [data-scroll-root]");
      }
    }

    // LAYOUT-010：nowrap 无省略/截断配套。
    if (pageCss && /\bwhite-space\s*:\s*nowrap\b/u.test(raw)) {
      const block = ruleBlockAt(text, offset);
      if (!/text-overflow|line-clamp|overflow/u.test(block)) {
        add("LAYOUT-010", rel, line, raw, "nowrap 必须配套 text-overflow/line-clamp/overflow，否则文本溢出容器");
      }
    }

    // LAYOUT-011：页面根 overflow: hidden（沉浸页由脚手架变体承担）。
    if (
      pageCss &&
      /\boverflow\s*:\s*hidden\b/u.test(raw) &&
      /(^|[^\w-])\.(onboarding|screen|home|family)(?![\w-])[^{}]*\{/u.test(raw)
    ) {
      add("LAYOUT-011", rel, line, raw, "页面根不得 overflow: hidden；内容不可达且焦点环被裁");
    }

    // LAYOUT-012：布局坐标/间距使用非 token 的 px。
    if (pageCss) {
      const selector = selectorAt(text, offset);
      // 纯装饰图形（漂浮柜体、光晕、缩略图底）使用设计坐标，不承载内容，允许 px。
      const decorative =
        /(?:__glyph|__halo|__shadow|__stage|__item|__glow|__bg|__spark)\b/u.test(selector);
      const abs = raw.match(/(?<![\w-])(?:top|right|bottom|left|inset|z-index)\s*:\s*(-?\d+)px/u);
      if (!decorative && abs && Math.abs(Number(abs[1])) > 1) {
        add("LAYOUT-012", rel, line, raw, "定位/层叠坐标使用非 token px；改用 --sp-* / --z-* 或布局行");
      }
      const space = raw.match(
        /(?<![\w-])(?:padding|margin|gap|row-gap|column-gap)(?:-(?:top|right|bottom|left))?\s*:\s*[^;]*?\b(\d{2,})px/u,
      );
      if (space && Number(space[1]) >= 30) {
        add("LAYOUT-012", rel, line, raw, "间距使用非 token px（≥30）；改用 --sp-* token");
      }
    }

    // LAYOUT-013：页面新增断点。
    if (pageCss && /@(media|container)\b/u.test(raw)) {
      add("LAYOUT-013", rel, line, raw, "页面不得新增 @media/@container；断点收敛到布局层文件");
    }

    // LAYOUT-014：!important 用于布局收口。
    if (pageCss && /!important/u.test(raw)) {
      const layoutProp = /\b(position|inset|width|height|margin|padding|z-index)\b[^;]*!important/u.test(raw);
      if (layoutProp) {
        add("LAYOUT-014", rel, line, raw, "布局属性不得用 !important 收口");
      }
    }
  }
}

function scanTsx(rel, text, add) {
  const allowed = TSX_LAYOUT_ALLOWED.has(rel);
  for (const entry of linesOf(text)) {
    const { line, text: raw } = entry;
    if (!allowed && /<NavBar\b/u.test(raw)) {
      add("LAYOUT-008", rel, line, raw, "页面不得直接渲染 <NavBar>；用 ScreenScaffold 的 title/onBack");
    }
    if (!allowed && /className=["'][^"']*\btabbar\b/u.test(raw)) {
      add("LAYOUT-008", rel, line, raw, "页面不得自绘 TabBar");
    }
    if (!allowed && /className=["'][^"']*shell-fab/u.test(raw)) {
      add("LAYOUT-008", rel, line, raw, "页面不得自绘 FAB");
    }
  }

  // LAYOUT-009：内联样式写布局。先截取 style={{ ... }} 片段，避免误伤普通属性。
  // 光标锚定的行/右键菜单按鼠标坐标落位，坐标是运行时数据而不是静态布局，允许内联定位。
  if (/(?:Menu|ContextMenu)\.tsx$/u.test(rel)) return;
  const inlineStyle = /style=\{\{([\s\S]*?)\}\}/gu;
  let match;
  while ((match = inlineStyle.exec(text)) !== null) {
    const body = match[1];
    const layoutProp = body.match(/\b(position|top|left|right|bottom|zIndex|padding|margin)\s*:/u);
    if (!layoutProp) continue;
    const line = text.slice(0, match.index).split("\n").length;
    add(
      "LAYOUT-009",
      rel,
      line,
      text.split("\n")[line - 1] ?? "",
      `TSX 内联样式写布局（${layoutProp[1]}）；改为类名 + token`,
    );
  }
}

function scanFile(file) {
  const rel = relative(file);
  const text = readFileSync(file, "utf8");
  const violations = [];
  const add = (rule, fileRel, line, snippet, message) => {
    violations.push(makeViolation(rule, fileRel, line, snippet, message));
  };
  if (file.endsWith(".css")) scanCss(rel, text, add);
  else scanTsx(rel, text, add);
  return violations;
}

function keyOf(violation) {
  // 行号会随格式化漂移，棘轮以「规则 + 文件 + 片段」为键，避免假新增。
  return `${violation.rule}|${violation.file}|${violation.snippet}`;
}

function loadBaseline() {
  if (!existsSync(BASELINE_PATH)) return { version: 1, rules: {}, entries: [] };
  const raw = JSON.parse(readFileSync(BASELINE_PATH, "utf8"));
  return {
    version: raw.version ?? 1,
    generatedAt: raw.generatedAt,
    rules: raw.rules ?? {},
    entries: Array.isArray(raw.entries) ? raw.entries : [],
  };
}

function main() {
  const files = walk(WEB_SRC).sort();
  const violations = files.flatMap(scanFile);
  const baseline = loadBaseline();
  const baselineKeys = new Set(baseline.entries.map((entry) => entry.key));
  const newViolations = violations.filter((violation) => !baselineKeys.has(keyOf(violation)));

  if (UPDATE_BASELINE) {
    const payload = {
      version: 1,
      generatedAt: new Date().toISOString(),
      description:
        "L1 布局契约棘轮基线：只允许删除条目；新增违规会使 layout-contract 退出码为 1。",
      entries: violations.map((violation) => ({
        key: keyOf(violation),
        rule: violation.rule,
        file: violation.file,
        line: violation.line,
        snippet: violation.snippet,
      })),
    };
    writeFileSync(BASELINE_PATH, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
  }

  const byRule = {};
  for (const violation of violations) {
    byRule[violation.rule] = (byRule[violation.rule] ?? 0) + 1;
  }

  if (JSON_OUTPUT) {
    process.stdout.write(
      `${JSON.stringify(
        {
          scannedFiles: files.length,
          total: violations.length,
          baseline: baseline.entries.length,
          newCount: newViolations.length,
          byRule,
          violations,
          newViolations,
        },
        null,
        2,
      )}\n`,
    );
  } else {
    const label = "LAYOUT CONTRACT  apps/web/src";
    console.log(`${label} (${files.length} files)`);
    console.log("─".repeat(72));
    for (const violation of violations.slice(0, 120)) {
      const marker = newViolations.includes(violation) ? "NEW " : "base";
      console.log(
        `${marker} ${violation.rule}  ${violation.file}:${violation.line}  ${violation.snippet} → ${violation.message}`,
      );
    }
    if (violations.length > 120) console.log(`… 其余 ${violations.length - 120} 条见 --json`);
    console.log("─".repeat(72));
    console.log(
      `errors ${newViolations.length}   baseline ${baseline.entries.length}   total ${violations.length}`,
    );
    for (const [rule, count] of Object.entries(byRule).sort()) {
      console.log(`  ${rule}  ${count}`);
    }
  }

  if (!UPDATE_BASELINE && newViolations.length > 0) process.exitCode = 1;
}

main();
