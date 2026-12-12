/**
 * UI 枚举的语法树扫描原语：文件发现、JSX 识别、属性/文本提取与原始文本对账。
 * 仅被 scripts/audit/enumerate-ui.mjs 使用，不进入业务构建。
 */
import fs from "node:fs";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(SCRIPT_DIR, "..", "..");
export const SOURCE_ROOT = path.join(REPO_ROOT, "apps", "web", "src");
export const INVENTORY_DIR = path.join(
  REPO_ROOT,
  "docs",
  "progress",
  "functional-audit",
  "inventory",
);
export const JSON_FILE = path.join(INVENTORY_DIR, "ui-inventory.json");
export const CSV_FILE = path.join(INVENTORY_DIR, "ui-inventory.csv");
export const MD_FILE = path.join(INVENTORY_DIR, "ui-enumeration.md");
export const SCRIPT_REL = "scripts/audit/enumerate-ui.mjs";
export const COMMAND = "node scripts/audit/enumerate-ui.mjs";
export const OUTPUT_PATHS = [
  "docs/progress/functional-audit/inventory/ui-inventory.json",
  "docs/progress/functional-audit/inventory/ui-inventory.csv",
  "docs/progress/functional-audit/inventory/ui-enumeration.md",
];

const NATIVE_TAGS = ["button", "a", "input", "select", "textarea", "form", "summary", "details"];
const NATIVE_SET = new Set(NATIVE_TAGS);
const COMPONENT_PATTERNS = Array.from(
  new Set([
    "Button",
    "Btn",
    "Link",
    "NavLink",
    "Tab",
    "TabBar",
    "Toggle",
    "Switch",
    "Checkbox",
    "Radio",
    "Input",
    "Select",
    "Textarea",
    "Sheet",
    "Dialog",
    "Modal",
    "Menu",
    "MenuItem",
    "Action",
    "Fab",
    "IconButton",
    "Chip",
    "Segmented",
    "Stepper",
    "Picker",
    "Slider",
    "Uploader",
  ]),
);
const TARGET_PRIORITY = ["href", "to", "value", "action", "src", "formAction"];
const HANDLER_RE = /^on[A-Z]/u;
const TEXT_LIMIT = 60;

function toPosix(value) {
  return value.split(path.sep).join("/");
}

function relRepo(absolutePath) {
  return toPosix(path.relative(REPO_ROOT, absolutePath));
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

function sha256(value) {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function parseVersion(value) {
  return value.split(".").map((part) => Number.parseInt(part, 10) || 0);
}

function compareVersionDesc(a, b) {
  const left = parseVersion(a);
  const right = parseVersion(b);
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const diff = (right[index] ?? 0) - (left[index] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

/**
 * 仓库根的 typescript 7 是原生实现，不导出 JS Compiler API。
 * 依序尝试：显式环境变量、根包、web 包、pnpm store 中带 createSourceFile 的经典实现。
 * 固定选择路径与版本会写入产物，避免“看起来像 AST 枚举、实际来源不可复核”。
 */
function loadTypeScriptCompiler() {
  const attempts = [];
  const addCandidate = (candidatePath, source) => {
    if (!candidatePath) return;
    const absolute = path.isAbsolute(candidatePath) ? candidatePath : path.join(REPO_ROOT, candidatePath);
    attempts.push({ absolute, source });
  };

  addCandidate(process.env.TYPESCRIPT_COMPILER_PATH, "TYPESCRIPT_COMPILER_PATH");
  addCandidate(path.join(REPO_ROOT, "node_modules", "typescript", "lib", "typescript.js"), "repo-root");
  addCandidate(
    path.join(REPO_ROOT, "apps", "web", "node_modules", "typescript", "lib", "typescript.js"),
    "web",
  );

  const pnpmStore = path.join(REPO_ROOT, "node_modules", ".pnpm");
  if (fs.existsSync(pnpmStore)) {
    const versions = fs
      .readdirSync(pnpmStore, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && /^typescript@\d+\.\d+\.\d+/u.test(entry.name))
      .map((entry) => entry.name)
      .sort(compareVersionDesc);
    for (const versionDirectory of versions) {
      const version = versionDirectory.slice("typescript@".length);
      addCandidate(
        path.join(pnpmStore, versionDirectory, "node_modules", "typescript", "lib", "typescript.js"),
        `pnpm-store:${version}`,
      );
    }
  }

  const failures = [];
  const require = createRequire(import.meta.url);
  for (const attempt of attempts) {
    if (!fs.existsSync(attempt.absolute)) {
      failures.push(`${attempt.source}: 文件不存在`);
      continue;
    }
    try {
      const loaded = require(attempt.absolute);
      if (loaded && typeof loaded.createSourceFile === "function" && loaded.ScriptKind) {
        return {
          ts: loaded,
          version: loaded.version ?? "unknown",
          absolutePath: attempt.absolute,
          path: relRepo(attempt.absolute),
          source: attempt.source,
          failures,
        };
      }
      failures.push(`${attempt.source}: 未导出 createSourceFile`);
    } catch (error) {
      failures.push(`${attempt.source}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  throw new Error(
    [
      "未找到可用的 TypeScript Compiler API。",
      "仓库根 typescript 若是原生预览版，请安装经典 TypeScript 或设置 TYPESCRIPT_COMPILER_PATH 指向 lib/typescript.js。",
      ...failures,
    ].join("\n"),
  );
}

function shouldSkipDirectory(relSource) {
  const segments = relSource.split("/");
  if (segments.includes("dist") || segments.includes("node_modules")) return true;
  if (relSource === "app/dev" || relSource.startsWith("app/dev/")) return true;
  if (relSource === "data/datasource/dev-preview" || relSource.startsWith("data/datasource/dev-preview/")) {
    return true;
  }
  if (segments.some((segment) => segment.includes("dev-preview"))) return true;
  return false;
}

function isExcludedFile(relSource) {
  const base = path.posix.basename(relSource);
  if (/\.(test|spec)\./u.test(base)) return true;
  if (base.includes("dev-preview")) return true;
  return false;
}

function discoverFiles() {
  const files = [];
  const visit = (absoluteDirectory) => {
    const entries = fs.readdirSync(absoluteDirectory, { withFileTypes: true }).sort((a, b) =>
      a.name.localeCompare(b.name),
    );
    for (const entry of entries) {
      const absolute = path.join(absoluteDirectory, entry.name);
      const relativePath = toPosix(path.relative(SOURCE_ROOT, absolute));
      if (entry.isDirectory()) {
        if (!shouldSkipDirectory(relativePath)) visit(absolute);
        continue;
      }
      if (!entry.isFile()) continue;
      if (!/\.(ts|tsx)$/u.test(entry.name)) continue;
      if (isExcludedFile(relativePath)) continue;
      files.push({
        absolute,
        relativePath,
        file: relRepo(absolute),
        extension: path.extname(entry.name),
      });
    }
  };
  visit(SOURCE_ROOT);
  return files.sort((a, b) => a.file.localeCompare(b.file));
}

function screenHintFor(relSource) {
  const segments = relSource.split("/");
  const [top] = segments;
  if (top === "screens") return path.posix.basename(relSource, path.posix.extname(relSource));
  if (top === "features" && segments[1]) return segments[1];
  if (top === "app" && segments[1]) return segments[1];
  return top ?? "(root)";
}

function diagnosticText(ts, diagnostic) {
  return ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n");
}

function parseSource(ts, file, text) {
  const scriptKind = file.extension === ".tsx" ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  return ts.createSourceFile(file.file, text, ts.ScriptTarget.Latest, true, scriptKind);
}

function collectExportedNames(ts, sourceFile) {
  const names = new Set();
  for (const statement of sourceFile.statements) {
    if (ts.isExportDeclaration(statement) && statement.exportClause && ts.isNamedExports(statement.exportClause)) {
      for (const specifier of statement.exportClause.elements) {
        const localName = specifier.propertyName ?? specifier.name;
        names.add(localName.text);
      }
    }
    if (ts.isExportAssignment(statement) && ts.isIdentifier(statement.expression)) {
      names.add(statement.expression.text);
    }
  }
  return names;
}

function hasExportModifier(ts, node) {
  if (!node) return false;
  try {
    return Boolean(ts.getCombinedModifierFlags(node) & ts.ModifierFlags.Export);
  } catch {
    return false;
  }
}

function isComponentInitializer(ts, initializer) {
  if (!initializer) return false;
  if (ts.isArrowFunction(initializer) || ts.isFunctionExpression(initializer)) return true;
  if (!ts.isCallExpression(initializer)) return false;
  const callee = initializer.expression.getText(initializer.getSourceFile());
  return (
    /(?:^|\.)(?:memo|forwardRef|observer)$/u.test(callee) ||
    /^with[A-Z]/u.test(callee) ||
    /(?:^|\.)styled(?:\.|$)/u.test(callee)
  );
}

function findDeclarationCandidate(ts, node, exportedNames, sourceFile) {
  if ((ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) && node.name) {
    return {
      name: node.name.text,
      kind: ts.isFunctionDeclaration(node) ? "function" : "class",
      exported: hasExportModifier(ts, node) || exportedNames.has(node.name.text),
      line: sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1,
    };
  }

  if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && /^[A-Z]/u.test(node.name.text)) {
    if (!isComponentInitializer(ts, node.initializer)) return null;
    const statement = node.parent?.parent;
    return {
      name: node.name.text,
      kind: "variable",
      exported: hasExportModifier(ts, statement) || exportedNames.has(node.name.text),
      line: sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1,
    };
  }

  return null;
}

function findOwner(ts, node, sourceFile, exportedNames) {
  let current = node.parent;
  let nearest = null;
  let exportedOwner = null;

  while (current) {
    const candidate = findDeclarationCandidate(ts, current, exportedNames, sourceFile);
    if (candidate) {
      if (!nearest) nearest = candidate;
      if (!exportedOwner && candidate.exported) exportedOwner = candidate;
    }
    current = current.parent;
  }

  return {
    component: nearest?.name ?? "<module>",
    componentKind: nearest?.kind ?? "module",
    componentLine: nearest?.line ?? null,
    componentExported: nearest?.exported ?? false,
    exportedComponent: exportedOwner?.name ?? null,
    exportedComponentKind: exportedOwner?.kind ?? null,
    exportedComponentLine: exportedOwner?.line ?? null,
  };
}

function attrName(ts, attribute) {
  return attribute.name.getText(attribute.getSourceFile());
}

function attrValue(ts, attribute) {
  const initializer = attribute.initializer;
  if (!initializer) {
    return { value: "true", dynamic: false, explicit: false };
  }
  if (ts.isStringLiteral(initializer)) {
    return { value: initializer.text, dynamic: false, explicit: true };
  }
  if (ts.isJsxExpression(initializer)) {
    const expression = initializer.expression;
    if (!expression) return { value: "", dynamic: false, explicit: false };
    if (ts.isStringLiteralLike(expression)) {
      return { value: expression.text, dynamic: false, explicit: true };
    }
    return { value: expression.getText(initializer.getSourceFile()), dynamic: true, explicit: true };
  }
  return { value: initializer.getText(initializer.getSourceFile()), dynamic: true, explicit: true };
}

function normalizeInline(value) {
  return value.replace(/\s+/gu, " ").trim();
}

function truncateText(value, limit) {
  const characters = Array.from(value);
  return {
    text: characters.slice(0, limit).join(""),
    truncated: characters.length > limit,
    length: characters.length,
  };
}

function extractJsxText(ts, node, sourceFile) {
  if (!ts.isJsxElement(node)) return "";
  const parts = [];

  const walk = (child) => {
    if (ts.isJsxText(child)) {
      parts.push(child.getText(sourceFile));
      return;
    }
    if (ts.isJsxExpression(child)) {
      if (!child.expression) return;
      if (ts.isStringLiteralLike(child.expression)) {
        parts.push(child.expression.text);
      } else {
        parts.push(`{${child.expression.getText(sourceFile)}}`);
      }
      return;
    }
    if (ts.isJsxElement(child) || ts.isJsxFragment(child)) {
      for (const nested of child.children) walk(nested);
      return;
    }
    if (ts.isJsxSelfClosingElement(child)) return;
  };

  for (const child of node.children) walk(child);
  return normalizeInline(parts.join(" "));
}

function classifyTag(ts, opening, sourceFile) {
  const tagText = opening.tagName.getText(sourceFile);
  if (NATIVE_SET.has(tagText)) {
    return { elementName: tagText, kind: "native", nativeTag: tagText, componentPattern: null };
  }
  if (!/^[A-Z]/u.test(tagText)) {
    return { elementName: tagText, kind: "other", nativeTag: null, componentPattern: null };
  }
  const lower = tagText.toLowerCase();
  const pattern = COMPONENT_PATTERNS.find((candidate) => lower.includes(candidate.toLowerCase()));
  if (!pattern) {
    return { elementName: tagText, kind: "other", nativeTag: null, componentPattern: null };
  }
  return { elementName: tagText, kind: "component", nativeTag: null, componentPattern: pattern };
}

function collectAttributes(ts, opening) {
  const sourceFile = opening.getSourceFile();
  const attributes = [];
  const spreads = [];
  for (const property of opening.attributes.properties) {
    if (ts.isJsxSpreadAttribute(property)) {
      spreads.push(property.getText(sourceFile));
      continue;
    }
    if (!ts.isJsxAttribute(property)) continue;
    const name = attrName(ts, property);
    const value = attrValue(ts, property);
    attributes.push({ name, ...value });
  }
  const map = new Map();
  for (const attribute of attributes) {
    if (!map.has(attribute.name)) map.set(attribute.name, attribute);
  }
  const get = (name) => map.get(name) ?? null;
  const testId = get("data-testid") ?? get("testId");
  const ariaLabel = get("aria-label");
  const handlers = attributes
    .map((attribute) => attribute.name)
    .filter((name) => HANDLER_RE.test(name));
  const targetAttrs = attributes
    .filter((attribute) => TARGET_PRIORITY.includes(attribute.name))
    .map((attribute) => ({
      name: attribute.name,
      value: attribute.value,
      dynamic: attribute.dynamic,
    }));
  let primaryTarget = null;
  for (const name of TARGET_PRIORITY) {
    primaryTarget = targetAttrs.find((attribute) => attribute.name === name) ?? null;
    if (primaryTarget) break;
  }
  const target = primaryTarget
    ? `${primaryTarget.name}=${primaryTarget.dynamic ? `{${primaryTarget.value}}` : primaryTarget.value}`
    : null;

  return {
    attributes,
    hasSpread: spreads.length > 0,
    spreads,
    testid: testId ? testId.value : null,
    aria: ariaLabel ? ariaLabel.value : null,
    handlerAttrs: handlers,
    target,
    targetAttrs,
    href: get("href"),
  };
}

function makeOpeningRecord(ts, opening, file, text, sourceFile) {
  const classification = classifyTag(ts, opening, sourceFile);
  if (classification.kind === "other") return null;
  const start = opening.getStart(sourceFile);
  const position = sourceFile.getLineAndCharacterOfPosition(start);
  const attributes = collectAttributes(ts, opening);
  const isAnchor = classification.nativeTag === "a";
  const included = classification.kind === "component" || !isAnchor || Boolean(attributes.href);
  return {
    opening,
    start,
    line: position.line + 1,
    col: position.character + 1,
    elementName: classification.elementName,
    kind: classification.kind,
    nativeTag: classification.nativeTag,
    componentPattern: classification.componentPattern,
    selfClosing: ts.isJsxSelfClosingElement(opening),
    attributes,
    included,
    exclusionReason:
      included
        ? null
        : attributes.hasSpread
          ? "a 无显式 href；存在 spread 属性，但静态无法确认链接目标"
          : "a 无显式 href，不是可静态确认的链接",
    file,
    sourceFile,
    text,
  };
}

function collectCommentRanges(ts, text) {
  try {
    const scanner = ts.createScanner(
      ts.ScriptTarget.Latest,
      false,
      ts.LanguageVariant.JSX,
      text,
      undefined,
      0,
      text.length,
    );
    const ranges = [];
    let token = scanner.scan();
    while (token !== ts.SyntaxKind.EndOfFileToken) {
      if (
        token === ts.SyntaxKind.SingleLineCommentTrivia ||
        token === ts.SyntaxKind.MultiLineCommentTrivia
      ) {
        ranges.push([scanner.getTokenPos(), scanner.getTextPos()]);
      }
      token = scanner.scan();
    }
    return ranges;
  } catch {
    return [];
  }
}

function collectTextualRanges(ts, sourceFile) {
  const ranges = [];
  const visit = (node) => {
    if (
      ts.isStringLiteralLike(node) ||
      ts.isTemplateExpression(node) ||
      ts.isJsxText(node)
    ) {
      ranges.push([node.getStart(sourceFile), node.getEnd()]);
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return ranges;
}

function positionInRanges(position, ranges) {
  return ranges.some(([start, end]) => position >= start && position < end);
}

function classifyUnmatched(ts, context, position) {
  // 大写组件正则也会命中 TS 泛型，如 useRef<HTMLInputElement>、MouseEvent<HTMLTableRowElement>。
  // 用 AST token 的父节点区分“泛型类型实参/声明”和真正的伪 JSX，避免用模糊措辞掩盖差量。
  const token = ts.getTokenAtPosition(context.sourceFile, position);
  if (token && token.kind === ts.SyntaxKind.LessThanToken) {
    const parent = token.parent;
    if (parent && (parent.typeArguments || parent.typeParameters)) {
      return {
        code: "generic-type",
        reason: parent.typeArguments
          ? "TypeScript 泛型类型实参（非 JSX）"
          : "TypeScript 泛型类型参数声明（非 JSX）",
      };
    }
  }

  if (!context.commentRanges) context.commentRanges = collectCommentRanges(ts, context.text);
  if (!context.textualRanges) context.textualRanges = collectTextualRanges(ts, context.sourceFile);
  if (positionInRanges(position, context.commentRanges)) {
    return { code: "comment", reason: "注释中的标签文本" };
  }
  if (positionInRanges(position, context.textualRanges)) {
    return { code: "string-or-jsx-text", reason: "字符串/模板/JSX 文案中的标签文本" };
  }
  if (context.parseErrors.length > 0) {
    return {
      code: "parse-error",
      reason: "文件存在解析诊断，原始文本未被解析为 JSXOpeningElement",
    };
  }
  return {
    code: "unparsed",
    reason: "未生成 JSXOpeningElement（动态渲染、样式名或非 JSX 语法）",
  };
}

function lineSnippet(text, line) {
  const lineText = text.split(/\r\n|\r|\n/u)[line - 1] ?? "";
  return normalizeInline(lineText).slice(0, 160);
}

function rawMatchCounts(ts, context) {
  const counts = Object.fromEntries([...NATIVE_TAGS, "component"].map((key) => [key, 0]));
  const matches = [];
  for (const tag of NATIVE_TAGS) {
    const regex = new RegExp(`<${escapeRegExp(tag)}(?=[\\s/>])`, "gu");
    for (const match of context.text.matchAll(regex)) {
      counts[tag] += 1;
      matches.push({ category: tag, index: match.index ?? 0 });
    }
  }
  // 成员表达式（<Menu.Item>）在标签名后跟点号；把点号纳入前瞻，避免原始计数漏项。
  const componentRegex = /<([A-Z][A-Za-z0-9_]*)(?=[\s/>.])/gu;
  for (const match of context.text.matchAll(componentRegex)) {
    const tag = match[1];
    const lower = tag.toLowerCase();
    if (!COMPONENT_PATTERNS.some((candidate) => lower.includes(candidate.toLowerCase()))) continue;
    counts.component += 1;
    matches.push({ category: "component", index: match.index ?? 0 });
  }
  return { counts, matches };
}

function aggregateTotalsByCategory() {
  return Object.fromEntries([...NATIVE_TAGS, "component"].map((key) => [key, 0]));
}



export {
  NATIVE_TAGS,
  COMPONENT_PATTERNS,
  TEXT_LIMIT,
  relRepo,
  sha256,
  loadTypeScriptCompiler,
  discoverFiles,
  screenHintFor,
  diagnosticText,
  parseSource,
  collectExportedNames,
  findOwner,
  makeOpeningRecord,
  extractJsxText,
  truncateText,
  classifyUnmatched,
  rawMatchCounts,
  aggregateTotalsByCategory,
  lineSnippet,
};
