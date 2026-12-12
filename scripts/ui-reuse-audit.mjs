#!/usr/bin/env node
/**
 * UI 复用审计（公共层覆盖率 / 框架内部 DIY / 页面私有样式线索）。
 *
 * 规则来源：docs/architecture/implementation/ui-diy-exceptions.md §6、
 * docs/architecture/implementation/css-ownership.md。
 *
 * 这个脚本不是门禁，而是评审证据生成器：
 * - 枚举 L1 框架组件（components/layout、components）的 props 与字符串字面量变体，
 *   统计每个变体值/布尔 prop 的真实使用点（文件数 + 次数）；
 * - 检查页面/路由命名的变体、class、data 属性是否出现在框架层；
 * - 检查框架层是否读取路由上下文、是否用 :has() 反向选择页面；
 * - 检查 L2 宽度层是否出现针对具体页面的选择器；
 * - 统计页面/功能 TSX 的内联视觉样式（CSS 门禁扫描不到的 DIY）；
 * - 统计 L3/L4 CSS 中与公共块同职责的选择器（卡片/空态/错误态/统计/列表行/Sheet）。
 *
 * 用法：
 *   node scripts/ui-reuse-audit.mjs          # 人读摘要
 *   node scripts/ui-reuse-audit.mjs --json   # 机器可读全量
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SRC = path.join(REPO_ROOT, "apps", "web", "src");
const JSON_OUTPUT = process.argv.includes("--json");

const FRAMEWORK_COMPONENT_DIRS = ["components/layout", "components"];
const VARIANT_PROPS = new Set(["variant", "density", "layout", "width", "detent", "fade", "measure", "kind", "tone", "headingLevel", "size", "align"]);

/** 页面/路由名（用于识别「以页面命名」的变体/类/属性）。`item`/`cabinet` 是领域名，不在此列。 */
const PAGE_NAMES = ["home", "family", "find", "spaces", "rooms", "inbox", "trash", "notifications", "notify", "scan", "manage", "admin", "onboarding", "join", "install", "add", "import", "inventory"];
const PAGE_NAME_RE = new RegExp(`(?:^|[-_."'])(${PAGE_NAMES.join("|")})(?:[-_"'.]|$)`, "u");

const VISUAL_STYLE_PROPS = /^(?:color|background|backgroundColor|backgroundImage|font|fontSize|fontFamily|fontWeight|lineHeight|letterSpacing|border|borderRadius|boxShadow|opacity|filter|backdropFilter|textShadow|fill|stroke|outline|textTransform)$/u;

function toPosix(value) {
  return value.split(path.sep).join("/");
}

function walk(dir, predicate, files = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "node_modules" || entry.name === "dist") continue;
      walk(full, predicate, files);
    } else if (predicate(full)) {
      files.push(full);
    }
  }
  return files;
}

const isSourceTsx = (file) => file.endsWith(".tsx") && !file.endsWith(".test.tsx");
const isSourceTs = (file) => (file.endsWith(".ts") || file.endsWith(".tsx")) && !file.endsWith(".test.ts") && !file.endsWith(".test.tsx");

const tsxFiles = walk(SRC, isSourceTsx).map((file) => ({
  file,
  rel: toPosix(path.relative(SRC, file)),
  text: readFileSync(file, "utf8"),
}));
const allSourceFiles = walk(SRC, isSourceTs).map((file) => ({
  file,
  rel: toPosix(path.relative(SRC, file)),
  text: readFileSync(file, "utf8"),
}));

function escapeRe(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

/** 从组件源码提取导出的组件名与 XxxProps 接口属性。 */
function inspectComponent(rel, text) {
  const componentName = path.basename(rel, ".tsx");
  const propsName = `${componentName}Props`;
  const props = [];
  const interfaceMatch = text.match(new RegExp(`export interface ${escapeRe(propsName)}\\s*\\{([\\s\\S]*?)\\n\\}`, "u"));
  if (interfaceMatch) {
    for (const line of interfaceMatch[1].split("\n")) {
      const prop = line.match(/^\s{2}([A-Za-z_$][\w$]*)(\?)?\s*:/u);
      if (prop) props.push({ name: prop[1], optional: Boolean(prop[2]) });
    }
  }

  const usages = [];
  for (const entry of tsxFiles) {
    if (entry.file === path.join(SRC, rel)) continue;
    const count = (entry.text.match(new RegExp(`<${escapeRe(componentName)}\\b`, "gu")) ?? []).length;
    if (count > 0) usages.push({ file: entry.rel, count });
  }
  const sites = usages.reduce((sum, item) => sum + item.count, 0);

  /** 找到每个使用标签，解析字符串字面量 props 与布尔 props。 */
  const variantUsages = new Map();
  const boolUsage = new Map();
  const tagRe = new RegExp(`<${escapeRe(componentName)}\\b[\\s\\S]*?(?://>|>)`, "gu");
  for (const entry of tsxFiles) {
    if (entry.file === path.join(SRC, rel)) continue;
    for (const match of entry.text.matchAll(tagRe)) {
      const tag = match[0].slice(0, 1200);
      for (const propMatch of tag.matchAll(/([A-Za-z_$][\w$]*)(?==|[\s/>])/gu)) {
        const propName = propMatch[1];
        if (!props.some((prop) => prop.name === propName)) continue;
        if (VARIANT_PROPS.has(propName)) {
          const valueMatch = tag.slice(propMatch.index).match(new RegExp(`^${escapeRe(propName)}="([^"]+)"`, "u"));
          if (!valueMatch) continue;
          const key = `${propName}=${valueMatch[1]}`;
          const record = variantUsages.get(key) ?? { prop: propName, value: valueMatch[1], files: new Set(), count: 0 };
          record.files.add(entry.rel);
          record.count += 1;
          variantUsages.set(key, record);
        } else if (/^[a-zA-Z]+$/u.test(tag.slice(propMatch.index + propName.length).trimStart()[0] ?? "") === false) {
          const booleanMatch = tag.slice(propMatch.index).match(new RegExp(`^${escapeRe(propName)}(?=[\\s/>])`, "u"));
          if (booleanMatch) {
            const record = boolUsage.get(propName) ?? { prop: propName, files: new Set(), count: 0 };
            record.files.add(entry.rel);
            record.count += 1;
            boolUsage.set(propName, record);
          }
        }
      }
    }
  }

  return {
    component: componentName,
    file: rel,
    props,
    usages: usages.sort((a, b) => b.count - a.count || a.file.localeCompare(b.file)),
    sites,
    variants: [...variantUsages.values()]
      .map((item) => ({ ...item, files: [...item.files].sort() }))
      .sort((a, b) => a.prop.localeCompare(b.prop) || a.value.localeCompare(b.value)),
    booleans: [...boolUsage.values()]
      .map((item) => ({ ...item, files: [...item.files].sort() }))
      .sort((a, b) => a.prop.localeCompare(b.prop)),
  };
}

const componentFiles = FRAMEWORK_COMPONENT_DIRS.flatMap((dir) => {
  const absolute = path.join(SRC, dir);
  const local = walk(absolute, isSourceTsx).filter((file) => path.dirname(file) === absolute);
  return local.map((file) => ({ rel: toPosix(path.relative(SRC, file)), text: readFileSync(file, "utf8") }));
});

const components = componentFiles
  .map((entry) => inspectComponent(entry.rel, entry.text))
  .sort((a, b) => a.component.localeCompare(b.component));

/** 页面/路由命名的框架层标识（文件 + 行号）。 */
function scanFrameworkNaming() {
  const hits = [];
  const frameworkFiles = allSourceFiles.filter(
    (entry) => entry.rel.startsWith("components/") || entry.rel.startsWith("app/layout/"),
  );
  for (const entry of frameworkFiles) {
    const lines = entry.text.split("\n");
    lines.forEach((line, index) => {
      for (const match of line.matchAll(/(?:className|data-[\w-]+|variant|density|layout|tone)="([^"]+)"/gu)) {
        if (PAGE_NAME_RE.test(match[1])) {
          hits.push({ file: entry.rel, line: index + 1, kind: "字面量", text: match[0].slice(0, 160) });
        }
      }
      for (const match of line.matchAll(/`([^`]*\$\{[^}]*\}[^`]*)`/gu)) {
        if (PAGE_NAME_RE.test(match[1]) && /className|data-/u.test(line)) {
          hits.push({ file: entry.rel, line: index + 1, kind: "模板类名", text: match[0].slice(0, 160) });
        }
      }
    });
  }
  return hits;
}

/** L1 CSS 中以页面名开头的选择器块。 */
function scanFrameworkCssNaming() {
  const l1Files = [
    "styles/tokens.css",
    "styles/tokens/primitives.css",
    "styles/tokens/semantic.css",
    "styles/tokens/themes.css",
    "styles/tokens/components.css",
    "styles/layers.css",
    "styles/reduced-motion.css",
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
    "admin/styles/base.css",
    "admin/styles/shell.css",
  ];
  const hits = [];
  for (const rel of l1Files) {
    let text;
    try {
      text = readFileSync(path.join(SRC, rel), "utf8");
    } catch {
      continue;
    }
    text.split("\n").forEach((line, index) => {
      const selector = line.match(/^\s*([^@/\s][^{]*)\{\s*$/u);
      if (!selector) return;
      const pageClass = selector[1].match(/\.([a-z][\w-]*)/u);
      if (!pageClass) return;
      const name = pageClass[1];
      const prefix = name.split("-")[0];
      if (PAGE_NAMES.includes(prefix) && !["item", "cabinet", "notify", "admin"].includes(prefix)) {
        hits.push({ file: rel, line: index + 1, selector: selector[1].trim(), page: prefix });
      }
    });
  }
  return hits;
}

/** 去掉 CSS 注释但保留换行，避免说明文字被当规则、同时不打乱行号。 */
function stripCssComments(css) {
  return css.replace(/\/\*[\s\S]*?\*\//gu, (comment) => comment.replace(/[^\n]/gu, ""));
}

/** 框架层 :has() 反向选择与路由读取。 */
function scanFrameworkCoupling() {
  const hasSelector = [];
  const routeReads = [];
  for (const entry of allSourceFiles) {
    if (entry.rel.endsWith(".css")) continue;
    if (!entry.rel.startsWith("components/") && !entry.rel.startsWith("app/layout/")) continue;
    if (/useLocation|useParams|useNavigate\(|location\.pathname|pathname/u.test(entry.text)) {
      routeReads.push({ file: entry.rel });
    }
  }
  const cssFiles = walk(SRC, (file) => file.endsWith(".css")).map((file) => ({
    rel: toPosix(path.relative(SRC, file)),
    text: stripCssComments(readFileSync(file, "utf8")),
  }));
  for (const entry of cssFiles) {
    entry.text.split("\n").forEach((line, index) => {
      if (!/:has\(/u.test(line)) return;
      const isFramework =
        entry.rel.startsWith("components/") ||
        entry.rel.startsWith("styles/") ||
        entry.rel.startsWith("app/");
      hasSelector.push({ file: entry.rel, line: index + 1, text: line.trim().slice(0, 180), framework: isFramework });
    });
  }
  return { hasSelector, routeReads };
}

/**
 * L2 宽度层的页面选择器：CSS 所有权规范要求 L2 只按宽度 token 调整公共布局，
 * 不针对具体页面。这里把现存债务量化，供复审记录；不是门禁。
 */
const L2_STYLE_FILES = /^styles\/(?:layout-wide|responsive|tablet-navigation|wide-shell|wide-sidebar|wide-device-preview)\.css$/u;
const PAGE_CLASS_NAMES = new Set([
  "home", "family", "find", "spaces", "rooms", "inbox", "trash", "notifications", "scan",
  "onboarding", "join", "install", "add", "import", "inventory", "manage",
]);

function scanL2PageSelectors() {
  const hits = [];
  for (const file of walk(path.join(SRC, "styles"), (entry) => entry.endsWith(".css"))) {
    const rel = toPosix(path.relative(SRC, file));
    if (!L2_STYLE_FILES.test(rel)) continue;
    const text = stripCssComments(readFileSync(file, "utf8"));
    for (const match of text.matchAll(/(?:^|\})\s*([^@{}][^{}]*?)\{/gu)) {
      const selector = match[1].split(",")[0].replace(/\s+/gu, " ").trim();
      if (!selector) continue;
      const classes = [...selector.matchAll(/\.([a-z][\w-]*)/gu)].map((item) => item[1]);
      const pageClasses = classes.filter((name) => {
        if (name === "home-indicator") return false;
        if (PAGE_CLASS_NAMES.has(name)) return true;
        return [...PAGE_CLASS_NAMES].some((page) => name.startsWith(`${page}-`));
      });
      if (pageClasses.length === 0) continue;
      const selectorOffset = match.index + match[0].indexOf(match[1]);
      const line = text.slice(0, selectorOffset).split("\n").length;
      hits.push({ file: rel, line, selector: selector.slice(0, 180), pageClasses: [...new Set(pageClasses)] });
    }
  }
  return hits;
}

/** 页面/功能 TSX 内联样式中的视觉属性。 */
function scanInlineVisualStyles() {
  const hits = [];
  const inlineStyles = [];
  for (const entry of tsxFiles) {
    if (!/^(screens|features|admin)\//u.test(entry.rel)) continue;
    const lines = entry.text.split("\n");
    lines.forEach((line, index) => {
      // 条件式 style（style={cond ? {...} : undefined}）与普通对象一样计入，
      // 否则页面可以用三元表达式绕过内联视觉审计。
      if (!/style=\{/u.test(line)) return;
      inlineStyles.push({ file: entry.rel, line: index + 1, text: line.trim().slice(0, 200) });
      const window = lines.slice(index, index + 12).join("\n");
      for (const match of window.matchAll(/([A-Za-z]+)\s*:\s*([^,}\n]+)/gu)) {
        if (VISUAL_STYLE_PROPS.test(match[1])) {
          hits.push({ file: entry.rel, line: index + 1, property: match[1], value: match[2].trim().slice(0, 100) });
        }
      }
    });
  }
  return { inlineStyles, visualHits: hits };
}

/** L3/L4 CSS 中与公共块同职责的页面私有选择器。 */
const SHARED_BLOCK_ROLE = [
  { role: "card", pattern: /(?:^|[-_])card(?:__|--|$)|(?:^|[-_])tile(?:__|--|$)/u, shared: "CardSection / EntryCard / MediaCard / list-row" },
  { role: "stat", pattern: /(?:^|[-_])stat(?:__|s|-)|summary__num|usage-row|metric/u, shared: "StatBlock" },
  { role: "empty", pattern: /empty/u, shared: "PageState empty / list empty" },
  { role: "error", pattern: /(?:^|[-_])error|missing|failure/u, shared: "PageState error / FormField error" },
  { role: "sheet", pattern: /(?:^|[-_])sheet(?:__|--|$)|drawer/u, shared: "Sheet / Overlays" },
  { role: "toolbar", pattern: /(?:^|[-_])toolbar|(?:^|[-_])head__(?:tabs|tools)|(?:^|[-_])tabs/u, shared: "Toolbar / ChipsScroller / Segmented" },
  { role: "badge", pattern: /(?:^|[-_])badge|(?:^|[-_])pill/u, shared: "Badge / list-row meta" },
];

function scanPageCssBlocks() {
  const cssFiles = walk(SRC, (file) => file.endsWith(".css"));
  const L1 = new Set([
    "styles/tokens.css",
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
    "admin/styles/base.css",
    "admin/styles/shell.css",
  ]);
  const L2 = /^styles\/(?:layout-wide|responsive|tablet-navigation|wide-shell|wide-sidebar|wide-device-preview)\.css$/u;
  const results = [];
  for (const file of cssFiles) {
    const rel = toPosix(path.relative(SRC, file));
    if (L1.has(rel) || L2.test(rel) || rel.startsWith("components/")) continue;
    const text = readFileSync(file, "utf8");
    const selectors = [...text.matchAll(/(?:^|\})\s*([^@{}][^{}]*?)\{/gu)]
      .map((match) => match[1].split(",")[0].trim())
      .filter((selector) => selector && !selector.startsWith("@"));
    for (const item of SHARED_BLOCK_ROLE) {
      const matched = selectors.filter((selector) => item.pattern.test(selector));
      if (matched.length > 0) {
        results.push({ file: rel, role: item.role, shared: item.shared, selectors: [...new Set(matched)].slice(0, 8), count: matched.length });
      }
    }
  }
  return results.sort((a, b) => b.count - a.count || a.file.localeCompare(b.file));
}

/** 屏幕/页面结构覆盖：ScreenScaffold、PageState、布局原语、共享纯函数、页面 CSS。 */
function scanScreens() {
  const screenFiles = walk(path.join(SRC, "screens"), (file) => file.endsWith(".tsx") && !file.endsWith(".test.tsx"));
  const featurePages = walk(path.join(SRC, "features"), (file) => file.endsWith(".tsx") && !file.endsWith(".test.tsx"));
  const pages = [...screenFiles, ...featurePages].map((file) => {
    const rel = toPosix(path.relative(SRC, file));
    const text = readFileSync(file, "utf8");
    return {
      file: rel,
      scaffold: /<ScreenScaffold\b/u.test(text),
      kind: text.match(/<ScreenScaffold[\s\S]{0,300}?kind="([^"]+)"/u)?.[1] ?? null,
      measure: text.match(/<ScreenScaffold[\s\S]{0,300}?measure="([^"]+)"/u)?.[1] ?? null,
      pageState: /<PageState\b/u.test(text),
      primitives: ["CardSection", "SettingsRow", "FormField", "ChipsScroller", "ActionBar", "Toolbar", "Sheet", "PageHeader", "StatBlock", "ListRow", "TileGrid", "EntryCard", "MediaCard", "ReminderRow", "ActionTile"]
        .filter((name) => new RegExp(`<${name}\\b`, "u").test(text)),
      sharedPure: [...text.matchAll(/from\s+"@guiwei\/shared\/pure\/(\w+)"/gu)].map((match) => match[1]),
      coreLayout: [...text.matchAll(/from\s+"[^"]*core\/(?:layout|capacity|location|cell|structure)[^"]*"/gu)].map((match) => match[0]),
      importsCss: [...text.matchAll(/import\s+"([^"]+\.css)"/gu)].map((match) => match[1]),
      inlineStyle: /style=\{/u.test(text),
    };
  });
  return pages.filter((page) => page.scaffold || page.pageState || page.importsCss.length > 0);
}

const frameworkNaming = scanFrameworkNaming();
const frameworkCssNaming = scanFrameworkCssNaming();
const frameworkCoupling = scanFrameworkCoupling();
const l2PageSelectors = scanL2PageSelectors();
const inline = scanInlineVisualStyles();
const pageCssBlocks = scanPageCssBlocks();
const screens = scanScreens();

const singleSite = components.filter((component) => component.sites === 1);
const singleFile = components.filter((component) => component.usages.length === 1);
const singleVariants = components.flatMap((component) =>
  component.variants
    .filter((variant) => variant.files.length < 2)
    .map((variant) => ({ component: component.component, ...variant })),
);
const singleBooleans = components.flatMap((component) =>
  component.booleans
    .filter((item) => item.files.length < 2)
    .map((item) => ({ component: component.component, ...item })),
);

const payload = {
  generatedAt: new Date().toISOString(),
  components,
  frameworkNaming,
  frameworkCssNaming,
  frameworkCoupling,
  l2PageSelectors,
  inline,
  pageCssBlocks,
  screens,
  summary: {
    frameworkComponents: components.length,
    singleSiteComponents: singleSite.map((component) => component.component),
    singleFileComponents: singleFile.map((component) => component.component),
    singleUseVariants: singleVariants.map((item) => `${item.component}.${item.prop}=${item.value}`),
    singleUseBooleans: singleBooleans.map((item) => `${item.component}.${item.prop}`),
    pageNamedFrameworkLiterals: frameworkNaming.length,
    pageNamedL1Selectors: frameworkCssNaming.length,
    l2PageSelectors: l2PageSelectors.length,
    frameworkHasSelectors: frameworkCoupling.hasSelector.filter((item) => item.framework).length,
    frameworkRouteReads: frameworkCoupling.routeReads.length,
    inlineStyleSites: inline.inlineStyles.length,
    inlineVisualHits: inline.visualHits.length,
    pageCssBlockRoles: pageCssBlocks.length,
  },
};

if (JSON_OUTPUT) {
  process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
} else {
  const { summary } = payload;
  console.log(`UI REUSE AUDIT  ${SRC}`);
  console.log("─".repeat(84));
  console.log(`框架组件 ${summary.frameworkComponents} 个；单使用点组件 ${summary.singleSiteComponents.length} 个：${summary.singleSiteComponents.join("、") || "无"}`);
  console.log(`单文件组件（只在 1 个文件出现）${summary.singleFileComponents.length} 个：${summary.singleFileComponents.join("、") || "无"}`);
  console.log(`单使用点变体 ${summary.singleUseVariants.length} 个：${summary.singleUseVariants.join("、") || "无"}`);
  console.log(`单使用点布尔 prop ${summary.singleUseBooleans.length} 个：${summary.singleUseBooleans.join("、") || "无"}`);
  console.log(`框架层页面名标识 ${summary.pageNamedFrameworkLiterals}；L1 CSS 页面名选择器 ${summary.pageNamedL1Selectors}；L2 页面选择器 ${summary.l2PageSelectors}；框架层 :has() ${summary.frameworkHasSelectors}；框架层路由读取 ${summary.frameworkRouteReads}`);
  console.log(`页面/功能内联样式 ${summary.inlineStyleSites} 处，其中视觉属性 ${summary.inlineVisualHits} 处；页面 CSS 公共块角色命中 ${summary.pageCssBlockRoles} 条`);
  console.log("─".repeat(84));
  console.log("变体使用点：");
  for (const component of components) {
    for (const variant of component.variants) {
      console.log(`  ${component.component}.${variant.prop}=${variant.value}  ${variant.count} 次 / ${variant.files.length} 文件  ${variant.files.join(", ")}`);
    }
    for (const boolean of component.booleans) {
      console.log(`  ${component.component}.${boolean.prop}  ${boolean.count} 次 / ${boolean.files.length} 文件  ${boolean.files.join(", ")}`);
    }
  }
  console.log("\n单/双使用点组件：");
  for (const component of components) {
    if (component.sites <= 2) {
      console.log(`  ${component.component}  ${component.sites} 次  ${component.usages.map((usage) => usage.file).join(", ")}`);
    }
  }
  if (frameworkNaming.length > 0) {
    console.log("\n框架层页面名标识：");
    for (const hit of frameworkNaming) console.log(`  ${hit.file}:${hit.line}  ${hit.text}`);
  }
  if (frameworkCssNaming.length > 0) {
    console.log("\nL1 CSS 页面名选择器：");
    for (const hit of frameworkCssNaming) console.log(`  ${hit.file}:${hit.line}  ${hit.selector}`);
  }
  if (l2PageSelectors.length > 0) {
    console.log("\nL2 页面选择器（宽度层不得针对具体页面）：");
    for (const hit of l2PageSelectors) {
      console.log(`  ${hit.file}:${hit.line}  [${hit.pageClasses.join(",")}]  ${hit.selector}`);
    }
  }
  if (inline.visualHits.length > 0) {
    console.log("\n页面/功能内联视觉样式：");
    for (const hit of inline.visualHits) console.log(`  ${hit.file}:${hit.line}  ${hit.property}: ${hit.value}`);
  }
}
