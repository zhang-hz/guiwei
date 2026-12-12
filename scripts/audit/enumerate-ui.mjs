#!/usr/bin/env node
/**
 * UI 元素全量机械化枚举。
 *
 * 目标：从 apps/web/src 的语法树中枚举交互入口，产出可复核的 JSON/CSV/Markdown。
 * 约束：
 * - 只读取 apps/web/src，不改业务源码；
 * - 用 TypeScript Compiler API 解析，不做正则推断；
 * - 所有元素保留 repo 相对路径与 1-based 行号、列号；
 * - 原始字符串计数与 AST 计数逐文件对账，差量必须给出原因。
 *
 * 语法树扫描原语在 ./ui-inventory-source.mjs，序列化在 ./ui-inventory-report.mjs。
 * 运行：node scripts/audit/enumerate-ui.mjs
 */
import fs from "node:fs";
import path from "node:path";
import {
  COMMAND,
  COMPONENT_PATTERNS,
  NATIVE_TAGS,
  OUTPUT_PATHS,
  REPO_ROOT,
  SCRIPT_REL,
  SOURCE_ROOT,
  TEXT_LIMIT,
  aggregateTotalsByCategory,
  classifyUnmatched,
  collectExportedNames,
  diagnosticText,
  discoverFiles,
  extractJsxText,
  findOwner,
  lineSnippet,
  loadTypeScriptCompiler,
  makeOpeningRecord,
  parseSource,
  rawMatchCounts,
  relRepo,
  screenHintFor,
  truncateText,
} from "./ui-inventory-source.mjs";
import { writeReports } from "./ui-inventory-report.mjs";

function buildInventory() {
  const compiler = loadTypeScriptCompiler();
  const { ts } = compiler;
  if (!fs.existsSync(SOURCE_ROOT)) throw new Error(`源目录不存在：${relRepo(SOURCE_ROOT)}`);

  const files = discoverFiles();
  const fileRecords = [];
  const elementDrafts = [];
  const excludedAnchors = [];
  const parseDiagnostics = [];

  for (const file of files) {
    const text = fs.readFileSync(file.absolute, "utf8");
    const sourceFile = parseSource(ts, file, text);
    const lineCount = text.split(/\r\n|\r|\n/u).length;
    const exportedNames = collectExportedNames(ts, sourceFile);
    const diagnostics = (sourceFile.parseDiagnostics ?? []).filter(
      (diagnostic) => diagnostic.category === ts.DiagnosticCategory.Error,
    );
    const context = {
      file,
      text,
      sourceFile,
      lineCount,
      exportedNames,
      parseErrors: diagnostics.map((diagnostic) => {
        const line = diagnostic.start
          ? sourceFile.getLineAndCharacterOfPosition(diagnostic.start).line + 1
          : null;
        return { line, message: diagnosticText(ts, diagnostic) };
      }),
      screenHint: screenHintFor(file.relativePath),
      openings: [],
      astCounts: Object.fromEntries([...NATIVE_TAGS, "component"].map((key) => [key, 0])),
      astStarts: Object.fromEntries([...NATIVE_TAGS, "component"].map((key) => [key, new Set()])),
      commentRanges: null,
      textualRanges: null,
    };

    for (const diagnostic of diagnostics) {
      parseDiagnostics.push({
        file: file.file,
        line: diagnostic.start
          ? sourceFile.getLineAndCharacterOfPosition(diagnostic.start).line + 1
          : null,
        message: diagnosticText(ts, diagnostic),
      });
    }

    const visit = (node) => {
      if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
        const record = makeOpeningRecord(ts, node, file.file, text, sourceFile);
        if (record) {
          context.openings.push(record);
          if (record.nativeTag) {
            context.astCounts[record.nativeTag] += 1;
            context.astStarts[record.nativeTag].add(record.start);
          } else if (record.kind === "component") {
            context.astCounts.component += 1;
            context.astStarts.component.add(record.start);
          }

          if (record.included) {
            const owner = findOwner(ts, node, sourceFile, exportedNames);
            // 自闭合元素没有自己的子节点；不能拿父 JSX 元素的 children 当作文本。
            const textContent = record.selfClosing
              ? ""
              : extractJsxText(ts, node.parent, sourceFile);
            const truncated = truncateText(textContent, TEXT_LIMIT);
            elementDrafts.push({
              file: file.file,
              source: file.relativePath,
              line: record.line,
              col: record.col,
              start: record.start,
              elementName: record.elementName,
              kind: record.kind,
              componentPattern: record.componentPattern,
              selfClosing: record.selfClosing,
              screenHint: context.screenHint,
              ...owner,
              testid: record.attributes.testid,
              aria: record.attributes.aria,
              text: truncated.text,
              textTruncated: truncated.truncated,
              textLength: truncated.length,
              handlerAttrs: record.attributes.handlerAttrs,
              target: record.attributes.target,
              targetAttrs: record.attributes.targetAttrs,
              hasSpread: record.attributes.hasSpread,
            });
          } else {
            excludedAnchors.push({
              file: file.file,
              line: record.line,
              col: record.col,
              elementName: record.elementName,
              reason: record.exclusionReason,
              hasSpread: record.attributes.hasSpread,
              evidence: `${file.file}:${record.line}`,
            });
          }
        }
      }
      ts.forEachChild(node, visit);
    };

    visit(sourceFile);
    context.openings.sort((a, b) => a.start - b.start);
    fileRecords.push(context);
  }

  elementDrafts.sort((a, b) => {
    const fileDiff = a.file.localeCompare(b.file);
    if (fileDiff !== 0) return fileDiff;
    return a.start - b.start;
  });

  const elements = elementDrafts.map((draft, index) => {
    const { start: _start, source: _source, ...rest } = draft;
    return {
      id: `UI-${String(index + 1).padStart(4, "0")}`,
      ...rest,
      evidence: `${rest.file}:${rest.line}`,
    };
  });

  const fileSummary = fileRecords.map((context) => ({
    file: context.file,
    lines: context.lineCount,
    elements: context.openings.filter((opening) => opening.included).length,
    native: context.openings.filter((opening) => opening.included && opening.kind === "native").length,
    component: context.openings.filter((opening) => opening.included && opening.kind === "component").length,
    astOccurrences: Object.values(context.astCounts).reduce((sum, value) => sum + value, 0),
    parseErrors: context.parseErrors.length,
  }));

  const rawTotals = aggregateTotalsByCategory();
  const astTotals = aggregateTotalsByCategory();
  const reconciliationFiles = [];
  const allUnmatched = [];

  for (const context of fileRecords) {
    const raw = rawMatchCounts(ts, context);
    for (const key of Object.keys(rawTotals)) {
      rawTotals[key] += raw.counts[key];
      astTotals[key] += context.astCounts[key];
    }

    const unmatched = [];
    for (const match of raw.matches) {
      const astStarts = context.astStarts[match.category];
      if (astStarts.has(match.index)) continue;
      const position = context.sourceFile.getLineAndCharacterOfPosition(match.index);
      const line = position.line + 1;
      const col = position.character + 1;
      const classification = classifyUnmatched(ts, context, match.index);
      const item = {
        file: context.file.file,
        line,
        col,
        category: match.category,
        reasonCode: classification.code,
        reason: classification.reason,
        snippet: lineSnippet(context.text, line),
        evidence: `${context.file.file}:${line}`,
      };
      unmatched.push(item);
      allUnmatched.push(item);
    }

    const categories = {};
    for (const key of Object.keys(rawTotals)) {
      categories[key] = {
        raw: raw.counts[key],
        ast: context.astCounts[key],
        delta: raw.counts[key] - context.astCounts[key],
      };
    }
    reconciliationFiles.push({
      file: context.file.file,
      directory: path.posix.dirname(context.file.relativePath),
      rawTotal: Object.values(raw.counts).reduce((sum, value) => sum + value, 0),
      astTotal: Object.values(context.astCounts).reduce((sum, value) => sum + value, 0),
      delta:
        Object.values(raw.counts).reduce((sum, value) => sum + value, 0) -
        Object.values(context.astCounts).reduce((sum, value) => sum + value, 0),
      categories,
      unmatched,
    });
  }

  const byDirectoryMap = new Map();
  for (const record of reconciliationFiles) {
    const directory = record.directory;
    if (!byDirectoryMap.has(directory)) {
      byDirectoryMap.set(directory, {
        directory,
        files: 0,
        rawTotal: 0,
        astTotal: 0,
        categories: aggregateTotalsByCategory(),
        astCategories: aggregateTotalsByCategory(),
      });
    }
    const bucket = byDirectoryMap.get(directory);
    bucket.files += 1;
    bucket.rawTotal += record.rawTotal;
    bucket.astTotal += record.astTotal;
    for (const [key, value] of Object.entries(record.categories)) {
      bucket.categories[key] += value.raw;
      bucket.astCategories[key] += value.ast;
    }
  }
  const byDirectory = [...byDirectoryMap.values()]
    .map((bucket) => ({
      directory: bucket.directory,
      files: bucket.files,
      rawTotal: bucket.rawTotal,
      astTotal: bucket.astTotal,
      delta: bucket.rawTotal - bucket.astTotal,
      categories: bucket.categories,
      astCategories: bucket.astCategories,
    }))
    .sort((a, b) => a.directory.localeCompare(b.directory));

  const nativeCount = elements.filter((element) => element.kind === "native").length;
  const componentCount = elements.filter((element) => element.kind === "component").length;

  const groupCount = (key) => {
    const map = new Map();
    for (const element of elements) {
      const value = element[key] ?? "(none)";
      map.set(value, (map.get(value) ?? 0) + 1);
    }
    return [...map.entries()]
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  };

  const byScreen = (() => {
    const map = new Map();
    for (const element of elements) {
      if (!map.has(element.screenHint)) {
        map.set(element.screenHint, { screen: element.screenHint, elements: 0, native: 0, component: 0 });
      }
      const bucket = map.get(element.screenHint);
      bucket.elements += 1;
      if (element.kind === "native") bucket.native += 1;
      else bucket.component += 1;
    }
    return [...map.values()].sort((a, b) => b.elements - a.elements || a.screen.localeCompare(b.screen));
  })();

  const rawOccurrences = Object.values(rawTotals).reduce((sum, value) => sum + value, 0);
  const astOccurrences = Object.values(astTotals).reduce((sum, value) => sum + value, 0);
  const categoryTotals = [...NATIVE_TAGS, "component"].map((key) => {
    const raw = rawTotals[key];
    const ast = astTotals[key];
    const delta = raw - ast;
    const unmatchedForCategory = allUnmatched.filter((item) => item.category === key);
    const reasons = new Map();
    for (const item of unmatchedForCategory) {
      reasons.set(item.reason, (reasons.get(item.reason) ?? 0) + 1);
    }
    const reasonText = [...reasons.entries()]
      .map(([reason, count]) => `${reason} ${count} 处`)
      .join("；");
    let explanation = "一致";
    if (delta > 0) explanation = `原始文本多 ${delta} 处${reasonText ? `：${reasonText}` : ""}`;
    if (delta < 0) explanation = `AST 多 ${Math.abs(delta)} 处；检查原始正则覆盖或跨行写法`;
    return {
      key,
      label: key === "component" ? "大写交互组件" : `<${key}>`,
      raw,
      ast,
      delta,
      explanation,
      unmatched: unmatchedForCategory,
    };
  });

  const anchorsAst = astTotals.a;
  const anchorsIncluded = elements.filter((element) => element.elementName === "a").length;

  const summary = {
    files: files.length,
    filesWithElements: fileSummary.filter((file) => file.elements > 0).length,
    elements: elements.length,
    native: nativeCount,
    component: componentCount,
    excludedAnchors: anchorsIncluded === anchorsAst ? 0 : anchorsAst - anchorsIncluded,
    byKind: { native: nativeCount, component: componentCount },
    byScreen,
    byElementName: groupCount("elementName"),
    byOwner: groupCount("component"),
    byFile: fileSummary,
  };

  const generatedAt = new Date().toISOString();
  const inventory = {
    meta: {
      schemaVersion: 1,
      generatedAt,
      script: SCRIPT_REL,
      command: COMMAND,
      repoRoot: ".",
      sourceRoot: "apps/web/src",
      positionBase: { line: 1, column: 1, elementStart: "<" },
      typescript: {
        version: compiler.version,
        path: compiler.path,
        source: compiler.source,
        fallbackAttempts: compiler.failures,
      },
      scope: {
        extensions: [".tsx", ".ts"],
        excluded: [
          "*.test.*",
          "*.spec.*",
          "dist/**",
          "data/datasource/dev-preview/**",
          "app/dev/**",
          "*dev-preview*",
        ],
        nativeTags: NATIVE_TAGS,
        componentPatterns: COMPONENT_PATTERNS,
        componentMatching: "JSX 标签首字母大写且标签名不区分大小写包含任一组件模式",
        componentMatchingNote:
          "子串匹配会连 TabletTopBar、TabletEntry 等命名一并命中（模式 Tab）；元素保留 componentPattern 供复核",
        anchors: "仅 a[href] 进入元素清单；无显式 href 的 a 记入 excludedAnchors",
        text: "子节点文本合并空白后按 Unicode 字符截断 60；表达式保留 {expr} 占位，便于定位动态文案",
        componentOwnership:
          "component=向上最近具名函数/类/大写函数变量；exportedComponent=向上最近的导出声明（含 export list 反查）",
        screenHint:
          "screens/* 取文件名；features/<name>/* 取 name；app/<area>/* 取 area；其余取一级目录",
        selfClosing:
          "同时枚举 JsxOpeningElement 与 JsxSelfClosingElement；自闭合元素没有 JsxOpeningElement 子节点，只取前者会漏项",
      },
    },
    summary,
    files: fileSummary,
    elements,
    excludedAnchors,
    reconciliation: {
      rawRegex: {
        native: "<tag 后接空白、/ 或 >，大小写敏感",
        component: "<[A-Z][A-Za-z0-9_]* 后接空白、/ 或 >，再过组件模式过滤",
        note: "原始计数包括注释、字符串、JSX 文案中的伪标签；AST 计数只包括真实 JSX opening。",
      },
      totals: {
        raw: rawOccurrences,
        ast: astOccurrences,
        delta: rawOccurrences - astOccurrences,
        elements: elements.length,
        excludedAnchors: anchorsAst - anchorsIncluded,
        anchors: {
          ast: anchorsAst,
          inventory: anchorsIncluded,
          excludedNoHref: anchorsAst - anchorsIncluded,
        },
        byCategory: categoryTotals,
      },
      byFile: reconciliationFiles,
      byDirectory,
      unmatched: allUnmatched,
    },
    parseDiagnostics,
  };

  const validationProblems = [];
  const validationChecks = [];
  const check = (name, condition, detail = "") => {
    if (condition) {
      validationChecks.push({ name, ok: true, detail });
    } else {
      validationChecks.push({ name, ok: false, detail });
      validationProblems.push(`${name}${detail ? `：${detail}` : ""}`);
    }
  };

  const fileMap = new Map(fileRecords.map((context) => [context.file.file, context]));
  check("文件发现", files.length > 0, `${files.length} 个文件`);
  check("元素非空", elements.length > 0, `${elements.length} 个元素`);
  check("ID 连续", elements.every((element, index) => element.id === `UI-${String(index + 1).padStart(4, "0")}`));
  check(
    "元素总数",
    elements.length === nativeCount + componentCount,
    `${elements.length} = ${nativeCount} + ${componentCount}`,
  );
  check(
    "文件计数合计",
    fileSummary.reduce((sum, file) => sum + file.elements, 0) === elements.length,
    `${fileSummary.reduce((sum, file) => sum + file.elements, 0)}`,
  );
  check(
    "类型计数合计",
    elements.filter((element) => element.kind === "native").length === nativeCount &&
      elements.filter((element) => element.kind === "component").length === componentCount,
  );
  check(
    "锚点包含 href",
    elements
      .filter((element) => element.elementName === "a")
      .every((element) => element.targetAttrs.some((attribute) => attribute.name === "href")),
  );
  check(
    "锚点排除计数",
    anchorsAst - anchorsIncluded === excludedAnchors.length,
    `AST ${anchorsAst} - 清单 ${anchorsIncluded} = 排除 ${excludedAnchors.length}`,
  );

  const seenPositions = new Set();
  let duplicatePositions = 0;
  let nonTagStarts = 0;
  for (const element of elements) {
    const context = fileMap.get(element.file);
    const absolute = path.join(REPO_ROOT, element.file);
    if (!context || !fs.existsSync(absolute)) {
      validationProblems.push(`证据文件不存在：${element.evidence}`);
      continue;
    }
    if (element.line < 1 || element.line > context.lineCount) {
      validationProblems.push(`证据行号越界：${element.evidence}（文件 ${context.lineCount} 行）`);
    }
    const sourceLines = context.text.split(/\r\n|\r|\n/u);
    const lineText = sourceLines[element.line - 1] ?? "";
    if (element.col < 1 || element.col > lineText.length + 1) {
      validationProblems.push(
        `证据列号越界：${element.evidence}:${element.col}（该行 ${lineText.length} 字符）`,
      );
    }
    if (!lineText.slice(element.col - 1).startsWith("<")) {
      nonTagStarts += 1;
      validationProblems.push(`证据未指向 JSX 起始符：${element.evidence}:${element.col}`);
    }
    const positionKey = `${element.file}:${element.line}:${element.col}`;
    if (seenPositions.has(positionKey)) {
      duplicatePositions += 1;
      validationProblems.push(`重复位置：${positionKey}`);
    }
    seenPositions.add(positionKey);
    if (element.evidence !== `${element.file}:${element.line}`) {
      validationProblems.push(`证据格式不一致：${element.evidence}`);
    }
    if (element.componentLine !== null) {
      const ownerLine = element.componentLine;
      if (ownerLine < 1 || ownerLine > context.lineCount) {
        validationProblems.push(`归属组件行号越界：${element.file}:${ownerLine}`);
      }
    }
  }
  check(
    "行号与列号范围",
    !validationProblems.some((problem) => problem.includes("证据行号越界") || problem.includes("证据列号越界")),
    "逐元素校验源文件存在且行号、列号在文件范围内",
  );
  check("证据指向标签起始符", nonTagStarts === 0, `${nonTagStarts} 个元素列号不指向 <`);
  check("证据位置唯一", duplicatePositions === 0, `${duplicatePositions} 个重复位置`);
  check(
    "自闭合元素无子文本",
    elements.every((element) => typeof element.selfClosing === "boolean") &&
      elements.filter((element) => element.selfClosing && element.text.length > 0).length === 0,
  );

  inventory.meta.validation = {
    ok: validationProblems.length === 0,
    checks: validationChecks,
    problems: validationProblems,
  };

  if (validationProblems.length > 0) {
    throw new Error(`产出校验失败：\n${validationProblems.join("\n")}`);
  }

  return {
    inventory,
    summary,
    categoryTotals,
    rawOccurrences,
    astOccurrences,
    anchorsAst,
    anchorsIncluded,
    excludedAnchors,
    parseDiagnostics,
    files,
    fileRecords,
    compiler,
  };
}


function main() {
  const result = buildInventory();
  const { summary } = result;
  writeReports(result);

  const stats = {
    files: summary.files,
    elements: summary.elements,
    native: summary.native,
    component: summary.component,
    byScreen: summary.byScreen.slice(0, 10),
  };
  console.log(
    `[ui-enumeration] files=${summary.files} elements=${summary.elements} native=${summary.native} component=${summary.component} raw=${result.rawOccurrences} ast=${result.astOccurrences}`,
  );
  console.log(
    JSON.stringify(
      {
        kind: "ui-enumeration",
        paths: OUTPUT_PATHS,
        stats,
      },
      null,
      2,
    ),
  );
}

main();
