#!/usr/bin/env node
/**
 * UI 框架硬门禁 · TSX 规则层（页面/功能层的 DIY 结构）。
 *
 * 职责：扫描 `apps/web/src/screens/**` 与 `apps/web/src/features/**` 的 TSX，发现绕过
 * 共享组件库与脚手架的 DIY：内联视觉/间距 style、自绘 header/bottom/nav、手写
 * `<h1>`–`<h6>` 排版、原生按钮/输入/开关控件、废弃的顶部基线参数（`navSize`/`roomy`）、
 * 遗留 `data-wide`，以及页面自定义“第二套按钮/卡片/行/切换器/状态/页头/底部”组件。
 *
 * 边界：不做类型检查、不判断业务逻辑、不解析 JSX 语义；不扫描共享组件目录与测试文件。
 * 规则基于“标签 + 属性 + 声明名”的稳定文本特征，误报通过基线冻结并逐步清理，不放宽规则。
 *
 * 依赖方向：只依赖 Node 内置模块与 `./component-registry.mjs` 的共享组件工厂规则；
 * 禁止依赖 React 运行时或业务源码。
 *
 * 关键不变量：
 * - 共享组件白名单来自注册表，不写死在规则里；
 * - 规则 key 稳定（标签/属性/组件名），供基线按文件/规则计数；
 * - 纯函数化，`--selftest` 用内存夹具验证命中与放行。
 */

import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { PAGE_DUPLICATE_COMPONENT_PATTERN, SHARED_COMPONENT_NAMES } from "./component-registry.mjs";

/** TSX 门禁规则 id。 */
export const TSX_RULES = Object.freeze({
  INLINE_STYLE: "TSX-01",
  LEGACY_VARIANT: "TSX-02",
  SELF_CHROME: "TSX-03",
  NATIVE_CONTROL: "TSX-04",
  HEADING: "TSX-05",
  DUPLICATE_COMPONENT: "TSX-06",
});

/** 内联 style 中禁止的视觉/间距属性（camelCase 归一为 kebab 后匹配）。 */
const INLINE_STYLE_FORBIDDEN_EXACT = new Set([
  "color",
  "background",
  "background-color",
  "background-image",
  "background-size",
  "background-position",
  "background-repeat",
  "border",
  "border-color",
  "border-width",
  "border-style",
  "border-radius",
  "box-shadow",
  "font",
  "font-family",
  "font-size",
  "font-weight",
  "font-style",
  "line-height",
  "letter-spacing",
  "padding",
  "padding-top",
  "padding-right",
  "padding-bottom",
  "padding-left",
  "padding-block",
  "padding-inline",
  "margin",
  "margin-top",
  "margin-right",
  "margin-bottom",
  "margin-left",
  "margin-block",
  "margin-inline",
  "gap",
  "row-gap",
  "column-gap",
  "z-index",
  "opacity",
  "filter",
  "backdrop-filter",
  "text-shadow",
  "text-transform",
  "text-decoration",
  "outline",
  "outline-offset",
  "fill",
  "stroke",
  "transition",
  "animation",
  "transform",
]);

/** 原生控件：页面必须使用共享控件，例外仅在 SHARED_CONTROL_EXCEPTIONS 声明。 */
const NATIVE_CONTROL_TAGS = Object.freeze(["button", "input", "select", "textarea", "label"]);

/** 原生控件的显式例外：不可共享化的输入类型（无共享文件选择/隐藏域组件）。 */
const NATIVE_CONTROL_EXCEPTIONS = Object.freeze([
  { tag: "input", attribute: /type\s*=\s*["'](?:hidden|file)["']/u },
]);

/** 自绘 chrome 的类名/属性特征；页面层不得重建顶部/底部/导航 chrome。 */
const SELF_CHROME_PATTERNS = Object.freeze([
  { id: "tag:header", re: /<header\b/u, detail: "页面不得自绘 <header>；固定页头用 PageHeader" },
  { id: "tag:nav", re: /<nav\b/u, detail: "页面不得自绘 <nav>；导航来自 ShellChrome/PRIMARY_NAV" },
  { id: "tag:footer", re: /<footer\b/u, detail: "页面不得自绘 <footer>" },
  {
    id: "class:chrome",
    re: /(?:^|[\s"'`])(?:app-header|top-bar|topbar|bottom-bar|bottombar|bottom-nav|tabbar|tab-bar|nav-bar|navbar|nav-row|page-topbar|app-footer|screen-footer|status-bar|home-indicator|action-dock|bottom-dock)(?:$|[\s"'`])/u,
    detail: "className 命中壳层 chrome 保留名：页面不得自绘顶部/底部/导航条",
  },
  { id: "attr:data-chrome", re: /data-chrome\s*=/u, detail: "页面不得写壳层状态属性 data-chrome" },
]);

/** 页面/功能层禁止的“第二套共享组件”后缀（与注册表工厂一致）。 */
const DUPLICATE_DECLARATION_RE = new RegExp(
  `(?:export\\s+)?(?:function|const)\\s+([A-Z][A-Za-z0-9_]*)\\s*(?:\\(|=)`,
  "gu",
);

/** 命名后缀判定复用注册表模式。 */
const DUPLICATE_SUFFIX_RE = PAGE_DUPLICATE_COMPONENT_PATTERN;

/**
 * 去掉会被误判的注释，同时保留字符串内容（标签检测依赖字符串外的文本）。
 *
 * @param {string} text TSX 源文本。
 * @returns {string} 去注释后的文本（行号保留）。
 */
export function stripTsxComments(text) {
  const withoutBlocks = text.replace(/\/\*[\s\S]*?\*\//gu, (block) =>
    block.replace(/[^\n]/gu, " "),
  );
  return withoutBlocks
    .split("\n")
    .map((line) => (line.trimStart().startsWith("//") ? "" : line))
    .join("\n");
}

/**
 * 把 camelCase 属性名归一为 kebab-case（`backgroundColor` → `background-color`）。
 *
 * @param {string} property 属性名。
 * @returns {string} kebab-case 名称。
 */
export function toKebabCase(property) {
  return property
    .replace(/^(?:Webkit|Moz|ms)(?=[A-Z])/u, (prefix) => `${prefix.toLowerCase()}-`)
    .replace(/[A-Z]/gu, (char) => `-${char.toLowerCase()}`);
}

/**
 * 找出 `style={{ ... }}` 中的键（跳过 `--*` 自定义属性）。
 *
 * @param {string} text 源文本。
 * @returns {Array<{property: string, line: number}>} 内联样式键。
 */
export function collectInlineStyleKeys(text) {
  const keys = [];
  const opener = /\bstyle\s*=\s*\{\s*\{/gu;
  for (const match of text.matchAll(opener)) {
    const start = match.index + match[0].length;
    let depth = 2;
    let quote = "";
    let end = start;
    for (; end < text.length && depth > 0; end += 1) {
      const char = text[end];
      if (quote) {
        if (char === quote && text[end - 1] !== "\\") quote = "";
        continue;
      }
      if (char === '"' || char === "'" || char === "`") {
        quote = char;
        continue;
      }
      if (char === "{") depth += 1;
      if (char === "}") depth -= 1;
    }
    const body = text.slice(start, Math.max(start, end - 2));
    const keyRe = /(?:^|[,{\s])([A-Za-z_$][\w$]*|'(?:--)?[\w-]+'|"(?:--)?[\w-]+")\s*:/gu;
    for (const keyMatch of body.matchAll(keyRe)) {
      const raw = keyMatch[1].replace(/^['"]|['"]$/gu, "");
      if (raw.startsWith("--")) continue;
      keys.push({
        property: toKebabCase(raw),
        line: text.slice(0, start + (keyMatch.index ?? 0)).split("\n").length,
      });
    }
  }
  return keys;
}

/**
 * 扫描原生控件标签，返回带例外判定后的清单。
 *
 * @param {string} text 去注释源文本。
 * @returns {Array<{tag: string, key: string, line: number}>} 违规原生控件。
 */
export function collectNativeControls(text) {
  const violations = [];
  const tagRe = /<(button|input|select|textarea|label)\b([^<>]*?)(\/?)>/gu;
  for (const match of text.matchAll(tagRe)) {
    const tag = match[1];
    if (!NATIVE_CONTROL_TAGS.includes(tag)) continue;
    const attributes = match[2] ?? "";
    const excepted = NATIVE_CONTROL_EXCEPTIONS.some(
      (exception) => exception.tag === tag && exception.attribute.test(attributes),
    );
    if (excepted) continue;
    violations.push({
      tag,
      key: `<${tag}>`,
      line: text.slice(0, match.index).split("\n").length,
    });
  }
  return violations;
}

/**
 * 分析单个页面/功能 TSX（纯函数）。
 *
 * @param {string} rel 相对 `apps/web/src` 的 POSIX 路径。
 * @param {string} text TSX 源文本。
 * @returns {Array<{rule: string, file: string, key: string, detail: string, line?: number}>} 违规列表。
 */
export function analyzeTsxSource(rel, text) {
  const violations = [];
  const source = stripTsxComments(text);
  const push = (rule, key, detail, line) => {
    violations.push({ rule, file: rel, key, detail, line });
  };

  for (const key of collectInlineStyleKeys(source)) {
    if (INLINE_STYLE_FORBIDDEN_EXACT.has(key.property)) {
      push(
        TSX_RULES.INLINE_STYLE,
        key.property,
        `内联 style 禁止视觉/间距属性 ${key.property}；改用共享组件 variant/token 类`,
        key.line,
      );
    }
  }

  for (const pattern of SELF_CHROME_PATTERNS) {
    if (!pattern.re.test(source)) continue;
    push(TSX_RULES.SELF_CHROME, pattern.id, pattern.detail);
  }

  for (const control of collectNativeControls(source)) {
    push(
      TSX_RULES.NATIVE_CONTROL,
      control.key,
      `页面不得直写原生 ${control.key}；使用注册表中的共享控件（Button/Input/Switch/Segmented/RowButton…）`,
      control.line,
    );
  }

  const headingRe = /<(h[1-6])\b/gu;
  for (const heading of source.matchAll(headingRe)) {
    push(
      TSX_RULES.HEADING,
      `<${heading[1]}>`,
      `页面不得手写 <${heading[1]}> 控制排版；标题层级来自 PageHeader/SectionHeader/CardSection`,
      source.slice(0, heading.index).split("\n").length,
    );
  }

  for (const variant of ["navSize", "roomy", "data-wide"]) {
    const variantRe = new RegExp(`\\b${variant.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")}\\b`, "gu");
    const count = [...source.matchAll(variantRe)].length;
    if (count === 0) continue;
    push(
      TSX_RULES.LEGACY_VARIANT,
      variant,
      `页面禁止使用废弃的顶部基线变体 ${variant}；导航行高度只有 --nav-row-h 唯一契约`,
    );
  }

  for (const match of source.matchAll(DUPLICATE_DECLARATION_RE)) {
    const name = match[1];
    if (SHARED_COMPONENT_NAMES.has(name)) continue;
    if (!DUPLICATE_SUFFIX_RE.test(name)) continue;
    push(
      TSX_RULES.DUPLICATE_COMPONENT,
      name,
      `页面/功能层不得新建“第二套”共享组件 ${name}；使用注册表中对应组件或登记新组件并证明无同类`,
      source.slice(0, match.index).split("\n").length,
    );
  }

  return violations;
}

/**
 * 枚举页面/功能层 TSX（排除测试与声明文件）。
 *
 * @param {string} webSrc `apps/web/src` 绝对路径。
 * @returns {Array<{rel: string, text: string}>} 文件列表。
 */
export function collectPageTsxSources(webSrc) {
  const roots = [path.join(webSrc, "screens"), path.join(webSrc, "features")];
  const files = [];
  /** 递归收集。 */
  function walk(dir) {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === "node_modules" || entry.name === "dist") continue;
        walk(full);
      } else if (
        entry.name.endsWith(".tsx") &&
        !entry.name.endsWith(".test.tsx") &&
        !entry.name.endsWith(".spec.tsx")
      ) {
        files.push({
          rel: path.relative(webSrc, full).split(path.sep).join("/"),
          text: readFileSync(full, "utf8"),
        });
      }
    }
  }
  for (const root of roots) walk(root);
  return files.sort((left, right) => left.rel.localeCompare(right.rel));
}

/**
 * 运行全部 TSX 规则。
 *
 * @param {string} webSrc `apps/web/src` 绝对路径。
 * @returns {Array<{rule: string, file: string, key: string, detail: string}>} 违规列表。
 */
export function runTsxGate(webSrc) {
  const violations = [];
  for (const source of collectPageTsxSources(webSrc)) {
    violations.push(...analyzeTsxSource(source.rel, source.text));
  }
  return violations;
}

/**
 * 自检：验证 TSX 规则的命中与放行，避免规则退化为空扫描。
 *
 * @returns {{passed: number, failed: Array<{case: string, detail: string}>}} 自检结果。
 */
export function selftestTsxGate() {
  const failed = [];
  let passed = 0;
  /** 断言指定规则数量。 */
  const expectRule = (label, violations, rule, count) => {
    const actual = violations.filter((item) => item.rule === rule).length;
    if (actual === count) {
      passed += 1;
      return;
    }
    failed.push({ case: label, detail: `规则 ${rule} 期望 ${count} 条，实际 ${actual} 条` });
  };

  const pageGood = `
    <ScreenScaffold title="演示">
      <PageHeader title="演示" caption="共享页头" />
      <CardSection title="分区"><SettingsRow label="标签" value="值" /></CardSection>
      <Button variant="primary">保存</Button>
      <Input value={value} onChange={onChange} />
      <Switch checked={checked} onChange={onChange} />
      <Segmented options={options} value={value} onChange={onChange} />
      <div style={{ width: "100%", flexGrow: 1 }} />
    </ScreenScaffold>`;
  const good = analyzeTsxSource("screens/Fixture.tsx", pageGood);
  expectRule("共享组件放行", good, TSX_RULES.NATIVE_CONTROL, 0);
  expectRule("动态布局内联样式放行", good, TSX_RULES.INLINE_STYLE, 0);
  expectRule("白名单组件不误报重复", good, TSX_RULES.DUPLICATE_COMPONENT, 0);

  const pageBad = `
    function LocalHeader() { return <header className="top-bar" />; }
    const SubmitButton = () => <button>保存</button>;
    const statusRow = <div style={{ padding: 8, color: "#fff", width: "100%" }} />;
    const heading = <h2>标题</h2>;
    const navSize = "roomy";`;
  const bad = analyzeTsxSource("features/demo/components/Demo.tsx", pageBad);
  expectRule("自绘 header 被拒绝", bad, TSX_RULES.SELF_CHROME, 2);
  expectRule("原生按钮被拒绝", bad, TSX_RULES.NATIVE_CONTROL, 1);
  expectRule("内联视觉/间距被拒绝", bad, TSX_RULES.INLINE_STYLE, 2);
  expectRule("手写标题被拒绝", bad, TSX_RULES.HEADING, 1);
  expectRule("废顶部变体被拒绝（navSize + roomy）", bad, TSX_RULES.LEGACY_VARIANT, 2);
  expectRule("第二套按钮/页头被拒绝", bad, TSX_RULES.DUPLICATE_COMPONENT, 2);

  const hiddenInput = `<input type="hidden" value="x" /><input type="file" onChange={onPick} />`;
  const exceptions = analyzeTsxSource("screens/Upload.tsx", hiddenInput);
  expectRule("隐藏/文件输入例外放行", exceptions, TSX_RULES.NATIVE_CONTROL, 0);

  const labelled = `<label htmlFor="x">名称</label><textarea />`;
  const labelledViolations = analyzeTsxSource("screens/Form.tsx", labelled);
  expectRule("原生 label/textarea 被拒绝", labelledViolations, TSX_RULES.NATIVE_CONTROL, 2);

  return { passed, failed };
}
