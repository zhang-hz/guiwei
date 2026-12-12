/**
 * UI 枚举产物的序列化：JSON、CSV、Markdown 与写盘后回读校验。
 */
import fs from "node:fs";
import {
  COMMAND,
  COMPONENT_PATTERNS,
  CSV_FILE,
  INVENTORY_DIR,
  JSON_FILE,
  MD_FILE,
  NATIVE_TAGS,
  sha256,
} from "./ui-inventory-source.mjs";

function csvCell(value) {
  const text = value === null || value === undefined ? "" : String(value);
  const lineSafe = text.replace(/\r\n|\r|\n/gu, "\\n");
  if (/[",;]/u.test(lineSafe)) return `"${lineSafe.replace(/"/gu, '""')}"`;
  return lineSafe;
}

function buildCsv(elements) {
  const headers = [
    "id",
    "file",
    "line",
    "col",
    "evidence",
    "elementName",
    "kind",
    "component",
    "componentKind",
    "componentLine",
    "componentExported",
    "exportedComponent",
    "exportedComponentLine",
    "screenHint",
    "testid",
    "aria",
    "text",
    "handlerAttrs",
    "target",
    "targetAttrs",
    "hasSpread",
    "selfClosing",
  ];
  const lines = [headers.join(",")];
  for (const element of elements) {
    const row = [
      element.id,
      element.file,
      element.line,
      element.col,
      element.evidence,
      element.elementName,
      element.kind,
      element.component,
      element.componentKind,
      element.componentLine,
      element.componentExported,
      element.exportedComponent,
      element.exportedComponentLine,
      element.screenHint,
      element.testid,
      element.aria,
      element.text,
      element.handlerAttrs.join("; "),
      element.target,
      JSON.stringify(element.targetAttrs),
      element.hasSpread,
      element.selfClosing,
    ];
    lines.push(row.map(csvCell).join(","));
  }
  return `${lines.join("\n")}\n`;
}

function mdCell(value) {
  if (value === null || value === undefined) return "";
  return String(value).replace(/\|/gu, "\\|").replace(/\r?\n/gu, " ");
}

function codeCell(value) {
  return `\`${mdCell(value)}\``;
}

function table(headers, rows) {
  const header = `| ${headers.map(mdCell).join(" | ")} |`;
  const divider = `| ${headers.map(() => "---").join(" | ")} |`;
  const body = rows.map((row) => `| ${row.map(mdCell).join(" | ")} |`);
  return [header, divider, ...body].join("\n");
}

function buildMarkdown(result, jsonHash) {
  const {
    inventory,
    summary,
    categoryTotals,
    rawOccurrences,
    astOccurrences,
    anchorsAst,
    anchorsIncluded,
    excludedAnchors,
    parseDiagnostics,
    compiler,
  } = result;
  const { meta } = inventory;
  const totalDelta = rawOccurrences - astOccurrences;

  const categoryRows = categoryTotals.map((category) => [
    codeCell(category.label),
    category.raw,
    category.ast,
    category.delta,
    category.explanation,
  ]);

  const directoryRows = inventory.reconciliation.byDirectory
    .filter((bucket) => bucket.rawTotal > 0 || bucket.astTotal > 0)
    .map((bucket) => [
      codeCell(bucket.directory),
      bucket.files,
      bucket.rawTotal,
      bucket.astTotal,
      bucket.delta,
      bucket.delta === 0 ? "一致" : "见逐文件差异与 JSON",
    ]);

  const fileRows = summary.byFile.map((file) => [
    codeCell(file.file),
    file.lines,
    file.elements,
    file.native,
    file.component,
    file.astOccurrences,
    file.parseErrors,
  ]);

  const screenRows = summary.byScreen.map((screen) => [
    screen.screen,
    screen.elements,
    screen.native,
    screen.component,
  ]);

  const elementRows = summary.byElementName.map((entry) => [codeCell(entry.name), entry.count]);
  const ownerRows = summary.byOwner.map((entry) => [codeCell(entry.name), entry.count]);

  const unmatchedRows = inventory.reconciliation.unmatched.map((item) => [
    codeCell(item.evidence),
    item.category,
    item.reason,
    item.snippet,
  ]);

  const excludedRows = excludedAnchors.map((item) => [
    codeCell(item.evidence),
    item.reason,
    item.hasSpread ? "是" : "否",
  ]);

  const diagnosticRows = parseDiagnostics.map((diagnostic) => [
    codeCell(diagnostic.line ? `${diagnostic.file}:${diagnostic.line}` : diagnostic.file),
    diagnostic.message,
  ]);

  const checks = meta.validation.checks.map((check) => [
    check.name,
    check.ok ? "通过" : "失败",
    check.detail,
  ]);

  const sections = [
    "# UI 元素全量机械化枚举",
    "",
    `生成时间：${meta.generatedAt}`,
    "",
    "本文件由脚本生成，不是人工填写的功能结论。元素级证据在 `ui-inventory.json` 与 `ui-inventory.csv`，每行均带 `file:line`。",
    "",
    "## 1. 枚举口径",
    "",
    `- 扫描根：\`${meta.sourceRoot}\`，共 **${summary.files}** 个文件。`,
    "- 扩展名：`.tsx`、`.ts`；排除 `*.test.*`、`*.spec.*`、`dist/**`、`data/datasource/dev-preview/**`、`app/dev/**`、`*dev-preview*`。",
    `- 原生交互标签：${NATIVE_TAGS.map((tag) => `\`<${tag}>\``).join("、")}。`,
    "- `a` 仅将带显式 `href` 的元素计入清单；无显式 `href` 的锚点单独列入排除表。",
    `- 大写组件：标签首字母大写，且标签名不区分大小写包含 ${COMPONENT_PATTERNS.map((pattern) => `\`${pattern}\``).join("、")} 之一。该规则是子串匹配，会连 \`TabletTopBar\`、\`TabletEntry\` 等命名一并命中（模式 \`Tab\`）；每条元素保留 \`componentPattern\` 供复核。`,
    "- 归属：`component` 为向上最近的具名函数、类或大写函数变量；`exportedComponent` 为向上最近的导出声明，并反查同文件 `export { ... }`。",
    "- 文本：子节点文本合并空白后按 Unicode 字符截断 60；表达式保留 `{expr}` 占位，便于定位动态文案。",
    "- screenHint：`screens/*` 取文件名；`features/<name>/*` 取 `name`；`app/<area>/*` 取 `area`；其余取一级目录。",
    "- 自闭合元素：同时枚举 `JsxOpeningElement` 与 `JsxSelfClosingElement`。自闭合标签没有 `JsxOpeningElement` 子节点，若只取后者会系统性漏掉 `<input />`、`<Button />`。",
    `- 解析器：TypeScript ${compiler.version}，\`${meta.typescript.path}\`（${meta.typescript.source}）。`,
    "",
    "## 2. 总数",
    "",
    table(
      ["指标", "数量", "说明"],
      [
        ["扫描文件", summary.files, `有元素文件 ${summary.filesWithElements}`],
        ["UI 元素（入清单）", summary.elements, `native ${summary.native} / component ${summary.component}`],
        ["AST 交互 opening", astOccurrences, "含未入清单的无 href 锚点"],
        ["原始文本命中", rawOccurrences, `与 AST 差量 ${totalDelta}`],
        ["无 href 锚点（排除）", excludedAnchors.length, `AST 锚点 ${anchorsAst} / 清单锚点 ${anchorsIncluded}`],
      ],
    ),
    "",
    "## 3. 按 screenHint 计数",
    "",
    screenRows.length
      ? table(["screenHint", "元素", "native", "component"], screenRows)
      : "无元素。",
    "",
    "## 4. 按元素类型计数",
    "",
    elementRows.length ? table(["elementName", "数量"], elementRows) : "无元素。",
    "",
    "## 5. 按归属组件计数",
    "",
    ownerRows.length ? table(["component", "数量"], ownerRows) : "无元素。",
    "",
    "## 6. 按文件计数",
    "",
    table(
      ["file", "行数", "元素", "native", "component", "AST opening", "解析错误"],
      fileRows,
    ),
    "",
    "## 7. 原始字符串 × AST 对账",
    "",
    `原始命中 ${rawOccurrences}，AST opening ${astOccurrences}，差量 ${totalDelta}。差量为正表示原始文本里存在未生成 JSX opening 的字面量；差量为负表示原始正则漏计。`,
    "",
    table(["类别", "原始", "AST", "delta", "解释"], categoryRows),
    "",
    "### 7.1 按目录对账",
    "",
    directoryRows.length
      ? table(["目录（相对 apps/web/src）", "文件", "原始", "AST", "delta", "解释"], directoryRows)
      : "无命中。",
    "",
    "### 7.2 未匹配原始命中（逐条解释）",
    "",
    unmatchedRows.length
      ? table(["证据", "类别", "原因", "行内容"], unmatchedRows)
      : "无。所有原始命中都能定位到对应 JSX opening。",
    "",
    "### 7.3 无显式 href 的锚点",
    "",
    excludedRows.length
      ? table(["证据", "排除原因", "含 spread"], excludedRows)
      : "无。",
    "",
    "## 8. 解析诊断",
    "",
    diagnosticRows.length
      ? table(["证据", "诊断"], diagnosticRows)
      : "无 TypeScript 解析错误。",
    "",
    "## 9. 产出自检",
    "",
    table(["检查", "结果", "说明"], checks),
    "",
    "自检逐元素检查：源文件存在、行号在文件行数内、列号在该行范围内。`file:line` 可直接用于后续填表与人工复核。",
    "",
    "## 10. 复现",
    "",
    "```powershell",
    COMMAND,
    "```",
    "",
    "如果仓库根 `typescript` 是原生预览版且不含 Compiler API，可显式指定经典实现：",
    "",
    "```powershell",
    "$env:TYPESCRIPT_COMPILER_PATH = \"node_modules/.pnpm/typescript@6.0.3/node_modules/typescript/lib/typescript.js\"",
    COMMAND,
    "```",
    "",
    `产物校验：JSON 元素 ${summary.elements} 条，CSV 数据行应与 JSON 元素数一致；JSON 与 CSV 的 SHA-256 见文末。`,
    "",
    "---",
    "",
    `JSON SHA-256：\`${jsonHash}\``,
    "",
    `CSV SHA-256：\`${meta.hashes?.csv ?? "写入后计算"}\``,
    "",
  ];

  return `${sections.join("\n")}\n`;
}

function countCsvRows(csvText) {
  const trimmed = csvText.replace(/\n$/u, "");
  if (!trimmed) return 0;
  return trimmed.split("\n").length - 1;
}


/**
 * 写三类产物，并在写盘后回读，防止截断、编码或行数不一致。
 */
function writeReports(result) {
  fs.mkdirSync(INVENTORY_DIR, { recursive: true });
  const { inventory, summary } = result;
  const csvText = buildCsv(inventory.elements);
  const csvRows = countCsvRows(csvText);
  if (csvRows !== summary.elements) {
    throw new Error(`CSV 行数不一致：${csvRows} != ${summary.elements}`);
  }

  // JSON 不能包含自身哈希（自引用会改变文件内容）；JSON 内只放 CSV 哈希，
  // JSON 哈希由 Markdown 记录，二者都可在写盘后直接复核。
  inventory.meta.hashes = {
    csv: sha256(csvText),
  };
  const finalJsonText = `${JSON.stringify(inventory, null, 2)}\n`;
  const jsonHash = sha256(finalJsonText);
  const markdown = buildMarkdown(result, jsonHash);
  fs.writeFileSync(JSON_FILE, finalJsonText, "utf8");
  fs.writeFileSync(CSV_FILE, csvText, "utf8");
  fs.writeFileSync(MD_FILE, markdown, "utf8");

  const reread = JSON.parse(fs.readFileSync(JSON_FILE, "utf8"));
  const rereadCsv = fs.readFileSync(CSV_FILE, "utf8");
  const rereadMd = fs.readFileSync(MD_FILE, "utf8");
  const rereadRows = countCsvRows(rereadCsv);
  if (reread.elements.length !== summary.elements) {
    throw new Error(`JSON 回读元素数不一致：${reread.elements.length} != ${summary.elements}`);
  }
  if (rereadRows !== summary.elements) {
    throw new Error(`CSV 回读行数不一致：${rereadRows} != ${summary.elements}`);
  }
  for (const marker of [
    "## 2. 总数",
    "## 6. 按文件计数",
    "## 7. 原始字符串 × AST 对账",
    "## 10. 复现",
  ]) {
    if (!rereadMd.includes(marker)) throw new Error(`Markdown 缺少章节：${marker}`);
  }

  return { jsonHash, csvHash: inventory.meta.hashes.csv };
}

export { writeReports };
